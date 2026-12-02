/**
 * Additive evidence repair: scan previously completed engine tasks.
 * If evidence is empty, append evidence_insufficient / blocked events.
 * Never DELETE old events. Does not rewrite history as completed success.
 * Founder-gated, or once on boot when AURA_EXECUTIVE_EVIDENCE_REPAIR=1.
 */
import crypto from "crypto";
import { getDb } from "../db";
import { isAuthenticatedFounder } from "./auraExecutiveTaskPolicy";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import { appendEvent, listEvents, listSteps, serializeSqliteWrite, updateStepState } from "./auraExecutiveTaskStore";
import { transitionTask } from "./auraExecutiveTaskEngine";
import { resultLacksRequiredResearchFields, stepResultLacksEvidence } from "./auraExecutiveTaskHqIntel";

export function isEvidenceRepairEnabled(): boolean {
  const v = (process.env.AURA_EXECUTIVE_EVIDENCE_REPAIR || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export type EvidenceRepairReport = {
  scanned: number;
  marked: number;
  skipped: number;
  bootOnce: boolean;
  notes: string;
  taskIds: string[];
};

function stepNeedsRepair(kind: string, resultJson: string | null): boolean {
  if (kind === "checkpoint" || kind === "notify_founder" || kind === "await_approval" || kind === "reconcile_provider") {
    return false;
  }
  if (!resultJson) return true;
  try {
    const parsed = JSON.parse(resultJson);
    if (stepResultLacksEvidence(kind, parsed)) return true;
    if (kind === "research" || kind === "assess" || kind === "grant_discover" || kind === "grant_verify") {
      return resultLacksRequiredResearchFields(parsed);
    }
    return false;
  } catch {
    return true;
  }
}

export async function repairInsufficientCompletedEvidence(opts?: {
  actor?: { id: string; email: string; role?: string };
  bootOnce?: boolean;
  force?: boolean;
}): Promise<EvidenceRepairReport> {
  await ensureAuraExecutiveTaskTables();
  const bootOnce = Boolean(opts?.bootOnce);
  if (bootOnce && !isEvidenceRepairEnabled() && !opts?.force) {
    return { scanned: 0, marked: 0, skipped: 0, bootOnce: true, notes: "repair flag off", taskIds: [] };
  }
  if (!bootOnce) {
    if (!opts?.actor || !isAuthenticatedFounder(opts.actor)) {
      throw Object.assign(new Error("Founder authentication required for evidence repair"), { code: "forbidden" });
    }
  }

  const db = await getDb();
  if (bootOnce) {
    const prior = await db.get<{ id: string }>(
      "SELECT id FROM aura_executive_repair_runs WHERE kind = 'evidence_insufficient' AND boot_once = 1 LIMIT 1"
    );
    if (prior && !opts?.force) {
      return {
        scanned: 0,
        marked: 0,
        skipped: 0,
        bootOnce: true,
        notes: "already_ran_boot_once",
        taskIds: [],
      };
    }
  }

  const tasks = (await db.all(
    "SELECT id, state FROM aura_executive_tasks WHERE state IN ('completed', 'blocked')"
  )) as { id: string; state: string }[];

  let marked = 0;
  const taskIds: string[] = [];
  for (const task of tasks) {
    const steps = await listSteps(task.id);
    const insufficient = steps.some((s) => stepNeedsRepair(s.kind, s.resultJson));
    if (!insufficient) continue;
    const events = await listEvents(task.id);
    const already = events.some((e) => String(e.event_type || e.eventType || "") === "evidence_insufficient");
    if (already && task.state === "blocked") continue;

    for (const step of steps) {
      if (!stepNeedsRepair(step.kind, step.resultJson)) continue;
      let parsed: unknown = null;
      try {
        parsed = step.resultJson ? JSON.parse(step.resultJson) : null;
      } catch {
        parsed = { parse_error: true };
      }
      await updateStepState({
        stepId: step.id,
        state: "blocked",
        result: {
          ...(parsed && typeof parsed === "object" ? (parsed as object) : { prior: parsed }),
          empty_evidence: true,
          blocked_reason: "evidence_insufficient",
          repaired: true,
          prior_step_state: step.state,
        },
      });
    }

    await appendEvent(
      task.id,
      "evidence_insufficient",
      {
        reason: "completed_or_blocked_without_durable_evidence",
        priorState: task.state,
        blocked: true,
        historyPreserved: true,
      },
      opts?.actor
    );
    if (task.state === "completed") {
      await transitionTask({ taskId: task.id, to: "blocked", actor: opts?.actor }).catch(() => undefined);
    }
    marked += 1;
    taskIds.push(task.id);
  }

  await serializeSqliteWrite(async () => {
    await db.run(
      `INSERT INTO aura_executive_repair_runs (id, kind, actor, boot_once, scanned, marked, notes, created_at)
       VALUES (?, 'evidence_insufficient', ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      opts?.actor?.email ?? (bootOnce ? "boot" : "unknown"),
      bootOnce ? 1 : 0,
      tasks.length,
      marked,
      "additive repair; old events retained",
      new Date().toISOString()
    );
  });

  return {
    scanned: tasks.length,
    marked,
    skipped: tasks.length - marked,
    bootOnce,
    notes: "additive repair; old events retained; isolated tests ≠ production operational readiness",
    taskIds,
  };
}

export async function maybeRepairEvidenceOnBoot(): Promise<void> {
  if (!isEvidenceRepairEnabled()) return;
  try {
    const report = await repairInsufficientCompletedEvidence({ bootOnce: true });
    console.log(
      `[aura-exec] evidence repair boot-once scanned=${report.scanned} marked=${report.marked} notes=${report.notes}`
    );
  } catch (err) {
    console.warn("[aura-exec] evidence repair skipped:", err instanceof Error ? err.message : err);
  }
}
