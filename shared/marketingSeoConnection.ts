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
  ga4PropertyId: "GA4_PROPERTY_ID",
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

/** Expected Search Console hosts per HQ product. Do not invent new domains. */
export const PRODUCT_GSC_PROPERTY_HOSTS: Record<MarketingProductKey, string[]> = {
  barbers: ["ifcdcbarbersapp.com"],
  beauty_store: ["ifcdc.org"],
  education: ["ifcdc.org"],
  ifcdc_org: ["ifcdc.org"],
};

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
  return id.length > 0 && name === id;
}
