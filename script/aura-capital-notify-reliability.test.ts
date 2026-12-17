/**
 * AURA Capital notification reliability — isolated paper ledger only.
 * Does not start the capital monitor interval, contact email/SMS providers, or enable live brokerage.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  capitalDailySummaryDecision,
  capitalZonedInstant,
} from "../server/hq/auraCapitalNotifySchedule.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aura-capital-notify-"));
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
process.env.AURA_CAPITAL_ENABLED = "true";
process.env.AURA_CAPITAL_LIVE_TRADING_ENABLED = "false";
process.env.AURA_CAPITAL_PAPER_TRADING_ENABLED = "false";
process.env.AURA_CAPITAL_ALPACA_PAPER_ROUTING = "false";
process.env.AURA_CAPITAL_SKIP_MARKET = "1";
process.env.AURA_CAPITAL_SKIP_WORKER_PROBE = "1";
process.env.AURA_CAPITAL_SKIP_BROKER_PROBE = "1";
process.env.AURA_CAPITAL_AI_ANALYSIS = "false";
delete process.env.AURA_CAPITAL_WEBHOOK_SECRET;
delete process.env.AURA_CAPITAL_NOTIFY_FILLS;
delete process.env.AURA_CAPITAL_NOTIFY_FAILURES;
fs.mkdirSync(process.env.IFCDC_DATA_DIR, { recursive: true });

const {
  emitCapitalNotify,
  retryUndeliveredCapitalNotifications,
  applyCapitalNotifyReceipt,
  refreshCapitalNotifyReceipt,
  capitalProductionReceiptQuery,
  setCapitalNotifyForTests,
  setCapitalChannelSendersForTests,
  setCapitalReceiptFetchForTests,
  ensureAuraCapitalTables,
  getCapitalDb,
  closeCapitalDbForTests,
  getCapitalMonitorSnapshot,
  tickCapitalMonitor,
  stopCapitalSignalMonitor,
  liveTradingStatus,
  LIVE_TRADING_HARD_BLOCK,
} = await import("../server/hq/auraCapitalIntelligence.ts");
const { closeDbForTests } = await import("../server/db.ts");

test.after(async () => {
  stopCapitalSignalMonitor();
  setCapitalChannelSendersForTests(null);
  setCapitalReceiptFetchForTests(null);
  setCapitalNotifyForTests(null);
  await closeCapitalDbForTests();
  await closeDbForTests();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("failed Founder notice stays retryable until the provider accepts it", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
    if (calls === 1) throw new Error("smtp_down");
  });

  const first = await emitCapitalNotify({
    kind: "fill",
    title: "paper fill",
    message: "simulated fill",
    dedupeKey: "fill|retry-once",
  });
  assert.equal(first.outcome, "failed");
  assert.equal(first.error, "smtp_down");

  const db = await getCapitalDb();
  const pendingFail = await db.get<{ status: string; attempts: number; last_error: string }>(
    `SELECT status, attempts, last_error FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
    "fill|retry-once",
  );
  assert.equal(pendingFail?.status, "failed");
  assert.equal(Number(pendingFail?.attempts), 1);
  assert.equal(pendingFail?.last_error, "smtp_down");

  const retry = await retryUndeliveredCapitalNotifications();
  assert.equal(retry.accepted, 1);
  assert.equal(retry.delivered, 0);
  assert.equal(retry.failed, 0);
  assert.equal(calls, 2);

  const second = await emitCapitalNotify({
    kind: "fill",
    title: "paper fill",
    message: "simulated fill",
    dedupeKey: "fill|retry-once",
  });
  assert.equal(second.outcome, "duplicate");
  assert.equal(calls, 2);

  const accepted = await db.get<{ status: string; delivered_at: string | null }>(
    `SELECT status, delivered_at FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
    "fill|retry-once",
  );
  assert.equal(accepted?.status, "accepted");
  assert.equal(accepted?.delivered_at, null);
});

test("provider success:false is not treated as delivered", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
    if (calls === 1) return { success: false, error: "provider_rejected" };
  });
  const failed = await emitCapitalNotify({
    kind: "risk",
    title: "drawdown",
    message: "paper drawdown",
    dedupeKey: "risk|provider-false",
  });
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.error, "provider_rejected");
  const retry = await retryUndeliveredCapitalNotifications();
  assert.equal(retry.accepted, 1);
  assert.equal(retry.delivered, 0);
  assert.equal(calls, 2);
  const again = await emitCapitalNotify({
    kind: "risk",
    title: "drawdown",
    message: "paper drawdown",
    dedupeKey: "risk|provider-false",
  });
  assert.equal(again.outcome, "duplicate");
  assert.equal(calls, 2);
});

test("in-flight pending notice is not sent twice", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO aura_capital_notify_dedupe
       (dedupe_key, created_at, kind, status, attempts, title, message, updated_at)
     VALUES (?, ?, 'failure', 'pending', 1, 'inflight', 'still sending', ?)`,
    "failure|inflight",
    now,
    now,
  );
  const result = await emitCapitalNotify({
    kind: "failure",
    title: "inflight",
    message: "still sending",
    dedupeKey: "failure|inflight",
  });
  assert.equal(result.outcome, "in_flight");
  assert.equal(calls, 0);
  const retry = await retryUndeliveredCapitalNotifications();
  assert.equal(retry.attempted, 0);
  assert.equal(calls, 0);
});

test("stale pending notice is retried without starting the monitor", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const stale = new Date(Date.now() - 120_000).toISOString();
  await db.run(
    `INSERT INTO aura_capital_notify_dedupe
       (dedupe_key, created_at, kind, status, attempts, title, message, updated_at)
     VALUES (?, ?, 'system', 'pending', 1, 'stale', 'crashed before receipt', ?)`,
    "system|stale",
    stale,
    stale,
  );
  const before = getCapitalMonitorSnapshot();
  assert.equal(before.running, false);
  const retry = await retryUndeliveredCapitalNotifications();
  assert.equal(retry.accepted, 1);
  assert.equal(retry.delivered, 0);
  assert.equal(calls, 1);
  assert.equal(getCapitalMonitorSnapshot().running, false);
});

test("exhausted failures are not sent again", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO aura_capital_notify_dedupe
       (dedupe_key, created_at, kind, status, attempts, title, message, updated_at, last_error)
     VALUES (?, ?, 'failure', 'failed', 5, 'exhausted', 'gave up', ?, 'smtp_down')`,
    "failure|exhausted",
    now,
    now,
  );
  const result = await emitCapitalNotify({
    kind: "failure",
    title: "exhausted",
    message: "gave up",
    dedupeKey: "failure|exhausted",
  });
  assert.equal(result.outcome, "exhausted");
  const retry = await retryUndeliveredCapitalNotifications();
  assert.equal(retry.attempted, 0);
  assert.equal(calls, 0);
});

test("historical dedupe rows stay recorded and are not labeled delivered", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO aura_capital_notify_dedupe (dedupe_key, created_at, kind) VALUES (?, ?, 'fill')`,
    "fill|legacy",
    now,
  );
  await db.run(
    `INSERT INTO aura_capital_notify_dedupe
       (dedupe_key, created_at, kind, status, attempts, delivered_at)
     VALUES (?, ?, 'fill', 'delivered', 0, NULL)`,
    "fill|false-delivered",
    now,
  );
  await db.run(
    `INSERT INTO aura_capital_notify_dedupe
       (dedupe_key, created_at, kind, status, attempts, delivered_at)
     VALUES (?, ?, 'fill', 'delivered', 1, ?)`,
    "fill|confirmed",
    now,
    now,
  );

  const legacy = await emitCapitalNotify({
    kind: "fill",
    title: "legacy",
    message: "already recorded before reliability columns",
    dedupeKey: "fill|legacy",
  });
  const unverified = await emitCapitalNotify({
    kind: "fill",
    title: "unverified",
    message: "old default must not count as delivered",
    dedupeKey: "fill|false-delivered",
  });
  const confirmed = await emitCapitalNotify({
    kind: "fill",
    title: "confirmed",
    message: "receipt already recorded",
    dedupeKey: "fill|confirmed",
  });
  assert.equal(legacy.outcome, "recorded");
  assert.equal(legacy.reason, "historical_unverified");
  assert.equal(unverified.outcome, "recorded");
  assert.notEqual(unverified.outcome, "delivered");
  assert.equal(confirmed.outcome, "duplicate");
  assert.equal(calls, 0);
  const rows = await db.all<{ dedupe_key: string; status: string }>(
    `SELECT dedupe_key, status FROM aura_capital_notify_dedupe WHERE dedupe_key IN ('fill|legacy', 'fill|false-delivered', 'fill|confirmed')`,
  );
  const status = Object.fromEntries(rows.map((row) => [row.dedupe_key, row.status]));
  assert.equal(status["fill|legacy"], "recorded");
  assert.equal(status["fill|false-delivered"], "recorded");
  assert.equal(status["fill|confirmed"], "delivered");
});

test("disabled kind and disabled module do not send", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  process.env.AURA_CAPITAL_NOTIFY_FILLS = "false";
  const kindOff = await emitCapitalNotify({
    kind: "fill",
    title: "off",
    message: "should not send",
    dedupeKey: "fill|kind-off",
  });
  delete process.env.AURA_CAPITAL_NOTIFY_FILLS;
  assert.equal(kindOff.outcome, "skipped");
  assert.equal(kindOff.reason, "kind_disabled");

  process.env.AURA_CAPITAL_ENABLED = "false";
  const moduleOff = await emitCapitalNotify({
    kind: "risk",
    title: "off",
    message: "module off",
    dedupeKey: "risk|module-off",
  });
  const retry = await retryUndeliveredCapitalNotifications();
  process.env.AURA_CAPITAL_ENABLED = "true";
  assert.equal(moduleOff.outcome, "skipped");
  assert.equal(moduleOff.reason, "module_disabled");
  assert.equal(retry.attempted, 0);
  assert.equal(calls, 0);
});

test("live brokerage stays hard-blocked and the monitor is not started", () => {
  process.env.AURA_CAPITAL_LIVE_TRADING_ENABLED = "true";
  const live = liveTradingStatus();
  process.env.AURA_CAPITAL_LIVE_TRADING_ENABLED = "false";
  assert.equal(LIVE_TRADING_HARD_BLOCK, true);
  assert.equal(live.enabled, false);
  assert.equal(live.hardBlock, true);
  assert.equal(live.brokerageConfigured, false);
  assert.equal(getCapitalMonitorSnapshot().running, false);
});

test("daily summary uses America/New_York, including daylight saving time", () => {
  const springBefore = capitalDailySummaryDecision(new Date("2026-03-07T21:14:00.000Z"));
  assert.equal(springBefore.nyDate, "2026-03-07");
  assert.equal(springBefore.due, false);
  assert.equal(springBefore.dedupeKey, "daily|2026-03-07");
  assert.equal(springBefore.scheduledAt, "2026-03-07T21:15:00.000Z");

  const springAt = capitalDailySummaryDecision(new Date("2026-03-07T21:15:00.000Z"));
  assert.equal(springAt.due, true);
  assert.equal(springAt.scheduledAt, "2026-03-07T21:15:00.000Z");

  const utcNextDayStillPreviousNy = capitalDailySummaryDecision(new Date("2026-03-08T01:30:00.000Z"));
  assert.equal(utcNextDayStillPreviousNy.nyDate, "2026-03-07");
  assert.equal(utcNextDayStillPreviousNy.due, true);
  assert.equal(utcNextDayStillPreviousNy.dedupeKey, "daily|2026-03-07");

  const springAfter = capitalDailySummaryDecision(new Date("2026-03-08T20:14:00.000Z"));
  assert.equal(springAfter.nyDate, "2026-03-08");
  assert.equal(springAfter.due, false);
  const springDue = capitalDailySummaryDecision(new Date("2026-03-08T20:15:00.000Z"));
  assert.equal(springDue.due, true);
  assert.equal(springDue.scheduledAt, "2026-03-08T20:15:00.000Z");
  assert.equal(capitalZonedInstant("2026-03-08", "02:30"), null);

  const fallBefore = capitalDailySummaryDecision(new Date("2026-10-31T20:15:00.000Z"));
  assert.equal(fallBefore.nyDate, "2026-10-31");
  assert.equal(fallBefore.due, true);
  assert.equal(fallBefore.scheduledAt, "2026-10-31T20:15:00.000Z");
  const fallAt = capitalDailySummaryDecision(new Date("2026-11-01T21:15:00.000Z"));
  assert.equal(fallAt.nyDate, "2026-11-01");
  assert.equal(fallAt.due, true);
  assert.equal(fallAt.scheduledAt, "2026-11-01T21:15:00.000Z");
  const fallEarly = capitalDailySummaryDecision(new Date("2026-11-01T21:14:00.000Z"));
  assert.equal(fallEarly.due, false);
  assert.equal(capitalZonedInstant("2026-11-01", "01:30"), null);
});

test("Founder email, SMS, and HQ acceptance are not confirmed delivery", async () => {
  const saved = {
    owner: process.env.MASTER_OWNER_EMAIL,
    grants: process.env.GRANTS_OPERATOR_EMAIL,
    phone: process.env.FOUNDER_PHONE,
    postmark: process.env.POSTMARK_SERVER_TOKEN,
    resend: process.env.RESEND_API_KEY,
    emailKey: process.env.EMAIL_API_KEY,
    smtp: process.env.SMTP_API_KEY,
    twilioSid: process.env.TWILIO_ACCOUNT_SID,
    twilioToken: process.env.TWILIO_AUTH_TOKEN,
  };
  process.env.MASTER_OWNER_EMAIL = "founder@example.test";
  process.env.GRANTS_OPERATOR_EMAIL = "grants@example.test";
  process.env.FOUNDER_PHONE = "+15555550123";
  delete process.env.POSTMARK_SERVER_TOKEN;
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_API_KEY;
  delete process.env.SMTP_API_KEY;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;

  const sid = `SM${"ab".repeat(16)}`;
  let emailCalls = 0;
  let smsCalls = 0;
  const ledgerSecret = "LEDGER-DETAIL-NOT-FOR-SMS";
  setCapitalNotifyForTests(null);
  setCapitalChannelSendersForTests({
    email: async (input) => {
      emailCalls += 1;
      assert.equal(input.to, "founder@example.test");
      assert.notEqual(input.to, "grants@example.test");
      assert.match(input.body, /Live trading: DISABLED/);
      assert.match(input.body, new RegExp(ledgerSecret));
      return {
        success: true,
        messageId: "pm-accept-1",
        providerResponse: { MessageID: "pm-accept-1", Status: "Sent" },
      };
    },
    sms: async (input) => {
      smsCalls += 1;
      assert.equal(input.to, "+15555550123");
      assert.equal(input.body.includes(ledgerSecret), false);
      assert.match(input.body, /Live trading disabled/);
      return {
        success: true,
        messageId: sid,
        providerResponse: { sid, status: "queued" },
      };
    },
  });

  try {
    const sent = await emitCapitalNotify({
      kind: "daily",
      title: "AURA Capital — daily paper summary",
      message: ledgerSecret,
      dedupeKey: "daily|founder-channels",
    });
    assert.equal(sent.outcome, "accepted");
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 1);
    const byChannel = Object.fromEntries((sent.channels || []).map((channel) => [channel.channel, channel.state]));
    assert.equal(byChannel.email, "accepted");
    assert.equal(byChannel.sms, "accepted");
    assert.equal(byChannel.hq, "available_in_founder_inbox");
    assert.equal(getCapitalMonitorSnapshot().running, false);

    const emailReceipt = await applyCapitalNotifyReceipt("daily|founder-channels", "email", {
      MessageID: "pm-accept-1",
      Status: "Sent",
      MessageEvents: [{ Type: "Delivered" }],
    });
    assert.equal(emailReceipt.outcome, "accepted");
    const confirmed = await applyCapitalNotifyReceipt("daily|founder-channels", "sms", {
      sid,
      status: "delivered",
    });
    assert.equal(confirmed.outcome, "delivered");
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 1);

    delete process.env.FOUNDER_PHONE;
    let smsWhileUnset = 0;
    setCapitalChannelSendersForTests({
      email: async () => ({
        success: true,
        messageId: "pm-accept-2",
        providerResponse: { MessageID: "pm-accept-2", Status: "Sent" },
      }),
      sms: async () => {
        smsWhileUnset += 1;
        return { success: false, error: "sms_should_not_be_called" };
      },
    });
    const noPhone = await emitCapitalNotify({
      kind: "fill",
      title: "paper fill",
      message: "no sms",
      dedupeKey: "fill|no-phone",
    });
    assert.equal(smsWhileUnset, 0);
    assert.equal(noPhone.outcome, "accepted");
    assert.equal(noPhone.channels?.find((channel) => channel.channel === "sms")?.state, "skipped");
  } finally {
    setCapitalChannelSendersForTests(null);
    setCapitalNotifyForTests(async () => {});
    if (saved.owner == null) delete process.env.MASTER_OWNER_EMAIL;
    else process.env.MASTER_OWNER_EMAIL = saved.owner;
    if (saved.grants == null) delete process.env.GRANTS_OPERATOR_EMAIL;
    else process.env.GRANTS_OPERATOR_EMAIL = saved.grants;
    if (saved.phone == null) delete process.env.FOUNDER_PHONE;
    else process.env.FOUNDER_PHONE = saved.phone;
    if (saved.postmark == null) delete process.env.POSTMARK_SERVER_TOKEN;
    else process.env.POSTMARK_SERVER_TOKEN = saved.postmark;
    if (saved.resend == null) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = saved.resend;
    if (saved.emailKey == null) delete process.env.EMAIL_API_KEY;
    else process.env.EMAIL_API_KEY = saved.emailKey;
    if (saved.smtp == null) delete process.env.SMTP_API_KEY;
    else process.env.SMTP_API_KEY = saved.smtp;
    if (saved.twilioSid == null) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = saved.twilioSid;
    if (saved.twilioToken == null) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = saved.twilioToken;
  }
});

test("failed channels retry alone and settled channels are not resent", async () => {
  process.env.FOUNDER_PHONE = "+15555550123";
  process.env.MASTER_OWNER_EMAIL = "founder@example.test";
  process.env.GRANTS_OPERATOR_EMAIL = "grants@example.test";
  const sid = `SM${"cd".repeat(16)}`;
  let emailCalls = 0;
  let smsCalls = 0;
  let hqCalls = 0;
  setCapitalNotifyForTests(null);
  setCapitalChannelSendersForTests({
    email: async () => {
      emailCalls += 1;
      return {
        success: true,
        messageId: "pm-partial-1",
        providerResponse: { MessageID: "pm-partial-1", Status: "Sent" },
      };
    },
    sms: async () => {
      smsCalls += 1;
      if (smsCalls === 1) return { success: false, error: "sms_down" };
      return { success: true, messageId: sid, providerResponse: { sid, status: "queued" } };
    },
    hq: async () => {
      hqCalls += 1;
      return {
        success: true,
        messageId: "hq-partial-1",
        providerResponse: { status: "available_in_founder_inbox", queueId: "hq-partial-1" },
      };
    },
  });
  try {
    const first = await emitCapitalNotify({
      kind: "risk",
      title: "partial",
      message: "sms failed",
      dedupeKey: "risk|partial-channels",
    });
    assert.equal(first.outcome, "failed");
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 1);
    assert.equal(hqCalls, 1);
    const emailReceipt = await applyCapitalNotifyReceipt("risk|partial-channels", "email", {
      MessageID: "pm-partial-1",
      Status: "Sent",
      MessageEvents: [{ Type: "Delivered" }],
    });
    assert.equal(emailReceipt.outcome, "failed");
    assert.equal(emailReceipt.channels?.find((channel) => channel.channel === "email")?.state, "delivered");
    const retry = await retryUndeliveredCapitalNotifications();
    assert.equal(retry.attempted, 1);
    assert.equal(retry.accepted, 1);
    assert.equal(emailCalls, 1);
    assert.equal(hqCalls, 1);
    assert.equal(smsCalls, 2);
    const again = await emitCapitalNotify({
      kind: "risk",
      title: "partial",
      message: "sms failed",
      dedupeKey: "risk|partial-channels",
    });
    assert.equal(again.outcome, "duplicate");
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 2);
    assert.equal(hqCalls, 1);
  } finally {
    setCapitalChannelSendersForTests(null);
    setCapitalNotifyForTests(async () => {});
    delete process.env.FOUNDER_PHONE;
  }
});

test("production receipt fetch matches the stored provider message id", async () => {
  const saved = {
    postmark: process.env.POSTMARK_SERVER_TOKEN,
    sid: process.env.TWILIO_ACCOUNT_SID,
    token: process.env.TWILIO_AUTH_TOKEN,
  };
  delete process.env.POSTMARK_SERVER_TOKEN;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  const unconfigured = capitalProductionReceiptQuery("email", "pm-refresh-1");
  assert.equal(unconfigured.ok, false);
  if (!unconfigured.ok) assert.equal(unconfigured.reason, "postmark_not_configured");

  process.env.POSTMARK_SERVER_TOKEN = "postmark-test-token";
  process.env.TWILIO_ACCOUNT_SID = "AC1234567890abcdef1234567890abcd";
  process.env.TWILIO_AUTH_TOKEN = "twilio-test-token";
  const emailQuery = capitalProductionReceiptQuery("email", "pm-refresh-1");
  const smsQuery = capitalProductionReceiptQuery("sms", "SMrefresh1234567890abcdef");
  assert.equal(emailQuery.ok, true);
  assert.equal(smsQuery.ok, true);
  if (emailQuery.ok) {
    assert.match(emailQuery.url, /messages\/outbound\/pm-refresh-1\/details$/);
    assert.equal(emailQuery.url.includes("postmark-test-token"), false);
    assert.equal(emailQuery.headers["X-Postmark-Server-Token"], "postmark-test-token");
  }
  if (smsQuery.ok) {
    assert.match(smsQuery.url, /Messages\/SMrefresh1234567890abcdef\.json$/);
    assert.match(smsQuery.headers.Authorization || "", /^Basic /);
    assert.equal(smsQuery.url.includes("twilio-test-token"), false);
  }

  process.env.FOUNDER_PHONE = "+15555550123";
  process.env.MASTER_OWNER_EMAIL = "founder@example.test";
  process.env.GRANTS_OPERATOR_EMAIL = "grants@example.test";
  const sid = `SM${"ef".repeat(16)}`;
  setCapitalNotifyForTests(null);
  setCapitalChannelSendersForTests({
    email: async () => ({
      success: true,
      messageId: "pm-refresh-1",
      providerResponse: { MessageID: "pm-refresh-1", Status: "Sent" },
    }),
    sms: async () => ({
      success: true,
      messageId: sid,
      providerResponse: { sid, status: "queued" },
    }),
    hq: async () => ({
      success: true,
      messageId: "hq-refresh-1",
      providerResponse: { status: "available_in_founder_inbox", queueId: "hq-refresh-1" },
    }),
  });
  let fetchedUrl = "";
  let sawAuth = false;
  setCapitalReceiptFetchForTests(async (input, init) => {
    fetchedUrl = String(input);
    const headers = new Headers(init?.headers);
    sawAuth = headers.has("X-Postmark-Server-Token");
    return new Response(JSON.stringify({ MessageID: "other-message", Status: "Sent", MessageEvents: [{ Type: "Delivered" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  try {
    const sent = await emitCapitalNotify({
      kind: "daily",
      title: "receipt",
      message: "match ids",
      dedupeKey: "daily|receipt-match",
    });
    assert.equal(sent.outcome, "accepted");
    const mismatch = await refreshCapitalNotifyReceipt("daily|receipt-match", "email");
    assert.equal(mismatch.outcome, "skipped");
    assert.equal(mismatch.reason, "message_id_mismatch");
    assert.match(fetchedUrl, /pm-refresh-1/);
    assert.equal(sawAuth, true);
    const db = await getCapitalDb();
    const stillAccepted = await db.get<{ status: string }>(
      `SELECT status FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      "daily|receipt-match",
    );
    assert.equal(stillAccepted?.status, "accepted");

    setCapitalReceiptFetchForTests(async () =>
      new Response(JSON.stringify({
        MessageID: "pm-refresh-1",
        Status: "Sent",
        MessageEvents: [{ Type: "Delivered" }],
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const emailDelivered = await refreshCapitalNotifyReceipt("daily|receipt-match", "email");
    assert.equal(emailDelivered.outcome, "accepted");
    assert.equal(emailDelivered.channels?.find((channel) => channel.channel === "email")?.state, "delivered");

    const historical = await applyCapitalNotifyReceipt("fill|legacy", "email", {
      MessageID: "pm-refresh-1",
      Status: "Sent",
      MessageEvents: [{ Type: "Delivered" }],
    });
    assert.equal(historical.outcome, "recorded");
    assert.equal(historical.reason, "historical_unverified");
  } finally {
    setCapitalReceiptFetchForTests(null);
    setCapitalChannelSendersForTests(null);
    setCapitalNotifyForTests(async () => {});
    delete process.env.FOUNDER_PHONE;
    if (saved.postmark == null) delete process.env.POSTMARK_SERVER_TOKEN;
    else process.env.POSTMARK_SERVER_TOKEN = saved.postmark;
    if (saved.sid == null) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = saved.sid;
    if (saved.token == null) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = saved.token;
  }
});

test("channel retry caps and atomic claims do not send a settled or exhausted channel", async () => {
  process.env.FOUNDER_PHONE = "+15555550123";
  process.env.MASTER_OWNER_EMAIL = "founder@example.test";
  process.env.GRANTS_OPERATOR_EMAIL = "grants@example.test";
  const sid = `SM${"ab".repeat(16)}`;
  let emailCalls = 0;
  let smsCalls = 0;
  let hqCalls = 0;
  setCapitalNotifyForTests(null);
  setCapitalChannelSendersForTests({
    email: async () => {
      emailCalls += 1;
      return { success: false, error: "email_should_not_send" };
    },
    sms: async () => {
      smsCalls += 1;
      return { success: true, messageId: sid, providerResponse: { sid, status: "queued" } };
    },
    hq: async () => {
      hqCalls += 1;
      return { success: false, error: "hq_should_not_send" };
    },
  });
  try {
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    const now = new Date().toISOString();
    const channels = [
      { channel: "email", state: "failed", attempts: 5, error: "email_down" },
      { channel: "sms", state: "failed", attempts: 1, error: "sms_down" },
      { channel: "hq", state: "available_in_founder_inbox", attempts: 1, messageId: "hq-cap-1" },
    ];
    await db.run(
      `INSERT INTO aura_capital_notify_dedupe
         (dedupe_key, created_at, kind, status, attempts, title, message, updated_at, channels_json)
       VALUES (?, ?, 'risk', 'failed', 1, 'cap', 'sms only', ?, ?)`,
      "risk|channel-cap",
      now,
      now,
      JSON.stringify(channels),
    );
    const [first, second] = await Promise.all([
      emitCapitalNotify({ kind: "risk", title: "cap", message: "sms only", dedupeKey: "risk|channel-cap" }),
      emitCapitalNotify({ kind: "risk", title: "cap", message: "sms only", dedupeKey: "risk|channel-cap" }),
    ]);
    for (const outcome of [first.outcome, second.outcome]) {
      assert.ok(outcome === "exhausted" || outcome === "in_flight", outcome);
    }
    assert.equal(emailCalls, 0);
    assert.equal(smsCalls, 1);
    assert.equal(hqCalls, 0);
    const stored = await db.get<{ status: string; channels_json: string }>(
      `SELECT status, channels_json FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      "risk|channel-cap",
    );
    const savedChannels = JSON.parse(stored?.channels_json || "[]") as Array<{ channel: string; state: string; attempts?: number }>;
    assert.equal(stored?.status, "exhausted");
    assert.equal(savedChannels.find((channel) => channel.channel === "email")?.attempts, 5);
    assert.equal(savedChannels.find((channel) => channel.channel === "email")?.state, "failed");
    assert.equal(savedChannels.find((channel) => channel.channel === "sms")?.attempts, 2);
    assert.equal(savedChannels.find((channel) => channel.channel === "sms")?.state, "accepted");
    const third = await emitCapitalNotify({
      kind: "risk",
      title: "cap",
      message: "sms only",
      dedupeKey: "risk|channel-cap",
    });
    assert.equal(third.outcome, "exhausted");
    assert.equal(emailCalls, 0);
    assert.equal(smsCalls, 1);
    assert.equal(hqCalls, 0);
  } finally {
    setCapitalChannelSendersForTests(null);
    setCapitalNotifyForTests(async () => {});
    delete process.env.FOUNDER_PHONE;
  }
});

test("the production monitor reconciles an accepted notice to delivered without a second send", async () => {
  const saved = {
    daily: process.env.AURA_CAPITAL_NOTIFY_DAILY,
    failures: process.env.AURA_CAPITAL_NOTIFY_FAILURES,
    poll: process.env.AURA_CAPITAL_NOTIFY_RECEIPT_POLL_LIMIT,
    postmark: process.env.POSTMARK_SERVER_TOKEN,
    sid: process.env.TWILIO_ACCOUNT_SID,
    token: process.env.TWILIO_AUTH_TOKEN,
  };
  process.env.AURA_CAPITAL_NOTIFY_DAILY = "false";
  process.env.AURA_CAPITAL_NOTIFY_FAILURES = "false";
  process.env.AURA_CAPITAL_NOTIFY_RECEIPT_POLL_LIMIT = "1";
  process.env.POSTMARK_SERVER_TOKEN = "postmark-test-token";
  process.env.TWILIO_ACCOUNT_SID = "AC1234567890abcdef1234567890abcd";
  process.env.TWILIO_AUTH_TOKEN = "twilio-test-token";
  process.env.FOUNDER_PHONE = "+15555550123";
  process.env.MASTER_OWNER_EMAIL = "founder@example.test";
  process.env.GRANTS_OPERATOR_EMAIL = "grants@example.test";
  const sid = `SM${"cd".repeat(16)}`;
  let emailCalls = 0;
  let smsCalls = 0;
  let hqCalls = 0;
  let fetches = 0;
  let phase: "pending" | "delivered" = "pending";
  setCapitalNotifyForTests(null);
  setCapitalChannelSendersForTests({
    email: async () => {
      emailCalls += 1;
      return {
        success: true,
        messageId: "pm-monitor-1",
        providerResponse: { MessageID: "pm-monitor-1", Status: "Sent" },
      };
    },
    sms: async () => {
      smsCalls += 1;
      return { success: true, messageId: sid, providerResponse: { sid, status: "queued" } };
    },
    hq: async () => {
      hqCalls += 1;
      return {
        success: true,
        messageId: "hq-monitor-1",
        providerResponse: { status: "available_in_founder_inbox", queueId: "hq-monitor-1" },
      };
    },
  });
  setCapitalReceiptFetchForTests(async (input, init) => {
    fetches += 1;
    const url = String(input);
    const headers = new Headers(init?.headers);
    assert.equal(url.includes("postmark-test-token"), false);
    assert.equal(url.includes("twilio-test-token"), false);
    if (url.includes("pm-monitor-1")) {
      assert.equal(headers.get("X-Postmark-Server-Token"), "postmark-test-token");
      const body = phase === "delivered"
        ? { MessageID: "pm-monitor-1", Status: "Sent", MessageEvents: [{ Type: "Delivered" }] }
        : { MessageID: "pm-monitor-1", Status: "Sent" };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    assert.match(url, new RegExp(sid));
    assert.match(headers.get("Authorization") || "", /^Basic /);
    return new Response(JSON.stringify({ sid, status: phase === "delivered" ? "delivered" : "queued" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  try {
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    await db.run(
      `UPDATE aura_capital_notify_dedupe
       SET status = 'recorded'
       WHERE status IN ('failed', 'pending')`,
    );
    const heldUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await db.run(
      `UPDATE aura_capital_notify_dedupe
       SET receipt_next_at = ?
       WHERE status = 'accepted'`,
      heldUntil,
    );
    const sent = await emitCapitalNotify({
      kind: "fill",
      title: "monitor receipt",
      message: "accepted then delivered",
      dedupeKey: "fill|monitor-receipt",
    });
    assert.equal(sent.outcome, "accepted");
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 1);
    assert.equal(hqCalls, 1);
    assert.equal(getCapitalMonitorSnapshot().running, false);

    await tickCapitalMonitor();
    assert.equal(getCapitalMonitorSnapshot().running, false);
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 1);
    assert.equal(hqCalls, 1);
    assert.equal(fetches, 1);
    const backedOff = await db.get<{ status: string; delivered_at: string | null; receipt_next_at: string | null }>(
      `SELECT status, delivered_at, receipt_next_at FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      "fill|monitor-receipt",
    );
    assert.equal(backedOff?.status, "accepted");
    assert.equal(backedOff?.delivered_at, null);
    assert.ok(backedOff?.receipt_next_at && Date.parse(backedOff.receipt_next_at) > Date.now());

    await tickCapitalMonitor();
    assert.equal(fetches, 1);
    assert.equal(emailCalls, 1);

    await db.run(
      `UPDATE aura_capital_notify_dedupe SET receipt_next_at = ? WHERE dedupe_key = ?`,
      new Date(Date.now() - 1000).toISOString(),
      "fill|monitor-receipt",
    );
    process.env.AURA_CAPITAL_NOTIFY_RECEIPT_POLL_LIMIT = "8";
    phase = "delivered";
    await tickCapitalMonitor();
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 1);
    assert.equal(hqCalls, 1);
    assert.ok(fetches >= 2);
    const delivered = await db.get<{ status: string; delivered_at: string | null; channels_json: string }>(
      `SELECT status, delivered_at, channels_json FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      "fill|monitor-receipt",
    );
    assert.equal(delivered?.status, "delivered");
    assert.ok(delivered?.delivered_at);
    const deliveredChannels = JSON.parse(delivered?.channels_json || "[]") as Array<{ channel: string; state: string }>;
    assert.equal(deliveredChannels.find((channel) => channel.channel === "email")?.state, "delivered");
    assert.equal(deliveredChannels.find((channel) => channel.channel === "sms")?.state, "delivered");
    const fetchesAfterDelivered = fetches;
    await tickCapitalMonitor();
    assert.equal(fetches, fetchesAfterDelivered);
    assert.equal(emailCalls, 1);
    assert.equal(smsCalls, 1);
    assert.equal(hqCalls, 1);
    assert.equal(getCapitalMonitorSnapshot().running, false);
    assert.equal(liveTradingStatus().enabled, false);

    const historical = await db.get<{ status: string }>(
      `SELECT status FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      "fill|legacy",
    );
    assert.equal(historical?.status, "recorded");
    const unverified = await db.get<{ status: string; delivered_at: string | null }>(
      `SELECT status, delivered_at FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      "fill|retry-once",
    );
    assert.equal(unverified?.status, "accepted");
    assert.equal(unverified?.delivered_at, null);
  } finally {
    stopCapitalSignalMonitor();
    setCapitalReceiptFetchForTests(null);
    setCapitalChannelSendersForTests(null);
    setCapitalNotifyForTests(async () => {});
    delete process.env.FOUNDER_PHONE;
    if (saved.daily == null) delete process.env.AURA_CAPITAL_NOTIFY_DAILY;
    else process.env.AURA_CAPITAL_NOTIFY_DAILY = saved.daily;
    if (saved.failures == null) delete process.env.AURA_CAPITAL_NOTIFY_FAILURES;
    else process.env.AURA_CAPITAL_NOTIFY_FAILURES = saved.failures;
    if (saved.poll == null) delete process.env.AURA_CAPITAL_NOTIFY_RECEIPT_POLL_LIMIT;
    else process.env.AURA_CAPITAL_NOTIFY_RECEIPT_POLL_LIMIT = saved.poll;
    if (saved.postmark == null) delete process.env.POSTMARK_SERVER_TOKEN;
    else process.env.POSTMARK_SERVER_TOKEN = saved.postmark;
    if (saved.sid == null) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = saved.sid;
    if (saved.token == null) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = saved.token;
  }
});
