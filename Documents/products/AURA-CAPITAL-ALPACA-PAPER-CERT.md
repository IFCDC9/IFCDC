# AURA Capital — Alpaca PAPER brokerage certification (isolated)

**Agent:** Tessa  
**Date:** 2026-12-14  
**Production SHA (must remain live):** `13e2644`  
**Isolated PR:** [#129](https://github.com/IFCDC9/IFCDC/pull/129) `feat/aura-capital-live-readiness`  
**Live trading:** **DISABLED.** `LIVE_TRADING_HARD_BLOCK=true`. No real-money orders, transfers, live keys, or paid feeds.

This file contains **no secrets**. Account numbers and order ids appear as last-4 only.

## Distinction: isolated cert vs production

| Lane | SHA / process | Keys | Result |
|------|----------------|------|--------|
| Production HQ `ifcdc.org` | **`13e2644`** (does **not** include this client) | Founder Render **Save Only** (not Restart) | Process **cannot** load new env or this code. Command Center paper-Alpaca indicators **N/A on 13e2644**. |
| Isolated branch / this PR | `5b4cbdb` + this cert commit | Not in agent env; Founder hidden TTY entry | Local `npm run aura:capital-alpaca-paper-cert` only |
| After future Founder-authorized **Manual Deploy + restart** of this SHA | New HQ process | Keys then visible to process | CC greens only for **CURRENT** `/v2/account` + IEX SPY this process |

Render Auto-Deploy is **Unknown** → **STOP before any merge.**

## Items 1–8

### 1. Isolated authentication (private credentials)

**Status:** **FAIL this agent session** — sandbox env keys **unset** (no values printed). Founder participation required.

Exact hidden-entry command (TTY; never paste keys into git, logs, or chat):

```bash
cd /Users/fahrealallah/Development/IFCDC/.worktrees/aura-capital-live-readiness
python3 - <<'PY'
import getpass, os, subprocess, sys
key = getpass.getpass("AURA_CAPITAL_BROKER_SANDBOX_KEY (hidden): ")
secret = getpass.getpass("AURA_CAPITAL_BROKER_SANDBOX_SECRET (hidden): ")
env = os.environ.copy()
env["AURA_CAPITAL_BROKER_SANDBOX_KEY"] = key.strip()
env["AURA_CAPITAL_BROKER_SANDBOX_SECRET"] = secret.strip()
env.pop("APCA_API_BASE_URL", None)
env.pop("AURA_CAPITAL_SKIP_BROKER_PROBE", None)
env["AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS"] = "1"
rc = subprocess.call(["npm", "run", "aura:capital-alpaca-paper-cert"], env=env)
sys.exit(rc)
PY
```

### 2. Alpaca paper auth / balances / positions / buying power

**Isolated mocks (CI):** **PASS** — cash `100000`, buying power `200000`, equity `100000`, positions `[]`, account last-4 `…5678`, `productionCalled=false`.  
**Live paper-api.alpaca.markets this session:** **FAIL / not run** (keys unset). Expected Founder paper seed **$100,000** cannot be observed until item 1.

### 3. Authorized Alpaca market data (SPY)

**Policy:** `https://data.alpaca.markets` IEX (`feed=iex`) with paper keys. **No Yahoo scrape. No paid SIP.**  
**Isolated mocks:** **PASS** — SPY last `601.25`, ageMs current, feed `iex`.  
**Live IEX this session:** **FAIL / not run**. Stooq on HQ remains fail-closed Unknown (PR #127 policy).

### 4. Simulated brokerage buy AND sell (not TV HMAC)

HQ Command Center **never** places Alpaca orders. Isolated cert script only (`AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS=1`). Leftover `ifcdc-ac-cert-*` orders are canceled.  
**This session:** **FAIL / not run** (keys unset). Mocks: buy accepted last-4 `…eeee`; duplicate `client_order_id` **422**.

### 5. Recon, duplicate, emergency shutdown, risk

| Control | Isolated result |
|---------|-----------------|
| Duplicate `client_order_id` | **PASS** mock reject |
| HQ `order_identity_key` UNIQUE | **PASS** existing `aura:capital-test` |
| Emergency shutdown latch | **PASS** existing HQ tests; paper sandbox gate **PASS** (`emergency_shutdown`) |
| Max position / notional | **PASS** gate (1 SPY @ 601.25 under 50k; null price fail-closed) |
| Daily loss default 0 (LIVE path) | **PASS** `daily_loss_limit_fail_closed` |
| Max investment default 0 (LIVE path) | **PASS** `max_investment_fail_closed` |
| Stale / unknown market | **PASS** fail-closed |
| Connectivity suspend (LIVE gate) | **PASS** `wouldAutoSuspend` when connectivity/stale |
| LIVE execute | **PASS** throws `live_brokerage_hard_blocked` |
| Live paper recon diffs | **not run** this session |

### 6. Merge sequence (DO NOT MERGE)

Auto-Deploy **Unknown** → **no merge**.

Recommended **after** Founder confirms live Render Auto-Deploy **OFF** and authorizes:

1. **PR #127** `5af7f76` — market-data fail-closed Unknown (lowest risk; no brokerage).  
2. **PR #128** `13ce8a6` — daily paper summary (`$0` / `insufficient_data` with 0 fills).  
3. **PR #129** (this branch, **rebase onto 127+128 first** — overlapping Command Center / intel files) — Alpaca **paper** client + live-readiness; live remains hard-blocked.

Do **not** merge #129 into #126. Production stays **`13e2644`** until a **separate** Founder Manual Deploy of the merge commit (never “latest main” if drifted).

### 7. Deployment readiness

| Gate | Status |
|------|--------|
| Isolated `npm run aura:capital-test` | Run on this commit (see CI / local) |
| Isolated live Alpaca paper cert | **Blocked on Founder hidden key entry** |
| TV HMAC paper fills | **WITHHELD** — live HQ last HMAC `2026-12-14T01:11:34.105Z` `d6249847` pre-fix; **0** `paper_filled` |
| Auto-Deploy | **Unknown → STOP** |
| Merge | **false** |
| Live brokerage | **blocked** |
| Ready for production | **false** |

### 8. Command Center indicators (isolated branch only)

Greens require **CURRENT** verification in **this process**:

- `alpaca_paper_auth` / `alpaca_paper_account` / `alpaca_paper_market_data` — pending unless this process probed paper-api + IEX now  
- `alpaca_paper_order_cert` — **always pending** on CC (orders not from HQ snapshot)  
- `live_brokerage` — **always blocked**

Production `13e2644` Command Center **does not** have these rows until Founder-authorized deploy of #129.

## Founder actions remaining

1. Run the hidden-entry command in item 1; send Tessa the **redacted JSON** (cash, buying power, SPY last/ageMs, order last-4) — never keys.  
2. Confirm Render Auto-Deploy **OFF** on `ifcdc-hq` (`srv-d8ut5bg0697c73eu6v5g`) before any merge.  
3. Do **not** Restart/deploy HQ for keys until authorizing this SHA. Save Only ≠ process load.  
4. Keep live trading off. Personal paper capital stays `AURA_CAPITAL_PAPER` / `FOUNDER_PERSONAL_PAPER_TRADING`.  
5. TV HMAC SPY 1h fill remains a **separate** withheld performance cert.
