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
| Google auth | `server/hq/googleMarketingAuth.ts` (WIF preferred, SA JWT for GSC+GA4, OAuth refresh) |
| Routes | `server/routes/marketingSeo.routes.ts` mounted at `/api/hq/marketing/seo` |
| Statuses | `shared/marketingSeoConnection.ts` |
| UI | `client/src/pages/hq/MarketingSeoCommandCenterPage.tsx` |
| Tests | `script/hq-marketing-seo-command-center.test.ts` |

Reusable tenants: `barbers`, `beauty_store`, `education`, `ifcdc_org`.

## Connection statuses (never collapse)

Same model as CFNJ Grant Center:

1. **Account Registered** — Founder attestation only  
2. **Public Discovery Connected** — public HTTP 200 on listed ifcdc.org URLs  
3. **Authenticated Synchronization Verified** — official Google API **HTTP 200** with WIF, service-account JWT, or OAuth **and** exact property match (Barbers GSC `sc-domain:ifcdcbarbersapp.com`; GA4 `GA4_PROPERTY_ID_BARBERS=567621292` only) **and** `reason === "http_200"`. Redirect, spoof, mismatch, and 401 stay unverified.  

Do not claim verified without HTTP 200 **and** property match. HQ does not inject gtag; Barbers website GTM is [PR #37](https://github.com/IFCDC9/ifcdc-barbers-backend696/pull/37) (`GTM-KQRMQ6JT`).

## Google / App Store APIs

| Surface | Phase 1 |
|---|---|
| Google Search Console API | **Real official owner API** scaffolded. Env names only. Verified only after authenticated HTTP 200. |
| GA4 Data API | **Real official owner API** scaffolded. Same rule. |
| Google Indexing API | Documented; Founder-gated; **default no submit**. Limited to JobPosting/BroadcastEvent per Google docs. |
| Apple App Store analytics | **UNVERIFIED** official **free** API. Read-only placeholder. App Store Connect requires paid Developer Program. |
| Google Play Developer API | Official API exists for Play Console; **not called**. Placeholder until HTTP 200. |

OAuth / service-account setup (env names only — never commit values):

- `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET` / `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN` / `GOOGLE_SEARCH_CONSOLE_SITE_URL`
- `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` (JSON string or path **later**; HQ never writes this to git; prefer Render WIF)
- `GA4_PROPERTY_ID_BARBERS` (Barbers only; Founder-verified `567621292`) / `GA4_CLIENT_ID` / `GA4_CLIENT_SECRET` / `GA4_REFRESH_TOKEN`
- Deprecated `GA4_PROPERTY_ID` is ignored as a verification key

Connection requirements:

1. Founder already owns the Search Console property and GA4 property. Do **not** create Google Cloud billing or spend for this HQ module.
2. Enable Search Console API and Analytics Data API on that existing project.
3. Prefer Render WIF (Pro, pool `ifcdc-aura-render`, OIDC provider `ifcdc-hq`) impersonating `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com`. Issuer `https://oidc.render.com/tea-d69ppqbh46gs7383lb40` (official pattern `https://oidc.render.com/{WORKSPACE_ID}`; workspace OIDC discovery verified; HQ service ID Founder-transcribed / Render API UNVERIFIED). Exact GSC property `sc-domain:ifcdcbarbersapp.com`. JSON key in `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` is a later Founder step if WIF is unavailable. OAuth refresh remains valid. Do not set Render env in this PR.
4. **Authenticated Synchronization Verified** is true only after official API **HTTP 200**, authenticated access, exact Barbers property match, **and** `reason === "http_200"`. HTTP 401/403, missing env, property mismatch, unofficial STS/IAM/path/host, or public `ifcdc.org` 200 is not verified. Failed endpoint validation after a prior 200 does not inherit leftover verified. Removing or changing `GA4_PROPERTY_ID_BARBERS` marks stored metrics **stale-unverified** and does not treat them as live sessions.
5. `HQ_MARKETING_SEO_ENABLED` defaults **false**. Preview is Founder/owner only.

Do **not** create Google Cloud billing for this module. Use properties the Founder already owns.

## What is real vs placeholder

- **Real HQ UI + SQLite store** for connections, sitemap list, keyword Unknown rows, AURA recommendations from stored data.  
- **Placeholder** App Store / Play analytics panels.  
- **Unknown** rankings until GSC verified.  
- **Read-only** Barbers acquisition via existing operations snapshot if token is configured. Booking/payments/storefront not modified.  
- **Notifications** via existing `@ifcdc/notifications` only when monitoring flag is later turned on.

## Preserve

AT-30 soak, PR #93 unmerged, `AURA_EXECUTIVE_TASKS_ENABLED` false. Do **not** set `HQ_MARKETING_SEO_ENABLED`. No Google Cloud billing.

**Production (post PR #105):** Render `/api/health` reports commit `41ecaba` (`41ecaba00893ecc022adeff21df34393292d3234`). Flag remains default **false**.

**Founder GSC/GA4 walkthrough:** `Documents/products/IFCDC-MARKETING-SEO-GSC-GA4-FOUNDER-WALKTHROUGH.md` (read-only scopes `webmasters.readonly` / `analytics.readonly`; env names only; no secrets in git).

**AURA dedicated SA + Render WIF:** `Documents/products/IFCDC-MARKETING-SEO-AURA-GOOGLE-SA-AUTH.md`. Google-side WIF completed (pool `ifcdc-aura-render`, provider `ifcdc-hq`). Prefer keyless WIF on Render Pro; JSON key only if Founder later authorizes. Live HTTP 200 still needs Founder Render env later. Do not generate keys. Do not merge PR #107. AT-30 / PR #93 preserved.

**PR #109 freeze (this branch):** readiness **OPERATIONAL CERT PENDING**. Do not merge/deploy #109 until Founder authorizes after AT-30 soak due `2026-12-07T15:08:56Z` **and** backup-restoration verification. Checkpoint `Documents/products/IFCDC-MARKETING-SEO-PR109-RELEASE-CHECKPOINT.md`. Rollback target if #109 is ever deployed later: production HQ `41ecaba` (`Documents/products/IFCDC-MARKETING-SEO-PR109-ROLLBACK.md`). Founder checklist: `Documents/products/IFCDC-MARKETING-SEO-PR109-FOUNDER-OPERATIONAL-CHECKLIST.md`.
