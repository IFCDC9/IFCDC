# AURA Capital — Cloudflare Worker ingress (isolated)

**Agent:** Tessa  
**Date:** 2026-12-13  
**HQ production commit:** `22ff38d`  
**Status:** Hardened + isolated tests. **Not deployed. Not merged. Capital flags FALSE.**

## Worker location

`cloudflare/aura-capital-webhook/` (Cloudflare edge; not a new `@ifcdc/*` package)

## Exact TV URL (Founder-prepared empty Worker)

`https://aura-capital-webhook.813786b.workers.dev` — path **`POST /`**

Do not attach `ifcdc.org` now. Do not paste into TradingView now.

## TradingView origin (official docs 2026-12-13)

| Control | Official | This Worker |
|---------|----------|-------------|
| Alert HMAC/signature | None published | Not invented |
| Source IPs | Four IPv4s in webhook config article | Fail-closed `CF-Connecting-IP` allowlist |
| Client cert CN `webhook-server@tradingview.com` | Documented for HTTPS recipients | **Unavailable** (CF TLS terminate; not implemented) |

Unauthorized requests are **403** before HMAC. Worker isolate replay is extra after HQ **2xx** only. Durable identity is HQ sqlite unique `order_identity_key`.

HMAC on original raw body after origin + template checks. No passphrase in body. HQ HMAC not weakened. Secret ≥32 chars in CF Worker env + Render `AURA_CAPITAL_WEBHOOK_SECRET` (same value; never git; not created in this PR).

## Tests

`cd cloudflare/aura-capital-webhook && npm test && npx tsc --noEmit`  
HQ isolated sqlite (process-local flags only): `npm run aura:capital-test`

## Do not

wrangler deploy, custom domain, enable Capital flags, paste webhook, git secrets, secret create/rotate, purchases, live trading, brokerage.
