/**
 * Isolated tests for HQ Digital Marketing & SEO Command Center.
 * Temp SQLite. No Google Cloud, no paid SEO SaaS, no production DB.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import express from "express";

const dir = mkdtempSync(path.join(tmpdir(), "marketing-seo-"));
process.env.NODE_ENV = "test";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.HQ_MARKETING_SEO_ENABLED = "";
process.env.HQ_MARKETING_SEO_MONITORING_ENABLED = "";
process.env.HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED = "";
process.env.AURA_EXECUTIVE_TASKS_ENABLED = "";
process.env.JWT_SECRET = "marketing-seo-test-secret";
process.env.MASTER_OWNER_EMAIL = "service@ifcdc.org";
delete process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET;
delete process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN;
delete process.env.GA4_CLIENT_SECRET;
delete process.env.HQ_BARBERS_SNAPSHOT_READ_TOKEN;

const {
  MARKETING_SEO_CONNECTION_STATUSES,
  connectionStatusList,
  emptyConnectionFlags,
  isAuthenticatedSynchronizationVerified,
  GOOGLE_API_INVESTIGATION,
  GOOGLE_MARKETING_ENV_NAMES,
  ga4PropertyMatches,
  gscPropertyMatchesProduct,
  GOOGLE_READONLY_SCOPES,
  GOOGLE_OAUTH_GRANT_NAMES,
  PRODUCT_GA4_PROPERTY_ENV,
  PRODUCT_GSC_PROPERTY_HOSTS,
  DEPRECATED_GLOBAL_GA4_PROPERTY_ID_ENV,
  assertReadonlyMarketingScopesOnly,
  extraGoogleMarketingScopes,
  gscRowAttribution,
  marketingRecordFreshness,
  requestedGoogleMarketingScopes,
} = await import("../shared/marketingSeoConnection.ts");
const {
  isMarketingSeoEnabled,
  isMarketingSeoMonitoringEnabled,
  marketingSeoStatusPayload,
} = await import("../server/hq/marketingSeoFlag.ts");
const { canAccessModule, canAccessRoute, hasPermission } = await import("../server/hq/enterpriseRoles.ts");
const {
  assertNoSecretLeak,
  attemptAuthenticatedSync,
  buildAuraSeoRecommendations,
  getMarketingSeoDashboard,
  listKeywords,
  markAccountRegistered,
  monitoringTick,
  probePublicDiscovery,
} = await import("../server/hq/marketingSeoEngine.ts");
const {
  resetGoogleMarketingTokenCache,
  seedGoogleMarketingTokenCache,
  googleMarketingJwtScope,
  GOOGLE_OAUTH_TOKEN_URL,
} = await import("../server/hq/googleMarketingAuth.ts");
const { JWT_SECRET } = await import("../server/config/auth");
const { default: router } = await import("../server/routes/marketingSeo.routes.ts");
const { getDb } = await import("../server/db");

const app = express();
app.use(express.json());
app.use("/api/hq/marketing/seo", router);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/api/hq/marketing/seo`;
const founderOwner = jwt.sign({ id: "owner", role: "owner", email: "service@ifcdc.org" }, JWT_SECRET);
const founder = jwt.sign({ id: "founder", role: "founder", email: "founder@ifcdc.org" }, JWT_SECRET);
const finance = jwt.sign({ id: "fin", role: "finance", email: "finance@example.test" }, JWT_SECRET);
const executive = jwt.sign({ id: "exec", role: "executive", email: "exec@example.test" }, JWT_SECRET);
const barber = jwt.sign({ id: "barber1", role: "barber", email: "barber@example.test" }, JWT_SECRET);

async function http(pathName: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${base}${pathName}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const BARBERS_SITE = "sc-domain:ifcdcbarbersapp.com";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function googleFetchMock(opts: {
  tokenStatus?: number;
  tokenBody?: unknown;
  sitesStatus?: number;
  sites?: string[];
  analyticsStatus?: number;
  analyticsRows?: Array<{ keys: string[]; clicks: number; impressions: number; position: number }>;
  ga4MetadataStatus?: number;
  ga4MetadataName?: string;
  ga4ReportStatus?: number;
  ga4Values?: string[];
  onToken?: () => void;
}) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === GOOGLE_OAUTH_TOKEN_URL) {
      opts.onToken?.();
      if ((opts.tokenStatus ?? 200) !== 200) return jsonResponse({ error: "denied" }, opts.tokenStatus);
      return jsonResponse(opts.tokenBody ?? { access_token: "test-access-token", expires_in: 3600 });
    }
    if (url.includes("/webmasters/v3/sites") && url.includes("searchAnalytics")) {
      if ((opts.analyticsStatus ?? 200) !== 200) return jsonResponse({ error: "no" }, opts.analyticsStatus);
      return jsonResponse({ rows: opts.analyticsRows ?? [] });
    }
    if (url.endsWith("/webmasters/v3/sites") || url.includes("/webmasters/v3/sites?")) {
      if ((opts.sitesStatus ?? 200) !== 200) return jsonResponse({ error: "no" }, opts.sitesStatus);
      const sites = opts.sites ?? [BARBERS_SITE];
      return jsonResponse({ siteEntry: sites.map((siteUrl) => ({ siteUrl })) });
    }
    if (url.includes("/metadata")) {
      if ((opts.ga4MetadataStatus ?? 200) !== 200) return jsonResponse({ error: "no" }, opts.ga4MetadataStatus);
      return jsonResponse({ name: opts.ga4MetadataName ?? "properties/123456789/metadata" });
    }
    if (url.includes(":runReport")) {
      if ((opts.ga4ReportStatus ?? 200) !== 200) return jsonResponse({ error: "no" }, opts.ga4ReportStatus);
      const values = (opts.ga4Values ?? ["10", "8", "22"]).map((value) => ({ value }));
      return jsonResponse({ rows: [{ metricValues: values }] });
    }
    return jsonResponse({ error: `unexpected ${url} ${init?.method || ""}` }, 500);
  };
}

function setGscOAuthEnv() {
  process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET = "test-not-a-real-secret";
  process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN = "test-refresh";
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
}

function clearGscOAuthEnv() {
  delete process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID;
  delete process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET;
  delete process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN;
  delete process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL;
  delete process.env.GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON;
}

function setGa4OAuthEnv() {
  process.env.GA4_PROPERTY_ID_BARBERS = "123456789";
  process.env.GA4_CLIENT_ID = "ga4-client-id";
  process.env.GA4_CLIENT_SECRET = "ga4-not-a-real-secret";
  process.env.GA4_REFRESH_TOKEN = "ga4-refresh";
  delete process.env.GA4_PROPERTY_ID;
}

function clearGa4OAuthEnv() {
  delete process.env.GA4_PROPERTY_ID;
  delete process.env.GA4_PROPERTY_ID_BARBERS;
  delete process.env.GA4_PROPERTY_ID_BEAUTY;
  delete process.env.GA4_PROPERTY_ID_EDUCATION;
  delete process.env.GA4_PROPERTY_ID_IFCDC_ORG;
  delete process.env.GA4_CLIENT_ID;
  delete process.env.GA4_CLIENT_SECRET;
  delete process.env.GA4_REFRESH_TOKEN;
}

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await (await getDb()).close();
  rmSync(dir, { recursive: true, force: true });
});

test("feature flag defaults false; monitoring off; not production-ready", () => {
  assert.equal(isMarketingSeoEnabled(), false);
  assert.equal(isMarketingSeoMonitoringEnabled(), false);
  const status = marketingSeoStatusPayload();
  assert.equal(status.enabled, false);
  assert.equal(status.founderPreview, true);
  assert.equal(status.productionReady, false);
  assert.equal(status.autoPublish, false);
  assert.equal(status.paidSeoSaas, false);
  assert.equal(status.googleCloudBillingCreated, false);
  assert.equal(status.flag, "HQ_MARKETING_SEO_ENABLED");
});

test("connection statuses stay distinct and never collapse", () => {
  assert.deepEqual([...MARKETING_SEO_CONNECTION_STATUSES], [
    "Account Registered",
    "Public Discovery Connected",
    "Authenticated Synchronization Verified",
  ]);
  assert.deepEqual(connectionStatusList(emptyConnectionFlags()), []);
  assert.deepEqual(
    connectionStatusList({
      accountRegistered: true,
      publicDiscoveryConnected: false,
      authenticatedSynchronizationVerified: false,
    }),
    ["Account Registered"],
  );
  const bothPublic = connectionStatusList({
    accountRegistered: true,
    publicDiscoveryConnected: true,
    authenticatedSynchronizationVerified: false,
  });
  assert.equal(bothPublic.includes("Authenticated Synchronization Verified"), false);
  assert.equal(
    isAuthenticatedSynchronizationVerified({ officialApiHttpStatus: 200, usedOfficialAuth: false }),
    false,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({ officialApiHttpStatus: 403, usedOfficialAuth: true }),
    false,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({ officialApiHttpStatus: 200, usedOfficialAuth: true }),
    false,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: 200,
      usedOfficialAuth: true,
      propertyMatched: true,
    }),
    true,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: 200,
      usedOfficialAuth: true,
      propertyMatched: false,
    }),
    false,
  );
  assert.equal(gscPropertyMatchesProduct("sc-domain:ifcdcbarbersapp.com", "barbers"), true);
  assert.equal(gscPropertyMatchesProduct("https://ifcdc.org/", "barbers"), false);
  assert.equal(ga4PropertyMatches("123456789", "properties/123456789/metadata"), true);
  assert.equal(ga4PropertyMatches("123456789", "properties/999/metadata"), false);
  assert.equal(ga4PropertyMatches("123456789", ""), false);
  assert.equal(GOOGLE_READONLY_SCOPES.gsc, "https://www.googleapis.com/auth/webmasters.readonly");
  assert.equal(GOOGLE_READONLY_SCOPES.ga4, "https://www.googleapis.com/auth/analytics.readonly");
  assert.equal(PRODUCT_GA4_PROPERTY_ENV.barbers, "GA4_PROPERTY_ID_BARBERS");
  assert.equal(PRODUCT_GA4_PROPERTY_ENV.education, "GA4_PROPERTY_ID_EDUCATION");
  assert.equal(PRODUCT_GA4_PROPERTY_ENV.beauty_store, "GA4_PROPERTY_ID_BEAUTY");
  assert.equal(PRODUCT_GA4_PROPERTY_ENV.ifcdc_org, "GA4_PROPERTY_ID_IFCDC_ORG");
  assert.equal(DEPRECATED_GLOBAL_GA4_PROPERTY_ID_ENV, "GA4_PROPERTY_ID");
  assert.equal(PRODUCT_GSC_PROPERTY_HOSTS.barbers[0], "ifcdcbarbersapp.com");
  assert.deepEqual(PRODUCT_GSC_PROPERTY_HOSTS.education, []);
  assert.deepEqual(PRODUCT_GSC_PROPERTY_HOSTS.beauty_store, []);
  assert.equal(gscRowAttribution("barbers").departmentSpecific, false);
  assert.match(gscRowAttribution("barbers").label, /Search Console property-level \(ifcdcbarbersapp.com\)/);
  assert.equal(GOOGLE_OAUTH_GRANT_NAMES.gsc.oauthConsentName, "View Search Console data for your verified sites");
  assert.equal(GOOGLE_OAUTH_GRANT_NAMES.ga4.oauthConsentName, "See and download your Google Analytics data");
});

test("unauthenticated HTTP is 401", async () => {
  const unauth = await http("/status");
  assert.equal(unauth.status, 401);
  const dash = await http("/dashboard");
  assert.equal(dash.status, 401);
});

test("flag off: Founder preview dashboard; other roles denied; connections disconnected", async () => {
  process.env.HQ_MARKETING_SEO_ENABLED = "";
  assert.equal(hasPermission("founder", "hq.marketing"), true);
  assert.equal(hasPermission("owner", "hq.marketing"), true);
  assert.equal(hasPermission("finance", "hq.marketing"), false);
  assert.equal(hasPermission("executive", "hq.marketing"), false);
  assert.equal(canAccessModule("finance", "marketing"), false);
  assert.equal(canAccessModule("executive", "marketing"), false);
  assert.equal(canAccessRoute("barber", "/hq/marketing/seo"), false);
  assert.equal(canAccessRoute("founder", "/hq/marketing/seo"), true);
  assert.equal(canAccessRoute("owner", "/hq/marketing/seo"), true);

  const financeDash = await http("/dashboard", { token: finance });
  assert.equal(financeDash.status, 403);
  const executiveDash = await http("/dashboard", { token: executive });
  assert.equal(executiveDash.status, 403);
  const barberDash = await http("/dashboard", { token: barber });
  assert.ok(barberDash.status === 403 || barberDash.status === 401);

  const founderRoleDash = await http("/dashboard", { token: founder });
  assert.equal(founderRoleDash.status, 200);

  const founderDash = await http("/dashboard", { token: founderOwner });
  assert.equal(founderDash.status, 200);
  assert.equal(founderDash.json.enabled, false);
  assert.equal(founderDash.json.founderPreview, true);
  assert.equal(founderDash.json.productKey, "barbers");
  assert.deepEqual(founderDash.json.connections.gsc.statuses, []);
  assert.equal(founderDash.json.connections.gsc.flags.authenticatedSynchronizationVerified, false);
  assert.equal(founderDash.json.keywords[0].position, "Unknown");
  assert.equal(founderDash.json.keywords[0].departmentSpecific, false);
  assert.match(String(founderDash.json.keywords[0].gscLabel), /Search Console property-level/);
  assert.equal(founderDash.json.ga4Report.sessions, "Unknown");
  assert.equal(founderDash.json.ga4Report.users, "Unknown");
  assert.equal(founderDash.json.ga4Report.pageViews, "Unknown");
  assert.equal(founderDash.json.googleApis.appleAppStoreAnalytics.officialFreeApi, "UNVERIFIED");
  assert.equal(assertNoSecretLeak(founderDash.json), true);
  assert.equal(JSON.stringify(founderDash.json).includes("GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET"), true);
  assert.equal(JSON.stringify(founderDash.json).includes(process.env.JWT_SECRET || "nope"), false);
});

test("Account Registered does not imply Authenticated Synchronization Verified", async () => {
  const result = await markAccountRegistered({
    productKey: "barbers",
    provider: "gsc",
    registered: true,
    actor: "service@ifcdc.org",
  });
  assert.equal(result.ok, true);
  assert.equal(result.connection.flags.accountRegistered, true);
  assert.equal(result.connection.flags.authenticatedSynchronizationVerified, false);
  assert.deepEqual(result.connection.statuses, ["Account Registered"]);
});

test("authenticated sync without credentials stays unverified and does not invent Google secrets", async () => {
  const result = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc" });
  assert.equal(result.verified, false);
  assert.equal(result.usedOfficialAuth, false);
  assert.equal(result.officialApiHttpStatus, null);
  const dash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(dash.connections.gsc.flags.authenticatedSynchronizationVerified, false);
  assert.equal(assertNoSecretLeak(dash), true);
});

test("authenticated sync HTTP 200 with env material sets verified; 401/403 does not", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  const denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ sitesStatus: 401 }),
  });
  assert.equal(denied.verified, false);
  assert.equal(denied.officialApiHttpStatus, 401);
  assert.equal(assertNoSecretLeak(denied), true);
  resetGoogleMarketingTokenCache();
  const ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 4, impressions: 40, position: 2.1 }],
    }),
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.officialApiHttpStatus, 200);
  assert.equal(ok.propertyMatched, true);
  assert.equal(assertNoSecretLeak(ok), true);
  const keywords = await listKeywords("barbers");
  assert.equal(keywords[0].query, "IFCDC Barbers");
  assert.equal(keywords[0].clicks, "4");
  assert.equal(keywords[0].source, "gsc_search_analytics");
  assert.equal(keywords[0].departmentSpecific, false);
  assert.equal(keywords[0].gscPropertyHost, "ifcdcbarbersapp.com");
  assert.match(keywords[0].gscLabel, /barbers product only/);
  setGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
  const ga4Denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4MetadataStatus: 403 }),
  });
  assert.equal(ga4Denied.verified, false);
  assert.equal(ga4Denied.officialApiHttpStatus, 403);
  resetGoogleMarketingTokenCache();
  const ga4Ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(ga4Ok.verified, true);
  assert.equal(ga4Ok.officialApiHttpStatus, 200);
  const dash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(dash.ga4Report.sessions, "10");
  assert.equal(dash.ga4Report.users, "8");
  assert.equal(dash.ga4Report.pageViews, "22");
  assert.equal(dash.ga4Report.stale, false);
  assert.ok(dash.ga4Report.syncedAt);
  assert.equal(assertNoSecretLeak(dash), true);
  clearGscOAuthEnv();
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("token refresh is cached then refreshed before expiry; API payloads omit tokens", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  let tokenCalls = 0;
  const fetchImpl = googleFetchMock({
    onToken: () => {
      tokenCalls += 1;
    },
  });
  const first = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc", fetchImpl });
  assert.equal(first.verified, true);
  assert.equal(first.tokenRefreshed, true);
  assert.equal(tokenCalls, 1);
  const second = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc", fetchImpl });
  assert.equal(second.verified, true);
  assert.equal(second.tokenRefreshed, false);
  assert.equal(tokenCalls, 1);
  seedGoogleMarketingTokenCache({
    provider: "gsc",
    source: "oauth",
    token: "stale-access-token",
    expiresAt: Date.now() + 10_000,
  });
  const third = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc", fetchImpl });
  assert.equal(third.verified, true);
  assert.equal(third.tokenRefreshed, true);
  assert.equal(tokenCalls, 2);
  assert.equal(assertNoSecretLeak(first), true);
  assert.equal(JSON.stringify(first).includes("test-access-token"), false);
  assert.equal(JSON.stringify(first).includes("test-refresh"), false);
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("property mismatch stays unverified even on HTTP 200", async () => {
  setGscOAuthEnv();
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = "https://ifcdc.org/";
  resetGoogleMarketingTokenCache();
  const mismatch = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ sites: ["https://ifcdc.org/"] }),
  });
  assert.equal(mismatch.verified, false);
  assert.equal(mismatch.propertyMatched, false);
  assert.equal(mismatch.officialApiHttpStatus, 200);
  assert.match(String(mismatch.reason), /property_mismatch/);
  setGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
  const ga4Mismatch = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4MetadataName: "properties/999999/metadata" }),
  });
  assert.equal(ga4Mismatch.verified, false);
  assert.equal(ga4Mismatch.propertyMatched, false);
  assert.equal(ga4Mismatch.officialApiHttpStatus, 200);
  const ga4MissingIdentity = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4MetadataName: "" }),
  });
  assert.equal(ga4MissingIdentity.verified, false);
  assert.equal(ga4MissingIdentity.propertyMatched, false);
  const dash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(dash.connections.gsc.flags.authenticatedSynchronizationVerified, false);
  assert.equal(dash.ga4Report.sessions, "Unknown");
  clearGscOAuthEnv();
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("tenant isolation: barbers keyword rows do not leak into education", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  const barbersSync = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 1, impressions: 9, position: 3 }],
    }),
  });
  assert.equal(barbersSync.verified, true);
  const barbers = await listKeywords("barbers");
  assert.equal(Array.isArray(barbers), true);
  assert.ok(barbers.some((row) => row.query === "IFCDC Barbers"));
  assert.equal(barbers.some((row) => /education/i.test(row.query)), false);

  const education = await listKeywords("education");
  assert.equal(Array.isArray(education), true);
  assert.equal(education.some((row) => row.query === "IFCDC Barbers"), false);
  assert.ok(education.every((row) => row.source === "not_connected"));
  assert.ok(education.some((row) => row.query === "IFCDC Education"));

  const educationDash = await getMarketingSeoDashboard({ productKey: "education", role: "founder" });
  const educationQueries = (educationDash.keywords as Array<{ query: string; source: string; departmentSpecific?: boolean }>).map((row) => row.query);
  assert.equal(educationQueries.includes("IFCDC Barbers"), false);
  assert.equal(educationDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);
  assert.ok(
    (educationDash.keywords as Array<{ source: string }>).every((row) => row.source === "not_connected"),
  );
  assert.ok(
    (educationDash.keywords as Array<{ departmentSpecific?: boolean }>).every((row) => row.departmentSpecific === false),
  );
  assert.match(String(educationDash.gscAttribution?.label), /not department performance/);

  const barbersDash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(barbersDash.connections.gsc.flags.authenticatedSynchronizationVerified, true);
  assert.ok((barbersDash.keywords as Array<{ query: string }>).some((row) => row.query === "IFCDC Barbers"));
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("GA4 property map is per product; barbers rows never appear on education", async () => {
  setGa4OAuthEnv();
  process.env.GA4_PROPERTY_ID_EDUCATION = "222222222";
  process.env.GA4_PROPERTY_ID = "123456789";
  resetGoogleMarketingTokenCache();
  const barbersOk = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4Values: ["10", "8", "22"] }),
  });
  assert.equal(barbersOk.verified, true);
  const barbersDash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(barbersDash.ga4Report.sessions, "10");
  assert.equal(barbersDash.ga4PropertyMap.barbers, "123456789");
  assert.equal(barbersDash.ga4PropertyMap.education, "222222222");

  const educationMissingSync = await attemptAuthenticatedSync({
    productKey: "education",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4MetadataName: "properties/123456789/metadata", ga4Values: ["10", "8", "22"] }),
  });
  assert.equal(educationMissingSync.verified, false);
  assert.equal(educationMissingSync.propertyMatched, false);

  const educationCross = await attemptAuthenticatedSync({
    productKey: "education",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4MetadataName: "properties/123456789/metadata", ga4Values: ["10", "8", "22"] }),
  });
  assert.equal(educationCross.verified, false);

  const educationDash = await getMarketingSeoDashboard({ productKey: "education", role: "founder" });
  assert.equal(educationDash.ga4Report.sessions, "Unknown");
  assert.equal(educationDash.connections.ga4.flags.authenticatedSynchronizationVerified, false);
  assert.notEqual(educationDash.ga4Report.sessions, barbersDash.ga4Report.sessions);

  delete process.env.GA4_PROPERTY_ID_EDUCATION;
  const educationNoEnv = await attemptAuthenticatedSync({
    productKey: "education",
    provider: "ga4",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(educationNoEnv.verified, false);
  assert.match(String(educationNoEnv.reason), /missing_property|property_mismatch/);
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("education and beauty GSC cannot inherit barbers property queries as department performance", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  const barbersOk = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 9, impressions: 90, position: 1.2 }],
    }),
  });
  assert.equal(barbersOk.verified, true);
  const educationSync = await attemptAuthenticatedSync({
    productKey: "education",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      sites: [BARBERS_SITE, "https://ifcdc.org/"],
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 9, impressions: 90, position: 1.2 }],
    }),
  });
  assert.equal(educationSync.verified, false);
  assert.equal(educationSync.propertyMatched, false);
  assert.match(String(educationSync.reason), /no_product_gsc_property|property_mismatch/);
  const beautySync = await attemptAuthenticatedSync({
    productKey: "beauty_store",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      sites: [BARBERS_SITE, "https://ifcdc.org/"],
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 9, impressions: 90, position: 1.2 }],
    }),
  });
  assert.equal(beautySync.verified, false);
  const educationDash = await getMarketingSeoDashboard({ productKey: "education", role: "founder" });
  const beautyDash = await getMarketingSeoDashboard({ productKey: "beauty_store", role: "founder" });
  assert.equal(educationDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);
  assert.equal(beautyDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);
  assert.equal(
    (educationDash.keywords as Array<{ query: string }>).some((row) => row.query === "IFCDC Barbers"),
    false,
  );
  assert.equal(
    (beautyDash.keywords as Array<{ query: string }>).some((row) => row.query === "IFCDC Barbers"),
    false,
  );
  const barbersDash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(barbersDash.gscAttribution.departmentSpecific, false);
  assert.match(String(barbersDash.gscAttribution.label), /ifcdcbarbersapp.com/);
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("removing GA4_PROPERTY_ID_BARBERS invalidates stored verified metrics", async () => {
  setGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
  const ga4Ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4Values: ["44", "21", "80"] }),
  });
  assert.equal(ga4Ok.verified, true);
  const live = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(live.ga4Report.sessions, "44");
  assert.equal(live.ga4Report.verificationState, "verified");
  assert.equal(live.connections.ga4.flags.authenticatedSynchronizationVerified, true);

  delete process.env.GA4_PROPERTY_ID_BARBERS;
  process.env.GA4_PROPERTY_ID = "123456789";
  const afterRemove = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(afterRemove.connections.ga4.flags.authenticatedSynchronizationVerified, false);
  assert.equal(afterRemove.ga4Report.sessions, "Unknown");
  assert.equal(afterRemove.ga4Report.users, "Unknown");
  assert.equal(afterRemove.ga4Report.pageViews, "Unknown");
  assert.equal(afterRemove.ga4Report.verificationState, "stale-unverified");
  assert.notEqual(afterRemove.ga4Report.source, "ga4");

  process.env.GA4_PROPERTY_ID_BARBERS = "999999999";
  const afterChange = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(afterChange.connections.ga4.flags.authenticatedSynchronizationVerified, false);
  assert.equal(afterChange.ga4Report.sessions, "Unknown");
  assert.equal(afterChange.ga4Report.verificationState, "stale-unverified");
  const db = await getDb();
  const stored = await db.get<{ sessions: string }>(
    "SELECT sessions FROM hq_marketing_seo_ga4_metrics WHERE product_key = ?",
    "barbers",
  );
  assert.equal(stored?.sessions, "44");
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("OAuth and SA JWT request only webmasters.readonly and analytics.readonly", () => {
  assert.deepEqual(requestedGoogleMarketingScopes(), [
    "https://www.googleapis.com/auth/webmasters.readonly",
    "https://www.googleapis.com/auth/analytics.readonly",
  ]);
  assert.deepEqual(assertReadonlyMarketingScopesOnly(GOOGLE_READONLY_SCOPES.gsc), [
    GOOGLE_READONLY_SCOPES.gsc,
  ]);
  assert.deepEqual(
    assertReadonlyMarketingScopesOnly(`${GOOGLE_READONLY_SCOPES.gsc} ${GOOGLE_READONLY_SCOPES.ga4}`),
    [...requestedGoogleMarketingScopes()],
  );
  assert.equal(googleMarketingJwtScope("gsc"), GOOGLE_READONLY_SCOPES.gsc);
  assert.equal(googleMarketingJwtScope("ga4"), GOOGLE_READONLY_SCOPES.ga4);
  assert.throws(
    () => assertReadonlyMarketingScopesOnly("https://www.googleapis.com/auth/webmasters"),
    /write Google marketing scopes|extra Google marketing scopes/,
  );
  assert.throws(
    () => assertReadonlyMarketingScopesOnly("https://www.googleapis.com/auth/analytics"),
    /write Google marketing scopes|extra Google marketing scopes/,
  );
  assert.throws(
    () =>
      assertReadonlyMarketingScopesOnly(
        `${GOOGLE_READONLY_SCOPES.gsc} https://www.googleapis.com/auth/indexing`,
      ),
    /extra Google marketing scopes requested/,
  );
  assert.deepEqual(extraGoogleMarketingScopes("https://www.googleapis.com/auth/webmasters"), [
    "https://www.googleapis.com/auth/webmasters",
  ]);
  const auth = readFileSync(fileURLToPath(new URL("../server/hq/googleMarketingAuth.ts", import.meta.url)), "utf8");
  const scopeHits = [...auth.matchAll(/https:\/\/www\.googleapis\.com\/auth\/[A-Za-z.]+/g)].map((m) => m[0]);
  for (const scope of scopeHits) {
    assert.ok(
      scope === GOOGLE_READONLY_SCOPES.gsc || scope === GOOGLE_READONLY_SCOPES.ga4,
      `unexpected scope in googleMarketingAuth.ts: ${scope}`,
    );
  }
});

test("stale keyword and GA4 records keep asOf/syncedAt flags and are not deleted", async () => {
  setGscOAuthEnv();
  setGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
  const gscOk = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 2, impressions: 11, position: 4 }],
    }),
  });
  assert.equal(gscOk.verified, true);
  const ga4Ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(ga4Ok.verified, true);
  const db = await getDb();
  const old = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  await db.run("UPDATE hq_marketing_seo_keywords SET updated_at = ? WHERE product_key = ?", old, "barbers");
  await db.run("UPDATE hq_marketing_seo_ga4_metrics SET updated_at = ? WHERE product_key = ?", old, "barbers");
  const keywords = await listKeywords("barbers");
  assert.ok(keywords.some((row) => row.query === "IFCDC Barbers" && row.stale === true && row.asOf === old && row.syncedAt === old));
  const dash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(dash.ga4Report.stale, true);
  assert.equal(dash.ga4Report.asOf, old);
  assert.equal(dash.ga4Report.sessions, "10");
  const remaining = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM hq_marketing_seo_keywords WHERE product_key = ?",
    "barbers",
  );
  assert.ok((remaining?.c ?? 0) > 0);
  assert.equal(marketingRecordFreshness(old).stale, true);
  clearGscOAuthEnv();
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("public discovery uses public HTTP 200 only", async () => {
  const result = await probePublicDiscovery({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: async () => new Response("ok", { status: 200 }),
  });
  assert.equal(result.publicDiscoveryConnected, true);
  const dash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(dash.connections.gsc.flags.publicDiscoveryConnected, true);
  assert.ok(dash.connections.gsc.statuses.includes("Public Discovery Connected"));
});

test("monitoring flag off does not notify", () => {
  let called = 0;
  const result = monitoringTick(() => {
    called += 1;
  });
  assert.equal(result.ran, false);
  assert.equal(called, 0);
  assert.match(String(result.reason), /HQ_MARKETING_SEO_MONITORING_ENABLED/);
});

test("AURA recommendations read stored data and never auto-publish", () => {
  const recs = buildAuraSeoRecommendations({
    productKey: "barbers",
    gscVerified: false,
    keywords: [{ query: "IFCDC Barbers", position: "Unknown" }],
  });
  assert.ok(recs.some((r) => /do not claim #1/i.test(r)));
  assert.ok(recs.some((r) => /does not publish/i.test(r)));
});

test("Founder sitemap submit with indexing flag off does not call Google", async () => {
  const denied = await http("/sitemaps/submit", {
    token: finance,
    method: "POST",
    body: { productKey: "barbers", loc: "https://ifcdc.org/", confirm: true },
  });
  assert.equal(denied.status, 403);
  const submit = await http("/sitemaps/submit", {
    token: founderOwner,
    method: "POST",
    body: { productKey: "barbers", loc: "https://ifcdc.org/", confirm: true },
  });
  assert.equal(submit.status, 200);
  assert.equal(submit.json.submitted, false);
  assert.match(String(submit.json.reason), /HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED/);
});

test("route, flag, env names, and render.yaml stay freeze-safe", () => {
  const appSrc = readFileSync(fileURLToPath(new URL("../client/src/App.tsx", import.meta.url)), "utf8");
  assert.match(appSrc, /\/hq\/marketing\/seo/);
  const nav = readFileSync(fileURLToPath(new URL("../client/src/config/hqNavigation.ts", import.meta.url)), "utf8");
  assert.match(nav, /\/hq\/marketing\/seo/);
  const page = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/MarketingSeoCommandCenterPage.tsx", import.meta.url)), "utf8");
  assert.match(page, /Account Registered/);
  assert.match(page, /Public Discovery Connected/);
  assert.match(page, /Authenticated Synchronization Verified/);
  assert.match(page, /HQ_MARKETING_SEO_ENABLED remains false/);
  assert.match(page, /hq-marketing-seo-toolbar/);
  assert.match(page, /GA4 mapping is explicit/);
  assert.match(page, /GA4_PROPERTY_ID_BARBERS/);
  assert.match(page, /Search Console property-level/);
  assert.match(page, />Stale</);
  assert.match(page, /asOf/);
  assert.match(page, /syncedAt/);
  const css = readFileSync(fileURLToPath(new URL("../client/src/styles/hq.css", import.meta.url)), "utf8");
  assert.match(css, /hq-marketing-seo-toolbar/);
  assert.match(css, /@media \(max-width: 768px\) \{[\s\S]*hq-marketing-seo-toolbar/);
  assert.match(css, /@media \(min-width: 769px\) \{[\s\S]*hq-marketing-seo-toolbar/);
  const renderYaml = readFileSync(fileURLToPath(new URL("../render.yaml", import.meta.url)), "utf8");
  assert.equal(renderYaml.includes("HQ_MARKETING_SEO_ENABLED"), false);
  assert.match(renderYaml, /AURA_EXECUTIVE_TASKS_ENABLED/);
  assert.match(renderYaml, /value: "false"/);
  assert.equal(GOOGLE_MARKETING_ENV_NAMES.gscClientSecret, "GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET");
  assert.equal(GOOGLE_API_INVESTIGATION.searchConsole.officialApi, true);
  assert.equal(GOOGLE_API_INVESTIGATION.appleAppStoreAnalytics.officialFreeApi, "UNVERIFIED");
  const engine = readFileSync(fileURLToPath(new URL("../server/hq/marketingSeoEngine.ts", import.meta.url)), "utf8");
  assert.equal(/AIzaSy|sk_live_|ya29\.[A-Za-z0-9_-]{10,}/.test(engine), false);
  assert.equal(/Authorization:\s*["'`]Bearer env-only/.test(engine), false);
  assert.match(engine, /Authorization: `Bearer \$\{/);
  assert.equal(engine.includes("process.env.GA4_PROPERTY_ID"), false);
  assert.match(engine, /ga4PropertyIdForProduct/);
  assert.match(engine, /stale-unverified/);
  assert.match(engine, /marketingRecordFreshness/);
  const auth = readFileSync(fileURLToPath(new URL("../server/hq/googleMarketingAuth.ts", import.meta.url)), "utf8");
  assert.match(auth, /grant_type/);
  assert.match(auth, /refresh_token/);
  assert.match(auth, /GOOGLE_READONLY_SCOPES/);
  assert.match(auth, /assertReadonlyMarketingScopesOnly/);
  assert.equal(/googleapis\.com\/auth\/webmasters(?!\.readonly)/.test(auth), false);
  assert.equal(/googleapis\.com\/auth\/analytics(?!\.readonly)/.test(auth), false);
  const walkthrough = readFileSync(
    fileURLToPath(new URL("../Documents/products/IFCDC-MARKETING-SEO-GSC-GA4-FOUNDER-WALKTHROUGH.md", import.meta.url)),
    "utf8",
  );
  assert.match(walkthrough, /GA4_PROPERTY_ID_BARBERS/);
  assert.match(walkthrough, /GA4_PROPERTY_ID_BEAUTY/);
  assert.match(walkthrough, /GA4_PROPERTY_ID_EDUCATION/);
  assert.match(walkthrough, /GA4_PROPERTY_ID_IFCDC_ORG/);
  assert.match(walkthrough, /deprecated and ignored/);
  assert.match(walkthrough, /View Search Console data for your verified sites/);
  assert.match(walkthrough, /See and download your Google Analytics data/);
  assert.match(walkthrough, /Barbers-first authenticated integration/);
  assert.match(walkthrough, /stale-unverified/);
  assert.equal(GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdBarbers, "GA4_PROPERTY_ID_BARBERS");
  assert.equal("ga4PropertyId" in GOOGLE_MARKETING_ENV_NAMES, false);
});

test("sync POST is Founder-gated; 403 for non-founder; 401 unauth", async () => {
  const unauth = await http("/connections/sync", { method: "POST", body: { provider: "gsc", productKey: "barbers" } });
  assert.equal(unauth.status, 401);
  const financeSync = await http("/connections/sync", {
    token: finance,
    method: "POST",
    body: { provider: "gsc", productKey: "barbers" },
  });
  assert.equal(financeSync.status, 403);
  const founderSync = await http("/connections/sync", {
    token: founderOwner,
    method: "POST",
    body: { provider: "gsc", productKey: "barbers" },
  });
  assert.equal(founderSync.status, 200);
  assert.equal(founderSync.json.verified, false);
  assert.equal(assertNoSecretLeak(founderSync.json), true);
});
