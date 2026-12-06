# Founder checklist — Barbers-first GSC / GA4 (controlled)

**Founder only.** Tessa does not open Google Account, Render secrets, or production HQ login.  
**Procedure:** `Documents/products/IFCDC-MARKETING-SEO-BARBERS-FIRST-GSC-GA4-PROCEDURE.md`  
**Code:** PR #107 SHA `01bbe7fff6decbe7589429fc13f007844dd197a1` — **do not merge** from this checklist.  
**Flags stay off.** No deploy, DNS, or spend.

Print or copy this list. Check boxes only after **you** complete the step.

---

## A. Preserve / do not do

- [ ] Leave **AT-30** soak / operational cert **PENDING** (do not start 72h soak from this checklist)
- [ ] Leave **PR #93** unmerged
- [ ] Leave `AURA_EXECUTIVE_TASKS_ENABLED` **false**
- [ ] Do **not** set `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, or `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED`
- [ ] Do **not** merge PR 107, push to `hq/marketing-seo-gsc-ga4-auth`, or change SHA `01bbe7f`
- [ ] Do **not** paste tokens, refresh tokens, or service-account JSON into git, Slack, or tickets
- [ ] Do **not** create Google Cloud billing or a new GCP project

---

## B. Confirm OAuth grants (corporate Google Account)

Account that already owns Search Console for **ifcdcbarbersapp.com**.

- [ ] Open [Google Account → Security → Your connections to third-party apps and services](https://myaccount.google.com/connections)
- [ ] Open the **existing** HQ / corporate OAuth client (do not create a new client unless the current one cannot be limited to read-only)
- [ ] Grant present: **View Search Console data for your verified sites** (`webmasters.readonly`)
- [ ] Grant present: **See and download your Google Analytics data** (`analytics.readonly`)
- [ ] No write Search Console grant
- [ ] No full Analytics manage/edit grant
- [ ] No Indexing API grant

---

## C. Confirm Search Console property

- [ ] Search Console shows domain property **`sc-domain:ifcdcbarbersapp.com`** as **verified** (already done — do not add DNS TXT from this checklist)
- [ ] That property is the **only** GSC target for Barbers HQ sync

---

## D. Copy numeric GA4 Barbers property ID (in-repo is UNVERIFIED)

HQ docs and `.env.example` comments **do not** contain a real numeric Barbers property ID. Do **not** use test IDs (`123456789`).

- [ ] analytics.google.com → **Admin** → **Property settings**
- [ ] Confirm this is the **Barbers** property (not org / education / beauty)
- [ ] Copy **Property ID** (digits only — **not** `G-XXXX`)
- [ ] Keep it off git; you will paste it only into Render

If no Barbers GA4 property exists: **stop**. Leave `GA4_PROPERTY_ID_BARBERS` unset. HQ GA4 stays **Unknown** / unverified. Do not invent an ID.

---

## E. Render `ifcdc-hq` env (names — you type the values)

- [ ] `GOOGLE_SEARCH_CONSOLE_SITE_URL` = `sc-domain:ifcdcbarbersapp.com`
- [ ] GSC OAuth: `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET` / `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN`  
      **or** SA: `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` (JSON or path; SA user added on that GSC property)
- [ ] `GA4_PROPERTY_ID_BARBERS` = numeric ID from §D (only if copied from Admin)
- [ ] GA4 OAuth: `GA4_CLIENT_ID` / `GA4_CLIENT_SECRET` / `GA4_REFRESH_TOKEN`  
      **or** GSC refresh token already includes `analytics.readonly`
- [ ] **Unset:** `GA4_PROPERTY_ID_BEAUTY`, `GA4_PROPERTY_ID_EDUCATION`, `GA4_PROPERTY_ID_IFCDC_ORG`, `GA4_PROPERTY_ID`
- [ ] Confirm marketing flags still **false** / absent

Restart/redeploy is a **Founder** Render action. This checklist does not authorize Tessa to deploy. If HQ is still on production commit **without** PR 107, authenticated refresh-token sync is **not** live — do not treat old HQ as verified.

---

## F. Founder-only HQ sync (after env)

Keep `HQ_MARKETING_SEO_ENABLED` **false**. Founder preview of `/hq/marketing/seo` is allowed.

- [ ] Sign in to HQ as Founder
- [ ] Tenant **barbers**
- [ ] **Authenticated sync** for Search Console (`POST /api/hq/marketing/seo/connections/sync` `{ "provider": "gsc", "productKey": "barbers" }`)
- [ ] Response: `verified: true`, `officialApiHttpStatus: 200`, `propertyMatched: true`, `reason: "http_200"` (property `sc-domain:ifcdcbarbersapp.com`)
- [ ] Keyword table: real queries; label **Search Console property-level (ifcdcbarbersapp.com) · barbers product only**
- [ ] **Authenticated sync** for GA4 (`provider: "ga4"`)
- [ ] Response: `verified: true`, HTTP **200**, metadata matches `GA4_PROPERTY_ID_BARBERS`
- [ ] KPI **GA4 sessions** is a number from Google — **not** Unknown
- [ ] Switch tenant to education / beauty_store: GSC/GA4 still **unverified** (no inherited Barbers metrics)

If GSC 200 but GA4 not 200: keywords may be live; **GA4 sessions stay Unknown**. That is correct.

| Sync `reason` | Action |
|---|---|
| `missing_credentials` | Finish §E |
| `missing_property` | Finish §D / set `GA4_PROPERTY_ID_BARBERS` |
| `property_mismatch` | Site URL must be exactly `sc-domain:ifcdcbarbersapp.com`; GA4 ID must match Barbers property metadata |
| `http_denied` | Re-check §B grants and API enablement on existing GCP project (Search Console API + Analytics Data API) |
| `http_200` | Pass |

---

## G. What HQ will **not** show until §F passes

- Live Google keyword rankings
- Live GA4 sessions / users / page views (remain **Unknown**)
- Authenticated Synchronization Verified = true

Do not screenshot invented numbers.

---

## H. Still PENDING after this checklist

- [ ] Operational cert / **AT-30** 72h soak: **PENDING** (not run)
- [ ] PR **#107** merge: **not** authorized here
- [ ] Production HQ deploy of 107: **not** authorized here
