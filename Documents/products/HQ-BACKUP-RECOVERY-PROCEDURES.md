# HQ application recovery and database reconciliation procedures

**Do not POST restore on production.** `ISOLATED_RESTORE_MUST_NOT_POST_PRODUCTION` is true in code.  
**Do not overwrite** `data/ifcdc.db`.  
**Do not rotate** `BACKUP_ENCRYPTION_KEY`. Preserve historical ciphertext and the existing v2 fingerprint.

## Measurable application recovery (isolated)

Code: `assessRestoredApplicationDatabase(restoredPath, productionDbPath)`.

Pass criteria (fixture, never the live production file):

1. Restored path is not the production path (refused otherwise; `productionPathOpened=false`).
2. `PRAGMA integrity_check` returns `ok` before any application table is read.
3. `hq_scheduled_jobs` and `hq_backup_snapshots` can be queried readonly.
4. Result `applicationRecovery=readable_scheduled_jobs_and_snapshots` is **not** full application recovery and **not** a DR certificate.
5. `fullRecoveryVerified` stays false. `externalCopy` stays `not_verified` unless a separate Founder copy check is recorded.

Founder accepted **Dec 9 isolated integrity_check=ok only**. Application recovery for that v2 object remains `not_confirmed`.

## Database reconciliation (isolated)

Code: `reconcileIsolatedDatabases({ restoredPath, comparisonSnapshotPath, productionDbPath })`.

1. Refuse if either file is the production path.
2. Open both files readonly.
3. Compare `COUNT(*)` on `hq_scheduled_jobs` and `hq_backup_snapshots` (extendable allowlisted table names).
4. Record matched tables and mismatches. Production is not opened.

## Operator steps (workstation)

Use `isolatedRestoreProcedureSteps()`:

1. Copy ciphertext to an isolated workstation path.
2. Decrypt with the **existing** v2 key. Do not rotate keys. Do not delete historical objects.
3. Open restored file readonly. `PRAGMA integrity_check`. Stop if not ok.
4. Run `assessRestoredApplicationDatabase`.
5. Run `reconcileIsolatedDatabases` against a comparison snapshot, never live production.
6. Do not call `POST /api/hq/security/backup/restore` on production.

## Capital

Independent Capital paper + shutdown sqlite recovery remains **PR #121 only**. These HQ DB procedures do not mix Capital files into AT-30 R2.
