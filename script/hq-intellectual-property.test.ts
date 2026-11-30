import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  IFCDC_TRADEMARK_SERIAL,
  canEnableRegisteredSymbol,
  classifyTsdrHttpFailure,
  isAllowedEvidenceUrl,
  isRegistrationNumber,
  parseTsdrSnapshot,
  publicMarkSymbol,
  statementOfUseOrExtensionDue,
} from "../shared/ifcdcIntellectualProperty";

const dir = mkdtempSync(path.join(tmpdir(), "ifcdc-ip-"));
process.env.NODE_ENV = "test";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.MASTER_OWNER_EMAIL = "service@ifcdc.org";
process.env.USPTO_TSDR_API_KEY = "test-tsdr-key";

test("serial 99748115 is never a registration number and ® stays gated", () => {
  assert.equal(isRegistrationNumber("99748115"), false);
  assert.equal(isRegistrationNumber("1234567"), true);
  const blocked = canEnableRegisteredSymbol({
    serialNumber: IFCDC_TRADEMARK_SERIAL,
    registrationNumber: "99748115",
    registrationDate: "2026-01-01",
    founderApprovedRegisteredSymbol: true,
  });
  assert.equal(blocked.ok, false);
  assert.equal(
    publicMarkSymbol({
      serialNumber: IFCDC_TRADEMARK_SERIAL,
      registrationNumber: null,
      registrationDate: null,
      founderApprovedRegisteredSymbol: false,
    }),
    "℠",
  );
});

test("401/429/timeout are unverified copy", () => {
  assert.match(classifyTsdrHttpFailure(401, false), /unverified/i);
  assert.match(classifyTsdrHttpFailure(429, false), /unverified/i);
  assert.match(classifyTsdrHttpFailure(null, true), /unverified/i);
});

test("evidence allowlist is ifcdc.org only", () => {
  assert.equal(isAllowedEvidenceUrl("https://ifcdc.org/"), true);
  assert.equal(isAllowedEvidenceUrl("https://www.ifcdc.org/about"), true);
  assert.equal(isAllowedEvidenceUrl("https://tsdr.uspto.gov/"), false);
  assert.equal(isAllowedEvidenceUrl("https://evil.test/ifcdc.org"), false);
});

test("TSDR key is not the ODP key", async () => {
  const prior = process.env.USPTO_TSDR_API_KEY;
  process.env.USPTO_TSDR_API_KEY = "";
  process.env.USPTO_ODP_API_KEY = "odp-not-for-tsdr";
  const { tsdrKeyConfigured } = await import("../server/hq/usptoTsdrClient");
  const { odpKeyConfigured } = await import("../server/hq/usptoOdpClient");
  assert.equal(tsdrKeyConfigured(), false);
  assert.equal(odpKeyConfigured(), true);
  process.env.USPTO_TSDR_API_KEY = prior;
});

test("SOU/extension due is six calendar months after NOA date", () => {
  assert.equal(statementOfUseOrExtensionDue("2026-10-13"), "2027-04-13");
  assert.equal(statementOfUseOrExtensionDue("20261013"), "2027-04-13");
});

test("TSDR snapshot parser does not invent Registered", () => {
  const parsed = parseTsdrSnapshot({ serialNumber: "99748115", status: "Pending" });
  assert.equal(parsed.serialNumber, "99748115");
  assert.equal(parsed.registrationNumber, null);
  assert.notEqual(String(parsed.statusText || "").toLowerCase(), "live/registered");
});

const express = (await import("express")).default;
const jwt = (await import("jsonwebtoken")).default;
const { JWT_SECRET } = await import("../server/config/auth");
const { default: router } = await import("../server/routes/intellectualProperty.routes");
const { getDb } = await import("../server/db");
const {
  refreshTsdr,
  getIntellectualPropertyDashboard,
  approveRegisteredSymbol,
} = await import("../server/hq/intellectualPropertyEngine");

const app = express();
app.use(express.json());
app.use("/ip", router);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const url = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/ip`;
const founder = jwt.sign({ id: "owner", role: "owner", email: "service@ifcdc.org" }, JWT_SECRET);
const staff = jwt.sign({ id: "staff", role: "barber", email: "staff@example.test" }, JWT_SECRET);
const call = (endpoint: string, method = "GET", body?: unknown, auth = founder) =>
  fetch(`${url}${endpoint}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await (await getDb()).close();
  rmSync(dir, { recursive: true, force: true });
});

test("IP Center is Founder-gated", async () => {
  assert.equal((await call("/dashboard", "GET", undefined, "")).status, 401);
  assert.equal((await call("/dashboard", "GET", undefined, staff)).status, 403);
  const ok = await call("/dashboard");
  assert.equal(ok.status, 200);
  const body = await ok.json() as { tsdr: { connectivity: string }; mark: { publicDisplay: string } };
  assert.equal(body.tsdr.connectivity, "unverified");
  assert.equal(body.mark.publicDisplay, "IFCDC℠");
});

test("TSDR 401 stays unverified and never connected", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: false, status: 401, text: async () => "" })) as typeof fetch;
  try {
    const result = await refreshTsdr({ actorEmail: "service@ifcdc.org", source: "manual", force: true });
    assert.equal(result.connectivity, "unverified");
    assert.match(result.message, /unverified/i);
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.tsdr.connectivity, "unverified");
  } finally {
    globalThis.fetch = original;
  }
});

test("® requires live registration number, date, and Founder approval", async () => {
  const denied = await approveRegisteredSymbol("service@ifcdc.org");
  assert.equal(denied.ok, false);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input);
    if (href.includes("info.json")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            serialNumber: "99748115",
            registrationNumber: "7123456",
            registrationDate: "2028-03-01",
            status: "Registered",
            noticeOfAllowanceDate: "2026-10-13",
          }),
      };
    }
    return { ok: false, status: 404, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
  }) as typeof fetch;
  try {
    const live = await refreshTsdr({ actorEmail: "service@ifcdc.org", source: "manual", force: true });
    assert.equal(live.connectivity, "live_read");
    const stillSm = await getIntellectualPropertyDashboard();
    assert.equal(stillSm.mark.symbol, "℠");
    const approved = await approveRegisteredSymbol("service@ifcdc.org");
    assert.equal(approved.ok, true);
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.mark.symbol, "®");
    assert.equal(dash.souDeadline.dueAt, "2027-04-13");
    assert.equal(dash.souDeadline.source, "tsdr_noa");
    assert.equal(dash.odp.connectivity, "unverified");
  } finally {
    globalThis.fetch = original;
  }
});

test("evidence capture rejects non-ifcdc.org URLs", async () => {
  const res = await call("/evidence", "POST", { url: "https://example.com/" });
  assert.equal(res.status, 400);
});

test("public HTML and JS include ℠ and TSDR link", () => {
  const html = readFileSync(path.join(process.cwd(), "public/cdc-home.html"), "utf8");
  const js = readFileSync(path.join(process.cwd(), "public/website.js"), "utf8");
  assert.match(html, /℠/);
  assert.match(html, /tsdr\.uspto\.gov/);
  assert.match(html, /99748115/);
  assert.doesNotMatch(html, /®/);
  assert.match(js, /tsdrapi|tsdr\.uspto\.gov/);
  assert.match(js, /℠/);
});
