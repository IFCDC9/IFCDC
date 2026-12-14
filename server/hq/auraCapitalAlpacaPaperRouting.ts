/**
 * HQ-process TradingView HMAC → Alpaca PAPER order routing.
 * Cloud HQ only (not Founder laptop). Live brokerage remains hard-blocked.
 * Personal paper ledger AURA_CAPITAL_PAPER / FOUNDER_PERSONAL_PAPER_TRADING.
 */
import {
  evaluatePaperSandboxOrderGate,
  getAlpacaPaperOrderByClientId,
  getAlpacaPaperPositionQty,
  placeAlpacaPaperOrder,
  readSandboxBrokerCredentials,
  waitForAlpacaPaperFill,
} from "./auraCapitalBrokerage";

export const ALPACA_PAPER_HMAC_CLIENT_PREFIX = "tv-";
export const ALPACA_PAPER_VENUE = "alpaca_paper" as const;
export const SQLITE_SIM_VENUE = "sqlite_sim" as const;

export function alpacaPaperClientOrderId(signalId: string): string {
  const compact = String(signalId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 45);
  return `${ALPACA_PAPER_HMAC_CLIENT_PREFIX}${compact}`.slice(0, 48);
}

export function isAlpacaPaperHmacRoutingEnabled(): boolean {
  const v = (process.env.AURA_CAPITAL_ALPACA_PAPER_ROUTING || "").trim().toLowerCase();
  if (["0", "false", "no", "off"].includes(v)) return false;
  const creds = readSandboxBrokerCredentials();
  if (!creds.present) return false;
  if (["1", "true", "yes", "on"].includes(v)) return true;
  return true;
}

export async function routeHmacSignalToAlpacaPaper(opts: {
  signalId: string;
  action: "buy" | "sell" | "close";
  qty: number;
  price: number;
  emergencyShutdown: boolean;
  maxPositionQty: number;
  maxNotional: number;
  timeoutMs?: number;
}): Promise<{
  filled: boolean;
  reason: string;
  executedQty?: number;
  fillPrice?: number;
  duplicate: boolean;
  venue: typeof ALPACA_PAPER_VENUE;
  productionCalled: false;
  clientOrderId: string;
}> {
  const clientOrderId = alpacaPaperClientOrderId(opts.signalId);
  const empty = {
    venue: ALPACA_PAPER_VENUE,
    productionCalled: false as const,
    clientOrderId,
    duplicate: false,
  };
  if (opts.emergencyShutdown) {
    return { ...empty, filled: false, reason: "emergency_shutdown" };
  }
  const side = opts.action === "buy" ? "buy" : "sell";
  const pos = await getAlpacaPaperPositionQty({ requireNetwork: true, symbol: "SPY" });
  if (side === "sell" && pos.qty <= 0) {
    return { ...empty, filled: false, reason: "would_open_short" };
  }
  const qty = side === "sell" ? Math.min(opts.qty, pos.qty || opts.qty) : opts.qty;
  const gate = evaluatePaperSandboxOrderGate({
    emergencyShutdown: opts.emergencyShutdown,
    qty,
    estimatedPrice: opts.price,
    maxPositionQty: opts.maxPositionQty,
    maxNotional: opts.maxNotional,
    staleMarket: false,
    connectivityOk: true,
    duplicateClientOrderId: false,
  });
  if (!gate.ok) {
    return { ...empty, filled: false, reason: gate.reasons[0] || "paper_sandbox_gate" };
  }

  const existing = await getAlpacaPaperOrderByClientId({ requireNetwork: true, clientOrderId });
  let duplicate = Boolean(existing.ok && existing.status);
  if (!existing.ok) {
    const placed = await placeAlpacaPaperOrder({
      requireNetwork: true,
      side,
      qty,
      clientOrderId,
      type: "market",
      timeInForce: "day",
    });
    duplicate = placed.reason === "paper_order_duplicate_client_id";
    if (!placed.ok && !duplicate) {
      return { ...empty, filled: false, reason: placed.reason, duplicate };
    }
  }

  const filledWait = await waitForAlpacaPaperFill({
    requireNetwork: true,
    clientOrderId,
    requestedQty: qty,
    timeoutMs: opts.timeoutMs ?? 8_000,
    pollMs: 250,
  });
  if (!filledWait.filled || !(filledWait.filledAvgPrice && filledWait.filledAvgPrice > 0)) {
    return {
      ...empty,
      filled: false,
      reason: "alpaca_paper_pending",
      duplicate,
      executedQty: filledWait.filledQty || 0,
    };
  }
  return {
    ...empty,
    filled: true,
    reason: duplicate ? "alpaca_paper_idempotent" : "alpaca_paper_fill",
    duplicate,
    executedQty: filledWait.filledQty || qty,
    fillPrice: filledWait.filledAvgPrice,
  };
}
