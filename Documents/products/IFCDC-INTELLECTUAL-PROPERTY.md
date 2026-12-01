# IFCDC Intellectual Property and Trademark Integration

**Status:** Production SHA `c2d298c` (PR #87) plus ODP 404 classification / independent auth probe (this change).  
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
| Notice of Allowance date | Oct. 13, 2026 | **Confirmed USPTO** fact (TSDR Status + Documents tab) |
| Initial SOU or Extension due | Apr. 13, 2027 | **Calculated deadline** from confirmed NOA + 6 months with zero granted extensions (TMEP 1108.01 / 37 C.F.R. §2.89). Not USPTO-stated requirement text unless TSDR includes that due date. Later extensions: `NOA + 6 months × (1 + granted_extension_count)` measured from the **original** NOA date, never rebased from an extension filing or grant date. Official: https://www.uspto.gov/trademarks/apply/intent-use-itu-forms |

Continue **IFCDC℠** until federal registration is issued **and** Founder approves ®. Serial is not a registration number.

## Keys (keep separate)

| Env var | Header | Host | Purpose |
|---|---|---|---|
| `USPTO_TSDR_API_KEY` | `USPTO-API-KEY` | `tsdrapi.uspto.gov` | Casestatus + casedocs |
| `USPTO_ODP_API_KEY` | `X-API-KEY` | `api.uspto.gov` | Trademark Decisions and Proceedings only |

Official docs do **not** treat ODP and TSDR keys as interchangeable.

### TSDR key process (verified 2026-11-30, no credential used)

| URL | What was verified |
|---|---|
| https://account.uspto.gov/api-manager/ | **HTTP 200**, `text/html`, title **MyUSPTO** (SPA shell; unauthenticated fetch is the login app, last-modified 2026-10-23). Anonymous HTTP clients that do not execute the SPA may report 404; `curl` received 200. |
| https://account.uspto.gov/ | HTTP 200, same MyUSPTO shell. Sign in here first if the manager route looks empty. |
| https://tsdrapi.uspto.gov/ (no key) | **HTTP 401** body still says: “Register for an API key at https://account.uspto.gov/api-manager/.” This is the live TSDR gateway’s own onboarding URL. |
| https://tsdr.uspto.gov/faqview | HTTP 200. FAQ: “As of October 2, 2020, you must register… See https://account.uspto.gov/api-manager/.” |
| https://www.uspto.gov/trademarks/apply/check-status-view-documents/trademark-bulk-data | HTTP 200. “You must register for an API key in order to use the TSDR APIs.” Help: APIhelp@uspto.gov. |
| https://www.uspto.gov/sites/default/files/documents/tm-enterprise-api-user-guide-v2.pdf | HTTP 200, real PDF (`%PDF`). Quote: “Sign in to the API Key Manager at https://account.uspto.gov/api-manager/” then “Select TSDR… Request API key.” Header name must be exactly `USPTO-API-KEY`. |
| https://developer.uspto.gov/api-catalog/tsdr-data-api | HTTP 301 → **https://data.uspto.gov/home** (ODP). Not a TSDR key manager. |
| https://developer.uspto.gov/files/tsdr-api-key-manager-user-guide | Same redirect to ODP home. |
| https://data.uspto.gov/documents/documents/TSDR-API-Key-Manager-user-guide.pdf | HTTP 200 but **HTML SPA** (~12 KB), not the PDF (ODP login wall). |

**Working Founder path:** USPTO.gov account → sign in at https://account.uspto.gov/ → open https://account.uspto.gov/api-manager/ → select **TSDR (Trademark Search and Data Retrieval) API** → Request API key → store only as `USPTO_TSDR_API_KEY`. Do not paste that value into ODP (`X-API-KEY` / `USPTO_ODP_API_KEY`).

ODP key management remains https://data.uspto.gov/apis (already active for Founder). TSDR casestatus is **not** an ODP product.

## Connectivity

Connection **health** is the last probe result. A cached successful payload is stored separately and is **not** shown as Connected / live probe when the last probe is stale or failed.

**TSDR:** **unverified** unless the last probe was a live GET. 401 / 429 / timeout / missing key → unverified. Hub GET does not probe. Founder **Test TSDR** and **Test ODP** are independent; missing the other key must not fail the one being tested. Manual TSDR refresh (casestatus + casedocs) and 24h scheduled reads. No aggressive polling. PDF GET is rate-limited (4/min per TSDR guide).

**ODP (do not collapse HTTP 404):** Official catalog (fetched 2026-11-30) documents GET/POST `https://api.uspto.gov/api/v1/trademark/decision-proceeding/search`, optional parameters, empty requests return top 25, pagination via `offset`/`limit` (default 25), and **404** as a search status.

- **JSON HTTP 404** is **Connected — no matching records** only with **documented empty-search evidence** in the body (`errorDetails` / `detailedMessage` text such as “No matching records found”, plus `requestIdentifier` when present). JSON 404 **without** those fields is **unclassified** (not connected-empty).
- **HTML/SPA/CloudFront 404** is **Endpoint unavailable**.
- **HTTP 200** is **Connected** only after schema validation of the Trademark Decisions search envelope (proceedings array, or documented `count` / `trademarkDecisionsDataBag` / `results`). 200 HTML, empty body, or unknown JSON is **not connected**.
- 401/403/missing key is **Authentication failed**. 429 is **Rate limited**.

Auth vs serial results are stored and shown separately. Last-write-wins by probe **finish** time; a newer finished auth failure is not overridden by an older serial success.

Founder **Test ODP** (IP Center + AURA `ip_odp_test`): (1) **auth probe** `GET …/search?limit=1` only (documented empty search, not IFCDC-specific, no TSDR key); (2) if auth is connected, **serial monitoring** `q=serialNumber:99748115&offset=0&limit=25` and further pages until complete or a 500-record cap. **`limit=1` is never used for monitoring.** Integrations Center **Test ODP auth** runs step 1 only and is Founder-only (staff 403, unauth 401). AURA `ip_odp_status` reads stored classifications. Hub GET does not auto-probe `api.uspto.gov`.

Public TSDR: [serial 99748115](https://tsdr.uspto.gov/#caseNumber=99748115&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch)

## Alerts

AURA / `@ifcdc/notifications` Founder alerts at **30, 14, and 7 days** before a **calculated** due date stored from a live TSDR NOA (TMEP 1108.01). Delivery is **per channel** (in-app vs email): an email failure does not duplicate in-app rows; email is retried independently. HQ/AURA labels distinguish **confirmed USPTO** facts, **calculated deadlines**, **recommendations**, and **unverified**. SOU filed, registration, or abandonment on official TSDR cancels the clock. Founder-only manual PDF/XML import into `data/ip/99748115/` (gitignored, 0700) while TSDR GET is unavailable — source=`manual_founder_import`, hash/type checks, no fabricated first use. No new microservice.

Founder **Notification Test Center** (`/hq/notifications`, AURA `hq_notification_test*`) sends **TEST — IFCDC HQ** messages through existing HQ Postmark/Twilio/in-app. Tests **must work without TSDR**, must **not** write `hq_ip_deadline_alerts`, and must **not** use the engineering runner. Push is reported **unsupported** until HQ implements it. See [HQ-NOTIFICATION-TEST-CENTER.md](HQ-NOTIFICATION-TEST-CENTER.md).

ODP Trademark Decisions and Proceedings path (official catalog fetched 2026-11-30): [Search](https://data.uspto.gov/apis/trademark-decisions/search) → `GET https://api.uspto.gov/api/v1/trademark/decision-proceeding/search`. Meaningful-event fingerprints use document identifiers, action dates, document types, and content — not record counts alone. Founder **Test TSDR** / **Test ODP** reject overlapping in-flight probes and apply a 60s cooldown per connector. Integrations Center has a separate **USPTO ODP Trademark Decisions** card from **USPTO TSDR**.

## Architecture freeze

No new `@ifcdc` package, microservice, or top-level folder. Forbidden: TEAS, USPTO payments, filings, record mutation, Blueprint-sync, production deploy from this desk.
