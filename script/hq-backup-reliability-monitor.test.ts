import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

const dataDir = mkdtempSync(join(tmpdir(), "ifcdc-hq-backup-reliability-"));
process.env.IFCDC_DATA_DIR = dataDir;
process.env.IFCDC_DB_BACKUP_UPLOAD_ENABLED = "false";
delete process.env.IFCDC_BACKUP_RELIABILITY_NOTIFY;

test.after(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

const DEC9 = "v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-09/ifcdc-2026-12-09T12-04-32-603Z.db.enc";
const OCT19 = "daily/2026-10-19/ifcdc-2026-10-19T11-58-23-661Z.db.enc";
const LISTED_UNVERIFIED = "v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-11/ifcdc-2026-12-11T12-00-00-000Z.db.enc";

test("authorized-off is not an outage and does not send failed-upload alerts", async () => {
  const {
    assessBackupReliability,
    evaluateBackupReliabilityAlerts,
  } = await import("../server/hq/hqBackupReliability.ts");
  const {
    classifyBackupRunFailure,
    OffServerUploadUnauthorizedError,
    getBackupHealth,
    ensureBackupTables,
  } = await import("../server/hq/hqBackupService.ts");

  assert.equal(classifyBackupRunFailure(new OffServerUploadUnauthorizedError()), "upload_not_authorized");
  assert.equal(classifyBackupRunFailure(new Error("R2 PUT failed: network timeout")), "infrastructure_failure");

  const off = assessBackupReliability({
    uploadEnabled: false,
    lastRunStatus: "skipped_unauthorized",
    lastIndependentlyVerifiedAt: "2026-12-11T00:00:00.000Z",
    now: new Date("2026-12-11T12:00:00.000Z"),
  });
  assert.equal(off.outage, false);
  assert.equal(off.notify, false);
  assert.equal(off.kind, "authorized_off_not_outage");

  const email: string[] = [];
  const sms: string[] = [];
  const result = await evaluateBackupReliabilityAlerts({
    lastRunStatus: "skipped_unauthorized",
    lastError: "Off-server upload is not authorized (IFCDC_DB_BACKUP_UPLOAD_ENABLED is not true). This is not an infrastructure outage.",
    now: new Date("2026-12-09T18:00:00.000Z"),
    founderEmail: "founder@ifcdc.org",
    founderSms: "+15555550100",
    providers: {
      email: { async send(payload) { email.push(payload.body); return { success: true, messageId: "email-mock" }; } },
      sms: { async send(payload) { sms.push(payload.body); return { success: true, messageId: "sms-mock" }; } },
    },
    env: { IFCDC_DB_BACKUP_UPLOAD_ENABLED: "false" },
  });
  assert.equal(result.assessment.outage, false);
  assert.equal(email.length, 0);
  assert.equal(sms.length, 0);

  await ensureBackupTables();
  const health = await getBackupHealth({ listedObjectKeys: [LISTED_UNVERIFIED, OCT19] });
  assert.equal(health.lastBackup?.filename, DEC9);
  assert.notEqual(health.lastBackup?.filename, OCT19);
  assert.equal(health.historicalOffServerBackup.objectKey, OCT19);
  assert.match(health.message, /not daily\/2026-10-19/);
  assert.equal(health.listedUnverifiedV2ObjectKeys.includes(LISTED_UNVERIFIED), true);
  assert.equal(health.listedUnverifiedV2ObjectKeys.includes(OCT19), false);
  assert.equal(health.v2ObjectPrefix.startsWith("v2/"), true);
  assert.equal(health.independentlyVerifiedRecovery.objectKey, DEC9);
  assert.equal(health.lastSuccessfulUpload.objectKey, null);
  assert.equal(health.r2Inventory.newestListedObjectKey, LISTED_UNVERIFIED);
  assert.notEqual(health.r2Inventory.newestListedObjectKey, health.independentlyVerifiedRecovery.objectKey);
  assert.notEqual(health.lastSuccessfulUpload.objectKey, health.independentlyVerifiedRecovery.objectKey);
  assert.notEqual(health.lastSuccessfulUpload.capturedAt, health.independentlyVerifiedRecovery.capturedAt);
  assert.notEqual(health.r2Inventory.ageHours, health.independentlyVerifiedRecovery.ageHours);
});

test("deduped Founder SMS, email, and HQ alerts skip historical uncertain outbox", async () => {
  const { getDb } = await import("../server/db.ts");
  const { ensureAuraExecutiveTaskTables } = await import("../server/hq/auraExecutiveTaskSchema.ts");
  const {
    evaluateBackupReliabilityAlerts,
    historicalUncertainOutboxIds,
    BACKUP_RELIABILITY_EVENT_PREFIX,
  } = await import("../server/hq/hqBackupReliability.ts");

  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const now = new Date().toISOString();
  for (let i = 0; i < 11; i += 1) {
    await db.run(
      `INSERT INTO aura_notification_outbox (
        id, event_id, task_id, recipient, channel, status, attempts, idempotency_key, created_at, updated_at
      ) VALUES (?, ?, NULL, 'founder@ifcdc.org', 'email', 'uncertain', 1, ?, ?, ?)`,
      `historical-uncertain-${i}`,
      `legacy-event-${i}`,
      `legacy-event-${i}`,
      now,
      now,
    );
  }
  const before = await historicalUncertainOutboxIds();
  assert.equal(before.length >= 11, true);

  const email: string[] = [];
  const sms: string[] = [];
  const first = await evaluateBackupReliabilityAlerts({
    lastRunStatus: "failed",
    lastError: "R2 PUT failed: 503 SlowDown",
    now: new Date("2026-12-12T00:00:00.000Z"),
    founderEmail: "founder@ifcdc.org",
    founderSms: "+15555550100",
    providers: {
      email: { async send(payload) { email.push(payload.subject ?? payload.body); return { success: true, messageId: "email-1" }; } },
      sms: { async send(payload) { sms.push(payload.body); return { success: true, messageId: "sms-1" }; } },
    },
    env: { IFCDC_DB_BACKUP_UPLOAD_ENABLED: "true", FOUNDER_PHONE: "+15555550100" },
  });
  assert.equal(first.assessment.kind, "authorized_upload_failed");
  assert.equal(first.assessment.outage, true);
  assert.equal(first.dispatched, true);
  assert.deepEqual(first.channels.sort(), ["email", "hq", "sms"].sort());
  assert.equal(email.length, 1);
  assert.equal(sms.length, 1);
  assert.equal(first.dedupeKey?.startsWith(BACKUP_RELIABILITY_EVENT_PREFIX), true);
  assert.equal(first.skippedHistoricalUncertain >= 11, true);

  const second = await evaluateBackupReliabilityAlerts({
    lastRunStatus: "failed",
    lastError: "R2 PUT failed: 503 SlowDown",
    now: new Date("2026-12-12T00:00:00.000Z"),
    founderEmail: "founder@ifcdc.org",
    founderSms: "+15555550100",
    providers: {
      email: { async send(payload) { email.push(payload.subject ?? payload.body); return { success: true, messageId: "email-2" }; } },
      sms: { async send(payload) { sms.push(payload.body); return { success: true, messageId: "sms-2" }; } },
    },
    env: { IFCDC_DB_BACKUP_UPLOAD_ENABLED: "true", FOUNDER_PHONE: "+15555550100" },
  });
  assert.equal(second.dispatched, false);
  assert.equal(email.length, 1);
  assert.equal(sms.length, 1);

  const after = await db.all<{ id: string; status: string; attempts: number }>(
    "SELECT id, status, attempts FROM aura_notification_outbox WHERE id LIKE 'historical-uncertain-%'",
  );
  assert.equal(after.length, 11);
  assert.equal(after.every((row) => row.status === "uncertain" && row.attempts === 1), true);
});

test("isolated application recovery and reconciliation never open production", async () => {
  const {
    assessRestoredApplicationDatabase,
    reconcileIsolatedDatabases,
    isolatedRestoreProcedureSteps,
    ISOLATED_RESTORE_MUST_NOT_POST_PRODUCTION,
  } = await import("../server/hq/hqBackupService.ts");
  assert.equal(ISOLATED_RESTORE_MUST_NOT_POST_PRODUCTION, true);
  assert.equal(isolatedRestoreProcedureSteps().some((step) => /Do not POST/.test(step)), true);

  const root = mkdtempSync(join(tmpdir(), "ifcdc-reconcile-"));
  try {
    const production = join(root, "production.db");
    const restored = join(root, "restored.db");
    const comparison = join(root, "comparison.db");
    const refused = reconcileIsolatedDatabases({
      restoredPath: production,
      comparisonSnapshotPath: comparison,
      productionDbPath: production,
    });
    assert.equal(refused.refused, true);
    assert.equal(refused.productionPathOpened, false);

    const build = (filePath: string, jobs: number) => {
      const db = new Database(filePath);
      db.exec(`
        CREATE TABLE hq_scheduled_jobs (job_key TEXT);
        CREATE TABLE hq_backup_snapshots (id TEXT);
      `);
      for (let i = 0; i < jobs; i += 1) db.prepare("INSERT INTO hq_scheduled_jobs (job_key) VALUES (?)").run(`job-${i}`);
      db.prepare("INSERT INTO hq_backup_snapshots (id) VALUES ('snap')").run();
      db.close();
    };
    build(restored, 2);
    build(comparison, 2);
    const ok = reconcileIsolatedDatabases({
      restoredPath: restored,
      comparisonSnapshotPath: comparison,
      productionDbPath: production,
    });
    assert.equal(ok.refused, false);
    assert.deepEqual(ok.matched, ["hq_scheduled_jobs", "hq_backup_snapshots"]);
    assert.equal(ok.mismatches.length, 0);

    const mismatchDb = new Database(comparison);
    mismatchDb.prepare("INSERT INTO hq_scheduled_jobs (job_key) VALUES ('extra')").run();
    mismatchDb.close();
    const mismatch = reconcileIsolatedDatabases({
      restoredPath: restored,
      comparisonSnapshotPath: comparison,
      productionDbPath: production,
    });
    assert.equal(mismatch.mismatches.some((row) => row.table === "hq_scheduled_jobs"), true);

    const recovery = assessRestoredApplicationDatabase(restored, production);
    assert.equal(recovery.productionPathOpened, false);
    assert.equal(recovery.applicationRecovery, "readable_scheduled_jobs_and_snapshots");
    assert.equal(recovery.fullRecoveryVerified, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
