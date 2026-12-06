# IFCDC Digital Marketing & SEO Command Center

**Status:** Phase 2 read-only Google auth (GSC + GA4). **Not production-ready. Not deployed.**  
**Flag:** `HQ_MARKETING_SEO_ENABLED` default **false** — do not enable in production  
**Monitoring flag:** `HQ_MARKETING_SEO_MONITORING_ENABLED` default **false**  
**Indexing submit flag:** `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED` default **false** (no auto-submit)  
**Route:** `/hq/marketing/seo` (Founder-only internal preview with HQ auth; flag stays off)  
**Primary objective:** Position **IFCDC Barbers** as #1 organic Google result for the brand name; increase national visibility.

This file is Founder review documentation. It does **not** create Google Cloud billing, buy SEO SaaS, merge, or deploy HQ.

## Architecture (HQ-only)

Freeze-safe: no new `@ifcdc/*` packages, microservices, or top-level folders.

| Surface | Path |
|---|---|
| Flag | `server/hq/marketingSeoFlag.ts` |
| Engine | `server/hq/marketingSeoEngine.ts` |
| Google auth | `server/hq/googleMarketingAuth.ts` (OAuth refresh + GSC service-account JWT) |
| Routes | `server/routes/marketingSeo.routes.ts` mounted at `/api/hq/marketing/seo` |
| Statuses | `shared/marketingSeoConnection.ts` |
| UI | `client/src/pages/hq/MarketingSeoCommandCenterPage.tsx` |
| Tests | `script/hq-marketing-seo-command-center.test.ts` |

Reusable tenants: `barbers`, `beauty_store`, `education`, `ifcdc_org`.

## Connection statuses (never collapse)

Same model as CFNJ Grant Center:

1. **Account Registered** — Founder attestation only  
2. **Public Discovery Connected** — public HTTP 200 on listed ifcdc.org URLs  
3. **Authenticated Synchronization Verified** — official Google API **HTTP 200** with a real access token **and** property match (barbers GSC = `ifcdcbarbersapp.com` / `sc-domain:ifcdcbarbersapp.com`; GA4 = per-product `GA4_PROPERTY_ID_BARBERS` / `_BEAUTY` / `_EDUCATION` / `_IFCDC_ORG`. Global `GA4_PROPERTY_ID` is ignored.)

Do not claim verified without HTTP 200 **and** property match. HTTP 401/403 stays unverified.

## Google / App Store APIs

| Surface | Phase 2 |
|---|---|
| Google Search Console API | **Functional** read-only OAuth refresh or service-account JWT. Sites list + Search Analytics. Property must match. |
| GA4 Data API | **Functional** read-only OAuth refresh. Metadata + runReport (sessions, users, page views). Property ID must match. |
| Google Indexing API | Documented; Founder-gated; **default no submit**. Limited to JobPosting/BroadcastEvent per Google docs. |
| Apple App Store analytics | **UNVERIFIED** official **free** API. Read-only placeholder. App Store Connect requires paid Developer Program. |
| Google Play Developer API | Official API exists for Play Console; **not called**. Placeholder until HTTP 200. |

OAuth / service-account setup (env names only — never commit values):

- `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET` / `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN` / `GOOGLE_SEARCH_CONSOLE_SITE_URL`
- `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` (JSON string or path; HQ never writes this to git)
- `GA4_PROPERTY_ID_BARBERS` / `GA4_PROPERTY_ID_BEAUTY` / `GA4_PROPERTY_ID_EDUCATION` / `GA4_PROPERTY_ID_IFCDC_ORG` / `GA4_CLIENT_ID` / `GA4_CLIENT_SECRET` / `GA4_REFRESH_TOKEN` (do **not** use deprecated `GA4_PROPERTY_ID`)

Connection requirements:

1. Founder already owns the Search Console property and GA4 property. Do **not** create Google Cloud billing or spend for this HQ module.
2. Enable Search Console API and Analytics Data API on that existing project.
3. OAuth installed-app/web client: store client id, secret, and refresh token in HQ env. Service-account alternative for GSC: `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON`.
4. **Authenticated Synchronization Verified** is true only after official API **HTTP 200** with a refreshed access token **and** the configured property. HTTP 401/403, missing env, property mismatch, or public URL 200 is not verified.
5. `HQ_MARKETING_SEO_ENABLED` defaults **false**. Preview is Founder/owner only. Keyword/GA4 sync is Founder-gated and does **not** run on a timer while `HQ_MARKETING_SEO_MONITORING_ENABLED` is false.

Do **not** create Google Cloud billing for this module. Use properties the Founder already owns.

## What is real vs placeholder

- **Real HQ UI + SQLite store** for connections, GSC keyword rows, GA4 sessions/users/page views (Unknown until verified).  
- **Placeholder** App Store / Play analytics panels.  
- **Unknown** rankings until GSC verified for the matching property.  
- **Read-only** Barbers acquisition via existing operations snapshot if token is configured. Booking/payments/storefront not modified.  
- **Notifications** via existing `@ifcdc/notifications` only when monitoring flag is later turned on.

## Preserve

AT-30 soak, PR #93 unmerged, `AURA_EXECUTIVE_TASKS_ENABLED` false. Do **not** set `HQ_MARKETING_SEO_ENABLED`. No Google Cloud billing.

**Production (post PR #105):** Render `/api/health` reports commit `41ecaba` (`41ecaba00893ecc022adeff21df34393292d3234`). Flag remains default **false**.

**Founder GSC/GA4 walkthrough:** `Documents/products/IFCDC-MARKETING-SEO-GSC-GA4-FOUNDER-WALKTHROUGH.md` (Barbers-first; per-product `GA4_PROPERTY_ID_*`; GSC rows labeled Search Console property-level for ifcdcbarbersapp.com; grants **View Search Console data for your verified sites** + **See and download your Google Analytics data**; mapping removal invalidates stored GA4; env names only; no secrets in git).
