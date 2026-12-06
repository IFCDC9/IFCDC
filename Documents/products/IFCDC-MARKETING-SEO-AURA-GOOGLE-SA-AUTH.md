# Founder procedure — AURA Google SA (GSC + GA4), keyless first

**Audience:** Founder only  
**Status:** Google-side WIF **completed**. HQ code is aligned for independent engineering review. This PR does **not** generate private keys, enable billing, merge, deploy, change Render env, or enable flags.  
**Branch:** `hq/aura-google-sa-auth` (isolated from frozen PR **#107** checkpoint `01bbe7fff6decbe7589429fc13f007844dd197a1`).  
**Preserve:** AT-30, PR **#93**, Grant Center, production DB.

Related: `Documents/products/IFCDC-MARKETING-SEO.md`, `Documents/products/IFCDC-MARKETING-SEO-GSC-GA4-FOUNDER-WALKTHROUGH.md`.  
Frontend tracking is **not** this PR: Barbers **[#37](https://github.com/IFCDC9/ifcdc-barbers-backend696/pull/37)** (`GTM-KQRMQ6JT`). HQ must **not** inject `gtag`. #37 is **OPEN** (unmerged) as of this write — it remains the Barbers website tracking PR.

---

## 1. Founder-verified identities (no secrets)

| Item | Value |
|---|---|
| GCP project | `formal-era-458421-u7` |
| Service account (Enabled) | `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` |
| WIF pool | `ifcdc-aura-render` |
| OIDC provider | `ifcdc-hq` (service-specific subject binding to Render service `ifcdc-hq`) |
| Render workspace plan | **Pro** (Founder-confirmed). Managed OIDC is available. |
| Render OIDC issuer | `https://oidc.render.com/{WORKSPACE_ID}` |
| Render workspace ID | **UNVERIFIED in-repo** (no `tea-…` value committed; do not invent) |
| GSC property | `sc-domain:ifcdcbarbersapp.com` (Restricted) |
| GA4 property (Barbers only) | `567621292` |
| Measurement ID (frontend / GTM, not HQ) | `G-1E87FMX4B7` |
| Google APIs | **Five required APIs enabled** (Founder-confirmed): Search Console API, Google Analytics Data API, IAM, Security Token Service, IAM Credentials |

**Do not generate a JSON key.** No permanent private key is used. This HQ change does not create one.

GCP WIF **audience / resource name** uses the numeric project **number** (not the project id). That number is **UNVERIFIED in-repo**. Pool and provider ids above are the verified mapping:

`projects/<GCP_PROJECT_NUMBER>/locations/global/workloadIdentityPools/ifcdc-aura-render/providers/ifcdc-hq`

---

## 2. Keyless Render evaluation (Workload Identity Federation)

**Can Render issue WIF / OIDC for GCP?** **Yes.** This HQ workspace is **Pro**.

Official docs: [Render managed OIDC — GCP](https://render.com/docs/oidc).

| Fact | Honest status |
|---|---|
| Render managed OIDC for GCP | **Supported** (`https://oidc.render.com/{WORKSPACE_ID}`) |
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

## 3. Render env names (values never in git; do not set flags)

| Name | Later value / note |
|---|---|
| `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` | Path **or** JSON **later** if WIF is unavailable. Empty now. |
| `GA4_PROPERTY_ID_BARBERS` | `567621292` (`GA4_PROPERTY_ID_BARBERS=567621292`) |
| `GOOGLE_SEARCH_CONSOLE_SITE_URL` | `sc-domain:ifcdcbarbersapp.com` |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/<GCP_PROJECT_NUMBER>/locations/global/workloadIdentityPools/ifcdc-aura-render/providers/ifcdc-hq` (project number UNVERIFIED in-repo; copy from GCP console) |
| `GCP_SERVICE_ACCOUNT_EMAIL` | `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Render-managed when WIF env is set. Do not set manually. |

**Leave false / unset:** `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED`, `GA4_PROPERTY_ID` (deprecated, ignored), Beauty/Education/ifcdc.org GA4 IDs.

**This session:** do **not** change Render environment variables.

---

## 4. Read-only scopes + Barbers isolation

| API | Scope | JWT / generateAccessToken |
|---|---|---|
| Search Console | `https://www.googleapis.com/auth/webmasters.readonly` | GSC only |
| GA4 Data API | `https://www.googleapis.com/auth/analytics.readonly` | GA4 only |

No `webmasters` (write), `analytics` (full), Indexing API.

**Verified** only when official HTTP **200** **and** exact property match:

- GSC site list includes `sc-domain:ifcdcbarbersapp.com` for product **barbers**.
- GA4 metadata name matches `567621292` for product **barbers** via `GA4_PROPERTY_ID_BARBERS`.
- Education / Beauty / ifcdc.org **do not** inherit this GA4 id.

SA must already be Restricted on GSC `sc-domain:ifcdcbarbersapp.com` and Viewer on GA4 `567621292`.

---

## 5. What this PR validated vs what Founder still must do

**Validated in code + tests (mocked WIF/STS, no live Google secrets, no production env):**

- Render-managed ADC path: OIDC subject token → STS token exchange → impersonate exact SA
- Automatic token renewal (~90s skew)
- Exact service identity (`ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com`)
- Pool `ifcdc-aura-render` / provider `ifcdc-hq` required; wrong mapping fails closed
- Readonly scopes only
- HTTP 200 + GSC `sc-domain:ifcdcbarbersapp.com` and GA4 `567621292` for barbers
- Mock WIF/STS **200 vs 401** (401 stays unverified)

**Still pending Founder (operational cert, not a code defect):**

1. Set Render `ifcdc-hq` env names above (this session does **not**).
2. Live Google HTTP 200 after env is present (flags stay **false**).
3. Workspace ID remains UNVERIFIED in git; Founder copies it from Render Settings when binding OIDC if needed.

---

## 6. Operational validation (Founder, after env — not this PR)

Keep flags **false**. Founder preview `/hq/marketing/seo`.

1. Confirm SA email on GSC property Users and GA4 property Access (already done: Restricted + Viewer).
2. WIF pool `ifcdc-aura-render` / provider `ifcdc-hq` already exist with service-specific subject binding. Set Render env; do not generate keys.
3. Authenticated sync: expect `verified: true` only on HTTP **200** + property match. 401/403/mismatch stay unverified. Removing or changing `GA4_PROPERTY_ID_BARBERS` is **stale-unverified**.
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
