/**
 * Digital Marketing & SEO Command Center engine.
 * Lives in HQ Express. No new microservice, no paid SEO SaaS, no secrets in git.
 */
import { getDb } from "../db";
import { loadBarbersOperationsSnapshot } from "./barbersOperationsSnapshot";
import {
  isMarketingSeoEnabled,
  isMarketingSeoFounderActor,
  isMarketingSeoIndexingSubmitEnabled,
  isMarketingSeoMonitoringEnabled,
  marketingSeoStatusPayload,
} from "./marketingSeoFlag";
import {
  connectionStatusList,
  ga4PropertyIdForProduct,
  ga4PropertyMatches,
  ga4StoredMetricsMatchCurrentMapping,
  GOOGLE_API_INVESTIGATION,
  GOOGLE_MARKETING_ENV_NAMES,
  GOOGLE_SEARCHCONSOLE_SITES_URL,
  gscPropertyMatchesProduct,
  gscRowAttribution,
  gscSiteListIncludes,
  isAuthenticatedSynchronizationVerified,
  isMarketingProductKey,
  isOfficialGoogleAnalyticsDataHttpsUrl,
  isOfficialGoogleSearchConsoleHttpsUrl,
  MARKETING_PRODUCT_KEYS,
  marketingRecordFreshness,
  normalizeGscSiteUrl,
  officialGa4MetadataUrl,
  officialGa4RunReportUrl,
  officialGscSearchAnalyticsQueryUrl,
  PRODUCT_GA4_PROPERTY_ENV,
  PRODUCT_GSC_PROPERTY_HOSTS,
  type MarketingProductKey,
  type MarketingProvider,
} from "../../shared/marketingSeoConnection";
import {
  getGoogleMarketingAccessToken,
  hasGa4AuthMaterial,
  hasGscAuthMaterial,
} from "./googleMarketingAuth";

export const DEFAULT_SITEMAP_URLS: Record<MarketingProductKey, { loc: string; label: string }[]> = {
  barbers: [
    { loc: "https://ifcdcbarbersapp.com/", label: "IFCDC Barbers App home" },
    { loc: "https://ifcdcbarbersapp.com/sitemap.xml", label: "IFCDC Barbers App sitemap" },
    { loc: "https://ifcdc.org/", label: "IFCDC.org home" },
    { loc: "https://ifcdc.org/programs", label: "IFCDC.org programs" },
  ],
  beauty_store: [{ loc: "https://ifcdc.org/", label: "IFCDC.org home (Beauty Store tenant)" }],
  education: [{ loc: "https://ifcdc.org/", label: "IFCDC.org home (Education tenant)" }],
  ifcdc_org: [
    { loc: "https://ifcdc.org/", label: "IFCDC.org home" },
    { loc: "https://ifcdc.org/programs", label: "IFCDC.org programs" },
  ],
};

const BRAND_KEYWORDS: Record<MarketingProductKey, string[]> = {
  barbers: ["IFCDC Barbers", "IFCDC Barbers App", "Imperial Foundation CDC barbers"],
  beauty_store: ["IFCDC Beauty Store"],
  education: ["IFCDC Education", "IFCDC School of Barbering"],
  ifcdc_org: ["IFCDC", "Imperial Foundation Community Development Center"],
};

/** Public facts only. No Ahrefs/SEMrush/paid SERP tools. */
const PUBLIC_COMPETITOR_FACTS: Record<MarketingProductKey, { name: string; note: string }[]> = {
  barbers: [
    {
      name: "National barber-booking apps (generic category)",
      note: "Category competitors exist in public app stores. Rankings are Unknown until Search Console is Authenticated Synchronization Verified.",
    },
  ],
  beauty_store: [{ name: "Public marketplace category", note: "Unknown until GSC verified." }],
  education: [{ name: "Public NJ school search listings", note: "Unknown until GSC verified. Not a license claim." }],
  ifcdc_org: [{ name: "Public nonprofit websites", note: "Unknown until GSC verified." }],
};

const LOCAL_MARKETS = [
  { market: "Asbury Park / Monmouth County, NJ", status: "home market", source: "public IFCDC address" },
  { market: "Detroit, MI", status: "expansion placeholder", source: "existing HQ Detroit program surface" },
  { market: "United States (national brand query)", status: "objective", source: "Founder directive" },
];

export type MarketingKeywordRow = {
  query: string;
  position: string;
  clicks: string;
  impressions: string;
  ctr: string;
  source: string;
  stale: boolean;
  asOf: string | null;
  syncedAt: string | null;
  gscScope: "search_console_property";
  gscPropertyHost: string | null;
  departmentSpecific: false;
  gscLabel: string;
};

export type MarketingSitemapRow = {
  loc: string;
  label: string;
  last_submit_at: string | null;
  last_submit_status: string;
};

export type MarketingGa4Report = {
  sessions: string;
  users: string;
  pageViews: string;
  source: "not_connected" | "ga4";
  propertyId: string | null;
  stale: boolean;
  asOf: string | null;
  syncedAt: string | null;
  verificationState: "verified" | "stale-unverified" | "not_connected";
};

function asRowArray<T>(value: T[] | T | undefined | null): T[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function withGscAttribution(
  productKey: MarketingProductKey,
  row: Omit<MarketingKeywordRow, "gscScope" | "gscPropertyHost" | "departmentSpecific" | "gscLabel">,
): MarketingKeywordRow {
  const attr = gscRowAttribution(productKey);
  return {
    ...row,
    gscScope: attr.gscScope,
    gscPropertyHost: attr.gscPropertyHost,
    departmentSpecific: attr.departmentSpecific,
    gscLabel: attr.label,
  };
}

function brandKeywordPlaceholders(productKey: MarketingProductKey, source: "not_connected" | "gsc_empty"): MarketingKeywordRow[] {
  return BRAND_KEYWORDS[productKey].map((query) =>
    withGscAttribution(productKey, {
      query,
      position: "Unknown",
      clicks: "Unknown",
      impressions: "Unknown",
      ctr: "Unknown",
      source,
      stale: false,
      asOf: null,
      syncedAt: null,
    }),
  );
}

function formatGscCtr(clicks: number, impressions: number, apiCtr?: number): string {
  if (typeof apiCtr === "number" && Number.isFinite(apiCtr)) {
    return `${(apiCtr * 100).toFixed(1)}%`;
  }
  if (impressions > 0 && Number.isFinite(clicks)) {
    return `${((clicks / impressions) * 100).toFixed(1)}%`;
  }
  return "Unknown";
}

export function envConfigured(name: string): boolean {
  const v = process.env[name];
  return typeof v === "string" && v.trim().length > 0;
}

export function googleCredentialPresence() {
  return {
    gsc: {
      clientId: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gscClientId),
      clientSecret: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gscClientSecret),
      refreshToken: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gscRefreshToken),
      siteUrl: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gscSiteUrl),
      serviceAccountJson: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gscServiceAccountJson),
      wif: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gcpWorkloadIdentityProvider) ||
        envConfigured(GOOGLE_MARKETING_ENV_NAMES.googleApplicationCredentials),
    },
    ga4: {
      propertyIdBarbers: envConfigured(GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdBarbers),
      clientId: envConfigured(GOOGLE_MARKETING_ENV_NAMES.ga4ClientId),
      clientSecret: envConfigured(GOOGLE_MARKETING_ENV_NAMES.ga4ClientSecret),
      refreshToken: envConfigured(GOOGLE_MARKETING_ENV_NAMES.ga4RefreshToken),
      serviceAccountJson: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gscServiceAccountJson),
      wif: envConfigured(GOOGLE_MARKETING_ENV_NAMES.gcpWorkloadIdentityProvider) ||
        envConfigured(GOOGLE_MARKETING_ENV_NAMES.googleApplicationCredentials),
    },
  };
}

function jsonFromResponse(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function configuredGscSiteUrl(): string {
  return String(process.env[GOOGLE_MARKETING_ENV_NAMES.gscSiteUrl] || "").trim();
}

export async function ensureMarketingSeoTables(): Promise<void> {
  const db = await getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS hq_marketing_seo_connections (
      product_key TEXT NOT NULL,
      provider TEXT NOT NULL,
      account_registered INTEGER NOT NULL DEFAULT 0,
      public_discovery_connected INTEGER NOT NULL DEFAULT 0,
      authenticated_sync_verified INTEGER NOT NULL DEFAULT 0,
      last_official_http_status INTEGER,
      last_sync_at TEXT,
      last_note TEXT,
      PRIMARY KEY (product_key, provider)
    );
    CREATE TABLE IF NOT EXISTS hq_marketing_seo_keywords (
      id TEXT PRIMARY KEY,
      product_key TEXT NOT NULL,
      query TEXT NOT NULL,
      position TEXT NOT NULL,
      clicks TEXT NOT NULL,
      impressions TEXT NOT NULL,
      ctr TEXT NOT NULL DEFAULT 'Unknown',
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hq_marketing_seo_sitemaps (
      id TEXT PRIMARY KEY,
      product_key TEXT NOT NULL,
      loc TEXT NOT NULL,
      label TEXT NOT NULL,
      last_submit_at TEXT,
      last_submit_status TEXT NOT NULL DEFAULT 'not_submitted'
    );
    CREATE TABLE IF NOT EXISTS hq_marketing_seo_recommendations (
      id TEXT PRIMARY KEY,
      product_key TEXT NOT NULL,
      body TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hq_marketing_seo_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      actor TEXT,
      action TEXT NOT NULL,
      detail TEXT
    );
    CREATE TABLE IF NOT EXISTS hq_marketing_seo_ga4_metrics (
      product_key TEXT PRIMARY KEY,
      sessions TEXT NOT NULL,
      users TEXT NOT NULL,
      page_views TEXT NOT NULL,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      property_id TEXT NOT NULL DEFAULT ''
    );
  `);
  const ga4Cols = asRowArray(
    await db.all<{ name: string }>("PRAGMA table_info(hq_marketing_seo_ga4_metrics)"),
  );
  if (!ga4Cols.some((col) => col.name === "property_id")) {
    await db.exec("ALTER TABLE hq_marketing_seo_ga4_metrics ADD COLUMN property_id TEXT NOT NULL DEFAULT ''");
  }
  const keywordCols = asRowArray(
    await db.all<{ name: string }>("PRAGMA table_info(hq_marketing_seo_keywords)"),
  );
  if (!keywordCols.some((col) => col.name === "ctr")) {
    await db.exec("ALTER TABLE hq_marketing_seo_keywords ADD COLUMN ctr TEXT NOT NULL DEFAULT 'Unknown'");
  }
}

export function resolveProductKey(raw?: string | null): MarketingProductKey {
  const v = String(raw || "barbers").trim();
  return isMarketingProductKey(v) ? v : "barbers";
}

async function seedSitemaps(productKey: MarketingProductKey) {
  const db = await getDb();
  const existing = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM hq_marketing_seo_sitemaps WHERE product_key = ?",
    productKey,
  );
  if ((existing?.c ?? 0) > 0) return;
  const now = new Date().toISOString();
  for (const row of DEFAULT_SITEMAP_URLS[productKey]) {
    await db.run(
      "INSERT INTO hq_marketing_seo_sitemaps (id, product_key, loc, label, last_submit_status) VALUES (?, ?, ?, ?, 'not_submitted')",
      `${productKey}:${row.loc}`,
      productKey,
      row.loc,
      row.label,
    );
  }
  void now;
}

async function getConnection(productKey: MarketingProductKey, provider: MarketingProvider) {
  const db = await getDb();
  const row = await db.get<{
    account_registered: number;
    public_discovery_connected: number;
    authenticated_sync_verified: number;
    last_official_http_status: number | null;
    last_sync_at: string | null;
    last_note: string | null;
  }>(
    `SELECT account_registered, public_discovery_connected, authenticated_sync_verified,
            last_official_http_status, last_sync_at, last_note
     FROM hq_marketing_seo_connections WHERE product_key = ? AND provider = ?`,
    productKey,
    provider,
  );
  const flags = {
    accountRegistered: Number(row?.account_registered) === 1,
    publicDiscoveryConnected: Number(row?.public_discovery_connected) === 1,
    authenticatedSynchronizationVerified: Number(row?.authenticated_sync_verified) === 1,
  };
  return {
    provider,
    flags,
    statuses: connectionStatusList(flags),
    lastOfficialHttpStatus: row?.last_official_http_status ?? null,
    lastSyncAt: row?.last_sync_at ?? null,
    lastNote: row?.last_note ?? "Disconnected",
  };
}

async function upsertConnection(
  productKey: MarketingProductKey,
  provider: MarketingProvider,
  patch: {
    accountRegistered?: boolean;
    publicDiscoveryConnected?: boolean;
    authenticatedSynchronizationVerified?: boolean;
    lastOfficialHttpStatus?: number | null;
    lastNote?: string;
  },
) {
  const db = await getDb();
  const current = await getConnection(productKey, provider);
  const flags = {
    accountRegistered: patch.accountRegistered ?? current.flags.accountRegistered,
    publicDiscoveryConnected: patch.publicDiscoveryConnected ?? current.flags.publicDiscoveryConnected,
    authenticatedSynchronizationVerified:
      patch.authenticatedSynchronizationVerified ?? current.flags.authenticatedSynchronizationVerified,
  };
  const httpStatus = patch.lastOfficialHttpStatus === undefined ? current.lastOfficialHttpStatus : patch.lastOfficialHttpStatus;
  await db.run(
    `INSERT INTO hq_marketing_seo_connections
      (product_key, provider, account_registered, public_discovery_connected, authenticated_sync_verified,
       last_official_http_status, last_sync_at, last_note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(product_key, provider) DO UPDATE SET
       account_registered = excluded.account_registered,
       public_discovery_connected = excluded.public_discovery_connected,
       authenticated_sync_verified = excluded.authenticated_sync_verified,
       last_official_http_status = excluded.last_official_http_status,
       last_sync_at = excluded.last_sync_at,
       last_note = excluded.last_note`,
    productKey,
    provider,
    flags.accountRegistered ? 1 : 0,
    flags.publicDiscoveryConnected ? 1 : 0,
    flags.authenticatedSynchronizationVerified ? 1 : 0,
    httpStatus,
    new Date().toISOString(),
    patch.lastNote ?? current.lastNote,
  );
  return getConnection(productKey, provider);
}

export async function markAccountRegistered(opts: {
  productKey: MarketingProductKey;
  provider: MarketingProvider;
  registered: boolean;
  actor: string;
}) {
  if (opts.provider === "apple_app_store" || opts.provider === "google_play") {
    return {
      ok: false as const,
      error: "App store connectors are placeholders. Official free analytics API is UNVERIFIED.",
      connection: await getConnection(opts.productKey, opts.provider),
    };
  }
  const connection = await upsertConnection(opts.productKey, opts.provider, {
    accountRegistered: opts.registered,
    lastNote: opts.registered
      ? "Founder attested Account Registered (not Authenticated Synchronization Verified)"
      : "Founder cleared Account Registered",
  });
  const db = await getDb();
  await db.run(
    "INSERT INTO hq_marketing_seo_audit (at, actor, action, detail) VALUES (?, ?, ?, ?)",
    new Date().toISOString(),
    opts.actor,
    "account_registered",
    `${opts.provider}:${opts.registered}`,
  );
  return { ok: true as const, connection };
}

export async function probePublicDiscovery(opts: {
  productKey: MarketingProductKey;
  provider: MarketingProvider;
  fetchImpl?: typeof fetch;
}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const urls = DEFAULT_SITEMAP_URLS[opts.productKey];
  const first = urls[0]?.loc;
  if (!first) {
    return { ok: false as const, publicDiscoveryConnected: false, httpStatus: null as number | null };
  }
  try {
    const res = await fetchImpl(first, { method: "GET", redirect: "follow" });
    const ok = res.status === 200;
    await upsertConnection(opts.productKey, opts.provider, {
      publicDiscoveryConnected: ok,
      lastOfficialHttpStatus: null,
      lastNote: ok
        ? `Public Discovery Connected via HTTP ${res.status} on ${first} (not authenticated API)`
        : `Public discovery failed HTTP ${res.status} on ${first}`,
    });
    return { ok, publicDiscoveryConnected: ok, httpStatus: res.status };
  } catch (error) {
    await upsertConnection(opts.productKey, opts.provider, {
      publicDiscoveryConnected: false,
      lastNote: `Public discovery error: ${error instanceof Error ? error.message : "unknown"}`,
    });
    return { ok: false as const, publicDiscoveryConnected: false, httpStatus: null as number | null };
  }
}

async function syncGsc(opts: {
  productKey: MarketingProductKey;
  fetchImpl: typeof fetch;
  token: string;
}) {
  if (PRODUCT_GSC_PROPERTY_HOSTS[opts.productKey].length === 0) {
    return {
      officialApiHttpStatus: null as number | null,
      propertyMatched: false,
      reason: "no_product_gsc_property",
      note: `${opts.productKey} has no dedicated Search Console property in this Barbers-only mapping.`,
    };
  }
  if (!isOfficialGoogleSearchConsoleHttpsUrl(GOOGLE_SEARCHCONSOLE_SITES_URL)) {
    return {
      officialApiHttpStatus: null as number | null,
      propertyMatched: false,
      reason: "unofficial_endpoint",
      note: "Search Console sites URL failed official HTTPS/host/path validation.",
    };
  }
  const sitesRes = await opts.fetchImpl(GOOGLE_SEARCHCONSOLE_SITES_URL, {
    method: "GET",
    headers: { Authorization: `Bearer ${opts.token}` },
    redirect: "error",
  });
  const sitesText = await sitesRes.text();
  if (sitesRes.status !== 200) {
    return {
      officialApiHttpStatus: sitesRes.status,
      propertyMatched: false,
      reason: sitesRes.status === 401 || sitesRes.status === 403 ? "http_denied" : "non_200",
      note: `Authenticated sync not verified (HTTP ${sitesRes.status})`,
    };
  }
  const sitesBody = jsonFromResponse(sitesText);
  const siteUrls = (Array.isArray(sitesBody.siteEntry) ? sitesBody.siteEntry : [])
    .map((entry) => String((entry as { siteUrl?: string })?.siteUrl || "").trim())
    .filter(Boolean);
  const configured = configuredGscSiteUrl();
  const candidate = configured || siteUrls.find((url) => gscPropertyMatchesProduct(url, opts.productKey)) || "";
  const inList = candidate ? gscSiteListIncludes(siteUrls, candidate) : false;
  const productMatch = candidate ? gscPropertyMatchesProduct(candidate, opts.productKey) : false;
  const propertyMatched = inList && productMatch;
  if (!propertyMatched) {
    return {
      officialApiHttpStatus: 200,
      propertyMatched: false,
      reason: "property_mismatch",
      note: "Property mismatch: GOOGLE_SEARCH_CONSOLE_SITE_URL is not sc-domain:ifcdcbarbersapp.com for barbers (or not in the GSC site list)",
    };
  }
  const siteUrl = normalizeGscSiteUrl(candidate) || candidate;
  const analyticsUrl = officialGscSearchAnalyticsQueryUrl(siteUrl);
  if (!isOfficialGoogleSearchConsoleHttpsUrl(analyticsUrl)) {
    return {
      officialApiHttpStatus: null as number | null,
      propertyMatched: true,
      reason: "unofficial_endpoint",
      note: "Search Analytics URL failed official HTTPS/host/path validation. Sites list 200 is not keyword verification.",
    };
  }
  const analyticsRes = await opts.fetchImpl(analyticsUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.token}`,
      "Content-Type": "application/json",
    },
    redirect: "error",
    body: JSON.stringify({
      startDate: isoDateDaysAgo(28),
      endDate: isoDateDaysAgo(1),
      dimensions: ["query"],
      rowLimit: 25,
    }),
  });
  const analyticsText = await analyticsRes.text();
  if (analyticsRes.status !== 200) {
    return {
      officialApiHttpStatus: analyticsRes.status,
      propertyMatched: true,
      reason: analyticsRes.status === 401 || analyticsRes.status === 403 ? "http_denied" : "non_200",
      note: `Search analytics not verified (HTTP ${analyticsRes.status}). Sites list 200 is not keyword verification.`,
    };
  }
  const analyticsBody = jsonFromResponse(analyticsText);
  const rawRows = Array.isArray(analyticsBody.rows) ? analyticsBody.rows : [];
  const keywords = rawRows
    .map((row) => {
      const r = row as {
        keys?: string[];
        clicks?: number;
        impressions?: number;
        position?: number;
        ctr?: number;
      };
      const query = String(r.keys?.[0] || "").trim();
      if (!query) return null;
      const clicks = Number(r.clicks ?? 0);
      const impressions = Number(r.impressions ?? 0);
      return {
        query,
        clicks: String(Number.isFinite(clicks) ? clicks : 0),
        impressions: String(Number.isFinite(impressions) ? impressions : 0),
        position: r.position == null ? "Unknown" : String(Number(r.position).toFixed(1)),
        ctr: formatGscCtr(clicks, impressions, r.ctr),
      };
    })
    .filter(
      (row): row is { query: string; clicks: string; impressions: string; position: string; ctr: string } =>
        Boolean(row),
    );
  await persistGscKeywords(opts.productKey, keywords);
  return {
    officialApiHttpStatus: 200,
    propertyMatched: true,
    reason: "http_200",
    note: `Authenticated Synchronization Verified (HTTP 200 Search Analytics, property ${siteUrl})`,
  };
}

function isoDateDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

async function persistGscKeywords(
  productKey: MarketingProductKey,
  rows: Array<{ query: string; clicks: string; impressions: string; position: string; ctr: string }>,
) {
  await ensureMarketingSeoTables();
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run("DELETE FROM hq_marketing_seo_keywords WHERE product_key = ?", productKey);
  if (rows.length === 0) {
    for (const query of BRAND_KEYWORDS[productKey]) {
      await db.run(
        `INSERT INTO hq_marketing_seo_keywords (id, product_key, query, position, clicks, impressions, ctr, source, updated_at)
         VALUES (?, ?, ?, 'Unknown', 'Unknown', 'Unknown', 'Unknown', 'gsc_empty', ?)`,
        `${productKey}:${query}`,
        productKey,
        query,
        now,
      );
    }
    return;
  }
  for (const row of rows) {
    await db.run(
      `INSERT INTO hq_marketing_seo_keywords (id, product_key, query, position, clicks, impressions, ctr, source, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'gsc_search_analytics', ?)
       ON CONFLICT(id) DO UPDATE SET
         position = excluded.position,
         clicks = excluded.clicks,
         impressions = excluded.impressions,
         ctr = excluded.ctr,
         source = excluded.source,
         updated_at = excluded.updated_at`,
      `${productKey}:${row.query}`,
      productKey,
      row.query,
      row.position,
      row.clicks,
      row.impressions,
      row.ctr,
      now,
    );
  }
}

async function syncGa4(opts: {
  productKey: MarketingProductKey;
  fetchImpl: typeof fetch;
  token: string;
}) {
  const propertyId = ga4PropertyIdForProduct(opts.productKey);
  const envName = PRODUCT_GA4_PROPERTY_ENV[opts.productKey];
  if (!envName || !propertyId) {
    return {
      officialApiHttpStatus: null as number | null,
      propertyMatched: false,
      reason: "missing_property",
      note: `${envName || "GA4_PROPERTY_ID_*"} missing for ${opts.productKey}. This mapping is Barbers-only (GA4_PROPERTY_ID_BARBERS).`,
    };
  }
  const metadataUrl = officialGa4MetadataUrl(propertyId);
  if (!isOfficialGoogleAnalyticsDataHttpsUrl(metadataUrl)) {
    return {
      officialApiHttpStatus: null as number | null,
      propertyMatched: false,
      reason: "unofficial_endpoint",
      note: "GA4 metadata URL failed official HTTPS/host/path validation.",
    };
  }
  const metadataRes = await opts.fetchImpl(metadataUrl, {
    method: "GET",
    headers: { Authorization: `Bearer ${opts.token}` },
    redirect: "error",
  });
  const metadataText = await metadataRes.text();
  if (metadataRes.status !== 200) {
    return {
      officialApiHttpStatus: metadataRes.status,
      propertyMatched: false,
      reason: metadataRes.status === 401 || metadataRes.status === 403 ? "http_denied" : "non_200",
      note: `GA4 metadata not verified (HTTP ${metadataRes.status})`,
    };
  }
  const metadata = jsonFromResponse(metadataText);
  const reportedIdentity = String(metadata.name || metadata.property || "").trim();
  const propertyMatched = Boolean(reportedIdentity) && ga4PropertyMatches(propertyId, reportedIdentity);
  if (!propertyMatched) {
    return {
      officialApiHttpStatus: 200,
      propertyMatched: false,
      reason: "property_mismatch",
      note: `Property mismatch: GA4 metadata is not ${envName} for ${opts.productKey}. HTTP 200 is not verification.`,
    };
  }
  const reportUrl = officialGa4RunReportUrl(propertyId);
  if (!isOfficialGoogleAnalyticsDataHttpsUrl(reportUrl)) {
    return {
      officialApiHttpStatus: null as number | null,
      propertyMatched: true,
      reason: "unofficial_endpoint",
      note: "GA4 runReport URL failed official HTTPS/host/path validation.",
    };
  }
  const reportRes = await opts.fetchImpl(reportUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.token}`,
      "Content-Type": "application/json",
    },
    redirect: "error",
    body: JSON.stringify({
      dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }],
      metrics: [{ name: "sessions" }, { name: "totalUsers" }, { name: "screenPageViews" }],
    }),
  });
  const reportText = await reportRes.text();
  if (reportRes.status !== 200) {
    return {
      officialApiHttpStatus: reportRes.status,
      propertyMatched: true,
      reason: reportRes.status === 401 || reportRes.status === 403 ? "http_denied" : "non_200",
      note: `GA4 report not verified (HTTP ${reportRes.status})`,
    };
  }
  const report = jsonFromResponse(reportText);
  const values = Array.isArray(report.rows)
    ? ((report.rows[0] as { metricValues?: Array<{ value?: string }> })?.metricValues ?? [])
    : [];
  await persistGa4Metrics(opts.productKey, {
    sessions: String(values[0]?.value ?? "0"),
    users: String(values[1]?.value ?? "0"),
    pageViews: String(values[2]?.value ?? "0"),
    source: "ga4",
    propertyId,
  });
  return {
    officialApiHttpStatus: 200,
    propertyMatched: true,
    reason: "http_200",
    note: `Authenticated Synchronization Verified (HTTP 200, GA4 property ${propertyId} matched ${opts.productKey})`,
  };
}

async function persistGa4Metrics(
  productKey: MarketingProductKey,
  metrics: Pick<MarketingGa4Report, "sessions" | "users" | "pageViews" | "source"> & { propertyId: string },
) {
  await ensureMarketingSeoTables();
  const db = await getDb();
  await db.run(
    `INSERT INTO hq_marketing_seo_ga4_metrics (product_key, sessions, users, page_views, source, updated_at, property_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(product_key) DO UPDATE SET
       sessions = excluded.sessions,
       users = excluded.users,
       page_views = excluded.page_views,
       source = excluded.source,
       updated_at = excluded.updated_at,
       property_id = excluded.property_id`,
    productKey,
    metrics.sessions,
    metrics.users,
    metrics.pageViews,
    metrics.source,
    new Date().toISOString(),
    metrics.propertyId,
  );
}

async function reconcileGa4Mapping(productKey: MarketingProductKey): Promise<void> {
  const mapped = ga4PropertyIdForProduct(productKey);
  const db = await getDb();
  const row = await db.get<{ property_id?: string }>(
    "SELECT property_id FROM hq_marketing_seo_ga4_metrics WHERE product_key = ?",
    productKey,
  );
  const match = ga4StoredMetricsMatchCurrentMapping(productKey, row?.property_id);
  const ga4 = await getConnection(productKey, "ga4");
  if (mapped && match) return;
  if (!ga4.flags.authenticatedSynchronizationVerified) return;
  const note = !mapped
    ? `${PRODUCT_GA4_PROPERTY_ENV[productKey] || "GA4_PROPERTY_ID_*"} removed. Stored GA4 metrics are stale-unverified and are not live verified sessions.`
    : `GA4 property mapping changed. Stored metrics for a previous propertyId are ignored (stale-unverified).`;
  await upsertConnection(productKey, "ga4", {
    authenticatedSynchronizationVerified: false,
    lastNote: note,
  });
}

export async function listGa4Report(productKey: MarketingProductKey): Promise<MarketingGa4Report> {
  await ensureMarketingSeoTables();
  await reconcileGa4Mapping(productKey);
  const mappedProperty = ga4PropertyIdForProduct(productKey) || null;
  const unknown = (verificationState: MarketingGa4Report["verificationState"]): MarketingGa4Report => ({
    sessions: "Unknown",
    users: "Unknown",
    pageViews: "Unknown",
    source: "not_connected",
    propertyId: mappedProperty,
    stale: false,
    asOf: null,
    syncedAt: null,
    verificationState,
  });
  const ga4 = await getConnection(productKey, "ga4");
  const db = await getDb();
  const row = await db.get<{
    sessions: string;
    users: string;
    page_views: string;
    source: string;
    updated_at: string;
    property_id?: string;
  }>(
    "SELECT sessions, users, page_views, source, updated_at, property_id FROM hq_marketing_seo_ga4_metrics WHERE product_key = ?",
    productKey,
  );
  const match = ga4StoredMetricsMatchCurrentMapping(productKey, row?.property_id);
  if (!mappedProperty || !match) {
    return unknown(row ? "stale-unverified" : "not_connected");
  }
  if (!ga4.flags.authenticatedSynchronizationVerified || !row) {
    return unknown("not_connected");
  }
  const freshness = marketingRecordFreshness(row.updated_at);
  return {
    sessions: row.sessions,
    users: row.users,
    pageViews: row.page_views,
    source: row.source === "ga4" ? "ga4" : "not_connected",
    propertyId: mappedProperty,
    verificationState: "verified",
    ...freshness,
  };
}

export async function attemptAuthenticatedSync(opts: {
  productKey: MarketingProductKey;
  provider: "gsc" | "ga4";
  fetchImpl?: typeof fetch;
}) {
  const usedOfficialAuth =
    opts.provider === "gsc" ? hasGscAuthMaterial() : hasGa4AuthMaterial();
  if (!usedOfficialAuth) {
    await upsertConnection(opts.productKey, opts.provider, {
      authenticatedSynchronizationVerified: false,
      lastOfficialHttpStatus: null,
      lastNote: "No Google OAuth/service-account/WIF env present. Authenticated Synchronization Verified remains false.",
    });
    return {
      ok: false as const,
      verified: false,
      officialApiHttpStatus: null as number | null,
      usedOfficialAuth: false,
      propertyMatched: false,
      tokenRefreshed: false,
      authSource: null as string | null,
      reason: "missing_credentials",
    };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const tokenResult = await getGoogleMarketingAccessToken({ provider: opts.provider, fetchImpl });
  if (!tokenResult.ok) {
    await upsertConnection(opts.productKey, opts.provider, {
      authenticatedSynchronizationVerified: false,
      lastOfficialHttpStatus: tokenResult.httpStatus,
      lastNote: "Google token refresh failed. Authenticated Synchronization Verified remains false.",
    });
    return {
      ok: false as const,
      verified: false,
      officialApiHttpStatus: tokenResult.httpStatus,
      usedOfficialAuth: true,
      propertyMatched: false,
      tokenRefreshed: false,
      authSource: null as string | null,
      reason: tokenResult.reason,
    };
  }
  try {
    const result =
      opts.provider === "gsc"
        ? await syncGsc({ productKey: opts.productKey, fetchImpl, token: tokenResult.token })
        : await syncGa4({ productKey: opts.productKey, fetchImpl, token: tokenResult.token });
    const verified = isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: result.officialApiHttpStatus,
      usedOfficialAuth: true,
      propertyMatched: result.propertyMatched,
      reason: result.reason,
    });
    await upsertConnection(opts.productKey, opts.provider, {
      authenticatedSynchronizationVerified: verified,
      lastOfficialHttpStatus: result.officialApiHttpStatus,
      lastNote: result.note,
    });
    return {
      ok: verified,
      verified,
      officialApiHttpStatus: result.officialApiHttpStatus,
      usedOfficialAuth: true,
      propertyMatched: result.propertyMatched,
      tokenRefreshed: tokenResult.refreshed,
      authSource: tokenResult.source,
      reason: result.reason,
    };
  } catch (error) {
    await upsertConnection(opts.productKey, opts.provider, {
      authenticatedSynchronizationVerified: false,
      lastOfficialHttpStatus: null,
      lastNote: `Authenticated sync error: ${error instanceof Error ? error.message : "unknown"}`,
    });
    return {
      ok: false as const,
      verified: false,
      officialApiHttpStatus: null as number | null,
      usedOfficialAuth: true,
      propertyMatched: false,
      tokenRefreshed: tokenResult.refreshed,
      authSource: tokenResult.source,
      reason: "network_error",
    };
  }
}

async function reconcileGscProductProperty(productKey: MarketingProductKey): Promise<void> {
  if (PRODUCT_GSC_PROPERTY_HOSTS[productKey].length > 0) return;
  const gsc = await getConnection(productKey, "gsc");
  if (!gsc.flags.authenticatedSynchronizationVerified) return;
  await upsertConnection(productKey, "gsc", {
    authenticatedSynchronizationVerified: false,
    lastNote:
      "No dedicated Search Console property for this product. Domain-wide GSC is not department performance. Mapping change is unverified.",
  });
}

export async function listKeywords(productKey: MarketingProductKey): Promise<MarketingKeywordRow[]> {
  await ensureMarketingSeoTables();
  await reconcileGscProductProperty(productKey);
  const db = await getDb();
  const gsc = await getConnection(productKey, "gsc");
  const dedicated = PRODUCT_GSC_PROPERTY_HOSTS[productKey].length > 0;
  if (!dedicated || !gsc.flags.authenticatedSynchronizationVerified) {
    return brandKeywordPlaceholders(productKey, "not_connected");
  }
  const rows = asRowArray(
    await db.all<
      Array<{
        query: string;
        position: string;
        clicks: string;
        impressions: string;
        ctr?: string;
        source: string;
        updated_at?: string;
      }>
    >(
      "SELECT query, position, clicks, impressions, ctr, source, updated_at FROM hq_marketing_seo_keywords WHERE product_key = ?",
      productKey,
    ),
  );
  if (rows.length === 0) {
    return brandKeywordPlaceholders(productKey, "gsc_empty");
  }
  return rows.map((row) =>
    withGscAttribution(productKey, {
      query: row.query,
      position: row.position,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr || "Unknown",
      source: row.source,
      ...marketingRecordFreshness(row.updated_at ?? null),
    }),
  );
}

export async function listSitemaps(productKey: MarketingProductKey): Promise<MarketingSitemapRow[]> {
  await seedSitemaps(productKey);
  const db = await getDb();
  return asRowArray(
    await db.all<MarketingSitemapRow[]>(
      "SELECT loc, label, last_submit_at, last_submit_status FROM hq_marketing_seo_sitemaps WHERE product_key = ?",
      productKey,
    ),
  );
}

export async function founderSubmitSitemap(opts: {
  productKey: MarketingProductKey;
  loc: string;
  actor: string;
  confirm: boolean;
}) {
  if (!opts.confirm) {
    return { ok: false as const, error: "Founder confirmation is required", submitted: false };
  }
  if (!isMarketingSeoIndexingSubmitEnabled()) {
    const db = await getDb();
    await db.run(
      `UPDATE hq_marketing_seo_sitemaps SET last_submit_status = ?, last_submit_at = ?
       WHERE product_key = ? AND loc = ?`,
      "queued_flag_off",
      new Date().toISOString(),
      opts.productKey,
      opts.loc,
    );
    await db.run(
      "INSERT INTO hq_marketing_seo_audit (at, actor, action, detail) VALUES (?, ?, ?, ?)",
      new Date().toISOString(),
      opts.actor,
      "sitemap_submit_blocked",
      `${opts.loc}: HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED=false`,
    );
    return {
      ok: true as const,
      submitted: false,
      reason: "HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED is false — no Google Indexing API call",
    };
  }
  return {
    ok: false as const,
    submitted: false,
    error: "Indexing submit flag is on but Phase 1 still does not auto-call Google Indexing API without Founder-reviewed HTTP client.",
  };
}

export function buildAuraSeoRecommendations(input: {
  productKey: MarketingProductKey;
  gscVerified: boolean;
  keywords: Array<Pick<MarketingKeywordRow, "query" | "position">>;
}) {
  const recs = [
    `Do not auto-publish. Keep ${input.productKey} brand query "${BRAND_KEYWORDS[input.productKey][0]}" as the primary organic objective.`,
    "Use Google Search Console for the properties the Founder already owns. Do not buy SEO SaaS.",
    input.gscVerified
      ? "GSC is Authenticated Synchronization Verified. Review stored keyword rows before any public copy change."
      : "GSC is not Authenticated Synchronization Verified. Rankings stay Unknown. Do not claim #1.",
  ];
  if (input.keywords.every((k) => k.position === "Unknown")) {
    recs.push("No ranking metrics stored. Empty dashboard is correct until HTTP 200 authenticated API.");
  }
  recs.push("Recommendations are generated from stored HQ data only. AURA does not publish pages.");
  return recs;
}

export async function readBarbersAcquisition() {
  if (!envConfigured("HQ_BARBERS_SNAPSHOT_READ_TOKEN")) {
    return {
      source: "hq_barbers_operations_snapshot",
      available: false,
      bookingsToday: "Unknown",
      note: "Read-only. Token not configured. Commercial booking/payments/storefront not modified.",
    };
  }
  try {
    const snap = await loadBarbersOperationsSnapshot();
    return {
      source: "hq_barbers_operations_snapshot",
      available: snap.sourceHealth === "ok",
      bookingsToday: snap.todayBookings.count,
      sourceHealth: snap.sourceHealth,
      note: "Read-only snapshot. Commercial booking/payments/storefront not modified.",
    };
  } catch {
    return {
      source: "hq_barbers_operations_snapshot",
      available: false,
      bookingsToday: "Unknown",
      note: "Snapshot unavailable. Commercial booking/payments/storefront not modified.",
    };
  }
}

export function monitoringTick(notify: (payload: { title: string; message: string }) => Promise<unknown> | unknown) {
  if (!isMarketingSeoMonitoringEnabled()) {
    return { ran: false, reason: "HQ_MARKETING_SEO_MONITORING_ENABLED is false — no notifications" };
  }
  void notify({
    title: "Marketing SEO weekly report",
    message: "Flag on — weekly executive report would send via @ifcdc/notifications. Phase 1 still stores only.",
  });
  return { ran: true, reason: "flag_on" };
}

export async function getMarketingSeoDashboard(opts: { productKey?: string; role?: string | null }) {
  await ensureMarketingSeoTables();
  const productKey = resolveProductKey(opts.productKey);
  await seedSitemaps(productKey);
  await reconcileGa4Mapping(productKey);
  await reconcileGscProductProperty(productKey);
  const status = marketingSeoStatusPayload();
  const gsc = await getConnection(productKey, "gsc");
  const ga4 = await getConnection(productKey, "ga4");
  const apple = await getConnection(productKey, "apple_app_store");
  const play = await getConnection(productKey, "google_play");
  const keywords: MarketingKeywordRow[] = await listKeywords(productKey);
  const sitemaps: MarketingSitemapRow[] = await listSitemaps(productKey);
  const ga4Report: MarketingGa4Report = await listGa4Report(productKey);
  const recs = buildAuraSeoRecommendations({
    productKey,
    gscVerified: gsc.flags.authenticatedSynchronizationVerified,
    keywords,
  });
  return {
    ...status,
    productKey,
    products: MARKETING_PRODUCT_KEYS,
    founderActor: isMarketingSeoFounderActor(opts.role),
    envNames: GOOGLE_MARKETING_ENV_NAMES,
    credentialsPresent: googleCredentialPresence(),
    googleApis: GOOGLE_API_INVESTIGATION,
    connections: { gsc, ga4, apple_app_store: apple, google_play: play },
    keywords,
    gscAttribution: gscRowAttribution(productKey),
    sitemaps,
    ga4Report,
    competitors: PUBLIC_COMPETITOR_FACTS[productKey],
    localMarkets: LOCAL_MARKETS,
    auraRecommendations: recs,
    autoPublish: false,
    barbersAcquisition: await readBarbersAcquisition(),
    monitoring: {
      daily: isMarketingSeoMonitoringEnabled(),
      weeklyReports: isMarketingSeoMonitoringEnabled(),
      notifications: isMarketingSeoMonitoringEnabled() ? "@ifcdc/notifications" : "flag_off",
    },
  };
}

export function assertNoSecretLeak(payload: unknown): boolean {
  const text = JSON.stringify(payload);
  return !/sk_live|AIza|ya29\.|password|BEGIN PRIVATE KEY/i.test(text);
}
