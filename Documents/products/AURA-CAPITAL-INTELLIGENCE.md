# AURA Capital Intelligence — Trading Command Center

**Agent:** Tessa (engineering)  
**Authorization:** Founder / KeeKee — isolated **development** only  
**Date:** 2026-12-11  
**Status:** DEVELOPMENT — **NOT ready for production**  
**Live trading:** DISABLED (unconditional hard-block). No brokerage credentials. No merge. No deploy. Render Auto-Deploy is **Unknown unless probed** — do not hardcode OFF as verified.  
**Module gate:** `AURA_CAPITAL_ENABLED` defaults **FALSE** (independent of live-trading hard-block). Flags default **off**.  
**Paper pilot:** **LONG-ONLY** (shorts / reversals rejected).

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

- HMAC is computed over the **original raw HTTP body**, never over `JSON.stringify` of a parsed object
- Bounded payload: **32 KiB** (`CAPITAL_WEBHOOK_MAX_BYTES`); larger → `413 payload_too_large`
- Webhook rate limit (default 30 / 60s)
- Notification **dedupe** on `aura_capital_notify_dedupe`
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
- Timeframe 1 hour — **only** TradingView/engine values `60`, `1h`, or `60m`. TradingView `interval: "1"` is **1 minute** and is **rejected** (`interval_1_is_one_minute_not_one_hour`). Aliases such as `1hour` / `1` are not accepted.
- Action **long-only**: `buy` / `enter_long` / `close` / `exit_long`. TradingView `strategy.order.action` **`sell`** flattens an existing long only (cover; never opens or reverses to short). `short` / `enter_short` / `market_position=short` → `long_only_pilot`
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

- Simulated fills only; cash/positions in `aura_capital_*` tables on an isolated SQLite file (`aura_capital_paper.sqlite`), not mixed into unrelated HQ transactions
- Webhook fills and boot/monitor recovery share **one** in-process worker/queue path
- Ledger namespace: `AURA_CAPITAL_PAPER`
- Fund class: `FOUNDER_PERSONAL_PAPER_TRADING`
- **Never** writes grants, donations, payroll, operating, or nonprofit finance tables
- **Atomic SQLite transaction** for paper order + position + ledger + signal status. Kill mid-fill rolls back; boot replays `queued` signals with exactly-once ledger (`UNIQUE` on fill `signal_id`)
- **DB unique constraint** on `order_identity_key` (plus delivery_key / dedupe_key)
- **LONG-ONLY** first paper pilot: TV `sell`/`close` covers `min(contracts, long qty)` only. Never negative qty. Realized P&amp;L includes **entry and exit** costs; cash/equity reconcile when flat
- Fill price = order price ± configurable slippage; minus configurable transaction cost bps
- Position, notional, daily-trade, and max drawdown limits
- Emergency shutdown **persisted** in `aura_capital_control`; **recovered on boot** (shutdown stays active until Founder resume-paper)
- Durable queue: `status=queued` until the fill transaction commits `paper_filled`
- Paper flag `AURA_CAPITAL_PAPER_TRADING_ENABLED` defaults **off**
- Module flag `AURA_CAPITAL_ENABLED` defaults **FALSE** and independently gates initialization, webhook ingestion, monitor execution, and notifications (does **not** weaken the live brokerage hard-block)

**Env (names only; no secrets):**

- `AURA_CAPITAL_ENABLED` — default **false**; independent module gate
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
- `AURA_CAPITAL_MAX_LOSS_PCT` (default 15 from starting cash; paper emergency halt)
- `AURA_CAPITAL_PRESERVATION_CASH` (default 0 = off)
- `AURA_CAPITAL_RISK_PER_TRADE_PCT` (default 1; suggested size only unless `AURA_CAPITAL_APPLY_RISK_SIZING=true`)
- `AURA_CAPITAL_NOTIFY_FILLS` / `_RISK` / `_FAILURES` / `_DAILY` (default **true**, conservative)
- `AURA_CAPITAL_AI_ANALYSIS` (default **false** — no extra spend; uses `@ifcdc/aura-ai` when true)
- `AURA_CAPITAL_MAX_SIGNAL_AGE_MS` (default 21600000)

## Performance (paper)

Command Center reports cash, realized P&amp;L, unrealized P&amp;L, and equity using **signal-based valuation** (last accepted webhook order/close price). This is **not** a live market quote (`valuationIsLiveMarket: false`).

Sharpe and other irregular fill-based risk metrics use **sequential paper fill equity marks** (`riskMetricBasis: fill_based_paper_equity_marks`). They are **not** live mark-to-market (`riskMetricsAreLiveMarkToMarket: false`). If fewer than two equity returns exist, `sharpeStatus` is `insufficient_data`. No fake Sharpe is reported.

When `AURA_CAPITAL_ENABLED=false`, the Command Center is **read-only**: it does not create the capital sqlite file or seed/mutate the paper ledger.

Rejected signals persist in explicit terminal `rejected_*` statuses. Monitor `reject_burst` notifications use a stable window key so dedupe holds across monitor intervals.

Personal P&amp;L, positions, and capital alerts are **Founder-only** (email to Founder via `@ifcdc/notifications`). They are **not** written to HQ leadership alerts, which non-Founder leadership can read.

---

## Independent cloud monitoring (not a microservice)

`startCapitalSignalMonitor()` runs **in-process** on the HQ web service (deferred after boot) and calls `recoverCapitalEngineOnBoot()`. There is **no** new backend service or port.

---

## HQ UI

- Sidebar: **AURA Capital TCC** → `/hq/aura-capital` (badge PAPER)
- Black-and-gold IFCDC HQ layout
- KPIs (including realized P&amp;L / Sharpe), webhook proposal, risk/shutdown, paper ledger, audit
- Operational connectivity panel: green only for verified facts (HQ health, Worker GET 405, HMAC ingest, module+paper flags, monitor running, live hard-block). Paper execution, TV-accepted signals, live brokerage, and paper cert stay pending/blocked until independently verified. Live market data, active paper trading, and real-money brokerage are separate lanes.
- Same page panels: autonomous paper performance, observed vs AI market intelligence, Buffett-sourced verified quotes (Berkshire letters, cited), risk/preservation, SPY B&amp;H analytics, isolated research (no second dashboard). Intelligence data-source labels are `observed` / `ai_generated` / `buffett_sourced_verified` / `unknown`; short history is `insufficient_data`. Stooq JS challenges stay **Unknown**. Isolated **live-readiness** panel (sandbox brokers, fail-closed live path) does not enable live trading. See `AURA-CAPITAL-LIVE-READINESS.md`.

---

## Tests

```bash
npm run aura:capital-test
```

Runs `script/aura-capital-intelligence-test.mjs` against a temp `IFCDC_DATA_DIR`. No live network, no secrets committed.

Mandatory GitHub CI step in `.github/workflows/ci.yml`: `npm run aura:capital-test`.

Coverage includes process-kill during simulated fills, queued-signal recovery, concurrent duplicate order identity, emergency shutdown, accounting reconciliation, and `AURA_CAPITAL_ENABLED=false`.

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

---

## Operational preparation (2026-12-11) — flags remain FALSE

**Authorization:** Founder confirmed the complete Capital Intelligence dashboard is visible in HQ. This section is **operational preparation only**. No production activation, real trades, TradingView paste, Render upload, extra spend, or merge.

**Activation flags (all stay default FALSE in production):**

| Flag | Production |
|------|------------|
| `AURA_CAPITAL_ENABLED` | **false** (do not enable) |
| `AURA_CAPITAL_PAPER_TRADING_ENABLED` | **false** (paper/monitor ingest stays off) |
| `AURA_CAPITAL_LIVE_TRADING_ENABLED` | **false** (unconditional live brokerage hard-block still applies even if true) |
| Capital Render backup upload | **false** (`CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED` frozen false; no upload flag on) |

Founder-only Command Center access, nonprofit fund segregation (`AURA_CAPITAL_PAPER` / `FOUNDER_PERSONAL_PAPER_TRADING` vs `ifcdc.db` grants/AT-30), and the live brokerage hard-block are unchanged.

### 1. Authenticated Capital API (production HQ, flags off)

Probed from the existing Founder HQ browser session (`https://ifcdc.org/hq`). **No seed-password login.**

| Endpoint | Auth | Flags off | HTTP |
|----------|------|-----------|------|
| `GET /api/hq/aura/capital/command-center` | Founder session | read-only snapshot (`moduleEnabled: false`, `dashboardReadOnly: true`, `liveTrading.enabled: false`, `hardBlock: true`, paper disabled) | **200** |
| `GET /api/hq/aura/capital/signals` | Founder session | empty `signals: []` | **200** |
| `GET /api/hq/aura/capital/ledger` | Founder session | empty `ledger: []` | **200** |
| `GET /api/hq/aura/capital/audit` | Founder session | empty `audit: []` | **200** |
| `GET /api/hq/aura/capital/command-center` | no cookies (`credentials: omit`) / unauthenticated | — | **401** |
| `POST /api/hq/aura/capital/emergency-shutdown` | Founder session | `module_disabled` | **503** |
| `POST /api/hq/webhooks/tradingview/capital-engine` | none (HMAC unused because module gate) | `module_disabled`; live still `enabled: false` | **503** |
| `POST /api/hq/aura/capital/resume-paper` | Founder (code path) | `module_disabled` | **503** (not invoked in HQ session — mutating resume was not run) |
| Non-Founder authenticated HQ user | `requireFounder` | — | **403** `AURA Capital Intelligence requires Founder access.` (code; not live-probed against a second account) |

Flag-off Command Center GETs are **read-only 200 with empty/safe payload**. Flags were **not** enabled to obtain 200.

### 2. TradingView webhook ingress (HMAC, raw body) — not pasted into production TV

| Item | Contract |
|------|----------|
| Path | `/api/hq/webhooks/tradingview/capital-engine` |
| Proposed public URL | `https://ifcdc.org/api/hq/webhooks/tradingview/capital-engine` (**not live-enabled**) |
| HMAC header | `X-IFCDC-Capital-Signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>` |
| Optional ingress proof | `X-IFCDC-Capital-Ingress: sha256=<hex(HMAC_SHA256(secret, "ingress\|" + raw_body))>` |
| Token / JSON passphrase | Insufficient → **401** `passphrase_insufficient_hmac_required` |
| Invalid HMAC | **401** `invalid_hmac` |
| Missing/short `AURA_CAPITAL_WEBHOOK_SECRET` | **503** `webhook_secret_not_configured` |
| Module flag off | **503** `module_disabled` (production observation) |
| Payload bound | 32 KiB → **413** `payload_too_large` |
| ACK | **202** queued when ingest is enabled (not enabled in production) |

Trusted ingress: native TradingView **cannot** set HMAC headers. Viable path is cert/mTLS at a reverse proxy (Cloudflare mTLS or equivalent **already on the current plan**), then HMAC-sign the **unmodified raw body** and forward the headers above. HQ never treats passphrase as HMAC.

**Implementation plan (document only):** `Documents/products/AURA-CAPITAL-TRADINGVIEW-INGRESS-PLAN.md`. No purchase, no ingress deploy, no extra spend.

**Do not paste the URL into production TradingView. Do not enable webhook ingestion / `AURA_CAPITAL_ENABLED`.**

### 3. Isolated Capital SQLite backup and recovery

- Source files (both, under `IFCDC_DATA_DIR`): `aura_capital_paper.sqlite` (paper ledger) **and** `aura_capital_shutdown.sqlite` (independent shutdown latch). Identities are verified separately. `ifcdc.db` / nonprofit tables are refused.
- Destination subdir: `aura_capital_backups/`
- **Never** `ifcdc.db`, grants, nonprofit, production (`/opt/render`, `ifcdc.db.prod`), or AT-30 v2 HQ backup paths (refused in code; not mixed with AT-30 backups)
- Path aliases: `realpath` / symlink resolution before backup or restore
- Existing destination files are refused (atomic: `VACUUM INTO` / copy onto a unique temp, fsync, then `link`/`COPYFILE_EXCL` so dest is never overwritten)
- Procedure: identity check → WAL checkpoint on paper only → vacuum each Capital sqlite independently → restore **requires a complete validated paper AND shutdown backup**. Destinations: non-existing `aura_capital_paper.sqlite` and `aura_capital_shutdown.sqlite` (same directory layout as Render `IFCDC_DATA_DIR`) → open restored paper for `PRAGMA integrity_check` **and** accounting reconciliation of actual rows/P&amp;L; open restored latch for integrity + shutdown-table identity
- Incomplete restore is **not operational**: dest files are rolled back; a marker prevents init/trade; emergency latch is not cleared
- Genuine first-run (neither Capital sqlite nor a recovery marker) initializes **and validates both** paper and shutdown databases before ingest, queued execution, boot replay, or monitor processing. Paper-only or shutdown-only without a marker is **not** first-run: HTTP **503** `incomplete_recovery_set`. A missing shutdown sqlite in an established install is never silently recreated.
- Authorized Capital backups read **from** Render `IFCDC_DATA_DIR` (paper + shutdown). They are **not** HQ `db_backup` / AT-30 R2 objects
- `CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED` is **frozen false** (no Render/R2 PUT of Capital sqlite; do not put Capital files on AT-30 R2)
- Tests: `npm run aura:capital-test` (complete recovery set; refuse paper-only restore; paper-only and shutdown-only without markers fail closed; interrupted first-run fail closed; refuse `ifcdc.db`, existing dest, production dest, AT-30 / symlink aliases)
- Full production DR remains **UNCERTIFIED** (HQ AT-30 path is separate; this branch is not a production restore)

### 4. Emergency shutdown during active processing

Latch is persisted in **`aura_capital_shutdown.sqlite`** (separate file from the paper fill DB). It is **not** part of the fill `BEGIN IMMEDIATE` transaction and is **not** lost on fill `ROLLBACK`. In-memory latch is set immediately. Uncommitted fills abort after order insert, after ledger insert, and before commit (`blocked_shutdown` / not filled). Process-kill after insert persists the latch then dies; recovery finds shutdown and does not fill. **Incomplete restore cannot clear shutdown.** Covered by `aura:capital-test`. Founder shutdown POST remains **503** while the module flag is off.

### 5. Rejected signals excluded from portfolio valuations

`getCapitalAnalytics` last price / unrealized / equity mark uses the last signal whose status is **not** `rejected_*` and **not** `blocked_shutdown`. A rejected `enter_short` at 999 does not revalue an open long. Tests assert lastPrice stays on the last accepted fill price.

### 6. Controlled simulated buy-and-sell (long-only flatten)

**Local isolated tests only** (`IFCDC_DATA_DIR` temp). Do **not** run live TradingView. Do **not** enable flags in production.

Procedure (automated in `script/aura-capital-intelligence-test.mjs`):

1. Isolated temp dir; test-only flags in that process (never production env).
2. HMAC-signed simulated **buy** (SPY 1h) → paper fill, qty 1.
3. Rejected short must not change valuation.
4. HMAC-signed TV **sell** flattens the long (`min(contracts, long qty)`); qty 0; accounting reconciles.
5. Sell while already flat → `rejected_would_open_short` (no short).

### 7. Server-side operation (independent of Founder’s phone/computer)

`startCapitalSignalMonitor()` is scheduled from HQ Express `initializeHqModules` (deferred ~80s after boot) inside the **ifcdc-hq** process. Architecture: `in-process HQ Express process / in-process monitor (not client-only; not a microservice)`. When `AURA_CAPITAL_ENABLED=false`, init/monitor are skipped (production log path); Command Center reads remain server-rendered APIs, not a browser-only engine. No new port or `@ifcdc/*` package.

**Unknowns:** TradingView 2FA state (Founder account; HQ does not log in); Cloudflare mTLS/Worker inventory **Unknown** (dash login wall 2026-12-11); non-Founder 403 not live-probed; HMAC secret not configured in production (fail-closed). Live SHA `a072087` confirmed. Follow-up recovery-set PR must **not** merge/deploy until Founder authorizes. See `AURA-CAPITAL-PR120-LIVE-VERIFY.md`.

---

## Paper performance + financial intelligence (2026-12-13)

Integrated into **existing** `/hq/aura-capital` Command Center (`server/hq/auraCapitalPaperIntelligence.ts`). No duplicate dashboard. Worker/HMAC/backup contracts unchanged.

### Autonomous paper performance

- Certifies HMAC signal delivery, automated simulated fill, duplicate UNIQUE indexes, HQ Render + CF Worker path independent of Founder devices (already true; documented on the Command Center).
- Explains last accepted fill and last rejected opportunity from **observed** ledger/signal rows.

### Market / literacy

- Public Stooq SPY daily CSV only (`https://stooq.com/q/d/l/?s=spy.us&i=d`), labeled **observed** when CSV parses, cached 15 minutes (fail cache 5 minutes). Dashboard badge **Observed** or **Unknown**. Never presented as a live quote.
- If Stooq returns a JavaScript / browser challenge, HTML, Access denied, or non-200: **fail-closed Unknown** (`stooq_javascript_challenge` or `stooq_http_*`). **Do not** scrape, solve, or circumvent the challenge. **Do not** fetch Yahoo unofficial endpoints (TOS-hostile). **Do not** use undocumented Cboe CDN / Nasdaq website JSON. **Do not** add paid or new vendor API keys (Alpha Vantage, Finnhub, Twelve Data, FRED) — Founder authorized this provider with **no additional expenses**.
- If no TOS-clean free official delayed API is available without new spend or keys, the Command Center stays **Unknown**. TradingView strategy is unchanged. Live brokerage remains hard-blocked.
- **2026-12-14 Tessa probe (datacenter-like / Render-similar egress, no JS bypass):** `https://stooq.com/q/d/l/?s=spy.us&i=d` HTTP 200 `text/html` JS challenge (CSV URL returned HTML, not CSV). `stooq.pl` same. FRED SP500 CSV timeout; FRED API 400 without `api_key` (and is not SPY). NASDAQ Trader `nasdaqlisted.txt` 200 symbols only (no prices). Cboe delayed JSON undocumented + HTML challenge (not used). SSGA product page HTML (not scraped). **Connectivity remains Unknown.** No invented quotes. Founder TV log “No alerts triggered yet!” is **not** a webhook failure.
- Economic calendar: **Unknown** (no public econ feed wired).
- `@ifcdc/aura-ai` commentary labeled **ai_generated**, default **off** (`AURA_CAPITAL_AI_ANALYSIS=false`) so this PR does not add OpenAI spend. Direct OpenAI is forbidden.

### Risk

- Exposure, observed fill-mark drawdown, suggested position size (not auto-applied unless `AURA_CAPITAL_APPLY_RISK_SIZING=true`, default false).
- Configurable `AURA_CAPITAL_MAX_LOSS_PCT` / `AURA_CAPITAL_PRESERVATION_CASH` halt paper via existing emergency shutdown + recovery.
- `CAPITAL_STRATEGY` remains a code constant. Research proposals cannot apply to the active strategy even after Founder approve (`approved_pending_code_change`).

### Analytics

- Daily/weekly/monthly buckets, win/loss, net profit, max DD, profit factor, SPY buy-and-hold vs paper (observed closes only).
- Costs/slippage remain in the paper engine.
- Out-of-sample / overfitting: `insufficient_data` until 20 fills and 30 days.

### Continuous learning

- Persistent lessons from rejected opportunities (`aura_capital_lessons` on paper sqlite only).
- Isolated research proposals + Founder review APIs. Approval does **not** mutate live or paper strategy.

### Founder notifications

- `@ifcdc/notifications` only, Founder-only, deduped. Fills / significant risk / failures / daily summary. Flags default conservative (on) and can be turned off.

### Operational connectivity (Command Center)

`/hq/aura-capital` polls every 15s. **Green (`verified`) only when this HQ process has verified the fact.** Pending/unverified stay pending. Lanes stay distinct:

| Lane | Green only if |
|------|----------------|
| Live market connectivity | Public Stooq (or equivalent) feed **observed** — quotes only, never brokerage |
| Active paper trading | Genuine paper fills observed (`fills > 0`). Flags-on is not execution |
| Real-money brokerage | **Never** in this build (`blocked`) |

HMAC ingest is split: **historical** vs **current**. A pre-correction HMAC reject (`2026-12-14T01:11:34.105Z`, before Founder JSON complete `2026-12-14T01:58:00.000Z`) is historical success, not post-fix TV failure. Current ingest greens only on a fresh post-correction HMAC. Worker GET 405 / unauthorized POST 403 are current ingress probes; the Worker cannot see TradingView alert history.

Dashboard deploy readiness is **separate** from paper-trading performance certification. The Command Center can be dashboard-ready with 0 fills and honest pending lanes. Paper execution greens only after genuine HMAC `paper_filled` provenance. Paper cert remains **WITHHELD** until genuine fills + Founder cert. Auto-Deploy is **Unknown** unless Render is probed — never hardcoded verified OFF.

Public market data uses documented Stooq daily CSV. If Stooq returns a JavaScript challenge, status is **Unknown** (`stooq_javascript_challenge`) — fail-closed, never invented prices. Yahoo unofficial endpoints are not used.

**Live trading:** still unconditionally `enabled: false` / `hardBlock: true`. No brokerage credentials. No merge. No production deploy.
