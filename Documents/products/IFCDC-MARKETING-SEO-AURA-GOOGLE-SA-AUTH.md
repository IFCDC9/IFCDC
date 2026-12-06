# Founder procedure — AURA Google SA (GSC + GA4), keyless first

**Audience:** Founder only  
**Status:** Procedure + HQ code for read-only GSC/GA4. Does **not** generate private keys, enable billing, merge, deploy, or change flags.  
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
| GSC property | `sc-domain:ifcdcbarbersapp.com` (Restricted) |
| GA4 property (Barbers only) | `567621292` |
| Measurement ID (frontend / GTM, not HQ) | `G-1E87FMX4B7` |
| Google APIs | Search Console API + Google Analytics Data API **already enabled** |

**Do not generate a JSON key.** None exists yet. This HQ change does not create one.

---

## 2. Keyless Render evaluation (Workload Identity Federation)

**Can Render issue WIF / OIDC for GCP?** **Yes, on a Pro workspace or higher.**

Official docs: [Render managed OIDC — GCP](https://render.com/docs/oidc).

| Fact | Honest status |
|---|---|
| Render managed OIDC for GCP | **Supported** (`https://oidc.render.com/{WORKSPACE_ID}`) |
| Workspace requirement | **Pro or higher**. Free/Hobby **cannot** use managed OIDC. |
| What Render writes | Detects `GCP_WORKLOAD_IDENTITY_PROVIDER`, writes ADC file, sets `GOOGLE_APPLICATION_CREDENTIALS`. Do **not** set that path by hand. |
| SA impersonation | Set `GCP_SERVICE_ACCOUNT_EMAIL=ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` |
| GSC / GA4 user model | Search Console and GA4 grant access to the **SA email**, not to a federated principal. WIF must **impersonate** this SA. Direct federated access is **not** sufficient for GSC/GA4. |
| Pool/provider in `formal-era-458421-u7` | **Not created by this PR.** Founder-only in Google Cloud console. Extra GCP APIs for WIF (IAM, STS, IAM Credentials) are separate from Search Console / Analytics Data APIs. Do **not** enable billing. |
| IFCDC Render plan | **UNVERIFIED in-repo.** If HQ is **not** Pro, Render **cannot** issue OIDC and WIF **cannot** run. |

**Recommendation**

1. **Prefer WIF** if the HQ Render workspace is Pro+ and Founder creates a WIF pool/provider bound to `oidc.render.com/{tea-…}` with `roles/iam.workloadIdentityUser` on `ifcdc-aura-marketing@…`. Then **no private key**.
2. If the workspace is **not** Pro, or Founder declines WIF setup: a **Founder-authorized JSON key** is required **later** (Render secret file or `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON`). **Never git.** This PR does **not** generate that key.

HQ token order: **WIF → SA JWT (JSON, later) → OAuth refresh (PRs 105/106)**. Memory cache; refresh ~90s before expiry. Tokens never appear in logs or HQ JSON.

---

## 3. Render env names (values never in git; do not set flags)

| Name | Later value / note |
|---|---|
| `GOOGLE_SEARCH_CONSOLE_SERVICE_ACCOUNT_JSON` | Path **or** JSON **later** if WIF is unavailable. Empty now. |
| `GA4_PROPERTY_ID_BARBERS` | `567621292` (`GA4_PROPERTY_ID_BARBERS=567621292`) |
| `GOOGLE_SEARCH_CONSOLE_SITE_URL` | `sc-domain:ifcdcbarbersapp.com` |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | WIF provider resource name **if** Founder completes OIDC setup |
| `GCP_SERVICE_ACCOUNT_EMAIL` | `ifcdc-aura-marketing@formal-era-458421-u7.iam.gserviceaccount.com` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Render-managed when WIF env is set. Do not set manually. |

**Leave false / unset:** `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED`, `GA4_PROPERTY_ID` (deprecated, ignored), Beauty/Education/ifcdc.org GA4 IDs.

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

## 5. Operational validation (Founder, after env — not this PR)

Keep flags **false**. Founder preview `/hq/marketing/seo`.

1. Confirm SA email on GSC property Users and GA4 property Access (already done).
2. Prefer WIF: Render Pro Settings → workspace id `tea-…` → GCP WIF pool as in Render docs → bind HQ service only.
3. If not Pro: stop; JSON key is a later Founder step. Do not generate it from HQ agents.
4. Authenticated sync: expect `verified: true` only on HTTP **200** + property match. 401/403/mismatch stay unverified. Removing or changing `GA4_PROPERTY_ID_BARBERS` is **stale-unverified**.
5. Dashboard JSON must not contain access tokens, refresh tokens, or `BEGIN PRIVATE KEY`.

---

## 6. Barbers website analytics (do not duplicate #37)

[Barbers PR #37](https://github.com/IFCDC9/ifcdc-barbers-backend696/pull/37) implements privacy-controlled `GTM-KQRMQ6JT` (GA4 `G-1E87FMX4B7` **inside** GTM, no dual `gtag.js`). **HQ does not inject gtag or GTM.** This HQ PR only reads GSC/GA4 APIs. If #37 is still unmerged, it remains the frontend tracking PR.

---

## 7. Out of scope

- No private-key generation  
- No Google Cloud billing  
- No merge / deploy / flag changes  
- No push to `hq/marketing-seo-gsc-ga4-auth` / PR **#107**  
- AT-30 and PR **#93** untouched  
- Grant Center and production DB untouched  
