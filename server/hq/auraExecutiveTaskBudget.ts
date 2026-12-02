/**
 * Usage budget: atomic reservation before metered work; reconcile after.
 * Increases require Founder. Unknown price stops the request and preserves checkpoints.
 */
import crypto from "crypto";
import { getDb } from "../db";
import { serializeSqliteWrite } from "./auraExecutiveTaskStore";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import {
  DEFAULT_DAILY_BUDGET_CENTS,
  DEFAULT_WINDOW_BUDGET_CENTS,
} from "./auraExecutiveTaskTypes";
import { isAuthenticatedFounder } from "./auraExecutiveTaskPolicy";

export type BudgetPolicy = {
  dailyBudgetCents: number;
  window30dBudgetCents: number;
  perTaskBudgetCents: number;
};

export async function getBudgetPolicy(): Promise<BudgetPolicy> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const row = await db.get<{ value_json: string }>(
    "SELECT value_json FROM aura_execution_policies WHERE key = ?",
    "pilot"
  );
  const parsed = row?.value_json ? (JSON.parse(row.value_json) as Record<string, number>) : {};
  return {
    dailyBudgetCents: Number(parsed.dailyBudgetCents ?? DEFAULT_DAILY_BUDGET_CENTS),
    window30dBudgetCents: Number(parsed.window30dBudgetCents ?? DEFAULT_WINDOW_BUDGET_CENTS),
    perTaskBudgetCents: Number(parsed.perTaskBudgetCents ?? 50),
  };
}

async function sumWindow(sinceIso: string): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ s: number }>(
    "SELECT COALESCE(SUM(cents), 0) as s FROM aura_usage_ledger WHERE created_at >= ?",
    sinceIso
  );
  return Number(row?.s ?? 0);
}

export async function budgetSnapshot(): Promise<{
  policy: BudgetPolicy;
  dailyUsedCents: number;
  windowUsedCents: number;
  meterHonesty: string;
}> {
  const policy = await getBudgetPolicy();
  const now = Date.now();
  const dailyUsedCents = await sumWindow(new Date(now - 24 * 60 * 60_000).toISOString());
  const windowUsedCents = await sumWindow(new Date(now - 30 * 24 * 60 * 60_000).toISOString());
  return {
    policy,
    dailyUsedCents,
    windowUsedCents,
    meterHonesty:
      "Ledger increments only when reserveBudget writes aura_usage_ledger. Actual cents require provider usage JSON plus an HQ price table (absent — UNVERIFIED). Do not treat reserved ceilings as charges. AURA_EXECUTIVE_TASK_AI default off. Isolated tests use a temp IFCDC_DATA_DIR.",
  };
}

export async function reserveBudget(opts: {
  taskId: string;
  cents: number | null;
  note: string;
}): Promise<{ ok: true; reservationId: string } | { ok: false; reason: string }> {
  if (opts.cents == null || !Number.isFinite(opts.cents) || opts.cents < 0) {
    return { ok: false, reason: "unknown_price" };
  }
  await ensureAuraExecutiveTaskTables();
  return serializeSqliteWrite(async () => {
    const snap = await budgetSnapshot();
    const db = await getDb();
    const task = await db.get<{ usage_budget_cents: number }>(
      "SELECT usage_budget_cents FROM aura_executive_tasks WHERE id = ?",
      opts.taskId
    );
    const taskUsed = await db.get<{ s: number }>(
      "SELECT COALESCE(SUM(cents), 0) as s FROM aura_usage_ledger WHERE task_id = ?",
      opts.taskId
    );
    const perTaskCap = Number(task?.usage_budget_cents ?? snap.policy.perTaskBudgetCents);
    const cents = opts.cents as number;
    if (Number(taskUsed?.s ?? 0) + cents > perTaskCap) {
      return { ok: false as const, reason: "task_budget_exhausted" };
    }
    if (snap.dailyUsedCents + cents > snap.policy.dailyBudgetCents) {
      return { ok: false as const, reason: "daily_budget_exhausted" };
    }
    if (snap.windowUsedCents + cents > snap.policy.window30dBudgetCents) {
      return { ok: false as const, reason: "window_budget_exhausted" };
    }
    const id = crypto.randomUUID();
    await db.run(
      `INSERT INTO aura_usage_ledger (id, task_id, kind, cents, reserved, reconciled, note, created_at)
       VALUES (?, ?, 'reserve', ?, 1, 0, ?, ?)`,
      id,
      opts.taskId,
      cents,
      opts.note,
      new Date().toISOString()
    );
    return { ok: true as const, reservationId: id };
  });
}

export async function reconcileBudget(reservationId: string, actualCents: number | null): Promise<void> {
  await serializeSqliteWrite(async () => {
    const db = await getDb();
    if (actualCents == null) {
      await db.run(
        "UPDATE aura_usage_ledger SET reconciled = 1, note = COALESCE(note, '') || ' unknown_actual' WHERE id = ?",
        reservationId
      );
      return;
    }
    await db.run(
      "UPDATE aura_usage_ledger SET cents = ?, reserved = 0, reconciled = 1 WHERE id = ?",
      actualCents,
      reservationId
    );
  });
}

export async function founderIncreaseBudget(
  actor: { id: string; email: string; role?: string },
  patch: Partial<BudgetPolicy>
): Promise<BudgetPolicy> {
  if (!isAuthenticatedFounder(actor)) {
    throw Object.assign(new Error("Founder required to increase budget"), { code: "forbidden" });
  }
  const current = await getBudgetPolicy();
  const next = { ...current, ...patch };
  const db = await getDb();
  const row = await db.get<{ value_json: string }>(
    "SELECT value_json FROM aura_execution_policies WHERE key = ?",
    "pilot"
  );
  const merged = { ...(row?.value_json ? JSON.parse(row.value_json) : {}), ...next };
  await db.run(
    `INSERT INTO aura_execution_policies (key, value_json, updated_at, updated_by)
     VALUES ('pilot', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    JSON.stringify(merged),
    new Date().toISOString(),
    actor.email
  );
  return next;
}
