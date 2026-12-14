/**
 * AURA Capital — regulated broker registry + SANDBOX-only connectivity.
 *
 * Live/production brokerage URLs are never called. Credentials come from env only
 * (never git). Missing sandbox keys → fail-closed client + tests use mocks.
 * LIVE_TRADING_HARD_BLOCK remains in auraCapitalIntelligence.ts and is not removed.
 */
export const ALPACA_PAPER_API_BASE = "https://paper-api.alpaca.markets";
export const ALPACA_LIVE_API_BASE = "https://api.alpaca.markets";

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
  init: { method: string; headers: Record<string, string> },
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
  return u === ALPACA_PAPER_API_BASE;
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
  const fetchImpl = opts?.fetchImpl;
  if (!fetchImpl) {
    return {
      ok: false,
      provider: "alpaca_paper",
      calledNetwork: false,
      productionCalled: false,
      status: null,
      reason: "sandbox_fetch_not_injected_fail_closed",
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
