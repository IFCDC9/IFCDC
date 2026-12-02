# Grant Center — Private Foundation Integration (CFNJ / Foundant)

**Status:** Isolated HQ branch `hq/grant-center-cfnj-foundant` — **not production-ready**. No merge, deploy, auto-submit, CFNJ contact, or spend from this work.  
**Host:** existing Grant Center + AURA grant desk. No new `@ifcdc/*` packages, microservices, or top-level folders.  
**Flag (default false):** `GRANT_CENTER_CFNJ_SYNC_ENABLED=false`

## Architecture

Reusable **Private Foundation Integration** inside HQ:

| Piece | Path |
|---|---|
| Status enum (never collapsed) | `shared/privateFoundationConnection.ts` |
| Orchestrator + CFNJ adapter | `server/hq/privateFoundationIntegration.ts` |
| Public HTML parser | `server/hq/cfnjFindGrantsParser.ts` |
| Foundant official-API investigation | `server/hq/foundantOfficialApi.ts` |
| Grant Center UI | `/hq/grants?tab=discover` — CFNJ panel |
| AURA | Grant Center executive desk reads stored CFNJ rows |

Connection statuses (exact labels):

1. **Account Registered** — Founder attestation only (`POST /api/hq/grants/private-foundations/cfnj/account-registered`). Not a login scrape.
2. **Public Discovery Connected** — HTTP 200 public HTML from `https://cfnj.org/find-grants/` **and** parsed listings. 404 HTML ≠ connected.
3. **Authenticated Synchronization Verified** — only official **applicant** API HTTP 200 with auth. Staff/Founder cannot set this by hand.

Portal access: open `https://www.grantinterface.com/Home/Logon?urlkey=cfnjgrants`. HQ never embeds or stores portal passwords.

Public fetch is rate-limited (`GRANT_CENTER_CFNJ_MIN_FETCH_INTERVAL_MS`, default 24h) — SAM.gov daily-quota lesson: no aggressive poll. Boot does not fetch. Scheduler runs only if the flag is true.

## Foundant API vs UNVERIFIED applicant API

Investigated official Foundant GLM docs:

- Grantmaker **API Data Sets** (Advanced license): POST `https://www.grantinterface.com/API/DataSet/GetData` with `GLM-API-Key` + HMAC-SHA256 (`https://support.foundant.com/hc/en-us/articles/4404296012951-API-Data-Sets`). Audience is GLM **administrators** exporting grantee/award CSV into CRM/websites.
- Public **applicant** REST API: **UNVERIFIED / not found**. Applicants use the GrantInterface login page.
- Optional later named env (not committed): `FOUNDANT_GLM_API_KEY`, `FOUNDANT_GLM_API_SECRET`. A 200 on the grantmaker Data Set API still does **not** mark Authenticated Synchronization Verified.

## Connection requirements

1. Founder marks **Account Registered** after they registered the org on the CFNJ portal (attested).
2. Enable `GRANT_CENTER_CFNJ_SYNC_ENABLED=true` only when public HTML polling is intended.
3. Optional grantmaker keys later, named env only.
4. AURA reads Grant Center rows; eligibility is **as published** (Unknown if missing). Ranking **labels** (GOS / HR / payroll / existing community programs) are keywords, not eligibility.
5. Supporting HQ finance/HR **categories** are linked by name only — no live payroll numbers invented.
6. Qualified Founder notify (`@ifcdc/notifications` queue): open listing + published deadline + published 501(c)(3) class. Cooldown 7 days.

## Seed tracking (public / synthetic facts only)

| Opportunity | Public fact | Amount |
|---|---|---|
| Rose Anthony Howard and Elizabeth V. Brinley Next Generation Grant | Listed Upcoming; Available Dec. 1, 2026 on Find Grants | Unknown |
| Monmouth County Community Grant | Available January 8, 2027 | Unknown |
| Empower New Jersey Grant | Opening date **unverified** (no printed date on current public listing) | Unknown |

Existing funding-application packets are linked only if those files exist in this tree.

## Tests

`npm run test:grant-center-cfnj-foundant` — isolated temp DB, parser fixtures, status enum, flag off = no fetch, no password in source, Founder-only Account Registered, cannot spoof Authenticated Synchronization Verified.
