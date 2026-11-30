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

const express = (await import("express")).default;
const jwt = (await import("jsonwebtoken")).default;
const { JWT_SECRET } = await import("../server/config/auth");
const { default: testCenterRouter } = await import("../server/routes/notificationTestCenter.routes");
const { getDb } = await import("../server/db");
const {
  countIpDeadlineAlertRows,
  isHqNotificationTestCommand,
  parseHqNotificationTestCommand,
  resetNotificationTestCenterGuards,
  runNotificationChannelTest,
  runNotificationTestAll,
  setNotificationTestSenders,
  NOTIFICATION_TEST_LABEL,
} = await import("../server/hq/notificationTestCenterEngine");
const { runAuraCommand } = await import("../server/hq/auraCommandLayer");
const { resolveIdentityFromHqUser } = await import("../server/hq/auraFounderTrustEngine");
const { isMacEngineeringCapabilityQuestion } = await import("../server/hq/auraCommandReplies");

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
  resetNotificationTestCenterGuards();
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
});

test("Founder-only auth: unauth 401, staff 403", async () => {
  assert.equal((await call("/notifications/test-center", "GET", undefined, "")).status, 401);
  assert.equal((await call("/notifications/test-center", "GET", undefined, staff)).status, 403);
  assert.equal((await call("/notifications/test", "POST", { channel: "in_app" }, "")).status, 401);
  assert.equal((await call("/notifications/test", "POST", { channel: "in_app" }, staff)).status, 403);
  assert.equal((await call("/notifications/test-all", "POST", { confirm: true }, staff)).status, 403);
  const ok = await call("/notifications/test-center");
  assert.equal(ok.status, 200);
});

test("channel matrix is honest about push and labels TEST — IFCDC HQ", async () => {
  const body = await (await call("/notifications/test-center")).json() as {
    label: string;
    publicMark: string;
    serial: string;
    channels: Array<{ channel: string; supported: boolean }>;
    trademarkDeadline: { calculatedDue: string; alertWindows: number[]; tsdrRequired: boolean };
  };
  assert.equal(body.label, NOTIFICATION_TEST_LABEL);
  assert.equal(body.publicMark, "IFCDC℠");
  assert.equal(body.serial, "99748115");
  assert.equal(body.channels.find((c) => c.channel === "push")?.supported, false);
  assert.equal(body.channels.find((c) => c.channel === "email")?.supported, true);
  assert.equal(body.trademarkDeadline.calculatedDue, "2027-04-13");
  assert.deepEqual(body.trademarkDeadline.alertWindows, [30, 14, 7]);
  assert.equal(body.trademarkDeadline.tsdrRequired, false);
});

test("in-app test delivers locally and does not write trademark alert markers", async () => {
  const before = await countIpDeadlineAlertRows();
  const res = await call("/notifications/test", "POST", { channel: "in_app" });
  assert.equal(res.status, 200);
  const body = await res.json() as { deliveries: Array<{ status: string; providerMessageId: string; channel: string }>; message: string };
  assert.equal(body.deliveries[0].channel, "in_app");
  assert.equal(body.deliveries[0].status, "delivered");
  assert.ok(body.deliveries[0].providerMessageId);
  assert.match(body.message, /in_app: delivered/);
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

test("Test All without confirm is rejected; with confirm executes all channels", async () => {
  const denied = await call("/notifications/test-all", "POST", {});
  assert.equal(denied.status, 400);
  const deniedBody = await denied.json() as { rejected: boolean; message: string };
  assert.equal(deniedBody.rejected, true);
  assert.match(deniedBody.message, /confirm: true/);
  resetNotificationTestCenterGuards();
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
  assert.match(executed.reply, /in_app: delivered/);
  assert.doesNotMatch(executed.reply, /runner bridge supports/);
});

test("AURA registry tools are HQ-executable and not on the stage-one read surface", () => {
  const aura = readFileSync(path.join(process.cwd(), "server/hq/auraActionRegistry.ts"), "utf8");
  const runner = readFileSync(path.join(process.cwd(), "server/hq/auraRunnerBridge.ts"), "utf8");
  assert.match(aura, /id: "hq_notification_test"/);
  assert.match(aura, /id: "hq_notification_test_all"/);
  assert.match(aura, /id: "hq_notification_test_status"/);
  assert.match(aura, /not the engineering runner/);
  assert.doesNotMatch(aura.slice(aura.lastIndexOf("STAGE_ONE_READ_IDS")), /hq_notification_test/);
  assert.doesNotMatch(runner, /hq_notification_test/);
  assert.match(aura, /id: "ip_odp_test"/);
});
