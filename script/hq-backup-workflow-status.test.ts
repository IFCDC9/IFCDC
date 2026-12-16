import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataDir = mkdtempSync(join(tmpdir(), "ifcdc-hq-backup-workflow-status-"));
process.env.IFCDC_DATA_DIR = dataDir;
const previousUploadFlag = process.env.IFCDC_DB_BACKUP_UPLOAD_ENABLED;

const DEC15 = "v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-15/ifcdc-2026-12-15T02-35-48-566Z.db.enc";
const SKIP_AT = "2026-12-14T14:23:44.000Z";
const AUDIT_AT = "2026-12-15T02:42:18.000Z";

test.after(() => {
  if (previousUploadFlag === undefined) delete process.env.IFCDC_DB_BACKUP_UPLOAD_ENABLED;
  else process.env.IFCDC_DB_BACKUP_UPLOAD_ENABLED = previousUploadFlag;
  rmSync(dataDir, { recursive: true, force: true });
});

test("runtime authorization is not the historical skipped_unauthorized clock", async () => {
  process.env.IFCDC_DB_BACKUP_UPLOAD_ENABLED = "true";
  const {
    buildDbBackupOperationalStatus,
    dbBackupRunRecord,
  } = await import("../server/hq/workflowEngine.ts");
  const skip = dbBackupRunRecord({
    ranAt: SKIP_AT,
    outcome: { status: "skipped_unauthorized" },
  });
  assert.equal(skip.lastRunStatus, "skipped_unauthorized");
  const operational = buildDbBackupOperationalStatus({
    uploadEnabled: true,
    lastRunStatus: skip.lastRunStatus,
    lastError: skip.lastError,
    lastRunAt: skip.lastRunAt,
    storedObjectKey: null,
    evidenceObjectKey: DEC15,
    evidenceCapturedAt: "2026-12-15T02:35:48.566Z",
    databaseIntegrity: "unknown",
    applicationRecovery: "pending",
  });
  assert.equal(operational.uploadAuthorization.enabled, true);
  assert.equal(operational.uploadAuthorization.source, "runtime_flag");
  assert.equal(operational.uploadAuthorization.outage, false);
  assert.equal(operational.uploadExecution.historicalLastRunStatus, "skipped_unauthorized");
  assert.equal(operational.uploadExecution.confirmed, true);
  assert.equal(operational.uploadExecution.objectKey, DEC15);
  assert.equal(operational.uploadExecution.displayLastError, null);
  assert.equal(operational.databaseIntegrity, "unknown");
  assert.equal(operational.disasterRecovery.offServerRestoreVerified, false);
  assert.equal(operational.disasterRecovery.fullRecoveryVerified, false);
  assert.notEqual(operational.uploadExecution.historicalLastRunStatus, "success");
});

test("SUCCESS is not inferred from the upload flag alone", async () => {
  const { buildDbBackupOperationalStatus } = await import("../server/hq/workflowEngine.ts");
  const operational = buildDbBackupOperationalStatus({
    uploadEnabled: true,
    lastRunStatus: "skipped_unauthorized",
    lastError: "Off-server upload is not authorized (IFCDC_DB_BACKUP_UPLOAD_ENABLED is not true). This is not an infrastructure outage.",
    lastRunAt: SKIP_AT,
    storedObjectKey: null,
    evidenceObjectKey: null,
    evidenceCapturedAt: null,
  });
  assert.equal(operational.uploadAuthorization.enabled, true);
  assert.equal(operational.uploadExecution.confirmed, false);
  assert.equal(operational.uploadExecution.objectKey, null);
  assert.equal(operational.disasterRecovery.offServerRestoreVerified, false);
});

test("listScheduledJobs reconciles a later Dec 15 audit onto a skipped db_backup row", async () => {
  process.env.IFCDC_DB_BACKUP_UPLOAD_ENABLED = "true";
  const { listScheduledJobs, persistDbBackupRun, dbBackupRunRecord, DB_BACKUP_UNVERIFIED_ERROR } =
    await import("../server/hq/workflowEngine.ts");
  const { ensureWorkflowTables } = await import("../server/hq/workflowEngineSchema.ts");
  const { ensureHqAuditTables } = await import("../server/hq/hqAuditLog.ts");
  const { getDb } = await import("../server/db.ts");
  await ensureWorkflowTables();
  await ensureHqAuditTables();
  const db = await getDb();
  await persistDbBackupRun(db, "db_backup", dbBackupRunRecord({
    ranAt: SKIP_AT,
    outcome: { status: "skipped_unauthorized" },
  }));
  await db.run(
    `INSERT INTO hq_audit_log (id, action, entity_type, entity_id, detail, actor_email, created_at)
     VALUES ('dec15-snapshot', 'database_backup_unverified', 'backup', 'db_backup', ?, 'founder', ?)`,
    `object=${DEC15} plaintext_sha256=aa ciphertext_sha256=bb restoreVerified=false`,
    AUDIT_AT,
  );

  const jobs = await listScheduledJobs();
  const backup = jobs.find((job) => String((job as { job_key?: string }).job_key) === "db_backup") as {
    last_run_status: string;
    last_run_at: string;
    lastError: string | null;
    backup_object_key: string | null;
    backup_audit_id: string | null;
    backupOperational?: {
      uploadAuthorization: { enabled: boolean; source: string };
      uploadExecution: { confirmed: boolean; objectKey: string | null; historicalLastRunStatus: string | null };
      databaseIntegrity: string;
      disasterRecovery: { offServerRestoreVerified: boolean; fullRecoveryVerified: boolean };
    };
  };
  assert.equal(backup.last_run_status, "uploaded_unverified");
  assert.notEqual(backup.last_run_status, "success");
  assert.notEqual(backup.last_run_status, "skipped_unauthorized");
  assert.equal(backup.backup_object_key, DEC15);
  assert.equal(backup.backup_audit_id, "dec15-snapshot");
  assert.equal(backup.last_run_at, "2026-12-15T02:35:48.566Z");
  assert.equal(backup.lastError, DB_BACKUP_UNVERIFIED_ERROR);
  assert.equal(backup.backupOperational?.uploadAuthorization.enabled, true);
  assert.equal(backup.backupOperational?.uploadAuthorization.source, "runtime_flag");
  assert.equal(backup.backupOperational?.uploadExecution.confirmed, true);
  assert.equal(backup.backupOperational?.uploadExecution.objectKey, DEC15);
  assert.equal(backup.backupOperational?.disasterRecovery.offServerRestoreVerified, false);
  assert.equal(backup.backupOperational?.disasterRecovery.fullRecoveryVerified, false);
  assert.equal(backup.backupOperational?.databaseIntegrity, "unknown");

  const stored = await db.get<{ last_run_status: string; backup_object_key: string }>(
    "SELECT last_run_status, backup_object_key FROM hq_scheduled_jobs WHERE job_key = 'db_backup'",
  );
  assert.equal(stored?.last_run_status, "uploaded_unverified");
  assert.equal(stored?.backup_object_key, DEC15);
});

test("listed R2 objects without an upload audit are not treated as a successful job run", async () => {
  const { reconcileDbBackupJobFromEvidence, persistDbBackupRun, dbBackupRunRecord } =
    await import("../server/hq/workflowEngine.ts");
  const { ensureWorkflowTables } = await import("../server/hq/workflowEngineSchema.ts");
  const { getDb } = await import("../server/db.ts");
  await ensureWorkflowTables();
  const db = await getDb();
  await db.run("DELETE FROM hq_audit_log WHERE action = 'database_backup_unverified'");
  await persistDbBackupRun(db, "db_backup", dbBackupRunRecord({
    ranAt: SKIP_AT,
    outcome: { status: "skipped_unauthorized" },
  }));
  const listedOnly = "v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-11/ifcdc-2026-12-11T12-00-00-000Z.db.enc";
  const listed = await reconcileDbBackupJobFromEvidence({ listedObjectKeys: [listedOnly] });
  assert.equal(listed.updated, false);
  const row = await db.get<{ last_run_status: string; backup_object_key: string | null }>(
    "SELECT last_run_status, backup_object_key FROM hq_scheduled_jobs WHERE job_key = 'db_backup'",
  );
  assert.equal(row?.last_run_status, "skipped_unauthorized");
  assert.equal(row?.backup_object_key, null);
});

test("an uploaded_unverified job without an object key is not stolen by a later audit", async () => {
  const { listScheduledJobs, DB_BACKUP_UNVERIFIED_ERROR } = await import("../server/hq/workflowEngine.ts");
  const { ensureWorkflowTables } = await import("../server/hq/workflowEngineSchema.ts");
  const { getDb } = await import("../server/db.ts");
  await ensureWorkflowTables();
  const db = await getDb();
  await db.run(
    `UPDATE hq_scheduled_jobs
     SET last_run_at = ?, next_run_at = ?, last_run_status = 'uploaded_unverified', last_error = ?,
         backup_object_key = NULL, backup_audit_id = NULL
     WHERE job_key = 'db_backup'`,
    "2026-10-19T13:00:00.000Z",
    "2026-10-20T13:00:00.000Z",
    DB_BACKUP_UNVERIFIED_ERROR,
  );
  const jobs = await listScheduledJobs();
  const backup = jobs.find((job) => String((job as { job_key?: string }).job_key) === "db_backup") as {
    last_run_status: string;
    backup_object_key: string | null;
  };
  assert.equal(backup.last_run_status, "uploaded_unverified");
  assert.equal(backup.backup_object_key, null);
});
