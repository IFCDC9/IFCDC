# Authorized daily encrypted backup policy (proposed)

**Status:** PROPOSED — not activated  
**Upload flag:** `IFCDC_DB_BACKUP_UPLOAD_ENABLED` remains **not** `"true"`  
**Spend:** no new R2, Twilio, Postmark, or other expenditure in this change  
**Capital recovery:** remains isolated in PR #121 — this policy does not activate Capital paper or shutdown sqlite uploads  

This document is a Founder-facing policy draft. Implementing the software hooks does not authorize daily PUT, object deletion, key rotation, production restore, or extra spend.

## Proposed recovery point objective

| Control | Proposed value | Activation |
|---|---|---|
| RPO | 24 hours | Only after Founder sets `IFCDC_DB_BACKUP_UPLOAD_ENABLED=true` for an authorized window |
| Cadence | Existing `db_backup` daily job | Job already exists; uploads stay gated |
| Encryption | Existing v2 AES-256-GCM `IFCDCDB1` key | **Do not rotate.** Preserve historical ciphertext |
| Namespace | `v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/` | Historical `daily/2026-10-*` stays untouched |

## Retention controls (proposed, not wired to DELETE)

| Class | Keep | Deletion |
|---|---|---|
| v2 daily encrypted objects | Last 10 calendar copies (`OFF_SERVER_DAILY_RETENTION`) | Helper exists; **not** called by PUT in this PR |
| Historical October objects | Forever unless Founder later authorizes | Prefix `daily/2026-10-*` is protected |
| On-disk plaintext snapshots | Existing 3-row HQ table | Unrelated to R2 ciphertext |

No object deletion is performed by this policy document or this PR.

## Expenditure limits

| Item | Limit in this PR |
|---|---|
| R2 PUT | None (`IFCDC_DB_BACKUP_UPLOAD_ENABLED` not `"true"`) |
| R2 GET/List against production | Not required to merge this PR |
| Twilio SMS / Postmark email | Paid Founder alerts only if `IFCDC_BACKUP_RELIABILITY_NOTIFY=true` (defaults off). HQ in-app is free |
| New cloud products | None |
| Capital trading / Capital R2 | None — PR #121 only |

## Monitoring (authorized-off is not an outage)

When the upload flag is not `"true"`:

- Scheduler status is `skipped_unauthorized`
- `last_error` states this is **not** an infrastructure outage
- Failed-upload SMS/email must not fire
- Stale recovery-point HQ notices are informational, not R2/network/crypto failures

When the flag **is** `"true"`:

- Missed backups (no independently verified object within 24h)
- Failed authorized uploads (R2 / network / crypto)
- Deduplicated Founder SMS, email, and HQ in-app via existing `@ifcdc/notifications`

## Founder acceptance recorded here

- Dec 9 v2 object isolated `integrity_check=ok` **only**
- Full production DR certification remains **withheld**
