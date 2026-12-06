# Founder walkthrough — Google Search Console and GA4 (existing corporate Google)

**Audience:** Founder only  
**Status:** Procedure. Does **not** enable flags, deploy, create Google Cloud billing, or write secrets.  
**HQ production:** `https://ifcdc.org` / `https://ifcdc-hq-wst6.onrender.com` at commit **`41ecaba`** (full `41ecaba00893ecc022adeff21df34393292d3234`; `origin/main` merge of PR #105 is `63986f0`).  
**HQ UI:** `/hq/marketing/seo` — Founder/owner preview while `HQ_MARKETING_SEO_ENABLED` remains **false**.  
**Do not set** `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, or `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED` on Render as part of this walkthrough.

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
- HTTP 200 on a **different** property than `GOOGLE_SEARCH_CONSOLE_SITE_URL` / `GA4_PROPERTY_ID` → **not** verified

Code: `shared/marketingSeoConnection.ts` (`isAuthenticatedSynchronizationVerified`), `server/hq/marketingSeoEngine.ts` (`attemptAuthenticatedSync`).

---

## 2. OAuth scopes (read-only)

Grant **read-only** scopes on the **existing** OAuth client. Do not request write/indexing scopes for this walkthrough.

| Surface | OAuth scope | Purpose |
|---|---|---|
| Search Console | `https://www.googleapis.com/auth/webmasters.readonly` | List sites and read search analytics |
| GA4 Data API | `https://www.googleapis.com/auth/analytics.readonly` | Read property reports |

Do **not** use `webmasters` (write) or `analytics` (full) for HQ sync.

Google Cloud APIs to enable **on the existing project** (no new billing):

- Search Console API  
- Google Analytics Data API  

Docs: [Search Console API](https://developers.google.com/webmaster-tools), [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1).

---

## 3. Environment variable names (values never in git)

From `GOOGLE_MARKETING_ENV_NAMES` in `shared/marketingSeoConnection.ts`:

| Provider | Env names | Auth mode |
|---|---|---|
| GSC OAuth | `GOOGLE_SEARCH_CONSOLE_CLIENT_ID`, `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET`, `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN`, `GOOGLE_SEARCH_CONSOLE_SITE_URL` | Installed-app or web OAuth; refresh token from Founder corporate Google |
| GSC service account | `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` | JSON string or path. **Alternative to** GSC OAuth. Add the SA email as a user on each Search Console property. |
| GA4 OAuth | `GA4_PROPERTY_ID_BARBERS` (Barbers: `567621292`), `GA4_CLIENT_ID`, `GA4_CLIENT_SECRET`, `GA4_REFRESH_TOKEN` | OAuth still valid. Global `GA4_PROPERTY_ID` is ignored. |
| GSC + GA4 service account | `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` | Same SA JSON/path for **both** GSC (`webmasters.readonly`) and GA4 Data API (`analytics.readonly`). Prefer Render WIF (see AURA SA doc). |
| WIF (keyless) | `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT_EMAIL` | Render Pro OIDC issuer `https://oidc.render.com/tea-d69ppqbh46gs7383lb40` (official pattern `https://oidc.render.com/{WORKSPACE_ID}`; OIDC discovery verified). Pool `ifcdc-aura-render`, provider `ifcdc-hq`. Impersonate `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com`. |

`GOOGLE_SEARCH_CONSOLE_SITE_URL` for Barbers must be the **exact** domain property `sc-domain:ifcdcbarbersapp.com`. The URL-prefix form `https://ifcdcbarbersapp.com/` does **not** count as a match.  
`GA4_PROPERTY_ID` is the numeric property id (not a Measurement ID like `G-XXXX`). **Do not invent IDs.** If the corporation has no GA4 property yet, leave GA4 env unset; HQ must stay unverified for GA4.

Where they go **later** (Founder-only, **not now**): Render service `ifcdc-hq` env. Never in git, never in this PR, never in HQ API JSON.

---

## 4. OAuth vs service account

**OAuth (GSC and GA4)**  
1. In the existing Google Cloud project, open the existing OAuth client (or create a client **in that project** — still no new billing account).  
2. Scopes: `webmasters.readonly` and/or `analytics.readonly` only.  
3. Sign in as the **corporate** Google user who already owns Search Console / GA4.  
4. Store client id, client secret, and refresh token in Render env names above.  
5. HQ sync must send a real Bearer access token obtained from that refresh token. Placeholder `Authorization: Bearer env-only` is **not** a verified sync.

**Service account (GSC only in current env surface)**  
1. Use an existing SA in the same project, or create one **without** enabling paid APIs beyond Search Console.  
2. Put JSON in `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` on Render (not git).  
3. In Search Console → Settings → Users: add `…@….iam.gserviceaccount.com` with **Full** or at least property access sufficient to read (`webmasters.readonly` via SA).  
4. Domain-property vs URL-prefix: the SA must be added on **each** property you will query (`ifcdc.org` and `ifcdcbarbersapp.com` are separate).

The same `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` (or Render WIF impersonating `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com`) now covers **GA4 Data API** with `analytics.readonly`. Do **not** invent `GA4_SERVICE_ACCOUNT_JSON`. See `Documents/products/IFCDC-MARKETING-SEO-AURA-GOOGLE-SA-AUTH.md`.

---

## 5. Corporate properties to use (do not invent)

Confirm in the **existing** Google accounts (clicks, not code):

**Search Console** — [https://search.google.com/search-console](https://search.google.com/search-console)

- Property for **ifcdc.org** (URL-prefix `https://ifcdc.org/` and/or Domain `ifcdc.org` — use whichever is already verified).  
- Property for **ifcdcbarbersapp.com** if it already exists. If it does not exist, **do not create DNS TXT / HTML file verification in this walkthrough**; stop and record “property missing.”

**GA4** — [https://analytics.google.com](https://analytics.google.com)

- Open Admin → Property settings. Copy the numeric **Property ID** only if a property already exists.  
- Do not create a new GA4 property or Google Cloud billing to “complete” HQ.

---

## 6. Read-only sync validation (HTTP 200, property-specific)

Run **after** env is on Render **and** Founder is logged into HQ. Keep `HQ_MARKETING_SEO_ENABLED=false`. Founder preview GET `/api/hq/marketing/seo/dashboard` should still be **200** with `enabled: false`, `founderPreview: true`.

### 6.1 GSC

Official list-sites (scaffold endpoint in `attemptAuthenticatedSync`):

```
GET https://searchconsole.googleapis.com/webmasters/v3/sites
Authorization: Bearer <access_token>
```

**Pass only if:** HTTP **200** and `siteEntry` includes the exact `GOOGLE_SEARCH_CONSOLE_SITE_URL` (for example `https://ifcdc.org/` or `sc-domain:ifcdc.org`).

Property-specific search analytics (read-only; not auto-called until HQ HTTP client is Founder-reviewed):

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

Repeat independently for `ifcdcbarbersapp.com` with its own site URL env when that property exists.

### 6.2 GA4

Scaffold endpoint:

```
POST https://analyticsdata.googleapis.com/v1beta/properties/{GA4_PROPERTY_ID}:runReport
Authorization: Bearer <access_token>
```

Minimal read-only body:

```json
{
  "dateRanges": [{ "startDate": "7daysAgo", "endDate": "yesterday" }],
  "metrics": [{ "name": "sessions" }]
}
```

**Pass only if:** HTTP **200** and the JSON is for **that** numeric property. HTTP 403 = no access to that property. Do not treat another property’s 200 as verified.

### 6.3 HQ Command Center action

When Founder later presses authenticated sync in `/hq/marketing/seo`:

- Verified is stored only when `usedOfficialAuth === true` **and** `officialApiHttpStatus === 200`.  
- Do not enable indexing submit (`HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED`). Phase 1 does not auto-call Google Indexing API.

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
