# AURA Capital — controlled real-money PILOT PLAN (Founder gates)

**Status:** PLAN ONLY. Live trading is **disabled** in the current isolated build (`LIVE_TRADING_HARD_BLOCK=true`).  
**Production:** SHA **13e2644 / 39fca1a** stays live. This document does **not** authorize merge or deploy.

This is **Founder-personal** capital only. Nonprofit, grants, donations, payroll, and operating funds are never used.

## Gate 0 — Isolation (current)

- [x] Isolated branch / PR; no merge
- [x] Hard-block present
- [x] No production brokerage calls
- [ ] Founder review of this PR (not merge)

## Gate 1 — Paper certification (genuine; do not force trades)

- [ ] HQ paper engine running with Founder flags the Founder actually set
- [ ] Genuine TradingView HMAC fills observed (not test-injected on production)
- [ ] Track-record rule: 20 fills and 30 days **or** Founder written waiver that `insufficient_data` is accepted
- [ ] Daily Founder emails reviewed; `$0` / `insufficient_data` when there are no fills
- [ ] Emergency shutdown drilled on HQ + mobile web API

## Gate 2 — Sandbox brokerage (Founder account action)

- [x] Founder confirmed paper-only Alpaca with $100,000 simulated capital (2026-12-14)
- [x] Keys Save Only on Render `ifcdc-hq` (`AURA_CAPITAL_BROKER_SANDBOX_*`); never git; never live host URL
- [ ] Isolated `/v2/account` probe OK **with Founder hidden TTY entry** (agent env unset this session)
- [x] No live `api.alpaca.markets` keys used by this build (host refused)

## Gate 3 — Written live authorization (future build)

- [ ] Written Founder authorization naming: max investment, max position, max daily loss, symbols (SPY only unless amended), venue, date window
- [ ] Separate **FOUNDER_PERSONAL** live ledger namespace; still forbidden for nonprofit
- [ ] A **future authorized commit** may change `LIVE_TRADING_HARD_BLOCK` — **this PR must not**
- [ ] Production deploy of that future commit is a **separate** Founder gate after review

## Gate 4 — Tiny live PILOT (only after Gate 3)

Suggested first live notional: **Founder-specified**, fail-closed if `AURA_CAPITAL_MAX_INVESTMENT=0`.  
Recommended starting point if the Founder later chooses one: 1 share SPY, one session, shutdown latch tested, Founder on-call.

Abort immediately on: connectivity failure, stale market data, duplicate `order_identity_key`, daily loss, emergency shutdown, any nonprofit ledger write attempt.

## Non-goals

- Do not scrape Stooq JS challenges
- Do not add paid market-data subscriptions
- Do not place real orders from this readiness PR
- Do not transfer money or purchase brokerage subscriptions from this agent
