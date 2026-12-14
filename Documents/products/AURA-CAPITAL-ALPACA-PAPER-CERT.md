# AURA Capital — Alpaca PAPER brokerage certification (isolated)

**Agent:** Tessa  
**Date:** 2026-12-14  
**Production SHA (must remain live):** `13e2644`  
**Isolated PR:** [#129](https://github.com/IFCDC9/IFCDC/pull/129) `feat/aura-capital-live-readiness`  
**Live trading:** **DISABLED.** `LIVE_TRADING_HARD_BLOCK=true`. No real-money orders, transfers, live keys, or paid feeds.

This file contains **no secrets**. Account numbers and order ids appear as last-4 only.

## Root cause: Python URLError vs curl 200 / Node 401

| Client | Result (no keys, 2026-12-14) |
|--------|------------------------------|
| **curl** (Secure Transport / Keychain) | TLS **OK** · HTTP **401** `unauthorized.` · `ssl_verify_result=0` |
| **Node v24.13.0** `fetch` / `https.get` (`rejectUnauthorized` default **true**) | TLS **OK** · HTTP **401** · `socket.authorized=true` |
| **python3 3.9.5** (`/Library/Frameworks/Python.framework/Versions/3.9`, OpenSSL **1.1.1k**) | **URLError** `CERTIFICATE_VERIFY_FAILED: unable to get local issuer certificate` · default context **`x509_ca: 0`** (empty CA store) |

This was **not** an Alpaca credential failure (Founder curl **200** with keys). HQ Node never used Python HTTPS. **Fix:** run cert via **Node**; Founder hidden entry is **bash `read -s`**, not `python3` urllib. Do **not** set `NODE_TLS_REJECT_UNAUTHORIZED=0`. Do **not** run `Install Certificates.command` as a requirement for HQ (optional only if Founder still wants Python HTTPS later).

Alpaca leaf: Let's Encrypt **YR1**, `CN=paper-api.alpaca.markets`, notBefore 2026-12-01, notAfter 2027-03-01.

## Distinction: isolated cert vs production

| Lane | SHA / process | Keys | Result |
|------|----------------|------|--------|
| Production HQ `ifcdc.org` | **`13e2644`** (does **not** include this client) | Founder Render **Save Only** (not Restart) | Process **cannot** load new env or this code. Command Center paper-Alpaca indicators **N/A on 13e2644**. |
| Isolated branch / this PR | PR #129 head (see git) | Not in agent env; Founder **bash** hidden TTY entry | Local `npm run aura:capital-alpaca-paper-cert` (Node TLS) |
| After future Founder-authorized **Manual Deploy + restart** of this SHA | New HQ process | Keys then visible to process | CC greens only for **CURRENT** `/v2/account` + IEX SPY this process |

Render Auto-Deploy is **Unknown** → **STOP before any merge.**

## Founder-verified external (not this-agent-observed)

Recorded from Founder 2026-12-14. Source label: **`founder_verified_external`**. **Not** autonomous TV strategy. Command Center must **not** green these as current-process.

| Field | Founder-verified |
|-------|------------------|
| HTTP | **200** |
| Account | **ACTIVE** |
| Cash (start) | **$100,000.00** |
| Buying power (start) | **$200,000** |
| Equity (start) | **$100,000** |
| Positions (start) | **0** |
| Clock | **open true** |
| SPY | **$703.03** · age **~3s** · feed **IEX** (not SIP) |
| Round-trip | **`paper_round_trip_filled`** · duplicateRejected **true** · sellBlockedShort **false** · leftoverCanceled **true** |
| Cash after buy / after sell | **$99,298.70** / **$100,000.04** |
| Final equity / BP / positions | **$100,000.04** / **$200,000.08** / **0** |
| Net simulated cash | **+$0.04** |

This agent did **not** re-measure those orders. Live HQ TV HMAC `paper_filled` remains **0** (`d6249847` 01:11:34Z).

## Items 1–8

### 1. Isolated authentication (private credentials)

**Status:** Founder curl **PASS 200**. Agent env keys **unset**. Node TLS (unauth) **PASS 401**. Python HTTPS **FAIL** (empty CA store). Re-run Node cert with bash hidden entry after this TLS-path fix.

```bash
cd /Users/fahrealallah/Development/IFCDC/.worktrees/aura-capital-live-readiness
unset APCA_API_BASE_URL AURA_CAPITAL_SKIP_BROKER_PROBE NODE_TLS_REJECT_UNAUTHORIZED
printf 'AURA_CAPITAL_BROKER_SANDBOX_KEY (hidden): '
read -r -s AURA_CAPITAL_BROKER_SANDBOX_KEY; echo
printf 'AURA_CAPITAL_BROKER_SANDBOX_SECRET (hidden): '
read -r -s AURA_CAPITAL_BROKER_SANDBOX_SECRET; echo
export AURA_CAPITAL_BROKER_SANDBOX_KEY AURA_CAPITAL_BROKER_SANDBOX_SECRET
export AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS=1
npm run aura:capital-alpaca-paper-cert
unset AURA_CAPITAL_BROKER_SANDBOX_KEY AURA_CAPITAL_BROKER_SANDBOX_SECRET
```

### 2. Alpaca paper auth / balances / positions / buying power

**Node TLS (this session, no keys):** **PASS** — `unauthStatus=401`, `tlsVerified=true`, `reason=tls_ok_unauth_401`.  
**Isolated mocks (CI):** **PASS** — cash `100000`, buying power `200000`, equity `100000`, positions `[]`, account last-4 `…5678`, `productionCalled=false`.  
**Authenticated paper-api this agent:** **FAIL / keys unset** (Founder curl 200 not replayed here). Cash/buying power/positions **n/a this process**.

### 3. Authorized Alpaca market data (SPY)

**Policy:** `https://data.alpaca.markets` IEX (`feed=iex`) with paper keys. **No Yahoo scrape. No paid SIP.**  
**Isolated mocks:** **PASS** — SPY last `601.25`, ageMs **0**, feed `iex`.  
**Runtime provider on this branch:** Alpaca IEX first; Stooq is **not** the default fallback (JS challenge / Unknown). Stale IEX fail-closed. Injected Stooq CSV remains for unit tests only. No Yahoo. No paid SIP.  
**Founder-verified IEX:** SPY **703.03** age ~3s. **This agent live IEX:** keys unset.

### 4. Simulated brokerage buy AND sell (not TV HMAC)

HQ Command Center **never** places Alpaca orders. Isolated `runAlpacaPaperLongOnlyRoundTrip`: **buy → wait fill → long qty check → sell → wait fill**. Duplicate `client_order_id` rejected. Sell without long **blocked** (`would_open_short`). Leftover `ifcdc-ac-cert-*` canceled.  
**This agent live orders:** **not run** (keys unset). Isolated mocks: fill-then-sell **PASS**; duplicate reject **PASS**; no-short **PASS**.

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

1. Run the **bash** hidden-entry command in item 1 (not python3); send Tessa the **redacted JSON** (cash, buying power, SPY last/ageMs, order last-4) — never keys.  
2. Confirm Render Auto-Deploy **OFF** on `ifcdc-hq` (`srv-d8ut5bg0697c73eu6v5g`) before any merge.  
3. Do **not** Restart/deploy HQ for keys until authorizing this SHA. Save Only ≠ process load.  
4. Keep live trading off. Personal paper capital stays `AURA_CAPITAL_PAPER` / `FOUNDER_PERSONAL_PAPER_TRADING`.  
5. TV HMAC SPY 1h fill remains a **separate** withheld performance cert.
