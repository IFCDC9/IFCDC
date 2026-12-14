# AURA Capital — live verification (paper intelligence PR)

**Agent:** Tessa  
**When:** 2026-12-14 (America/New_York 13 Dec evening)  
**Method:** Founder HQ browser session on `https://ifcdc.org/hq/aura-capital` + `GET /api/health` + `GET /api/hq/aura/capital/*`  
**This PR:** isolated; **no merge; no production deploy.**

## Live HQ (production)

| Item | Actual |
|------|--------|
| Health SHA / commit | `4d1ae6f` (`branch: main`, `builtAt: 2026-12-14T01:02:59.708Z`) |
| vs last cited live | `22ff38d` **changed** — production is **4d1ae6f** (PR #124 webhook Worker merge + Save-and-deploy) |
| `moduleEnabled` | **true** |
| `dashboardReadOnly` | **false** |
| `paperTrading.enabled` | **true** |
| `paperTrading.startingCash` | **100000** |
| ledger cash | **100000** (seed only) |
| fills | **0** |
| signals | **1** |
| `secretConfigured` | **true** |
| HMAC | **passed** — signal `authMethod: hmac` |
| `liveTrading.enabled` | **false** |
| `liveTrading.envFlag` | **false** |
| `liveTrading.hardBlock` | **true** |
| `brokerageConfigured` | **false** |
| monitor | `running: true`, `process: ifcdc-hq`, `ticks` observed 32, `independentOfFounderDevice: true` |
| recovery | complete / operational paper+shutdown sqlite |
| last signal | `2026-12-14T01:11:34.105Z` status **`rejected_strategy_mismatch`** ticker SPY interval 1h |

## Measurable paper performance (live ledger)

**insufficient_data** — 0 fills, 0 round-trips, Sharpe `insufficient_data`, cash $100,000 seed. Not a track record.

## Genuine blockers (TV V5 SPY 1h)

HMAC ingress is delivering into HQ, but the payload **strategy name does not match** `IFCDC Capital Engine V5 Breakout Trend` (error `strategy_mismatch`). Automated simulated buy/sell cannot certify until TradingView JSON `strategy` equals that exact string. Duplicate prevention and cloud path are in place; fills have not occurred.

TradingView 2FA: **Unknown** (HQ does not log in).

## This isolated PR does not change production

Code changes stay on `feat/aura-capital-paper-intelligence`. Live flags were not modified. Live trading remains hard-blocked.
