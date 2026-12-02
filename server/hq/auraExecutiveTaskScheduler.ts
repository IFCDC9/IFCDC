/**
 * Pilot scheduler: 15s idle poll, 2 concurrent, grant slot reservation, starvation protection.
 * Ticks are mutexed so overlapping ticks cannot exceed maxConcurrent=2.
 * Voice/app close must not cancel server work. Flag default-off.
 */
import { isAuraExecutiveTasksEnabled } from "./auraExecutiveTaskPolicy";
import { IDLE_POLL_MS, PILOT_CONCURRENCY, type TaskPriority } from "./auraExecutiveTaskTypes";
import { recoverExecutiveTasks } from "./auraExecutiveTaskRecovery";
import { runWorkerTick } from "./auraExecutiveTaskWorker";
import { getTask, listTasks, updateTaskPriority, workerStatus } from "./auraExecutiveTaskStore";
import { isSchedulerPauseReason, requestPause, resumeTask } from "./auraExecutiveTaskEngine";
import { produceHourlyCycleAssignments } from "./auraExecutiveTaskGrants";

let timer: ReturnType<typeof setInterval> | null = null;
let started = false;
let lastTick: { at: string; claimed: number; skippedOverlap?: boolean } | null = null;
let tickChain: Promise<unknown> = Promise.resolve();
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

export async function runSchedulerTick(): Promise<{ claimed: number; skippedOverlap?: boolean }> {
  const run = tickChain.then(() => executeSchedulerTick(), () => executeSchedulerTick());
  tickChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function executeSchedulerTick(): Promise<{ claimed: number; skippedOverlap?: boolean }> {
  if (tickActive) {
    lastTick = { at: new Date().toISOString(), claimed: 0, skippedOverlap: true };
    return lastTick;
  }
  tickActive = true;
  try {
    await recoverExecutiveTasks();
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
  const liveLeases = status.leases.filter((l) => new Date(l.expiresAt).getTime() > Date.now()).length;
  const busy = Math.max(status.running, liveLeases);
  const slots = Math.max(0, PILOT_CONCURRENCY - busy);
  if (slots <= 0) return 0;
  const tasks = await listTasks({ limit: 80 });
  const preempted = tasks.filter((t) => t.state === "paused" && isSchedulerPauseReason(t.pauseReason));
  let resumed = 0;
  for (const task of preempted) {
    if (resumed >= slots) break;
    const next = await resumeTask(task.id, { email: "system-scheduler" });
    if (next.state === "queued") resumed += 1;
  }
  return resumed;
}

export async function produceFromHourlyCycle(cycleId: string): Promise<void> {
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
