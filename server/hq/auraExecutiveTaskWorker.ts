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
  releaseLease,
  updateStepState,
  workerStatus,
} from "./auraExecutiveTaskStore";
import { checkpointCompletedBoundary, transitionTask } from "./auraExecutiveTaskEngine";
import { reserveBudget, reconcileBudget } from "./auraExecutiveTaskBudget";
import { requestFounderApproval } from "./auraExecutiveTaskApprovals";
import { enqueueFounderNotification, shouldDedupeNotify } from "./auraExecutiveTaskNotifications";

export type StepExecutor = (step: TaskStep) => Promise<{
  result: unknown;
  costCents?: number | null;
  milestone?: string;
}>;

function payloadObject(step: TaskStep): Record<string, unknown> {
  if (!step.payloadJson) return {};
  try {
    const parsed = JSON.parse(step.payloadJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function grantCenterEvidenceFromPayload(step: TaskStep): {
  opportunityId: string;
  grantCenterRow: boolean;
  empty_evidence: boolean;
} {
  const payload = payloadObject(step);
  const opportunityId = String(payload.opportunityId || payload.id || "").trim();
  const grantCenterRow = Boolean(opportunityId && opportunityId !== "Unknown");
  return {
    opportunityId: grantCenterRow ? opportunityId : "Unknown",
    grantCenterRow,
    empty_evidence: !grantCenterRow,
  };
}

export function stepResultLacksEvidence(kind: string, result: unknown): boolean {
  if (kind === "checkpoint" || kind === "notify_founder" || kind === "await_approval" || kind === "reconcile_provider") {
    return false;
  }
  if (!result || typeof result !== "object") return true;
  return (result as { empty_evidence?: boolean }).empty_evidence === true;
}

const defaultExecutors: Record<string, StepExecutor> = {
  research: async (step) => {
    const evidence = grantCenterEvidenceFromPayload(step);
    return {
      result: { kind: "research", note: "stub executor — no live research retrieval", payload: step.payloadJson, ...evidence },
      costCents: 0,
      milestone: evidence.empty_evidence ? "empty_evidence" : "research_complete",
    };
  },
  assess: async (step) => {
    const evidence = grantCenterEvidenceFromPayload(step);
    return {
      result: { kind: "assess", unknownPreserved: true, payload: step.payloadJson, ...evidence },
      costCents: 0,
      milestone: evidence.empty_evidence ? "empty_evidence" : "assessment_complete",
    };
  },
  draft: async (step) => ({
    result: { kind: "draft", founderApprovalRequired: true, payload: step.payloadJson, empty_evidence: false },
    costCents: 0,
    milestone: "draft_complete",
  }),
  checkpoint: async () => ({ result: { kind: "checkpoint" }, costCents: 0, milestone: "checkpoint" }),
  notify_founder: async (step) => ({
    result: { kind: "notify_founder", queued: true, payload: step.payloadJson },
    costCents: 0,
    milestone: "founder_notified",
  }),
  await_approval: async (step) => ({
    result: { kind: "await_approval", payload: step.payloadJson },
    costCents: 0,
    milestone: "awaiting_founder",
  }),
  grant_discover: async (step) => {
    const evidence = grantCenterEvidenceFromPayload(step);
    return {
      result: { kind: "grant_discover", invented: false, payload: step.payloadJson, ...evidence },
      costCents: 0,
      milestone: evidence.empty_evidence ? "empty_evidence" : "grants_discovered",
    };
  },
  grant_verify: async (step) => {
    const evidence = grantCenterEvidenceFromPayload(step);
    return {
      result: { kind: "grant_verify", unknownStaysUnknown: true, payload: step.payloadJson, ...evidence },
      costCents: 0,
      milestone: evidence.empty_evidence ? "empty_evidence" : "grants_verified",
    };
  },
  grant_package: async (step) => ({
    result: { kind: "grant_package", submitted: false, payload: step.payloadJson, empty_evidence: false },
    costCents: 0,
    milestone: "package_ready",
  }),
  reconcile_provider: async (step) => ({
    result: { kind: "reconcile_provider", payload: step.payloadJson },
    costCents: 0,
    milestone: "provider_reconciled",
  }),
};

let executors: Record<string, StepExecutor> = { ...defaultExecutors };

export function setExecutiveStepExecutors(next: Partial<Record<string, StepExecutor>> | null): void {
  executors = { ...defaultExecutors };
  if (!next) return;
  for (const [key, value] of Object.entries(next)) {
    if (value) executors[key] = value;
  }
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
  const workerId = opts?.workerId || `aura-exec-${crypto.randomUUID().slice(0, 8)}`;
  const maxConcurrent = opts?.maxConcurrent ?? PILOT_CONCURRENCY;
  const status = await workerStatus();
  const slots = Math.max(0, maxConcurrent - status.leases.filter((l) => new Date(l.expiresAt).getTime() > Date.now()).length);
  let claimed = 0;
  let completed = 0;
  let blocked = 0;
  for (let i = 0; i < slots; i++) {
    const grantSlotNeeded =
      opts?.preferGrantSlot !== false && status.leases.every((l) => true) && i === slots - 1;
    const claim = await claimNextStep({
      workerId,
      leaseMs: opts?.leaseMs ?? LEASE_MS,
      preferGrantSlot: grantSlotNeeded && claimed > 0,
    });
    if (!claim) break;
    claimed += 1;
    const outcome = await executeClaim(claim.task.id, claim.step, claim.lease.id, claim.lease.fencingToken, opts?.leaseMs ?? LEASE_MS);
    if (outcome === "completed") completed += 1;
    if (outcome === "blocked") blocked += 1;
  }
  return { claimed, completed, blocked };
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
    if (step.kind === "await_approval") {
      await requestFounderApproval({
        taskId,
        actionType: "grant_package_ready",
        destination: "founder_command_center",
        payload: step.payloadJson ? JSON.parse(step.payloadJson) : { stepId: step.id },
      });
      await updateStepState({ stepId: step.id, state: "awaiting_approval", result: { waiting: true } });
      await releaseLease(leaseId, fencingToken);
      return "blocked";
    }
    const reservation = await reserveBudget({
      taskId,
      cents: 0,
      note: `step:${step.kind}`,
    });
    if (!reservation.ok && reservation.reason !== "unknown_price") {
      await transitionTask({ taskId, to: "blocked" });
      await updateStepState({ stepId: step.id, state: "blocked", result: { budget: reservation.reason } });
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
    const exec = executors[step.kind] || defaultExecutors.research;
    const output = await exec(step);
    if (reservation.ok) {
      await reconcileBudget(reservation.reservationId, output.costCents ?? 0);
    } else if (output.costCents == null) {
      await updateStepState({
        stepId: step.id,
        state: "blocked",
        result: { error: "unknown_price", preserved: true },
      });
      await transitionTask({ taskId, to: "blocked" });
      await releaseLease(leaseId, fencingToken);
      return "blocked";
    }
    await updateStepState({
      stepId: step.id,
      state: "completed",
      result: { ...((output.result as object) || {}), milestone: output.milestone },
    });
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
      await updateStepState({
        stepId: step.id,
        state: "retry_scheduled",
        retryCount,
        nextRetryAt: new Date(Date.now() + delay).toISOString(),
        result: { error: message },
      });
      await transitionTask({ taskId, to: "retry_scheduled" }).catch(() => undefined);
    } else {
      await updateStepState({ stepId: step.id, state: "failed", result: { error: message }, retryCount });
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
