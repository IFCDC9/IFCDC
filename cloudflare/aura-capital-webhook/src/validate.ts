/**
 * Edge checks matching HQ parseAndValidateSignal at production commit 22ff38d.
 * Parse JSON only for validation — never re-serialize for HMAC or forward.
 */

export const CAPITAL_STRATEGY = "IFCDC Capital Engine V5 Breakout Trend";
export const CAPITAL_SYMBOL = "SPY";
export const CAPITAL_EXCHANGE_DEFAULT = "NYSE";
export const CAPITAL_ACCEPTED_HOUR_INTERVALS = ["60", "1h", "60m"] as const;
export const CAPITAL_WEBHOOK_MAX_BYTES = 32 * 1024;
export const DEFAULT_MAX_SIGNAL_AGE_MS = 6 * 60 * 60 * 1000;

const ALLOWED_EXCHANGES = new Set(["NYSE", "ARCA", "NYSEARCA", "NYSE_ARCA", "AMEX", "BATS"]);

export type CapitalAction = "buy" | "close";

export function normalizeTicker(raw: unknown): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9.]/g, "");
}

export function normalizeExchange(raw: unknown): string | null {
  const s = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");
  if (!s) return CAPITAL_EXCHANGE_DEFAULT;
  if (ALLOWED_EXCHANGES.has(s)) return s === "NYSE_ARCA" ? "ARCA" : s;
  return null;
}

export function normalizeInterval(raw: unknown): string | null {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  if (s === "1" || s === "1m" || s === "1min" || s === "1minute") return null;
  if ((CAPITAL_ACCEPTED_HOUR_INTERVALS as readonly string[]).includes(s)) return "1h";
  return null;
}

function pickTvField(payload: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (payload[key] != null && payload[key] !== "") return payload[key];
  }
  return undefined;
}

export function normalizeAction(raw: unknown): CapitalAction | null {
  const s = String(raw || "").trim().toLowerCase();
  if (["buy", "long", "enter_long"].includes(s)) return "buy";
  if (["close", "exit", "flatten", "close_all", "exit_long", "sell"].includes(s)) return "close";
  return null;
}

export function longOnlyRejectReason(raw: unknown, payload?: Record<string, unknown>): string | null {
  const s = String(raw || "").trim().toLowerCase();
  if (["short", "enter_short", "exit_short"].includes(s)) return "long_only_pilot";
  const position = String(
    payload?.market_position || payload?.strategy_market_position || payload?.["strategy.market_position"] || "",
  )
    .trim()
    .toLowerCase();
  if (position === "short") return "long_only_pilot";
  return null;
}

function pickOrderPrice(
  payload: Record<string, unknown>,
): { price: number; source: "order_price" | "close_fallback" } | { error: string } {
  const orderRaw =
    payload.order_price ?? payload.strategy_order_price ?? payload["strategy.order.price"] ?? payload.fill_price;
  const closeRaw = payload.close;
  const generic = payload.price;
  const orderNum = Number(orderRaw);
  if (orderRaw != null && Number.isFinite(orderNum) && orderNum > 0) {
    return { price: orderNum, source: "order_price" };
  }
  const genericNum = Number(generic);
  if (generic != null && Number.isFinite(genericNum) && genericNum > 0) {
    return { price: genericNum, source: "order_price" };
  }
  const closeNum = Number(closeRaw);
  if (closeRaw != null && Number.isFinite(closeNum) && closeNum > 0) {
    return { price: closeNum, source: "close_fallback" };
  }
  return { error: "price_invalid" };
}

export function parseAndValidateSignal(
  payload: Record<string, unknown>,
  nowMs: number,
  maxSkewMs: number = DEFAULT_MAX_SIGNAL_AGE_MS,
): { ok: true; deliveryKey: string | null } | { ok: false; error: string } {
  const strategy = String(payload.strategy || payload.strategyName || "").trim();
  if (strategy !== CAPITAL_STRATEGY) {
    return { ok: false, error: `strategy_mismatch: expected ${CAPITAL_STRATEGY}` };
  }
  const ticker = normalizeTicker(payload.ticker || payload.symbol);
  if (ticker !== CAPITAL_SYMBOL && ticker !== `${CAPITAL_SYMBOL}.US`) {
    return { ok: false, error: `symbol_not_allowed: ${ticker || "empty"}` };
  }
  const exchange = normalizeExchange(payload.exchange || payload.venue);
  if (!exchange) {
    return { ok: false, error: `exchange_not_allowed: ${String(payload.exchange || "")}` };
  }
  const interval = normalizeInterval(payload.interval || payload.timeframe || payload.tf);
  if (!interval) {
    const rawIv = String(payload.interval || payload.timeframe || payload.tf || "").trim();
    if (rawIv === "1" || rawIv.toLowerCase() === "1m") {
      return { ok: false, error: "interval_1_is_one_minute_not_one_hour" };
    }
    return { ok: false, error: "timeframe_must_be_1h" };
  }
  const actionRaw = pickTvField(
    payload,
    "action",
    "side",
    "order_action",
    "strategy.order.action",
    "strategy_order_action",
  );
  const longOnly = longOnlyRejectReason(actionRaw, payload);
  if (longOnly) {
    return { ok: false, error: longOnly };
  }
  const action = normalizeAction(actionRaw);
  if (!action) {
    return { ok: false, error: "action_invalid" };
  }
  const qtyRaw = pickTvField(
    payload,
    "contracts",
    "qty",
    "quantity",
    "strategy.order.contracts",
    "strategy_order_contracts",
  );
  if (qtyRaw == null) {
    return { ok: false, error: "contracts_required" };
  }
  const qty = Number(qtyRaw);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 10_000) {
    return { ok: false, error: "qty_invalid" };
  }
  const priced = pickOrderPrice(payload);
  if ("error" in priced) {
    return { ok: false, error: priced.error };
  }
  const marketPosition = String(
    payload.market_position || payload.strategy_market_position || payload["strategy.market_position"] || "",
  ).trim();
  if (!marketPosition) {
    return { ok: false, error: "market_position_required" };
  }
  const orderId = String(
    pickTvField(payload, "order_id", "alert_id", "id", "strategy.order.id", "strategy_order_id") || "",
  ).trim();
  if (!orderId) {
    return { ok: false, error: "order_id_required" };
  }
  const timeRaw = String(payload.time || payload.timenow || payload.timestamp || "").trim();
  if (!timeRaw) {
    return { ok: false, error: "time_required" };
  }
  const parsedMs = Date.parse(timeRaw);
  if (Number.isNaN(parsedMs)) {
    return { ok: false, error: "time_invalid" };
  }
  if (Math.abs(nowMs - parsedMs) > maxSkewMs) {
    return { ok: false, error: "time_skew" };
  }
  const deliveryKey =
    String(payload.idempotency_key || payload.delivery_id || payload.webhook_id || "").trim() || null;
  return { ok: true, deliveryKey };
}
