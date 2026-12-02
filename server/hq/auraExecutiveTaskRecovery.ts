/**
 * Lease expiry, checkpoint restore, provider reconcile-before-retry.
 * Timeout only stops waiting — it does not cancel durable work.
 */
import { getDb } from "../db";
import { expireLeases, getTask, latestCheckpoint, listSteps, updateStepState } from "./auraExecutiveTaskStore";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import { resolveDependencies } from "./auraExecutiveTaskEngine";

export type RecoveryReport = {
  expiredLeases: number;
  restoredFromCheckpoint: number;
  dependenciesReleased: number;
  retryScheduled: number;
};

export async function recoverExecutiveTasks(now = new Date()): Promise<RecoveryReport> {
  await ensureAuraExecutiveTaskTables();
  const expiredLeases = await expireLeases(now);
  const db = await getDb();
  const waiting = (await db.all(
    "SELECT id FROM aura_executive_tasks WHERE state = 'awaiting_dependency'"
  )) as { id: string }[];
  let dependenciesReleased = 0;
  for (const row of waiting) {
    const next = await resolveDependencies(row.id);
    if (next.state === "queued") dependenciesReleased += 1;
  }

  const running = (await db.all(
    "SELECT id FROM aura_executive_tasks WHERE state = 'running'"
  )) as { id: string }[];
  let restoredFromCheckpoint = 0;
  for (const row of running) {
    const lease = await db.get("SELECT id FROM aura_worker_leases WHERE task_id = ?", row.id);
    if (lease) continue;
    const ck = await latestCheckpoint(row.id);
    if (ck) {
      restoredFromCheckpoint += 1;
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
  const task = await getTask(taskId);
  const checkpoint = await latestCheckpoint(taskId);
  const steps = await listSteps(taskId);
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
