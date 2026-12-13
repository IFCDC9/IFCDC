# aura-capital-webhook (Cloudflare Worker)

Isolated TradingView HMAC ingress for the AURA Capital Engine at HQ production commit **22ff38d**. Cloudflare **edge**, not a new `@ifcdc/*` package. **Not deployed.** Capital flags stay **FALSE**. Live trading stays **disabled**.

## Exact TradingView webhook URL (after Founder deploy — not now)

```
https://aura-capital-webhook.813786b.workers.dev
```

Path: **`POST /`** (root only). Do **not** paste this into TradingView until Founder HMAC + flag enablement later.

Do **not** attach `ifcdc.org` custom domain / route in this change. `workers.dev` is the TV URL until Founder later attaches a route.

## TradingView origin authentication (official docs, 2026-12-13)

Sources (TradingView Help Center only):

- IPs: https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/
- Client cert fields: https://www.tradingview.com/support/solutions/43000680459-webhook-authentication/
- Credentials warning: https://www.tradingview.com/support/solutions/43000722015-using-credentials-for-webhooks/

| Official control | Status on this Worker |
|------------------|------------------------|
| Alert HMAC / signature header | **None published.** Not invented. |
| Published webhook source IPs | **Implemented, fail-closed.** `CF-Connecting-IP` must be one of `52.89.214.238`, `34.212.75.30`, `54.218.53.128`, `52.32.178.7`. Missing IP, IPv6, `X-Forwarded-For` only, or empty allowlist → **403** before HMAC. |
| Client TLS cert (`CN=webhook-server@tradingview.com`) | **Unavailable** on Cloudflare Workers (`workers.dev` TLS is terminated at CF; the Worker does not receive TV’s client certificate). Not implemented. Do not invent a substitute cert check. |

**URL secrecy is not authentication.** Unauthorized requests are rejected **before** HQ HMAC is computed or forwarded.

Additional bound (not TV origin): 32 KiB; JSON parse without mutating forwarded bytes; strategy / ticker / exchange / interval / long-only / `strategy.order.price` matching HQ **22ff38d**; required template fields `market_position`, `order_id`, `contracts`, `time`; isolate rate limit 30/60s.

Worker isolate replay of `idempotency_key` is **extra** and is recorded **only after HQ 2xx**. Durable exactly-once is HQ sqlite `order_identity_key` unique index. HQ 5xx / timeout → **do not** consume replay; return error so TradingView can retry (~3s cancel).

Do **not** put a passphrase in the JSON body. HQ returns **401** `passphrase_insufficient_hmac_required`.

## HMAC contract (HQ 22ff38d, unchanged)

Forwarded to `POST {PUBLIC_BASE_URL}/api/hq/webhooks/tradingview/capital-engine`  
Default HQ: `https://ifcdc.org/api/hq/webhooks/tradingview/capital-engine`

- `X-IFCDC-Capital-Signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>`
- `X-IFCDC-Capital-Ingress: sha256=<hex(HMAC_SHA256(secret, "ingress|" + raw_body))>`

HMAC is computed on the **unmodified original raw body** only after origin + payload checks succeed.

### Secret configuration (requirements only — never git, never paste values)

Same secret in **both** places, ≥32 characters:

1. Cloudflare Worker secret **`AURA_CAPITAL_WEBHOOK_SECRET`** (`wrangler secret put` or dashboard Worker env). Never commit `.dev.vars`.
2. Render HQ env **`AURA_CAPITAL_WEBHOOK_SECRET`** on existing `ifcdc-hq`. Secret alone does **not** enable ingest while Capital flags are false.

This PR does **not** create, rotate, or write secret values.

Timeout: **2500ms**. HQ 2xx is passed through. HQ 5xx is passed through (TV may retry). Worker timeout → **504** `hq_timeout`.

## FREE plan

HMAC-SHA256 of ≤32 KiB JSON is well under Workers FREE **10ms CPU**. **100k req/day** is enough for SPY 1h alerts. No paid KV / Durable Objects. No invented mTLS on the TV path.

## Exact JSON (interval hardcoded 60)

Do **not** paste until Founder later enables HMAC + flags.

```json
{
  "strategy": "IFCDC Capital Engine V5 Breakout Trend",
  "ticker": "{{ticker}}",
  "exchange": "{{exchange}}",
  "interval": "60",
  "action": "{{strategy.order.action}}",
  "market_position": "{{strategy.market_position}}",
  "contracts": "{{strategy.order.contracts}}",
  "order_price": "{{strategy.order.price}}",
  "strategy.order.price": "{{strategy.order.price}}",
  "close": "{{close}}",
  "time": "{{timenow}}",
  "order_id": "{{strategy.order.id}}",
  "idempotency_key": "{{timenow}}-{{strategy.order.id}}"
}
```

## Isolated tests (no deploy)

```bash
cd cloudflare/aura-capital-webhook
npm test
npx tsc --noEmit
npm audit --omit=dev
```

HQ durable idempotency (isolated sqlite, flags local to the test process only — **do not** enable production):

```bash
npm run aura:capital-test
```

## Founder deployment checklist (not this PR — authorization required)

1. Confirm Capital flags on Render remain **FALSE**. Do not enable `AURA_CAPITAL_*`. Live trading stays disabled.
2. Founder creates **`AURA_CAPITAL_WEBHOOK_SECRET`** (≥32 chars) in Cloudflare Worker env **and** Render HQ. Same value both places. Never git. This repo does not create it.
3. `cd cloudflare/aura-capital-webhook && npx wrangler deploy` **only after written Founder authorization.** `workers_dev = true`. Keep `wrangler.toml` **routes empty** (no `ifcdc.org`).
4. Do **not** paste the URL into TradingView until HMAC is proven and Founder later enables flags.
5. No extra spend. No brokerage. No live trading.

## Rollback (Founder)

1. Cloudflare dashboard or `wrangler delete` / disable the Worker; or remove any later-attached route. Empty Worker / no route = TV cannot hit a signer.
2. Leave Render Capital flags **FALSE**. Do not rotate secrets in this rollback unless Founder separately orders it.
3. Do not paste replacement URLs into TradingView.

Production HQ with flags off still returns **503** `module_disabled` even with a valid HMAC — that is expected.
