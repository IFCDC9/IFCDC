# aura-capital-webhook (Cloudflare Worker)

Isolated TradingView HMAC ingress for the AURA Capital Engine at HQ production commit **22ff38d**. Cloudflare **edge**, not a new `@ifcdc/*` package. **Not deployed.** Capital flags stay **FALSE**. Live trading stays **disabled**.

## Exact TradingView webhook URL (after Founder deploy — not now)

```
https://aura-capital-webhook.813786b.workers.dev
```

Path: **`POST /`** (root only). Do **not** paste this into TradingView until Founder HMAC + flag enablement later.

Do **not** attach `ifcdc.org` custom domain / route in this change. `workers.dev` is the TV URL until Founder later attaches a route.

## Auth honesty (native TradingView)

Native TradingView **cannot** set custom HMAC headers. This Worker does **not** pretend otherwise.

What TV actually provides, and what we check:

| Check | Bound |
|-------|--------|
| Body size | 32 KiB (`413 payload_too_large`) |
| JSON | Parse for validation only; original bytes forwarded |
| Strategy | `IFCDC Capital Engine V5 Breakout Trend` |
| Ticker | `SPY` / `SPY.US` |
| Interval | Hardcode **`60`** in the TV JSON. HQ accepts only `60` / `1h` / `60m`. TV `interval: "1"` is **1 minute** and is rejected. |
| Freshness | `time` / `timenow` / `timestamp` within 6h (`time_skew`) |
| Replay | `idempotency_key` / `delivery_id` / `webhook_id` in isolate memory |
| Rate limit | 30 / 60s per IP (isolate-local, matching HQ default) |

**URL secrecy is not strong authentication.** Anyone who learns the `workers.dev` URL can POST. Edge checks reduce junk; HQ HMAC is still required and is **not** weakened.

Do **not** put a passphrase in the JSON body. HQ returns **401** `passphrase_insufficient_hmac_required` for passphrase/token without HMAC.

## HMAC contract (HQ 22ff38d, unchanged)

Forwarded to `POST {PUBLIC_BASE_URL}/api/hq/webhooks/tradingview/capital-engine`  
Default HQ: `https://ifcdc.org/api/hq/webhooks/tradingview/capital-engine`

- `X-IFCDC-Capital-Signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>`
- `X-IFCDC-Capital-Ingress: sha256=<hex(HMAC_SHA256(secret, "ingress|" + raw_body))>` (optional at HQ; this Worker always sends it)

HMAC is computed on the **unmodified original raw body**. JSON is parsed only to validate; it is never `JSON.stringify`'d for signing or forwarding.

Secret: Worker env **`AURA_CAPITAL_WEBHOOK_SECRET`** (≥32 chars). **Never git.** Tests use a mock.

Timeout: **2500ms** (under TradingView ~3s). Worker returns HQ **202/503** when HQ answers in time; otherwise **504** `hq_timeout` (does not hang).

## FREE plan

HMAC-SHA256 of ≤32 KiB JSON is well under Workers FREE **10ms CPU**. **100k req/day** is enough for SPY 1h alerts. No mTLS on the TV path (TV cannot present a client cert). No KV, Durable Objects, or paid add-on — replay/rate-limit are **in-isolate memory** (not global across colos).

## Exact JSON (interval hardcoded 60)

Do **not** paste until Founder later enables HMAC + flags. Template for that later step:

```json
{
  "strategy": "IFCDC Capital Engine V5 Breakout Trend",
  "ticker": "{{ticker}}",
  "exchange": "{{exchange}}",
  "interval": "60",
  "action": "{{strategy.order.action}}",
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
```

## Founder remaining actions (not this PR)

1. Create **`AURA_CAPITAL_WEBHOOK_SECRET`** in Cloudflare Worker env (same value as HQ Render, ≥32 chars). Never git.
2. **`wrangler deploy` only after Founder authorization.** Do not attach production `ifcdc.org` route now.
3. **Do not enable** HQ `AURA_CAPITAL_*` flags.
4. **Do not paste** the URL into TradingView until HMAC is proven and Founder later enables flags.
5. Live trading stays **disabled**. No purchases.

Production HQ with flags off still returns **503** `module_disabled` even with a valid HMAC — that is expected.
