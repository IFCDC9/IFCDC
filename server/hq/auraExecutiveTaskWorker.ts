/**
 * Worker: atomic claim, renewable lease, fencing, checkpoints at completed boundaries.
 * DB transactions are closed before AI/network.
 */
import crypto from "crypto";
import {
  HEARTBEAT_MS,
  LEASE_MS,
  PILOT_CONCURRENCY,
  type StepKind,
  type TaskStep,
} from "./auraExecutiveTaskTypes";
import { assertStepKindAllowed, isAuraExecutiveTasksEnabled, isForbiddenStepKind } from "./auraExecutiveTaskPolicy";
import {
  appendEvent,
  claimNextStep,
  heartbeatLease,
  queuedHigherPriorityThan,
  releaseLease,
  updateStepState,
  workerStatus,
} from "./auraExecutiveTaskStore";
import { checkpointCompletedBoundary, getTask, transitionTask } from "./auraExecutiveTaskEngine";
import { reserveBudget, reconcileBudget } from "./auraExecutiveTaskBudget";
import { requestFounderApproval } from "./auraExecutiveTaskApprovals";
import { enqueueFounderNotification, shouldDedupeNotify } from "./auraExecutiveTaskNotifications";
import { hqStepExecutors, isExecutiveTaskAiEnabled } from "./auraExecutiveTaskExecutors";
import { haltMeteredAi, HQ_PROVIDER_PRICE_TABLE, ensureMeteredAiHaltLoaded, isMeteredAiHalted } from "./auraExecutiveTaskAiMeter";
import { stepResultLacksEvidence } from "./auraExecutiveTaskHqIntel";

export type StepExecutor = (step: TaskStep) => Promise<{
  result: unknown;
  costCents?: number | null;
  milestone?: string;
}>;

export { stepResultLacksEvidence };

const defaultExecutors: Record<string, StepExecutor> = { ...hqStepExecutors };

let executors: Record<string, StepExecutor> = { ...defaultExecutors };
let costEstimates: Record<string, number> = {};

export function setExecutiveStepExecutors(next: Partial<Record<string, StepExecutor>> | null): void {
  executors = { ...defaultExecutors };
  if (!next) return;
  for (const [key, value] of Object.entries(next)) {
    if (value) executors[key] = value;
  }
}

export function setExecutiveCostEstimates(next: Record<string, number> | null): void {
  costEstimates = next ? { ...next } : {};
}

function estimatedCostCents(kind: string): number | null {
  if (costEstimates[kind] != null) return costEstimates[kind];
  if (!isExecutiveTaskAiEnabled() || isMeteredAiHalted() || HQ_PROVIDER_PRICE_TABLE == null) return 0;
  return null;
}

function backoffMs(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs && retryAfterMs > 0) return retryAfterMs;
  const base = Math.min(60_000, 1_000 * 2 ** Math.max(0, attempt));
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

export async function runWorkerTick(opts?: {
  workerId?: string;
  maxConcurrent?: number;
  leaseMs?: number;
  preferGrantSlot?: boolean;
}): Promise<{ claimed: number; completed: number; blocked: number }> {
  if (!isAuraExecutiveTasksEnabled() && process.env.NODE_ENV !== "test" && process.env.IFCDC_GRANTS_QA !== "1") {
    return { claimed: 0, completed: 0, blocked: 0 };
  }
  await ensureMeteredAiHaltLoaded();
  const workerId = opts?.workerId || `aura-exec-${crypto.randomUUID().slice(0, 8)}`;
  const maxConcurrent = opts?.maxConcurrent ?? PILOT_CONCURRENCY;
  const status = await workerStatus();
  const liveLeases = status.leases.filter((l) => new Date(l.expiresAt).getTime() > Date.now()).length;
  const globalBusy = Math.max(status.running, liveLeases);
  const slots = Math.max(0, Math.min(maxConcurrent, PILOT_CONCURRENCY - globalBusy));
  const claims: Array<{ taskId: string; step: TaskStep; leaseId: string; fencingToken: number }> = [];
  for (let i = 0; i < slots; i++) {
    const grantSlotNeeded = opts?.preferGrantSlot !== false && i === slots - 1;
    const claim = await claimNextStep({
      workerId,
      leaseMs: opts?.leaseMs ?? LEASE_MS,
      preferGrantSlot: grantSlotNeeded && claims.length > 0,
    });
    if (!claim) break;
    claims.push({
      taskId: claim.task.id,
      step: claim.step,
      leaseId: claim.lease.id,
      fencingToken: claim.lease.fencingToken,
    });
  }
  const outcomes = await Promise.all(
    claims.map((claim) =>
      executeClaim(claim.taskId, claim.step, claim.leaseId, claim.fencingToken, opts?.leaseMs ?? LEASE_MS)
    )
  );
  return {
    claimed: claims.length,
    completed: outcomes.filter((o) => o === "completed").length,
    blocked: outcomes.filter((o) => o === "blocked").length,
  };
}

async function commitIfFenced(
  stepId: string,
  fencingToken: number,
  patch: Parameters<typeof updateStepState>[0]
): Promise<boolean> {
  return updateStepState({
    ...patch,
    stepId,
    fencingToken,
    requireLiveLease: true,
  });
}

async function executeClaim(
  taskId: string,
  step: TaskStep,
  leaseId: string,
  fencingToken: number,
  leaseMs: number
): Promise<"completed" | "blocked" | "failed" | "paused"> {
  if (isForbiddenStepKind(step.kind)) {
    await updateStepState({ stepId: step.id, state: "failed", result: { error: "forbidden_action" } });
    await transitionTask({ taskId, to: "failed" });
    await releaseLease(leaseId, fencingToken);
    return "failed";
  }
  assertStepKindAllowed(step.kind);
  const hb = setInterval(() => {
    void heartbeatLease(leaseId, fencingToken, leaseMs);
  }, HEARTBEAT_MS);
  if (typeof hb.unref === "function") hb.unref();
  try {
    const live = await heartbeatLease(leaseId, fencingToken, leaseMs);
    if (!live) {
      await appendEvent(taskId, "fenced_out", { stepId: step.id, fencingToken });
      return "blocked";
    }
    const pauseCheck = await getTask(taskId);
    if (pauseCheck?.state === "pause_requested") {
      await transitionTask({
        taskId,
        to: "paused",
        actor: { email: "system-scheduler" },
        pauseReason: pauseCheck.pauseReason,
      }).catch(() => undefined);
      await releaseLease(leaseId, fencingToken);
      return "paused";
    }
    if (step.kind === "await_approval") {
      await requestFounderApproval({
        taskId,
        actionType: "grant_package_ready",
        destination: "founder_command_center",
        payload: step.payloadJson ? JSON.parse(step.payloadJson) : { stepId: step.id },
      });
      await commitIfFenced(step.id, fencingToken, { stepId: step.id, state: "awaiting_approval", result: { waiting: true } });
      await releaseLease(leaseId, fencingToken);
      return "blocked";
    }
    const reservation = await reserveBudget({
      taskId,
      cents: estimatedCostCents(step.kind),
      note: `step:${step.kind}`,
    });
    if (!reservation.ok) {
      if (reservation.reason !== "unknown_price") {
        await transitionTask({ taskId, to: "blocked" });
        await commitIfFenced(step.id, fencingToken, { stepId: step.id, state: "blocked", result: { budget: reservation.reason } });
        if (!shouldDedupeNotify(`budget:${taskId}`, 60 * 60_000)) {
          await enqueueFounderNotification({
            eventId: `budget-exhausted:${taskId}`,
            taskId,
            channel: "email",
            body: "An executive assignment is blocked because the AURA usage budget is exhausted. Open Command Center.",
            critical: true,
          });
        }
        await releaseLease(leaseId, fencingToken);
        return "blocked";
      }
    }
    const exec = executors[step.kind] || defaultExecutors.research;
    const output = await exec(step);
    const stillOwns = await heartbeatLease(leaseId, fencingToken, leaseMs);
    if (!stillOwns) {
      await appendEvent(taskId, "fenced_out", { stepId: step.id, fencingToken, stale: true });
      return "blocked";
    }
    if (reservation.ok) {
      if (output.costCents == null) {
        haltMeteredAi("missing_provider_usage");
        await commitIfFenced(step.id, fencingToken, {
          stepId: step.id,
          state: "blocked",
          result: { error: "unverified_cost", preserved: true, costCents: null },
        });
        await transitionTask({ taskId, to: "blocked" });
        await releaseLease(leaseId, fencingToken);
        return "blocked";
      }
      await reconcileBudget(reservation.reservationId, output.costCents);
    } else if (output.costCents == null && (isExecutiveTaskAiEnabled() || reservation.reason === "unknown_price")) {
      haltMeteredAi(reservation.reason || "unverified_cost");
      await commitIfFenced(step.id, fencingToken, {
        stepId: step.id,
        state: "blocked",
        result: { error: "unverified_cost", preserved: true, costCents: null },
      });
      await transitionTask({ taskId, to: "blocked" });
      await releaseLease(leaseId, fencingToken);
      return "blocked";
    }
    const mergedResult = {
      ...((output.result as object) || {}),
      milestone: output.milestone,
      costCents: output.costCents ?? 0,
    };
    if (stepResultLacksEvidence(step.kind, mergedResult)) {
      await commitIfFenced(step.id, fencingToken, {
        stepId: step.id,
        state: "blocked",
        result: { ...mergedResult, empty_evidence: true, blocked_reason: (mergedResult as { blocked_reason?: string }).blocked_reason || "evidence_insufficient" },
      });
      await transitionTask({ taskId, to: "blocked" });
      await appendEvent(taskId, "evidence_insufficient", { stepId: step.id, kind: step.kind });
      await enqueueFounderNotification({
        eventId: `task-empty-evidence:${taskId}`,
        taskId,
        channel: "email",
        body: "An AURA executive assignment is blocked without durable evidence. Open Command Center.",
      });
      await releaseLease(leaseId, fencingToken);
      return "blocked";
    }
    const committed = await commitIfFenced(step.id, fencingToken, {
      stepId: step.id,
      state: "completed",
      result: mergedResult,
    });
    if (!committed) {
      await appendEvent(taskId, "fenced_out", { stepId: step.id, fencingToken, stale: true });
      return "blocked";
    }
    await checkpointCompletedBoundary({
      taskId,
      stepId: step.id,
      cursor: `step:${step.seq}:complete`,
      snapshot: { stepId: step.id, kind: step.kind, milestone: output.milestone },
    });
    if (step.kind === "notify_founder") {
      await enqueueFounderNotification({
        eventId: `task-step:${step.id}`,
        taskId,
        channel: "email",
        body: "An AURA executive assignment completed a milestone. Open Command Center for evidence.",
      });
    }
    const { listSteps } = await import("./auraExecutiveTaskStore");
    const steps = await listSteps(taskId);
    const remaining = steps.filter((s) => s.state !== "completed" && s.state !== "cancelled");
    if (remaining.length > 0) {
      const live = await getTask(taskId);
      const yieldForP0 = await queuedHigherPriorityThan(taskId);
      if (live?.state === "pause_requested" || yieldForP0) {
        await transitionTask({
          taskId,
          to: "paused",
          pauseReason: live?.pauseReason || "scheduler_preempt",
          actor: { email: "system-scheduler" },
        }).catch(() => undefined);
        await releaseLease(leaseId, fencingToken);
        return "paused";
      }
      if (live?.state === "running") {
        await transitionTask({
          taskId,
          to: "queued",
          actor: { email: "system-scheduler" },
        }).catch(() => undefined);
      }
      await releaseLease(leaseId, fencingToken);
      return "completed";
    }
    if (remaining.length === 0) {
      const emptyEvidence = steps.some((s) => {
        if (!s.resultJson) return stepResultLacksEvidence(s.kind, null);
        try {
          return stepResultLacksEvidence(s.kind, JSON.parse(s.resultJson));
        } catch {
          return true;
        }
      });
      if (emptyEvidence) {
        await transitionTask({ taskId, to: "blocked" });
        await appendEvent(taskId, "empty_evidence", { reason: "completed_steps_without_grant_center_or_research_evidence" });
        await enqueueFounderNotification({
          eventId: `task-empty-evidence:${taskId}`,
          taskId,
          channel: "email",
          body: "An AURA executive assignment finished steps without durable evidence. It is blocked, not completed. Open Command Center.",
        });
      } else {
        await transitionTask({ taskId, to: "completed" });
        await enqueueFounderNotification({
          eventId: `task-complete:${taskId}`,
          taskId,
          channel: "email",
          body: "An AURA executive assignment completed. Open Command Center for the report.",
        });
      }
    }
    await releaseLease(leaseId, fencingToken);
    return "completed";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const retryCount = step.retryCount + 1;
    if (step.retrySafe && retryCount <= 3) {
      const delay = backoffMs(retryCount);
      await commitIfFenced(step.id, fencingToken, {
        stepId: step.id,
        state: "retry_scheduled",
        retryCount,
        nextRetryAt: new Date(Date.now() + delay).toISOString(),
        result: { error: message },
      });
      await transitionTask({ taskId, to: "retry_scheduled" }).catch(() => undefined);
    } else {
      await commitIfFenced(step.id, fencingToken, { stepId: step.id, state: "failed", result: { error: message }, retryCount });
      await transitionTask({ taskId, to: "failed" }).catch(() => undefined);
    }
    await releaseLease(leaseId, fencingToken).catch(() => undefined);
    return "failed";
  } finally {
    clearInterval(hb);
  }
}

export async function retryFailedStep(step: TaskStep, lookupProvider: () => Promise<{ exists: boolean }>): Promise<void> {
  const { reconcileProviderBeforeRetry } = await import("./auraExecutiveTaskRecovery");
  await reconcileProviderBeforeRetry({ stepId: step.id, lookup: lookupProvider });
}

export function stepKindLabel(kind: StepKind): string {
  return kind.replace(/_/g, " ");
}
