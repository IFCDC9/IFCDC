# AURA Capital — Cloudflare Worker ingress (isolated)

**Agent:** Tessa  
**Date:** 2026-12-13  
**HQ production commit:** `22ff38d`  
**Status:** Implemented + isolated tests. **Not deployed. Not merged. Capital flags FALSE.**

## Worker location

`cloudflare/aura-capital-webhook/` (Cloudflare edge; not a new `@ifcdc/*` package)

## Exact TV URL (Founder-prepared empty Worker)

`https://aura-capital-webhook.813786b.workers.dev` — path **`POST /`**

Do not attach `ifcdc.org` now. Do not paste into TradingView now.

## Auth

Native TradingView cannot set custom headers. URL secrecy is **not** strong auth. Worker: 32 KiB bound, JSON parse without mutating forwarded bytes, strategy/ticker/interval matching 22ff38d, `time` freshness (6h), rate limit 30/60s, isolate-local `delivery_id` replay. HMAC on original raw body. No passphrase in body. HQ HMAC not weakened.

## Tests

`cd cloudflare/aura-capital-webhook && npm test`

## Do not

wrangler deploy, custom domain, enable Capital flags, paste webhook, git secrets, purchases, live trading.
