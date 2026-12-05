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
} as const;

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
}): boolean {
  return input.usedOfficialAuth && input.officialApiHttpStatus === 200;
}

export function isMarketingProductKey(value: string): value is MarketingProductKey {
  return (MARKETING_PRODUCT_KEYS as readonly string[]).includes(value);
}
