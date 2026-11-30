# IFCDC Intellectual Property and Trademark Integration

**Status:** Live on production SHA `ef75684` (PR #86) plus follow-up read-only USPTO wiring (this change).  
**Product:** IFCDC Headquarters + ifcdc.org  
**HQ route:** `/hq/intellectual-property`  
**API:** `/api/hq/intellectual-property/*`  
**Public mark API:** `GET /api/public/website/trademark`

## Official facts used

| Item | Value | Independent validation |
|---|---|---|
| Website | https://ifcdc.org | Live site |
| Mark | IFCDC | TSDR status page 2026-11-30 |
| USPTO serial | 99748115 (application serial, **not** a registration number) | TSDR |
| International Class | 041 | TSDR Goods and Services |
| Services | Academic mentoring services for charitable purposes. | TSDR Goods and Services |
| Application filing | Apr. 07, 2026 | TSDR |
| Publication | Aug. 18, 2026 | TSDR |
| Notice of Allowance date | Oct. 13, 2026 | TSDR Status + Documents tab |
| SOU or Extension due | Apr. 13, 2027 | Six calendar months after TSDR NOA date (not Founder calculation alone) |

Continue **IFCDC℠** until federal registration is issued **and** Founder approves ®. Serial is not a registration number.

## Keys (keep separate)

| Env var | Header | Host | Purpose |
|---|---|---|---|
| `USPTO_TSDR_API_KEY` | `USPTO-API-KEY` | `tsdrapi.uspto.gov` | Casestatus + casedocs |
| `USPTO_ODP_API_KEY` | `X-API-KEY` | `api.uspto.gov` | Trademark Decisions and Proceedings only |

Official docs do **not** treat ODP and TSDR keys as interchangeable.

TSDR API Manager (USPTO.gov login required): https://account.uspto.gov/api-manager/  
If that SPA shows HTTP 400 / Page Not Found, sign in at https://account.uspto.gov/ first, then open the API Manager and select **TSDR**. Historical catalog URLs under `developer.uspto.gov/api-catalog/tsdr-data-api` currently redirect to Open Data Portal home (`data.uspto.gov/home`) — they are not the TSDR key manager.

ODP key management: https://data.uspto.gov/apis (Manage API Key). TSDR casestatus is listed on ODP as a **separate** application (TSDR), not an ODP product.

## Connectivity

**unverified** unless a live read is stored. 401 / 429 / timeout / missing key → unverified, never “connected”. Hub GET does not probe TSDR. Manual Founder refresh + 24h scheduled casestatus only. Document PDF and ODP search run on **manual** Founder refresh only (PDF rate limit 4/min).

Public TSDR: [serial 99748115](https://tsdr.uspto.gov/#caseNumber=99748115&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch)

## Alerts

AURA / `@ifcdc/notifications` Founder alerts at **30, 14, and 7 days** before a due date stored from a **live TSDR NOA date**. No new microservice.

## Architecture freeze

No new `@ifcdc` package, microservice, or top-level folder. Forbidden: TEAS, USPTO payments, filings, record mutation, Blueprint-sync, production deploy from this desk.
