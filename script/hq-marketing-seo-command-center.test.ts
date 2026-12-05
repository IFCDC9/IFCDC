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
    true,
  );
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
  process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET = "test-not-a-real-secret";
  process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN = "test-refresh";
  const denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: async () => new Response("no", { status: 401 }),
  });
  assert.equal(denied.verified, false);
  assert.equal(denied.officialApiHttpStatus, 401);
  const ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: async () => new Response("{}", { status: 200 }),
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.officialApiHttpStatus, 200);
  process.env.GA4_PROPERTY_ID = "properties/000000000";
  process.env.GA4_CLIENT_ID = "ga4-client-id";
  process.env.GA4_CLIENT_SECRET = "ga4-not-a-real-secret";
  process.env.GA4_REFRESH_TOKEN = "ga4-refresh";
  const ga4Denied = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: async () => new Response("no", { status: 403 }),
  });
  assert.equal(ga4Denied.verified, false);
  const ga4Ok = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "ga4",
    fetchImpl: async () => new Response("{}", { status: 200 }),
  });
  assert.equal(ga4Ok.verified, true);
  assert.equal(ga4Ok.officialApiHttpStatus, 200);
  delete process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID;
  delete process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET;
  delete process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN;
  delete process.env.GA4_PROPERTY_ID;
  delete process.env.GA4_CLIENT_ID;
  delete process.env.GA4_CLIENT_SECRET;
  delete process.env.GA4_REFRESH_TOKEN;
});

test("tenant isolation: barbers keyword rows do not leak into education", async () => {
  process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET = "test-not-a-real-secret";
  process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN = "test-refresh";
  const barbersSync = await attemptAuthenticatedSync({
    productKey: "barbers",
    provider: "gsc",
    fetchImpl: async () => new Response("{}", { status: 200 }),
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
  delete process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID;
  delete process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET;
  delete process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN;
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
});
