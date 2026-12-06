# PR #109 release checkpoint — AURA Google SA auth

**Audience:** Founder only  
**Readiness:** **OPERATIONAL CERT PENDING**  
**PR:** [#109](https://github.com/IFCDC9/IFCDC/pull/109) · branch `hq/aura-google-sa-auth`  
**Do not merge. Do not deploy. Do not change Render env. Do not generate keys. Do not enable flags. No spend.**

Frozen sibling: PR **#107** remains at `01bbe7fff6decbe7589429fc13f007844dd197a1`. Do not push that branch.  
Preserve: **AT-30** (do not interrupt) and PR **#93** (do not merge).

---

## Freeze window

Production HQ stays on the current live commit until **all** of the following are true:

1. AT-30 soak completes. Soak due **`2026-12-07T15:08:56Z`**.
2. Backup-restoration verification succeeds (Founder-signed; not this PR).
3. Founder authorizes merge/deploy of **#109 after** those two gates — not before.

Until then: **do not merge/deploy 109**.

## Code gates already required for Authenticated Synchronization Verified

Verified is true only when **all** hold:

- official Google API **HTTP 200**
- authenticated access (WIF / SA JWT / OAuth)
- exact Barbers property match (`sc-domain:ifcdcbarbersapp.com` and `GA4_PROPERTY_ID_BARBERS=567621292`)
- `reason === "http_200"`

Redirect, spoof, mismatch, 401/403, unofficial STS/IAM/path/host, and other reasons stay **unverified**. A later failed endpoint validation **must not** inherit a prior verified flag or cached token.

GA4 mapping remains Barbers-only (`GA4_PROPERTY_ID_BARBERS`). Education / Beauty / ifcdc.org do not inherit `567621292`.

## This PR is not production-ready

| Item | Status |
|---|---|
| Code + mocked WIF tests | Isolated on #109 |
| Live Google HTTP 200 | Pending Founder Render env (not this session) |
| Flags | Stay **false** |
| Operational cert | **PENDING** |
| Production freeze | Through AT-30 completion **and** restore verification |

Related:

- `Documents/products/IFCDC-MARKETING-SEO-PR109-ROLLBACK.md`
- `Documents/products/IFCDC-MARKETING-SEO-PR109-FOUNDER-OPERATIONAL-CHECKLIST.md`
- `Documents/products/IFCDC-MARKETING-SEO-AURA-GOOGLE-SA-AUTH.md`
