# Founder procedure — AURA Google SA (GSC + GA4), keyless first

**Audience:** Founder only  
**Status:** Google-side WIF **completed**. HQ code is aligned for independent engineering review. This PR does **not** generate private keys, enable billing, merge, deploy, change Render env, or enable flags.  
**Readiness:** **OPERATIONAL CERT PENDING**. Production freeze through AT-30 completion **and** backup-restoration verification. Do not merge/deploy **#109** until Founder authorizes **after** soak due **`2026-12-07T15:08:56Z`** plus restore verification.  
**Branch:** `hq/aura-google-sa-auth` (isolated from frozen PR **#107** checkpoint `01bbe7fff6decbe7589429fc13f007844dd197a1`).  
**Preserve:** AT-30, PR **#93**, Grant Center, production DB.

Related: `Documents/products/IFCDC-MARKETING-SEO.md`, `Documents/products/IFCDC-MARKETING-SEO-GSC-GA4-FOUNDER-WALKTHROUGH.md`, `Documents/products/IFCDC-MARKETING-SEO-PR109-RELEASE-CHECKPOINT.md`, `Documents/products/IFCDC-MARKETING-SEO-PR109-ROLLBACK.md`, `Documents/products/IFCDC-MARKETING-SEO-PR109-FOUNDER-OPERATIONAL-CHECKLIST.md`.  
Frontend tracking is **not** this PR: Barbers **[#37](https://github.com/IFCDC9/ifcdc-barbers-backend696/pull/37)** (`GTM-KQRMQ6JT`). HQ must **not** inject `gtag`. #37 is **OPEN** (unmerged) as of this write — it remains the Barbers website tracking PR.

---

## 1. Founder-verified identities (no secrets)

| Item | Value | Verification |
|---|---|---|
| GCP project ID | `formal-era-458421-u7` | Founder-verified |
| GCP project number | `959424837728` | Founder-verified (used in exact WIF resource) |
| Service account (Enabled) | `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` | Founder-verified public identity |
| WIF pool | `ifcdc-aura-render` | Founder-verified |
| OIDC provider | `ifcdc-hq` | Founder-verified |
| Render workspace plan | **Pro** | Founder-confirmed |
| Render workspace ID | `tea-d69ppqbh46gs7383lb40` | Founder-transcribed; **OIDC_DISCOVERY_VERIFIED** via public `https://oidc.render.com/tea-d69ppqbh46gs7383lb40/.well-known/openid-configuration` (issuer matches). `RENDER_API_KEY` **ABSENT** — dashboard/API membership **not** re-checked |
| Render HQ service ID | `srv-d8ut5bg0697c73eu6v5g` | Founder-transcribed; **FOUNDER_TRANSCRIBED_RENDER_API_UNVERIFIED** (`RENDER_API_KEY` absent; this PR does not call Render API and does not change env) |
| Render OIDC issuer | Official pattern `https://oidc.render.com/{WORKSPACE_ID}` → `https://oidc.render.com/tea-d69ppqbh46gs7383lb40` | Pattern from [Render OIDC docs](https://render.com/docs/oidc); issuer JSON confirmed |
| GSC property | `sc-domain:ifcdcbarbersapp.com` | Exact domain property only. `https://ifcdcbarbersapp.com/` does **not** count |
| GA4 property (Barbers only) | `567621292` | Founder-verified |
| Measurement ID (frontend / GTM, not HQ) | `G-1E87FMX4B7` | Not used by HQ |
| Google APIs | Search Console API, Google Analytics Data API, IAM, Security Token Service, IAM Credentials | Founder-confirmed enabled |

**Do not generate a JSON key.** No permanent private key is used. This HQ change does not create one.

Exact WIF provider resource (code allowlist, not substring):

`projects/959424837728/locations/global/workloadIdentityPools/ifcdc-aura-render/providers/ifcdc-hq`

Token exchange is allowlisted to official HTTPS hosts only **before** any token is transmitted:

- STS: hostname exactly `sts.googleapis.com` (`https://sts.googleapis.com/` only)
- IAM Credentials: hostname exactly `iamcredentials.googleapis.com` (`https://iamcredentials.googleapis.com/` only)

Spoofed hosts (suffix tricks, http, userinfo) fail closed with no fetch.

---

## 2. Keyless Render evaluation (Workload Identity Federation)

**Can Render issue WIF / OIDC for GCP?** **Yes.** This HQ workspace is **Pro**.

Official docs: [Render managed OIDC — GCP](https://render.com/docs/oidc).

| Fact | Honest status |
|---|---|
| Render managed OIDC for GCP | **Supported** (`https://oidc.render.com/{WORKSPACE_ID}` → `https://oidc.render.com/tea-d69ppqbh46gs7383lb40`) |
| Workspace requirement | **Pro or higher**. Confirmed Pro. |
| What Render writes | Detects `GCP_WORKLOAD_IDENTITY_PROVIDER`, writes ADC file, sets `GOOGLE_APPLICATION_CREDENTIALS`. Do **not** set that path by hand. |
| SA impersonation | Set `GCP_SERVICE_ACCOUNT_EMAIL=ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` |
| GSC / GA4 user model | Search Console and GA4 grant access to the **SA email**, not to a federated principal. WIF must **impersonate** this SA. Direct federated access is **not** sufficient for GSC/GA4. |
| Pool/provider in `formal-era-458421-u7` | **Created on Google side.** Pool `ifcdc-aura-render`, OIDC provider `ifcdc-hq`, service-specific subject binding established. HQ still must **not** set Render env in this session. |
| Render env for live HTTP 200 | **Not set this session.** Operational cert pending Founder Render env. Not a code defect. |

**Credential path (code):** Render OIDC token file → Google STS (`sts.googleapis.com`) → IAM Credentials `generateAccessToken` on `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` → GSC/GA4 with readonly scopes. Memory cache; refresh ~90s before expiry. Tokens never appear in logs or HQ JSON.

**Recommendation**

1. **WIF is the production path.** Founder later sets Render `ifcdc-hq` env only (this PR does not). Then **no private key**.
2. JSON key remains a Founder-authorized **fallback** only if WIF cannot run. **Never git.** This PR does **not** generate that key.

HQ token order: **WIF → SA JWT (JSON, later) → OAuth refresh (PRs 105/106)**.

---

## 3. Four Render env vars (Founder-only later — do **not** set this session)

These values are Founder-verified **public IDs**, not secrets. This PR documents them only. **Do not set them on Render now. Do not deploy now.**

| Name | Value to set later |
|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/959424837728/locations/global/workloadIdentityPools/ifcdc-aura-render/providers/ifcdc-hq` |
| `GCP_SERVICE_ACCOUNT_EMAIL` | `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` |
| `GOOGLE_SEARCH_CONSOLE_SITE_URL` | `sc-domain:ifcdcbarbersapp.com` |
| `GA4_PROPERTY_ID_BARBERS` | `567621292` (`GA4_PROPERTY_ID_BARBERS=567621292`) |

Render writes `GOOGLE_APPLICATION_CREDENTIALS` when WIF env is present. Do not set that path by hand. Leave `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` empty (no JSON key).

**Leave false / unset:** `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED`, `GA4_PROPERTY_ID` (deprecated, ignored), Beauty/Education/ifcdc.org GA4 IDs.

### Controlled deploy procedure (Founder-only, **not this PR**)

1. Confirm this branch is CI-green and **not** merged.
2. On Render service `ifcdc-hq` (`srv-d8ut5bg0697c73eu6v5g`, workspace `tea-d69ppqbh46gs7383lb40`), set **only** the four names above. Do not enable flags.
3. Manual deploy of the reviewed SHA. Founder-only. No auto-merge.
4. Keep `HQ_MARKETING_SEO_*` **false**. Preview `/hq/marketing/seo` after live HTTP 200.
5. Do **not** generate a service-account key.

**This session:** do **not** change Render environment variables and do **not** deploy.

---

## 4. Read-only scopes + Barbers isolation

| API | Scope | JWT / generateAccessToken |
|---|---|---|
| Search Console | `https://www.googleapis.com/auth/webmasters.readonly` | GSC only |
| GA4 Data API | `https://www.googleapis.com/auth/analytics.readonly` | GA4 only |

No `webmasters` (write), `analytics` (full), Indexing API.

**Verified keyword metrics** only when official Search Console **searchanalytics/query** returns HTTP **200** for `sc-domain:ifcdcbarbersapp.com` (Barbers only). Sites list 200 is **not** keyword verification.

- Empty Search Analytics 200 stores `gsc_empty` Unknown rows — no fake rankings/clicks.
- Keyword/GA4 rows older than 48h are flagged stale; mapping change is unverified.
- Education / Beauty / ifcdc.org **do not** inherit Barbers Search Analytics queries or GA4 `567621292`.
- Credential exchange (STS / IAM Credentials / OAuth token) is HTTPS, default 443, expected paths only, and **rejects 3xx** (`redirect: "error"`; no follow).

SA must already be Restricted on GSC `sc-domain:ifcdcbarbersapp.com` and Viewer on GA4 `567621292`.

---

## 5. What this PR validated vs what Founder still must do

**Validated in code + tests (mocked WIF/STS, no live Google secrets, no production env):**

- Render-managed ADC path: OIDC subject token → STS token exchange → impersonate exact SA
- Official STS/IAM HTTPS hosts allowlisted **before** token fetch; spoofed hosts do not receive tokens
- Automatic token renewal (~90s skew)
- Exact service identity (`ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com`)
- Exact WIF resource `projects/959424837728/locations/global/workloadIdentityPools/ifcdc-aura-render/providers/ifcdc-hq`; wrong project number / provider id fails closed
- Readonly scopes only
- Search Analytics `searchanalytics/query` HTTP 200 for `sc-domain:ifcdcbarbersapp.com` (sites list 200 is not keyword verification); GA4 `567621292` for barbers
- Credential-exchange 3xx rejected; spoofed STS/IAM/Search Console/Analytics Data hosts rejected before token send
- Mock WIF/STS **200 vs 401** (401 stays unverified)
- Negative tests: spoofed STS/IAM endpoints, wrong project number, altered provider id, wrong SA email, wrong GSC property

**Still pending Founder (operational cert, not a code defect):**

1. Set the four Render `ifcdc-hq` env names above (this session does **not**).
2. Manual deploy later, Founder-only (this session does **not**).
3. Live Google HTTP 200 after env is present (flags stay **false**).
4. HQ service ID remains **FOUNDER_TRANSCRIBED_RENDER_API_UNVERIFIED** until a later Founder Render API/dashboard check.

---

## 6. Operational validation (Founder, after env — not this PR)

Keep flags **false**. Founder preview `/hq/marketing/seo`.

1. Confirm SA email on GSC property Users and GA4 property Access (already done: Restricted + Viewer).
2. WIF pool `ifcdc-aura-render` / provider `ifcdc-hq` already exist with service-specific subject binding. Set Render env; do not generate keys.
3. Authenticated sync: expect `verified: true` only on official HTTP **200** + authenticated access + exact property match + `reason === "http_200"` (GSC Search Analytics and GA4). Redirect, spoof, mismatch, 401/403, and unofficial STS/IAM/path/host stay unverified. A failed endpoint after a prior 200 must **not** inherit leftover verified. Removing or changing `GA4_PROPERTY_ID_BARBERS` is **stale-unverified**.
4. Dashboard JSON must not contain access tokens, refresh tokens, or `BEGIN PRIVATE KEY`.

---

## 7. Barbers website analytics (do not duplicate #37)

[Barbers PR #37](https://github.com/IFCDC9/ifcdc-barbers-backend696/pull/37) implements privacy-controlled `GTM-KQRMQ6JT` (GA4 `G-1E87FMX4B7` **inside** GTM, no dual `gtag.js`). **HQ does not inject gtag or GTM.** This HQ PR only reads GSC/GA4 APIs. If #37 is still unmerged, it remains the frontend tracking PR.

---

## 8. Out of scope

- No private-key generation  
- No Google Cloud billing  
- No merge / deploy / flag changes / Render env changes  
- No push to `hq/marketing-seo-gsc-ga4-auth` / PR **#107**  
- AT-30 and PR **#93** untouched  
- Grant Center and production DB untouched  
