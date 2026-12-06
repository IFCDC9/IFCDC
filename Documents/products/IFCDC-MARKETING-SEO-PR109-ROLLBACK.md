# PR #109 rollback — previous production HQ

**Audience:** Founder only  
**Use only if #109 is ever deployed later.** This document does **not** authorize deploy.

## Current production (do not move)

Render service **`ifcdc-hq`** (`srv-d8ut5bg0697c73eu6v5g`) production HQ commit:

**`41ecaba`** (`41ecaba00893ecc022adeff21df34393292d3234`)

That SHA remains the rollback target if #109 (or any later marketing-auth SHA) is deployed and must be reversed.

## Rollback procedure (Founder-only, after an authorized #109 deploy)

1. Do **not** merge additional PRs during rollback.
2. Do **not** enable `HQ_MARKETING_SEO_*` flags.
3. On Render `ifcdc-hq`, redeploy **`41ecaba00893ecc022adeff21df34393292d3234`** (the previous production HQ).
4. Confirm `/api/health` reports `41ecaba`.
5. Leave WIF / GSC / GA4 env unchanged unless Founder separately authorizes a rollback of env (this PR did not set env).
6. Confirm AT-30 and PR #93 were not modified by the rollback.
7. Confirm PR #107 is still frozen at `01bbe7fff6decbe7589429fc13f007844dd197a1`.

No spend. No key generation. No billing changes.

## Out of scope for this session

- Do not deploy #109.
- Do not change Render env.
- Do not interrupt AT-30.
