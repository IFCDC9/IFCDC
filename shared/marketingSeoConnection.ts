/**
 * Marketing / SEO connection statuses — same three-state model as CFNJ.
 * These must never collapse into a single "connected" flag.
 */
export const MARKETING_SEO_CONNECTION_STATUSES = [
  "Account Registered",
  "Public Discovery Connected",
  "Authenticated Synchronization Verified",
] as const;

export type MarketingSeoConnectionStatus = (typeof MARKETING_SEO_CONNECTION_STATUSES)[number];

export const MARKETING_PRODUCT_KEYS = ["barbers", "beauty_store", "education", "ifcdc_org"] as const;
export type MarketingProductKey = (typeof MARKETING_PRODUCT_KEYS)[number];

export const MARKETING_PROVIDERS = ["gsc", "ga4", "apple_app_store", "google_play"] as const;
export type MarketingProvider = (typeof MARKETING_PROVIDERS)[number];

/** Public SA identity (not a secret). Dedicated AURA marketing SA. No private key in git. */
export const AURA_MARKETING_SERVICE_ACCOUNT_EMAIL =
  "ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com";

export const AURA_MARKETING_GCP_PROJECT_ID = "formal-era-458421-u7";

/** Founder-verified GCP project number. Public ID, not a secret. */
export const AURA_MARKETING_GCP_PROJECT_NUMBER = "959424837728";

/** Founder-confirmed WIF pool in formal-era-458421-u7. Not a secret. */
export const AURA_MARKETING_WIF_POOL_ID = "ifcdc-aura-render";

/** Founder-confirmed OIDC provider id (Render service ifcdc-hq). Not a secret. */
export const AURA_MARKETING_WIF_PROVIDER_ID = "ifcdc-hq";

/**
 * Exact WIF provider resource. GCP audiences use project *number*, then this path.
 */
export const AURA_MARKETING_WIF_PROVIDER_RESOURCE_SUFFIX =
  `locations/global/workloadIdentityPools/${AURA_MARKETING_WIF_POOL_ID}/providers/${AURA_MARKETING_WIF_PROVIDER_ID}`;

export const AURA_MARKETING_WIF_PROVIDER_RESOURCE =
  `projects/${AURA_MARKETING_GCP_PROJECT_NUMBER}/${AURA_MARKETING_WIF_PROVIDER_RESOURCE_SUFFIX}`;

/** Official Google API hosts. HTTPS, default port 443, exact hostname, expected paths. */
export const GOOGLE_STS_ALLOWED_HOST = "sts.googleapis.com";
export const GOOGLE_IAM_CREDENTIALS_ALLOWED_HOST = "iamcredentials.googleapis.com";
export const GOOGLE_SEARCHCONSOLE_ALLOWED_HOST = "searchconsole.googleapis.com";
export const GOOGLE_ANALYTICS_DATA_ALLOWED_HOST = "analyticsdata.googleapis.com";
export const GOOGLE_OAUTH2_ALLOWED_HOST = "oauth2.googleapis.com";

export const GOOGLE_STS_TOKEN_URL = "https://sts.googleapis.com/v1/token";
export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_SEARCHCONSOLE_SITES_URL = "https://searchconsole.googleapis.com/webmasters/v3/sites";

/** Render managed OIDC issuer template (official Render docs). */
export const RENDER_OIDC_ISSUER_TEMPLATE = "https://oidc.render.com/{WORKSPACE_ID}";

/** Founder-transcribed Render workspace ID (tea-…). Public ID, not a secret. */
export const RENDER_WORKSPACE_ID_FOUNDER_TRANSCRIBED = "tea-d69ppqbh46gs7383lb40";

/** Founder-transcribed HQ Render service ID. Public ID, not a secret. */
export const RENDER_HQ_SERVICE_ID_FOUNDER_TRANSCRIBED = "srv-d8ut5bg0697c73eu6v5g";

/**
 * Render API verification of workspace/service metadata.
 * Workspace issuer was confirmed via public OIDC discovery (no RENDER_API_KEY).
 * Service ID remains Founder-transcribed only.
 */
export const RENDER_WORKSPACE_ID_IN_REPO = RENDER_WORKSPACE_ID_FOUNDER_TRANSCRIBED;
export const RENDER_OIDC_ISSUER_FOUNDER_TRANSCRIBED =
  `https://oidc.render.com/${RENDER_WORKSPACE_ID_FOUNDER_TRANSCRIBED}`;
export const RENDER_METADATA_VERIFICATION = {
  workspaceId: "OIDC_DISCOVERY_VERIFIED",
  hqServiceId: "FOUNDER_TRANSCRIBED_RENDER_API_UNVERIFIED",
  renderApiKey: "ABSENT",
} as const;

/** Exact Barbers Search Console domain property. URL-prefix form must not match. */
export const BARBERS_GSC_SITE_URL = "sc-domain:ifcdcbarbersapp.com";

function parseHttpsUrl(raw: string): URL | null {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    if (u.port && u.port !== "443") return null;
    if (u.hash) return null;
    return u;
  } catch {
    return null;
  }
}

function hostnameIsExact(url: URL, allowedHost: string): boolean {
  return url.hostname === allowedHost;
}

function officialGoogleHttpsUrl(raw: string, allowedHost: string, pathOk: (pathname: string) => boolean): boolean {
  const u = parseHttpsUrl(raw);
  if (!u || !hostnameIsExact(u, allowedHost)) return false;
  return pathOk(u.pathname);
}

/** Reject spoofed STS hosts. Exact hostname sts.googleapis.com, https, default 443, path /v1/token. */
export function isOfficialGoogleStsHttpsUrl(raw: string): boolean {
  return officialGoogleHttpsUrl(raw, GOOGLE_STS_ALLOWED_HOST, (pathname) => pathname === "/v1/token");
}

/** Reject spoofed IAM Credentials hosts. HTTPS, default 443, generateAccessToken path. */
export function isOfficialGoogleIamCredentialsHttpsUrl(raw: string): boolean {
  return officialGoogleHttpsUrl(raw, GOOGLE_IAM_CREDENTIALS_ALLOWED_HOST, (pathname) =>
    /^\/v1\/projects\/-\/serviceAccounts\/[^/]+:generateAccessToken$/.test(pathname),
  );
}

/** Official Search Console sites list or searchAnalytics/query. */
export function isOfficialGoogleSearchConsoleHttpsUrl(raw: string): boolean {
  return officialGoogleHttpsUrl(raw, GOOGLE_SEARCHCONSOLE_ALLOWED_HOST, (pathname) => {
    if (pathname === "/webmasters/v3/sites") return true;
    return /^\/webmasters\/v3\/sites\/.+\/searchAnalytics\/query$/.test(pathname);
  });
}

/** Official GA4 Data API metadata or runReport. */
export function isOfficialGoogleAnalyticsDataHttpsUrl(raw: string): boolean {
  return officialGoogleHttpsUrl(raw, GOOGLE_ANALYTICS_DATA_ALLOWED_HOST, (pathname) => {
    return (
      /^\/v1beta\/properties\/[^/]+\/metadata$/.test(pathname) ||
      /^\/v1beta\/properties\/[^/]+:runReport$/.test(pathname)
    );
  });
}

export function isOfficialGoogleOAuthTokenHttpsUrl(raw: string): boolean {
  return officialGoogleHttpsUrl(raw, GOOGLE_OAUTH2_ALLOWED_HOST, (pathname) => pathname === "/token");
}

export function officialGscSearchAnalyticsQueryUrl(siteUrl: string): string {
  return `${GOOGLE_SEARCHCONSOLE_SITES_URL}/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
}

export function officialGa4MetadataUrl(propertyId: string): string {
  return `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}/metadata`;
}

export function officialGa4RunReportUrl(propertyId: string): string {
  return `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`;
}

export function auraMarketingImpersonationUrl(
  email: string = AURA_MARKETING_SERVICE_ACCOUNT_EMAIL,
): string {
  return `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${email}:generateAccessToken`;
}

export function normalizeWifProviderResource(providerResource: string): string {
  return String(providerResource || "")
    .trim()
    .replace(/^https:\/\/iam\.googleapis\.com\//, "")
    .replace(/^\/\/iam\.googleapis\.com\//, "")
    .replace(/^\/+/, "");
}

/** Exact WIF provider resource only (project number + pool + provider). */
export function wifProviderMatchesAuraMarketing(providerResource: string): boolean {
  return normalizeWifProviderResource(providerResource) === AURA_MARKETING_WIF_PROVIDER_RESOURCE;
}

export function impersonationUrlTargetsAuraMarketingSa(url: string): boolean {
  if (!isOfficialGoogleIamCredentialsHttpsUrl(url)) return false;
  const u = parseHttpsUrl(url);
  if (!u) return false;
  return u.pathname === `/v1/projects/-/serviceAccounts/${AURA_MARKETING_SERVICE_ACCOUNT_EMAIL}:generateAccessToken`;
}

/** Founder-verified Barbers GA4 numeric property. Not a Measurement ID. */
export const BARBERS_GA4_PROPERTY_ID = "567621292";

/** Env *names* only. Values must never be committed or echoed in API payloads. */
export const GOOGLE_MARKETING_ENV_NAMES = {
  gscClientId: "GOOGLE_SEARCH_CONSOLE_CLIENT_ID",
  gscClientSecret: "GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET",
  gscRefreshToken: "GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN",
  gscSiteUrl: "GOOGLE_SEARCH_CONSOLE_SITE_URL",
  gscServiceAccountJson: "GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON",
  ga4PropertyIdBarbers: "GA4_PROPERTY_ID_BARBERS",
  ga4ClientId: "GA4_CLIENT_ID",
  ga4ClientSecret: "GA4_CLIENT_SECRET",
  ga4RefreshToken: "GA4_REFRESH_TOKEN",
  existingGoogleClientId: "GOOGLE_CLIENT_ID",
  existingGoogleClientSecret: "GOOGLE_CLIENT_SECRET",
  gcpWorkloadIdentityProvider: "GCP_WORKLOAD_IDENTITY_PROVIDER",
  gcpServiceAccountEmail: "GCP_SERVICE_ACCOUNT_EMAIL",
  googleApplicationCredentials: "GOOGLE_APPLICATION_CREDENTIALS",
} as const;

/** Global GA4_PROPERTY_ID is deprecated. It is never a verification key. */
export const DEPRECATED_GLOBAL_GA4_PROPERTY_ID_ENV = "GA4_PROPERTY_ID";

export const GOOGLE_READONLY_SCOPES = {
  gsc: "https://www.googleapis.com/auth/webmasters.readonly",
  ga4: "https://www.googleapis.com/auth/analytics.readonly",
} as const;

export const GOOGLE_OAUTH_GRANT_NAMES = {
  gsc: {
    api: "Google Search Console API",
    oauthConsentName: "View Search Console data for your verified sites",
    scope: GOOGLE_READONLY_SCOPES.gsc,
  },
  ga4: {
    api: "Google Analytics Data API",
    oauthConsentName: "See and download your Google Analytics data",
    scope: GOOGLE_READONLY_SCOPES.ga4,
  },
} as const;

export const GOOGLE_MARKETING_SCOPE_ALLOWLIST = [
  GOOGLE_READONLY_SCOPES.gsc,
  GOOGLE_READONLY_SCOPES.ga4,
] as const;

/**
 * This mapping is Barbers-only. Beauty / Education / ifcdc.org have no GA4 env
 * in this change and must not inherit 567621292.
 */
export const PRODUCT_GA4_PROPERTY_ENV: Record<MarketingProductKey, string | null> = {
  barbers: GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdBarbers,
  beauty_store: null,
  education: null,
  ifcdc_org: null,
};

export const PRODUCT_GSC_PROPERTY_HOSTS: Record<MarketingProductKey, string[]> = {
  barbers: ["ifcdcbarbersapp.com"],
  beauty_store: [],
  education: [],
  ifcdc_org: [],
};

export type GscRowAttribution = {
  gscScope: "search_console_property";
  gscPropertyHost: string | null;
  departmentSpecific: false;
  label: string;
};

export function gscRowAttribution(productKey: MarketingProductKey): GscRowAttribution {
  const host = PRODUCT_GSC_PROPERTY_HOSTS[productKey][0] ?? null;
  if (productKey === "barbers" && host) {
    return {
      gscScope: "search_console_property",
      gscPropertyHost: host,
      departmentSpecific: false,
      label: `Search Console property-level (${host}) · barbers product only`,
    };
  }
  return {
    gscScope: "search_console_property",
    gscPropertyHost: null,
    departmentSpecific: false,
    label: "No dedicated Search Console property. Domain-wide GSC is not department performance.",
  };
}

export const GOOGLE_API_INVESTIGATION = {
  searchConsole: {
    officialApi: true,
    freeOwnerProperty: true,
    docs: "https://developers.google.com/webmaster-tools",
    note: "Owner Search Console API. Keyword metrics are verified only after official searchanalytics/query HTTP 200 for sc-domain:ifcdcbarbersapp.com. Sites list 200 alone is not keyword verification. Do not create Google Cloud billing.",
  },
  analyticsData: {
    officialApi: true,
    freeOwnerProperty: true,
    docs: "https://developers.google.com/analytics/devguides/reporting/data/v1",
    note: "GA4 Data API for properties the Founder already owns. Same HTTP 200 + property-match rule. Barbers-only mapping: GA4_PROPERTY_ID_BARBERS.",
  },
  indexingApi: {
    officialApi: true,
    limited: true,
    docs: "https://developers.google.com/search/apis/indexing-api/v3",
    note: "Google Indexing API is documented for JobPosting/BroadcastEvent URLs. Generic sitemap submit stays Founder-gated and default off. Do not auto-submit.",
  },
  appleAppStoreAnalytics: {
    officialFreeApi: "UNVERIFIED",
    paidDeveloperProgram: true,
    docs: "https://developer.apple.com/app-store-connect/api/",
    note: "App Store Connect API exists for paid Apple Developer Program members. No official free public analytics API was verified. Placeholders only.",
  },
  googlePlayConsole: {
    officialApi: true,
    requiresPlayConsole: true,
    docs: "https://developers.google.com/android-publisher",
    note: "Google Play Developer API requires Play Console access. Phase 1 does not call it. Placeholders only until Founder authorizes a verified HTTP 200.",
  },
} as const;

export function emptyConnectionFlags() {
  return {
    accountRegistered: false,
    publicDiscoveryConnected: false,
    authenticatedSynchronizationVerified: false,
  };
}

export function connectionStatusList(flags: {
  accountRegistered: boolean;
  publicDiscoveryConnected: boolean;
  authenticatedSynchronizationVerified: boolean;
}): MarketingSeoConnectionStatus[] {
  const list: MarketingSeoConnectionStatus[] = [];
  if (flags.accountRegistered) list.push("Account Registered");
  if (flags.publicDiscoveryConnected) list.push("Public Discovery Connected");
  if (flags.authenticatedSynchronizationVerified) list.push("Authenticated Synchronization Verified");
  return list;
}

export function isAuthenticatedSynchronizationVerified(input: {
  officialApiHttpStatus: number | null;
  usedOfficialAuth: boolean;
  propertyMatched?: boolean;
  reason?: string | null;
}): boolean {
  return (
    input.usedOfficialAuth &&
    input.officialApiHttpStatus === 200 &&
    input.propertyMatched === true &&
    input.reason === "http_200"
  );
}

export function isMarketingProductKey(value: string): value is MarketingProductKey {
  return (MARKETING_PRODUCT_KEYS as readonly string[]).includes(value);
}

export function gscSiteHost(siteUrl: string): string {
  const n = String(siteUrl || "").trim();
  if (!n) return "";
  if (n.toLowerCase().startsWith("sc-domain:")) {
    return n.slice("sc-domain:".length).toLowerCase().replace(/^www\./, "");
  }
  try {
    const href = n.includes("://") ? n : `https://${n}`;
    return new URL(href).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return n.toLowerCase().replace(/^www\./, "");
  }
}

export function normalizeGscSiteUrl(siteUrl: string): string {
  const n = String(siteUrl || "").trim();
  if (!n) return "";
  if (n.toLowerCase().startsWith("sc-domain:")) {
    return `sc-domain:${gscSiteHost(n)}`;
  }
  try {
    const href = n.includes("://") ? n : `https://${n}`;
    const u = new URL(href);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.endsWith("/") ? u.pathname : `${u.pathname}/`;
    return `${u.protocol}//${host}${path}`;
  } catch {
    return n.toLowerCase();
  }
}

export function gscPropertyMatchesProduct(siteUrl: string, productKey: MarketingProductKey): boolean {
  if (productKey === "barbers") {
    return String(siteUrl || "").trim() === BARBERS_GSC_SITE_URL;
  }
  const host = gscSiteHost(siteUrl);
  return PRODUCT_GSC_PROPERTY_HOSTS[productKey].includes(host);
}

export function gscSiteListIncludes(siteUrls: string[], configured: string): boolean {
  const want = normalizeGscSiteUrl(configured);
  if (!want) return false;
  return siteUrls.some((site) => normalizeGscSiteUrl(site) === want);
}

export function normalizeGa4PropertyId(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/^properties\//, "")
    .replace(/\/metadata$/, "");
}

export function ga4PropertyMatches(configuredId: string, responseName: string): boolean {
  const id = normalizeGa4PropertyId(configuredId);
  const name = normalizeGa4PropertyId(responseName);
  return id.length > 0 && name.length > 0 && name === id;
}

export function ga4PropertyIdForProduct(productKey: MarketingProductKey): string {
  const envName = PRODUCT_GA4_PROPERTY_ENV[productKey];
  if (!envName) return "";
  return normalizeGa4PropertyId(String(process.env[envName] || ""));
}

export function parseGoogleScopeField(scopeField: string): string[] {
  return String(scopeField || "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function extraGoogleMarketingScopes(scopeField: string): string[] {
  const allow = new Set<string>(GOOGLE_MARKETING_SCOPE_ALLOWLIST);
  return parseGoogleScopeField(scopeField).filter((scope) => !allow.has(scope));
}

/** Fail closed if any non-readonly marketing scope is requested (OAuth or SA JWT). */
export function assertReadonlyMarketingScopesOnly(scopeField: string): string[] {
  const scopes = parseGoogleScopeField(scopeField);
  const extra = extraGoogleMarketingScopes(scopeField);
  if (extra.length > 0) {
    throw new Error(`extra Google marketing scopes requested: ${extra.join(",")}`);
  }
  const missingReadonlyShape = scopes.filter(
    (scope) =>
      /googleapis\.com\/auth\/webmasters$/.test(scope) ||
      /googleapis\.com\/auth\/analytics$/.test(scope),
  );
  if (missingReadonlyShape.length > 0) {
    throw new Error(`write Google marketing scopes requested: ${missingReadonlyShape.join(",")}`);
  }
  return scopes;
}

export function requestedGoogleMarketingScopes(): string[] {
  return [...GOOGLE_MARKETING_SCOPE_ALLOWLIST];
}

/** Keyword/GA4 rows older than this are flagged stale. Records are not deleted. */
export const MARKETING_SEO_STALE_AFTER_MS = 48 * 60 * 60 * 1000;

export function ga4StoredMetricsMatchCurrentMapping(
  productKey: MarketingProductKey,
  storedPropertyId: string | null | undefined,
): boolean {
  const mapped = ga4PropertyIdForProduct(productKey);
  const stored = normalizeGa4PropertyId(String(storedPropertyId || ""));
  return Boolean(mapped) && Boolean(stored) && mapped === stored;
}

export function marketingRecordFreshness(syncedAt: string | null | undefined, nowMs = Date.now()): {
  stale: boolean;
  asOf: string | null;
  syncedAt: string | null;
} {
  const stamp = typeof syncedAt === "string" && syncedAt.trim() ? syncedAt.trim() : null;
  if (!stamp) {
    return { stale: false, asOf: null, syncedAt: null };
  }
  const t = Date.parse(stamp);
  if (!Number.isFinite(t)) {
    return { stale: true, asOf: stamp, syncedAt: stamp };
  }
  return {
    stale: nowMs - t > MARKETING_SEO_STALE_AFTER_MS,
    asOf: stamp,
    syncedAt: stamp,
  };
}
