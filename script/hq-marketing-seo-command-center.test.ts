/**
 * Isolated tests for HQ Digital Marketing & SEO Command Center.
 * Temp SQLite. No Google Cloud, no paid SEO SaaS, no production DB.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync as generateKeyPair } from "node:crypto";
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
  GOOGLE_READONLY_SCOPES,
  PRODUCT_GA4_PROPERTY_ENV,
  PRODUCT_GSC_PROPERTY_HOSTS,
  ga4PropertyIdForProduct,
  ga4PropertyMatches,
  ga4StoredMetricsMatchCurrentMapping,
  gscPropertyMatchesProduct,
  marketingRecordFreshness,
  BARBERS_GA4_PROPERTY_ID,
  BARBERS_GSC_SITE_URL,
  AURA_MARKETING_SERVICE_ACCOUNT_EMAIL,
  AURA_MARKETING_GCP_PROJECT_ID,
  AURA_MARKETING_GCP_PROJECT_NUMBER,
  AURA_MARKETING_WIF_POOL_ID,
  AURA_MARKETING_WIF_PROVIDER_ID,
  AURA_MARKETING_WIF_PROVIDER_RESOURCE,
  AURA_MARKETING_WIF_PROVIDER_RESOURCE_SUFFIX,
  RENDER_OIDC_ISSUER_TEMPLATE,
  RENDER_OIDC_ISSUER_FOUNDER_TRANSCRIBED,
  RENDER_WORKSPACE_ID_IN_REPO,
  RENDER_WORKSPACE_ID_FOUNDER_TRANSCRIBED,
  RENDER_HQ_SERVICE_ID_FOUNDER_TRANSCRIBED,
  RENDER_METADATA_VERIFICATION,
  auraMarketingImpersonationUrl,
  impersonationUrlTargetsAuraMarketingSa,
  isOfficialGoogleAnalyticsDataHttpsUrl,
  isOfficialGoogleIamCredentialsHttpsUrl,
  isOfficialGoogleOAuthTokenHttpsUrl,
  isOfficialGoogleSearchConsoleHttpsUrl,
  isOfficialGoogleStsHttpsUrl,
  officialGa4RunReportUrl,
  officialGscSearchAnalyticsQueryUrl,
  wifProviderMatchesAuraMarketing,
  assertReadonlyMarketingScopesOnly,
  extraGoogleMarketingScopes,
  requestedGoogleMarketingScopes,
} = await import("../shared/marketingSeoConnection.ts");
const {
  GOOGLE_OAUTH_TOKEN_URL,
  GOOGLE_STS_TOKEN_URL,
  googleMarketingJwtScope,
  resetGoogleMarketingTokenCache,
  seedGoogleMarketingTokenCache,
} = await import("../server/hq/googleMarketingAuth.ts");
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

const BARBERS_SITE = BARBERS_GSC_SITE_URL;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function googleFetchMock(opts: {
  tokenStatus?: number;
  tokenBody?: unknown;
  stsStatus?: number;
  impersonateStatus?: number;
  sitesStatus?: number;
  sites?: string[];
  analyticsStatus?: number;
  analyticsRows?: Array<{ keys: string[]; clicks: number; impressions: number; position: number; ctr?: number }>;
  ga4MetadataStatus?: number;
  ga4MetadataName?: string;
  ga4ReportStatus?: number;
  ga4Values?: string[];
  onToken?: () => void;
} = {}) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === GOOGLE_OAUTH_TOKEN_URL || url === GOOGLE_STS_TOKEN_URL) {
      opts.onToken?.();
      if ((opts.tokenStatus ?? opts.stsStatus ?? 200) !== 200) {
        return jsonResponse({ error: "denied" }, opts.tokenStatus ?? opts.stsStatus ?? 401);
      }
      return jsonResponse(opts.tokenBody ?? { access_token: "test-access-token", expires_in: 3600 });
    }
    if (url === auraMarketingImpersonationUrl()) {
      opts.onToken?.();
      if ((opts.impersonateStatus ?? 200) !== 200) {
        return jsonResponse({ error: "denied" }, opts.impersonateStatus);
      }
      return jsonResponse({ accessToken: "test-wif-access-token", expireTime: new Date(Date.now() + 3600_000).toISOString() });
    }
    if (url.includes("searchAnalytics")) {
      if ((opts.analyticsStatus ?? 200) !== 200) return jsonResponse({ error: "no" }, opts.analyticsStatus);
      return jsonResponse({
        rows: opts.analyticsRows ?? [
          { keys: ["IFCDC Barbers"], clicks: 4, impressions: 40, position: 2.1, ctr: 0.1 },
        ],
      });
    }
    if (url.endsWith("/webmasters/v3/sites") || url.includes("/webmasters/v3/sites?")) {
      if ((opts.sitesStatus ?? 200) !== 200) return jsonResponse({ error: "no" }, opts.sitesStatus);
      const sites = opts.sites ?? [BARBERS_SITE];
      return jsonResponse({ siteEntry: sites.map((siteUrl) => ({ siteUrl })) });
    }
    if (url.includes("/metadata")) {
      if ((opts.ga4MetadataStatus ?? 200) !== 200) return jsonResponse({ error: "no" }, opts.ga4MetadataStatus);
      return jsonResponse({
        name: opts.ga4MetadataName ?? `properties/${process.env.GA4_PROPERTY_ID_BARBERS || BARBERS_GA4_PROPERTY_ID}/metadata`,
      });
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
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.GCP_WORKLOAD_IDENTITY_PROVIDER;
  delete process.env.GCP_SERVICE_ACCOUNT_EMAIL;
}

function setGa4OAuthEnv() {
  process.env.GA4_PROPERTY_ID_BARBERS = BARBERS_GA4_PROPERTY_ID;
  process.env.GA4_CLIENT_ID = "ga4-client-id";
  process.env.GA4_CLIENT_SECRET = "ga4-not-a-real-secret";
  process.env.GA4_REFRESH_TOKEN = "ga4-refresh";
  delete process.env.GA4_PROPERTY_ID;
}

function clearGa4OAuthEnv() {
  delete process.env.GA4_PROPERTY_ID;
  delete process.env.GA4_PROPERTY_ID_BARBERS;
  delete process.env.GA4_CLIENT_ID;
  delete process.env.GA4_CLIENT_SECRET;
  delete process.env.GA4_REFRESH_TOKEN;
}

function testServiceAccountJson() {
  const { privateKey } = generateKeyPair("rsa", { modulusLength: 2048 });
  return JSON.stringify({
    client_email: AURA_MARKETING_SERVICE_ACCOUNT_EMAIL,
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  });
}

function writeRenderWifAdc(opts: {
  audience?: string;
  tokenUrl?: string;
  impersonationUrl?: string;
} = {}) {
  const tmp = mkdtempSync(path.join(tmpdir(), "wif-"));
  const tokenFile = path.join(tmp, "oidc");
  const credFile = path.join(tmp, "adc.json");
  writeFileSync(tokenFile, "render-oidc-token", "utf8");
  const audience = opts.audience ?? `//iam.googleapis.com/${AURA_MARKETING_WIF_PROVIDER_RESOURCE}`;
  writeFileSync(
    credFile,
    JSON.stringify({
      type: "external_account",
      audience,
      subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
      token_url: opts.tokenUrl ?? GOOGLE_STS_TOKEN_URL,
      service_account_impersonation_url: opts.impersonationUrl ?? auraMarketingImpersonationUrl(),
      credential_source: { file: tokenFile },
    }),
    "utf8",
  );
  return { tmp, credFile, audience };
}

function recordingFetch(inner: typeof fetch) {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    urls.push(String(input));
    return inner(input, init);
  };
  return { fetchImpl, urls };
}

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
    false,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: 200,
      usedOfficialAuth: true,
      propertyMatched: true,
      reason: "http_200",
    }),
    true,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: 200,
      usedOfficialAuth: true,
      propertyMatched: true,
      reason: "unofficial_endpoint",
    }),
    false,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: 200,
      usedOfficialAuth: true,
      propertyMatched: true,
      reason: "wif_redirect_rejected",
    }),
    false,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: 200,
      usedOfficialAuth: true,
      propertyMatched: false,
      reason: "property_mismatch",
    }),
    false,
  );
  assert.equal(
    isAuthenticatedSynchronizationVerified({
      officialApiHttpStatus: 401,
      usedOfficialAuth: true,
      propertyMatched: true,
      reason: "http_denied",
    }),
    false,
  );
  assert.equal(gscPropertyMatchesProduct("sc-domain:ifcdcbarbersapp.com", "barbers"), true);
  assert.equal(gscPropertyMatchesProduct("https://ifcdcbarbersapp.com/", "barbers"), false);
  assert.equal(gscPropertyMatchesProduct("https://ifcdc.org/", "barbers"), false);
  assert.equal(isOfficialGoogleStsHttpsUrl(GOOGLE_STS_TOKEN_URL), true);
  assert.equal(isOfficialGoogleStsHttpsUrl("https://sts.googleapis.com:443/v1/token"), true);
  assert.equal(isOfficialGoogleStsHttpsUrl("https://sts.googleapis.com:8443/v1/token"), false);
  assert.equal(isOfficialGoogleOAuthTokenHttpsUrl(GOOGLE_OAUTH_TOKEN_URL), true);
  assert.equal(
    isOfficialGoogleSearchConsoleHttpsUrl(officialGscSearchAnalyticsQueryUrl("sc-domain:ifcdcbarbersapp.com")),
    true,
  );
  assert.equal(isOfficialGoogleAnalyticsDataHttpsUrl(officialGa4RunReportUrl(BARBERS_GA4_PROPERTY_ID)), true);
  assert.equal(ga4PropertyMatches(BARBERS_GA4_PROPERTY_ID, `properties/${BARBERS_GA4_PROPERTY_ID}/metadata`), true);
  assert.equal(PRODUCT_GA4_PROPERTY_ENV.barbers, "GA4_PROPERTY_ID_BARBERS");
  assert.equal(PRODUCT_GA4_PROPERTY_ENV.education, null);
  assert.equal(PRODUCT_GSC_PROPERTY_HOSTS.barbers[0], "ifcdcbarbersapp.com");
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

test("authenticated sync HTTP 200 with env material sets verified; non-200 does not", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  const denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ tokenStatus: 401 }),
  });
  assert.equal(denied.verified, false);
  assert.equal(denied.officialApiHttpStatus, 401);
  resetGoogleMarketingTokenCache();
  const ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.officialApiHttpStatus, 200);
  assert.equal(ok.propertyMatched, true);
  assert.equal(ok.reason, "http_200");
  assert.equal(assertNoSecretLeak(ok), true);
  assert.equal(JSON.stringify(ok).includes("test-access-token"), false);
  const persisted = await listKeywords("barbers");
  assert.equal(persisted[0].query, "IFCDC Barbers");
  assert.equal(persisted[0].clicks, "4");
  assert.equal(persisted[0].impressions, "40");
  assert.equal(persisted[0].ctr, "10.0%");
  assert.equal(persisted[0].source, "gsc_search_analytics");
  setGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
  const ga4Denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4MetadataStatus: 403 }),
  });
  assert.equal(ga4Denied.verified, false);
  resetGoogleMarketingTokenCache();
  const ga4Ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(ga4Ok.verified, true);
  assert.equal(ga4Ok.officialApiHttpStatus, 200);
  assert.equal(ga4Ok.reason, "http_200");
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
    fetchImpl: googleFetchMock({}),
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
  const educationQueries = (educationDash.keywords as Array<{ query: string }>).map((row) => row.query);
  assert.equal(educationQueries.includes("IFCDC Barbers"), false);
  assert.equal(educationDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);

  const barbersDash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(barbersDash.connections.gsc.flags.authenticatedSynchronizationVerified, true);
  assert.ok((barbersDash.keywords as Array<{ query: string }>).some((row) => row.query === "IFCDC Barbers"));
  clearGscOAuthEnv();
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
  assert.match(page, /stale-unverified/);
  assert.match(page, /GA4_PROPERTY_ID_BARBERS=567621292/);
  assert.match(page, /Prefer keyless Render WIF/);
  assert.match(page, /hq-marketing-seo-toolbar/);
  const css = readFileSync(fileURLToPath(new URL("../client/src/styles/hq.css", import.meta.url)), "utf8");
  assert.match(css, /hq-marketing-seo-toolbar/);
  assert.match(css, /@media \(max-width: 768px\) \{[\s\S]*hq-marketing-seo-toolbar/);
  assert.match(css, /@media \(min-width: 769px\) \{[\s\S]*hq-marketing-seo-toolbar/);
  const renderYaml = readFileSync(fileURLToPath(new URL("../render.yaml", import.meta.url)), "utf8");
  assert.equal(renderYaml.includes("HQ_MARKETING_SEO_ENABLED"), false);
  assert.match(renderYaml, /AURA_EXECUTIVE_TASKS_ENABLED/);
  assert.match(renderYaml, /AURA_EXECUTIVE_HOURLY_ENABLED/);
  assert.match(renderYaml, /value: "false"/);
  assert.equal(GOOGLE_MARKETING_ENV_NAMES.gscClientSecret, "GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET");
  assert.equal(GOOGLE_API_INVESTIGATION.searchConsole.officialApi, true);
  assert.equal(GOOGLE_API_INVESTIGATION.appleAppStoreAnalytics.officialFreeApi, "UNVERIFIED");
  const engine = readFileSync(fileURLToPath(new URL("../server/hq/marketingSeoEngine.ts", import.meta.url)), "utf8");
  assert.equal(/AIzaSy|sk_live_|ya29\.[A-Za-z0-9_-]{10,}/.test(engine), false);
  assert.equal(/Authorization:\s*["'`]Bearer env-only/.test(engine), false);
  assert.equal(engine.includes("gtag("), false);
  assert.equal(engine.includes("persistUnknownKeywordsUntilMetrics"), false);
  assert.match(engine, /officialGscSearchAnalyticsQueryUrl/);
  assert.match(engine, /gsc_search_analytics/);
  const connectionSrc = readFileSync(fileURLToPath(new URL("../shared/marketingSeoConnection.ts", import.meta.url)), "utf8");
  assert.match(connectionSrc, /searchAnalytics\/query/);
  assert.equal(GOOGLE_MARKETING_ENV_NAMES.ga4PropertyIdBarbers, "GA4_PROPERTY_ID_BARBERS");
  assert.equal(GOOGLE_MARKETING_ENV_NAMES.gscServiceAccountJson, "GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON");
  const pageHtml = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/MarketingSeoCommandCenterPage.tsx", import.meta.url)), "utf8");
  assert.equal(pageHtml.includes("GTM-KQRMQ6JT"), false);
  assert.equal(pageHtml.includes("gtag/js"), false);
  const pkg = readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8");
  assert.match(pkg, /"bufferutil"/);
});

test("SA JWT path mocked 200/401 for GSC and GA4", async () => {
  process.env.GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON = testServiceAccountJson();
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  process.env.GA4_PROPERTY_ID_BARBERS = BARBERS_GA4_PROPERTY_ID;
  resetGoogleMarketingTokenCache();
  const denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ tokenStatus: 401 }),
  });
  assert.equal(denied.verified, false);
  assert.equal(denied.reason, "service_account_denied");
  resetGoogleMarketingTokenCache();
  const gscOk = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(gscOk.verified, true);
  assert.equal(gscOk.authSource, "service_account");
  assert.equal(assertNoSecretLeak(gscOk), true);
  assert.equal(JSON.stringify(gscOk).includes("BEGIN PRIVATE KEY"), false);
  resetGoogleMarketingTokenCache();
  const ga4Denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ tokenStatus: 401 }),
  });
  assert.equal(ga4Denied.verified, false);
  resetGoogleMarketingTokenCache();
  const ga4Ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(ga4Ok.verified, true);
  assert.equal(ga4Ok.propertyMatched, true);
  assert.equal(ga4Ok.authSource, "service_account");
  clearGscOAuthEnv();
  clearGa4OAuthEnv();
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
  clearGscOAuthEnv();
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("GA4 567621292 only maps to barbers", () => {
  process.env.GA4_PROPERTY_ID_BARBERS = BARBERS_GA4_PROPERTY_ID;
  process.env.GA4_PROPERTY_ID = BARBERS_GA4_PROPERTY_ID;
  assert.equal(ga4PropertyIdForProduct("barbers"), BARBERS_GA4_PROPERTY_ID);
  assert.equal(ga4PropertyIdForProduct("education"), "");
  assert.equal(ga4PropertyIdForProduct("beauty_store"), "");
  assert.equal(ga4PropertyIdForProduct("ifcdc_org"), "");
  delete process.env.GA4_PROPERTY_ID_BARBERS;
  delete process.env.GA4_PROPERTY_ID;
});

test("token cache refreshes before expiry; tokens omitted from payloads", async () => {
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
  assert.equal(second.tokenRefreshed, false);
  assert.equal(tokenCalls, 1);
  seedGoogleMarketingTokenCache({
    provider: "gsc",
    source: "oauth",
    token: "stale-access-token",
    expiresAt: Date.now() + 10_000,
  });
  const third = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc", fetchImpl });
  assert.equal(third.tokenRefreshed, true);
  assert.equal(tokenCalls, 2);
  assert.equal(JSON.stringify(first).includes("test-access-token"), false);
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("WIF/OIDC path mocked 200 without private key JSON", async () => {
  const { tmp, credFile, audience } = writeRenderWifAdc();
  assert.equal(wifProviderMatchesAuraMarketing(audience), true);
  assert.equal(impersonationUrlTargetsAuraMarketingSa(auraMarketingImpersonationUrl()), true);
  process.env.GOOGLE_APPLICATION_CREDENTIALS = credFile;
  process.env.GCP_SERVICE_ACCOUNT_EMAIL = AURA_MARKETING_SERVICE_ACCOUNT_EMAIL;
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  process.env.GA4_PROPERTY_ID_BARBERS = BARBERS_GA4_PROPERTY_ID;
  resetGoogleMarketingTokenCache();
  const ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ sites: [BARBERS_SITE] }),
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.authSource, "wif");
  assert.equal(ok.officialApiHttpStatus, 200);
  assert.equal(ok.propertyMatched, true);
  assert.equal(JSON.stringify(ok).includes("render-oidc-token"), false);
  assert.equal(JSON.stringify(ok).includes("BEGIN PRIVATE KEY"), false);
  resetGoogleMarketingTokenCache();
  const ga4Ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ ga4MetadataName: `properties/${BARBERS_GA4_PROPERTY_ID}/metadata` }),
  });
  assert.equal(ga4Ok.verified, true);
  assert.equal(ga4Ok.authSource, "wif");
  assert.equal(ga4Ok.officialApiHttpStatus, 200);
  assert.equal(ga4Ok.propertyMatched, true);
  rmSync(tmp, { recursive: true, force: true });
  clearGscOAuthEnv();
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("WIF STS 401 and impersonation 401 stay unverified", async () => {
  const { tmp, credFile } = writeRenderWifAdc();
  process.env.GOOGLE_APPLICATION_CREDENTIALS = credFile;
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  process.env.GA4_PROPERTY_ID_BARBERS = BARBERS_GA4_PROPERTY_ID;
  resetGoogleMarketingTokenCache();
  const stsDenied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ stsStatus: 401 }),
  });
  assert.equal(stsDenied.verified, false);
  assert.equal(stsDenied.reason, "wif_denied");
  resetGoogleMarketingTokenCache();
  const impDenied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: googleFetchMock({ impersonateStatus: 401 }),
  });
  assert.equal(impDenied.verified, false);
  assert.equal(impDenied.reason, "wif_denied");
  rmSync(tmp, { recursive: true, force: true });
  clearGscOAuthEnv();
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("WIF token cache renews before expiry using OIDC→STS→impersonate", async () => {
  const { tmp, credFile } = writeRenderWifAdc();
  process.env.GOOGLE_APPLICATION_CREDENTIALS = credFile;
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  resetGoogleMarketingTokenCache();
  let tokenCalls = 0;
  const fetchImpl = googleFetchMock({
    onToken: () => {
      tokenCalls += 1;
    },
  });
  const first = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc", fetchImpl });
  assert.equal(first.verified, true);
  assert.equal(first.authSource, "wif");
  assert.equal(first.tokenRefreshed, true);
  assert.equal(tokenCalls, 2);
  const second = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc", fetchImpl });
  assert.equal(second.tokenRefreshed, false);
  assert.equal(tokenCalls, 2);
  seedGoogleMarketingTokenCache({
    provider: "gsc",
    source: "wif",
    token: "stale-wif-access-token",
    expiresAt: Date.now() + 10_000,
  });
  const third = await attemptAuthenticatedSync({ productKey: "barbers", provider: "gsc", fetchImpl });
  assert.equal(third.tokenRefreshed, true);
  assert.equal(tokenCalls, 4);
  assert.equal(JSON.stringify(first).includes("test-wif-access-token"), false);
  rmSync(tmp, { recursive: true, force: true });
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("WIF rejects wrong pool/provider, project number, or wrong SA identity", async () => {
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  const wrongPool = writeRenderWifAdc({
    audience: `//iam.googleapis.com/projects/${AURA_MARKETING_GCP_PROJECT_NUMBER}/locations/global/workloadIdentityPools/wrong-pool/providers/${AURA_MARKETING_WIF_PROVIDER_ID}`,
  });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = wrongPool.credFile;
  resetGoogleMarketingTokenCache();
  const mismatch = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(mismatch.verified, false);
  assert.equal(mismatch.reason, "wif_provider_mismatch");
  rmSync(wrongPool.tmp, { recursive: true, force: true });

  const wrongProject = writeRenderWifAdc({
    audience: `//iam.googleapis.com/projects/000000000000/${AURA_MARKETING_WIF_PROVIDER_RESOURCE_SUFFIX}`,
  });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = wrongProject.credFile;
  resetGoogleMarketingTokenCache();
  const projectMismatch = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(projectMismatch.verified, false);
  assert.equal(projectMismatch.reason, "wif_provider_mismatch");
  rmSync(wrongProject.tmp, { recursive: true, force: true });

  const alteredProvider = writeRenderWifAdc({
    audience: `//iam.googleapis.com/projects/${AURA_MARKETING_GCP_PROJECT_NUMBER}/locations/global/workloadIdentityPools/${AURA_MARKETING_WIF_POOL_ID}/providers/ifcdc-hq-spoof`,
  });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = alteredProvider.credFile;
  resetGoogleMarketingTokenCache();
  const providerMismatch = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(providerMismatch.verified, false);
  assert.equal(providerMismatch.reason, "wif_provider_mismatch");
  rmSync(alteredProvider.tmp, { recursive: true, force: true });

  const wrongSa = writeRenderWifAdc({
    impersonationUrl:
      "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/other@example.iam.gserviceaccount.com:generateAccessToken",
  });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = wrongSa.credFile;
  resetGoogleMarketingTokenCache();
  const { fetchImpl, urls } = recordingFetch(googleFetchMock({}));
  const wrongSaResult = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl,
  });
  assert.equal(wrongSaResult.verified, false);
  assert.equal(wrongSaResult.reason, "wif_wrong_service_identity");
  assert.equal(urls.length, 0);
  rmSync(wrongSa.tmp, { recursive: true, force: true });
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("prior HTTP 200 does not inherit verified after spoofed STS/IAM/path/host", async () => {
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  const good = writeRenderWifAdc();
  process.env.GOOGLE_APPLICATION_CREDENTIALS = good.credFile;
  process.env.GCP_SERVICE_ACCOUNT_EMAIL = AURA_MARKETING_SERVICE_ACCOUNT_EMAIL;
  resetGoogleMarketingTokenCache();
  const first = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(first.verified, true);
  assert.equal(first.reason, "http_200");
  const live = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(live.connections.gsc.flags.authenticatedSynchronizationVerified, true);

  const spoofedSts = writeRenderWifAdc({ tokenUrl: "https://sts.googleapis.com.evil.test/v1/token" });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = spoofedSts.credFile;
  const stsRecord = recordingFetch(googleFetchMock({}));
  const afterStsSpoof = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: stsRecord.fetchImpl,
  });
  assert.equal(afterStsSpoof.verified, false);
  assert.equal(afterStsSpoof.reason, "wif_unofficial_sts_endpoint");
  assert.equal(stsRecord.urls.length, 0);
  const afterStsDash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(afterStsDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);

  process.env.GOOGLE_APPLICATION_CREDENTIALS = good.credFile;
  const restored = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(restored.verified, true);
  assert.equal(restored.reason, "http_200");

  const spoofedIam = writeRenderWifAdc({
    impersonationUrl:
      "https://iamcredentials.googleapis.com.evil.test/v1/projects/-/serviceAccounts/" +
      `${AURA_MARKETING_SERVICE_ACCOUNT_EMAIL}:generateAccessToken`,
  });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = spoofedIam.credFile;
  const iamRecord = recordingFetch(googleFetchMock({}));
  const afterIamSpoof = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: iamRecord.fetchImpl,
  });
  assert.equal(afterIamSpoof.verified, false);
  assert.equal(afterIamSpoof.reason, "wif_unofficial_iam_endpoint");
  assert.equal(iamRecord.urls.length, 0);
  const afterIamDash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(afterIamDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);

  process.env.GOOGLE_APPLICATION_CREDENTIALS = good.credFile;
  const restoredAgain = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({}),
  });
  assert.equal(restoredAgain.verified, true);

  const spoofedPath = writeRenderWifAdc({ tokenUrl: "https://sts.googleapis.com/v1/token/spoof" });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = spoofedPath.credFile;
  const pathRecord = recordingFetch(googleFetchMock({}));
  const afterPathSpoof = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: pathRecord.fetchImpl,
  });
  assert.equal(afterPathSpoof.verified, false);
  assert.equal(afterPathSpoof.reason, "wif_unofficial_sts_endpoint");
  assert.equal(pathRecord.urls.length, 0);
  const afterPathDash = await getMarketingSeoDashboard({ productKey: "barbers", role: "founder" });
  assert.equal(afterPathDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);

  rmSync(good.tmp, { recursive: true, force: true });
  rmSync(spoofedSts.tmp, { recursive: true, force: true });
  rmSync(spoofedIam.tmp, { recursive: true, force: true });
  rmSync(spoofedPath.tmp, { recursive: true, force: true });
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("WIF rejects spoofed STS/IAM endpoints before transmitting tokens", async () => {
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  assert.equal(isOfficialGoogleStsHttpsUrl(GOOGLE_STS_TOKEN_URL), true);
  assert.equal(isOfficialGoogleStsHttpsUrl("https://sts.googleapis.com.evil.test/v1/token"), false);
  assert.equal(isOfficialGoogleStsHttpsUrl("http://sts.googleapis.com/v1/token"), false);
  assert.equal(isOfficialGoogleIamCredentialsHttpsUrl(auraMarketingImpersonationUrl()), true);
  assert.equal(
    isOfficialGoogleIamCredentialsHttpsUrl(
      "https://iamcredentials.googleapis.com.evil.test/v1/projects/-/serviceAccounts/x:generateAccessToken",
    ),
    false,
  );

  const spoofedSts = writeRenderWifAdc({ tokenUrl: "https://sts.googleapis.com.evil.test/v1/token" });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = spoofedSts.credFile;
  resetGoogleMarketingTokenCache();
  const stsRecord = recordingFetch(googleFetchMock({}));
  const stsRejected = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: stsRecord.fetchImpl,
  });
  assert.equal(stsRejected.verified, false);
  assert.equal(stsRejected.reason, "wif_unofficial_sts_endpoint");
  assert.equal(stsRecord.urls.length, 0);
  rmSync(spoofedSts.tmp, { recursive: true, force: true });

  const spoofedIam = writeRenderWifAdc({
    impersonationUrl:
      "https://iamcredentials.googleapis.com.evil.test/v1/projects/-/serviceAccounts/" +
      `${AURA_MARKETING_SERVICE_ACCOUNT_EMAIL}:generateAccessToken`,
  });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = spoofedIam.credFile;
  resetGoogleMarketingTokenCache();
  const iamRecord = recordingFetch(googleFetchMock({}));
  const iamRejected = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: iamRecord.fetchImpl,
  });
  assert.equal(iamRejected.verified, false);
  assert.equal(iamRejected.reason, "wif_unofficial_iam_endpoint");
  assert.equal(iamRecord.urls.length, 0);
  rmSync(spoofedIam.tmp, { recursive: true, force: true });
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("Search Analytics HTTP 200 persists rankings; 401 unverified; empty 200 is empty verified", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  const withRows = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers App"], clicks: 7, impressions: 70, position: 3.4, ctr: 0.1 }],
    }),
  });
  assert.equal(withRows.verified, true);
  assert.equal(withRows.officialApiHttpStatus, 200);
  const rows = await listKeywords("barbers");
  assert.equal(rows[0].query, "IFCDC Barbers App");
  assert.equal(rows[0].clicks, "7");
  assert.equal(rows[0].impressions, "70");
  assert.equal(rows[0].position, "3.4");
  assert.equal(rows[0].ctr, "10.0%");
  assert.equal(rows[0].source, "gsc_search_analytics");
  assert.equal(rows[0].gscPropertyHost, "ifcdcbarbersapp.com");
  assert.equal(rows[0].departmentSpecific, false);

  resetGoogleMarketingTokenCache();
  const deniedAnalytics = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ sitesStatus: 200, analyticsStatus: 401 }),
  });
  assert.equal(deniedAnalytics.verified, false);
  assert.equal(deniedAnalytics.officialApiHttpStatus, 401);
  assert.match(String(deniedAnalytics.reason), /http_denied/);

  resetGoogleMarketingTokenCache();
  const emptyOk = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ analyticsRows: [] }),
  });
  assert.equal(emptyOk.verified, true);
  assert.equal(emptyOk.officialApiHttpStatus, 200);
  const emptyRows = await listKeywords("barbers");
  assert.ok(emptyRows.every((row) => row.source === "gsc_empty"));
  assert.ok(emptyRows.every((row) => row.clicks === "Unknown" && row.impressions === "Unknown" && row.ctr === "Unknown"));
  assert.equal(emptyRows.some((row) => row.clicks === "7"), false);
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("education does not inherit barbers Search Analytics queries", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  const barbersSync = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 9, impressions: 90, position: 1.2, ctr: 0.1 }],
    }),
  });
  assert.equal(barbersSync.verified, true);
  const educationSync = await attemptAuthenticatedSync({
    productKey: "education",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 9, impressions: 90, position: 1.2, ctr: 0.1 }],
    }),
  });
  assert.equal(educationSync.verified, false);
  assert.match(String(educationSync.reason), /no_product_gsc_property/);
  const education = await listKeywords("education");
  assert.equal(education.some((row) => row.query === "IFCDC Barbers"), false);
  assert.ok(education.every((row) => row.source === "not_connected"));
  const educationDash = await getMarketingSeoDashboard({ productKey: "education", role: "founder" });
  assert.equal(educationDash.connections.gsc.flags.authenticatedSynchronizationVerified, false);
  assert.match(String(educationDash.gscAttribution?.label), /not department performance/);
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("stale keyword records older than 48h are flagged and not deleted", async () => {
  setGscOAuthEnv();
  resetGoogleMarketingTokenCache();
  const ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({
      analyticsRows: [{ keys: ["IFCDC Barbers"], clicks: 2, impressions: 11, position: 4, ctr: 0.18 }],
    }),
  });
  assert.equal(ok.verified, true);
  const db = await getDb();
  const old = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  await db.run("UPDATE hq_marketing_seo_keywords SET updated_at = ? WHERE product_key = ?", old, "barbers");
  const keywords = await listKeywords("barbers");
  assert.ok(keywords.some((row) => row.query === "IFCDC Barbers" && row.stale === true && row.asOf === old));
  const remaining = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM hq_marketing_seo_keywords WHERE product_key = ?",
    "barbers",
  );
  assert.ok((remaining?.c ?? 0) > 0);
  assert.equal(marketingRecordFreshness(old).stale, true);
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("WIF STS 3xx redirect is rejected and spoof hosts still rejected", async () => {
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = BARBERS_SITE;
  const { tmp, credFile } = writeRenderWifAdc();
  process.env.GOOGLE_APPLICATION_CREDENTIALS = credFile;
  resetGoogleMarketingTokenCache();
  const redirects: Array<RequestRedirect | undefined> = [];
  const urls: string[] = [];
  const redirectFetch: typeof fetch = async (input, init) => {
    urls.push(String(input));
    redirects.push(init?.redirect);
    if (String(input) === GOOGLE_STS_TOKEN_URL) {
      return new Response("", { status: 302, headers: { Location: "https://evil.example/token" } });
    }
    return googleFetchMock({})(input, init);
  };
  const redirected = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: redirectFetch,
  });
  assert.equal(redirected.verified, false);
  assert.equal(redirected.reason, "wif_redirect_rejected");
  assert.ok(redirects.includes("error"));
  assert.equal(urls.some((url) => url.includes("searchAnalytics")), false);
  rmSync(tmp, { recursive: true, force: true });

  const spoofedSts = writeRenderWifAdc({ tokenUrl: "https://sts.googleapis.com.evil.test/v1/token" });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = spoofedSts.credFile;
  resetGoogleMarketingTokenCache();
  const stsRecord = recordingFetch(googleFetchMock({}));
  const stsRejected = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: stsRecord.fetchImpl,
  });
  assert.equal(stsRejected.verified, false);
  assert.equal(stsRejected.reason, "wif_unofficial_sts_endpoint");
  assert.equal(stsRecord.urls.length, 0);
  rmSync(spoofedSts.tmp, { recursive: true, force: true });
  clearGscOAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("GSC URL-prefix form is not the verified Barbers domain property", async () => {
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL = "https://ifcdcbarbersapp.com/";
  process.env.GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON = testServiceAccountJson();
  resetGoogleMarketingTokenCache();
  const mismatch = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: googleFetchMock({ sites: ["https://ifcdcbarbersapp.com/", BARBERS_SITE] }),
  });
  assert.equal(mismatch.verified, false);
  assert.equal(mismatch.propertyMatched, false);
  assert.match(String(mismatch.reason), /property_mismatch/);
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
  assert.equal(ga4StoredMetricsMatchCurrentMapping("barbers", BARBERS_GA4_PROPERTY_ID), true);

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
  assert.equal(marketingRecordFreshness(new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString()).stale, true);
  clearGa4OAuthEnv();
  resetGoogleMarketingTokenCache();
});

test("readonly scopes only; HQ does not inject gtag", () => {
  assert.deepEqual(requestedGoogleMarketingScopes(), [
    "https://www.googleapis.com/auth/webmasters.readonly",
    "https://www.googleapis.com/auth/analytics.readonly",
  ]);
  assert.equal(googleMarketingJwtScope("gsc"), GOOGLE_READONLY_SCOPES.gsc);
  assert.equal(googleMarketingJwtScope("ga4"), GOOGLE_READONLY_SCOPES.ga4);
  assert.throws(
    () => assertReadonlyMarketingScopesOnly("https://www.googleapis.com/auth/webmasters"),
    /write Google marketing scopes|extra Google marketing scopes/,
  );
  assert.deepEqual(extraGoogleMarketingScopes("https://www.googleapis.com/auth/indexing"), [
    "https://www.googleapis.com/auth/indexing",
  ]);
  const auth = readFileSync(fileURLToPath(new URL("../server/hq/googleMarketingAuth.ts", import.meta.url)), "utf8");
  const scopeHits = [...auth.matchAll(/https:\/\/www\.googleapis\.com\/auth\/[A-Za-z.]+/g)].map((m) => m[0]);
  for (const scope of scopeHits) {
    assert.ok(
      scope === GOOGLE_READONLY_SCOPES.gsc ||
        scope === GOOGLE_READONLY_SCOPES.ga4 ||
        scope === "https://www.googleapis.com/auth/iam",
      `unexpected scope in googleMarketingAuth.ts: ${scope}`,
    );
  }
  const walkthrough = readFileSync(
    fileURLToPath(new URL("../Documents/products/IFCDC-MARKETING-SEO-AURA-GOOGLE-SA-AUTH.md", import.meta.url)),
    "utf8",
  );
  const checkpoint = readFileSync(
    fileURLToPath(new URL("../Documents/products/IFCDC-MARKETING-SEO-PR109-RELEASE-CHECKPOINT.md", import.meta.url)),
    "utf8",
  );
  const rollback = readFileSync(
    fileURLToPath(new URL("../Documents/products/IFCDC-MARKETING-SEO-PR109-ROLLBACK.md", import.meta.url)),
    "utf8",
  );
  const founderChecklist = readFileSync(
    fileURLToPath(
      new URL("../Documents/products/IFCDC-MARKETING-SEO-PR109-FOUNDER-OPERATIONAL-CHECKLIST.md", import.meta.url),
    ),
    "utf8",
  );
  assert.match(walkthrough, /ifcdc-aura-marketing@formal-era-458421-u7\.iam\.gserviceaccount.com/);
  assert.match(walkthrough, /GA4_PROPERTY_ID_BARBERS=567621292/);
  assert.match(walkthrough, /sc-domain:ifcdcbarbersapp.com/);
  assert.match(walkthrough, /Workload Identity Federation/);
  assert.match(walkthrough, /ifcdc-aura-render/);
  assert.match(walkthrough, /providers\/ifcdc-hq|OIDC provider: `ifcdc-hq`/);
  assert.match(walkthrough, /https:\/\/oidc\.render\.com\/\{WORKSPACE_ID\}/);
  assert.match(walkthrough, /https:\/\/oidc\.render\.com\/tea-d69ppqbh46gs7383lb40/);
  assert.match(walkthrough, /FOUNDER_TRANSCRIBED_RENDER_API_UNVERIFIED/);
  assert.match(walkthrough, /OIDC_DISCOVERY_VERIFIED/);
  assert.match(walkthrough, /GTM-KQRMQ6JT/);
  assert.match(walkthrough, /ifcdc-barbers-backend696\/pull\/37/);
  assert.match(walkthrough, /reason === "http_200"/);
  assert.match(checkpoint, /OPERATIONAL CERT PENDING/);
  assert.match(checkpoint, /2026-12-07T15:08:56Z/);
  assert.match(checkpoint, /Do not merge PR #109|do not merge\/deploy 109|#109/);
  assert.match(checkpoint, /AT-30/);
  assert.match(rollback, /41ecaba/);
  assert.match(rollback, /ifcdc-hq/);
  assert.match(founderChecklist, /GA4_PROPERTY_ID_BARBERS=567621292/);
  assert.match(founderChecklist, /reason: "http_200"/);
  assert.match(founderChecklist, /OPERATIONAL CERT PENDING/);
  assert.equal(AURA_MARKETING_GCP_PROJECT_ID, "formal-era-458421-u7");
  assert.equal(AURA_MARKETING_GCP_PROJECT_NUMBER, "959424837728");
  assert.equal(AURA_MARKETING_WIF_POOL_ID, "ifcdc-aura-render");
  assert.equal(AURA_MARKETING_WIF_PROVIDER_ID, "ifcdc-hq");
  assert.equal(AURA_MARKETING_WIF_PROVIDER_RESOURCE, "projects/959424837728/locations/global/workloadIdentityPools/ifcdc-aura-render/providers/ifcdc-hq");
  assert.equal(RENDER_OIDC_ISSUER_TEMPLATE, "https://oidc.render.com/{WORKSPACE_ID}");
  assert.equal(RENDER_WORKSPACE_ID_IN_REPO, RENDER_WORKSPACE_ID_FOUNDER_TRANSCRIBED);
  assert.equal(RENDER_WORKSPACE_ID_FOUNDER_TRANSCRIBED, "tea-d69ppqbh46gs7383lb40");
  assert.equal(RENDER_HQ_SERVICE_ID_FOUNDER_TRANSCRIBED, "srv-d8ut5bg0697c73eu6v5g");
  assert.equal(RENDER_OIDC_ISSUER_FOUNDER_TRANSCRIBED, "https://oidc.render.com/tea-d69ppqbh46gs7383lb40");
  assert.equal(RENDER_METADATA_VERIFICATION.workspaceId, "OIDC_DISCOVERY_VERIFIED");
  assert.equal(RENDER_METADATA_VERIFICATION.hqServiceId, "FOUNDER_TRANSCRIBED_RENDER_API_UNVERIFIED");
  assert.equal(RENDER_METADATA_VERIFICATION.renderApiKey, "ABSENT");
  assert.equal(wifProviderMatchesAuraMarketing(AURA_MARKETING_WIF_PROVIDER_RESOURCE), true);
  assert.equal(wifProviderMatchesAuraMarketing(`projects/n/${AURA_MARKETING_WIF_PROVIDER_RESOURCE_SUFFIX}`), false);
  assert.equal(wifProviderMatchesAuraMarketing("projects/959424837728/locations/global/workloadIdentityPools/nope/providers/ifcdc-hq"), false);
  assert.equal(impersonationUrlTargetsAuraMarketingSa(auraMarketingImpersonationUrl("other@example.iam.gserviceaccount.com")), false);
});
