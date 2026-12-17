/**
 * AURA Capital notification reliability — isolated paper ledger only.
 * Does not start the capital monitor, contact email/SMS providers, or enable live brokerage.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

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
  setCapitalNotifyForTests,
  ensureAuraCapitalTables,
  getCapitalDb,
  closeCapitalDbForTests,
  getCapitalMonitorSnapshot,
  stopCapitalSignalMonitor,
  liveTradingStatus,
  LIVE_TRADING_HARD_BLOCK,
} = await import("../server/hq/auraCapitalIntelligence.ts");

test.after(async () => {
  stopCapitalSignalMonitor();
  setCapitalNotifyForTests(null);
  await closeCapitalDbForTests();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("failed Founder notice stays retryable and is delivered once", async () => {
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
  assert.equal(retry.delivered, 1);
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

  const delivered = await db.get<{ status: string; delivered_at: string | null }>(
    `SELECT status, delivered_at FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
    "fill|retry-once",
  );
  assert.equal(delivered?.status, "delivered");
  assert.ok(delivered?.delivered_at);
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
  assert.equal(retry.delivered, 1);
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
  assert.equal(retry.delivered, 1);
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
