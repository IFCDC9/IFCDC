import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED,
  IFCDC_NOA_DATE_CONFIRMED,
  IFCDC_TRADEMARK_SERIAL,
  USPTO_ODP_API_ORIGIN,
  USPTO_ODP_AUTH_PROBE_PATH,
  USPTO_ODP_SERIAL_PROBE_PATH,
  USPTO_ODP_TMD_PUBLIC_URL,
  USPTO_ODP_TMD_SEARCH_PATH,
  canEnableRegisteredSymbol,
  classifyOdpHttpResponse,
  classifyTsdrHttpFailure,
  isOdpSearchEnvelope,
  odpClassificationLabel,
  USPTO_ODP_MONITOR_PAGE_SIZE,
  countGrantedSouExtensions,
  extractNoticeOfAllowanceDateFromOfficialXml,
  fingerprintOdpDecisions,
  isAllowedEvidenceUrl,
  isRegistrationNumber,
  parseTsdrSnapshot,
  publicMarkSymbol,
  reconcileSouOrExtensionDeadline,
  statementOfUseOrExtensionDue,
  validateFounderUsptoImport,
} from "../shared/ifcdcIntellectualProperty";

const dir = mkdtempSync(path.join(tmpdir(), "ifcdc-ip-"));
process.env.NODE_ENV = "test";
process.env.TZ = "UTC";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.MASTER_OWNER_EMAIL = "service@ifcdc.org";
process.env.USPTO_TSDR_API_KEY = "test-tsdr-key";

/** Frozen "now" 7 days before SOU due 2026-12-05 (NOA 2026-06-05 + 6 months). Test-only. */
const DEADLINE_ALERT_FROZEN_NOW = "2026-11-28T12:00:00.000Z";

function freezeNowIso(iso: string): () => void {
  const frozen = Date.parse(iso);
  const originalNow = Date.now;
  Date.now = () => frozen;
  return () => {
    Date.now = originalNow;
  };
}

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

test("TMEP 1108.01 SOU windows are measured from original NOA, not extension filing dates", () => {
  assert.equal(statementOfUseOrExtensionDue(IFCDC_NOA_DATE_CONFIRMED, 0), IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED);
  assert.equal(statementOfUseOrExtensionDue("2026-10-13"), "2027-04-13");
  assert.equal(statementOfUseOrExtensionDue("20261013"), "2027-04-13");
  assert.equal(statementOfUseOrExtensionDue("2026-10-13", 1), "2027-10-13");
  const mayFiling = reconcileSouOrExtensionDeadline(
    parseTsdrSnapshot({
      noticeOfAllowanceDate: "2026-10-13",
      extensionGrantedDate: "2027-05-01",
    }),
  );
  assert.equal(mayFiling.dueAt, "2027-10-13");
  assert.notEqual(mayFiling.dueAt, "2027-11-01");
  assert.equal(mayFiling.dueAtAuthority, "calculated_deadline");
  assert.equal(mayFiling.noticeOfAllowanceAuthority, "confirmed_uspto");
  assert.equal(mayFiling.grantedExtensionCount, 1);
});

test("ODP JSON 404 is connected-empty only with documented empty-search evidence", () => {
  const empty = classifyOdpHttpResponse({
    httpStatus: 404,
    contentType: "application/json",
    bodyText: JSON.stringify({
      code: "404",
      message: "Not Found",
      detailedMessage: "No matching records found",
      requestIdentifier: "07c5c24d-bf8e-458c-9427-a038500d6e98",
      errorDetails: "No matching records found",
    }),
  });
  assert.equal(empty.classification, "connected_no_matching_records");
  assert.equal(empty.connectivity, "live_read");
  assert.equal(empty.bodyKind, "json");
  assert.equal(empty.requestIdentifier, "07c5c24d-bf8e-458c-9427-a038500d6e98");
  assert.equal(odpClassificationLabel(empty.classification), "Connected — no matching records");

  const json404NoEvidence = classifyOdpHttpResponse({
    httpStatus: 404,
    contentType: "application/json",
    bodyText: JSON.stringify({
      code: "404",
      message: "Not Found",
      requestIdentifier: "07c5c24d-bf8e-458c-9427-a038500d6e98",
    }),
  });
  assert.equal(json404NoEvidence.classification, "unverified");
  assert.equal(json404NoEvidence.connectivity, "unverified");
  assert.equal(json404NoEvidence.bodyKind, "json");
  assert.notEqual(json404NoEvidence.classification, "connected_no_matching_records");

  const html = classifyOdpHttpResponse({
    httpStatus: 404,
    contentType: "text/html",
    bodyText: "<html><title>404 - Not Found</title></html>",
  });
  assert.equal(html.classification, "endpoint_unavailable");
  assert.equal(html.connectivity, "unverified");
  assert.equal(html.bodyKind, "html");
  assert.equal(odpClassificationLabel(html.classification), "Endpoint unavailable");

  const opaque = classifyOdpHttpResponse({
    httpStatus: 404,
    contentType: "application/json",
    bodyText: JSON.stringify({ message: "missing" }),
  });
  assert.equal(opaque.classification, "unverified");
  assert.notEqual(opaque.classification, "connected_no_matching_records");

  const auth = classifyOdpHttpResponse({
    httpStatus: 403,
    contentType: "application/json",
    bodyText: JSON.stringify({ message: "Forbidden" }),
  });
  assert.equal(auth.classification, "authentication_failed");

  const limited = classifyOdpHttpResponse({
    httpStatus: 429,
    contentType: "application/json",
    bodyText: "{}",
  });
  assert.equal(limited.classification, "rate_limited");
});

test("ODP HTTP 200 is Connected only after search-envelope schema validation", () => {
  const hits = classifyOdpHttpResponse({
    httpStatus: 200,
    contentType: "application/json",
    bodyText: JSON.stringify({ count: 1, trademarkDecisionsDataBag: [{ serialNumber: "1" }] }),
  });
  assert.equal(hits.classification, "connected_records_found");
  assert.equal(hits.connectivity, "live_read");
  assert.equal(isOdpSearchEnvelope({ count: 1, trademarkDecisionsDataBag: [{ serialNumber: "1" }] }), true);

  const emptyEnvelope = classifyOdpHttpResponse({
    httpStatus: 200,
    contentType: "application/json",
    bodyText: JSON.stringify({ count: 0, trademarkDecisionsDataBag: [] }),
  });
  assert.equal(emptyEnvelope.classification, "connected_no_matching_records");

  const arrayHits = classifyOdpHttpResponse({
    httpStatus: 200,
    contentType: "application/json",
    bodyText: JSON.stringify([{ serialNumber: "99748115" }]),
  });
  assert.equal(arrayHits.classification, "connected_records_found");

  const unknownJson = classifyOdpHttpResponse({
    httpStatus: 200,
    contentType: "application/json",
    bodyText: JSON.stringify({ hello: "world", status: "ok" }),
  });
  assert.equal(unknownJson.classification, "unverified");
  assert.equal(unknownJson.connectivity, "unverified");
  assert.equal(isOdpSearchEnvelope({ hello: "world" }), false);

  const html200 = classifyOdpHttpResponse({
    httpStatus: 200,
    contentType: "text/html",
    bodyText: "<html><title>USPTO</title></html>",
  });
  assert.equal(html200.classification, "endpoint_unavailable");
  assert.notEqual(html200.connectivity, "live_read");

  const empty200 = classifyOdpHttpResponse({
    httpStatus: 200,
    contentType: "application/json",
    bodyText: "",
  });
  assert.equal(empty200.classification, "endpoint_unavailable");
  assert.notEqual(empty200.connectivity, "live_read");
});

test("ODP fingerprints use identifiers/dates/types/content, not counts alone", () => {
  const a = fingerprintOdpDecisions({
    count: 2,
    trademarkDecisionsDataBag: [
      {
        documentIdentifier: "aaa",
        decisionActionDate: "2026-07-01",
        documentTypeDescriptionText: "Petition to director - granted",
        serialNumber: "99748115",
        ocrSearchText: "alpha",
      },
      {
        documentIdentifier: "bbb",
        decisionActionDate: "2026-07-02",
        documentTypeDescriptionText: "Administrative",
        serialNumber: "99748115",
        ocrSearchText: "beta",
      },
    ],
  });
  const b = fingerprintOdpDecisions({
    count: 2,
    trademarkDecisionsDataBag: [
      {
        documentIdentifier: "aaa",
        decisionActionDate: "2026-07-01",
        documentTypeDescriptionText: "Petition to director - granted",
        serialNumber: "99748115",
        ocrSearchText: "alpha-CHANGED",
      },
      {
        documentIdentifier: "bbb",
        decisionActionDate: "2026-07-02",
        documentTypeDescriptionText: "Administrative",
        serialNumber: "99748115",
        ocrSearchText: "beta",
      },
    ],
  });
  assert.notEqual(a, b);
  assert.equal(a.includes("aaa"), true);
  assert.equal(JSON.stringify({ count: 2 }) === JSON.stringify({ count: 2 }), true);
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
  probeOdpConnection,
  probeTsdrConnection,
  persistSouDeadlineFromTsdr,
  maybeSendDeadlineAlerts,
  importFounderOfficialDocument,
  confirmFounderVerifiedNoa,
  resetIntellectualPropertyConnectionGuards,
  intellectualPropertyConnectionGuardState,
  setIntellectualPropertyAlertMailer,
  usptoOdpHubCardStatus,
} = await import("../server/hq/intellectualPropertyEngine");

function jsonFetchResponse(status: number, body: unknown, contentType = "application/json") {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? contentType : null) },
    text: async () => text,
    json: async () => body,
  };
}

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
    assert.equal(dash.souDeadline.dueAt, null);
    assert.equal(dash.souDeadline.source, "tsdr_registered");
    assert.equal(dash.odp.connectivity, "unverified");
  } finally {
    globalThis.fetch = original;
  }
});

test("ODP connection test succeeds without a TSDR key", async () => {
  const priorTsdr = process.env.USPTO_TSDR_API_KEY;
  const priorOdp = process.env.USPTO_ODP_API_KEY;
  process.env.USPTO_TSDR_API_KEY = "";
  process.env.USPTO_ODP_API_KEY = "odp-only-key";
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input);
    assert.equal(href.includes("tsdrapi.uspto.gov"), false, href);
    assert.match(href, /:\/\/api\.uspto\.gov/);
    return jsonFetchResponse(200, { count: 1, trademarkDecisionsDataBag: [{ serialNumber: "00000000" }] });
  }) as typeof fetch;
  try {
    const result = await probeOdpConnection({ actorEmail: "service@ifcdc.org", source: "connection_test" });
    assert.equal(result.connectivity, "live_read");
    assert.equal(result.auth?.classification, "connected_records_found");
    assert.equal(result.serial?.classification, "connected_records_found");
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.odp.connectivity, "live_read");
    assert.equal(dash.odp.classification, "connected_records_found");
    assert.equal(dash.tsdr.apiKeyConfigured, false);
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_TSDR_API_KEY = priorTsdr;
    process.env.USPTO_ODP_API_KEY = priorOdp;
  }
});

test("TSDR connection test does not require an ODP key", async () => {
  const priorOdp = process.env.USPTO_ODP_API_KEY;
  process.env.USPTO_ODP_API_KEY = "";
  process.env.USPTO_TSDR_API_KEY = "test-tsdr-key";
  const original = globalThis.fetch;
  let odpCalled = false;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input);
    if (href.includes("://api.uspto.gov")) {
      odpCalled = true;
      return { ok: false, status: 401, json: async () => ({}) };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ serialNumber: "99748115", noticeOfAllowanceDate: "2026-10-13" }),
    };
  }) as typeof fetch;
  try {
    const result = await probeTsdrConnection({ actorEmail: "service@ifcdc.org" });
    assert.equal(result.connectivity, "live_read", result.message);
    assert.equal(odpCalled, false);
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.tsdr.connectivity, "live_read");
    assert.equal(dash.odp.apiKeyConfigured, false);
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_ODP_API_KEY = priorOdp;
  }
});

test("cached TSDR success is not connection health after a failed probe", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: false, status: 401, text: async () => "" })) as typeof fetch;
  try {
    const result = await probeTsdrConnection({ actorEmail: "service@ifcdc.org" });
    assert.equal(result.connectivity, "unverified");
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.tsdr.connectivity, "unverified");
    assert.equal(dash.tsdr.cachedReadUnverified, true);
    assert.ok(dash.tsdr.lastLiveReadAt);
    assert.match(dash.tsdr.lastError || "", /cached|unverified/i);
  } finally {
    globalThis.fetch = original;
  }
});

test("deadline alerts are unique per window and not marked delivered on mail failure", async () => {
  const restoreNow = freezeNowIso(DEADLINE_ALERT_FROZEN_NOW);
  await persistSouDeadlineFromTsdr(parseTsdrSnapshot({ noticeOfAllowanceDate: "2026-06-05" }));
  let sends = 0;
  setIntellectualPropertyAlertMailer(async () => {
    sends += 1;
    return { success: true, messageId: "test" };
  });
  try {
    const first = await maybeSendDeadlineAlerts();
    assert.equal(first.sent, 3);
    const second = await maybeSendDeadlineAlerts();
    assert.equal(second.sent, 0);
    assert.ok(second.skipped >= 3);
    assert.equal(sends, 3);
    const dash = await getIntellectualPropertyDashboard();
    const sentRows = dash.souDeadline.alertsSent as Array<{ channel?: string }>;
    assert.equal(sentRows.filter((r) => r.channel === "in_app").length, 3);
    assert.equal(sentRows.filter((r) => r.channel === "email").length, 3);

    await persistSouDeadlineFromTsdr(parseTsdrSnapshot({
      noticeOfAllowanceDate: "2026-06-06",
      status: "Abandoned",
      abandonmentDate: "2026-11-01",
    }));
    const afterAbandon = await maybeSendDeadlineAlerts();
    assert.equal(afterAbandon.sent, 0);
    const cancelled = await getIntellectualPropertyDashboard();
    assert.equal(cancelled.souDeadline.dueAt, null);
    assert.equal((cancelled.souDeadline.alertsSent as unknown[]).length, 0);
  } finally {
    setIntellectualPropertyAlertMailer(null);
    restoreNow();
  }
});

test("email failure does not duplicate in-app alerts; retry email only", async () => {
  const restoreNow = freezeNowIso(DEADLINE_ALERT_FROZEN_NOW);
  await persistSouDeadlineFromTsdr(parseTsdrSnapshot({ noticeOfAllowanceDate: "2026-06-05" }));
  setIntellectualPropertyAlertMailer(async () => ({ success: false, error: "provider down" }));
  try {
    const failed = await maybeSendDeadlineAlerts();
    assert.equal(failed.sent, 0);
    assert.equal(failed.failed, 3);
    assert.equal(failed.inAppDelivered, 3);
    const dash = await getIntellectualPropertyDashboard();
    const rows = dash.souDeadline.alertsSent as Array<{ channel?: string }>;
    assert.equal(rows.filter((r) => r.channel === "in_app").length, 3);
    assert.equal(rows.filter((r) => r.channel === "email").length, 0);
    setIntellectualPropertyAlertMailer(async () => ({ success: true, messageId: "retry" }));
    const retry = await maybeSendDeadlineAlerts();
    assert.equal(retry.sent, 3);
    assert.equal(retry.inAppDelivered, 0);
    const after = await getIntellectualPropertyDashboard();
    const afterRows = after.souDeadline.alertsSent as Array<{ channel?: string }>;
    assert.equal(afterRows.filter((r) => r.channel === "in_app").length, 3);
    assert.equal(afterRows.filter((r) => r.channel === "email").length, 3);
  } finally {
    setIntellectualPropertyAlertMailer(null);
    restoreNow();
  }
});

test("reconcile cancels SOU alerts on registration and adds six-month windows from original NOA", () => {
  const registered = reconcileSouOrExtensionDeadline(parseTsdrSnapshot({
    registrationNumber: "7123456",
    registrationDate: "2028-03-01",
    noticeOfAllowanceDate: "2026-10-13",
  }));
  assert.equal(registered.active, false);
  assert.equal(registered.source, "tsdr_registered");
  const extension = reconcileSouOrExtensionDeadline(parseTsdrSnapshot({
    noticeOfAllowanceDate: "2026-10-13",
    grantedExtensionCount: 1,
  }));
  assert.equal(extension.active, true);
  assert.equal(extension.dueAt, "2027-10-13");
  assert.equal(extension.source, "tsdr_extension");
  assert.equal(extension.dueAtAuthority, "calculated_deadline");
});

test("evidence capture rejects non-ifcdc.org URLs", async () => {
  const res = await call("/evidence", "POST", { url: "https://example.com/" });
  assert.equal(res.status, 400);
});

test("connection tests reject overlap and enforce cooldown per connector", async () => {
  resetIntellectualPropertyConnectionGuards();
  const original = globalThis.fetch;
  let releaseTsdr: (() => void) | undefined;
  const tsdrHold = new Promise<void>((resolve) => {
    releaseTsdr = resolve;
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = String(input);
    if (href.includes("127.0.0.1") || href.includes("localhost")) {
      return original(input, init);
    }
    if (href.includes("tsdrapi")) {
      await tsdrHold;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ serialNumber: "99748115", noticeOfAllowanceDate: "2026-10-13" }),
      };
    }
    return jsonFetchResponse(200, { count: 0, trademarkDecisionsDataBag: [] });
  }) as typeof fetch;
  try {
    const first = probeTsdrConnection({ actorEmail: "service@ifcdc.org", enforceGuards: true });
    for (let i = 0; i < 80 && !intellectualPropertyConnectionGuardState().tsdrInFlight; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(intellectualPropertyConnectionGuardState().tsdrInFlight, true);
    const overlap = await probeTsdrConnection({ actorEmail: "service@ifcdc.org", enforceGuards: true });
    assert.match(overlap.message, /in flight/i);
    const overlapHttp = await call("/tsdr/test", "POST", {});
    assert.equal(overlapHttp.status, 429);
    releaseTsdr?.();
    const done = await first;
    assert.equal(done.connectivity, "live_read");
    const cooled = await probeTsdrConnection({ actorEmail: "service@ifcdc.org", enforceGuards: true });
    assert.match(cooled.message, /cooldown/i);
    const odpOverlapA = probeOdpConnection({
      actorEmail: "service@ifcdc.org",
      source: "connection_test",
      enforceGuards: true,
    });
    for (let i = 0; i < 80 && !intellectualPropertyConnectionGuardState().odpInFlight; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const odpOverlapB = await probeOdpConnection({
      actorEmail: "service@ifcdc.org",
      source: "connection_test",
      enforceGuards: true,
    });
    assert.match(odpOverlapB.message, /in flight|cooldown/i);
    await odpOverlapA;
  } finally {
    globalThis.fetch = original;
    resetIntellectualPropertyConnectionGuards();
  }
});

test("filed SOU extensions do not advance the TMEP clock; granted extensions do", () => {
  const filed = parseTsdrSnapshot({
    noticeOfAllowanceDate: "2026-10-13",
    events: [
      {
        documentDescription: "Request for Extension of Time to File a Statement of Use filed",
        date: "2027-03-01",
      },
    ],
    extensionRequestNumber: 1,
    extensionOfTimeFiledDate: "2027-03-01",
  });
  assert.equal(filed.grantedExtensionCount, 0);
  assert.equal(countGrantedSouExtensions({ extensionRequestNumber: 1, status: "Extension of Time pending" }), 0);
  const filedReconciled = reconcileSouOrExtensionDeadline(filed);
  assert.equal(filedReconciled.dueAt, IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED);
  assert.equal(filedReconciled.grantedExtensionCount, 0);
  const granted = reconcileSouOrExtensionDeadline(
    parseTsdrSnapshot({
      noticeOfAllowanceDate: "2026-10-13",
      events: [{ documentDescription: "Extension of Time Granted", date: "2027-03-01" }],
    }),
  );
  assert.equal(granted.grantedExtensionCount, 1);
  assert.equal(granted.dueAt, "2027-10-13");
  assert.equal(granted.dueAtAuthority, "calculated_deadline");
});

test("Founder-only official document import validates PDF/XML and records provenance", async () => {
  const pdf = Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n", "latin1");
  const ok = validateFounderUsptoImport(pdf, "NOA-99748115.pdf");
  assert.equal(ok.ok, true);
  const jpeg = validateFounderUsptoImport(Buffer.from([0xff, 0xd8, 0xff]), "photo.jpg");
  assert.equal(jpeg.ok, false);
  const unauth = await call("/documents/import", "POST", { fileName: "NOA.pdf", base64: pdf.toString("base64") }, "");
  assert.equal(unauth.status, 401);
  const staffDenied = await call("/documents/import", "POST", { fileName: "NOA.pdf", base64: pdf.toString("base64") }, staff);
  assert.equal(staffDenied.status, 403);
  const imported = await importFounderOfficialDocument({
    actorEmail: "service@ifcdc.org",
    fileName: "Notice-of-Allowance.pdf",
    base64: pdf.toString("base64"),
  });
  assert.equal(imported.ok, true);
  const dash = await getIntellectualPropertyDashboard();
  const row = (dash.documents as Array<{ source?: string; original_filename?: string; sha256?: string }>).find(
    (d) => d.source === "manual_founder_import",
  );
  assert.ok(row);
  assert.equal(row?.original_filename, "Notice-of-Allowance.pdf");
  assert.ok(row?.sha256);
});

test("concurrent email workers cannot send duplicate deadline alerts", async () => {
  const restoreNow = freezeNowIso(DEADLINE_ALERT_FROZEN_NOW);
  await persistSouDeadlineFromTsdr(parseTsdrSnapshot({ noticeOfAllowanceDate: "2026-06-05" }));
  let sends = 0;
  setIntellectualPropertyAlertMailer(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    sends += 1;
    return { success: true, messageId: `concurrent-${sends}` };
  });
  try {
    const [a, b] = await Promise.all([maybeSendDeadlineAlerts(), maybeSendDeadlineAlerts()]);
    assert.equal(a.sent + b.sent, 3);
    assert.equal(sends, 3);
    const dash = await getIntellectualPropertyDashboard();
    const rows = dash.souDeadline.alertsSent as Array<{ channel?: string }>;
    assert.equal(rows.filter((r) => r.channel === "email").length, 3);
    assert.equal(rows.filter((r) => r.channel === "in_app").length, 3);
  } finally {
    setIntellectualPropertyAlertMailer(null);
    restoreNow();
  }
});

test("SOU alerts stay silent after calculated due date; production skip is unchanged", async () => {
  const engine = readFileSync(new URL("../server/hq/intellectualPropertyEngine.ts", import.meta.url), "utf8");
  assert.match(engine, /if \(daysUntil < 0\) return counts;/);
  const restoreNow = freezeNowIso("2026-12-06T12:00:00.000Z");
  try {
    await persistSouDeadlineFromTsdr(parseTsdrSnapshot({ noticeOfAllowanceDate: "2026-06-05" }));
    const result = await maybeSendDeadlineAlerts();
    assert.equal(result.sent, 0);
    assert.equal(result.inAppDelivered, 0);
  } finally {
    restoreNow();
  }
});

test("Founder-confirmed official NOA supports calculated deadlines without live TSDR API", async () => {
  const priorTsdr = process.env.USPTO_TSDR_API_KEY;
  process.env.USPTO_TSDR_API_KEY = "";
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = String(input);
    if (href.includes("127.0.0.1") || href.includes("localhost")) return original(input, init);
    return { ok: false, status: 401, text: async () => "" };
  }) as typeof fetch;
  const xml = `<?xml version="1.0"?><case><noticeOfAllowanceDate>2026-10-13</noticeOfAllowanceDate></case>`;
  assert.equal(extractNoticeOfAllowanceDateFromOfficialXml(xml), IFCDC_NOA_DATE_CONFIRMED);
  try {
    await probeTsdrConnection({ actorEmail: "service@ifcdc.org" });
    await persistSouDeadlineFromTsdr(parseTsdrSnapshot({ status: "Pending" }));
    const imported = await importFounderOfficialDocument({
      actorEmail: "service@ifcdc.org",
      fileName: "NOA-99748115.xml",
      base64: Buffer.from(xml, "utf8").toString("base64"),
    });
    assert.equal(imported.ok, true);
    const before = await getIntellectualPropertyDashboard();
    assert.equal(before.tsdr.connectivity, "unverified");
    const denied = await confirmFounderVerifiedNoa({
      actorEmail: "service@ifcdc.org",
      documentId: imported.id!,
      confirm: false,
    });
    assert.equal(denied.ok, false);
    const confirmed = await confirmFounderVerifiedNoa({
      actorEmail: "service@ifcdc.org",
      documentId: imported.id!,
      confirm: true,
    });
    assert.equal(confirmed.ok, true);
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.tsdr.connectivity, "unverified");
    assert.equal(dash.souDeadline.noticeOfAllowanceDate, IFCDC_NOA_DATE_CONFIRMED);
    assert.equal(dash.souDeadline.dueAt, IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED);
    assert.equal(dash.souDeadline.dueAtAuthority, "calculated_deadline");
    assert.equal(dash.souDeadline.noaVerificationMethod, "manual_founder_verification");
    assert.match(String(dash.souDeadline.noaVerificationLabel), /Manual Founder verification/i);
    assert.match(String(dash.souDeadline.noaVerificationLabel), /not a live TSDR API/i);
    assert.match(String(dash.souDeadline.dueAtLabel), /Calculated/i);
    assert.equal(dash.souDeadline.source, "founder_verified_noa");
    const mismatch = await importFounderOfficialDocument({
      actorEmail: "service@ifcdc.org",
      fileName: "wrong-noa.xml",
      base64: Buffer.from(`<?xml version="1.0"?><noticeOfAllowanceDate>2025-01-01</noticeOfAllowanceDate>`, "utf8").toString("base64"),
    });
    const rejected = await confirmFounderVerifiedNoa({
      actorEmail: "service@ifcdc.org",
      documentId: mismatch.id!,
      confirm: true,
    });
    assert.equal(rejected.ok, false);
    const kept = await persistSouDeadlineFromTsdr(parseTsdrSnapshot({ status: "Pending" }));
    assert.equal(kept.source, "founder_verified_noa");
    const alerts = await maybeSendDeadlineAlerts();
    assert.ok(alerts.sent + alerts.skipped + alerts.failed >= 0);
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_TSDR_API_KEY = priorTsdr;
  }
});

test("manual and scheduled TSDR refresh share in-flight and cooldown with Test TSDR", async () => {
  resetIntellectualPropertyConnectionGuards();
  const original = globalThis.fetch;
  let releaseHold: (() => void) | undefined;
  const hold = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = String(input);
    if (href.includes("127.0.0.1") || href.includes("localhost")) return original(input, init);
    if (href.includes("tsdrapi")) {
      await hold;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ serialNumber: "99748115", noticeOfAllowanceDate: "2026-10-13" }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ count: 0 }) };
  }) as typeof fetch;
  try {
    const first = refreshTsdr({ actorEmail: "service@ifcdc.org", source: "manual", force: true });
    for (let i = 0; i < 80 && !intellectualPropertyConnectionGuardState().tsdrInFlight; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(intellectualPropertyConnectionGuardState().tsdrInFlight, true);
    const scheduled = await refreshTsdr({ actorEmail: "system@ifcdc.org", source: "scheduled" });
    assert.equal(scheduled.skipped, true);
    assert.match(scheduled.message, /skipped|in flight/i);
    const overlapTest = await probeTsdrConnection({ actorEmail: "service@ifcdc.org", enforceGuards: true });
    assert.match(overlapTest.message, /in flight/i);
    const overlapHttp = await call("/tsdr/refresh", "POST", {});
    assert.equal(overlapHttp.status, 429);
    releaseHold?.();
    const done = await first;
    assert.equal(done.connectivity, "live_read");
    const cooled = await refreshTsdr({ actorEmail: "service@ifcdc.org", source: "manual" });
    assert.match(cooled.message, /cooldown/i);
    const cooledHttp = await call("/tsdr/refresh", "POST", {});
    assert.equal(cooledHttp.status, 429);
  } finally {
    globalThis.fetch = original;
    resetIntellectualPropertyConnectionGuards();
  }
});

test("ODP path is independent of TSDR and uses official api.uspto.gov search", async () => {
  assert.equal(USPTO_ODP_TMD_PUBLIC_URL, "https://data.uspto.gov/apis/trademark-decisions/search");
  assert.equal(USPTO_ODP_API_ORIGIN, "https://api.uspto.gov");
  assert.equal(USPTO_ODP_TMD_SEARCH_PATH, "/api/v1/trademark/decision-proceeding/search");
  assert.equal(USPTO_ODP_AUTH_PROBE_PATH, "/api/v1/trademark/decision-proceeding/search?limit=1");
  assert.equal(USPTO_ODP_MONITOR_PAGE_SIZE, 25);
  assert.equal(
    USPTO_ODP_SERIAL_PROBE_PATH,
    `/api/v1/trademark/decision-proceeding/search?q=serialNumber:${IFCDC_TRADEMARK_SERIAL}&offset=0&limit=${USPTO_ODP_MONITOR_PAGE_SIZE}`,
  );
  assert.doesNotMatch(USPTO_ODP_SERIAL_PROBE_PATH, /limit=1/);
  const priorTsdr = process.env.USPTO_TSDR_API_KEY;
  const priorOdp = process.env.USPTO_ODP_API_KEY;
  process.env.USPTO_TSDR_API_KEY = "";
  process.env.USPTO_ODP_API_KEY = "odp-only-key";
  const original = globalThis.fetch;
  const hrefs: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = String(input);
    hrefs.push(href);
    assert.equal(href.includes("tsdrapi.uspto.gov"), false, href);
    assert.equal((init?.headers as Record<string, string>)?.["X-API-KEY"], "odp-only-key");
    if (href.endsWith(USPTO_ODP_AUTH_PROBE_PATH)) {
      return jsonFetchResponse(200, { count: 1, trademarkDecisionsDataBag: [{ serialNumber: "88535467" }] });
    }
    if (href.endsWith(USPTO_ODP_SERIAL_PROBE_PATH)) {
      return jsonFetchResponse(404, {
        code: "404",
        message: "Not Found",
        detailedMessage: "No matching records found",
        requestIdentifier: "be7db161-1111-2222-3333-444444444444",
        errorDetails: "No matching records found",
      });
    }
    throw new Error(`unexpected ODP URL ${href}`);
  }) as typeof fetch;
  try {
    const result = await probeOdpConnection({ actorEmail: "service@ifcdc.org", source: "connection_test" });
    assert.deepEqual(hrefs, [
      `${USPTO_ODP_API_ORIGIN}${USPTO_ODP_AUTH_PROBE_PATH}`,
      `${USPTO_ODP_API_ORIGIN}${USPTO_ODP_SERIAL_PROBE_PATH}`,
    ]);
    assert.equal(result.connectivity, "live_read");
    assert.equal(result.auth?.classification, "connected_records_found");
    assert.equal(result.serial?.classification, "connected_no_matching_records");
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.odp.connectivity, "live_read");
    assert.equal(dash.odp.authProbe.classification, "connected_records_found");
    assert.equal(dash.odp.serialProbe.classification, "connected_no_matching_records");
    assert.equal(dash.odp.serialProbe.requestIdentifier, "be7db161-1111-2222-3333-444444444444");
    assert.equal(dash.tsdr.apiKeyConfigured, false);
    assert.equal(dash.mark.publicDisplay, "IFCDC℠");
    assert.equal(usptoOdpHubCardStatus(dash.odp.classification).status, "connected");
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_TSDR_API_KEY = priorTsdr;
    process.env.USPTO_ODP_API_KEY = priorOdp;
  }
});

test("failed ODP auth probe does not query serial 99748115", async () => {
  resetIntellectualPropertyConnectionGuards();
  const priorOdp = process.env.USPTO_ODP_API_KEY;
  process.env.USPTO_ODP_API_KEY = "odp-only-key";
  const original = globalThis.fetch;
  const hrefs: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    hrefs.push(String(input));
    return jsonFetchResponse(401, { message: "Unauthorized" });
  }) as typeof fetch;
  try {
    const result = await probeOdpConnection({ actorEmail: "service@ifcdc.org", enforceGuards: false });
    assert.equal(result.classification, "authentication_failed");
    assert.equal(result.serial, null);
    assert.equal(hrefs.length, 1);
    assert.match(hrefs[0], /limit=1/);
    assert.doesNotMatch(hrefs[0], /99748115/);
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_ODP_API_KEY = priorOdp;
  }
});

test("IP Center ODP connection test is Founder-gated", async () => {
  assert.equal((await call("/odp/test", "POST", {}, "")).status, 401);
  assert.equal((await call("/odp/test", "POST", {}, staff)).status, 403);
});

test("trademark serial monitoring does not use limit=1 and paginates", async () => {
  resetIntellectualPropertyConnectionGuards();
  const priorOdp = process.env.USPTO_ODP_API_KEY;
  process.env.USPTO_ODP_API_KEY = "odp-only-key";
  const original = globalThis.fetch;
  const hrefs: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input);
    hrefs.push(href);
    if (href.includes("limit=1") && !href.includes("serialNumber")) {
      return jsonFetchResponse(200, { count: 1, trademarkDecisionsDataBag: [{ serialNumber: "1" }] });
    }
    if (href.includes("offset=0")) {
      return jsonFetchResponse(200, {
        count: 26,
        trademarkDecisionsDataBag: Array.from({ length: 25 }, (_, i) => ({ serialNumber: String(i + 1) })),
      });
    }
    if (href.includes("offset=25")) {
      return jsonFetchResponse(200, { count: 26, trademarkDecisionsDataBag: [{ serialNumber: "26" }] });
    }
    throw new Error(`unexpected ODP URL ${href}`);
  }) as typeof fetch;
  try {
    const result = await probeOdpConnection({ actorEmail: "service@ifcdc.org", enforceGuards: false });
    const serialHrefs = hrefs.filter((href) => href.includes("serialNumber"));
    assert.equal(serialHrefs.length, 2);
    for (const href of serialHrefs) {
      assert.doesNotMatch(href, /[?&]limit=1(?:&|$)/);
      assert.match(href, /limit=25/);
      assert.match(href, /offset=/);
    }
    assert.equal(result.serial?.classification, "connected_records_found");
    assert.equal(result.serial?.count, 26);
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.odp.authProbe.classification, "connected_records_found");
    assert.equal(dash.odp.serialProbe.classification, "connected_records_found");
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_ODP_API_KEY = priorOdp;
  }
});

test("newer finished auth failure is not hidden by an older serial success", async () => {
  resetIntellectualPropertyConnectionGuards();
  const priorOdp = process.env.USPTO_ODP_API_KEY;
  process.env.USPTO_ODP_API_KEY = "odp-only-key";
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input);
    if (href.includes("serialNumber")) {
      return jsonFetchResponse(200, { count: 1, trademarkDecisionsDataBag: [{ serialNumber: IFCDC_TRADEMARK_SERIAL }] });
    }
    return jsonFetchResponse(200, { count: 1, trademarkDecisionsDataBag: [{ serialNumber: "1" }] });
  }) as typeof fetch;
  try {
    await probeOdpConnection({ actorEmail: "service@ifcdc.org", enforceGuards: false });
    const afterSuccess = await getIntellectualPropertyDashboard();
    assert.equal(afterSuccess.odp.authProbe.classification, "connected_records_found");
    assert.equal(afterSuccess.odp.serialProbe.classification, "connected_records_found");

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const href = String(input);
      assert.doesNotMatch(href, /serialNumber/, "failed auth must not query serial");
      return jsonFetchResponse(401, { message: "Unauthorized" });
    }) as typeof fetch;
    const failed = await probeOdpConnection({
      actorEmail: "service@ifcdc.org",
      enforceGuards: false,
      scope: "auth",
    });
    assert.equal(failed.auth?.classification, "authentication_failed");
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.odp.authProbe.classification, "authentication_failed");
    assert.equal(dash.odp.serialProbe.classification, "connected_records_found");
    assert.equal(dash.odp.classification, "authentication_failed");
    assert.notEqual(dash.odp.connectivity, "live_read");
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_ODP_API_KEY = priorOdp;
  }
});

test("stale slower auth success does not override a newer finished auth failure", async () => {
  resetIntellectualPropertyConnectionGuards();
  const priorOdp = process.env.USPTO_ODP_API_KEY;
  process.env.USPTO_ODP_API_KEY = "odp-only-key";
  const original = globalThis.fetch;
  let releaseSlow: (() => void) | undefined;
  const slowHold = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  let authCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input);
    if (href.includes("127.0.0.1") || href.includes("localhost")) {
      return original(input);
    }
    if (!href.includes("serialNumber")) {
      authCalls += 1;
      if (authCalls === 1) {
        await slowHold;
        return jsonFetchResponse(200, { count: 1, trademarkDecisionsDataBag: [{ serialNumber: "1" }] });
      }
      return jsonFetchResponse(403, { message: "Forbidden" });
    }
    return jsonFetchResponse(200, { count: 0, trademarkDecisionsDataBag: [] });
  }) as typeof fetch;
  try {
    const slow = probeOdpConnection({
      actorEmail: "service@ifcdc.org",
      enforceGuards: false,
      scope: "auth",
    });
    for (let i = 0; i < 80 && authCalls < 1; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const fast = await probeOdpConnection({
      actorEmail: "service@ifcdc.org",
      enforceGuards: false,
      scope: "auth",
    });
    assert.equal(fast.auth?.classification, "authentication_failed");
    releaseSlow?.();
    await slow;
    const dash = await getIntellectualPropertyDashboard();
    assert.equal(dash.odp.authProbe.classification, "authentication_failed");
  } finally {
    globalThis.fetch = original;
    process.env.USPTO_ODP_API_KEY = priorOdp;
    resetIntellectualPropertyConnectionGuards();
  }
});

test("AURA and Integrations Center expose classified ODP separately from TSDR", () => {
  const aura = readFileSync(path.join(process.cwd(), "server/hq/auraActionRegistry.ts"), "utf8");
  const hub = readFileSync(path.join(process.cwd(), "server/hq/integrationsHubEngine.ts"), "utf8");
  assert.match(aura, /id: "ip_odp_status"/);
  assert.match(aura, /id: "ip_odp_test"/);
  assert.match(aura, /ip_odp_status/);
  assert.match(aura.slice(aura.indexOf("id: \"ip_odp_test\"")), /Founder Mode required to test USPTO ODP/);
  assert.doesNotMatch(aura.slice(aura.lastIndexOf("STAGE_ONE_READ_IDS")), /ip_odp_test/);
  assert.match(hub, /id: "uspto_odp"/);
  assert.match(hub, /provider === "uspto_odp"/);
  assert.match(hub, /scope: "auth"/);
  assert.match(hub, /id: "uspto_tsdr"/);
  const integrationsRoutes = readFileSync(path.join(process.cwd(), "server/routes/integrations.routes.ts"), "utf8");
  assert.match(integrationsRoutes, /provider === "uspto_odp" \|\| provider === "uspto_tsdr"/);
  assert.match(integrationsRoutes, /Founder required to test USPTO connectivity/);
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
