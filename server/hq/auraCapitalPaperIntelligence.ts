/**
 * AURA Capital paper-trading performance + financial intelligence.
 * Integrates into the existing Command Center. No second dashboard.
 * Live brokerage remains hard-blocked. No extra OpenAI spend unless Founder sets
 * AURA_CAPITAL_AI_ANALYSIS=true (uses @ifcdc/aura-ai, never direct OpenAI).
 * Public market data is labeled observed; missing feeds are Unknown — never invented as live.
 */
import crypto from "crypto";
import type { Database } from "sqlite";
import {
  CAPITAL_FUND_CLASS,
  CAPITAL_LEDGER_NAMESPACE,
  CAPITAL_MODULE,
  CAPITAL_STRATEGY,
  CAPITAL_SYMBOL,
  CAPITAL_TIMEFRAME,
  LIVE_TRADING_HARD_BLOCK,
  FOUNDER_TV_JSON_COMPLETE_AT,
  ensureAuraCapitalTables,
  getCapitalAnalytics,
  getCapitalDb,
  isCapitalModuleEnabled,
  isEmergencyShutdown,
  isPaperTradingEnabled,
  liveTradingStatus,
  setEmergencyShutdown,
} from "./auraCapitalIntelligence";
import { probeAlpacaPaperConnectivity } from "./auraCapitalBrokerage";
import { capitalDailySummaryDecision } from "./auraCapitalNotifySchedule";
import {
  MARKET_DATA_ALTERNATIVES_TRIED,
  MARKET_DATA_PROVIDER_DECISION,
  classifyMarketBody,
  isAuthorizedStooqCsvUrl,
} from "./auraCapitalMarketData";

export {
  MARKET_DATA_ALTERNATIVES_TRIED,
  MARKET_DATA_PROVIDER_DECISION,
  classifyMarketBody,
  isAuthorizedStooqCsvUrl,
};

export const CAPITAL_STRATEGY_LOCKED = true;
export const CAPITAL_RESEARCH_ISOLATED = true;
export const CAPITAL_AI_ANALYSIS_DEFAULT = false;
export const MIN_FILLS_FOR_TRACK_RECORD = 20;
export const MIN_DAYS_FOR_TRACK_RECORD = 30;

export type CapitalDataLabel = "observed" | "ai_generated" | "unknown" | "buffett_sourced_verified";

/** Public, well-known Buffett quotes with Berkshire Hathaway letter citations. Not fabricated. */
export const BUFFETT_SOURCED_VERIFIED_QUOTES = [
  {
    text: "Be fearful when others are greedy and greedy when others are fearful.",
    attribution: "Warren Buffett",
    citation: "1986 Berkshire Hathaway Letter to Shareholders",
    url: "https://www.berkshirehathaway.com/letters/1986.html",
    label: "buffett_sourced_verified" as const,
  },
  {
    text: "Price is what you pay. Value is what you get.",
    attribution: "Warren Buffett",
    citation: "2008 Berkshire Hathaway Letter to Shareholders",
    url: "https://www.berkshirehathaway.com/letters/2008ltr.pdf",
    label: "buffett_sourced_verified" as const,
  },
] as const;

export interface SpyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface RoundTrip {
  entryAt: string;
  exitAt: string;
  qty: number;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  win: boolean;
}

type MarketFetch = (url: string) => Promise<{ ok: boolean; text: string; status: number; contentType?: string | null }>;
type AuraChat = (prompt: string) => Promise<string>;

let marketFetchImpl: MarketFetch | null = null;
let auraChatImpl: AuraChat | null = null;
type ObservedSpyFeed = {
  bars: SpyBar[];
  source: string;
  label: CapitalDataLabel;
  status: "ok" | "unknown";
  dashboardLabel: "Observed" | "Unknown";
  probedAt: string;
  httpStatus: number | null;
  contentType: string | null;
  blockReason: string | null;
  lastBarDate: string | null;
  notLiveQuote: true;
  failClosed: boolean;
  liveQuote: false;
  bodyKind: "csv" | "html" | "empty" | "other";
  connectivityResolved: boolean;
  connectivityEvidence: string;
  alternativesTried: typeof MARKET_DATA_ALTERNATIVES_TRIED;
};

let marketCache: { at: number; value: ObservedSpyFeed } | null = null;
const MARKET_TTL_MS = 15 * 60 * 1000;
const MARKET_FAIL_TTL_MS = 5 * 60 * 1000;
/** Documented public daily CSV. Yahoo unofficial chart/download is extra risk and is not used. */
export const STOOQ_SPY_DAILY_CSV = "https://stooq.com/q/d/l/?s=spy.us&i=d";

export function setCapitalMarketFetchForTests(fn: MarketFetch | null): void {
  marketFetchImpl = fn;
}

export function clearCapitalMarketCacheForTests(): void {
  marketCache = null;
}

export function setCapitalAuraChatForTests(fn: AuraChat | null): void {
  auraChatImpl = fn;
}

function envFloat(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function envBool(name: string, defaultTrue: boolean): boolean {
  const v = (process.env[name] || "").trim().toLowerCase();
  if (!v) return defaultTrue;
  if (["0", "false", "no", "off"].includes(v)) return false;
  if (["1", "true", "yes", "on"].includes(v)) return true;
  return defaultTrue;
}

/** Conservative: notify on fills/risk/failures/daily unless Founder turns a flag off. */
export function capitalNotifyKindEnabled(kind: string): boolean {
  const k = String(kind || "").toLowerCase();
  if (k === "fill") return envBool("AURA_CAPITAL_NOTIFY_FILLS", true);
  if (k === "daily" || k === "daily_summary") return envBool("AURA_CAPITAL_NOTIFY_DAILY", true);
  if (k === "risk" || k === "drawdown" || k === "loss_limit" || k === "preservation") {
    return envBool("AURA_CAPITAL_NOTIFY_RISK", true);
  }
  if (k === "emergency" || k === "failure" || k === "reject_burst" || k === "rejected" || k === "system") {
    return envBool("AURA_CAPITAL_NOTIFY_FAILURES", true);
  }
  return envBool("AURA_CAPITAL_NOTIFY_OTHER", true);
}

export function isCapitalAiAnalysisEnabled(): boolean {
  return envBool("AURA_CAPITAL_AI_ANALYSIS", CAPITAL_AI_ANALYSIS_DEFAULT);
}

export function suggestedPositionSize(opts: {
  cash: number;
  price: number;
  maxQty: number;
  maxNotional: number;
  riskPerTradePct: number;
}): { qty: number; notional: number; reason: string } {
  const price = opts.price > 0 ? opts.price : 0;
  if (price <= 0 || opts.cash <= 0) {
    return { qty: 0, notional: 0, reason: "insufficient_data" };
  }
  const riskBudget = opts.cash * (opts.riskPerTradePct / 100);
  const byRisk = Math.floor(riskBudget / price);
  const byNotional = Math.floor(opts.maxNotional / price);
  const byCash = Math.floor(opts.cash / price);
  const qty = Math.max(0, Math.min(opts.maxQty, byRisk, byNotional, byCash));
  return {
    qty,
    notional: qty * price,
    reason: qty === 0 ? "size_capped_to_zero" : "risk_notional_cash_cap",
  };
}

export function pairRoundTrips(
  fills: Array<{ createdAt: string; action: string; qty: number; fillPrice: number; costs: number }>,
): { trips: RoundTrip[]; status: "ok" | "insufficient_data" } {
  const trips: RoundTrip[] = [];
  let open: { createdAt: string; qty: number; fillPrice: number; costs: number } | null = null;
  for (const row of fills) {
    const action = String(row.action || "").toLowerCase();
    if (action === "buy") {
      open = {
        createdAt: row.createdAt,
        qty: Number(row.qty),
        fillPrice: Number(row.fillPrice),
        costs: Number(row.costs || 0),
      };
    } else if ((action === "sell" || action === "close") && open) {
      const exitPx = Number(row.fillPrice);
      const qty = Math.min(open.qty, Number(row.qty));
      const pnl = (exitPx - open.fillPrice) * qty - open.costs - Number(row.costs || 0);
      trips.push({
        entryAt: open.createdAt,
        exitAt: row.createdAt,
        qty,
        entryPrice: open.fillPrice,
        exitPrice: exitPx,
        pnl,
        win: pnl > 0,
      });
      open = null;
    }
  }
  return { trips, status: trips.length === 0 ? "insufficient_data" : "ok" };
}

export function maxDrawdownFromMarks(marks: Array<{ equity: number }>): {
  maxDrawdownPct: number | null;
  status: "ok" | "insufficient_data";
} {
  if (marks.length < 2) return { maxDrawdownPct: null, status: "insufficient_data" };
  let peak = Number(marks[0]?.equity || 0);
  let maxDd = 0;
  for (const m of marks) {
    const eq = Number(m.equity);
    if (eq > peak) peak = eq;
    if (peak > 0) maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
  }
  return { maxDrawdownPct: maxDd, status: "ok" };
}

export function profitFactorFromTrips(trips: RoundTrip[]): {
  profitFactor: number | null;
  wins: number;
  losses: number;
  netProfit: number;
  status: "ok" | "insufficient_data";
} {
  if (trips.length === 0) {
    return { profitFactor: null, wins: 0, losses: 0, netProfit: 0, status: "insufficient_data" };
  }
  let gain = 0;
  let loss = 0;
  let wins = 0;
  let losses = 0;
  for (const t of trips) {
    if (t.pnl > 0) {
      gain += t.pnl;
      wins += 1;
    } else if (t.pnl < 0) {
      loss += Math.abs(t.pnl);
      losses += 1;
    }
  }
  const netProfit = trips.reduce((s, t) => s + t.pnl, 0);
  if (loss === 0) {
    return {
      profitFactor: gain > 0 ? null : 0,
      wins,
      losses,
      netProfit,
      status: gain > 0 ? "insufficient_data" : "ok",
    };
  }
  return { profitFactor: gain / loss, wins, losses, netProfit, status: "ok" };
}

export function spyBuyAndHold(opts: {
  startingCash: number;
  startClose: number | null;
  lastClose: number | null;
  paperEquity: number | null;
}): {
  status: "ok" | "insufficient_data";
  label: CapitalDataLabel;
  spyReturnPct: number | null;
  paperReturnPct: number | null;
  vsBuyHoldPct: number | null;
} {
  if (opts.startClose == null || opts.lastClose == null || opts.startClose <= 0 || opts.startingCash <= 0) {
    return {
      status: "insufficient_data",
      label: "unknown",
      spyReturnPct: null,
      paperReturnPct: null,
      vsBuyHoldPct: null,
    };
  }
  const spyReturnPct = ((opts.lastClose - opts.startClose) / opts.startClose) * 100;
  const paperReturnPct =
    opts.paperEquity != null ? ((opts.paperEquity - opts.startingCash) / opts.startingCash) * 100 : null;
  return {
    status: "ok",
    label: "observed",
    spyReturnPct,
    paperReturnPct,
    vsBuyHoldPct: paperReturnPct != null ? paperReturnPct - spyReturnPct : null,
  };
}

export function evaluateLossLimits(opts: {
  equity: number;
  startingCash: number;
  maxLossPct: number;
  preservationCash: number;
}): { breach: null | "max_loss" | "preservation"; reason: string | null } {
  if (!(opts.equity > 0) || !(opts.startingCash > 0)) {
    return { breach: null, reason: null };
  }
  const lossPct = ((opts.startingCash - opts.equity) / opts.startingCash) * 100;
  if (opts.maxLossPct > 0 && lossPct >= opts.maxLossPct) {
    return {
      breach: "max_loss",
      reason: `Paper equity loss ${lossPct.toFixed(2)}% exceeded preservation limit ${opts.maxLossPct}%`,
    };
  }
  if (opts.preservationCash > 0 && opts.equity <= opts.preservationCash) {
    return {
      breach: "preservation",
      reason: `Paper equity ${opts.equity.toFixed(2)} at or below preservation cash ${opts.preservationCash}`,
    };
  }
  return { breach: null, reason: null };
}

export function stooqBlockReason(text: string, contentType?: string | null, httpStatus?: number | null): string | null {
  const body = String(text || "");
  const type = String(contentType || "").toLowerCase();
  if (httpStatus && httpStatus !== 200) return `stooq_http_${httpStatus}`;
  if (
    type.includes("text/html") ||
    /<!DOCTYPE html/i.test(body) ||
    /<html[\s>]/i.test(body) ||
    /verify your browser/i.test(body) ||
    /just a moment/i.test(body) ||
    /cf-challenge|challenge-platform|js challenge/i.test(body)
  ) {
    return "stooq_javascript_challenge";
  }
  return null;
}

export function parseStooqCsv(text: string): SpyBar[] {
  const lines = String(text || "")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0] || "";
  if (!/^Date,/i.test(header)) return [];
  const bars: SpyBar[] = [];
  for (const line of lines.slice(1)) {
    const [date, open, high, low, close, volume] = line.split(",");
    const o = Number(open);
    const h = Number(high);
    const l = Number(low);
    const c = Number(close);
    const v = Number(volume);
    if (!date || ![o, h, l, c].every((n) => Number.isFinite(n) && n > 0)) continue;
    bars.push({ date, open: o, high: h, low: l, close: c, volume: Number.isFinite(v) ? v : 0 });
  }
  return bars;
}

export function observedMarketStats(bars: SpyBar[]): {
  label: CapitalDataLabel;
  lastClose: number | null;
  startClose: number | null;
  trend: "up" | "down" | "flat" | "unknown";
  realizedVolPct: number | null;
  avgVolume: number | null;
  sampleSize: number;
  status: "ok" | "insufficient_data";
} {
  if (bars.length < 2) {
    return {
      label: "unknown",
      lastClose: bars[0]?.close ?? null,
      startClose: bars[0]?.close ?? null,
      trend: "unknown",
      realizedVolPct: null,
      avgVolume: null,
      sampleSize: bars.length,
      status: "insufficient_data",
    };
  }
  const start = bars[0]!;
  const last = bars[bars.length - 1]!;
  const rets: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1]!.close;
    const cur = bars[i]!.close;
    if (prev > 0) rets.push((cur - prev) / prev);
  }
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  const varc = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / rets.length;
  const vol = Math.sqrt(varc) * Math.sqrt(252) * 100;
  const chg = (last.close - start.close) / start.close;
  const trend = Math.abs(chg) < 0.005 ? "flat" : chg > 0 ? "up" : "down";
  const avgVolume = bars.reduce((s, b) => s + b.volume, 0) / bars.length;
  return {
    label: "observed",
    lastClose: last.close,
    startClose: start.close,
    trend,
    realizedVolPct: Number.isFinite(vol) ? vol : null,
    avgVolume,
    sampleSize: bars.length,
    status: "ok",
  };
}

async function defaultMarketFetch(url: string): Promise<{ ok: boolean; text: string; status: number; contentType?: string | null }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "user-agent": "IFCDC-AURA-Capital-Paper/1.0",
        accept: "text/csv,text/plain;q=0.9,*/*;q=0.1",
      },
    });
    const text = await res.text();
    return { ok: res.ok, text, status: res.status, contentType: res.headers.get("content-type") };
  } catch {
    return { ok: false, text: "", status: 0, contentType: null };
  } finally {
    clearTimeout(t);
  }
}

function unknownFeed(partial: Partial<ObservedSpyFeed> & { source: string; bodyText?: string }): ObservedSpyFeed {
  const { bodyText, ...rest } = partial;
  const bodyKind = rest.bodyKind ?? classifyMarketBody(bodyText || "", rest.contentType);
  return {
    bars: rest.bars ?? [],
    source: rest.source,
    label: "unknown",
    status: "unknown",
    dashboardLabel: "Unknown",
    probedAt: rest.probedAt ?? new Date().toISOString(),
    httpStatus: rest.httpStatus ?? null,
    contentType: rest.contentType ?? null,
    blockReason: rest.blockReason ?? null,
    lastBarDate: rest.lastBarDate ?? null,
    notLiveQuote: true,
    failClosed: true,
    liveQuote: false,
    bodyKind,
    connectivityResolved: false,
    connectivityEvidence:
      rest.connectivityEvidence ??
      (bodyKind === "html"
        ? "HTML challenge or non-CSV body — fail-closed Unknown"
        : `Unknown feed (${rest.blockReason || rest.source})`),
    alternativesTried: rest.alternativesTried ?? MARKET_DATA_ALTERNATIVES_TRIED,
  };
}

const ALPACA_IEX_OPEN_STALE_MS = 15 * 60 * 1000;
const ALPACA_IEX_CLOSED_STALE_MS = 4 * 24 * 60 * 60 * 1000;

export async function fetchObservedSpyDaily(fetchImpl?: MarketFetch | null): Promise<ObservedSpyFeed> {
  const probedAt = new Date().toISOString();
  if ((process.env.AURA_CAPITAL_SKIP_MARKET || "").trim() === "1" && !fetchImpl && !marketFetchImpl) {
    return unknownFeed({ source: "skipped", probedAt, blockReason: "skipped_by_env" });
  }
  if (!fetchImpl && !marketFetchImpl && marketCache) {
    const ttl = marketCache.value.status === "ok" ? MARKET_TTL_MS : MARKET_FAIL_TTL_MS;
    if (Date.now() - marketCache.at < ttl) return marketCache.value;
  }
  if (!fetchImpl && !marketFetchImpl) {
    const alpaca = await probeAlpacaPaperConnectivity({ useCache: true });
    const maxAge = alpaca.clockOpen ? ALPACA_IEX_OPEN_STALE_MS : ALPACA_IEX_CLOSED_STALE_MS;
    const fresh = Boolean(alpaca.spyOk && alpaca.spyLast && alpaca.spyAgeMs != null && alpaca.spyAgeMs <= maxAge);
    if (fresh && alpaca.authOk) {
      const tradeDay = alpaca.spyTimestamp ? alpaca.spyTimestamp.slice(0, 10) : probedAt.slice(0, 10);
      const px = alpaca.spyLast as number;
      const value: ObservedSpyFeed = {
        bars: [{ date: tradeDay, open: px, high: px, low: px, close: px, volume: 0 }],
        source: "alpaca_iex",
        label: "observed",
        status: "ok",
        dashboardLabel: "Observed",
        probedAt,
        httpStatus: alpaca.httpStatus,
        contentType: "application/json",
        blockReason: null,
        lastBarDate: tradeDay,
        notLiveQuote: true,
        failClosed: false,
        liveQuote: false,
        bodyKind: "other",
        connectivityResolved: true,
        connectivityEvidence: `Alpaca IEX SPY last=${px} ageMs=${alpaca.spyAgeMs}`,
        alternativesTried: MARKET_DATA_ALTERNATIVES_TRIED,
      };
      marketCache = { at: Date.now(), value };
      return value;
    }
    const value = unknownFeed({
      source: "alpaca_iex",
      probedAt,
      httpStatus: alpaca.httpStatus,
      contentType: "application/json",
      blockReason: alpaca.authOk
        ? alpaca.spyOk
          ? "alpaca_iex_stale_fail_closed"
          : "alpaca_iex_unavailable_fail_closed"
        : alpaca.keysPresent
          ? `alpaca_auth_fail_closed:${alpaca.reason}`
          : "alpaca_keys_unset_no_stooq_fallback",
    });
    marketCache = { at: Date.now(), value };
    return value;
  }
  const fetchFn = fetchImpl || marketFetchImpl || defaultMarketFetch;
  const res = await fetchFn(STOOQ_SPY_DAILY_CSV);
  const contentType = "contentType" in res ? (res as { contentType?: string | null }).contentType || null : null;
  const challenge = stooqBlockReason(res.text, contentType, res.status);
  if (!res.ok || challenge) {
    const value = unknownFeed({
      source: "stooq",
      probedAt,
      httpStatus: res.status,
      contentType,
      blockReason: challenge || `stooq_http_${res.status || 0}`,
      bodyText: res.text,
      bodyKind: classifyMarketBody(res.text, contentType),
      connectivityEvidence: classifyMarketBody(res.text, contentType) === "html" ? "HTML body, not CSV" : `Stooq blocked (${challenge || res.status})`,
    });
    if (!fetchImpl) marketCache = { at: Date.now(), value };
    return value;
  }
  const bars = parseStooqCsv(res.text).slice(-90);
  if (bars.length === 0) {
    const value = unknownFeed({
      source: "stooq",
      probedAt,
      httpStatus: res.status,
      contentType,
      blockReason: "stooq_csv_empty_or_unparsed",
    });
    if (!fetchImpl) marketCache = { at: Date.now(), value };
    return value;
  }
  const lastBarDate = bars[bars.length - 1]?.date || null;
  const value: ObservedSpyFeed = {
    bars,
    source: "stooq_public_csv",
    label: "observed",
    status: "ok",
    dashboardLabel: "Observed",
    probedAt,
    httpStatus: res.status,
    contentType,
    blockReason: null,
    lastBarDate,
    notLiveQuote: true,
    failClosed: false,
    liveQuote: false,
    bodyKind: "csv",
    connectivityResolved: true,
    connectivityEvidence: `Stooq CSV parsed (${bars.length} bars) — injected/test path, not runtime default`,
    alternativesTried: MARKET_DATA_ALTERNATIVES_TRIED,
  };
  if (!fetchImpl) marketCache = { at: Date.now(), value };
  return value;
}

async function defaultAuraChat(prompt: string): Promise<string> {
  const { ifcdc } = await import("../lib/ifcdc");
  const aura = ifcdc.aura;
  if (!aura?.chat) throw new Error("aura_unavailable");
  return aura.chat([{ role: "user", content: prompt }], { temperature: 0.2, maxTokens: 400 });
}

export async function generateAiMarketCommentary(observed: {
  trend: string;
  realizedVolPct: number | null;
  lastClose: number | null;
  sampleSize: number;
}): Promise<{ text: string; label: CapitalDataLabel; status: "ok" | "unknown" | "disabled" }> {
  if (!isCapitalAiAnalysisEnabled()) {
    return { text: "AI market commentary disabled (AURA_CAPITAL_AI_ANALYSIS default false — no extra spend).", label: "unknown", status: "disabled" };
  }
  try {
    const chat = auraChatImpl || defaultAuraChat;
    const text = await chat(
      `You are AURA Capital literacy assistant. This is PAPER trading only; live brokerage is disabled. Label nothing as a live quote. Observed SPY sampleSize=${observed.sampleSize} trend=${observed.trend} realizedVolPct=${observed.realizedVolPct} lastClose=${observed.lastClose}. Explain in 4 short sentences: trend vs volatility literacy, why a 1h breakout signal might fire or be rejected, and overfitting caution. Do not invent prices.`,
    );
    const trimmed = String(text || "").trim();
    if (!trimmed) return { text: "Unknown", label: "unknown", status: "unknown" };
    return { text: trimmed.slice(0, 2000), label: "ai_generated", status: "ok" };
  } catch {
    return { text: "Unknown — @ifcdc/aura-ai unavailable", label: "unknown", status: "unknown" };
  }
}

function riskConfig() {
  return {
    maxDrawdownPct: envFloat("AURA_CAPITAL_MAX_DRAWDOWN_PCT", 20),
    maxLossPct: envFloat("AURA_CAPITAL_MAX_LOSS_PCT", 15),
    preservationCash: envFloat("AURA_CAPITAL_PRESERVATION_CASH", 0),
    maxQty: envFloat("AURA_CAPITAL_MAX_POSITION_QTY", 100),
    maxNotional: envFloat("AURA_CAPITAL_MAX_NOTIONAL", 50_000),
    riskPerTradePct: envFloat("AURA_CAPITAL_RISK_PER_TRADE_PCT", 1),
  };
}

export async function ensurePaperIntelligenceTables(): Promise<void> {
  if (!isCapitalModuleEnabled()) return;
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS aura_capital_lessons (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      source TEXT NOT NULL,
      lesson TEXT NOT NULL,
      signal_id TEXT,
      metadata_json TEXT
    );
    CREATE TABLE IF NOT EXISTS aura_capital_research_proposals (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      title TEXT NOT NULL,
      proposal TEXT NOT NULL,
      status TEXT NOT NULL,
      founder_decision TEXT,
      decided_at TEXT,
      actor_email TEXT,
      isolated INTEGER NOT NULL DEFAULT 1,
      applies_to_active_strategy INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_aura_capital_lessons_created ON aura_capital_lessons(created_at DESC);
  `);
}

async function listFills(db: Database) {
  const rows = await db.all<{
    created_at: string;
    action: string;
    qty: number;
    fill_price: number;
    costs: number;
  }>(
    `SELECT created_at, action, qty, fill_price, costs FROM aura_capital_paper_orders
     WHERE status = 'filled' AND ledger_namespace = ? ORDER BY created_at ASC`,
    CAPITAL_LEDGER_NAMESPACE,
  );
  return Array.isArray(rows) ? rows : [];
}

export async function persistCapitalLesson(opts: {
  source: string;
  lesson: string;
  signalId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await ensurePaperIntelligenceTables();
    const db = await getCapitalDb();
    await db.run(
      `INSERT INTO aura_capital_lessons (id, created_at, source, lesson, signal_id, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      new Date().toISOString(),
      opts.source.slice(0, 80),
      opts.lesson.slice(0, 2000),
      opts.signalId || null,
      opts.metadata ? JSON.stringify(opts.metadata).slice(0, 2000) : null,
    );
  } catch {
    /* lessons must never break fills */
  }
}

export async function harvestRejectedLessons(): Promise<number> {
  await ensurePaperIntelligenceTables();
  const db = await getCapitalDb();
  const rejected = await db.all<{ id: string; status: string; error: string | null; action: string; received_at: string }>(
    `SELECT id, status, error, action, received_at FROM aura_capital_signals
     WHERE status LIKE 'rejected_%' OR status = 'blocked_shutdown'
     ORDER BY received_at DESC LIMIT 50`,
  );
  const rows = Array.isArray(rejected) ? rejected : [];
  let n = 0;
  for (const row of rows) {
    const existing = await db.get<{ c: number }>(
      `SELECT COUNT(*) as c FROM aura_capital_lessons WHERE signal_id = ?`,
      row.id,
    );
    if (Number(existing?.c ?? 0) > 0) continue;
    await persistCapitalLesson({
      source: "rejected_opportunity",
      lesson: `Rejected ${row.action}: ${row.status}${row.error ? ` (${row.error})` : ""}. Active strategy remains locked to ${CAPITAL_STRATEGY}. Live trading disabled.`,
      signalId: row.id,
      metadata: { status: row.status },
    });
    n += 1;
  }
  return n;
}

export async function createResearchProposal(opts: {
  title: string;
  proposal: string;
  actorEmail?: string | null;
}): Promise<{ id: string; appliesToActiveStrategy: false; isolated: true }> {
  await ensurePaperIntelligenceTables();
  const db = await getCapitalDb();
  const id = crypto.randomUUID();
  await db.run(
    `INSERT INTO aura_capital_research_proposals
      (id, created_at, title, proposal, status, founder_decision, decided_at, actor_email, isolated, applies_to_active_strategy)
     VALUES (?, ?, ?, ?, 'research_only', NULL, NULL, ?, 1, 0)`,
    id,
    new Date().toISOString(),
    String(opts.title || "untitled").slice(0, 200),
    String(opts.proposal || "").slice(0, 4000),
    opts.actorEmail || null,
  );
  return { id, appliesToActiveStrategy: false, isolated: true };
}

export async function reviewResearchProposal(opts: {
  id: string;
  decision: "approve" | "reject";
  actorEmail?: string | null;
}): Promise<{ ok: boolean; appliesToActiveStrategy: false; status: string; error?: string }> {
  await ensurePaperIntelligenceTables();
  const db = await getCapitalDb();
  const row = await db.get<{ id: string }>(`SELECT id FROM aura_capital_research_proposals WHERE id = ?`, opts.id);
  if (!row) return { ok: false, appliesToActiveStrategy: false, status: "missing", error: "proposal_not_found" };
  const status = opts.decision === "approve" ? "approved_pending_code_change" : "rejected";
  await db.run(
    `UPDATE aura_capital_research_proposals
     SET status = ?, founder_decision = ?, decided_at = ?, actor_email = ?
     WHERE id = ?`,
    status,
    opts.decision,
    new Date().toISOString(),
    opts.actorEmail || null,
    opts.id,
  );
  return { ok: true, appliesToActiveStrategy: false, status };
}

export async function enforcePaperLossLimits(): Promise<{ shutdown: boolean; reason: string | null }> {
  if (!isCapitalModuleEnabled() || !isPaperTradingEnabled()) {
    return { shutdown: false, reason: null };
  }
  if (await isEmergencyShutdown()) return { shutdown: true, reason: "already_shutdown" };
  const analytics = await getCapitalAnalytics();
  const db = await getCapitalDb();
  const control = await db.get<{ paper_starting_cash: number }>(
    "SELECT paper_starting_cash FROM aura_capital_control WHERE id = 'default'",
  );
  const startingCash = Number(control?.paper_starting_cash ?? 100000);
  const equity = Number(analytics.equity ?? analytics.cash ?? startingCash);
  const cfg = riskConfig();
  const evald = evaluateLossLimits({
    equity,
    startingCash,
    maxLossPct: cfg.maxLossPct,
    preservationCash: cfg.preservationCash,
  });
  if (!evald.breach || !evald.reason) return { shutdown: false, reason: null };
  await setEmergencyShutdown({
    shutdown: true,
    reason: evald.reason,
  });
  return { shutdown: true, reason: evald.reason };
}

function periodKey(iso: string, kind: "daily" | "weekly" | "monthly"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  if (kind === "daily") return `${y}-${m}-${day}`;
  if (kind === "monthly") return `${y}-${m}`;
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const wd = start.getUTCDay();
  start.setUTCDate(start.getUTCDate() - wd);
  return start.toISOString().slice(0, 10);
}

export async function getPaperIntelligenceSnapshot(opts?: { includeMarket?: boolean }): Promise<Record<string, unknown>> {
  const live = liveTradingStatus();
  const empty = {
    liveTrading: live,
    strategyLocked: CAPITAL_STRATEGY_LOCKED,
    activeStrategy: CAPITAL_STRATEGY,
    researchIsolated: CAPITAL_RESEARCH_ISOLATED,
  };
  if (!isCapitalModuleEnabled()) {
    return { ...empty, status: "module_disabled" };
  }
  await ensurePaperIntelligenceTables();
  const db = await getCapitalDb();
  const analytics = await getCapitalAnalytics();
  const fills = await listFills(db);
  const mapped = fills.map((r) => ({
    createdAt: r.created_at,
    action: r.action,
    qty: Number(r.qty),
    fillPrice: Number(r.fill_price),
    costs: Number(r.costs || 0),
  }));
  const trips = pairRoundTrips(mapped);
  const pf = profitFactorFromTrips(trips.trips);
  const marksRaw = await db.all<{ equity: number; created_at: string }>(
    `SELECT equity, created_at FROM aura_capital_equity_marks WHERE ledger_namespace = ? ORDER BY created_at ASC`,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const marks = Array.isArray(marksRaw) ? marksRaw : [];
  const dd = maxDrawdownFromMarks(marks);
  const firstFillAt = mapped[0]?.createdAt || null;
  const days =
    firstFillAt && Number.isFinite(Date.parse(firstFillAt))
      ? (Date.now() - Date.parse(firstFillAt)) / (24 * 60 * 60 * 1000)
      : 0;
  const trackRecord =
    mapped.length >= MIN_FILLS_FOR_TRACK_RECORD && days >= MIN_DAYS_FOR_TRACK_RECORD ? "ok" : "insufficient_data";

  const signalCounts = await db.get<{
    total: number;
    hmac: number;
    filled: number;
    rejected: number;
    duplicates: number;
  }>(
    `SELECT
        COUNT(*) as total,
        SUM(CASE WHEN auth_method = 'hmac' THEN 1 ELSE 0 END) as hmac,
        SUM(CASE WHEN status = 'paper_filled' THEN 1 ELSE 0 END) as filled,
        SUM(CASE WHEN status LIKE 'rejected_%' THEN 1 ELSE 0 END) as rejected,
        SUM(CASE WHEN status LIKE '%duplicate%' THEN 1 ELSE 0 END) as duplicates
      FROM aura_capital_signals`,
  );

  const cfg = riskConfig();
  const lastPx = analytics.lastPrice;
  const sizing = suggestedPositionSize({
    cash: analytics.cash,
    price: lastPx && lastPx > 0 ? lastPx : 0,
    maxQty: cfg.maxQty,
    maxNotional: cfg.maxNotional,
    riskPerTradePct: cfg.riskPerTradePct,
  });

  let market: Record<string, unknown> = {
    label: "unknown",
    dashboardLabel: "Unknown",
    status: "unknown",
    note: "Public feed not loaded",
    failClosed: true,
  };
  let buyHold = spyBuyAndHold({
    startingCash: Number((await db.get<{ paper_starting_cash: number }>("SELECT paper_starting_cash FROM aura_capital_control WHERE id = 'default'"))?.paper_starting_cash ?? 100000),
    startClose: null,
    lastClose: null,
    paperEquity: analytics.equity,
  });
  let ai: { text: string; label: CapitalDataLabel; status: "ok" | "unknown" | "disabled" } = {
    text: "Unknown",
    label: "unknown",
    status: "disabled",
  };

  if (opts?.includeMarket !== false) {
    const feed = await fetchObservedSpyDaily();
    const stats = observedMarketStats(feed.bars);
    const literacy = [
      "Observed vs AI-generated are labeled separately.",
      "Volatility is the typical size of daily percent moves, annualized from the public sample — not a forecast.",
      "Volume is observed share count from the public CSV when present.",
      "Economic calendar is not ingested here; macro is Unknown unless a public feed is added later.",
    ];
    const marketStatus = feed.status === "ok" ? stats.status : "unknown";
    const marketLabel = marketStatus === "ok" ? feed.label : "unknown";
    market = {
      source: feed.source,
      label: marketLabel,
      dashboardLabel: marketLabel === "observed" ? "Observed" : "Unknown",
      status: marketStatus,
      lastClose: stats.lastClose,
      lastBarDate: feed.lastBarDate,
      probedAt: feed.probedAt,
      httpStatus: feed.httpStatus,
      blockReason: feed.blockReason,
      trend: stats.trend,
      realizedVolPct: stats.realizedVolPct,
      avgVolume: stats.avgVolume,
      sampleSize: stats.sampleSize,
      notLiveQuote: true,
      liveQuote: false,
      failClosed: marketLabel !== "observed",
      bodyKind: feed.bodyKind,
      connectivityResolved: feed.connectivityResolved,
      connectivityEvidence: feed.connectivityEvidence,
      alternativesTried: feed.alternativesTried,
      providerDecision: {
        authorizedProvider: MARKET_DATA_PROVIDER_DECISION.authorizedProvider,
        paidKeys: false,
        whenBlocked: "Unknown",
        yahooUnofficial: false,
        unofficialExchangeCdn: false,
      },
      literacy,
      economicCalendar: { status: "unknown", label: "unknown", note: "No public econ calendar wired" },
      lanes: {
        verifiedMarketFacts: marketLabel === "observed" ? (feed.source === "alpaca_iex" ? "observed_alpaca_iex" : "observed_injected_stooq_csv") : "unknown",
        warrenBuffett: "buffett_sourced_verified",
        aiAnalysis: "ai_generated_or_disabled",
      },
    };
    const startClose = feed.bars[0]?.close ?? null;
    const lastClose = feed.bars[feed.bars.length - 1]?.close ?? null;
    buyHold = spyBuyAndHold({
      startingCash: Number(
        (await db.get<{ paper_starting_cash: number }>("SELECT paper_starting_cash FROM aura_capital_control WHERE id = 'default'"))
          ?.paper_starting_cash ?? 100000,
      ),
      startClose,
      lastClose,
      paperEquity: analytics.equity,
    });
    ai = await generateAiMarketCommentary({
      trend: stats.trend,
      realizedVolPct: stats.realizedVolPct,
      lastClose: stats.lastClose,
      sampleSize: stats.sampleSize,
    });
  }

  const reports = {
    daily: summarizePeriod(mapped, trips.trips, "daily"),
    weekly: summarizePeriod(mapped, trips.trips, "weekly"),
    monthly: summarizePeriod(mapped, trips.trips, "monthly"),
  };

  const lessons = await db.all(
    `SELECT id, created_at as createdAt, source, lesson, signal_id as signalId
     FROM aura_capital_lessons ORDER BY created_at DESC LIMIT 20`,
  );
  const proposals = await db.all(
    `SELECT id, created_at as createdAt, title, proposal, status, founder_decision as founderDecision, isolated, applies_to_active_strategy as appliesToActiveStrategy
     FROM aura_capital_research_proposals ORDER BY created_at DESC LIMIT 20`,
  );

  const lastAccepted = await db.get<{ error: string | null; status: string; action: string }>(
    `SELECT error, status, action FROM aura_capital_signals
     WHERE status = 'paper_filled' ORDER BY received_at DESC LIMIT 1`,
  );
  const lastRejected = await db.get<{ error: string | null; status: string; action: string }>(
    `SELECT error, status, action FROM aura_capital_signals
     WHERE status LIKE 'rejected_%' ORDER BY received_at DESC LIMIT 1`,
  );

  return {
    liveTrading: live,
    liveHardBlock: LIVE_TRADING_HARD_BLOCK,
    strategyLocked: CAPITAL_STRATEGY_LOCKED,
    activeStrategy: CAPITAL_STRATEGY,
    symbol: CAPITAL_SYMBOL,
    timeframe: CAPITAL_TIMEFRAME,
    researchIsolated: CAPITAL_RESEARCH_ISOLATED,
    autonomous: {
      tvSignalDelivery: {
        hmacSignals: Number(signalCounts?.hmac ?? 0),
        totalSignals: Number(signalCounts?.total ?? 0),
        paperFills: Number(signalCounts?.filled ?? 0),
        rejected: Number(signalCounts?.rejected ?? 0),
        duplicateIndexed: Number(signalCounts?.duplicates ?? 0),
        automatedSimulatedExecution: isPaperTradingEnabled(),
        duplicatePrevention: "delivery_key + order_identity UNIQUE indexes",
        cloudIndependentOfFounderDevice: true,
        architecture: "HQ Render process + Cloudflare Worker ingress; Founder laptop not required after ingest",
        status: Number(signalCounts?.total ?? 0) === 0 ? "insufficient_data" : "observed",
      },
      lastAcceptedRationale: lastAccepted
        ? `Observed paper ${lastAccepted.action} filled under locked strategy ${CAPITAL_STRATEGY}.`
        : "insufficient_data",
      lastRejectedRationale: lastRejected
        ? `Observed reject ${lastRejected.status}: ${lastRejected.error || "no detail"}. Opportunity not simulated.`
        : "insufficient_data",
    },
    market,
    buffettLiteracy: {
      label: "buffett_sourced_verified",
      notAi: true,
      notLiveQuote: true,
      quotes: BUFFETT_SOURCED_VERIFIED_QUOTES,
    },
    aiCommentary: {
      ...ai,
      via: "@ifcdc/aura-ai",
      notDirectOpenAI: true,
    },
    risk: {
      ...cfg,
      exposureQty: analytics.positionQty,
      exposureNotional: analytics.positionQty * (analytics.lastPrice || analytics.avgPrice || 0),
      cash: analytics.cash,
      equity: analytics.equity,
      maxDrawdownPctObserved: dd.maxDrawdownPct,
      maxDrawdownStatus: dd.status,
      suggestedPositionSize: sizing,
      applyRiskSizingToFills: envBool("AURA_CAPITAL_APPLY_RISK_SIZING", false),
      emergencyShutdownRecoverable: true,
      unauthorizedStrategyChange: "rejected at ingest; CAPITAL_STRATEGY is a code constant",
    },
    performance: {
      fills: mapped.length,
      roundTrips: trips.trips.length,
      roundTripStatus: trips.status,
      wins: pf.wins,
      losses: pf.losses,
      winRate: trips.trips.length ? pf.wins / trips.trips.length : null,
      netProfit: pf.netProfit,
      profitFactor: pf.profitFactor,
      profitFactorStatus: pf.status,
      maxDrawdownPct: dd.maxDrawdownPct,
      costsAndSlippage: "applied in paper engine (bps env)",
      spyBuyHold: buyHold,
      outOfSample: {
        status: trackRecord,
        caution: "Short paper history cannot certify out-of-sample edge; treat as insufficient_data until 20 fills and 30 days.",
        fills: mapped.length,
        days: Number(days.toFixed(2)),
      },
      reports,
    },
    learning: {
      lessons: Array.isArray(lessons) ? lessons : [],
      proposals: Array.isArray(proposals) ? proposals : [],
      note: "Proposals stay in isolated research. Founder approval does not mutate the active strategy.",
    },
    notifyFlags: {
      fills: capitalNotifyKindEnabled("fill"),
      risk: capitalNotifyKindEnabled("risk"),
      failures: capitalNotifyKindEnabled("emergency"),
      daily: capitalNotifyKindEnabled("daily"),
      via: "@ifcdc/notifications",
      founderOnly: true,
      deduped: true,
    },
    module: CAPITAL_MODULE,
    ledgerNamespace: CAPITAL_LEDGER_NAMESPACE,
    fundClass: CAPITAL_FUND_CLASS,
  };
}

function summarizePeriod(
  fills: Array<{ createdAt: string; action: string; qty: number; fillPrice: number; costs: number }>,
  trips: RoundTrip[],
  kind: "daily" | "weekly" | "monthly",
) {
  const buckets = new Map<string, { fills: number; net: number; wins: number; losses: number }>();
  for (const f of fills) {
    const key = periodKey(f.createdAt, kind);
    const cur = buckets.get(key) || { fills: 0, net: 0, wins: 0, losses: 0 };
    cur.fills += 1;
    buckets.set(key, cur);
  }
  for (const t of trips) {
    const key = periodKey(t.exitAt, kind);
    const cur = buckets.get(key) || { fills: 0, net: 0, wins: 0, losses: 0 };
    cur.net += t.pnl;
    if (t.win) cur.wins += 1;
    else cur.losses += 1;
    buckets.set(key, cur);
  }
  const rows = [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, 8)
    .map(([period, v]) => ({ period, ...v }));
  return {
    status: fills.length === 0 ? "insufficient_data" : "ok",
    rows,
  };
}

export type DailyPaperReport = {
  asOf: string;
  audience: "founder_only";
  mode: "paper";
  liveTrading: "disabled";
  mixesNonprofitFunds: false;
  capital: {
    startingCapital: number;
    currentPortfolioValue: number;
    availableCash: number;
    openPositionQty: number;
    openPositionNotional: number;
  };
  pnl: {
    daily: number;
    cumulative: number;
    realized: number;
    unrealized: number | null;
    fills: number;
    dailyStatus: "ok" | "insufficient_data";
    cumulativeStatus: "ok" | "insufficient_data";
    trackRecordStatus: "ok" | "insufficient_data";
  };
  signals: {
    accepted: number;
    rejected: number;
    total: number;
    hmac: number;
    historical?: { count: number; lastAt: string | null; lastStatus: string | null };
    current?: { count: number; lastAt: string | null; lastStatus: string | null };
  };
  risk: {
    exposureQty: number;
    exposureNotional: number;
    preservationStatus: "intact" | "shutdown";
    maxDrawdownPctObserved: number | null;
    maxDrawdownStatus: string;
  };
  connectivity: {
    marketData: { status: string; label: string; note: string; source?: string | null };
    tradingView?: {
      historicalHmac: boolean;
      currentHmac: boolean;
      postCorrectionDelivery: boolean;
      note: string;
    };
  };
};

function usd(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDailyPaperReport(report: DailyPaperReport): string {
  const open =
    report.capital.openPositionQty === 0
      ? "none"
      : `${report.capital.openPositionQty} share(s), notional ${usd(report.capital.openPositionNotional)}`;
  const dailyNote =
    report.pnl.fills === 0
      ? "insufficient data — 0 paper fills; not a track record"
      : report.pnl.dailyStatus === "insufficient_data"
        ? "insufficient data — no closed paper activity today"
        : "from closed paper round-trips dated today (UTC calendar buckets)";
  const cumNote =
    report.pnl.fills === 0
      ? "insufficient data — 0 paper fills; not a track record"
      : report.pnl.trackRecordStatus === "insufficient_data"
        ? "ledger P&L only; track record still insufficient (needs 20 fills and 30 days)"
        : "from the paper ledger";
  const schedule = capitalDailySummaryDecision(new Date(report.asOf));
  return [
    "AURA Capital — daily paper summary",
    "",
    "Section 1 — V5 HMAC paper ledger",
    "This section reports V5 / HMAC paper activity only. Engineering tests and shadow results are excluded.",
    "",
    `Schedule: once per America/New_York date at 16:15 local, including daylight-saving transitions. New York date ${schedule.nyDate}.`,
    "",
    "This notice is Founder-only. Live brokerage remains disabled. This is simulated paper trading on a personal paper ledger, segregated from nonprofit grants, donations, payroll, and operating funds. It is not a certified performance track record. Live-readiness uses the same notification path with live flags off.",
    "",
    "Account",
    `- Starting capital: ${usd(report.capital.startingCapital)}`,
    `- Current portfolio value: ${usd(report.capital.currentPortfolioValue)}`,
    `- Available cash: ${usd(report.capital.availableCash)}`,
    `- Open positions: ${open}`,
    "",
    "Performance",
    `- Daily P&L: ${report.pnl.fills === 0 ? `${usd(0)} (${dailyNote})` : usd(report.pnl.daily)}`,
    `- Cumulative P&L: ${report.pnl.fills === 0 ? `${usd(0)} (${cumNote})` : usd(report.pnl.cumulative)}`,
    `- Realized gains/losses: ${usd(report.pnl.realized)}`,
    `- Unrealized gains/losses: ${report.pnl.unrealized == null ? "insufficient data" : usd(report.pnl.unrealized)}`,
    `- Paper fills: ${report.pnl.fills}`,
    "",
    "Signals",
    `- Accepted (paper filled): ${report.signals.accepted}`,
    `- Rejected: ${report.signals.rejected}`,
    `- Historical HMAC activity: ${report.signals.historical?.count ?? 0} recorded` +
      (report.signals.historical?.lastAt
        ? ` (last ${report.signals.historical.lastAt}, ${report.signals.historical.lastStatus || "status unknown"})`
        : " (none)"),
    `- Current signal activity (after Founder JSON correction): ${report.signals.current?.count ?? 0}` +
      (report.signals.current?.lastAt
        ? ` (last ${report.signals.current.lastAt}, ${report.signals.current.lastStatus || "status unknown"})`
        : " (none)"),
    "",
    "Risk and capital preservation",
    `- Exposure: ${report.risk.exposureQty} share(s), notional ${usd(report.risk.exposureNotional)}`,
    `- Capital preservation: ${report.risk.preservationStatus === "shutdown" ? "paper engine halted" : "intact"}`,
    `- Drawdown: ${report.risk.maxDrawdownPctObserved == null ? "insufficient data" : `${report.risk.maxDrawdownPctObserved.toFixed(2)}% observed`}`,
    "",
    "Connectivity",
    `- Market data: ${report.connectivity.marketData.status} (${report.connectivity.marketData.note})`,
    `- TradingView: ${report.connectivity.tradingView?.note || "unknown"}`,
    "",
    "Delivery uses the existing Headquarters notification path (@ifcdc/notifications). Founder-only. Live trading: DISABLED.",
  ].join("\n");
}

export async function buildDailyPaperReport(opts?: { includeMarket?: boolean }): Promise<DailyPaperReport> {
  const snap = await getPaperIntelligenceSnapshot({ includeMarket: opts?.includeMarket !== false });
  const analytics = await getCapitalAnalytics();
  const db = await getCapitalDb();
  const starting = Number(
    (await db.get<{ paper_starting_cash: number }>(
      "SELECT paper_starting_cash FROM aura_capital_control WHERE id = 'default'",
    ))?.paper_starting_cash ?? 100000,
  );
  const auto = snap.autonomous as {
    tvSignalDelivery: { totalSignals: number; paperFills: number; rejected: number; hmacSignals: number };
  };
  const perf = snap.performance as {
    fills: number;
    netProfit: number;
    outOfSample: { status: string };
    reports: { daily: { status: string; rows: Array<{ period: string; net: number; fills: number }> } };
  };
  const risk = snap.risk as {
    exposureQty: number;
    exposureNotional: number;
    cash: number;
    equity: number;
    maxDrawdownPctObserved: number | null;
    maxDrawdownStatus: string;
  };
  const market = (snap.market || {}) as { status?: string; label?: string; blockReason?: string | null; source?: string };
  const last = await db.get<{ received_at: string; status: string; auth_method: string }>(
    `SELECT received_at, status, auth_method FROM aura_capital_signals ORDER BY received_at DESC LIMIT 1`,
  );
  const correctionMs = Date.parse(FOUNDER_TV_JSON_COMPLETE_AT);
  const lastAt = last?.received_at || null;
  const lastMs = lastAt ? Date.parse(lastAt) : NaN;
  const lastIsPreFix = Number.isFinite(lastMs) && Number.isFinite(correctionMs) && lastMs < correctionMs;
  const currentCount = Number(
    (await db.get<{ c: number }>(
      `SELECT COUNT(*) as c FROM aura_capital_signals WHERE received_at >= ?`,
      FOUNDER_TV_JSON_COMPLETE_AT,
    ))?.c ?? 0,
  );
  const historicalCount = Number(
    (await db.get<{ c: number }>(
      `SELECT COUNT(*) as c FROM aura_capital_signals WHERE received_at < ?`,
      FOUNDER_TV_JSON_COMPLETE_AT,
    ))?.c ?? 0,
  );
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayRow = (perf.reports?.daily?.rows || []).find((r) => r.period === todayKey);
  const fills = Number(analytics.fills ?? perf.fills ?? 0);
  const daily = fills === 0 ? 0 : Number(todayRow?.net ?? 0);
  const dailyStatus: "ok" | "insufficient_data" =
    fills === 0 || !todayRow || todayRow.fills === 0 ? "insufficient_data" : "ok";
  const cumulative = fills === 0 ? 0 : Number(analytics.realizedPnl ?? perf.netProfit ?? 0);
  const qty = Number(analytics.positionQty ?? risk.exposureQty ?? 0);
  const lastPx = analytics.lastPrice;
  const notional = qty * (typeof lastPx === "number" && lastPx > 0 ? lastPx : Number(analytics.avgPrice || 0));
  const shutdown = await isEmergencyShutdown();
  const marketStatus = String(market.status || "unknown");
  const marketLabel = String(market.label || "unknown");
  const marketNote =
    marketStatus === "ok" && marketLabel === "observed"
      ? "observed public daily sample — not a live brokerage quote"
      : `unknown this cycle${market.blockReason ? ` (${market.blockReason})` : ""} — not a live brokerage quote`;
  return {
    asOf: new Date().toISOString(),
    audience: "founder_only",
    mode: "paper",
    liveTrading: "disabled",
    mixesNonprofitFunds: false,
    capital: {
      startingCapital: starting,
      currentPortfolioValue: Number(analytics.equity ?? risk.equity ?? starting),
      availableCash: Number(analytics.cash ?? risk.cash ?? starting),
      openPositionQty: qty,
      openPositionNotional: notional,
    },
    pnl: {
      daily,
      cumulative,
      realized: Number(analytics.realizedPnl ?? 0),
      unrealized: analytics.unrealized,
      fills,
      dailyStatus,
      cumulativeStatus: fills === 0 ? "insufficient_data" : "ok",
      trackRecordStatus: perf.outOfSample?.status === "ok" ? "ok" : "insufficient_data",
    },
    signals: {
      accepted: Number(auto.tvSignalDelivery.paperFills ?? 0),
      rejected: Number(auto.tvSignalDelivery.rejected ?? 0),
      total: Number(auto.tvSignalDelivery.totalSignals ?? 0),
      hmac: Number(auto.tvSignalDelivery.hmacSignals ?? 0),
      historical: {
        count: historicalCount,
        lastAt: lastIsPreFix ? lastAt : null,
        lastStatus: lastIsPreFix ? last?.status || null : null,
      },
      current: {
        count: currentCount,
        lastAt: !lastIsPreFix ? lastAt : null,
        lastStatus: !lastIsPreFix ? last?.status || null : null,
      },
    },
    risk: {
      exposureQty: qty,
      exposureNotional: notional,
      preservationStatus: shutdown ? "shutdown" : "intact",
      maxDrawdownPctObserved: risk.maxDrawdownPctObserved ?? null,
      maxDrawdownStatus: String(risk.maxDrawdownStatus || "insufficient_data"),
    },
    connectivity: {
      marketData: { status: marketStatus, label: marketLabel, note: marketNote, source: market.source || null },
      tradingView: {
        historicalHmac: historicalCount > 0 || (Boolean(last?.auth_method === "hmac") && lastIsPreFix),
        currentHmac: Boolean(currentCount > 0 && !lastIsPreFix && last?.auth_method === "hmac"),
        postCorrectionDelivery: Boolean(currentCount > 0 && !lastIsPreFix),
        note:
          currentCount > 0 && !lastIsPreFix && last?.auth_method === "hmac"
            ? `current HMAC delivery observed after the Founder JSON correction (${lastAt})`
            : historicalCount > 0 || (Boolean(last?.auth_method === "hmac") && lastIsPreFix)
              ? "historical HMAC is recorded; current TradingView delivery after the Founder JSON correction is pending"
              : "no HMAC-authenticated TradingView delivery observed",
      },
    },
  };
}

export async function dailySummaryMessage(): Promise<string> {
  const report = await buildDailyPaperReport({ includeMarket: true });
  const { loadExperimentalFounderSection } = await import("./auraCapitalWinExperimentalIntel");
  const experimental = await loadExperimentalFounderSection();
  return `${formatDailyPaperReport(report)}\n\n${experimental}`;
}

export async function tickPaperIntelligence(): Promise<{
  shutdown: boolean;
  lessonsHarvested: number;
  dailyDue: boolean;
  dailyKey: string;
  dailyMessage: string;
}> {
  const lessonsHarvested = await harvestRejectedLessons();
  const loss = await enforcePaperLossLimits();
  const schedule = capitalDailySummaryDecision(new Date());
  if (!schedule.due) {
    return {
      shutdown: loss.shutdown,
      lessonsHarvested,
      dailyDue: false,
      dailyKey: schedule.dedupeKey,
      dailyMessage: "",
    };
  }
  const dailyMessage = await dailySummaryMessage();
  return {
    shutdown: loss.shutdown,
    lessonsHarvested,
    dailyDue: true,
    dailyKey: schedule.dedupeKey,
    dailyMessage,
  };
}
