# IFCDC Intellectual Property and Trademark Integration

**Status:** Submitted for Founder review — **not deployed**  
**Date:** 2026-11-29  
**Product:** IFCDC Headquarters + ifcdc.org  
**HQ route:** `/hq/intellectual-property`  
**API:** `/api/hq/intellectual-property/*`  
**Public mark API:** `GET /api/public/website/trademark`

## Official facts used

| Item | Value |
|---|---|
| Website | https://ifcdc.org |
| Mark | IFCDC |
| USPTO serial | 99748115 (application serial, **not** a registration number) |
| International Class | 041 |

No other trademark facts were invented. This desk does **not** claim registration, partners, or Live/Registered unless a live TSDR payload contains those fields.

## ℠ vs ®

Default public display is **IFCDC℠**.

® is enabled only when **all** of the following are true:

1. Last **successful** USPTO TSDR casestatus read includes a **registration number** that is not serial 99748115  
2. That payload includes a **registration date**  
3. **Founder-exclusive** approval is recorded in HQ  

Revoking Founder approval returns the public site to ℠. Connectivity failures never enable ®.

## TSDR connectivity

Authorized **read-only** GET:

- `https://tsdrapi.uspto.gov/ts/cd/casestatus/sn99748115/info.json`
- `https://tsdrapi.uspto.gov/ts/cd/casedocs/bundle.xml?sn=99748115`
- Header: `USPTO-API-KEY` from `USPTO_TSDR_API_KEY`

**unverified** unless a live read is stored. 401 / 429 / timeout / missing key → unverified, never “connected”. Hub GET does not probe TSDR (SAM.gov throttling lesson). Manual Founder refresh + 24h scheduled check only.

Public verification: [USPTO TSDR serial 99748115](https://tsdr.uspto.gov/#caseNumber=99748115&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch)

## Architecture freeze

No new `@ifcdc` package, microservice, or top-level folder. HQ SQLite tables + existing `@ifcdc/notifications`. Forbidden: TEAS, USPTO payments, filings, record mutation, production deploy.

## Conflict with PR #85

PR [#85](https://github.com/IFCDC9/IFCDC/pull/85) (`website/ifcdc-org-black-gold`) **already merged** to `main` (2026-11-29). This work is based on that HTML. It was **not** merged by this project. If a local copy of #85 is still open, public HTML will conflict; keep IP ℠ + TSDR footer/header changes.

## Production-readiness (not production)

- Founder-gated desk and mutations  
- No secrets committed  
- Evidence archive: GET https://ifcdc.org only (URL + capture date + hash)  
- **Not deployed.** Founder must review before any live site publish.
