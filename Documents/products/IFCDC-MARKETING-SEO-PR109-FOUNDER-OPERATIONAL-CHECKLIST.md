# Founder operational validation — PR #109 (after freeze)

**Founder only.** Tessa does not merge, deploy, set Render env, generate keys, or enable flags.  
**Readiness:** **OPERATIONAL CERT PENDING**  
**Do not run this checklist as a production cutover until AT-30 soak due `2026-12-07T15:08:56Z` completes AND backup-restoration is verified AND Founder authorizes.**

Code: PR **#109** branch `hq/aura-google-sa-auth`.  
Frozen: PR **#107** `01bbe7fff6decbe7589429fc13f007844dd197a1`.  
Preserve: AT-30, PR **#93**.

Print or copy this list. Check boxes only after **you** complete the step.

---

## A. Freeze / do not do (now)

- [ ] Leave AT-30 soak running — do not interrupt
- [ ] Leave PR **#93** unmerged
- [ ] Do **not** merge or deploy PR **#109**
- [ ] Do **not** push PR **#107**
- [ ] Do **not** change Render env
- [ ] Do **not** generate a service-account JSON key
- [ ] Leave `HQ_MARKETING_SEO_ENABLED`, `HQ_MARKETING_SEO_MONITORING_ENABLED`, `HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED` **false**
- [ ] No Google Cloud billing / no spend

---

## B. After soak + restore (Founder authorization gate)

- [ ] AT-30 soak completed at/after **`2026-12-07T15:08:56Z`**
- [ ] Backup restoration verified
- [ ] Founder written authorization to merge/deploy **#109** (not implied by CI green)

---

## C. Barbers property (read-only)

- [ ] GSC domain property is **`sc-domain:ifcdcbarbersapp.com`** (URL-prefix form does not count)
- [ ] GA4 is **`GA4_PROPERTY_ID_BARBERS=567621292`** only (Founder-verified Barbers property)
- [ ] Global `GA4_PROPERTY_ID` is ignored
- [ ] Education / Beauty / ifcdc.org do **not** use `567621292`

---

## D. Authenticated Synchronization Verified (when env exists later)

Expect `verified: true` only when **all** of:

- official HTTP **200**
- authenticated WIF/SA/OAuth
- exact property match
- `reason: "http_200"`

Stay unverified:

- [ ] Redirect (`wif_redirect_rejected` / oauth redirect)
- [ ] Spoofed STS/IAM host or path
- [ ] Property mismatch
- [ ] HTTP 401/403
- [ ] Prior HTTP 200 then spoofed endpoint → **unverified** (no leftover verified cache)

---

## E. Rollback knowledge

If #109 is ever live and must be reversed: previous production HQ **`41ecaba`**. Procedure: `Documents/products/IFCDC-MARKETING-SEO-PR109-ROLLBACK.md`.
