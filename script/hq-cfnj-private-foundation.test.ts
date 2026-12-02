/**
 * Isolated tests for the Private Foundation Integration (CFNJ first).
 * Uses a temp SQLite directory. Does not call CFNJ, Foundant login, or production DB.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import express from "express";

const dir = mkdtempSync(path.join(tmpdir(), "cfnj-foundation-"));
process.env.NODE_ENV = "test";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.ALLOW_DEMO_SEED = "false";
process.env.GRANT_CENTER_CFNJ_SYNC_ENABLED = "false";
delete process.env.FOUNDANT_GLM_API_KEY;
delete process.env.FOUNDANT_GLM_API_SECRET;

const fixture = readFileSync(fileURLToPath(new URL("./fixtures/cfnj-find-grants.html", import.meta.url)), "utf8");
const {
  parseCfnjFindGrantsHtml,
  publicDiscoverySucceeded,
  isQualifiedActionable,
  rankingLabelsFromPublishedText,
} = await import("../server/hq/cfnjFindGrantsParser.ts");
const {
  connectionStatusList,
  emptyConnectionFlags,
  PRIVATE_FOUNDATION_CONNECTION_STATUSES,
} = await import("../shared/privateFoundationConnection.ts");
const {
  applicantAuthSyncFromFoundantInvestigation,
  buildFoundantGlmDataSetRequest,
} = await import("../server/hq/foundantOfficialApi.ts");
const {
  isCfnjPublicSyncEnabled,
  syncCfnjPublicDiscovery,
  markFoundationAccountRegistered,
  ensurePrivateFoundationTables,
  getFoundationConnection,
} = await import("../server/hq/privateFoundationIntegration.ts");

const { JWT_SECRET } = await import("../server/config/auth");
const { default: router } = await import("../server/routes/grants.routes");
const { getDb } = await import("../server/db");

const app = express();
app.use(express.json());
app.use("/grants", router);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/grants`;

function auth(role: string, email = `${role}@example.test`) {
  return { Authorization: `Bearer ${jwt.sign({ id: role, role, email }, JWT_SECRET)}`, "Content-Type": "application/json" };
}

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await (await getDb()).close();
  rmSync(dir, { recursive: true, force: true });
});

test("connection statuses stay distinct and never collapse", () => {
  assert.deepEqual([...PRIVATE_FOUNDATION_CONNECTION_STATUSES], [
    "Account Registered",
    "Public Discovery Connected",
    "Authenticated Synchronization Verified",
  ]);
  const empty = emptyConnectionFlags();
  assert.deepEqual(connectionStatusList(empty), []);
  assert.deepEqual(
    connectionStatusList({ accountRegistered: true, publicDiscoveryConnected: false, authenticatedSynchronizationVerified: false }),
    ["Account Registered"],
  );
  assert.equal(
    connectionStatusList({ accountRegistered: true, publicDiscoveryConnected: true, authenticatedSynchronizationVerified: false }).includes("Authenticated Synchronization Verified"),
    false,
  );
});

test("public HTML parser reads openings, access codes, published limits, and unknown eligibility", () => {
  const rows = parseCfnjFindGrantsHtml(fixture);
  const titles = rows.map((r) => r.title);
  assert.ok(titles.includes("Rose Anthony Howard and Elizabeth V. Brinley Next Generation Grant"));
  assert.ok(titles.includes("Monmouth County Community Grant"));
  assert.ok(titles.includes("Empower New Jersey Grant"));
  const monmouth = rows.find((r) => r.title.includes("Monmouth"));
  assert.equal(monmouth?.openingDateIso, "2027-01-08");
  assert.equal(monmouth?.amountMin, null);
  assert.equal(monmouth?.amountMax, null);
  assert.equal(monmouth?.listingStatus, "upcoming");
  const empower = rows.find((r) => r.title.startsWith("Empower"));
  assert.equal(empower?.openingDateAsPublished, "Unknown");
  const pi = rows.find((r) => r.title.includes("Pi Chubb"));
  assert.equal(pi?.accessCodeAsPublished, "PC2026");
  assert.equal(pi?.amountMax, 2500);
  const closed = rows.find((r) => r.title.includes("NJ Strong"));
  assert.equal(closed?.listingStatus, "closed");
  assert.equal(publicDiscoverySucceeded({ httpStatus: 404, contentType: "text/html", parsedCount: 12 }), false);
  assert.equal(publicDiscoverySucceeded({ httpStatus: 200, contentType: "text/html", parsedCount: 0 }), false);
  assert.equal(publicDiscoverySucceeded({ httpStatus: 200, contentType: "text/html", parsedCount: rows.length }), true);
});

test("ranking labels are keywords only; 501c3 missing means not qualified-actionable", () => {
  const labels = rankingLabelsFromPublishedText("Monmouth County Community Grant", "community needs workforce development");
  assert.ok(labels.includes("HR"));
  assert.ok(labels.includes("existing_community_programs"));
  const rows = parseCfnjFindGrantsHtml(fixture);
  for (const row of rows) {
    assert.equal(row.taxClassAsPublished, "Unknown");
    assert.equal(isQualifiedActionable(row), false);
  }
});

test("flag off skips fetch even if a live fetchImpl is supplied", async () => {
  process.env.GRANT_CENTER_CFNJ_SYNC_ENABLED = "false";
  let called = 0;
  const result = await syncCfnjPublicDiscovery({
    fetchImpl: async () => {
      called += 1;
      return new Response(fixture, { status: 200, headers: { "content-type": "text/html" } });
    },
  });
  assert.equal(isCfnjPublicSyncEnabled(), false);
  assert.equal(called, 0);
  assert.equal(result.skipped, true);
  assert.match(String(result.reason), /GRANT_CENTER_CFNJ_SYNC_ENABLED/);
});

test("fixture parse persist does not invent amounts and keeps auth sync unverified", async () => {
  process.env.GRANT_CENTER_CFNJ_SYNC_ENABLED = "true";
  const result = await syncCfnjPublicDiscovery({ html: fixture, force: true });
  process.env.GRANT_CENTER_CFNJ_SYNC_ENABLED = "false";
  assert.equal(result.skipped, false);
  assert.equal(result.publicDiscoveryConnected, true);
  assert.ok(result.parsed >= 5);
  const conn = await getFoundationConnection("cfnj");
  assert.equal(conn?.flags.publicDiscoveryConnected, true);
  assert.equal(conn?.flags.authenticatedSynchronizationVerified, false);
  const db = await getDb();
  const empower = await db.get<{ amount_min: number | null; amount_max: number | null; opening_date: string | null }>(
    "SELECT amount_min, amount_max, opening_date FROM grant_opportunities WHERE title LIKE 'Empower New Jersey%'",
  );
  assert.equal(empower?.amount_min ?? null, null);
  assert.equal(empower?.amount_max ?? null, null);
  assert.equal(empower?.opening_date ?? null, null);
});

test("Foundant grantmaker HMAC is not an applicant API 200", () => {
  const req = buildFoundantGlmDataSetRequest({
    apiKey: "00000000-0000-0000-0000-000000000000",
    apiSecretHex: "ab".repeat(32),
    timestampSeconds: 1_700_000_000,
  });
  assert.equal(req.url, "https://www.grantinterface.com/API/DataSet/GetData");
  assert.equal(req.headers["GLM-API-Key"], "00000000-0000-0000-0000-000000000000");
  assert.equal(Boolean(req.headers["GLM-API-Signature"]), true);
  assert.equal(applicantAuthSyncFromFoundantInvestigation({ officialApplicantApiHttpStatus: null, usedOfficialApplicantAuth: false }), false);
  assert.equal(applicantAuthSyncFromFoundantInvestigation({ officialApplicantApiHttpStatus: 200, usedOfficialApplicantAuth: false }), false);
});

test("Founder-only Account Registered; staff cannot mark Authenticated Synchronization Verified", async () => {
  await ensurePrivateFoundationTables();
  const staff = await markFoundationAccountRegistered({ foundationId: "cfnj", founder: false, registered: true });
  assert.equal(staff.status, 403);
  const founder = await markFoundationAccountRegistered({ foundationId: "cfnj", founder: true, actorEmail: "owner@example.test", registered: true });
  assert.equal(founder.status, 200);
  assert.equal(founder.connection?.flags.accountRegistered, true);
  assert.equal(founder.connection?.flags.authenticatedSynchronizationVerified, false);

  const staffHttp = await fetch(`${base}/private-foundations/cfnj/account-registered`, {
    method: "POST",
    headers: auth("admin"),
    body: JSON.stringify({ registered: true }),
  });
  assert.equal(staffHttp.status, 403);

  const ownerHttp = await fetch(`${base}/private-foundations/cfnj/account-registered`, {
    method: "POST",
    headers: auth("owner", "owner@example.test"),
    body: JSON.stringify({ registered: true }),
  });
  assert.equal(ownerHttp.status, 200, await ownerHttp.text());

  const spoof = await fetch(`${base}/private-foundations/cfnj/authenticated-sync`, {
    method: "POST",
    headers: auth("owner", "owner@example.test"),
    body: JSON.stringify({ authenticatedSynchronizationVerified: true }),
  });
  assert.equal(spoof.status, 403);
  const body = await spoof.json() as { error?: string };
  assert.match(String(body.error), /applicant API/i);

  const src = readFileSync(fileURLToPath(new URL("../server/hq/privateFoundationIntegration.ts", import.meta.url)), "utf8")
    + readFileSync(fileURLToPath(new URL("../server/routes/grants.routes.ts", import.meta.url)), "utf8")
    + readFileSync(fileURLToPath(new URL("../client/src/components/hq/grants/GrantCfnjFoundationPanel.tsx", import.meta.url)), "utf8");
  assert.equal(/portal_password|password\s*[:=]/.test(src), false);
});
