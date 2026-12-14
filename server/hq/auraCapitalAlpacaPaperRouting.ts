/**
 * HQ-process TradingView HMAC → Alpaca PAPER order routing.
 * Cloud HQ only (not Founder laptop). Live brokerage remains hard-blocked.
 * Personal paper ledger AURA_CAPITAL_PAPER / FOUNDER_PERSONAL_PAPER_TRADING.
 *
 * Routing is Founder-activated only: AURA_CAPITAL_ALPACA_PAPER_ROUTING must be
 * exactly true/1/yes/on. Keys present does not enable routing.
 */
import {
  cancelAlpacaPaperOrder,
  evaluatePaperSandboxOrderGate,
  getAlpacaPaperOrderByClientId,
  getAlpacaPaperPositionQty,
  listOpenAlpacaPaperOrders,
  placeAlpacaPaperOrder,
  probeAlpacaPaperConnectivity,
  waitForAlpacaPaperFill,
} from "./auraCapitalBrokerage";

export const ALPACA_PAPER_HMAC_CLIENT_PREFIX = "tv-";
export const ALPACA_PAPER_VENUE = "alpaca_paper" as const;
export const SQLITE_SIM_VENUE = "sqlite_sim" as const;
export const ALPACA_IEX_OPEN_STALE_MS = 15 * 60 * 1000;
export const ALPACA_IEX_CLOSED_STALE_MS = 4 * 24 * 60 * 60 * 1000;

export function alpacaPaperClientOrderId(signalId: string): string {
  const compact = String(signalId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 45);
  return `${ALPACA_PAPER_HMAC_CLIENT_PREFIX}${compact}`.slice(0, 48);
}

/** Explicit Founder flag only. Sandbox credentials must not auto-enable routing. */
export function isAlpacaPaperHmacRoutingEnabled(): boolean {
  const v = (process.env.AURA_CAPITAL_ALPACA_PAPER_ROUTING || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

let alpacaPaperSubmitChain: Promise<unknown> = Promise.resolve();

function serializeAlpacaPaperSubmit<T>(fn: () => Promise<T>): Promise<T> {
  const run = alpacaPaperSubmitChain.then(fn, fn);
  alpacaPaperSubmitChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function cancelOutstandingHmacAlpacaPaperOrders(): Promise<{
  canceled: number;
  productionCalled: false;
}> {
  const open = await listOpenAlpacaPaperOrders({ requireNetwork: true });
  let canceled = 0;
  for (const row of open.orders) {
    const cid = row.clientOrderId || "";
    if (!cid.startsWith(ALPACA_PAPER_HMAC_CLIENT_PREFIX)) continue;
    const res = await cancelAlpacaPaperOrder({ requireNetwork: true, clientOrderId: cid });
    if (res.ok) canceled += 1;
  }
  return { canceled, productionCalled: false };
}

export function alpacaPaperIexIsFresh(opts: {
  spyOk?: boolean;
  spyLast?: number | null;
  spyAgeMs?: number | null;
  clockOpen?: boolean | null;
}): boolean {
  if (!opts.spyOk || !(opts.spyLast && opts.spyLast > 0)) return false;
  if (opts.spyAgeMs == null || !Number.isFinite(opts.spyAgeMs) || opts.spyAgeMs < 0) return false;
  const maxAge = opts.clockOpen ? ALPACA_IEX_OPEN_STALE_MS : ALPACA_IEX_CLOSED_STALE_MS;
  return opts.spyAgeMs <= maxAge;
}

export async function routeHmacSignalToAlpacaPaper(opts: {
  signalId: string;
  action: "buy" | "sell" | "close";
  qty: number;
  price: number;
  emergencyShutdown: boolean;
  maxPositionQty: number;
  maxNotional: number;
  maxDailyTrades: number;
  dailyFilledTrades: number;
  ledgerPositionQty: number;
  ledgerCash: number;
  authMethod: string | null | undefined;
  timeoutMs?: number;
}): Promise<{
  filled: boolean;
  reason: string;
  executedQty?: number;
  fillPrice?: number;
  duplicate: boolean;
  partial: boolean;
  venue: typeof ALPACA_PAPER_VENUE;
  productionCalled: false;
  clientOrderId: string;
  submitted: boolean;
}> {
  const clientOrderId = alpacaPaperClientOrderId(opts.signalId);
  const empty = {
    venue: ALPACA_PAPER_VENUE,
    productionCalled: false as const,
    clientOrderId,
    duplicate: false,
    partial: false,
    submitted: false,
  };
  if (String(opts.authMethod || "").toLowerCase() !== "hmac") {
    return { ...empty, filled: false, reason: "hmac_required_for_alpaca_paper" };
  }
  if (opts.emergencyShutdown) {
    return { ...empty, filled: false, reason: "emergency_shutdown" };
  }

  const conn = await probeAlpacaPaperConnectivity({ useCache: false });
  const connectivityOk = Boolean(
    conn.authOk && conn.productionCalled === false && conn.tradingBlocked !== true && conn.calledNetwork,
  );
  if (!connectivityOk) {
    return { ...empty, filled: false, reason: "connectivity_failure" };
  }
  const fresh = alpacaPaperIexIsFresh({
    spyOk: conn.spyOk,
    spyLast: conn.spyLast,
    spyAgeMs: conn.spyAgeMs,
    clockOpen: conn.clockOpen,
  });
  if (!fresh) {
    return { ...empty, filled: false, reason: "stale_or_unknown_market_data" };
  }
  return serializeAlpacaPaperSubmit(async () => {
    const brokerPos = await getAlpacaPaperPositionQty({ requireNetwork: true, symbol: "SPY" });
    const side = opts.action === "buy" ? "buy" : "sell";
    // Sell qty is capped by live Alpaca available shares, never by a higher HQ ledger qty.
    if (side === "sell") {
      if (!(brokerPos.qty > 0)) {
        return { ...empty, filled: false, reason: "would_open_short" };
      }
    }
    const qty = side === "sell" ? Math.min(opts.qty, brokerPos.qty) : opts.qty;
    const cash = conn.cash != null ? Math.min(opts.ledgerCash, conn.cash) : opts.ledgerCash;
    const px = conn.spyLast && conn.spyLast > 0 ? conn.spyLast : opts.price;
    const gate = evaluatePaperSandboxOrderGate({
      emergencyShutdown: opts.emergencyShutdown,
      action: side,
      qty,
      estimatedPrice: px,
      maxPositionQty: opts.maxPositionQty,
      maxNotional: opts.maxNotional,
      currentPositionQty: side === "buy" ? Math.max(opts.ledgerPositionQty, brokerPos.qty) : brokerPos.qty,
      cash,
      dailyFilledTrades: opts.dailyFilledTrades,
      maxDailyTrades: opts.maxDailyTrades,
      staleMarket: !fresh,
      connectivityOk,
      duplicateClientOrderId: false,
    });
    if (!gate.ok) {
      return { ...empty, filled: false, reason: gate.reasons[0] || "paper_sandbox_gate" };
    }

    const existing = await getAlpacaPaperOrderByClientId({ requireNetwork: true, clientOrderId });
    let duplicate = Boolean(existing.ok && existing.status);
    let submitted = Boolean(duplicate);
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
      submitted = placed.ok || duplicate;
      if (!placed.ok && !duplicate) {
        return { ...empty, filled: false, reason: placed.reason, duplicate, submitted: false };
      }
    }

    const filledWait = await waitForAlpacaPaperFill({
      requireNetwork: true,
      clientOrderId,
      requestedQty: qty,
      timeoutMs: opts.timeoutMs ?? 8_000,
      pollMs: 250,
    });
    const filledQty = filledWait.filledQty || 0;
    const avg = filledWait.filledAvgPrice;
    if (filledWait.filled && avg && avg > 0) {
      return {
        ...empty,
        filled: true,
        reason: duplicate ? "alpaca_paper_idempotent" : "alpaca_paper_fill",
        duplicate,
        submitted,
        executedQty: filledQty || qty,
        fillPrice: avg,
      };
    }
    if (filledQty > 0 && avg && avg > 0) {
      return {
        ...empty,
        filled: true,
        partial: true,
        reason: "alpaca_paper_partial_fill",
        duplicate,
        submitted,
        executedQty: filledQty,
        fillPrice: avg,
      };
    }
    return {
      ...empty,
      filled: false,
      reason: "alpaca_paper_pending",
      duplicate,
      submitted,
      executedQty: filledQty,
    };
  });
}
