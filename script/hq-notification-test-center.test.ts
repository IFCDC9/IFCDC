import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "ifcdc-notif-test-"));
process.env.NODE_ENV = "test";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.MASTER_OWNER_EMAIL = "service@ifcdc.org";
process.env.FOUNDER_PHONE = "+15555550100";
process.env.POSTMARK_SERVER_TOKEN = "";
process.env.TWILIO_ACCOUNT_SID = "";
process.env.TWILIO_AUTH_TOKEN = "";
process.env.TWILIO_PHONE_NUMBER = "";
process.env.HQ_PHONE_NUMBER = "";
process.env.TWILIO_SMS_FROM = "";
process.env.TWILIO_FROM_NUMBER = "";
process.env.TWILIO_MESSAGING_SERVICE_SID = "";

const express = (await import("express")).default;
const jwt = (await import("jsonwebtoken")).default;
const { JWT_SECRET } = await import("../server/config/auth");
const { default: testCenterRouter } = await import("../server/routes/notificationTestCenter.routes");
const { getDb } = await import("../server/db");
const {
  countIpDeadlineAlertRows,
  hasExplicitHqNotificationTestConfirm,
  isHqNotificationTestCommand,
  isNegativeOrHypotheticalNotificationCommand,
  parseHqNotificationTestCommand,
  refreshNotificationTestDelivery,
  resetNotificationTestCenterGuards,
  runNotificationChannelTest,
  runNotificationTestAll,
  setNotificationTestReceiptFetchers,
  setNotificationTestSenders,
  NOTIFICATION_TEST_LABEL,
} = await import("../server/hq/notificationTestCenterEngine");
const { runAuraCommand } = await import("../server/hq/auraCommandLayer");
const { resolveIdentityFromHqUser } = await import("../server/hq/auraFounderTrustEngine");
const { isMacEngineeringCapabilityQuestion } = await import("../server/hq/auraCommandReplies");
const { listHqQueueInboxForViewer, markQueueNotificationRead } = await import("../server/hq/notificationQueue");

const app = express();
app.use(express.json());
app.use("/api/hq", testCenterRouter);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const url = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/api/hq`;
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

test.beforeEach(async () => {
  await resetNotificationTestCenterGuards();
  const db = await getDb();
  await db.run(
    "UPDATE notification_test_deliveries SET requested_at = ? WHERE skipped_reason IS NULL",
    new Date(Date.now() - 120_000).toISOString(),
  ).catch(() => undefined);
  setNotificationTestSenders({
    email: async () => ({
      success: true,
      messageId: "pm-test-message",
      provider: "postmark",
      providerStatus: "202",
    }),
    sms: async () => ({
      success: true,
      messageId: "SM-test-sid",
      providerStatus: "queued",
    }),
  });
  setNotificationTestReceiptFetchers({
    postmark: async () => ({ status: "Delivered", providerStatus: "Delivered", resent: false }),
    twilio: async () => ({ status: "delivered", providerStatus: "delivered", resent: false }),
  });
});

test("Founder-only auth: unauth 401, staff 403", async () => {
  assert.equal((await call("/notifications/test-center", "GET", undefined, "")).status, 401);
  assert.equal((await call("/notifications/test-center", "GET", undefined, staff)).status, 403);
  assert.equal((await call("/notifications/test", "POST", { channel: "in_app" }, "")).status, 401);
  assert.equal((await call("/notifications/test", "POST", { channel: "in_app" }, staff)).status, 403);
  assert.equal((await call("/notifications/test-all", "POST", { confirm: true }, staff)).status, 403);
  assert.equal((await call("/notifications/test-all", "POST", { confirm: true }, "")).status, 401);
  assert.equal((await call("/notifications/test/not-a-real-id/refresh-status", "POST", {}, "")).status, 401);
  assert.equal((await call("/notifications/test/not-a-real-id/refresh-status", "POST", {}, staff)).status, 403);
  const ok = await call("/notifications/test-center");
  assert.equal(ok.status, 200);
});

test("channel matrix is honest about push and labels TEST — IFCDC HQ", async () => {
  const body = await (await call("/notifications/test-center")).json() as {
    label: string;
    publicMark: string;
    serial: string;
    channels: Array<{ channel: string; supported: boolean; configurationLabel?: string }>;
    trademarkDeadline: { calculatedDue: string; alertWindows: number[]; tsdrRequired: boolean };
  };
  assert.equal(body.label, NOTIFICATION_TEST_LABEL);
  assert.equal(body.publicMark, "IFCDC℠");
  assert.equal(body.serial, "99748115");
  assert.equal(body.channels.find((c) => c.channel === "push")?.supported, false);
  assert.equal(body.channels.find((c) => c.channel === "email")?.supported, true);
  assert.equal(body.channels.find((c) => c.channel === "email")?.configurationLabel, "Not Configured");
  assert.equal(body.channels.find((c) => c.channel === "sms")?.configurationLabel, "Not Configured");
  assert.equal(body.trademarkDeadline.calculatedDue, "2027-04-13");
  assert.deepEqual(body.trademarkDeadline.alertWindows, [30, 14, 7]);
  assert.equal(body.trademarkDeadline.tsdrRequired, false);
});

test("in-app test distinguishes queued / available / delivered / read and does not write trademark alert markers", async () => {
  const before = await countIpDeadlineAlertRows();
  const res = await call("/notifications/test", "POST", { channel: "in_app" });
  assert.equal(res.status, 200);
  const body = await res.json() as { deliveries: Array<{ id: string; status: string; providerMessageId: string; channel: string; receipt: { inStaffInbox?: boolean } }>; message: string };
  assert.equal(body.deliveries[0].channel, "in_app");
  assert.equal(body.deliveries[0].status, "available_in_founder_inbox");
  assert.notEqual(body.deliveries[0].status, "delivered");
  assert.notEqual(body.deliveries[0].status, "queued");
  assert.ok(body.deliveries[0].providerMessageId);
  assert.match(body.message, /in_app: available_in_founder_inbox/);
  assert.equal(body.deliveries[0].receipt.inStaffInbox, false);
  assert.equal(await countIpDeadlineAlertRows(), before);

  const queueId = body.deliveries[0].providerMessageId;
  const deliveryId = body.deliveries[0].id;
  const db = await getDb();
  await db.run("UPDATE hq_notification_queue SET delivered_at = ?, status = 'delivered' WHERE id = ?", new Date().toISOString(), queueId);
  const afterDelivered = await refreshNotificationTestDelivery({ actorEmail: "service@ifcdc.org", deliveryId });
  assert.equal(afterDelivered.delivery?.status, "delivered");
  assert.notEqual(afterDelivered.delivery?.status, "queued");
  assert.equal(afterDelivered.resent, false);

  await markQueueNotificationRead(queueId);
  const afterRead = await refreshNotificationTestDelivery({ actorEmail: "service@ifcdc.org", deliveryId });
  assert.equal(afterRead.delivery?.status, "read");
  assert.equal(await countIpDeadlineAlertRows(), before);
});

test("email accepted is not marked delivered; SMS queued is not delivered; push is unsupported", async () => {
  const email = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "email" });
  assert.equal(email.deliveries[0].status, "provider_accepted");
  assert.equal(email.deliveries[0].providerMessageId, "pm-test-message");
  const sms = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "sms" });
  assert.equal(sms.deliveries[0].status, "queued");
  assert.equal(sms.deliveries[0].providerMessageId, "SM-test-sid");
  const push = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "push" });
  assert.equal(push.deliveries[0].status, "unsupported");
});

test("missing Postmark/Twilio credentials are Not Configured, never Configured", async () => {
  setNotificationTestSenders({ email: null, sms: null });
  const matrix = await (await call("/notifications/test-center")).json() as {
    channels: Array<{ channel: string; configured: boolean; configurationLabel?: string; honestLabel: string }>;
  };
  const emailCh = matrix.channels.find((c) => c.channel === "email");
  const smsCh = matrix.channels.find((c) => c.channel === "sms");
  assert.equal(emailCh?.configured, false);
  assert.equal(smsCh?.configured, false);
  assert.equal(emailCh?.configurationLabel, "Not Configured");
  assert.equal(smsCh?.configurationLabel, "Not Configured");
  assert.notEqual(emailCh?.configurationLabel, "Configured");
  assert.notEqual(smsCh?.honestLabel, "Configured");
  const email = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "email" });
  assert.equal(email.deliveries[0].status, "not_configured");
  assert.notEqual(email.deliveries[0].status, "configured");
  const sms = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "sms" });
  assert.equal(sms.deliveries[0].status, "not_configured");
  assert.notEqual(sms.deliveries[0].status, "configured");
});

test("Test All without confirm is rejected; with confirm executes all channels", async () => {
  const denied = await call("/notifications/test-all", "POST", {});
  assert.equal(denied.status, 400);
  const deniedBody = await denied.json() as { rejected: boolean; message: string };
  assert.equal(deniedBody.rejected, true);
  assert.match(deniedBody.message, /confirm: true/);
  const confirmFalse = await call("/notifications/test-all", "POST", { confirm: false });
  assert.equal(confirmFalse.status, 400);
  await resetNotificationTestCenterGuards();
  const ok = await call("/notifications/test-all", "POST", { confirm: true, idempotencyKey: "all-1" });
  assert.equal(ok.status, 200);
  const body = await ok.json() as { deliveries: Array<{ channel: string; status: string }> };
  assert.equal(body.deliveries.length, 4);
  assert.equal(body.deliveries.find((d) => d.channel === "push")?.status, "unsupported");
});

test("idempotency and cooldown prevent duplicate provider sends", async () => {
  let emailCalls = 0;
  setNotificationTestSenders({
    email: async () => {
      emailCalls += 1;
      return { success: true, messageId: `pm-${emailCalls}`, provider: "postmark", providerStatus: "202" };
    },
  });
  const first = await runNotificationChannelTest({
    actorEmail: "service@ifcdc.org",
    channel: "email",
    idempotencyKey: "email-once",
  });
  const replay = await runNotificationChannelTest({
    actorEmail: "service@ifcdc.org",
    channel: "email",
    idempotencyKey: "email-once",
  });
  assert.equal(emailCalls, 1);
  assert.equal(replay.deliveries[0].providerMessageId, first.deliveries[0].providerMessageId);
  const cooled = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "email" });
  assert.equal(cooled.deliveries[0].skippedReason, "cooldown");
  assert.equal(emailCalls, 1);
});

test("overlapping in-flight sends acquire one channel reservation before provider checks", async () => {
  let emailCalls = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  setNotificationTestSenders({
    email: async () => {
      emailCalls += 1;
      await hold;
      return { success: true, messageId: `pm-overlap-${emailCalls}`, provider: "postmark", providerStatus: "202" };
    },
  });
  const first = runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "email" });
  const second = runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "email" });
  for (let i = 0; i < 40 && emailCalls === 0; i += 1) {
    await new Promise((r) => setTimeout(r, 25));
  }
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(emailCalls, 1);
  const skips = [a.deliveries[0].skippedReason, b.deliveries[0].skippedReason];
  assert.equal(skips.filter((s) => s === "in_flight").length, 1);
  const accepted = [a.deliveries[0].status, b.deliveries[0].status].filter((s) => s === "provider_accepted");
  assert.equal(accepted.length, 1);
});

test("Founder-targeted in-app tests are absent from unauthorized staff inboxes", async () => {
  const result = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "in_app" });
  const queueId = result.deliveries[0].providerMessageId;
  assert.ok(queueId);
  const founderInbox = await listHqQueueInboxForViewer({ email: "service@ifcdc.org", isFounder: true });
  const staffInbox = await listHqQueueInboxForViewer({ email: "staff@example.test", isFounder: false });
  assert.equal(founderInbox.some((n) => String(n.id) === queueId), true);
  assert.equal(staffInbox.some((n) => String(n.id) === queueId), false);
  assert.equal(result.deliveries[0].receipt?.inStaffInbox, false);
});

test("read-only delivery-status refresh uses stored ids and never resends", async () => {
  let emailSends = 0;
  let postmarkGets = 0;
  setNotificationTestSenders({
    email: async () => {
      emailSends += 1;
      return { success: true, messageId: "pm-refresh", provider: "postmark", providerStatus: "202" };
    },
  });
  setNotificationTestReceiptFetchers({
    postmark: async (id) => {
      postmarkGets += 1;
      assert.equal(id, "pm-refresh");
      return { status: "Delivered", providerStatus: "Delivered" };
    },
  });
  const sent = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "email" });
  assert.equal(emailSends, 1);
  const refresh = await call(`/notifications/test/${sent.deliveries[0].id}/refresh-status`, "POST", {});
  assert.equal(refresh.status, 200);
  const body = await refresh.json() as { resent: boolean; delivery: { status: string; providerMessageId: string } };
  assert.equal(body.resent, false);
  assert.equal(body.delivery.status, "delivered");
  assert.equal(body.delivery.providerMessageId, "pm-refresh");
  assert.equal(emailSends, 1);
  assert.equal(postmarkGets, 1);

  const noId = await runNotificationChannelTest({ actorEmail: "service@ifcdc.org", channel: "push" });
  const unsupported = await refreshNotificationTestDelivery({
    actorEmail: "service@ifcdc.org",
    deliveryId: noId.deliveries[0].id,
  });
  assert.equal(unsupported.delivery?.status, "unsupported");
  assert.equal(unsupported.resent, false);
});

test("AURA executes HQ notification tests instead of runner capability blurbs", async () => {
  assert.equal(isHqNotificationTestCommand("test trademark compliance notifications"), true);
  assert.equal(parseHqNotificationTestCommand("test trademark compliance notifications").mode, "all");
  assert.equal(isMacEngineeringCapabilityQuestion("test trademark compliance notifications"), false);
  const identity = resolveIdentityFromHqUser({
    user: { id: "owner", email: "service@ifcdc.org", role: "owner", name: "Founder" },
  });
  const rejected = await runAuraCommand({
    command: "Test trademark compliance notifications",
    actorEmail: "service@ifcdc.org",
    identity,
  });
  assert.doesNotMatch(rejected.reply, /inspect_repository/);
  assert.match(rejected.reply, /confirm: true/);
  const executed = await runAuraCommand({
    command: "Test in-app notification",
    actorEmail: "service@ifcdc.org",
    identity,
  });
  assert.equal(executed.actions[0]?.id, "hq_notification_test");
  assert.match(executed.reply, /in_app: available_in_founder_inbox/);
  assert.doesNotMatch(executed.reply, /runner bridge supports/);
  assert.doesNotMatch(executed.reply, /se_run_tests/);
});

test("negative, hypothetical, and informational AURA text never executes Test All or sends", async () => {
  assert.equal(isNegativeOrHypotheticalNotificationCommand("could you test all notifications"), true);
  assert.equal(isNegativeOrHypotheticalNotificationCommand("don't send a notification test"), true);
  assert.equal(isNegativeOrHypotheticalNotificationCommand("what would happen if we test notifications"), true);
  assert.equal(hasExplicitHqNotificationTestConfirm("please confirm the notification test"), false);
  assert.equal(hasExplicitHqNotificationTestConfirm("Test all notifications confirm: true"), true);
  assert.equal(parseHqNotificationTestCommand("could you test all notifications confirm: true").execute, false);
  const identity = resolveIdentityFromHqUser({
    user: { id: "owner", email: "service@ifcdc.org", role: "owner", name: "Founder" },
  });
  let emailCalls = 0;
  setNotificationTestSenders({
    email: async () => {
      emailCalls += 1;
      return { success: true, messageId: "pm-neg", provider: "postmark", providerStatus: "202" };
    },
  });
  for (const command of [
    "Could you test all notifications confirm: true",
    "Don't send a notification test",
    "What would happen if we test notifications",
  ]) {
    const result = await runAuraCommand({ command, actorEmail: "service@ifcdc.org", identity });
    assert.notEqual(result.actions[0]?.id, "hq_notification_test_all");
    assert.notEqual(result.actions[0]?.id, "hq_notification_test");
    assert.equal(result.actions[0]?.id, "hq_notification_test_status");
  }
  assert.equal(emailCalls, 0);
  const denied = await runNotificationTestAll({ actorEmail: "service@ifcdc.org", confirm: false });
  assert.equal(denied.rejected, true);
  assert.equal(emailCalls, 0);
});

test("AURA registry tools are HQ-executable and not on the stage-one read surface", () => {
  const aura = readFileSync(path.join(process.cwd(), "server/hq/auraActionRegistry.ts"), "utf8");
  const runner = readFileSync(path.join(process.cwd(), "server/hq/auraRunnerBridge.ts"), "utf8");
  assert.match(aura, /id: "hq_notification_test"/);
  assert.match(aura, /id: "hq_notification_test_all"/);
  assert.match(aura, /id: "hq_notification_test_status"/);
  assert.match(aura, /id: "hq_notification_test_refresh"/);
  assert.match(aura, /not the engineering runner/);
  assert.doesNotMatch(aura.slice(aura.lastIndexOf("STAGE_ONE_READ_IDS")), /hq_notification_test/);
  assert.doesNotMatch(runner, /hq_notification_test/);
  assert.match(aura, /id: "ip_odp_test"/);
});
