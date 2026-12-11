# AURA Capital Intelligence — Trading Command Center

**Agent:** Tessa (engineering)  
**Authorization:** Founder / KeeKee — isolated **development** only  
**Date:** 2026-12-11  
**Status:** DEVELOPMENT — **NOT ready for production**  
**Live trading:** DISABLED (unconditional hard-block). No brokerage credentials. No merge. No deploy. `autoDeploy` remains **false**. Flags default **off**.

---

## Scope

HQ-only module (architecture freeze respected):

- No new top-level folders, `@ifcdc/*` packages, or microservices
- In-process paper engine + monitor inside existing HQ Express process
- Founder notifications via `@ifcdc/notifications` (`sendHqNotification`) + HQ leadership alerts — **not** a new Twilio integration
- Auth remains HQ Founder session (`@ifcdc/auth` / HQ JWT) for Command Center APIs
- Existing AURA executive, Grant Center, marketing, and backup safeguards are unchanged

---

## TradingView (Founder configuration — HQ does not log in)

| Item | Value |
|------|--------|
| Strategy | IFCDC Capital Engine V5 Breakout Trend |
| Symbol | SPY |
| Exchange | NYSE (also ARCA / NYSEARCA) |
| Timeframe | 1 hour |
| 2FA | **Required** on the Founder TradingView account. HQ cannot verify 2FA state (Unknown from HQ). |
| Webhook URL field | Must remain unlocked in TradingView alert UI |
| App + email notifications | Must be enabled in TradingView (Founder-side) |
| Live / brokerage | **Do not enable** |

---

## Proposed webhook URL (not live-enabled)

**Path (HQ):** `/api/hq/webhooks/tradingview/capital-engine`

**Proposed public URL:** `https://ifcdc.org/api/hq/webhooks/tradingview/capital-engine`

This path is implemented on the isolated branch. It is **not** authorized for production webhook enablement, Render env, or live alerts.

Webhook ACK is **202** (queued) so TradingView receives a response within the typical **3s** timeout; paper fill runs asynchronously after ACK.

---

## HMAC vs passphrase (decision)

**HMAC is required. A JSON passphrase is not equivalent to HMAC and is insufficient.**

- Required header: `X-IFCDC-Capital-Signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>`
- JSON `passphrase` / `X-IFCDC-Capital-Token` without HMAC → **401** `passphrase_insufficient_hmac_required`
- Invalid HMAC → **401** `invalid_hmac`
- Missing/short secret → **503** fail-closed

---

## TradingView native HMAC limitation + certificate ingress

**Native TradingView alerts cannot set HMAC headers.** Certificate-based TradingView (or compatible) auth is viable **only** through a trusted ingress that:

1. Authenticates the client with **certificate / mTLS** (Cloudflare mTLS, reverse-proxy client certs, or a custom signer).
2. After cert success, HMAC-signs the **unmodified raw body** with `AURA_CAPITAL_WEBHOOK_SECRET`.
3. Forwards `X-IFCDC-Capital-Signature: sha256=<hex>`.
4. Optionally forwards `X-IFCDC-Capital-Ingress: sha256=<hex(HMAC(secret, "ingress|" + raw_body))>` as ingress proof.

HQ does **not** treat passphrase as HMAC. Direct native TradingView → HQ (passphrase-only) is rejected.

---

## TradingView JSON message template (body only; HMAC via ingress)

Prefer `{{strategy.order.price}}` for simulated fill reporting. `close` is a fallback only when order price is missing.

```json
{
  "strategy": "IFCDC Capital Engine V5 Breakout Trend",
  "ticker": "{{ticker}}",
  "exchange": "{{exchange}}",
  "interval": "{{interval}}",
  "action": "{{strategy.order.action}}",
  "contracts": "{{strategy.order.contracts}}",
  "price": "{{strategy.order.price}}",
  "order_price": "{{strategy.order.price}}",
  "close": "{{close}}",
  "time": "{{timenow}}",
  "order_id": "{{strategy.order.id}}",
  "idempotency_key": "{{timenow}}-{{strategy.order.id}}"
}
```

Do not put the webhook secret in the JSON body as a substitute for HMAC.

---

## Signal validation

Rejected unless all match:

- Strategy name exact
- Symbol SPY
- Exchange NYSE / ARCA / NYSEARCA / AMEX / BATS
- Timeframe 1h
- Timestamp present, parseable, within `AURA_CAPITAL_MAX_SIGNAL_AGE_MS` (default 6h)
- Quantity finite and &gt; 0
- Price from `order_price` / `strategy.order.price` / `price`, else `close` fallback

## Duplicate deliveries vs repeated strategy orders

| Case | Key | Result |
|------|-----|--------|
| Retransmitted webhook | `idempotency_key` / `delivery_id` | `duplicateKind: delivery` |
| Same `order_id` + timestamp + action + qty + price | `order_identity_key` | `duplicateKind: order` |
| Same `order_id`, **new** timestamp | new identity | Accepted as a legitimate later strategy order |

---

## Paper engine & fund segregation

- Simulated fills only; cash/positions in `aura_capital_*` tables
- Ledger namespace: `AURA_CAPITAL_PAPER`
- Fund class: `FOUNDER_PERSONAL_PAPER_TRADING`
- **Never** writes grants, donations, payroll, operating, or nonprofit finance tables
- Fill price = order price ± configurable slippage; minus configurable transaction cost bps
- Position, notional, daily-trade, and max drawdown limits
- Emergency shutdown **persisted** in `aura_capital_control`; **recovered on boot** (shutdown stays active until Founder resume-paper)
- Paper flag `AURA_CAPITAL_PAPER_TRADING_ENABLED` defaults **off**

**Env (names only; no secrets):**

- `AURA_CAPITAL_WEBHOOK_SECRET` (required for webhook; ≥32 chars)
- `AURA_CAPITAL_LIVE_TRADING_ENABLED` — must remain **false**; even if true, execution is hard-blocked
- `AURA_CAPITAL_PAPER_TRADING_ENABLED` — default **false**
- `AURA_CAPITAL_MAX_POSITION_QTY` (default 100)
- `AURA_CAPITAL_MAX_NOTIONAL` (default 50000 paper)
- `AURA_CAPITAL_MAX_DAILY_TRADES` (default 10)
- `AURA_CAPITAL_PAPER_STARTING_CASH` (default 100000 paper)
- `AURA_CAPITAL_PAPER_SLIPPAGE_BPS` (default 5)
- `AURA_CAPITAL_PAPER_COST_BPS` (default 1)
- `AURA_CAPITAL_MAX_DRAWDOWN_PCT` (default 20)
- `AURA_CAPITAL_MAX_SIGNAL_AGE_MS` (default 21600000)

## Performance (paper)

Command Center reports cash, realized P&amp;L, unrealized P&amp;L, equity, and a Sharpe-style ratio of sequential paper fill-price returns. If fewer than two returns exist, `sharpeStatus` is `insufficient_data` (not a production track record).

---

## Independent cloud monitoring (not a microservice)

`startCapitalSignalMonitor()` runs **in-process** on the HQ web service (deferred after boot) and calls `recoverCapitalEngineOnBoot()`. There is **no** new backend service or port.

---

## HQ UI

- Sidebar: **AURA Capital TCC** → `/hq/aura-capital` (badge PAPER)
- Black-and-gold IFCDC HQ layout
- KPIs (including realized P&amp;L / Sharpe), webhook proposal, risk/shutdown, paper ledger, audit

---

## Tests

```bash
npm run aura:capital-test
```

Runs `script/aura-capital-intelligence-test.mjs` against a temp `IFCDC_DATA_DIR`. No live network, no secrets committed.

Integrated HQ CI (local, as HQ workflow): `npm run check` then `npm test` (`npm test` = `npm run build`).

---

## Deployment readiness

| Gate | Status |
|------|--------|
| Isolated git branch / review PR | Required — do not merge |
| Production deploy | **Blocked** |
| Render `autoDeploy` | **false** — do not change |
| Live webhook in TradingView production | **Blocked** |
| Brokerage | **None** |
| Nonprofit fund mixing | **Forbidden** (enforced by namespace) |

**Verdict: NOT READY FOR PRODUCTION.**
