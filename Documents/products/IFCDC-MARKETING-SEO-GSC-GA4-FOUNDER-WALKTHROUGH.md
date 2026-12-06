# Founder walkthrough — Google Search Console and GA4 (existing corporate Google)

**Audience:** Founder only  
**Status:** Procedure. Does **not** enable flags, deploy, create Google Cloud billing, or write secrets.  
**HQ production:** `https://ifcdc.org` / `https://ifcdc-hq-wst6.onrender.com` at commit **`41ecaba`** (full `41ecaba00893ecc022adeff21df34393292d3234`; `origin/main` merge of PR #105 is `63986f0`).  
**HQ UI:** `/hq/marketing/seo` — Founder/owner preview while `HQ_MARKETING_SEO_ENABLED` remains **false**.  
**Do not set** `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, or `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED` on Render as part of this walkthrough.  
**Phase 2:** HQ replaces placeholder `Bearer env-only` with OAuth refresh-token access tokens (and GSC service-account JWT when that env is set). Do **not** paste secrets into git.

Use Google accounts and properties the corporation **already owns**. Do **not** create a new Google Cloud billing account, paid SEO SaaS, or extra spend. Do **not** commit tokens, refresh tokens, or service-account JSON.

Related product notes: `Documents/products/IFCDC-MARKETING-SEO.md`.

---

## 1. What “Authenticated Synchronization Verified” means

HQ uses the same three statuses as Grant Center. They must not collapse:

1. **Account Registered** — Founder attestation in HQ. Not an API proof.  
2. **Public Discovery Connected** — public HTTP **200** on listed `ifcdc.org` URLs. **Not** verified Google sync.  
3. **Authenticated Synchronization Verified** — official Google API **HTTP 200** with OAuth or service-account auth **and** property-specific data for the site/property under test.

Fail closed:

- Missing env → verified **false** (`missing_credentials`)
- HTTP 401 / 403 / 404 / 5xx → verified **false**
- Public `ifcdc.org` 200 → **not** verified
- HTTP 200 on a **different** property than `GOOGLE_SEARCH_CONSOLE_SITE_URL` / `GA4_PROPERTY_ID_BARBERS` (or the matching per-product `GA4_PROPERTY_ID_*`) → **not** verified  
- Global `GA4_PROPERTY_ID` is **deprecated and ignored**. It is **not** a verification key.

Code: `shared/marketingSeoConnection.ts` (`isAuthenticatedSynchronizationVerified`, property match), `server/hq/googleMarketingAuth.ts` (refresh), `server/hq/marketingSeoEngine.ts` (`attemptAuthenticatedSync`).

---

## 2. OAuth scopes (read-only)

Grant **read-only** scopes on the **existing** OAuth client. Do not request write/indexing scopes for this walkthrough.

HQ OAuth refresh and GSC service-account JWT request **only** these two scopes. Extra scopes fail tests (`assertReadonlyMarketingScopesOnly`).

| Surface | OAuth scope | Google Cloud / consent grant name (existing corporate Google) |
|---|---|---|
| Search Console | `https://www.googleapis.com/auth/webmasters.readonly` | API: **Google Search Console API**. Consent: **View Search Console data for your verified sites** |
| GA4 Data API | `https://www.googleapis.com/auth/analytics.readonly` | API: **Google Analytics Data API**. Consent: **See and download your Google Analytics data** |

Do **not** use `webmasters` (write), `analytics` (full), Indexing API, or any other Google scope for HQ sync. Code: `GOOGLE_READONLY_SCOPES` / `GOOGLE_OAUTH_GRANT_NAMES` in `shared/marketingSeoConnection.ts`; JWT `scope` in `server/hq/googleMarketingAuth.ts`.

Google Cloud APIs to enable **on the existing project** (no new billing):

- Search Console API  
- Google Analytics Data API  

Docs: [Search Console API](https://developers.google.com/webmaster-tools), [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1).

---

## 3. Environment variable names (values never in git)

From `GOOGLE_MARKETING_ENV_NAMES` in `shared/marketingSeoConnection.ts`:

| Provider | Env names | Auth mode |
|---|---|---|
| GSC OAuth | `GOOGLE_SEARCH_CONSOLE_CLIENT_ID`, `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET`, `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN`, `GOOGLE_SEARCH_CONSOLE_SITE_URL` | Installed-app or web OAuth; refresh token from Founder corporate Google. Client id/secret may fall back to existing `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. |
| GSC service account | `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` | JSON string **or filesystem path**. **Alternative to** GSC OAuth. Add the SA email as a user on each Search Console property. |
| GA4 OAuth | **Barbers first:** `GA4_PROPERTY_ID_BARBERS`. Then, only when those properties exist: `GA4_PROPERTY_ID_BEAUTY`, `GA4_PROPERTY_ID_EDUCATION`, `GA4_PROPERTY_ID_IFCDC_ORG`. Plus `GA4_CLIENT_ID`, `GA4_CLIENT_SECRET`, `GA4_REFRESH_TOKEN` | OAuth only (no `GA4_SERVICE_ACCOUNT_JSON`). Client id/secret may fall back to `GOOGLE_CLIENT_*`. Refresh token may fall back to `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN` if that grant already includes `analytics.readonly`. **Do not set `GA4_PROPERTY_ID`.** |

`GOOGLE_SEARCH_CONSOLE_SITE_URL` must be the **exact** Search Console property URL (URL-prefix or Domain property as shown in GSC). For Barbers-first: `sc-domain:ifcdcbarbersapp.com` or `https://ifcdcbarbersapp.com/`.  
Per-product `GA4_PROPERTY_ID_*` is the numeric property id (not a Measurement ID like `G-XXXX`). **Do not invent IDs.** If a product has no GA4 property yet, leave **that** env unset; HQ must stay unverified for that product. Removing or changing a mapped `GA4_PROPERTY_ID_*` invalidates previously stored metrics (dashboard **stale-unverified**, sessions not shown as live verified).

Where they go **later** (Founder-only, **not now**): Render service `ifcdc-hq` env. Never in git, never in this PR, never in HQ API JSON.

---

## 4. OAuth vs service account

**OAuth (GSC and GA4) — existing corporate Google**  
1. In the **existing** Google Cloud project, open the existing OAuth client (Web or Desktop). Do **not** create a new GCP project or billing account.  
2. Enable **Search Console API** and **Google Analytics Data API** on that project if they are not already enabled.  
3. OAuth consent: scopes `https://www.googleapis.com/auth/webmasters.readonly` and `https://www.googleapis.com/auth/analytics.readonly` only.  
4. Sign in as the **corporate** Google user who already owns Search Console / GA4 (the account that completed GSC for `ifcdcbarbersapp.com`).  
5. Obtain a **refresh token** with those scopes (OAuth playground or the existing desktop/web client `access_type=offline` + `prompt=consent`). Copy it once into Render — never into git, chat, or HQ JSON.  
6. Render service `ifcdc-hq` env (Founder-only, later — **not this PR**):

   - `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET` / `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN`  
   - `GOOGLE_SEARCH_CONSOLE_SITE_URL` = `sc-domain:ifcdcbarbersapp.com` **or** `https://ifcdcbarbersapp.com/` (exact GSC property)  
   - `GA4_PROPERTY_ID_BARBERS` (numeric, Barbers first). Do **not** set global `GA4_PROPERTY_ID`. Optional later: `GA4_PROPERTY_ID_BEAUTY` / `_EDUCATION` / `_IFCDC_ORG` only when those properties exist. `GA4_CLIENT_ID` / `GA4_CLIENT_SECRET` / `GA4_REFRESH_TOKEN` (or reuse GSC refresh token if it already has `analytics.readonly`)  
   - Optional reuse: leave GSC/GA4 client id/secret unset and keep existing `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` if that client is the one that issued the refresh token.

7. HQ refreshes access tokens automatically via `POST https://oauth2.googleapis.com/token` (`grant_type=refresh_token`) and caches them until ~90 seconds before expiry. Placeholder `Authorization: Bearer env-only` is removed.

**Service account (GSC only in current env surface)**  
1. Use an existing SA in the same project, or create one **without** enabling paid APIs beyond Search Console.  
2. Put JSON in `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` on Render (not git).  
3. In Search Console → Settings → Users: add `…@….iam.gserviceaccount.com` with **Full** or at least property access sufficient to read (`webmasters.readonly` via SA).  
4. Domain-property vs URL-prefix: the SA must be added on **each** property you will query (`ifcdc.org` and `ifcdcbarbersapp.com` are separate).

GA4 service-account JSON is **not** a named HQ env yet. Do not invent `GA4_SERVICE_ACCOUNT_JSON`. Use GA4 OAuth until a later Founder-authorized change.

---

## 5. Corporate properties to use (do not invent)

Confirm in the **existing** Google accounts (clicks, not code):

**Search Console** — [https://search.google.com/search-console](https://search.google.com/search-console)

- **Barbers (this HQ tenant):** `sc-domain:ifcdcbarbersapp.com` or URL-prefix `https://ifcdcbarbersapp.com/` — Founder already verified this property.  
- **ifcdc.org** remains a separate GSC property for the `ifcdc_org` tenant. Do not treat an ifcdc.org 200 as verified for barbers.  
- Do **not** add DNS TXT / HTML file verification in this walkthrough.

**GA4** — [https://analytics.google.com](https://analytics.google.com)

- Open Admin → Property settings. Copy the numeric **Property ID** only if a property already exists.  
- Do not create a new GA4 property or Google Cloud billing to “complete” HQ.

---

## 6. Read-only sync validation (HTTP 200, property-specific)

Run **after** env is on Render **and** Founder is logged into HQ. Keep `HQ_MARKETING_SEO_ENABLED=false`. Founder preview GET `/api/hq/marketing/seo/dashboard` should still be **200** with `enabled: false`, `founderPreview: true`.

### 6.1 GSC

Official list-sites, then Search Analytics (Founder presses Authenticated sync; no timer while monitoring flag is false):

```
GET https://searchconsole.googleapis.com/webmasters/v3/sites
Authorization: Bearer <access_token>
```

**Pass only if:** HTTP **200**, `siteEntry` includes `GOOGLE_SEARCH_CONSOLE_SITE_URL`, **and** that URL is `ifcdcbarbersapp.com` / `sc-domain:ifcdcbarbersapp.com` for the barbers tenant.

Property-specific search analytics (read-only; HQ now calls this on Founder sync and stores query/clicks/impressions/position):

```
POST https://searchconsole.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query
```

Body example (no secrets):

```json
{
  "startDate": "2026-11-01",
  "endDate": "2026-12-01",
  "dimensions": ["query"],
  "rowLimit": 10
}
```

**Pass only if:** HTTP **200** for **that** `siteUrl`. HTTP 403 = SA/OAuth user is not an owner/user on that property. HTTP 401 = bad/missing token.

HTTP 200 on a **different** host (for example ifcdc.org while the barbers tenant is selected) stays **unverified**.

### 6.2 GA4

HQ checks metadata then runReport for the **product** env (Barbers: `GA4_PROPERTY_ID_BARBERS`):

```
GET https://analyticsdata.googleapis.com/v1beta/properties/{GA4_PROPERTY_ID_BARBERS}/metadata
POST https://analyticsdata.googleapis.com/v1beta/properties/{GA4_PROPERTY_ID_BARBERS}:runReport
Authorization: Bearer <access_token>
```

Minimal read-only body:

```json
{
  "dateRanges": [{ "startDate": "28daysAgo", "endDate": "yesterday" }],
  "metrics": [{ "name": "sessions" }, { "name": "totalUsers" }, { "name": "screenPageViews" }]
}
```

**Pass only if:** both calls HTTP **200** and metadata `name` matches `GA4_PROPERTY_ID_BARBERS` (or the other product env when that product is selected). HTTP 403 = no access. Dashboard shows sessions/users/page views only while the current env still matches the stored `propertyId`; if the env is removed or changed, stored metrics become **stale-unverified** and sessions show **Unknown**.

### 6.3 HQ Command Center action

When Founder presses authenticated sync in `/hq/marketing/seo` (Founder/owner only; allowed in preview while the module flag is false; **not** on a timer):

- Verified is stored only when `usedOfficialAuth === true`, `officialApiHttpStatus === 200`, **and** `propertyMatched === true`.  
- Do not enable indexing submit (`HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED`). Phase 2 does not auto-call Google Indexing API.

---

## 6.4 GSC labeling (not department performance)

Search Console rows for Barbers are **property-level** for `ifcdcbarbersapp.com` / `sc-domain:ifcdcbarbersapp.com`. They are the whole Search Console property, not a department slice of a larger domain.

- Dashboard keyword table: **Search Console property-level (ifcdcbarbersapp.com) · barbers product only**  
- Education and Beauty Store have **no** dedicated GSC property. They must **not** inherit Barbers GSC queries (or ifcdc.org domain-wide queries) as department performance. Those tenants stay unverified for GSC until a dedicated property exists.

---

## 6.5 Barbers-first authenticated integration (Founder credentials — later, not this PR)

Tessa does **not** enter secrets, call live Google with credentials, deploy, or enable flags. Founder-only, when ready:

1. On Render `ifcdc-hq`, set **only** Barbers GSC + Barbers GA4:
   - `GOOGLE_SEARCH_CONSOLE_SITE_URL` = `sc-domain:ifcdcbarbersapp.com` or `https://ifcdcbarbersapp.com/`
   - GSC OAuth (`GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `_SECRET` / `_REFRESH_TOKEN`) **or** `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON`
   - `GA4_PROPERTY_ID_BARBERS` (numeric) + GA4 OAuth (`GA4_CLIENT_ID` / `_SECRET` / `_REFRESH_TOKEN`, or GSC refresh token that already has `analytics.readonly`)
   - Leave `GA4_PROPERTY_ID_BEAUTY`, `GA4_PROPERTY_ID_EDUCATION`, `GA4_PROPERTY_ID_IFCDC_ORG`, and deprecated `GA4_PROPERTY_ID` **unset**
2. Keep `HQ_MARKETING_SEO_ENABLED=false`. Sign in to HQ as Founder. Open `/hq/marketing/seo`, tenant **barbers**.
3. Press **Authenticated sync** for GSC, then GA4 (Founder-gated; not a timer).
4. **Expect** official HTTP **200** and property match: GSC site list includes the Barbers property; GA4 metadata name matches `GA4_PROPERTY_ID_BARBERS`. Dashboard: Authenticated Synchronization Verified **true** for Barbers only.
5. Switch tenant to education / beauty_store / ifcdc_org: GSC and GA4 remain **unverified** until those products have their own properties and env. Education/beauty must not show Barbers GSC queries.

No live Google call from this repository with secrets. Tests mock HTTP 200.

---

## 7. What this walkthrough does not do

- No Render env changes from Tessa.  
- No `HQ_MARKETING_SEO_ENABLED=true`.  
- No DNS, GoDaddy, or Search Console TXT from this document.  
- No Google Cloud billing.  
- No secrets in git.  
- AT-30 soak and Barbers PR #36 merge are out of scope.

---

## 8. Blocker if Founder cannot sign in to production HQ

Unauthenticated `/api/hq/marketing/seo/status` and `/dashboard` return **401**. Seed/demo passwords may **401** on production. Founder must use production HQ credentials. Tessa must **not** guess passwords. Until Founder login succeeds, live `enabled: false` / `founderPreview: true` cannot be quoted from the API (code default remains false; production health does not echo this flag).
