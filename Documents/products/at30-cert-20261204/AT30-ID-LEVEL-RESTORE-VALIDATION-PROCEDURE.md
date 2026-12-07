# AT-30 ID-level backup restoration validation — PROCEDURE (approval gated)

**Role:** Tessa  
**Workstream:** A — Design only  
**Status:** PREPARE FOR APPROVAL BEFORE EXECUTION — **NOT RUN**  
**KeeKee:** isolated AT-30 72h **ACCEPTED** (not production certification)  
**Date:** 2026-12-07

This file is a procedure. It does **not** authorize restore, production HQ writes, backup overwrite, flag enable, spend, deploy, or merge.

Do **not** execute until Founder explicitly authorizes isolated validation. Do **not** merge this PR. Flags remain **false**.

---

## 1. Exact paths (from `hq-aura-executive-soak.ts` `copyFileSync`)

Certified interval check (pinned execution `e74a980`):

```ts
const src = eng.getDbPath(); // path.join(IFCDC_DATA_DIR, "ifcdc.db")
const restoreDir = mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-restore-"));
const dest = path.join(restoreDir, "ifcdc.db");
copyFileSync(src, dest);
// then COUNT(*) >= 1 on tasks / checkpoints / approvals only
```

`getDbPath()` is `path.join(getDataDir(), "ifcdc.db")` with `getDataDir()` = `process.env.IFCDC_DATA_DIR`. The 72h daemon set `IFCDC_DATA_DIR` to the evidence directory.

| Role | Path | Notes |
|---|---|---|
| **Reference dataset** (src) | `/Volumes/IFCDC/AT30-CERT-20261204/ifcdc-aura-soak-72h-daemon/ifcdc.db` | Isolated soak SQLite after 72 wall-clock hours. `at30-status.json` **PASSED** (`startedAt` `2026-12-04T15:08:56.093Z`, `elapsedHours` ~72.001, `intervalFailures` 0). KeeKee: **ACCEPTED isolated 72h**, **not** production cert. SHA-256 `1733139849bb29333ff513ed0f4aee1f6065479bcc6378248c72a3b6e1f46f7e` (file mtime 2026-12-07 ~10:09 local). **Preserve. Do not overwrite.** |
| **Harness snapshot** (dest) | `$TMPDIR/ifcdc-aura-soak-restore-<random>/ifcdc.db` | Created each interval by `mkdtempSync(tmpdir(), "ifcdc-aura-soak-restore-")` then discarded. **Not retained.** No durable snapshot exists from COUNT(*) checks. macOS typical root: `/var/folders/.../T/`. |
| **HQ scheduled backups dir** | `${IFCDC_DATA_DIR}/backups` via `getBackupDir()` | **Absent** on the daemon evidence dir. Soak did not use `hqBackupService.createDatabaseBackup`. |
| **Not the 72h reference** | `/Volumes/IFCDC/AT30-CERT-20261204/ifcdc-aura-soak-72h/ifcdc.db` | Aborted/early; status **IN PROGRESS**; 284K vs daemon 912K. Preserve; do not use as restore source. |
| **Not the 72h reference** | `/Volumes/IFCDC/AT30-CERT-20261204/ifcdc-aura-soak-72h-live/ifcdc.db` | **STOPPED**; preserve; do not use. |
| **Forbidden** | Production HQ `data/ifcdc.db`, Render `/opt/render`, `IFCDC_PRODUCTION`, `restoreFromBackup()` | Out of scope. Never open for write. Never restore into. |

**Execution snapshot (only after Founder auth):** a **new** directory that is **not** the evidence tree, e.g. `mkdtempSync` under OS temp **or** a Founder-authorized isolated `IFCDC_DATA_DIR` whose name contains `ifcdc-aura-soak` (see `assertIsolatedNonProductionDir`). Copy **into** that new dest. Never copy onto the reference path. Never rotate/delete `AT30-CERT-20261204` files.

---

## 2. Why `COUNT(*)` is insufficient

Interval `backupRestore: true` only requires:

- `SELECT COUNT(*) FROM aura_executive_tasks` ≥ 1  
- `SELECT COUNT(*) FROM aura_task_checkpoints` ≥ 1  
- `SELECT COUNT(*) FROM aura_task_approvals` ≥ 1  

That can pass while restore is wrong:

1. **Different identities, same counts** — new UUIDs / rebuilt rows still yield COUNT ≥ 1.  
2. **Missing + extra nets out** — drop task A, insert task B; COUNT unchanged.  
3. **Duplicates** — UNIQUE/PK not enforced on a broken copy; COUNT can exceed or hide collisions. Soak DB has **no** declared `FOREIGN KEY` clauses on executive tables; `PRAGMA foreign_keys` is **0**. COUNT never checks this.  
4. **Modified payloads** — same PK, different `snapshot_json`, `execution_cursor`, `state`, `version`, `payload_hash`. COUNT is blind.  
5. **Wrong tables** — steps, events, memory, outbox, ledger, leases, policies, migrations, `grant_opportunities` unused by the three COUNTs.  
6. **Recovery lie** — `checkpoint_id` / cursor on the task can disagree with `aura_task_checkpoints`; process-kill recovery (`restoredFromCheckpoint`) is not proven by COUNT.  
7. **File identity** — ephemeral dest was never hashed against src; a truncated or WAL-inconsistent copy can still have COUNT ≥ 1.  
8. **Schema drift** — missing columns (`pause_reason`, `fencing_token`) or missing migrations (4 names expected) still COUNT rows.  
9. **Not production cert** — isolated soak COUNT cannot certify HQ restore (`restoreFromBackup` overwrites `getDbPath()` in place after a pre-restore backup — **forbidden here**).

Until ID-level + schema + checksum comparison **passes** on an isolated copy, restore remains **UNVERIFIED**. Isolated 72h ACCEPTED ≠ production certification.

---

## 3. Scope (isolated soak DB tables)

Read-only inventory of the **reference** file (design inspect 2026-12-07; no restore; no writes):

| Table | PK / identity | Approx rows (reference) |
|---|---|---|
| `aura_executive_tasks` | `id` TEXT PK; `idempotency_key` UNIQUE | 8 |
| `aura_task_steps` | `id` TEXT PK; UNIQUE(`task_id`,`seq`); `idempotency_key` UNIQUE | 10 |
| `aura_task_checkpoints` | `id` TEXT PK | 9 |
| `aura_task_approvals` | `id` TEXT PK | 1 |
| `aura_task_memory` | `id` TEXT PK | 1 |
| `aura_task_events` | `id` TEXT PK | 30 |
| `aura_task_dependencies` | `id` TEXT PK; UNIQUE(`task_id`,`depends_on_task_id`) | 0 |
| `aura_worker_leases` | `id` TEXT PK; `step_id` UNIQUE | 0 |
| `aura_notification_outbox` | `id` TEXT PK; `event_id` UNIQUE; `idempotency_key` UNIQUE | 8 |
| `aura_usage_ledger` | `id` TEXT PK | 11 |
| `aura_execution_policies` | `key` TEXT PK | 2 |
| `aura_executive_repair_runs` | `id` TEXT PK | 0 |
| `aura_executive_schema_migrations` | `id` INTEGER PK; `name` UNIQUE | 4 |
| `grant_opportunities` | `id` TEXT PK (soak seed) | present |
| Adjacent HQ tables in same file | `hq_audit_log`, `hq_knowledge_*` | include in **full-file** tier |

Logical FKs (not SQLite FK): `task_id` → `aura_executive_tasks.id`; checkpoint `step_id` → `aura_task_steps.id`; `tasks.checkpoint_id` → `aura_task_checkpoints.id`; leases `task_id`/`step_id`.

---

## 4. Procedure (execute only after Founder auth)

**Hard stops:** no production HQ DB write; no `restoreFromBackup`; no overwrite of reference/backups/evidence; no merge of PRs **#93 / #107 / #109**; flags **false**; no spend/deploy; `AURA_EXECUTIVE_TASKS_ENABLED` remains unset/false.

### 4.1 Isolated workspace

1. Founder authorizes a **new** isolated directory (OS temp **or** isolated `IFCDC_DATA_DIR` containing `ifcdc-aura-soak`, not production markers).  
2. Do **not** set `IFCDC_DATA_DIR` to `/Volumes/IFCDC/AT30-CERT-20261204/ifcdc-aura-soak-72h-daemon`.  
3. `assertIsolatedNonProductionDir` must pass. `DATABASE_URL=""`, `IFCDC_PRODUCTION=""`, `RENDER=""`.  
4. Destination filename: `<new-dir>/ifcdc.db` — must not exist yet.

### 4.2 Snapshot copy (read source, write only new dest)

1. Open reference **read-only**: `file:<reference>?mode=ro`.  
2. Confirm `PRAGMA integrity_check` = `ok` on reference (read-only).  
3. Record reference SHA-256 (must still be `1733139849bb29333ff513ed0f4aee1f6065479bcc6378248c72a3b6e1f46f7e` unless Founder documents a later frozen hash).  
4. `copyFileSync(reference, dest)` **once**. If dest exists, **abort**.  
5. Hash dest; require SHA-256 **equal** to reference (bit-identical file copy). Inequality = FAIL (WAL/partial copy). Do not “fix” by writing the reference.  
6. Open dest **read-only** for all later checks.

### 4.3 Schema / FK

On **both** files (read-only):

1. `sqlite_master` table+index SQL equal per name.  
2. `PRAGMA table_info` column order/names/types/pk flags equal.  
3. Migrations: names `{001_aura_executive_core, 002_aura_executive_evidence_repair, 003_aura_executive_pause_reason, 004_aura_executive_step_fencing}` present in both.  
4. `PRAGMA foreign_keys` recorded (expected **0** on this soak DB).  
5. **Logical FK audit** on dest (and equal violation counts on src):  
   - orphan `aura_task_steps.task_id`  
   - orphan `aura_task_checkpoints.task_id` / `step_id`  
   - `aura_executive_tasks.checkpoint_id` not in checkpoints (unless NULL)  
   - orphan events/memory/approvals/outbox/ledger/leases `task_id`  
   - duplicate PK / duplicate unique keys (`GROUP BY id HAVING COUNT(*) > 1` — should be impossible if PK held; FAIL if any)

### 4.4 PK / identity / checksums (ID-level)

For every in-scope table:

1. **ID set equality:** `SELECT id FROM t ORDER BY 1` (or `key` for policies) — dest vs src. Classify: **missing** (in src not dest), **extra** (in dest not src), **dup** (repeat id). Any non-empty = FAIL.  
2. **Row checksum:** for each PK, canonical concatenation of all columns (NULL as `\0`, stable column order from `table_info`). SHA-256 per row. Mismatch = **modified**.  
3. Unique keys: `idempotency_key` (tasks, steps, outbox), `event_id` (outbox), `(task_id, seq)` steps — set equality + checksum.

Pass only if missing = extra = dup = modified = 0 for all in-scope tables.

### 4.5 Executive checkpoints / recovery state

Compare per `aura_executive_tasks.id`:

| Field | Rule |
|---|---|
| `state` | exact |
| `execution_cursor` | exact |
| `checkpoint_id` | exact; if non-null, row exists in `aura_task_checkpoints` with same `id` |
| `version` | exact |
| `pause_reason` | exact |
| latest checkpoint `cursor` | equals task `execution_cursor` when `checkpoint_id` points at that row **or** document intentional lag (FAIL unless Founder-accepted exception) |
| `snapshot_json` | checksum match per checkpoint id |
| `aura_task_steps.state`, `fencing_token`, `retry_count`, `next_retry_at` | exact per step id |
| `aura_worker_leases` | same set (expected empty at rest) |
| `aura_execution_policies` including `metered_ai_halt` / `pilot` | exact JSON |
| `aura_executive_repair_runs` | exact (expected empty) |

Cross-check soak evidence **without modifying it**: `engine-host-done-*-22194.json` under the daemon dir is **read-only evidence** of process-kill recovery during soak; do not treat those JSON files as the SQLite snapshot.

### 4.6 Pass / fail

| Result | Meaning |
|---|---|
| **PASS** | File SHA-256 match **and** ID-level missing/extra/dup/modified = 0 **and** schema/logical FK OK **and** checkpoint/recovery fields match. Isolated restore **verified** for this soak DB only. **Still not production cert.** |
| **FAIL** | Any mismatch. Do not retry by writing the reference. Do not promote COUNT(*) `backupRestore: true`. |
| **NOT RUN** | This document until Founder auth. Current state. |

Write a **new** report file (suggested: `/Volumes/IFCDC/AT30-CERT-20261204/AT30-ID-LEVEL-RESTORE-VALIDATION-RESULT.md` **only after** execution). Do not overwrite `at30-status.json`, `ifcdc.db`, interval logs, or this procedure.

---

## 5. What execution would require Founder auth

| Action | Founder auth required? |
|---|---|
| Isolated `IFCDC_DATA_DIR` / temp dest for a **new** copy | **Yes** |
| `copyFileSync` reference → **new** dest | **Yes** (this is the restore **copy**, not in-place restore) |
| Read-only ID/checksum/schema comparison | **Yes** (gated execution) |
| Set `IFCDC_DATA_DIR` to production or evidence dir in-place | **Never** |
| `restoreFromBackup` / `POST /backup/restore` / overwrite HQ `ifcdc.db` | **Never** (this workstream) |
| Overwrite `/Volumes/IFCDC/AT30-CERT-20261204/**` soak DB, status, backups | **Never** |
| Enable `AURA_EXECUTIVE_TASKS_ENABLED` | **No — remains false** |
| Merge PRs #93, #107, #109 | **No** |
| Spend / Render deploy / production cert | **No** |

---

## 6. Preservation / flags / this session

- Evidence root **preserved**: `/Volumes/IFCDC/AT30-CERT-20261204/` (daemon soak DB, aborted dirs, PIN, monitor, interval logs).  
- Isolated soak DB **not overwritten**.  
- Production HQ DB **not written**.  
- Restore **not run**. Backups **not overwritten** (none under daemon `backups/`).  
- Flags **false**. No spend. No deploy. This PR **not merged**.

Canonical copies:

- IFCDC drive: `/Volumes/IFCDC/AT30-CERT-20261204/AT30-ID-LEVEL-RESTORE-VALIDATION-PROCEDURE.md`  
- Repo (this isolated docs branch from `origin/main`): `Documents/products/at30-cert-20261204/AT30-ID-LEVEL-RESTORE-VALIDATION-PROCEDURE.md`
