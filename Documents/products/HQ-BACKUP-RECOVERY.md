# HQ Database Backup Recovery

## Isolated restore — PASSED (2026-10-18)

- Date: 2026-10-18
- Commit live at verification: `293fc37`
- Object: `daily/2026-10-17/ifcdc-2026-10-17T02-58-57-772Z.db.enc`
- integrity_check: ok
- source_bytes: 755859492
- plaintext deleted: yes
- Automated uploads: still off (`IFCDC_DB_BACKUP_UPLOAD_ENABLED` not enabled) until a separate approval
- Production: unchanged
- Production credentials were not rotated

## External copy — VERIFIED (2026-10-18)

- Mount path: `/Volumes/IFCDC HQ Secure Backups`
- Destination: `/Volumes/IFCDC HQ Secure Backups/IFCDC-HQ-R2-VERIFIED-2026-10-17/ifcdc-2026-10-17T02-58-57-772Z.db.enc`
- Size: 755859492 bytes (source and copy)
- SHA-256: `d8d73a2ebe2ec3de4617ed16dda509786e2c0ee35bb5d876a555ac8d88736e91` (source and copy match)
- External copy: verified
- Local download and R2 object retained
- No plaintext `.db` written in the new folder

The October 17 object stays closed. This change does not replace it.

## October 19 off-server object — integrity accepted, recovery not complete

Recorded from evidence already accepted. This change does not download the object again and does not rerun `integrity_check`.

- Object: `daily/2026-10-19/ifcdc-2026-10-19T11-58-23-661Z.db.enc`
- Bucket: `ifcdc-hq-db-backups`
- source_bytes / ciphertext_bytes: 794116132
- ciphertext SHA-256: `82a36aa544d787592e92f29c32241809ac3e35f60c3c6d8b4c7a85eb23b76dd8`
- plaintext_bytes: 794116096
- Envelope overhead: 36 bytes, matching IFCDCDB1 (8-byte magic + 12-byte IV + 16-byte tag)
- integrity_check: ok
- user_table_count: 225
- `hq_scheduled_jobs`: 14 rows readable
- `hq_backup_snapshots`: 3 rows readable
- plaintext_deleted: yes
- Production database was not opened and was not overwritten
- The October 19 upload did not insert a new `hq_backup_snapshots` row. Existing on-disk snapshot rows, including October 13, stay in place.

### Status levels

- Database integrity: passed (`integrity_check` ok) for this object
- Application recovery: readable scheduled-job and snapshot rows only. Automated criteria (readonly open, integrity before any application read, a known table can be queried, a missing critical table fails, production path is never opened) were tested on a fixture. This production object was not opened again from the workstation, so the whole application is not recovered.
- External copy: not verified
- Full recovery / off-server restore verified: false

## October 19 15:58:58Z object — separate from the morning record

This object does not inherit the 11:58:23Z integrity evidence.

- Object: `daily/2026-10-19/ifcdc-2026-10-19T15-58-58-133Z.db.enc`
- Bucket: `ifcdc-hq-db-backups`
- Scheduler status seen for that run: `uploaded_unverified`, `restoreVerified=false`
- Isolated restore reported `ciphertext_match` yes, `plaintext_match` yes, `integrity_check` ok, and database integrity passed. The hash strings were not pasted with that result. They stay on the `database_backup_unverified` audit row for this object key. This record does not copy the morning ciphertext.
- Application recovery: not confirmed. The isolated restore did not include an application-recovery line, so this object does not receive `readable_scheduled_jobs_and_snapshots`.
- Full recovery stays false. External copy stays not verified.
- Live Backup Health at `2de4a3d` reads evidence only for the morning object key. It cannot show this object until a deploy that includes `persistVerifiedOffServerObjectEvidence`.
- The Database Backup Snapshot card reads the object key or audit id stored on that scheduled-job row. It does not select an upload because the object time is within two hours of `last_run_at`. A run without a stored key or audit id shows verification unknown, including when only one upload is nearby. Integrity passed comes only from that object's evidence. Application recovery and external copy stay pending unless that object's own check passed. Full recovery stays false. The card does not change `last_run_status` or `last_error`, and it does not show an isolated-restore approval gate. The morning object is not evidence for the 15:58:58Z run. A row written before this column existed stays null until a later upload stores the key.
- Byte counts were not pasted. A missing count is stored as unknown. It is not filled from the morning object.
- The ciphertext is not on this Mac. The external destination remains `/Volumes/IFCDC HQ Secure Backups/IFCDC-HQ-R2-VERIFIED-2026-10-19/ifcdc-2026-10-19T15-58-58-133Z.db.enc`. The morning file still needs its own copy at `/Volumes/IFCDC HQ Secure Backups/IFCDC-HQ-R2-VERIFIED-2026-10-19/ifcdc-2026-10-19T11-58-23-661Z.db.enc`. Nothing was downloaded or copied there.

### External copy — not done

`/Volumes/IFCDC HQ Secure Backups` was mounted. The October 17 copy is still at `IFCDC-HQ-R2-VERIFIED-2026-10-17/`. The October 19 ciphertext is not on this Mac. Render deleted the temp file. R2 credentials and `BACKUP_ENCRYPTION_KEY` were not taken from the environment or from the HQ `.env`, and the disk was not searched for them. No file was written to the secure volume, to `/Volumes/IFCDC`, or to any other backup folder.

## Department Reporting Schedule

- Job key: `ops_department_reporting`
- Name: Department Reporting Schedule
- `schedule_expr`: `weekly`
- Next run is `last_run_at` plus 7 days. The due runner uses that interval. It does not treat a stored next of last plus 1 day as the cadence.
- A stored next earlier than last plus the weekly interval is corrected on the due tick. `last_run_status` and `last_error` stay as they were.
- The funding boot gate does not skip this job. It runs when the weekly interval has elapsed.

## v2 production upload fingerprint and recovery dest (2026-12-08)

- Production backup upload requires SHA-256 of the 32-byte encryption key to equal `c00faae73198d3720387860a67b9a53e349047575fed882b31443bb8adc55e71`. That value is a fingerprint, not the key. The key is not logged.
- Isolated recovery files are created with mode `0600`. A failed authenticated decrypt unlinks only the dest this attempt created. A pre-existing dest is not removed (`O_EXCL` / `wx`).
- `IFCDC_DB_BACKUP_UPLOAD_ENABLED` stays unset here. October `daily/2026-10-*` evidence above is unchanged.

## Dec 9 v2 object — independently verified integrity only (2026-12-11)

Founder accepted isolated `integrity_check=ok` **only**. Full production DR certification is withheld.

- Object: `v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/2026-12-09/ifcdc-2026-12-09T12-04-32-603Z.db.enc`
- Bucket: `ifcdc-hq-db-backups`
- ciphertext SHA-256: `936cfee530184672a606b843c032764d7de8bacf95be45fe07698c1b0d620a42`
- plaintext SHA-256: `07af2ec65618fda00dd8713494dba48e6a5231635a4da1b0fca7aef4f384e0a0`
- ciphertext_bytes / R2 Content-Length: 1313116196
- Application recovery: **not confirmed**
- Full recovery / off-server restore verified: false
- This v2 key is **not** the October 19 historical object. Backup Health resolves the latest independently verified object dynamically. Dec 9 remains recorded evidence until a newer independently verified object supersedes it. October 19 stays labeled historical.
- List/audit/v2 prefix: `v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/`
- Daily encrypted backup **policy** is proposed in `HQ-BACKUP-DAILY-POLICY.md` and is **not** activated. Flag stays false. No extra spend.
- Recovery/reconciliation procedures: `HQ-BACKUP-RECOVERY-PROCEDURES.md`. Do not POST restore on production.
- Capital recovery stays in PR #121 (not merged). Authorized Capital backups are local `IFCDC_DATA_DIR` paper + shutdown sqlite only. `CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED` stays frozen false. Capital files are never PUT to AT-30 R2. Full production DR remains UNCERTIFIED.
