# IFCDC Digital Marketing & SEO Command Center

**Status:** Phase 1 HQ scaffold. **Not production-ready.**  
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
| Routes | `server/routes/marketingSeo.routes.ts` mounted at `/api/hq/marketing/seo` |
| Statuses | `shared/marketingSeoConnection.ts` |
| UI | `client/src/pages/hq/MarketingSeoCommandCenterPage.tsx` |
| Tests | `script/hq-marketing-seo-command-center.test.ts` |

Reusable tenants: `barbers`, `beauty_store`, `education`, `ifcdc_org`.

## Connection statuses (never collapse)

Same model as CFNJ Grant Center:

1. **Account Registered** — Founder attestation only  
2. **Public Discovery Connected** — public HTTP 200 on listed ifcdc.org URLs  
3. **Authenticated Synchronization Verified** — official Google API **HTTP 200** with OAuth or service-account auth only  

Do not claim verified without that HTTP 200.

## Google / App Store APIs

| Surface | Phase 1 |
|---|---|
| Google Search Console API | **Real official owner API** scaffolded. Env names only. Verified only after authenticated HTTP 200. |
| GA4 Data API | **Real official owner API** scaffolded. Same rule. |
| Google Indexing API | Documented; Founder-gated; **default no submit**. Limited to JobPosting/BroadcastEvent per Google docs. |
| Apple App Store analytics | **UNVERIFIED** official **free** API. Read-only placeholder. App Store Connect requires paid Developer Program. |
| Google Play Developer API | Official API exists for Play Console; **not called**. Placeholder until HTTP 200. |

OAuth env names (never commit values):

- `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `_CLIENT_SECRET` / `_REFRESH_TOKEN` / `_SITE_URL` / `_SERVICE_ACCOUNT_JSON`
- `GA4_PROPERTY_ID` / `GA4_CLIENT_ID` / `GA4_CLIENT_SECRET` / `GA4_REFRESH_TOKEN`

Do **not** create Google Cloud billing for this module. Use properties the Founder already owns.

## What is real vs placeholder

- **Real HQ UI + SQLite store** for connections, sitemap list, keyword Unknown rows, AURA recommendations from stored data.  
- **Placeholder** App Store / Play analytics panels.  
- **Unknown** rankings until GSC verified.  
- **Read-only** Barbers acquisition via existing operations snapshot if token is configured. Booking/payments/storefront not modified.  
- **Notifications** via existing `@ifcdc/notifications` only when monitoring flag is later turned on.

## Preserve

AT-30 soak, PR #93 unmerged, `AURA_EXECUTIVE_TASKS_ENABLED` false, no HQ production deploy, no merge from this document.
