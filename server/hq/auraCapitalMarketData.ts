/**
 * AURA Capital public market-data (Command Center literacy only).
 *
 * Runtime Command Center feed: Alpaca IEX (paper keys). This module keeps Stooq
 * helpers for fail-closed classification and injected tests only — Stooq is not the default.
 * Stooq JavaScript / browser challenges are fail-closed Unknown — never scraped or solved.
 * Yahoo unofficial endpoints, undocumented exchange CDNs, and vendor free-tier keys are not used.
 * Never presented as a live quote. Live brokerage remains hard-blocked elsewhere.
 */
export type CapitalDataLabel = "observed" | "ai_generated" | "unknown";

export interface SpyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type MarketFetch = (url: string) => Promise<{
  ok: boolean;
  text: string;
  status: number;
  contentType?: string | null;
}>;

export type MarketBodyKind = "csv" | "html" | "empty" | "other";

export type MarketAlternativeProbe = {
  id: string;
  url: string;
  authorizedRuntime: boolean;
  result: string;
  probedAt: string | null;
  httpStatus: number | null;
  contentType: string | null;
  bodyKind: MarketBodyKind | "n/a";
  note: string;
};

export type ObservedSpyFeed = {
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
  provider: "stooq_public_csv";
  bodyKind: MarketBodyKind;
  connectivityResolved: boolean;
  connectivityEvidence: string;
  alternativesTried: MarketAlternativeProbe[];
};

/** Documented public daily CSV. Scripts that hit a JS challenge must fail closed. */
export const STOOQ_SPY_DAILY_CSV = "https://stooq.com/q/d/l/?s=spy.us&i=d";

export const MARKET_DATA_PROVIDER_DECISION = {
  authorizedProvider: "alpaca_iex" as const,
  stooqRole: "injected_tests_and_fail_closed_only" as const,
  paidKeys: false,
  additionalExpenses: false,
  liveQuote: false,
  tvStrategyUnchanged: true,
  whenStooqBlocked: "fail_closed_unknown" as const,
  dashboardLabelWhenBlocked: "Unknown" as const,
  rejected: [
    {
      id: "stooq_js_challenge_bypass",
      reason: "Stooq browser/JS challenge must not be scraped or circumvented.",
    },
    {
      id: "yahoo_unofficial",
      reason: "Yahoo unofficial chart/download endpoints are TOS-hostile; not used.",
    },
    {
      id: "cboe_cdn_delayed_quotes",
      reason: "cdn.cboe.com delayed JSON is not a licensed/documented Founder-authorized product.",
    },
    {
      id: "nasdaq_website_json",
      reason: "api.nasdaq.com website JSON is unofficial, bot-gated, and TOS-gray.",
    },
    {
      id: "vendor_free_api_keys",
      reason: "Alpha Vantage / Finnhub / Twelve Data / FRED keys are new credentials; no additional accounts or spend.",
    },
  ],
} as const;

/**
 * Offline evidence from 2026-12-14 probes on a datacenter-like network (similar to Render egress).
 * Runtime fetch stays on the authorized Stooq CSV only. Alternatives were not wired as quote sources.
 */
export const MARKET_DATA_ALTERNATIVES_TRIED: MarketAlternativeProbe[] = [
  {
    id: "stooq_public_csv",
    url: STOOQ_SPY_DAILY_CSV,
    authorizedRuntime: true,
    result: "runtime_probe",
    probedAt: null,
    httpStatus: null,
    contentType: null,
    bodyKind: "n/a",
    note: "Authorized delayed SPY daily CSV. Runtime result is attached on each fetch.",
  },
  {
    id: "stooq_pl_csv",
    url: "https://stooq.pl/q/d/l/?s=spy.us&i=d",
    authorizedRuntime: false,
    result: "html_javascript_challenge",
    probedAt: "2026-12-14T15:43:12Z",
    httpStatus: 200,
    contentType: "text/html; charset=utf-8",
    bodyKind: "html",
    note: "Same JS challenge as stooq.com. Not used at runtime.",
  },
  {
    id: "fred_sp500_csv_no_key",
    url: "https://fred.stlouisfed.org/graph/fredgraph.csv?id=SP500",
    authorizedRuntime: false,
    result: "timeout_then_api_key_required",
    probedAt: "2026-12-14T15:44:00Z",
    httpStatus: 400,
    contentType: "application/json; charset=UTF-8",
    bodyKind: "other",
    note: "Not SPY ETF. Public CSV timed out; FRED JSON API 400 without api_key. New keys forbidden.",
  },
  {
    id: "nasdaq_trader_listed_txt",
    url: "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt",
    authorizedRuntime: false,
    result: "symbols_only_no_prices",
    probedAt: "2026-12-14T15:44:20Z",
    httpStatus: 200,
    contentType: "text/plain",
    bodyKind: "other",
    note: "Official NASDAQ Trader symbol directory. TOS-friendly and free, but contains no SPY OHLC.",
  },
  {
    id: "cboe_cdn_delayed_json",
    url: "https://cdn.cboe.com/api/global/delayed_quotes/quotes/SPY.json",
    authorizedRuntime: false,
    result: "rejected_undocumented_html_challenge",
    probedAt: "2026-12-14T15:44:25Z",
    httpStatus: 200,
    contentType: "text/html; charset=UTF-8",
    bodyKind: "html",
    note: "Redirected to cdn-api.cboe.com; HTML challenge. Not a Founder-authorized documented product.",
  },
  {
    id: "ssga_spy_product_page",
    url: "https://www.ssga.com/us/en/intermediary/etfs/spdr-sp-500-etf-trust-spy",
    authorizedRuntime: false,
    result: "html_product_page_not_scraped",
    probedAt: "2026-12-14T15:44:18Z",
    httpStatus: 200,
    contentType: "text/html;charset=utf-8",
    bodyKind: "html",
    note: "Official issuer page is HTML. Not scraped.",
  },
];

export function classifyMarketBody(text: string, contentType?: string | null): MarketBodyKind {
  const body = String(text || "");
  const type = String(contentType || "").toLowerCase();
  if (!body.trim()) return "empty";
  if (type.includes("text/html") || /<!DOCTYPE html/i.test(body) || /<html[\s>]/i.test(body)) return "html";
  if (type.includes("text/csv") || /^Date,/im.test(body.trim())) return "csv";
  return "other";
}

export function marketBodyHead(text: string): string {
  return String(text || "")
    .replace(/\s+/g, " ")
    .slice(0, 96);
}

const MARKET_TTL_MS = 15 * 60 * 1000;
const MARKET_FAIL_TTL_MS = 5 * 60 * 1000;

let marketFetchImpl: MarketFetch | null = null;
let marketCache: { at: number; value: ObservedSpyFeed } | null = null;

export function setCapitalMarketFetchForTests(fn: MarketFetch | null): void {
  marketFetchImpl = fn;
}

export function clearCapitalMarketCacheForTests(): void {
  marketCache = null;
}

export function isAuthorizedStooqCsvUrl(url: string): boolean {
  return String(url || "") === STOOQ_SPY_DAILY_CSV;
}

export function stooqBlockReason(text: string, contentType?: string | null, httpStatus?: number | null): string | null {
  const body = String(text || "");
  const type = String(contentType || "").toLowerCase();
  if (httpStatus != null && httpStatus !== 200) return `stooq_http_${httpStatus}`;
  if (
    type.includes("text/html") ||
    /<!DOCTYPE html/i.test(body) ||
    /<html[\s>]/i.test(body) ||
    /verify your browser/i.test(body) ||
    /just a moment/i.test(body) ||
    /access denied/i.test(body) ||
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

async function defaultMarketFetch(url: string): Promise<{
  ok: boolean;
  text: string;
  status: number;
  contentType?: string | null;
}> {
  if (!isAuthorizedStooqCsvUrl(url)) {
    return { ok: false, text: "", status: 0, contentType: null };
  }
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

function unknownFeed(partial: Partial<ObservedSpyFeed> & { source: string }): ObservedSpyFeed {
  return {
    bars: [],
    label: "unknown",
    status: "unknown",
    dashboardLabel: "Unknown",
    probedAt: new Date().toISOString(),
    httpStatus: null,
    contentType: null,
    blockReason: null,
    lastBarDate: null,
    notLiveQuote: true,
    failClosed: true,
    liveQuote: false,
    provider: "stooq_public_csv",
    bodyKind: "empty",
    connectivityResolved: false,
    connectivityEvidence: "Public SPY CSV not observed. Command Center stays Unknown. No invented quotes.",
    alternativesTried: MARKET_DATA_ALTERNATIVES_TRIED,
    ...partial,
  };
}

export async function fetchObservedSpyDaily(fetchImpl?: MarketFetch | null): Promise<ObservedSpyFeed> {
  const probedAt = new Date().toISOString();
  if ((process.env.AURA_CAPITAL_SKIP_MARKET || "").trim() === "1" && !fetchImpl && !marketFetchImpl) {
    return unknownFeed({ source: "skipped", probedAt, blockReason: "skipped_by_env" });
  }
  if (!fetchImpl && !marketFetchImpl && marketCache) {
    const ttl = marketCache.value.status === "ok" ? MARKET_TTL_MS : MARKET_FAIL_TTL_MS;
    if (Date.now() - marketCache.at < ttl) return marketCache.value;
  }
  const fetchFn = fetchImpl || marketFetchImpl || defaultMarketFetch;
  const res = await fetchFn(STOOQ_SPY_DAILY_CSV);
  const contentType = res.contentType || null;
  const bodyKind = classifyMarketBody(res.text, contentType);
  const challenge = stooqBlockReason(res.text, contentType, res.status);
  const runtimeProbe: MarketAlternativeProbe = {
    id: "stooq_public_csv",
    url: STOOQ_SPY_DAILY_CSV,
    authorizedRuntime: true,
    result: challenge || (res.ok ? "csv_or_parse" : `http_${res.status || 0}`),
    probedAt,
    httpStatus: res.status,
    contentType,
    bodyKind,
    note: `Runtime authorized probe. bodyKind=${bodyKind} head=${marketBodyHead(res.text)}`,
  };
  const alternativesTried = [
    runtimeProbe,
    ...MARKET_DATA_ALTERNATIVES_TRIED.filter((row) => row.id !== "stooq_public_csv"),
  ];
  if (!res.ok || challenge) {
    const value = unknownFeed({
      source: "stooq",
      probedAt,
      httpStatus: res.status,
      contentType,
      blockReason: challenge || `stooq_http_${res.status || 0}`,
      bodyKind,
      connectivityResolved: false,
      connectivityEvidence:
        bodyKind === "html"
          ? `Stooq CSV URL returned HTML (JS challenge), not CSV. httpStatus=${res.status} contentType=${contentType || "none"}. Fail-closed Unknown. Challenge not solved.`
          : `Stooq public CSV unavailable (${challenge || `stooq_http_${res.status || 0}`}). Fail-closed Unknown. No invented quotes.`,
      alternativesTried,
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
      bodyKind,
      connectivityResolved: false,
      connectivityEvidence: `Stooq HTTP ${res.status} bodyKind=${bodyKind} did not parse as Date,OHLCV CSV. Unknown. No invented quotes.`,
      alternativesTried,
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
    failClosed: true,
    liveQuote: false,
    provider: "stooq_public_csv",
    bodyKind: "csv",
    connectivityResolved: true,
    connectivityEvidence: `Observed Stooq public SPY daily CSV. lastBarDate=${lastBarDate}. Delayed/official public sample — not a live quote.`,
    alternativesTried,
  };
  if (!fetchImpl) marketCache = { at: Date.now(), value };
  return value;
}
