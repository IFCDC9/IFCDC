# AURA Executive Task Engine 2.0

**Status:** Founder review — **not production-ready**. Isolated engineering PR.  
**Flag:** `AURA_EXECUTIVE_TASKS_ENABLED` default **false**.  
**Do not merge, deploy, enable autoDeploy, or modify live DB / Render credentials from this workstream.**

## What this is

Durable HQ assignments for AURA: permanent IDs, authenticated creator, department, objective, priority P0–P4, deadline, enforced states, execution cursor, checkpoints, dependencies, retry policy, authorization policy, usage budget, audit history.

Voice, call, and app close **do not** cancel server work. Text and voice use the same engine. Cross-device polling + SQLite recovery.

## Architecture (freeze respected)

- HQ-only files under existing `server/hq`, `server/routes`, `client/src/pages/hq`, `Documents/products`.
- No new `@ifcdc/*` packages, microservices, top-level folders, Redis, extra paid workers, or vector DB.
- SQLite via existing `IFCDC_DATA_DIR` / `server/config/dataPaths.ts` (Render mount `/opt/render/project/src/data`).
- Notifications reuse HQ Postmark/Twilio + `@ifcdc/notifications`. Push remains **Unsupported**.
- Hourly `aura_autonomous_ops` job remains monitoring/briefing; when the flag is on it also **produces** durable assignments (deduped).

## Feature flag and rollback

1. Leave `AURA_EXECUTIVE_TASKS_ENABLED=false` (Render blueprint value `false`; `autoDeploy` remains **false**).
2. Worker/scheduler will not start. Hourly producer will not enqueue assignments.
3. To roll back a review deploy: set the flag false, restart HQ, leave tables in place (additive migrations). Do not drop production tables without a Founder backup restore plan.
4. UI at `/hq/aura/executive-tasks` is safe to ship dark: it reports `enabled: false` and `productionReady: false`.

## States

`queued → running → pause_requested | paused | awaiting_approval | awaiting_dependency | blocked | retry_scheduled | completed | failed | cancelled`

Illegal transitions are rejected. Persist before ACK.

## Founder security

- Founder exclusive highest authority. `exec@ifcdc.org` never receives Founder privileges. Phone number alone ≠ identity.
- AURA may research, draft, hold internal state, and send **policy-authorized** Founder notifications.
- AURA must **not** independently: submit grants, contact funders/agencies, move money, payroll, hire/fire, contracts, purchases, modify production, deploy, change credentials/permissions, self-approve, or handle real PHI/claims.
- High-impact work requires authenticated Founder approval bound to **task + action type + destination + canonical payload hash**. Expiration, single-use, reject, revoke, replay prevention. Material payload change invalidates approval.

## Grants first

Discover/dedupe/verify from Grant Center records on the same SQLite file as HQ (`IFCDC_DATA_DIR/ifcdc.db`, Render `/opt/render/project/src/data`). The Command Center SELECT is schema-aware (`pragma_table_info`) so invented column names cannot empty the board.

**Not verified as Grant Center rows:** executive briefing `pipelineValue` is `SUM(grant_applications.amount_requested)` for draft/submitted/under_review. Brain v1 grants briefing also concatenates local **fixtures** (not live awards). Do not treat a $1.5M briefing figure as `grant_opportunities` evidence.

Unknown stays Unknown. Restricted payroll ≠ unrestricted. **No SAM.gov auto probes, no key rotation, no throttle bypass. No autonomous submissions or funder contact.**

Executors load **actual** `grant_opportunities` rows (pragma_table_info), Detroit `detroit_workspace_records`, Grant Writer sections, org memory, and labeled briefings. Missing/nonexistent IDs, empty Detroit tables, short drafts, `dev_seed` / Brain fixtures, and fabricated IDs **block** — they do not complete.

Default path is deterministic DB work: `costCents: 0` with `unmetered: true` / `no_ai_call: true`. Optional AURA (`AURA_EXECUTIVE_TASK_AI=1`) reserves **before** the call ($2/day, $60/30d) and caps tokens. Isolated tests ≠ production operational readiness.

Evidence repair (`AURA_EXECUTIVE_EVIDENCE_REPAIR=1` boot-once, or Founder `POST .../repair-evidence`) appends `evidence_insufficient` events and may mark **blocked**. It does not DELETE audit history or claim empty completions as success.

## Cost policy (pending Founder)

Pilot: 2 concurrent, $2/day, $60/30d, per-task caps. Atomic reservation before metered requests. Unknown price or exhausted budget stops work and preserves checkpoints. Budget increases require Founder.

## Tests

`npm run test:aura-executive-tasks`  
AT-30 72h soak: harness only — **NOT PASSED / not run**.

Compilation and isolated tests ≠ production ready.
