# AURA Capital Intelligence — isolated development certificate (no secrets)

**Product:** AURA Capital Intelligence — Trading Command Center  
**Prepared by:** Tessa (engineering)  
**Authorized by:** Founder / KeeKee (isolated development)  
**Date:** 2026-12-11  

## Controls verified in code (this branch)

| Control | Result |
|---------|--------|
| Live trading default / unconditional hard-block | PASS — `enabled: false` even if `AURA_CAPITAL_LIVE_TRADING_ENABLED=true`; no brokerage adapter |
| HMAC webhook auth | PASS — `X-IFCDC-Capital-Signature` sha256 required; fail-closed without secret |
| Passphrase ≠ HMAC | PASS — passphrase-only → `passphrase_insufficient_hmac_required` |
| Trusted ingress HMAC after cert/mTLS | PASS — contract + signer + optional ingress proof header; native TV cannot set HMAC |
| Signal validation | PASS — strategy, exchange, SPY, 1h, timestamps, qty, freshness |
| Duplicate delivery vs repeated order | PASS — `idempotency_key` vs `order_id`+time |
| Fill reporting uses order price | PASS — `strategy.order.price`; close only as fallback |
| Paper slippage / costs / limits / drawdown | PASS — env-configurable |
| Fast webhook ACK | PASS — 202 queued, paper async |
| Emergency shutdown persist + boot recovery | PASS |
| Paper P&amp;L + Sharpe (or insufficient_data) | PASS |
| Nonprofit / grants / donations / payroll / operating segregation | PASS — `AURA_CAPITAL_PAPER` / `FOUNDER_PERSONAL_PAPER_TRADING` |
| Existing executive / Grant Center / marketing / backup flags | UNCHANGED |
| Founder notifications | PASS path — `@ifcdc/notifications` + leadership alerts (no new Twilio) |
| In-process monitor (not a new microservice) | PASS |
| Architecture freeze | PASS — HQ-only files |
| Merge / deploy / autoDeploy / live flags | **NOT authorized** |

## HMAC vs passphrase decision

HMAC required. Passphrase is insufficient and is not treated as HMAC.

## Ingress / certificate evaluation

Native TradingView cannot set HMAC headers. Certificate-based auth is viable through a compatible trusted ingress (reverse proxy / Cloudflare mTLS / custom signer) that HMAC-signs the raw body after cert success. Direct passphrase-only TV webhooks are rejected.

## Secrets

No webhook secrets, brokerage keys, or Founder passwords appear in this report or in git.

## Production

**NOT READY.** Do not merge, deploy, enable TradingView live webhooks, or authorize financial transactions.
