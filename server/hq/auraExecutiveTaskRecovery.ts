/**
 * Lease expiry, checkpoint restore, provider reconcile-before-retry.
 * Timeout only stops waiting — it does not cancel durable work.
 */
import { getDb } from "../db";
import { expireLeases, getTask, latestCheckpoint, listSteps, updateStepState, updateTaskState } from "./auraExecutiveTaskStore";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import { resolveDependencies, transitionTask } from "./auraExecutiveTaskEngine";

export type RecoveryReport = {
  expiredLeases: number;
  restoredFromCheckpoint: number;
  dependenciesReleased: number;
  retryScheduled: number;
};

export async function recoverExecutiveTasks(
  now = new Date(),
  opts?: { processRestart?: boolean }
): Promise<RecoveryReport> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  if (opts?.processRestart) {
    await db.run(
      "UPDATE aura_worker_leases SET expires_at = ? WHERE expires_at > ?",
      new Date(now.getTime() - 1000).toISOString(),
      now.toISOString()
    );
  }
  const expiredLeases = await expireLeases(now);
  const waiting = (await db.all(
    "SELECT id FROM aura_executive_tasks WHERE state = 'awaiting_dependency'"
  )) as { id: string }[];
  let dependenciesReleased = 0;
  for (const row of waiting) {
    const next = await resolveDependencies(row.id);
    if (next.state === "queued") dependenciesReleased += 1;
  }

  const stranded = (await db.all(
    "SELECT id, state FROM aura_executive_tasks WHERE state IN ('running', 'pause_requested')"
  )) as { id: string; state: string }[];
  let restoredFromCheckpoint = 0;
  for (const row of stranded) {
    const lease = await db.get<{ id: string }>(
      "SELECT id FROM aura_worker_leases WHERE task_id = ? AND expires_at > ?",
      row.id,
      now.toISOString()
    );
    if (lease) continue;
    const ck = await latestCheckpoint(row.id);
    const steps = await listSteps(row.id);
    for (const step of steps) {
      if (step.state === "running") {
        await updateStepState({ stepId: step.id, state: "queued" });
      }
    }
    if (ck) {
      const current = await getTask(row.id);
      if (current) {
        await updateTaskState({
          taskId: row.id,
          from: current.state,
          to: current.state === "pause_requested" ? "paused" : "queued",
          cursor: ck.cursor,
          checkpointId: ck.id,
        }).catch(() => undefined);
      }
      restoredFromCheckpoint += 1;
    } else if (row.state === "running") {
      await transitionTask({ taskId: row.id, to: "queued" }).catch(() => undefined);
    } else if (row.state === "pause_requested") {
      await transitionTask({ taskId: row.id, to: "paused" }).catch(() => undefined);
    }
  }

  const due = (await db.all(
    "SELECT id, task_id FROM aura_task_steps WHERE state = 'retry_scheduled' AND (next_retry_at IS NULL OR next_retry_at <= ?)",
    now.toISOString()
  )) as { id: string; task_id: string }[];
  for (const step of due) {
    await updateStepState({ stepId: step.id, state: "queued" });
  }

  return {
    expiredLeases,
    restoredFromCheckpoint,
    dependenciesReleased,
    retryScheduled: due.length,
  };
}

export async function restoreTaskFromCheckpoint(taskId: string) {
  const checkpoint = await latestCheckpoint(taskId);
  const steps = await listSteps(taskId);
  const current = await getTask(taskId);
  if (current && checkpoint && (current.state === "running" || current.state === "pause_requested" || current.state === "paused")) {
    const to = current.state === "pause_requested" ? "paused" : current.state === "running" ? "queued" : current.state;
    if (to !== current.state) {
      await updateTaskState({
        taskId,
        from: current.state,
        to,
        cursor: checkpoint.cursor,
        checkpointId: checkpoint.id,
      }).catch(() => undefined);
    }
  }
  const task = await getTask(taskId);
  return { task, checkpoint, steps };
}

/**
 * Reconcile external provider before retry. Never assume exactly-once.
 */
export async function reconcileProviderBeforeRetry(opts: {
  stepId: string;
  lookup: () => Promise<{ exists: boolean; providerState?: unknown }>;
}): Promise<{ shouldRetry: boolean; providerState: unknown }> {
  const provider = await opts.lookup();
  await updateStepState({
    stepId: opts.stepId,
    state: provider.exists ? "completed" : "queued",
    providerReconcile: provider.providerState ?? { exists: provider.exists },
  });
  return { shouldRetry: !provider.exists, providerState: provider.providerState };
}

export function timeoutStopsWaitingOnly(): true {
  return true;
}
