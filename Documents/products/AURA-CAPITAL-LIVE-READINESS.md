# AURA Capital — real-money trading readiness (isolated)

**Agent:** Tessa  
**Date:** 2026-12-14  
**Base:** `origin/main` = `39fca1a` (merge of #126). Production lineage includes **13e2644**.  
**This PR:** `feat/aura-capital-live-readiness` — **do not merge**. Production SHA **13e2644 / 39fca1a must remain live**.  
**Live trading:** DISABLED. `LIVE_TRADING_HARD_BLOCK` is **not** removed. No real orders, no money movement, no paid subscriptions.

Open PRs **#127** (market-data Unknown, `5af7f76`) and **#128** (daily report, `13ce8a6`) were **not merged**. This branch stacks independently on `39fca1a`. Daily-report fields are aligned with #128 (starting capital, cash, P&L, signals, risk, connectivity; `$0` + `insufficient_data` when there are no fills). Stooq JS challenges stay **Unknown** (same fail-closed policy as #127; no JS scrape; no paid feeds). Expect file overlap if 127/128 merge later.

## Architecture freeze

No new `@ifcdc/*` packages or microservices. Notifications use `@ifcdc/notifications`. AI commentary uses `@ifcdc/aura-ai` and is labeled `ai_generated` (default off). UI is the existing Command Center `/hq/aura-capital`.

## Ledgers

| Namespace | Fund class | Written |
|-----------|------------|---------|
| `AURA_CAPITAL_PAPER` | `FOUNDER_PERSONAL_PAPER_TRADING` | Paper fills only |
| `AURA_CAPITAL_FOUNDER_PERSONAL_LIVE_READINESS` | `FOUNDER_PERSONAL_LIVE_READINESS` | **Never** while hard-blocked |
| Grants / donations / payroll / operating | Forbidden | Never |

## Brokerage (regulated, official APIs)

See Command Center table and `server/hq/auraCapitalBrokerage.ts`. Summary:

| Broker | Sandbox | Account | Fees | API permissions | This build |
|--------|---------|---------|------|-----------------|------------|
| Alpaca | Official paper API `paper-api.alpaca.markets` | Paper-only via email (Founder signup) | No paper API fee documented | Trading API on paper keys; live host forbidden | Sandbox client, env keys only |
| IBKR | Paper API after **funded live Pro** | Funded IBKR Pro first | API free for funded Pro; commissions per IBKR | Web/TWS API | Not wired |
| Schwab | paperMoney in thinkorswim — **no documented order API** | Schwab account + approved app | $0 online stock/ETF (public); API fee not documented | Trader API is live orders | Not wired |
| Fidelity | **Unknown** retail order sandbox | Unknown | Unknown | Unknown | Not wired |

Sandbox credentials: `AURA_CAPITAL_BROKER_SANDBOX_KEY` / `AURA_CAPITAL_BROKER_SANDBOX_SECRET` (env, never git). If unset, client fail-closes with mocks in tests. Production `https://api.alpaca.markets` is refused even if keys exist. Founder confirmed a **paper** Alpaca account ($100,000 simulated) and Render **Save Only** of sandbox keys — **not** Restart; production **`13e2644` does not load those keys or this client**. Isolated live probe: `npm run aura:capital-alpaca-paper-cert` via hidden TTY entry (`Documents/products/AURA-CAPITAL-ALPACA-PAPER-CERT.md`). Command Center greens for Alpaca paper auth/account/IEX are **CURRENT this process only**. `live_brokerage` never greens. HQ never places Alpaca orders.

## Intelligence

- **Verified market facts:** authorized Stooq public SPY daily CSV only. HTML/JS challenge → fail-closed **Unknown**. No scrape, no paid feeds.
- **Warren Buffett:** only public well-known quotes from Berkshire Hathaway letters (1986 “fearful/greedy”; 2008 “price/value”) with URL citation. Label `buffett_sourced_verified`.
- **AI analysis:** `@ifcdc/aura-ai`, label `ai_generated`, default off.

## Capital protection (LIVE path fail-closed)

Founder-configurable env: `AURA_CAPITAL_MAX_INVESTMENT`, `AURA_CAPITAL_MAX_POSITION_QTY`, `AURA_CAPITAL_MAX_NOTIONAL`, `AURA_CAPITAL_MAX_DAILY_LOSS`, `AURA_CAPITAL_MAX_DAILY_TRADES`, `AURA_CAPITAL_MAX_DRAWDOWN_PCT`, `AURA_CAPITAL_STALE_MARKET_MS`.

LIVE defaults: max investment **0**, max daily loss **0**, stale/unknown market **blocks**, connectivity failure **auto-suspend flag**, duplicate `order_identity_key` **reject**. Emergency shutdown remains HQ UI + `POST /api/hq/aura/capital/emergency-shutdown` (mobile web). Paper path does not force trades.

## Execution

Paper buy/sell (long-only close) unchanged. Tests add **simulated reject**, **partial fills**, and keep **interrupt recovery** (process kill). LIVE `executeLiveBrokerOrder` / `executeLivePathOrThrow` **throw** `live_brokerage_hard_blocked`.

## Founder oversight

Immediate txn notify on the existing paper path (`@ifcdc/notifications`, Founder-only). Live-readiness uses the **same path with live flags off**. Daily report professional ledger language (aligned with #128; independent implementation).

## Pilot plan

Written in `Documents/products/AURA-CAPITAL-REAL-MONEY-PILOT-PLAN.md`. All gates require **explicit Founder authorization**. Live remains disabled in this build.
