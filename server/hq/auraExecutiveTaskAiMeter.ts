/**
 * Reconcile AURA/OpenAI usage from the real provider payload.
 * HQ has no committed token price table — do not invent cents.
 * AURA_EXECUTIVE_TASK_AI stays default-off.
 */
import { getDb } from "../db";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";

export type ProviderUsageJson = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
};

/** No HQ-owned $/token table exists in this repo. Do not substitute an estimate. */
export const HQ_PROVIDER_PRICE_TABLE: null = null;

export const METERED_AI_HALT_POLICY_KEY = "metered_ai_halt";

let meteredAiHalted = false;
let meteredAiHaltReason: string | null = null;
let haltLoaded = false;

export function isMeteredAiHalted(): boolean {
  return meteredAiHalted;
}

export function meteredAiHaltReasonValue(): string | null {
  return meteredAiHaltReason;
}

export function haltMeteredAi(reason: string): void {
  meteredAiHalted = true;
  meteredAiHaltReason = reason;
  void persistMeteredAiHalt(reason);
}

export async function haltMeteredAiDurable(reason: string): Promise<void> {
  meteredAiHalted = true;
  meteredAiHaltReason = reason;
  haltLoaded = true;
  await persistMeteredAiHalt(reason);
}

export async function persistMeteredAiHalt(reason: string): Promise<void> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  await db.run(
    `INSERT INTO aura_execution_policies (key, value_json, updated_at, updated_by)
     VALUES (?, ?, ?, 'system')
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    METERED_AI_HALT_POLICY_KEY,
    JSON.stringify({ halted: true, reason }),
    new Date().toISOString()
  );
}

export async function loadMeteredAiHaltFromDb(): Promise<{ halted: boolean; reason: string | null }> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const row = await db.get<{ value_json: string }>(
    "SELECT value_json FROM aura_execution_policies WHERE key = ?",
    METERED_AI_HALT_POLICY_KEY
  );
  if (!row?.value_json) {
    meteredAiHalted = false;
    meteredAiHaltReason = null;
    haltLoaded = true;
    return { halted: false, reason: null };
  }
  try {
    const parsed = JSON.parse(row.value_json) as { halted?: boolean; reason?: string };
    meteredAiHalted = Boolean(parsed.halted);
    meteredAiHaltReason = parsed.reason ?? "metered_ai_halt";
  } catch {
    meteredAiHalted = true;
    meteredAiHaltReason = "halt_row_unreadable";
  }
  haltLoaded = true;
  return { halted: meteredAiHalted, reason: meteredAiHaltReason };
}

export async function ensureMeteredAiHaltLoaded(): Promise<boolean> {
  if (meteredAiHalted) return true;
  if (!haltLoaded) await loadMeteredAiHaltFromDb();
  return meteredAiHalted;
}

export async function resetMeteredAiHaltForTests(): Promise<void> {
  meteredAiHalted = false;
  meteredAiHaltReason = null;
  haltLoaded = true;
  try {
    const db = await getDb();
    await db.run("DELETE FROM aura_execution_policies WHERE key = ?", METERED_AI_HALT_POLICY_KEY);
  } catch {
    /* tables may not exist yet */
  }
}

export function parseProviderUsage(payload: unknown): ProviderUsageJson | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const usage = (root.usage && typeof root.usage === "object" ? root.usage : root) as Record<string, unknown>;
  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens);
  const completion = Number(usage.completion_tokens ?? usage.output_tokens);
  const total = Number(usage.total_tokens);
  const hasPrompt = Number.isFinite(prompt);
  const hasCompletion = Number.isFinite(completion);
  const hasTotal = Number.isFinite(total);
  if (!hasPrompt && !hasCompletion && !hasTotal) return null;
  return {
    prompt_tokens: hasPrompt ? prompt : undefined,
    completion_tokens: hasCompletion ? completion : undefined,
    total_tokens: hasTotal ? total : hasPrompt || hasCompletion ? (hasPrompt ? prompt : 0) + (hasCompletion ? completion : 0) : undefined,
  };
}

/**
 * Durable reconciliation: cents only when provider usage JSON exists AND an HQ model price table exists.
 * Otherwise cost stays unverified and callers must halt further metered AI.
 */
export function costCentsFromProviderUsage(
  payload: unknown,
  _model?: string
): {
  costCents: number | null;
  unverified: boolean;
  usage: ProviderUsageJson | null;
  reason: string;
} {
  const usage = parseProviderUsage(payload);
  if (!usage) {
    return { costCents: null, unverified: true, usage: null, reason: "usage_missing" };
  }
  if (HQ_PROVIDER_PRICE_TABLE == null) {
    return {
      costCents: null,
      unverified: true,
      usage,
      reason: "hq_price_table_absent_UNVERIFIED",
    };
  }
  return { costCents: null, unverified: true, usage, reason: "hq_price_table_absent_UNVERIFIED" };
}
