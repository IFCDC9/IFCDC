/**
 * AURA Capital notification reliability — isolated paper ledger only.
 * Does not start the capital monitor, contact email/SMS providers, or enable live brokerage.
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
  setCapitalNotifyForTests,
  setCapitalChannelSendersForTests,
  ensureAuraCapitalTables,
  getCapitalDb,
  closeCapitalDbForTests,
  getCapitalMonitorSnapshot,
  stopCapitalSignalMonitor,
  liveTradingStatus,
  LIVE_TRADING_HARD_BLOCK,
} = await import("../server/hq/auraCapitalIntelligence.ts");
const { closeDbForTests } = await import("../server/db.ts");

test.after(async () => {
  stopCapitalSignalMonitor();
  setCapitalChannelSendersForTests(null);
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

test("pre-migration dedupe rows are not resent", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  await db.run(
    `INSERT INTO aura_capital_notify_dedupe (dedupe_key, created_at, kind) VALUES (?, ?, 'fill')`,
    "fill|legacy",
    new Date().toISOString(),
  );
  const result = await emitCapitalNotify({
    kind: "fill",
    title: "legacy",
    message: "already recorded before reliability columns",
    dedupeKey: "fill|legacy",
  });
  assert.equal(result.outcome, "duplicate");
  assert.equal(calls, 0);
  const row = await db.get<{ status: string }>(
    `SELECT status FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
    "fill|legacy",
  );
  assert.equal(row?.status, "delivered");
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
