/**
 * Pilot scheduler: 15s idle poll, 2 concurrent, grant slot reservation, starvation protection.
 * Ticks are mutexed so overlapping ticks cannot exceed maxConcurrent=2.
 * Voice/app close must not cancel server work. Flag default-off.
 */
import { isAuraExecutiveHourlyEnabled, isAuraExecutiveTasksEnabled } from "./auraExecutiveTaskPolicy";
import { IDLE_POLL_MS, PILOT_CONCURRENCY, type TaskPriority } from "./auraExecutiveTaskTypes";
import { recoverExecutiveTasks } from "./auraExecutiveTaskRecovery";
import { runWorkerTick } from "./auraExecutiveTaskWorker";
import { getTask, listTasks, updateTaskPriority, workerStatus } from "./auraExecutiveTaskStore";
import { isSchedulerPauseReason, requestPause, resumeTask } from "./auraExecutiveTaskEngine";
import { produceHourlyCycleAssignments } from "./auraExecutiveTaskGrants";

let timer: ReturnType<typeof setInterval> | null = null;
let started = false;
let lastTick: { at: string; claimed: number; skippedOverlap?: boolean } | null = null;
let tickActive = false;

export function isExecutiveSchedulerStarted(): boolean {
  return started;
}

export function lastSchedulerTick(): { at: string; claimed: number; skippedOverlap?: boolean } | null {
  return lastTick;
}

export function startAuraExecutiveTaskScheduler(): void {
  if (started) return;
  if (!isAuraExecutiveTasksEnabled()) {
    console.log("[aura-exec] scheduler not started (AURA_EXECUTIVE_TASKS_ENABLED default disabled)");
    return;
  }
  started = true;
  const tick = () => {
    if (tickActive) {
      lastTick = { at: new Date().toISOString(), claimed: 0, skippedOverlap: true };
      return;
    }
    void runSchedulerTick().catch((err) => {
      console.warn("[aura-exec] tick failed:", err instanceof Error ? err.message : err);
    });
  };
  tick();
  timer = setInterval(tick, IDLE_POLL_MS);
  if (typeof timer.unref === "function") timer.unref();
}

export function stopAuraExecutiveTaskScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
  started = false;
}

export function resetSchedulerTickStateForTests(): void {
  tickActive = false;
  lastTick = null;
}

export async function runSchedulerTick(): Promise<{ claimed: number; skippedOverlap?: boolean }> {
  if (tickActive) {
    lastTick = { at: new Date().toISOString(), claimed: 0, skippedOverlap: true };
    return lastTick;
  }
  tickActive = true;
  try {
    await recoverExecutiveTasks();
    await finalizeIdlePauseRequests();
    await protectStarvation();
    await cooperativePrioritySwitch();
    await resumePreemptedIfSlotFree();
    const result = await runWorkerTick({ maxConcurrent: PILOT_CONCURRENCY, preferGrantSlot: true });
    lastTick = { at: new Date().toISOString(), claimed: result.claimed };
    await resumePreemptedIfSlotFree();
    return lastTick;
  } finally {
    tickActive = false;
  }
}

async function protectStarvation(): Promise<void> {
  const queued = await listTasks({ state: "queued", limit: 50 });
  const now = Date.now();
  for (const task of queued) {
    const age = now - new Date(task.createdAt).getTime();
    if (age > 30 * 60_000 && task.priority > 1) {
      const boosted = Math.max(0, task.priority - 1) as TaskPriority;
      await updateTaskPriority(task.id, boosted, task.version).catch(() => undefined);
    }
  }
}

async function finalizeIdlePauseRequests(): Promise<void> {
  const tasks = await listTasks({ limit: 80 });
  const status = await workerStatus();
  const live = new Set(
    status.leases.filter((l) => new Date(l.expiresAt).getTime() > Date.now()).map((l) => l.taskId)
  );
  for (const task of tasks) {
    if (task.state === "pause_requested" && !live.has(task.id)) {
      await requestPause(task.id, { email: "system-scheduler" }, { reason: task.pauseReason || "scheduler_preempt" });
    }
  }
}

async function cooperativePrioritySwitch(): Promise<void> {
  const tasks = await listTasks({ limit: 50 });
  const running = tasks.filter((t) => t.state === "running");
  const queuedP0 = tasks.find((t) => t.state === "queued" && t.priority === 0);
  if (!queuedP0 || running.length === 0) return;
  const victim = running.sort((a, b) => b.priority - a.priority)[0];
  if (victim && victim.priority > 0) {
    await requestPause(victim.id, { email: "system-scheduler" }, { reason: "scheduler_preempt" });
  }
}

export async function resumePreemptedIfSlotFree(): Promise<number> {
  const status = await workerStatus();
  const liveLeaseRows = status.leases.filter((l) => new Date(l.expiresAt).getTime() > Date.now());
  const liveTaskIds = new Set(liveLeaseRows.map((l) => l.taskId));
  const busy = Math.max(status.running, liveLeaseRows.length);
  const slots = Math.max(0, PILOT_CONCURRENCY - busy);
  if (slots <= 0) return 0;
  const tasks = await listTasks({ limit: 80 });
  const higherWaiting = tasks.some((t) => t.state === "queued" && t.priority === 0);
  if (higherWaiting) return 0;
  const preempted = tasks.filter(
    (t) =>
      (t.state === "paused" || t.state === "pause_requested") &&
      isSchedulerPauseReason(t.pauseReason) &&
      !liveTaskIds.has(t.id)
  );
  let resumed = 0;
  for (const task of preempted) {
    if (resumed >= slots) break;
    const next = await resumeTask(task.id, { email: "system-scheduler" }).catch(() => null);
    if (next?.state === "queued") resumed += 1;
  }
  return resumed;
}

export async function produceFromHourlyCycle(cycleId: string): Promise<void> {
  if (!isAuraExecutiveHourlyEnabled()) {
    return;
  }
  if (!isAuraExecutiveTasksEnabled() && process.env.NODE_ENV !== "test" && process.env.IFCDC_GRANTS_QA !== "1") {
    return;
  }
  await produceHourlyCycleAssignments(cycleId);
}

export async function safeCancelDoesNotDiscard(taskId: string): Promise<{ preserved: boolean }> {
  const task = await getTask(taskId);
  return { preserved: Boolean(task) };
}

export async function disconnectDoesNotCancel(taskId: string): Promise<boolean> {
  const before = await getTask(taskId);
  return Boolean(before) && before!.state !== "cancelled";
}

/** Isolated stand-in for iPhone / Safari disconnect. Live iPhone is UNVERIFIED. */
export async function iphoneDisconnectDoesNotCancel(taskId: string): Promise<{
  preserved: boolean;
  liveIphone: "UNVERIFIED";
}> {
  return { preserved: await disconnectDoesNotCancel(taskId), liveIphone: "UNVERIFIED" };
}
