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

/** Env *names* only. Values must never be committed or echoed in API payloads. */
export const GOOGLE_MARKETING_ENV_NAMES = {
  gscClientId: "GOOGLE_SEARCH_CONSOLE_CLIENT_ID",
  gscClientSecret: "GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET",
  gscRefreshToken: "GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN",
  gscSiteUrl: "GOOGLE_SEARCH_CONSOLE_SITE_URL",
  gscServiceAccountJson: "GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON",
  ga4PropertyIdBarbers: "GA4_PROPERTY_ID_BARBERS",
  ga4PropertyIdBeauty: "GA4_PROPERTY_ID_BEAUTY",
  ga4PropertyIdEducation: "GA4_PROPERTY_ID_EDUCATION",
  ga4PropertyIdIfcdcOrg: "GA4_PROPERTY_ID_IFCDC_ORG",
  ga4ClientId: "GA4_CLIENT_ID",
  ga4ClientSecret: "GA4_CLIENT_SECRET",
  ga4RefreshToken: "GA4_REFRESH_TOKEN",
  existingGoogleClientId: "GOOGLE_CLIENT_ID",
  existingGoogleClientSecret: "GOOGLE_CLIENT_SECRET",
} as const;

export const GOOGLE_READONLY_SCOPES = {
  gsc: "https://www.googleapis.com/auth/webmasters.readonly",
  ga4: "https://www.googleapis.com/auth/analytics.readonly",
} as const;

/**
 * Google Cloud / OAuth consent grant names for the existing corporate Google
 * project. Founder grants these two only — no write, indexing, or full analytics.
 */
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

/** Global GA4_PROPERTY_ID is deprecated. It is never a verification key. */
export const DEPRECATED_GLOBAL_GA4_PROPERTY_ID_ENV = "GA4_PROPERTY_ID";

/** Keyword/GA4 rows older than this are flagged stale in API/UI. Records are not deleted. */
export const MARKETING_SEO_STALE_AFTER_MS = 48 * 60 * 60 * 1000;

/** Explicit GA4 property env per HQ product. Global GA4_PROPERTY_ID is not a fallback. */
export const PRODUCT_GA4_PROPERTY_ENV: Record<MarketingProductKey, string> = {
  barbers: GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdBarbers,
  beauty_store: GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdBeauty,
  education: GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdEducation,
  ifcdc_org: GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdIfcdcOrg,
};

/**
 * Search Console hosts that may verify a product.
 * Barbers is the only department with a dedicated GSC property (ifcdcbarbersapp.com).
 * Education/beauty have none — they must not inherit barbers or ifcdc.org domain-wide queries
 * as department performance. ifcdc_org is organization-level, not a department.
 */
export const PRODUCT_GSC_PROPERTY_HOSTS: Record<MarketingProductKey, string[]> = {
  barbers: ["ifcdcbarbersapp.com"],
  beauty_store: [],
  education: [],
  ifcdc_org: ["ifcdc.org"],
};

export type GscRowAttribution = {
  gscScope: "search_console_property";
  gscPropertyHost: string | null;
  departmentSpecific: false;
  label: string;
};

export function gscRowAttribution(productKey: MarketingProductKey): GscRowAttribution {
  const hosts = PRODUCT_GSC_PROPERTY_HOSTS[productKey];
  const host = hosts[0] ?? null;
  if (productKey === "barbers" && host) {
    return {
      gscScope: "search_console_property",
      gscPropertyHost: host,
      departmentSpecific: false,
      label: `Search Console property-level (${host}) · barbers product only`,
    };
  }
  if (productKey === "ifcdc_org" && host) {
    return {
      gscScope: "search_console_property",
      gscPropertyHost: host,
      departmentSpecific: false,
      label: `Search Console property-level (${host}) · organization, not a department`,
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
    note: "Owner Search Console API. Authenticated Synchronization Verified requires HTTP 200 with OAuth or service-account auth. Do not create Google Cloud billing.",
  },
  analyticsData: {
    officialApi: true,
    freeOwnerProperty: true,
    docs: "https://developers.google.com/analytics/devguides/reporting/data/v1",
    note: "GA4 Data API for properties the Founder already owns. Same HTTP 200 auth rule.",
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
}): boolean {
  return (
    input.usedOfficialAuth &&
    input.officialApiHttpStatus === 200 &&
    input.propertyMatched === true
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

export function ga4StoredMetricsMatchCurrentMapping(
  productKey: MarketingProductKey,
  storedPropertyId: string | null | undefined,
): boolean {
  const mapped = ga4PropertyIdForProduct(productKey);
  const stored = normalizeGa4PropertyId(String(storedPropertyId || ""));
  return Boolean(mapped) && Boolean(stored) && mapped === stored;
}

export function ga4PropertyAssignedToOtherProduct(propertyId: string, productKey: MarketingProductKey): boolean {
  const id = normalizeGa4PropertyId(propertyId);
  if (!id) return false;
  return (MARKETING_PRODUCT_KEYS as readonly MarketingProductKey[]).some(
    (key) => key !== productKey && ga4PropertyIdForProduct(key) === id,
  );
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
