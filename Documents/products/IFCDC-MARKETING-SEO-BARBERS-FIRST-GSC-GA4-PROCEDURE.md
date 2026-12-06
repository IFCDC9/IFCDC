# Barbers-first Google integration — controlled procedure

**Audience:** Founder + Tessa (docs only in this packet)  
**Status:** Procedure. **Not executed** against live Google in this session.  
**Product:** IFCDC Barbers first. Beauty / Education / ifcdc.org stay **unset**.  
**GSC property (THE verified property):** `sc-domain:ifcdcbarbersapp.com`  
**Code checkpoint (do not merge, do not push):** [PR #107](https://github.com/IFCDC9/IFCDC/pull/107) SHA **`01bbe7fff6decbe7589429fc13f007844dd197a1`** (`hq/marketing-seo-gsc-ga4-auth`).  
**This packet:** isolated docs branch `docs/barbers-first-gsc-ga4-procedure` from `origin/main`. Does **not** amend PR 107.

**Do not:** merge PR 107, deploy HQ, change DNS, enable flags, spend, log into Founder’s Google as Tessa, paste secrets in git, invent a GA4 property ID, or call Google APIs with credentials from this session.

**Preserve:** AT-30 soak (operational cert **PENDING** — harness **NOT PASSED / not run**), PR #93 unmerged, `AURA_EXECUTIVE_TASKS_ENABLED` false, `HQ_MARKETING_SEO_ENABLED` false, `HQ_MARKETING_SEO_MONITORING_ENABLED` false, `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED` false.

Founder checklist: `Documents/products/IFCDC-MARKETING-SEO-BARBERS-FIRST-FOUNDER-CHECKLIST.md`.

---

## 1. What this session can and cannot demonstrate

| Item | This session |
|---|---|
| OAuth scopes in **code** (PR 107 SHA `01bbe7f`) | **Verified in code:** only `webmasters.readonly` and `analytics.readonly` |
| Numeric `GA4_PROPERTY_ID_BARBERS` in HQ docs / `.env.example` comments | **UNVERIFIED** — not present in-repo (placeholders and test IDs only) |
| Live Google HTTP 200 | **Cannot run** without Founder env on Render |
| Live keyword / session numbers in HQ Marketing CC | **Cannot demonstrate** — would be faked if invented. HQ currently shows **Unknown** until verified sync |
| Third-party access on Founder’s Google Account | **Founder-only** checklist below. Tessa does **not** open that account |

Live Google metrics in HQ Marketing Command Center require, in order: (1) PR 107 code on the HQ process that Founder uses, (2) Founder-set Render env, (3) Founder-authenticated `POST /api/hq/marketing/seo/connections/sync` for `gsc` then `ga4`, (4) official HTTP **200** **and** exact property match. None of that is done here.

---

## 2. OAuth grants — code (already) + Founder account check

### 2.1 Code (PR 107 checkpoint — already)

On SHA `01bbe7f`:

- `shared/marketingSeoConnection.ts`: `GOOGLE_READONLY_SCOPES` and `GOOGLE_MARKETING_SCOPE_ALLOWLIST` are **only**
  - `https://www.googleapis.com/auth/webmasters.readonly`
  - `https://www.googleapis.com/auth/analytics.readonly`
- `assertReadonlyMarketingScopesOnly` **rejects** write scopes (`webmasters`, `analytics` without `.readonly`, Indexing API).
- `server/hq/googleMarketingAuth.ts` uses that allowlist for OAuth refresh **and** GSC service-account JWT `scope`.

Tessa does **not** log into Founder’s Google to re-prove this. The Founder checklist is how the **account** grant is confirmed.

### 2.2 Founder Google Account → Third-party access (expected grant names)

Founder (only) opens the **corporate** Google account that already owns Search Console for `ifcdcbarbersapp.com`:

1. [Google Account](https://myaccount.google.com/) → **Security** → **Your connections to third-party apps and services** (URL: `https://myaccount.google.com/connections`).
2. Open the existing HQ / corporate OAuth client (the name is whatever was created in the **existing** Google Cloud project — do **not** create a new project or billing account).
3. Confirm access is **read-only**. Expected consent **names**:

| Must be present | Maps to |
|---|---|
| **View Search Console data for your verified sites** | `webmasters.readonly` / Google Search Console API |
| **See and download your Google Analytics data** | `analytics.readonly` / Google Analytics Data API |

| Must **not** be present | Why |
|---|---|
| See, edit, create, and delete your Search Console data | write `webmasters` |
| Full Google Analytics edit / manage | write `analytics` |
| Indexing API / submit URLs | indexing |

If extra grants exist, Founder removes them on that connection and re-consents **only** the two read-only names above. Do **not** grant Tessa the password.

---

## 3. Render env — names only, Founder-only, never git

Service: existing Render HQ (`ifcdc-hq`). **Values never in git, never in this PR, never in HQ JSON.**

Set **Barbers only**. Leave Beauty / Education / ifcdc.org GA4 IDs **unset**. Do **not** set deprecated `GA4_PROPERTY_ID` (PR 107 ignores it as a verification key).

### Required GSC property

```
GOOGLE_SEARCH_CONSOLE_SITE_URL=sc-domain:ifcdcbarbersapp.com
```

That string is **THE** verified Search Console property (Founder already domain-verified). Do not substitute `https://ifcdcbarbersapp.com/` for this Barbers-first procedure. Do not use `ifcdc.org`.

### Auth (pick one GSC mode + GA4 OAuth)

**GSC OAuth** (names):

- `GOOGLE_SEARCH_CONSOLE_CLIENT_ID`
- `GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET`
- `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN`

Client id/secret may already exist as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (fallback in PR 107). Refresh token is Founder-issued for the two read-only scopes.

**or GSC service account** (alternative to GSC OAuth):

- `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` — JSON string **or filesystem path** on Render. Add the SA email as a user on the `sc-domain:ifcdcbarbersapp.com` Search Console property. Never commit the JSON.

**GA4 (Barbers):**

- `GA4_PROPERTY_ID_BARBERS=<numeric>` — copy from analytics.google.com **after** Founder confirms the ID (see §4). **UNVERIFIED in-repo today.**
- `GA4_CLIENT_ID` / `GA4_CLIENT_SECRET` / `GA4_REFRESH_TOKEN`  
  or reuse `GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN` **only if** that grant already includes `analytics.readonly`.

**Leave unset:** `GA4_PROPERTY_ID_BEAUTY`, `GA4_PROPERTY_ID_EDUCATION`, `GA4_PROPERTY_ID_IFCDC_ORG`, `GA4_PROPERTY_ID`, `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED`.

No Google Cloud billing. Use the existing corporate project.

---

## 4. Numeric GA4 Barbers property ID — in-repo search result

**Result: UNVERIFIED.**

Searched (no production `.env` files, no tokens):

- `Documents/products/` HQ marketing docs on `origin/main`
- `.env.example` comments (`GA4_PROPERTY_ID=` empty on main; PR 107 comments `GA4_PROPERTY_ID_BARBERS=` empty)
- Product notes (`IFCDC-MARKETING-SEO.md`, GSC/GA4 walkthrough)
- Test code uses **fake** IDs (`123456789`, `999999999`, `222222222`) — **not** production IDs

Tessa **must not invent** an ID and **must not** call GA4 without credentials.

**Founder copy path:** [Google Analytics](https://analytics.google.com/) → **Admin** → **Property settings** → **Property ID** (numeric, **not** Measurement ID `G-XXXX`). Paste **only** into Render `GA4_PROPERTY_ID_BARBERS`. Confirm the property is the **Barbers** property, not a different product.

---

## 5. Official HTTP 200 + exact property match (after Founder env)

Do **not** run this from Tessa with secrets. Founder, after env is on Render, while flags stay **false**:

1. Sign in to HQ as Founder (production credentials; Tessa must not guess).
2. Open `/hq/marketing/seo`, tenant **barbers**.
3. Founder-only **Authenticated sync** (not a timer).

### API (Founder-gated)

`POST /api/hq/marketing/seo/connections/sync`

| Body | Purpose |
|---|---|
| `{ "provider": "gsc", "productKey": "barbers" }` | Search Console sites + search analytics |
| `{ "provider": "ga4", "productKey": "barbers" }` | GA4 metadata + runReport |

Non-Founder → **403**. Unauthenticated → **401**.

### Pass criteria (both required)

**GSC**

- Official Search Console API HTTP **200** on `GET https://searchconsole.googleapis.com/webmasters/v3/sites`
- `siteEntry` includes **exact** `sc-domain:ifcdcbarbersapp.com`
- Then HTTP **200** on searchAnalytics for that property
- Stored verification: `usedOfficialAuth === true` **and** `officialApiHttpStatus === 200` **and** `propertyMatched === true`

**GA4**

- `GA4_PROPERTY_ID_BARBERS` set (numeric)
- HTTP **200** on `GET .../v1beta/properties/{id}/metadata` **and** metadata name matches that ID
- HTTP **200** on `POST .../v1beta/properties/{id}:runReport`
- Same three-part verified gate as GSC

### Sync JSON statuses (expect these names — no secrets)

| `reason` | Meaning | `verified` |
|---|---|---|
| `http_200` | Official 200 **and** property match | **true** |
| `missing_credentials` | Env names unset | false |
| `missing_property` | `GA4_PROPERTY_ID_BARBERS` unset | false |
| `property_mismatch` | HTTP 200 on the **wrong** property (or site not in list) | false |
| `http_denied` | 401 / 403 | false |
| `non_200` | Other non-200 | false |

HTTP 200 on a **different** property is **not** verified. Public `ifcdc.org` 200 is **not** verified.

---

## 6. What HQ Marketing CC will show — after HTTP 200 vs now

**Do not fake metrics.** Until Founder env + verified sync, the Command Center must keep **Unknown**.

### Now (this session / no Founder env / PR 107 not on production HQ)

- Flag KPI: **off** (`HQ_MARKETING_SEO_ENABLED` remains false; Founder preview still allowed for GET dashboard)
- **GSC verified:** no
- **GA4 sessions / users / page views:** **Unknown**
- Keyword table: placeholder / **Unknown** position, clicks, impressions — **not** live Google
- Keyword **GSC scope** column (PR 107 UI): Search Console property-level label is not live data until GSC 200
- App store APIs: **UNVERIFIED**
- Authenticated Synchronization Verified badge: muted / false

### After GSC HTTP 200 + `sc-domain:ifcdcbarbersapp.com` match (Founder sync)

- GSC **Authenticated Synchronization Verified** = **true** (Barbers tenant only)
- Keyword table: **real** query / position / clicks / impressions from Search Console (last ~28 days)
- Each row labeled **Search Console property-level (ifcdcbarbersapp.com) · barbers product only** — whole property, **not** a department slice
- KPI **GSC verified:** yes
- Education / Beauty tenants must **not** inherit these queries

### After GA4 HTTP 200 + `GA4_PROPERTY_ID_BARBERS` match (Founder sync)

- GA4 **Authenticated Synchronization Verified** = **true** for Barbers
- KPI **GA4 sessions** = official sessions (plus users / page views on the GA4 panel)
- If Barbers GA4 is **not** 200 yet: sessions stay **Unknown** even if GSC is verified
- If Founder later **removes or changes** `GA4_PROPERTY_ID_BARBERS`: stored numbers become **stale-unverified** and sessions/users/page views show **Unknown** again

Live demonstration of Google metrics in HQ **cannot** happen until those two 200s exist. This packet documents the expected UI; it does not populate numbers.

---

## 7. Hard stops

- No merge of PR 107 from this packet.
- No push to `hq/marketing-seo-gsc-ga4-auth`. Checkpoint SHA stays `01bbe7f`.
- No Render deploy, no DNS, no GoDaddy, no Search Console TXT (property already domain-verified).
- No flags on. No Google Cloud billing. No paid SEO SaaS.
- AT-30 operational certification remains **PENDING**.
- PR #93 remains review-only / unmerged.
