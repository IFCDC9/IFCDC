/**
 * AURA Capital — real-money TRADING READINESS (isolated).
 * Live execution remains hard-blocked. Paper simulation can reject / partial-fill.
 * Nonprofit vs FOUNDER_PERSONAL ledgers stay segregated; live-readiness ledger is never written.
 */
import {
  executeLiveBrokerOrder,
  FOUNDER_VERIFIED_ALPACA_PAPER,
  getBrokerRegistrySnapshot,
  probeAlpacaPaperConnectivity,
  probeAlpacaPaperTlsVerifyOn,
  probeBrokerSandbox,
  type BrokerHttpFetch,
} from "./auraCapitalBrokerage";
import { isAlpacaPaperHmacRoutingEnabled } from "./auraCapitalAlpacaPaperRouting";

export const CAPITAL_LIVE_READINESS_LEDGER_NAMESPACE = "AURA_CAPITAL_FOUNDER_PERSONAL_LIVE_READINESS";
export const CAPITAL_LIVE_READINESS_FUND_CLASS = "FOUNDER_PERSONAL_LIVE_READINESS";
export const LIVE_PILOT_GATES_REQUIRED = [
  "written_founder_authorization",
  "paper_certification_complete",
  "sandbox_probe_ok",
  "capital_limits_configured",
  "emergency_shutdown_drilled",
  "live_hard_block_explicitly_removed_in_a_future_authorized_build",
] as const;

export type PaperFillSimMode = "full" | "partial" | "reject";

let paperFillSimForTests: PaperFillSimMode | null = null;
let sandboxFetchForTests: BrokerHttpFetch | null = null;

export function setPaperFillSimulationForTests(mode: PaperFillSimMode | null): void {
  paperFillSimForTests = mode;
}

export function setSandboxFetchForTests(fn: BrokerHttpFetch | null): void {
  sandboxFetchForTests = fn;
}

function envFloat(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function envBool(name: string, defaultVal: boolean): boolean {
  const v = (process.env[name] || "").trim().toLowerCase();
  if (!v) return defaultVal;
  if (["0", "false", "no", "off"].includes(v)) return false;
  if (["1", "true", "yes", "on"].includes(v)) return true;
  return defaultVal;
}

export function founderInvestmentLimits() {
  return {
    maxInvestment: envFloat("AURA_CAPITAL_MAX_INVESTMENT", 0),
    maxPositionQty: envInt("AURA_CAPITAL_MAX_POSITION_QTY", 100),
    maxNotional: envInt("AURA_CAPITAL_MAX_NOTIONAL", 50_000),
    maxDailyLoss: envFloat("AURA_CAPITAL_MAX_DAILY_LOSS", 0),
    maxDailyTrades: envInt("AURA_CAPITAL_MAX_DAILY_TRADES", 10),
    maxDrawdownPct: envFloat("AURA_CAPITAL_MAX_DRAWDOWN_PCT", 20),
    staleMarketDataMaxAgeMs: envInt("AURA_CAPITAL_STALE_MARKET_MS", 24 * 60 * 60 * 1000),
    livePathFailClosed: true,
    livePathDefaults: {
      maxInvestment: 0,
      maxDailyLoss: 0,
      requireFreshMarket: true,
      suspendOnConnectivityFailure: true,
      duplicateOrderIdentity: "reject",
    },
  };
}

export function getPaperFillSimulation(): { mode: PaperFillSimMode; fraction: number } {
  if (paperFillSimForTests) {
    return { mode: paperFillSimForTests, fraction: paperFillSimForTests === "partial" ? 0.5 : 1 };
  }
  const v = (process.env.AURA_CAPITAL_PAPER_FILL_SIM || "full").trim().toLowerCase();
  if (v === "partial") return { mode: "partial", fraction: 0.5 };
  if (v === "reject") return { mode: "reject", fraction: 0 };
  return { mode: "full", fraction: 1 };
}

export function applyPaperFillSimulation(requestedQty: number): {
  filled: boolean;
  reason: string;
  executedQty: number;
} {
  const sim = getPaperFillSimulation();
  if (sim.mode === "reject") {
    return { filled: false, reason: "simulated_reject", executedQty: 0 };
  }
  if (sim.mode === "partial") {
    const executedQty = Math.max(1, Math.floor(requestedQty * sim.fraction));
    const capped = Math.min(requestedQty, executedQty);
    return { filled: true, reason: "paper_partial_fill", executedQty: capped };
  }
  return { filled: true, reason: "paper_fill", executedQty: requestedQty };
}

export function marketDataIsStale(opts: {
  lastBarDate: string | null;
  probedAt: string | null;
  status: string;
  nowMs?: number;
}): boolean {
  if (opts.status !== "ok") return true;
  const now = opts.nowMs ?? Date.now();
  const maxAge = founderInvestmentLimits().staleMarketDataMaxAgeMs;
  if (opts.probedAt) {
    const probed = Date.parse(opts.probedAt);
    if (Number.isFinite(probed) && now - probed > maxAge) return true;
  }
  if (opts.lastBarDate) {
    const bar = Date.parse(`${opts.lastBarDate}T21:00:00.000Z`);
    if (Number.isFinite(bar) && now - bar > maxAge) return true;
  }
  return false;
}

export function evaluateDailyLossLimit(opts: { dailyRealizedPnl: number; maxDailyLoss: number }): {
  ok: boolean;
  reason: string | null;
} {
  if (opts.maxDailyLoss <= 0) {
    return { ok: false, reason: "daily_loss_limit_fail_closed" };
  }
  if (opts.dailyRealizedPnl < 0 && Math.abs(opts.dailyRealizedPnl) >= opts.maxDailyLoss) {
    return { ok: false, reason: "daily_loss_limit" };
  }
  return { ok: true, reason: null };
}

export function evaluateMaxInvestment(opts: { deployedNotional: number; maxInvestment: number }): {
  ok: boolean;
  reason: string | null;
} {
  if (opts.maxInvestment <= 0) {
    return { ok: false, reason: "max_investment_fail_closed" };
  }
  if (opts.deployedNotional > opts.maxInvestment) {
    return { ok: false, reason: "max_investment" };
  }
  return { ok: true, reason: null };
}

export type LivePathGate = {
  allowed: false;
  hardBlock: true;
  reasons: string[];
  wouldAutoSuspend: boolean;
};

/** LIVE path: every check fail-closed. Never returns allowed=true in this build. */
export function evaluateLiveExecutionGate(opts?: {
  marketStatus?: string;
  marketLastBarDate?: string | null;
  marketProbedAt?: string | null;
  connectivityOk?: boolean;
  dailyRealizedPnl?: number;
  deployedNotional?: number;
  duplicateOrderIdentity?: boolean;
  emergencyShutdown?: boolean;
}): LivePathGate {
  const reasons: string[] = [];
  reasons.push("LIVE_TRADING_HARD_BLOCK");
  reasons.push("live_brokerage_adapter_not_registered");
  if (opts?.emergencyShutdown) reasons.push("emergency_shutdown");
  if (opts?.duplicateOrderIdentity) reasons.push("duplicate_order_identity_key");
  const marketStale = marketDataIsStale({
    lastBarDate: opts?.marketLastBarDate ?? null,
    probedAt: opts?.marketProbedAt ?? null,
    status: opts?.marketStatus || "unknown",
  });
  if (marketStale) reasons.push("stale_or_unknown_market_data");
  if (opts?.connectivityOk === false) reasons.push("connectivity_failure");
  const limits = founderInvestmentLimits();
  const daily = evaluateDailyLossLimit({
    dailyRealizedPnl: opts?.dailyRealizedPnl ?? 0,
    maxDailyLoss: limits.maxDailyLoss,
  });
  if (!daily.ok && daily.reason) reasons.push(daily.reason);
  const invest = evaluateMaxInvestment({
    deployedNotional: opts?.deployedNotional ?? 0,
    maxInvestment: limits.maxInvestment,
  });
  if (!invest.ok && invest.reason) reasons.push(invest.reason);
  const wouldAutoSuspend = reasons.includes("connectivity_failure") || reasons.includes("stale_or_unknown_market_data");
  return { allowed: false, hardBlock: true, reasons, wouldAutoSuspend };
}

export function executeLivePathOrThrow(): never {
  evaluateLiveExecutionGate();
  executeLiveBrokerOrder(null);
}

export async function getLiveReadinessSnapshot(opts?: {
  market?: { status?: string; label?: string; lastBarDate?: string | null; probedAt?: string | null };
  connectivityOk?: boolean;
  emergencyShutdown?: boolean;
}) {
  const sandbox = await probeBrokerSandbox({ fetchImpl: sandboxFetchForTests });
  const paperBroker = await probeAlpacaPaperConnectivity({ useCache: true });
  const paperTls = await probeAlpacaPaperTlsVerifyOn();
  const gate = evaluateLiveExecutionGate({
    marketStatus: opts?.market?.status,
    marketLastBarDate: opts?.market?.lastBarDate ?? null,
    marketProbedAt: opts?.market?.probedAt ?? null,
    connectivityOk: opts?.connectivityOk,
    emergencyShutdown: opts?.emergencyShutdown,
  });
  return {
    mode: "live_readiness_isolated",
    liveEnabled: false,
    liveHardBlock: true,
    livePath: gate,
    paperFillSimulationDefault: "full",
    limits: founderInvestmentLimits(),
    ledger: {
      paperNamespace: "AURA_CAPITAL_PAPER",
      liveReadinessNamespace: CAPITAL_LIVE_READINESS_LEDGER_NAMESPACE,
      liveReadinessFundClass: CAPITAL_LIVE_READINESS_FUND_CLASS,
      liveReadinessRowsWritten: false,
      mixesNonprofitFunds: false,
      note: "FOUNDER_PERSONAL paper vs live-readiness namespaces are distinct from nonprofit grants/donations/payroll/operating. Live-readiness ledger is never written while hard-blocked.",
    },
    sandbox,
    paperBroker,
    paperTls,
    founderVerifiedPaper: FOUNDER_VERIFIED_ALPACA_PAPER,
    paperRouting: {
      hmacToAlpacaPaper: isAlpacaPaperHmacRoutingEnabled(),
      requiresExplicitFounderFlag: true,
      flag: "AURA_CAPITAL_ALPACA_PAPER_ROUTING",
      venueWhenFlagAndHmac: "alpaca_paper",
      venueWhenFlagOff: "sqlite_sim",
      liveBrokerage: "blocked",
      founderVerifiedExternalIsNotThisProcess: true,
      tvHmacIsIngressNotFill: true,
      cloudHqProcess: true,
      founderLaptop: false,
    },
    brokers: getBrokerRegistrySnapshot(),
    notify: {
      samePathAsPaper: true,
      via: "@ifcdc/notifications",
      founderOnly: true,
      liveFlagsOff: true,
    },
    pilotGates: LIVE_PILOT_GATES_REQUIRED,
    founderActions: [
      "Do not merge this PR into production (SHA 13e2644 / 39fca1a must remain live).",
      "Sandbox brokerage signup is a Founder action if desired — agent will not create paid/live accounts.",
      "Set sandbox keys in host env only if using Alpaca paper API; never commit secrets.",
      "Written authorization required before any future build may remove LIVE_TRADING_HARD_BLOCK.",
    ],
  };
}
