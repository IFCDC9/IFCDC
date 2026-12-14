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
| HMAC original raw body | PASS — never HMAC of re-serialized JSON; missing raw body rejected |
| Bounded payload + rate limit | PASS — 32 KiB / 413; 429 rate_limited |
| Passphrase ≠ HMAC | PASS — passphrase-only → `passphrase_insufficient_hmac_required` |
| Trusted ingress HMAC after cert/mTLS | PASS — contract + signer + optional ingress proof header; native TV cannot set HMAC |
| Signal validation | PASS — strategy, exchange, SPY, 1h via `60`/`1h`/`60m` only; interval `1` rejected as 1 minute |
| Long-only paper pilot | PASS — shorts/reversals rejected; TV `strategy.order.action` sell flattens existing long only (no short / no reverse) |
| Atomic fill transaction | PASS — order/position/ledger/signal-state in one SQLite transaction |
| Queued recovery / exactly-once | PASS — persist queued; boot replay; unique ledger signal_id |
| Order identity unique + concurrent | PASS — UNIQUE index; simultaneous duplicate requests |
| Duplicate delivery vs repeated order | PASS — `idempotency_key` vs `order_id`+time |
| Fill reporting uses order price | PASS — `strategy.order.price`; close only as fallback |
| Paper slippage / costs / limits / drawdown | PASS — env-configurable |
| Fast webhook ACK | PASS — 202 queued, paper async |
| Emergency shutdown persist + boot recovery | PASS |
| Paper P&amp;L + Sharpe (or insufficient_data) | PASS — Sharpe from equity marks only; never fabricated |
| Signal-based valuation labeling | PASS — not represented as live market |
| Fill-based risk metrics | PASS — Sharpe labeled fill-based paper marks, not live MTM; realized P&amp;L includes entry+exit costs |
| Isolated capital DB + single worker | PASS — paper ledger sqlite separate from HQ tx; webhook + recovery share one queue |
| Disabled dashboard read-only | PASS — `AURA_CAPITAL_ENABLED=false` does not init/mutate paper ledger |
| Rejected terminal states + notify dedupe | PASS — `rejected_*` persisted; reject_burst window key stable across monitor ticks |
| AURA_CAPITAL_ENABLED default false | PASS — independent gate for init/webhook/monitor/notifications
| Nonprofit / grants / donations / payroll / operating segregation | PASS — `AURA_CAPITAL_PAPER` / `FOUNDER_PERSONAL_PAPER_TRADING` |
| Existing executive / Grant Center / marketing / backup flags | UNCHANGED |
| Founder notifications | PASS — Founder-only email via `@ifcdc/notifications`; **not** HQ leadership alerts; deduped |
| In-process monitor (not a new microservice) | PASS |
| Architecture freeze | PASS — HQ-only files |
| Merge / deploy / autoDeploy / live flags | **NOT authorized** |
| Live-readiness isolated (2026-12-14) | PASS — sandbox client fail-closed without env keys; production broker base refused; live path throws; `LIVE_TRADING_HARD_BLOCK` retained; live-readiness ledger unwritten |
| Rejected signals excluded from valuation | PASS — lastPrice ignores `rejected_*` / `blocked_shutdown` |
| Isolated capital sqlite backup/restore | PASS — complete validated paper + shutdown recovery set from `IFCDC_DATA_DIR` (Render disk compatible); atomic no-overwrite; refuses paper-only/partial restore; incomplete dest is not operational (no init/trade); latch survives incomplete restore; refuses `ifcdc.db`, production dests, existing dest files, symlink aliases, AT-30 v2 HQ paths; never PUT to AT-30 R2 (`CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED` frozen false); restored paper opened for integrity_check + P&amp;L; restored latch identity + flag |
| Fail-closed incomplete recovery (no marker) | PASS — paper-only or shutdown-only without a recovery marker is not first-run; boot/webhook/queued execution/monitor return **503** `incomplete_recovery_set`; missing shutdown sqlite is not silently recreated; first-run initializes and validates both sqlite files before accepting signals; interrupted first-run stays blocked |
| Emergency shutdown during active fill | PASS — independent `aura_capital_shutdown.sqlite` latch; uncommitted fills after order/ledger insert abort and roll back; latch survives rollback and process-kill |
| Simulated long-only buy then flatten sell | PASS — isolated temp dir; not live TV |
| Founder HQ API flags-off | PASS — authenticated GET command-center/signals/ledger/audit **200** read-only; unauthenticated **401**; shutdown/webhook **503** `module_disabled` |
| Paper intelligence on existing Command Center | PASS — no second dashboard; snapshot.intelligence |
| Observed vs AI labels | PASS — Stooq public CSV observed/Unknown; `@ifcdc/aura-ai` ai_generated; AI default off (no extra spend) |
| Market-data provider (isolated integrate #127+#128+#129) | PASS — Alpaca IEX is the authorized runtime feed; Stooq is fail-closed / injected-test only (not default); JS/HTML fail-closed Unknown; no Yahoo scrape; no paid SIP; TV strategy unchanged; live hard-block true |
| HMAC → Alpaca PAPER routing (isolated PR #130, not live SHA 13e2644) | PASS — flag **defaults false** if keys exist; explicit `AURA_CAPITAL_ALPACA_PAPER_ROUTING=true` required; HMAC provenance required including queued/recovered; IEX freshness + connectivity probed (not hardcoded healthy); capital/daily/cash/position/shutdown **before** submit; sell qty never exceeds Alpaca available; concurrent same signal_id one POST; outstanding HMAC paper orders canceled on emergency shutdown; client_order_id `tv-{signalId}` idempotent; partial-fill + restart recon; cloud HQ notify/intelligence; live brokerage throw remains |
| Econ calendar | Unknown — no public feed |
| Round-trip analytics + SPY B&amp;H | PASS — insufficient_data when short history; never invents live prices |
| Loss / preservation halt | PASS — unit + paper emergency shutdown path; live hard-block unchanged |
| Isolated research | PASS — Founder approve cannot mutate `CAPITAL_STRATEGY` |
| Notify flags | PASS — conservative defaults; `@ifcdc/notifications`; deduped |
| Command Center operational connectivity | PASS — green only if verified; live market ≠ paper ≠ brokerage; paper cert withheld |

## HMAC vs passphrase decision

HMAC required. Passphrase is insufficient and is not treated as HMAC.

## Ingress / certificate evaluation

Native TradingView cannot set HMAC headers. Certificate-based auth is viable through a compatible trusted ingress (reverse proxy / Cloudflare mTLS / custom signer) that HMAC-signs the raw body after cert success. Direct passphrase-only TV webhooks are rejected. Secure ingress implementation plan is documented only (`AURA-CAPITAL-TRADINGVIEW-INGRESS-PLAN.md`): reuse existing HQ / ifcdc.org / Render; no purchase; no deploy.

## Secrets

No webhook secrets, brokerage keys, or Founder passwords appear in this report or in git.

## Production

**NOT READY.** Do not merge, deploy, enable TradingView live webhooks, or authorize financial transactions. Full production DR remains **UNCERTIFIED**. HQ AT-30 `ifcdc.db` backups are a separate path and must not include Capital sqlite.
