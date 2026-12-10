/**
 * Durable executive assignment engine: persist-before-ACK, enforced transitions,
 * idempotent create, optimistic concurrency.
 */
import crypto from "crypto";
import {
  canTransition,
  DEFAULT_AUTH_POLICY,
  DEFAULT_PER_TASK_BUDGET_CENTS,
  DEFAULT_RETRY_POLICY,
  isTerminal,
  type ExecutiveTask,
  type ExecutiveTaskKind,
  type ExecutiveTaskState,
  type RetryPolicy,
  type StepKind,
  type TaskPauseReason,
  type TaskPriority,
} from "./auraExecutiveTaskTypes";
import { assertStepKindAllowed, isAuthenticatedFounder } from "./auraExecutiveTaskPolicy";
import {
  appendEvent,
  getTask,
  insertCheckpoint,
  insertTaskRecord,
  listDependencies,
  listEvents,
  listSteps,
  listTasks,
  updateTaskPriority,
  updateTaskState,
  workerStatus,
} from "./auraExecutiveTaskStore";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";

export type CreateAssignmentInput = {
  idempotencyKey: string;
  creator: { id: string; email: string; role?: string };
  department: string;
  objective: string;
  priority?: TaskPriority;
  deadline?: string | null;
  kind?: ExecutiveTaskKind;
  grantQualified?: boolean;
  steps?: Array<{ kind: StepKind; payload?: unknown; retrySafe?: boolean }>;
  dependencyIds?: string[];
  retryPolicy?: Partial<RetryPolicy>;
  usageBudgetCents?: number;
  requiresFounderApproval?: boolean;
};

function normalizeTaskPriority(priority?: TaskPriority | number): TaskPriority {
  if (priority === undefined || priority === null) return 2;
  if (priority === 0 || priority === 1 || priority === 2 || priority === 3 || priority === 4) return priority;
  throw Object.assign(new Error("priority must be explicit 0–4 (P0–P4)"), { code: "invalid_priority" });
}

export async function createExecutiveAssignment(input: CreateAssignmentInput): Promise<ExecutiveTask> {
  await ensureAuraExecutiveTaskTables();
  if (!input.creator?.id || !input.creator?.email) {
    throw Object.assign(new Error("Authenticated creator required"), { code: "unauthenticated" });
  }
  const steps = input.steps?.length
    ? input.steps
    : [{ kind: "research" as StepKind, payload: { objective: input.objective } }, { kind: "checkpoint" as StepKind }];
  for (const step of steps) assertStepKindAllowed(step.kind);
  const priority = normalizeTaskPriority(input.priority);
  const retryPolicy = { ...DEFAULT_RETRY_POLICY, ...input.retryPolicy };
  const auth = {
    ...DEFAULT_AUTH_POLICY,
    requiresFounderApproval: input.requiresFounderApproval !== false,
  };
  const initialState: ExecutiveTaskState =
    (input.dependencyIds || []).length > 0 ? "awaiting_dependency" : "queued";
  return insertTaskRecord({
    id: crypto.randomUUID(),
    idempotencyKey: input.idempotencyKey,
    creatorId: input.creator.id,
    creatorEmail: input.creator.email,
    department: input.department,
    objective: input.objective,
    priority,
    deadline: input.deadline ?? null,
    state: initialState,
    retryPolicy,
    authorizationPolicy: auth,
    usageBudgetCents: input.usageBudgetCents ?? DEFAULT_PER_TASK_BUDGET_CENTS,
    grantQualified: Boolean(input.grantQualified),
    kind: input.kind ?? "generic",
    steps,
    dependencyIds: input.dependencyIds,
  });
}

export async function transitionTask(opts: {
  taskId: string;
  to: ExecutiveTaskState;
  expectedVersion?: number;
  actor?: { id?: string; email?: string; role?: string };
  cursor?: string | null;
  checkpointId?: string | null;
  pauseReason?: TaskPauseReason | null;
}): Promise<ExecutiveTask> {
  const task = await getTask(opts.taskId);
  if (!task) throw Object.assign(new Error("Task not found"), { code: "not_found" });
  if (!canTransition(task.state, opts.to)) {
    throw Object.assign(new Error(`Illegal transition ${task.state} → ${opts.to}`), { code: "illegal_transition" });
  }
  const persisted = await updateTaskState({
    taskId: opts.taskId,
    from: task.state,
    to: opts.to,
    expectedVersion: opts.expectedVersion,
    cursor: opts.cursor,
    checkpointId: opts.checkpointId,
    actor: opts.actor,
    pauseReason: opts.pauseReason,
  });
  return persisted;
}

function inferPauseReason(actor?: { id?: string; email?: string }, explicit?: TaskPauseReason): TaskPauseReason {
  if (explicit) return explicit;
  const email = String(actor?.email || "");
  if (email === "system-scheduler" || email === "system-scheduler@ifcdc.org") return "scheduler_preempt";
  return "founder";
}

export function isSchedulerPauseReason(reason: string | null | undefined): boolean {
  return reason === "scheduler_preempt" || reason === "pause_requested_by_scheduler";
}

export async function requestPause(
  taskId: string,
  actor?: { id?: string; email?: string },
  opts?: { reason?: TaskPauseReason }
): Promise<ExecutiveTask> {
  const task = await getTask(taskId);
  if (!task) throw Object.assign(new Error("Task not found"), { code: "not_found" });
  const pauseReason = inferPauseReason(actor, opts?.reason);
  if (task.state === "running") {
    const status = await workerStatus();
    const liveLease = status.leases.some(
      (l) => l.taskId === taskId && new Date(l.expiresAt).getTime() > Date.now()
    );
    if (!liveLease) {
      return transitionTask({ taskId, to: "paused", actor, pauseReason });
    }
    return transitionTask({ taskId, to: "pause_requested", actor, pauseReason });
  }
  if (task.state === "queued") return transitionTask({ taskId, to: "paused", actor, pauseReason });
  if (task.state === "pause_requested") {
    const status = await workerStatus();
    const liveLease = status.leases.some(
      (l) => l.taskId === taskId && new Date(l.expiresAt).getTime() > Date.now()
    );
    if (!liveLease) return transitionTask({ taskId, to: "paused", actor, pauseReason });
  }
  return task;
}

export async function resumeTask(
  taskId: string,
  actor?: { id?: string; email?: string },
  opts?: { allowFounderPause?: boolean }
): Promise<ExecutiveTask> {
  const task = await getTask(taskId);
  if (!task) throw Object.assign(new Error("Task not found"), { code: "not_found" });
  const schedulerActor =
    actor?.email === "system-scheduler" || actor?.email === "system-scheduler@ifcdc.org";
  if (schedulerActor && task.pauseReason === "founder" && opts?.allowFounderPause !== true) {
    return task;
  }
  if (task.state === "paused" || task.state === "pause_requested") {
    return transitionTask({ taskId, to: "queued", actor, pauseReason: null });
  }
  return task;
}

export async function cancelTask(taskId: string, actor?: { id?: string; email?: string }): Promise<ExecutiveTask> {
  const task = await getTask(taskId);
  if (!task) throw Object.assign(new Error("Task not found"), { code: "not_found" });
  if (isTerminal(task.state)) return task;
  const cancelled = await transitionTask({ taskId, to: "cancelled", actor });
  await appendEvent(taskId, "cancelled_preserved", { unfinishedCursor: task.executionCursor }, actor);
  return cancelled;
}

export async function checkpointCompletedBoundary(opts: {
  taskId: string;
  stepId: string;
  cursor: string;
  snapshot: unknown;
}): Promise<string> {
  return insertCheckpoint(opts);
}

export async function resolveDependencies(taskId: string): Promise<ExecutiveTask> {
  const task = await getTask(taskId);
  if (!task) throw Object.assign(new Error("Task not found"), { code: "not_found" });
  if (task.state !== "awaiting_dependency") return task;
  const deps = await listDependencies(taskId);
  for (const depId of deps) {
    const dep = await getTask(depId);
    if (!dep || dep.state !== "completed") return task;
  }
  return transitionTask({ taskId, to: "queued" });
}

export async function inspectTask(taskId: string) {
  const task = await getTask(taskId);
  if (!task) return null;
  const [steps, events, deps] = await Promise.all([
    listSteps(taskId),
    listEvents(taskId),
    listDependencies(taskId),
  ]);
  return { task, steps, events, dependencies: deps };
}

export async function commandCenterSnapshot() {
  await ensureAuraExecutiveTaskTables();
  const tasks = await listTasks({ limit: 200 });
  const byState: Record<string, ExecutiveTask[]> = {};
  for (const task of tasks) {
    byState[task.state] = byState[task.state] || [];
    byState[task.state].push(task);
  }
  return {
    engineVersion: "2.0",
    tasks,
    byState,
    grantPipeline: tasks.filter((t) => t.grantQualified || t.kind.startsWith("grant_")),
  };
}

export async function founderReprioritize(
  taskId: string,
  priority: TaskPriority,
  version: number,
  actor: { id: string; email: string; role?: string }
): Promise<ExecutiveTask> {
  if (!isAuthenticatedFounder(actor)) {
    throw Object.assign(new Error("Founder required"), { code: "forbidden" });
  }
  return updateTaskPriority(taskId, priority, version);
}

export { listTasks, getTask };
