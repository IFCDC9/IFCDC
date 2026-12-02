/**
 * Reconcile AURA/OpenAI usage from the real provider payload.
 * HQ has no committed token price table — do not invent cents.
 * AURA_EXECUTIVE_TASK_AI stays default-off.
 */

export type ProviderUsageJson = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
};

/** No HQ-owned $/token table exists in this repo. Do not substitute an estimate. */
export const HQ_PROVIDER_PRICE_TABLE: null = null;

let meteredAiHalted = false;
let meteredAiHaltReason: string | null = null;

export function isMeteredAiHalted(): boolean {
  return meteredAiHalted;
}

export function meteredAiHaltReasonValue(): string | null {
  return meteredAiHaltReason;
}

export function haltMeteredAi(reason: string): void {
  meteredAiHalted = true;
  meteredAiHaltReason = reason;
}

export function resetMeteredAiHaltForTests(): void {
  meteredAiHalted = false;
  meteredAiHaltReason = null;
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
