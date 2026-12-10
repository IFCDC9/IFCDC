# AURA Executive Task Engine 2.0

**Status:** Founder review — **not production-ready**. Isolated engineering PR. **Not AURA certified.**  
**Flag:** `AURA_EXECUTIVE_TASKS_ENABLED` default **false**.  
**Hourly producer flag:** `AURA_EXECUTIVE_HOURLY_ENABLED` default **false** (unset = false). Independent of the worker.  
**AI flag:** `AURA_EXECUTIVE_TASK_AI` default **false** — stays off pending Founder.  
**Do not merge, deploy, enable autoDeploy, or modify live DB / Render credentials from this workstream.**

## What this is

Durable HQ assignments for AURA: permanent IDs, authenticated creator, department, objective, priority P0–P4, deadline, enforced states, execution cursor, checkpoints, dependencies, retry policy, authorization policy, usage budget, audit history.

Voice, call, and app close **do not** cancel server work. Text and voice use the same engine. Cross-device polling + SQLite recovery. Live iPhone disconnect is **UNVERIFIED** (isolated tests only).

Genuine execution: a scheduler tick **claims up to two independent assignments**, then runs those claims **in parallel**. If a previous tick still holds the mutex, later ticks **skip** (no unbounded queue). Claim-time enforcement plus skip-on-overlap keep `maxConcurrent=2`. Cooperative yield / preemption happens at **step boundaries**. Isolated tests ≠ production certification.

## Architecture (freeze respected)

- HQ-only files under existing `server/hq`, `server/routes`, `client/src/pages/hq`, `Documents/products`.
- No new `@ifcdc/*` packages, microservices, top-level folders, Redis, extra paid workers, or vector DB.
- SQLite via existing `IFCDC_DATA_DIR` / `server/config/dataPaths.ts` (Render mount `/opt/render/project/src/data`).
- Notifications reuse HQ Postmark/Twilio + `@ifcdc/notifications` outbox. Push remains **Unsupported**. No live blast from this engine.
- Hourly `aura_autonomous_ops` job remains monitoring/briefing even when the worker is on.
- Worker (`AURA_EXECUTIVE_TASKS_ENABLED=true`) executes **Founder-created** assignments only unless `AURA_EXECUTIVE_HOURLY_ENABLED` is also true.
- `produceFromHourlyCycle` / hourly_cycle producer **must not** create new hourly assignments when `AURA_EXECUTIVE_HOURLY_ENABLED` is false or unset.
- When hourly is later authorized: producer creates `grant_discover` for broad discovery, then `grant_verify` + `grant_package` + `await_approval` for identified opportunities. Founder approval gates stay required.

## Exact activation (Founder only — do not perform from this PR)

1. Confirm a current HQ SQLite backup exists and AT-27-style recoverability was checked on an **isolated copy** (not production).
2. Set Render env `AURA_EXECUTIVE_TASKS_ENABLED=true` (or `1`) to run the worker on Founder-created assignments.
3. Leave `AURA_EXECUTIVE_HOURLY_ENABLED=false` (or unset) unless Founder separately authorizes the hourly producer.
4. Leave `AURA_EXECUTIVE_TASK_AI=false` (or unset). **Do not enable metered executive AI** until Founder separately authorizes it.
5. Do **not** raise daily/$60-window budgets, add paid infra, or turn on `autoDeploy`.
6. Manual **Render restart** of the HQ web service so the scheduler process starts.
7. Confirm `/hq/aura/executive-tasks` reports `enabled: true`, `hourlyEnabled: false` unless hourly was authorized, and still `productionReady: false`.
8. Confirm SAM.gov auto-probe remains off; grant submit and funder contact remain forbidden.

## Exact rollback / emergency disable

1. Set `AURA_EXECUTIVE_TASKS_ENABLED=false`.
2. Keep `AURA_EXECUTIVE_HOURLY_ENABLED=false`.
3. Keep `AURA_EXECUTIVE_TASK_AI=false`.
4. **Render restart** HQ so the scheduler/worker do not start.
5. Leave additive tables in place. Do not drop production tables without a Founder backup restore plan.
6. UI at `/hq/aura/executive-tasks` is safe dark: `enabled: false`, `hourlyEnabled: false`, `productionReady: false`.
7. Emergency disable is flags false + restart. No extra paid workers to tear down.

## States

`queued → running → pause_requested | paused | awaiting_approval | awaiting_dependency | blocked | retry_scheduled | completed | failed | cancelled`

**Pause reasons**

- `scheduler_preempt` / `pause_requested_by_scheduler`: higher-priority interrupt. Work **auto-resumes** when a slot is free (`maxConcurrent=2`).
- `founder`: Founder pause. **Does not** auto-resume. Founder resume only.

`claimNextStep` claims **queued / running / retry_scheduled** only. It does **not** auto-resume `awaiting_approval` or `blocked`.

Illegal transitions are rejected. Persist before ACK.

## Founder security

- Founder exclusive highest authority. `exec@ifcdc.org` never receives Founder privileges. Phone number alone ≠ identity.
- AURA may research, draft, hold internal state, and send **policy-authorized** Founder notifications.
- AURA must **not** independently: submit grants, contact funders/agencies, move money, payroll, hire/fire, contracts, purchases, modify production, deploy, change credentials/permissions, self-approve, or handle real PHI/claims.
- High-impact work requires authenticated Founder approval bound to **task + action type + destination + canonical payload hash**. Expiration, single-use, reject, revoke, replay prevention. Material payload change invalidates approval.

## Grants first

Discover/dedupe/verify from Grant Center records on the same SQLite file as HQ (`IFCDC_DATA_DIR/ifcdc.db`, Render `/opt/render/project/src/data`). The Command Center SELECT is schema-aware (`pragma_table_info`) so invented column names cannot empty the board.

**Approved external discovery:** existing Grants.gov Search2 feed (`syncGrantFeeds({ providers: ["grants_gov"] })`) with `grant_feed_sync` throttle (15 minutes). Opportunities persist on `grant_opportunities` with `source_type=grants_gov` provenance. **No SAM.gov auto probes.** Foundation Directory / CSR remain existing Grant Center wiring; they are not newly added here. Any other source is **UNVERIFIED** and is not added in this freeze.

After a successful Grants.gov `syncGrantFeeds`, Grant Center inventory is **refreshed immediately** for that assignment’s `result_json`. Newly imported rows must appear in the same report with official source URL / `source_type=grants_gov` provenance.

**Qualified funding rankings** exclude `dev_seed` / Brain fixtures, **expired** deadlines, and unsupported geography classifications (not NJ / Detroit / shared).

**Keyword HR/payroll relevance** (title/text keywords) is not the same as **verified allowable personnel expenses**. Personnel/GOS/indirect is **verified** only when opportunity cost/eligibility fields actually state those costs; otherwise **Unknown**.

Grant drafts must bind to a specific `grant_applications` and/or `grant_opportunities` row. Unrelated Grant Writer sections and generic placeholders are **blocked**, not completed.

**Not verified as Grant Center rows:** executive briefing `pipelineValue` is `SUM(grant_applications.amount_requested)` for draft/submitted/under_review. Brain v1 grants briefing also concatenates local **fixtures** (not live awards). Do not treat a $1.5M briefing figure as `grant_opportunities` evidence.

Unknown stays Unknown. Restricted payroll ≠ unrestricted. **No SAM.gov auto probes, no key rotation, no throttle bypass. No autonomous submissions or funder contact.**

Default path is deterministic DB work: `costCents: 0` with `unmetered: true` / `no_ai_call: true`. Optional AURA (`AURA_EXECUTIVE_TASK_AI=1`) is **disabled**. **No metered AI request is issued if HQ has no approved price table.** Halt is persisted in SQLite (`aura_execution_policies.metered_ai_halt`) so it survives restart. When AI is later authorized, cents come only from real provider usage JSON **and** a verified HQ model price table; otherwise halt. Isolated tests ≠ production operational readiness.

Evidence repair (`AURA_EXECUTIVE_EVIDENCE_REPAIR=1` boot-once, or Founder `POST .../repair-evidence`) appends `evidence_insufficient` events and may mark **blocked**. It does not DELETE audit history or claim empty completions as success.

## Cost policy (pending Founder)

Pilot: 2 concurrent, $2/day, $60/30d, per-task caps. Atomic reservation before metered requests. Unknown price or exhausted budget stops work and preserves checkpoints. Budget increases require Founder. Do not treat a reserved ceiling as an actual charge.

## Tests

`npm run test:aura-executive-tasks`  
AT-30 72h soak: **real wall-clock 72 hours** on isolated temp `IFCDC_DATA_DIR` only. Short smoke is labeled **not AT-30** and is **not** a 72h pass. Do not simulate elapsed time. Until a 72h run actually finishes: **IN PROGRESS or NOT RUN — not PASSED**. **Do not certify / do not merge until AT-30 actually completes 72h.**

Harness (corrective): overlapping `running` windows from state events (not both-completed), `maxConcurrent` never 3, P0 yield at step boundaries with `latestCheckpoint`, auto-continue after scheduler preempt, **process kill + restart** of the engine host (not SQLite close/reopen alone), backup copy with checkpoint rows, org memory across restart, budget halt with zero metered AI calls, outbox no live send. Failed 72h intervals **log and continue**. Preliminary 60-minute run is fail-closed and is not AT-30. Failed evidence from SHA `25eeb67` is preserved under `Documents/products/at30-soak-25eeb67/`.  
AT-27 backup recoverability: copy isolated DB, reopen, confirm tasks / checkpoints / approvals.

Compilation and isolated tests ≠ production ready. Do not classify AURA certified.

## Founder iPhone acceptance (flag still off)

Do **not** set `AURA_EXECUTIVE_TASKS_ENABLED` or `AURA_EXECUTIVE_TASK_AI` until the Founder authorizes. Render blueprint values remain `false`. Live iPhone is **UNVERIFIED** until this list is executed on a real device after authorization.

1. Confirm HQ Command Center opens on iPhone Safari (or the installed HQ PWA if present) while both flags are still **false** — page is safe dark / disabled.
2. After Founder-only activation of `AURA_EXECUTIVE_TASKS_ENABLED` (AI flag remains **false**): sign in as Founder (not `exec@ifcdc.org`, not phone-number-only).
3. Open `/hq/aura/executive-tasks`. Confirm `enabled: true`, `productionReady: false`, AI still off.
4. Create or inspect one grants assignment. Confirm the report shows Grant Center rows, source URL/provenance, and does **not** treat briefing SUM as verified funding.
5. Lock the phone / close Safari / switch apps for at least 30 seconds. Reopen Command Center. Assignment id, state, and checkpoints must still be present (disconnect must not cancel).
6. Founder **Pause**. Confirm the assignment stays paused (does **not** auto-resume). Founder **Resume**.
7. Approve or reject a pending high-impact approval in Command Center. Confirm reject/revoke does not submit a grant or contact a funder.
8. Confirm no SAM.gov auto-probe, no live notification blast, and `AURA_EXECUTIVE_TASK_AI` still **false**.
9. If anything submits, spends, or auto-resumes a Founder pause — stop and roll back flags.
