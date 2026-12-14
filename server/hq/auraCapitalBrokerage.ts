/**
 * AURA Capital — regulated broker registry + SANDBOX-only connectivity.
 *
 * Live/production brokerage URLs are never called. Credentials come from env only
 * (never git). Missing sandbox keys → fail-closed client + tests use mocks.
 * LIVE_TRADING_HARD_BLOCK remains in auraCapitalIntelligence.ts and is not removed.
 */
export const ALPACA_PAPER_API_BASE = "https://paper-api.alpaca.markets";
export const ALPACA_LIVE_API_BASE = "https://api.alpaca.markets";
export const ALPACA_DATA_API_BASE = "https://data.alpaca.markets";
export const ALPACA_PAPER_IEX_FEED = "iex";

/** Founder-verified external paper snapshot (2026-12-14). Not this-agent-observed. Not a current-process green. */
export const FOUNDER_VERIFIED_ALPACA_PAPER = {
  source: "founder_verified_external",
  thisAgentObserved: false as const,
  recordedAt: "2026-12-14T17:13:00.000Z",
  httpStatus: 200,
  accountStatus: "ACTIVE",
  cash: 100_000,
  buyingPower: 200_000,
  equity: 100_000,
  positionCount: 0,
  clockOpen: true,
  spyOk: true,
  spyLast: 703.03,
  spyAgeMsApprox: 3000,
  spyFeed: ALPACA_PAPER_IEX_FEED,
  note: "Founder-verified isolated paper auth + IEX SPY. Do not treat as this HQ process probe.",
  roundTrip: {
    source: "founder_verified_external",
    thisAgentObserved: false as const,
    autonomousTvStrategy: false as const,
    reason: "paper_round_trip_filled",
    duplicateRejected: true,
    sellBlockedShort: false,
    leftoverCanceled: true,
    cashStart: 100_000,
    cashAfterBuy: 99_298.7,
    cashAfterSell: 100_000.04,
    equityFinal: 100_000.04,
    buyingPowerFinal: 200_000.08,
    positionCountFinal: 0,
    netSimulatedCash: 0.04,
  },
} as const;
const PAPER_BROKER_PROBE_TTL_MS = 20_000;
const PAPER_BROKER_PROBE_TIMEOUT_MS = 4_000;

export type BrokerSandboxAvailability = "official_paper_api" | "paper_after_funded_live" | "platform_only_no_order_api" | "unknown";

export interface RegulatedBrokerRow {
  id: "alpaca" | "ibkr" | "schwab" | "fidelity";
  name: string;
  regulator: string;
  officialApiDocs: string;
  sandboxAvailability: BrokerSandboxAvailability;
  sandboxNotes: string;
  accountRequirements: string;
  fees: string;
  apiPermissions: string;
  compatibleThisBuild: boolean;
  founderActionToObtainSandbox: string;
  productionOrdersAllowedInThisBuild: false;
}

/** Public documentation snapshot (2026-12-14). Unknown stays Unknown. */
export const REGULATED_BROKER_TABLE: readonly RegulatedBrokerRow[] = [
  {
    id: "alpaca",
    name: "Alpaca Securities LLC",
    regulator: "SEC / FINRA (US broker-dealer); paper-only accounts available globally by email",
    officialApiDocs: "https://docs.alpaca.markets/docs/paper-trading",
    sandboxAvailability: "official_paper_api",
    sandboxNotes: "Official paper host paper-api.alpaca.markets. Paper keys are distinct from live keys. Simulated fills; not a live exchange.",
    accountRequirements: "Paper-only: email signup. Live trading: US brokerage onboarding (Founder action; not performed by this agent).",
    fees: "No API fee documented for paper. Live US stock/ETF commissions: see Alpaca pricing (Unknown here if unpublished in this session).",
    apiPermissions: "Trading API: account, orders, positions. Paper IEX data on paper-only accounts. This build never requests live trading permission.",
    compatibleThisBuild: true,
    founderActionToObtainSandbox: "Founder may create an Alpaca paper-only account and set AURA_CAPITAL_BROKER_SANDBOX_KEY / AURA_CAPITAL_BROKER_SANDBOX_SECRET (env, never git). Agent will not sign up.",
    productionOrdersAllowedInThisBuild: false,
  },
  {
    id: "ibkr",
    name: "Interactive Brokers (IBKR Pro)",
    regulator: "SEC / FINRA / CFTC (US) plus local affiliates",
    officialApiDocs: "https://www.interactivebrokers.com/campus/ibkr-api-page/web-api-home/",
    sandboxAvailability: "paper_after_funded_live",
    sandboxNotes: "IBKR documents Web API and TWS API against paper accounts. FAQ: paper is available after a funded live IBKR Pro account.",
    accountRequirements: "Funded IBKR Pro live account before paper API (Founder action). APIs free for open funded Pro accounts per IBKR FAQ.",
    fees: "No separate API fee documented. Commissions per IBKR schedule. FIX has a monthly minimum. Unknown exact share commission without an account.",
    apiPermissions: "Web API / TWS API orders, accounts, market data subscriptions. OAuth/session methods may need IBKR approval.",
    compatibleThisBuild: false,
    founderActionToObtainSandbox: "Do not open or fund IBKR from this isolated build. Client not wired.",
    productionOrdersAllowedInThisBuild: false,
  },
  {
    id: "schwab",
    name: "Charles Schwab Trader API",
    regulator: "SEC / FINRA",
    officialApiDocs: "https://developer.schwab.com/",
    sandboxAvailability: "platform_only_no_order_api",
    sandboxNotes: "thinkorswim paperMoney is a platform simulator. No documented Trader API route into paperMoney as of public comparisons checked 2026-12-14.",
    accountRequirements: "Schwab brokerage account + approved developer app. paperMoney is not an order sandbox for automation.",
    fees: "No Trader API fee documented. Online US stock/ETF commissions $0 at Schwab; options $0.65/contract (public pricing). Unknown for API-originated specials.",
    apiPermissions: "Trader API: accounts, quotes, live orders (real money). Not used in this build.",
    compatibleThisBuild: false,
    founderActionToObtainSandbox: "Do not approve a Schwab app or place live test orders. No Schwab adapter.",
    productionOrdersAllowedInThisBuild: false,
  },
  {
    id: "fidelity",
    name: "Fidelity (Active Trader / institutional APIs)",
    regulator: "SEC / FINRA",
    officialApiDocs: "https://www.fidelity.com/",
    sandboxAvailability: "unknown",
    sandboxNotes: "No Founder-authorized retail order-entry REST sandbox documented for this HQ build. Unknown.",
    accountRequirements: "Unknown for automated retail order API without an institutional agreement.",
    fees: "Unknown for API-originated orders in this session.",
    apiPermissions: "Unknown — not wired.",
    compatibleThisBuild: false,
    founderActionToObtainSandbox: "No Fidelity signup from this agent.",
    productionOrdersAllowedInThisBuild: false,
  },
] as const;

export type BrokerHttpFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json: unknown }>;

export interface SandboxCredentials {
  keyId: string;
  secret: string;
  baseUrl: string;
}

function envTrim(name: string): string {
  return (process.env[name] || "").trim();
}

export function isForbiddenLiveBrokerBase(url: string): boolean {
  const u = String(url || "").trim().replace(/\/+$/, "");
  return u === ALPACA_LIVE_API_BASE || u.startsWith(`${ALPACA_LIVE_API_BASE}/`);
}

export function isAllowedPaperBrokerBase(url: string): boolean {
  const u = String(url || "").trim().replace(/\/+$/, "");
  return u === ALPACA_PAPER_API_BASE || u.startsWith(`${ALPACA_PAPER_API_BASE}/`);
}

export function isAllowedAlpacaDataBase(url: string): boolean {
  const u = String(url || "").trim().replace(/\/+$/, "");
  return u === ALPACA_DATA_API_BASE || u.startsWith(`${ALPACA_DATA_API_BASE}/`);
}

function urlAllowedForPaper(url: string): boolean {
  return isAllowedPaperBrokerBase(url) || isAllowedAlpacaDataBase(url);
}

/**
 * Read sandbox credentials from env. Never logs secrets.
 * Production Alpaca base is refused even if keys exist.
 */
export function readSandboxBrokerCredentials(): {
  present: boolean;
  reason: string;
  credentials: SandboxCredentials | null;
} {
  const keyId =
    envTrim("AURA_CAPITAL_BROKER_SANDBOX_KEY") ||
    envTrim("ALPACA_PAPER_API_KEY") ||
    envTrim("APCA_API_KEY_ID");
  const secret =
    envTrim("AURA_CAPITAL_BROKER_SANDBOX_SECRET") ||
    envTrim("ALPACA_PAPER_API_SECRET") ||
    envTrim("APCA_API_SECRET_KEY");
  const requestedBase = envTrim("APCA_API_BASE_URL") || envTrim("AURA_CAPITAL_BROKER_SANDBOX_BASE") || ALPACA_PAPER_API_BASE;
  if (isForbiddenLiveBrokerBase(requestedBase)) {
    return {
      present: false,
      reason: "production_broker_base_refused",
      credentials: null,
    };
  }
  if (!keyId || !secret) {
    return { present: false, reason: "sandbox_credentials_unset", credentials: null };
  }
  if (!isAllowedPaperBrokerBase(requestedBase)) {
    return { present: false, reason: "sandbox_base_not_allowlisted", credentials: null };
  }
  return {
    present: true,
    reason: "sandbox_credentials_present",
    credentials: { keyId, secret, baseUrl: ALPACA_PAPER_API_BASE },
  };
}

export function sandboxAuthHeaders(creds: SandboxCredentials): Record<string, string> {
  return {
    "APCA-API-KEY-ID": creds.keyId,
    "APCA-API-SECRET-KEY": creds.secret,
    accept: "application/json",
  };
}

export function skipBrokerNetworkProbe(): boolean {
  const v = (process.env.AURA_CAPITAL_SKIP_BROKER_PROBE || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export function redactId(id: string | null | undefined): string | null {
  const s = String(id || "").trim();
  if (!s) return null;
  if (s.length <= 4) return `****${s}`;
  return `…${s.slice(-4)}`;
}

function numOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

async function defaultPaperBrokerFetch(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
): Promise<{ ok: boolean; status: number; json: unknown }> {
  if (tlsVerificationDisabled()) {
    return { ok: false, status: 0, json: { error: "tls_reject_unauthorized_disabled" } };
  }
  if (isForbiddenLiveBrokerBase(url) || !urlAllowedForPaper(url)) {
    return { ok: false, status: 0, json: { error: "broker_url_not_allowlisted" } };
  }
  const res = await fetch(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    signal: AbortSignal.timeout(PAPER_BROKER_PROBE_TIMEOUT_MS),
  });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

export function sandboxNetworkFetchOrNull(): BrokerHttpFetch | null {
  if (skipBrokerNetworkProbe()) return null;
  return defaultPaperBrokerFetch;
}

function paperFetchForOrders(opts?: { fetchImpl?: BrokerHttpFetch | null; requireNetwork?: boolean }): BrokerHttpFetch | null {
  if (opts?.fetchImpl) return opts.fetchImpl;
  if (injectedPaperFetch) return injectedPaperFetch;
  if (opts?.requireNetwork) return defaultPaperBrokerFetch;
  return sandboxNetworkFetchOrNull();
}

export function tlsVerificationDisabled(): boolean {
  return (process.env.NODE_TLS_REJECT_UNAUTHORIZED || "").trim() === "0";
}

/**
 * Unauthenticated TLS probe. Expect 401 from paper-api if the handshake verified.
 * Never disables certificate verification. Python 3.9 on this Mac has an empty CA
 * store (URLError); Node/curl use a real CA bundle and succeed.
 */
export async function probeAlpacaPaperTlsVerifyOn(opts?: {
  fetchImpl?: BrokerHttpFetch | null;
}): Promise<{
  ok: boolean;
  productionCalled: false;
  tlsVerified: boolean;
  unauthStatus: number | null;
  reason: string;
  skipped: boolean;
}> {
  if (tlsVerificationDisabled()) {
    return {
      ok: false,
      productionCalled: false,
      tlsVerified: false,
      unauthStatus: null,
      reason: "tls_reject_unauthorized_disabled",
      skipped: false,
    };
  }
  if (skipBrokerNetworkProbe() && !opts?.fetchImpl) {
    return {
      ok: false,
      productionCalled: false,
      tlsVerified: false,
      unauthStatus: null,
      reason: "sandbox_probe_skipped",
      skipped: true,
    };
  }
  const fetchImpl = opts?.fetchImpl ?? sandboxNetworkFetchOrNull();
  if (!fetchImpl) {
    return {
      ok: false,
      productionCalled: false,
      tlsVerified: false,
      unauthStatus: null,
      reason: "sandbox_fetch_not_injected_fail_closed",
      skipped: false,
    };
  }
  const url = `${ALPACA_PAPER_API_BASE}/v2/account`;
  try {
    const res = await fetchImpl(url, { method: "GET", headers: { accept: "application/json" } });
    const ok = res.status === 401 || res.status === 403;
    return {
      ok,
      productionCalled: false,
      tlsVerified: true,
      unauthStatus: res.status,
      reason: ok ? "tls_ok_unauth_401" : `tls_handshake_ok_http_${res.status}`,
      skipped: false,
    };
  } catch (e) {
    const msg = String((e as { message?: string })?.message || e);
    return {
      ok: false,
      productionCalled: false,
      tlsVerified: false,
      unauthStatus: null,
      reason: `tls_verify_failed:${msg.slice(0, 180)}`,
      skipped: false,
    };
  }
}

export async function probeBrokerSandbox(opts?: {
  fetchImpl?: BrokerHttpFetch | null;
}): Promise<{
  ok: boolean;
  provider: "alpaca_paper";
  calledNetwork: boolean;
  productionCalled: false;
  status: number | null;
  reason: string;
  accountStatus: string | null;
}> {
  const creds = readSandboxBrokerCredentials();
  if (!creds.present || !creds.credentials) {
    return {
      ok: false,
      provider: "alpaca_paper",
      calledNetwork: false,
      productionCalled: false,
      status: null,
      reason: creds.reason,
      accountStatus: null,
    };
  }
  const fetchImpl = opts?.fetchImpl ?? sandboxNetworkFetchOrNull();
  if (!fetchImpl) {
    return {
      ok: false,
      provider: "alpaca_paper",
      calledNetwork: false,
      productionCalled: false,
      status: null,
      reason: skipBrokerNetworkProbe() ? "sandbox_probe_skipped" : "sandbox_fetch_not_injected_fail_closed",
      accountStatus: null,
    };
  }
  const url = `${creds.credentials.baseUrl}/v2/account`;
  if (isForbiddenLiveBrokerBase(url)) {
    return {
      ok: false,
      provider: "alpaca_paper",
      calledNetwork: false,
      productionCalled: false,
      status: null,
      reason: "production_broker_base_refused",
      accountStatus: null,
    };
  }
  const res = await fetchImpl(url, { method: "GET", headers: sandboxAuthHeaders(creds.credentials) });
  const body = res.json && typeof res.json === "object" ? (res.json as { status?: string }) : {};
  return {
    ok: res.ok && res.status === 200,
    provider: "alpaca_paper",
    calledNetwork: true,
    productionCalled: false,
    status: res.status,
    reason: res.ok ? "sandbox_account_ok" : "sandbox_account_http_fail_closed",
    accountStatus: typeof body.status === "string" ? body.status : null,
  };
}

/** LIVE path: always throw. Never place a real order. */
export function executeLiveBrokerOrder(_order: unknown): never {
  throw new Error("live_brokerage_hard_blocked");
}

export function getBrokerRegistrySnapshot() {
  return {
    generatedAt: new Date().toISOString(),
    liveOrders: false,
    productionBrokerCalls: false,
    sandboxCredentials: (() => {
      const c = readSandboxBrokerCredentials();
      return { present: c.present, reason: c.reason, secretInGit: false };
    })(),
    brokers: REGULATED_BROKER_TABLE.map((row) => ({
      id: row.id,
      name: row.name,
      regulator: row.regulator,
      officialApiDocs: row.officialApiDocs,
      sandboxAvailability: row.sandboxAvailability,
      sandboxNotes: row.sandboxNotes,
      accountRequirements: row.accountRequirements,
      fees: row.fees,
      apiPermissions: row.apiPermissions,
      compatibleThisBuild: row.compatibleThisBuild,
      founderActionToObtainSandbox: row.founderActionToObtainSandbox,
      productionOrdersAllowedInThisBuild: row.productionOrdersAllowedInThisBuild,
    })),
  };
}

export interface AlpacaPaperConnectivity {
  generatedAt: string;
  productionCalled: false;
  keysPresent: boolean;
  skipped: boolean;
  calledNetwork: boolean;
  reason: string;
  probedAt: string | null;
  authOk: boolean;
  httpStatus: number | null;
  accountStatus: string | null;
  accountNumberLast4: string | null;
  cash: number | null;
  buyingPower: number | null;
  equity: number | null;
  lastEquity: number | null;
  patternDayTrader: boolean | null;
  tradingBlocked: boolean | null;
  shortingEnabled: boolean | null;
  positionCount: number;
  positionSymbols: string[];
  clockOpen: boolean | null;
  clockTimestamp: string | null;
  spyOk: boolean;
  spyLast: number | null;
  spyTimestamp: string | null;
  spyAgeMs: number | null;
  spyFeed: typeof ALPACA_PAPER_IEX_FEED;
  spyLimitation: string;
}

export interface PaperSandboxOrderGate {
  ok: boolean;
  reasons: string[];
}

export function evaluatePaperSandboxOrderGate(opts: {
  emergencyShutdown?: boolean;
  action?: "buy" | "sell";
  qty: number;
  estimatedPrice: number | null;
  maxPositionQty: number;
  maxNotional: number;
  currentPositionQty?: number;
  cash?: number | null;
  dailyFilledTrades?: number;
  maxDailyTrades?: number;
  staleMarket?: boolean;
  connectivityOk?: boolean;
  duplicateClientOrderId?: boolean;
}): PaperSandboxOrderGate {
  const reasons: string[] = [];
  const side = opts.action === "sell" ? "sell" : "buy";
  if (opts.emergencyShutdown) reasons.push("emergency_shutdown");
  if (opts.duplicateClientOrderId) reasons.push("duplicate_client_order_id");
  if (opts.staleMarket) reasons.push("stale_or_unknown_market_data");
  if (opts.connectivityOk === false) reasons.push("connectivity_failure");
  if (!Number.isFinite(opts.qty) || opts.qty <= 0) reasons.push("qty_invalid");
  if (opts.qty > opts.maxPositionQty) reasons.push("max_position_qty");
  const current = Number(opts.currentPositionQty ?? 0);
  if (side === "buy" && current + opts.qty > opts.maxPositionQty) reasons.push("position_limit");
  const px = opts.estimatedPrice;
  if (px == null || !(px > 0)) reasons.push("stale_or_unknown_market_data");
  else if (opts.qty * px > opts.maxNotional) reasons.push("max_notional");
  if (opts.maxNotional <= 0) reasons.push("max_notional_fail_closed");
  if (side === "buy" && opts.cash != null && px != null && px > 0 && opts.cash < opts.qty * px) {
    reasons.push("insufficient_paper_cash");
  }
  if (opts.maxDailyTrades != null && Number(opts.dailyFilledTrades ?? 0) >= opts.maxDailyTrades) {
    reasons.push("daily_trade_limit");
  }
  return { ok: reasons.length === 0, reasons };
}

let paperProbeCache: { at: number; value: AlpacaPaperConnectivity } | null = null;
let injectedPaperFetch: BrokerHttpFetch | null = null;

export function setPaperBrokerFetchForTests(fn: BrokerHttpFetch | null): void {
  injectedPaperFetch = fn;
  paperProbeCache = null;
}

export function clearPaperBrokerProbeCache(): void {
  paperProbeCache = null;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

async function callPaper(
  fetchImpl: BrokerHttpFetch,
  creds: SandboxCredentials,
  url: string,
  method = "GET",
  body?: unknown,
): Promise<{ ok: boolean; status: number; json: unknown }> {
  if (isForbiddenLiveBrokerBase(url) || !urlAllowedForPaper(url)) {
    return { ok: false, status: 0, json: { error: "broker_url_not_allowlisted" } };
  }
  return fetchImpl(url, {
    method,
    headers: {
      ...sandboxAuthHeaders(creds),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function emptyConnectivity(partial: Partial<AlpacaPaperConnectivity>): AlpacaPaperConnectivity {
  return {
    generatedAt: new Date().toISOString(),
    productionCalled: false,
    keysPresent: false,
    skipped: false,
    calledNetwork: false,
    reason: "sandbox_credentials_unset",
    probedAt: null,
    authOk: false,
    httpStatus: null,
    accountStatus: null,
    accountNumberLast4: null,
    cash: null,
    buyingPower: null,
    equity: null,
    lastEquity: null,
    patternDayTrader: null,
    tradingBlocked: null,
    shortingEnabled: null,
    positionCount: 0,
    positionSymbols: [],
    clockOpen: null,
    clockTimestamp: null,
    spyOk: false,
    spyLast: null,
    spyTimestamp: null,
    spyAgeMs: null,
    spyFeed: ALPACA_PAPER_IEX_FEED,
    spyLimitation: "Paper keys use Alpaca IEX (not SIP). No Yahoo scrape. No paid feed.",
    ...partial,
  };
}

export async function probeAlpacaPaperConnectivity(opts?: {
  fetchImpl?: BrokerHttpFetch | null;
  nowMs?: number;
  useCache?: boolean;
}): Promise<AlpacaPaperConnectivity> {
  const now = opts?.nowMs ?? Date.now();
  if (opts?.useCache !== false && paperProbeCache && now - paperProbeCache.at < PAPER_BROKER_PROBE_TTL_MS) {
    return paperProbeCache.value;
  }
  const creds = readSandboxBrokerCredentials();
  if (!creds.present || !creds.credentials) {
    const value = emptyConnectivity({ reason: creds.reason, keysPresent: false });
    paperProbeCache = { at: now, value };
    return value;
  }
  const fetchImpl = opts?.fetchImpl ?? injectedPaperFetch ?? sandboxNetworkFetchOrNull();
  if (!fetchImpl) {
    const value = emptyConnectivity({
      keysPresent: true,
      skipped: skipBrokerNetworkProbe(),
      reason: skipBrokerNetworkProbe() ? "sandbox_probe_skipped" : "sandbox_fetch_not_injected_fail_closed",
    });
    paperProbeCache = { at: now, value };
    return value;
  }
  const base = creds.credentials.baseUrl;
  const accountRes = await callPaper(fetchImpl, creds.credentials, `${base}/v2/account`);
  const account = asObj(accountRes.json);
  const authOk = Boolean(accountRes.ok && accountRes.status === 200);
  const positionsRes = authOk
    ? await callPaper(fetchImpl, creds.credentials, `${base}/v2/positions`)
    : { ok: false, status: 0, json: [] };
  const clockRes = authOk
    ? await callPaper(fetchImpl, creds.credentials, `${base}/v2/clock`)
    : { ok: false, status: 0, json: {} };
  const spyRes = authOk
    ? await callPaper(
        fetchImpl,
        creds.credentials,
        `${ALPACA_DATA_API_BASE}/v2/stocks/SPY/snapshot?feed=${ALPACA_PAPER_IEX_FEED}`,
      )
    : { ok: false, status: 0, json: {} };
  const positions = Array.isArray(positionsRes.json) ? positionsRes.json : [];
  const symbols = positions
    .map((p) => String(asObj(p).symbol || ""))
    .filter(Boolean);
  const clock = asObj(clockRes.json);
  const snap = asObj(spyRes.json);
  const latestTrade = asObj(snap.latestTrade || snap.latest_trade);
  const spyLast = numOrNull(latestTrade.p ?? latestTrade.price);
  const spyTs = typeof latestTrade.t === "string" ? latestTrade.t : typeof latestTrade.timestamp === "string" ? latestTrade.timestamp : null;
  const spyAgeMs = spyTs && Number.isFinite(Date.parse(spyTs)) ? Math.max(0, now - Date.parse(spyTs)) : null;
  const value: AlpacaPaperConnectivity = emptyConnectivity({
    keysPresent: true,
    skipped: false,
    calledNetwork: true,
    reason: authOk ? "sandbox_account_ok" : "sandbox_account_http_fail_closed",
    probedAt: new Date(now).toISOString(),
    authOk,
    httpStatus: accountRes.status,
    accountStatus: typeof account.status === "string" ? account.status : null,
    accountNumberLast4: redactId(typeof account.account_number === "string" ? account.account_number : null),
    cash: numOrNull(account.cash),
    buyingPower: numOrNull(account.buying_power),
    equity: numOrNull(account.equity),
    lastEquity: numOrNull(account.last_equity),
    patternDayTrader: typeof account.pattern_day_trader === "boolean" ? account.pattern_day_trader : null,
    tradingBlocked: typeof account.trading_blocked === "boolean" ? account.trading_blocked : null,
    shortingEnabled: typeof account.shorting_enabled === "boolean" ? account.shorting_enabled : null,
    positionCount: positions.length,
    positionSymbols: symbols,
    clockOpen: typeof clock.is_open === "boolean" ? clock.is_open : null,
    clockTimestamp: typeof clock.timestamp === "string" ? clock.timestamp : null,
    spyOk: Boolean(spyRes.ok && spyLast != null && spyLast > 0),
    spyLast,
    spyTimestamp: spyTs,
    spyAgeMs,
  });
  paperProbeCache = { at: now, value };
  return value;
}

export async function placeAlpacaPaperOrder(opts: {
  fetchImpl?: BrokerHttpFetch | null;
  requireNetwork?: boolean;
  side: "buy" | "sell";
  qty: number;
  symbol?: string;
  type?: "market" | "limit";
  limitPrice?: number;
  clientOrderId: string;
  timeInForce?: "day" | "ioc" | "gtc";
}): Promise<{
  ok: boolean;
  productionCalled: false;
  reason: string;
  status: number | null;
  orderIdLast4: string | null;
  clientOrderId: string;
  alpacaStatus: string | null;
  filledQty: number | null;
  filledAvgPrice: number | null;
}> {
  const creds = readSandboxBrokerCredentials();
  if (!creds.present || !creds.credentials) {
    return {
      ok: false,
      productionCalled: false,
      reason: creds.reason,
      status: null,
      orderIdLast4: null,
      clientOrderId: opts.clientOrderId,
      alpacaStatus: null,
      filledQty: null,
      filledAvgPrice: null,
    };
  }
  const fetchImpl = paperFetchForOrders({ fetchImpl: opts.fetchImpl, requireNetwork: opts.requireNetwork });
  if (!fetchImpl) {
    return {
      ok: false,
      productionCalled: false,
      reason: skipBrokerNetworkProbe() ? "sandbox_probe_skipped" : "sandbox_fetch_not_injected_fail_closed",
      status: null,
      orderIdLast4: null,
      clientOrderId: opts.clientOrderId,
      alpacaStatus: null,
      filledQty: null,
      filledAvgPrice: null,
    };
  }
  const body: Record<string, unknown> = {
    symbol: opts.symbol || "SPY",
    qty: String(opts.qty),
    side: opts.side,
    type: opts.type || "market",
    time_in_force: opts.timeInForce || "day",
    client_order_id: opts.clientOrderId,
  };
  if (opts.type === "limit" && opts.limitPrice != null) body.limit_price = String(opts.limitPrice);
  const res = await callPaper(fetchImpl, creds.credentials, `${creds.credentials.baseUrl}/v2/orders`, "POST", body);
  if (res.status === 409) {
    const existing = await getAlpacaPaperOrderByClientId({
      fetchImpl,
      clientOrderId: opts.clientOrderId,
      requireNetwork: opts.requireNetwork,
    });
    return {
      ok: existing.ok,
      productionCalled: false,
      reason: "paper_order_duplicate_client_id",
      status: 409,
      orderIdLast4: existing.idLast4,
      clientOrderId: opts.clientOrderId,
      alpacaStatus: existing.status,
      filledQty: existing.filledQty,
      filledAvgPrice: existing.filledAvgPrice,
    };
  }
  const json = asObj(res.json);
  const alpacaStatus = typeof json.status === "string" ? json.status : null;
  const err = typeof json.message === "string" ? json.message : typeof json.error === "string" ? json.error : null;
  return {
    ok: Boolean(res.ok && res.status >= 200 && res.status < 300),
    productionCalled: false,
    reason: res.ok ? "paper_order_accepted" : err || "paper_order_http_fail_closed",
    status: res.status,
    orderIdLast4: redactId(typeof json.id === "string" ? json.id : null),
    clientOrderId: opts.clientOrderId,
    alpacaStatus,
    filledQty: numOrNull(json.filled_qty),
    filledAvgPrice: numOrNull(json.filled_avg_price),
  };
}

export async function getAlpacaPaperOrderByClientId(opts: {
  fetchImpl?: BrokerHttpFetch | null;
  requireNetwork?: boolean;
  clientOrderId: string;
}): Promise<{
  ok: boolean;
  productionCalled: false;
  status: string | null;
  filledQty: number | null;
  filledAvgPrice: number | null;
  idLast4: string | null;
  side: string | null;
}> {
  const empty = {
    ok: false,
    productionCalled: false as const,
    status: null,
    filledQty: null,
    filledAvgPrice: null,
    idLast4: null,
    side: null,
  };
  const creds = readSandboxBrokerCredentials();
  if (!creds.present || !creds.credentials) return empty;
  const fetchImpl = paperFetchForOrders({ fetchImpl: opts.fetchImpl, requireNetwork: opts.requireNetwork });
  if (!fetchImpl) return empty;
  const res = await callPaper(
    fetchImpl,
    creds.credentials,
    `${creds.credentials.baseUrl}/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(opts.clientOrderId)}`,
  );
  const json = asObj(res.json);
  return {
    ok: res.ok,
    productionCalled: false,
    status: typeof json.status === "string" ? json.status : null,
    filledQty: numOrNull(json.filled_qty),
    filledAvgPrice: numOrNull(json.filled_avg_price),
    idLast4: redactId(typeof json.id === "string" ? json.id : null),
    side: typeof json.side === "string" ? json.side : null,
  };
}

export async function getAlpacaPaperPositionQty(opts: {
  fetchImpl?: BrokerHttpFetch | null;
  requireNetwork?: boolean;
  symbol?: string;
}): Promise<{ qty: number; productionCalled: false }> {
  const creds = readSandboxBrokerCredentials();
  if (!creds.present || !creds.credentials) return { qty: 0, productionCalled: false };
  const fetchImpl = paperFetchForOrders({ fetchImpl: opts.fetchImpl, requireNetwork: opts.requireNetwork });
  if (!fetchImpl) return { qty: 0, productionCalled: false };
  const symbol = (opts.symbol || "SPY").toUpperCase();
  const res = await callPaper(fetchImpl, creds.credentials, `${creds.credentials.baseUrl}/v2/positions/${encodeURIComponent(symbol)}`);
  if (res.status === 404 || !res.ok) return { qty: 0, productionCalled: false };
  return { qty: Math.max(0, numOrNull(asObj(res.json).qty) || 0), productionCalled: false };
}

function orderIsFilled(status: string | null, filledQty: number | null, requestedQty: number): boolean {
  if ((filledQty || 0) >= requestedQty) return true;
  return status === "filled";
}

export async function waitForAlpacaPaperFill(opts: {
  fetchImpl?: BrokerHttpFetch | null;
  requireNetwork?: boolean;
  clientOrderId: string;
  requestedQty: number;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ filled: boolean; status: string | null; filledQty: number | null; filledAvgPrice: number | null; idLast4: string | null }> {
  const timeoutMs = opts.timeoutMs ?? 45_000;
  const pollMs = opts.pollMs ?? 500;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const started = Date.now();
  let last = await getAlpacaPaperOrderByClientId({
    fetchImpl: opts.fetchImpl,
    requireNetwork: opts.requireNetwork,
    clientOrderId: opts.clientOrderId,
  });
  while (Date.now() - started <= timeoutMs) {
    if (orderIsFilled(last.status, last.filledQty, opts.requestedQty)) {
      return {
        filled: true,
        status: last.status,
        filledQty: last.filledQty,
        filledAvgPrice: last.filledAvgPrice,
        idLast4: last.idLast4,
      };
    }
    if (last.status === "canceled" || last.status === "expired" || last.status === "rejected") {
      return { filled: false, status: last.status, filledQty: last.filledQty, filledAvgPrice: last.filledAvgPrice, idLast4: last.idLast4 };
    }
    await sleep(pollMs);
    last = await getAlpacaPaperOrderByClientId({
      fetchImpl: opts.fetchImpl,
      requireNetwork: opts.requireNetwork,
      clientOrderId: opts.clientOrderId,
    });
  }
  return { filled: false, status: last.status, filledQty: last.filledQty, filledAvgPrice: last.filledAvgPrice, idLast4: last.idLast4 };
}

export async function runAlpacaPaperLongOnlyRoundTrip(opts?: {
  fetchImpl?: BrokerHttpFetch | null;
  qty?: number;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{
  ok: boolean;
  productionCalled: false;
  liveTradingHardBlock: true;
  reason: string;
  buy: Record<string, unknown> | null;
  sell: Record<string, unknown> | null;
  duplicate: Record<string, unknown> | null;
  sellBlockedShort: boolean;
  reconAfterBuy: AlpacaPaperConnectivity | null;
  reconAfterSell: AlpacaPaperConnectivity | null;
  leftoverCanceled: boolean;
}> {
  const qty = opts?.qty ?? 1;
  const fetchImpl = opts?.fetchImpl;
  const clientBuy = `ifcdc-ac-cert-buy-${cryptoRandom()}`;
  const clientSell = `ifcdc-ac-cert-sell-${cryptoRandom()}`;
  const buy = await placeAlpacaPaperOrder({ fetchImpl, side: "buy", qty, clientOrderId: clientBuy, type: "market" });
  const duplicate = await placeAlpacaPaperOrder({ fetchImpl, side: "buy", qty, clientOrderId: clientBuy, type: "market" });
  if (!buy.ok) {
    return {
      ok: false,
      productionCalled: false,
      liveTradingHardBlock: true,
      reason: buy.reason,
      buy: redactOrder(buy, clientBuy),
      sell: null,
      duplicate: redactOrder(duplicate, clientBuy),
      sellBlockedShort: false,
      reconAfterBuy: null,
      reconAfterSell: null,
      leftoverCanceled: await cancelCertLeftovers(fetchImpl),
    };
  }
  const buyFill = await waitForAlpacaPaperFill({
    fetchImpl,
    clientOrderId: clientBuy,
    requestedQty: qty,
    timeoutMs: opts?.timeoutMs,
    pollMs: opts?.pollMs,
    sleep: opts?.sleep,
  });
  clearPaperBrokerProbeCache();
  const reconAfterBuy = await probeAlpacaPaperConnectivity({ fetchImpl, useCache: false });
  if (!buyFill.filled) {
    await cancelAlpacaPaperOrder({ fetchImpl, clientOrderId: clientBuy });
    return {
      ok: false,
      productionCalled: false,
      liveTradingHardBlock: true,
      reason: "buy_not_filled_sell_not_submitted",
      buy: { ...redactOrder(buy, clientBuy), fill: buyFill },
      sell: null,
      duplicate: redactOrder(duplicate, clientBuy),
      sellBlockedShort: false,
      reconAfterBuy,
      reconAfterSell: null,
      leftoverCanceled: await cancelCertLeftovers(fetchImpl),
    };
  }
  const pos = await getAlpacaPaperPositionQty({ fetchImpl, symbol: "SPY" });
  if (pos.qty < qty) {
    return {
      ok: false,
      productionCalled: false,
      liveTradingHardBlock: true,
      reason: "would_open_short",
      buy: { ...redactOrder(buy, clientBuy), fill: buyFill },
      sell: null,
      duplicate: redactOrder(duplicate, clientBuy),
      sellBlockedShort: true,
      reconAfterBuy,
      reconAfterSell: null,
      leftoverCanceled: await cancelCertLeftovers(fetchImpl),
    };
  }
  const sellQty = Math.min(qty, pos.qty);
  const sell = await placeAlpacaPaperOrder({ fetchImpl, side: "sell", qty: sellQty, clientOrderId: clientSell, type: "market" });
  const sellFill = sell.ok
    ? await waitForAlpacaPaperFill({
        fetchImpl,
        clientOrderId: clientSell,
        requestedQty: sellQty,
        timeoutMs: opts?.timeoutMs,
        pollMs: opts?.pollMs,
        sleep: opts?.sleep,
      })
    : { filled: false, status: sell.alpacaStatus, filledQty: sell.filledQty, filledAvgPrice: null, idLast4: sell.orderIdLast4 };
  clearPaperBrokerProbeCache();
  const reconAfterSell = await probeAlpacaPaperConnectivity({ fetchImpl, useCache: false });
  const leftoverCanceled = await cancelCertLeftovers(fetchImpl);
  return {
    ok: Boolean(buyFill.filled && sell.ok && sellFill.filled && duplicate.ok === false && !LIVE_HARD_BLOCK_FALSE()),
    productionCalled: false,
    liveTradingHardBlock: true,
    reason: sellFill.filled ? "paper_round_trip_filled" : "sell_not_filled",
    buy: { ...redactOrder(buy, clientBuy), fill: buyFill },
    sell: { ...redactOrder(sell, clientSell), fill: sellFill },
    duplicate: redactOrder(duplicate, clientBuy),
    sellBlockedShort: false,
    reconAfterBuy,
    reconAfterSell,
    leftoverCanceled,
  };
}

function LIVE_HARD_BLOCK_FALSE(): boolean {
  return false;
}

function cryptoRandom(): string {
  return Math.random().toString(16).slice(2, 10);
}

function redactOrder(order: { ok: boolean; reason: string; orderIdLast4: string | null; alpacaStatus: string | null; filledQty: number | null; filledAvgPrice?: number | null }, clientOrderId: string) {
  return {
    ok: order.ok,
    reason: order.reason,
    idLast4: order.orderIdLast4,
    clientOrderIdSuffix: clientOrderId.slice(-8),
    alpacaStatus: order.alpacaStatus,
    filledQty: order.filledQty,
    filledAvgPrice: order.filledAvgPrice ?? null,
  };
}

async function cancelCertLeftovers(fetchImpl?: BrokerHttpFetch | null): Promise<boolean> {
  const open = await listOpenAlpacaPaperOrders({ fetchImpl });
  let ok = true;
  for (const row of open.orders) {
    if (row.clientOrderId && String(row.clientOrderId).startsWith("ifcdc-ac-cert-")) {
      const c = await cancelAlpacaPaperOrder({ fetchImpl, clientOrderId: row.clientOrderId });
      if (!c.ok) ok = false;
    }
  }
  return ok;
}

export async function cancelAlpacaPaperOrder(opts: {
  fetchImpl?: BrokerHttpFetch | null;
  requireNetwork?: boolean;
  orderId?: string;
  clientOrderId?: string;
}): Promise<{ ok: boolean; productionCalled: false; reason: string; status: number | null }> {
  const creds = readSandboxBrokerCredentials();
  if (!creds.present || !creds.credentials) {
    return { ok: false, productionCalled: false, reason: creds.reason, status: null };
  }
  const fetchImpl = paperFetchForOrders({ fetchImpl: opts.fetchImpl, requireNetwork: opts.requireNetwork });
  if (!fetchImpl) {
    return {
      ok: false,
      productionCalled: false,
      reason: skipBrokerNetworkProbe() ? "sandbox_probe_skipped" : "sandbox_fetch_not_injected_fail_closed",
      status: null,
    };
  }
  const idPath = opts.orderId
    ? `/v2/orders/${encodeURIComponent(opts.orderId)}`
    : opts.clientOrderId
      ? `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(opts.clientOrderId)}`
      : "";
  if (!idPath) return { ok: false, productionCalled: false, reason: "order_id_required", status: null };
  const res = await callPaper(fetchImpl, creds.credentials, `${creds.credentials.baseUrl}${idPath}`, "DELETE");
  return {
    ok: res.ok || res.status === 404 || res.status === 422,
    productionCalled: false,
    reason: res.ok || res.status === 404 ? "paper_order_canceled_or_gone" : "paper_order_cancel_fail",
    status: res.status,
  };
}

export async function listOpenAlpacaPaperOrders(opts?: {
  fetchImpl?: BrokerHttpFetch | null;
  requireNetwork?: boolean;
}): Promise<{ ok: boolean; productionCalled: false; orders: Array<{ idLast4: string | null; clientOrderId: string | null; status: string | null; side: string | null }> }> {
  const creds = readSandboxBrokerCredentials();
  if (!creds.present || !creds.credentials) {
    return { ok: false, productionCalled: false, orders: [] };
  }
  const fetchImpl = paperFetchForOrders({ fetchImpl: opts?.fetchImpl, requireNetwork: opts?.requireNetwork });
  if (!fetchImpl) return { ok: false, productionCalled: false, orders: [] };
  const res = await callPaper(fetchImpl, creds.credentials, `${creds.credentials.baseUrl}/v2/orders?status=open`);
  const rows = Array.isArray(res.json) ? res.json : [];
  return {
    ok: res.ok,
    productionCalled: false,
    orders: rows.map((row) => {
      const o = asObj(row);
      return {
        idLast4: redactId(typeof o.id === "string" ? o.id : null),
        clientOrderId: typeof o.client_order_id === "string" ? o.client_order_id : null,
        status: typeof o.status === "string" ? o.status : null,
        side: typeof o.side === "string" ? o.side : null,
      };
    }),
  };
}
