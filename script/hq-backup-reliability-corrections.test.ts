import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataDir = mkdtempSync(join(tmpdir(), "ifcdc-hq-backup-reliability-corrections-"));
process.env.IFCDC_DATA_DIR = dataDir;
process.env.IFCDC_DB_BACKUP_UPLOAD_ENABLED = "false";
delete process.env.IFCDC_BACKUP_RELIABILITY_NOTIFY;

const DEC9 = "v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-09/ifcdc-2026-12-09T12-04-32-603Z.db.enc";
const DEC11_VERIFIED = "v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-11/ifcdc-2026-12-11T18-00-00-000Z.db.enc";
const LISTED_UNVERIFIED = "v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-12/ifcdc-2026-12-12T09-00-00-000Z.db.enc";
const DEC11_HASH = "33".repeat(32);
const DEC11_PLAIN = "44".repeat(32);

test.before(async () => {
  const { closeDbForTests } = await import("../server/db.ts");
  await closeDbForTests();
});

test.after(async () => {
  const { closeDbForTests } = await import("../server/db.ts");
  await closeDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
});

test("Health shows a newer independently verified object while Dec 9 remains recorded", async () => {
  const {
    ensureBackupTables,
    getBackupHealth,
    persistVerifiedOffServerObjectEvidence,
    resolveLatestIndependentlyVerifiedRecoveryPoint,
  } = await import("../server/hq/hqBackupService.ts");

  await ensureBackupTables();
  const before = await getBackupHealth({
    listedObjectKeys: [LISTED_UNVERIFIED],
    now: new Date("2026-12-12T12:00:00.000Z"),
  });
  assert.equal(before.independentlyVerifiedRecovery.objectKey, DEC9);
  assert.equal(before.offServerEvidence.some((item) => item.objectKey === DEC9), true);

  const stored = await persistVerifiedOffServerObjectEvidence({
    objectKey: DEC11_VERIFIED,
    capturedAt: "2026-12-11T18:00:00.000Z",
    ciphertextSha256: DEC11_HASH,
    plaintextSha256: DEC11_PLAIN,
    sourceBytes: null,
    ciphertextBytes: null,
    plaintextBytes: null,
    integrityCheck: "ok",
    databaseIntegrity: "passed",
    applicationRecovery: "not_confirmed",
  });
  assert.equal(stored.stored, true);

  const latest = await resolveLatestIndependentlyVerifiedRecoveryPoint();
  assert.equal(latest.objectKey, DEC11_VERIFIED);

  const health = await getBackupHealth({
    listedObjectKeys: [LISTED_UNVERIFIED, DEC11_VERIFIED],
    now: new Date("2026-12-12T12:00:00.000Z"),
  });
  assert.equal(health.independentlyVerifiedRecovery.objectKey, DEC11_VERIFIED);
  assert.equal(health.lastBackup?.filename, DEC11_VERIFIED);
  assert.equal(health.offServerEvidence.some((item) => item.objectKey === DEC9), true);
  assert.match(health.message, /Prior independently verified object/);
  assert.equal(health.r2Inventory.newestListedObjectKey, LISTED_UNVERIFIED);
  assert.notEqual(health.r2Inventory.newestListedObjectKey, health.independentlyVerifiedRecovery.objectKey);
  assert.equal(health.lastSuccessfulUpload.objectKey, null);
  assert.notEqual(health.lastSuccessfulUpload.objectKey, health.independentlyVerifiedRecovery.objectKey);
});

test("concurrent ticks persist one dispatch and record mock provider status", async () => {
  const { getDb, closeDbForTests } = await import("../server/db.ts");
  const {
    evaluateBackupReliabilityAlerts,
    ensureBackupReliabilityTables,
  } = await import("../server/hq/hqBackupReliability.ts");

  await closeDbForTests();
  process.env.IFCDC_DATA_DIR = dataDir;
  await ensureBackupReliabilityTables();
  const db = await getDb();
  await db.run("DELETE FROM hq_backup_reliability_dispatch");

  const email: string[] = [];
  const sms: string[] = [];
  const providers = {
    email: {
      async send(payload: { subject?: string; body: string }) {
        email.push(payload.subject ?? payload.body);
        return { success: true, messageId: "email-mock" };
      },
    },
    sms: {
      async send(payload: { body: string }) {
        sms.push(payload.body);
        return { success: false, error: "mock-sms-rejected" };
      },
    },
  };
  const input = {
    lastRunStatus: "failed" as const,
    lastError: "R2 PUT failed: network timeout",
    now: new Date("2026-12-12T15:00:00.000Z"),
    founderEmail: "founder@ifcdc.org",
    founderSms: "+15555550100",
    providers,
    env: { IFCDC_DB_BACKUP_UPLOAD_ENABLED: "true", FOUNDER_PHONE: "+15555550100" },
  };

  const [first, second] = await Promise.all([
    evaluateBackupReliabilityAlerts(input),
    evaluateBackupReliabilityAlerts(input),
  ]);
  const dispatched = [first, second].filter((row) => row.dispatched);
  assert.equal(dispatched.length, 1);
  assert.equal(email.length, 1);
  assert.equal(sms.length, 1);
  assert.equal(dispatched[0]?.deliveryStatus, "partial");
  assert.equal(dispatched[0]?.channelResults?.find((row) => row.channel === "email")?.success, true);
  assert.equal(dispatched[0]?.channelResults?.find((row) => row.channel === "sms")?.success, false);
  assert.equal(dispatched[0]?.channels.includes("email"), true);
  assert.equal(dispatched[0]?.channels.includes("sms"), false);

  const rows = await db.all<{ id: string; delivery_status: string; email_status: string; sms_status: string }>(
    "SELECT id, delivery_status, email_status, sms_status FROM hq_backup_reliability_dispatch",
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.delivery_status, "partial");
  assert.equal(rows[0]?.email_status, "delivered");
  assert.equal(rows[0]?.sms_status, "mock-sms-rejected");
});
