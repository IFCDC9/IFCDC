# AT-30 / AURA Capital — isolated integration #127 + #128 + #129

**Agent:** Tessa  
**Recorded:** 2026-12-14  
**Merge/deploy:** **NOT performed.** Production SHA **must remain** `13e2644`.  
**Integration branch:** `feat/aura-capital-127-128-129-integrate`  
**Reviewed deployment SHA (isolated, not live):** PR #130 branch HEAD after FINAL Alpaca PAPER gates (full SHA after this commit; do not deploy until Founder Manual Deploy).  
**Rollback SHA:** `13e2644` (already live after Founder Manual Deploy rollback; builtAt 2026-12-14T18:09:08Z). Do not restore by overwriting production sqlite.  
**Live trading:** DISABLED. `LIVE_TRADING_HARD_BLOCK` remains true.  
**R2:** 30-day lock prefix `v2/` `IFCDC-HQ-BACKUP-30DAY` — no deletes, no historical outbox resend.

No secrets in this file.

## What this isolated SHA contains

1. #127 `5af7f76` market-data fail-closed helpers (`auraCapitalMarketData.ts`).
2. #128 `13ce8a6` daily paper report.
3. #129 `44528be` Alpaca paper client, Founder-verified external row, Command Center current-process greens.
4. Conflict resolution: **Alpaca IEX is the runtime market-data source.** Stooq is not the default.
5. HQ-process TradingView HMAC → Alpaca **PAPER** routing (`auraCapitalAlpacaPaperRouting.ts`): **default OFF** even if paper keys exist (`AURA_CAPITAL_ALPACA_PAPER_ROUTING` explicit true only — 1bf0efa incident: keys must not set `hmacToAlpacaPaper`). HMAC provenance required (queued/recovered unsigned cannot POST). Limits, IEX freshness, and brokerage connectivity are checked **before** submit. Sell qty is `min(requested, Alpaca available)` even if HQ ledger is higher. Concurrent same `signal_id` serializes to one Alpaca POST + sqlite idempotent. Partial-fill recon, outstanding `tv-` order recovery, emergency DELETE of HMAC paper orders. Cloud HQ execution, financial intelligence, and transaction notifications — not Founder laptop. Live host never called.

## FINAL Alpaca PAPER gates (isolated `aura:capital-test` PASS)

| Gate | Result |
|------|--------|
| 1 Sell qty vs Alpaca available | PASS — posted qty 1 when HQ ledger requested 99 |
| 2 Partial-fill / outstanding / emergency cancel | PASS — partial + restart idempotent; pending stays `alpaca_paper_pending`; shutdown DELETE `tv-` opens |
| 3 Capital limits + concurrent duplicate | PASS — gates before POST; concurrent same signal_id → one POST |
| 4 Backup + rollback without extra spend | PASS contract — Capital R2 PUT frozen false; rollback Manual Deploy `13e2644` |
| 5 Exact deploy SHA | Isolated PR #130 HEAD only; production remains `13e2644` until Founder Manual Deploy |
| 6 Routing default FALSE | PASS — keys present does not arm; flag `true/1/yes/on` only |
| 7 Cloud HQ not laptop | PASS — ingest/monitor/notify in `ifcdc-hq` process |

`npm run aura:capital-test` — PASS (0 failed). No merge. No live trading. `LIVE_TRADING_HARD_BLOCK` remains.

## Command Center lanes (current greens only)

| Row | Green when |
|-----|------------|
| HMAC→Alpaca PAPER | This HQ process persisted HMAC fills with `venue=alpaca_paper` |
| TV HMAC ingress | Historical/current HMAC **signals** (not fills, not Founder-verified) |
| Founder-verified external | **Never green** as this-process; muted label only |
| live_brokerage | **Always blocked** |

## Backup / restore (isolated)

| Item | Status |
|------|--------|
| `CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED` | Frozen **false** — Capital sqlite must not PUT to AT-30 R2 |
| `IFCDC_DB_BACKUP_UPLOAD_ENABLED` | Must be exactly `true` for a **fresh** HQ off-server PUT. If not true → `skipped_unauthorized` / `UPLOAD_NOT_AUTHORIZED` — **blocker**, not spend |
| Rollback without spend | Manual Deploy **`13e2644`**. Isolated restore rehearsal from existing v2 `2026-12-09T12:04:32Z` ciphertext only — **do not** enable upload flags, **do not** PUT new R2, **do not** POST production restore, **do not** overwrite `ifcdc.db` |
| Certified restore path | Isolated rehearsal from existing **v2** object; never overwrite production `ifcdc.db`; never delete locked objects |
| Latest independently verified v2 (prior Founder session) | `2026-12-09T12:04:32Z` object under `v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/` — integrity_check **ok**; full DR **not** certified; age was ~125h at last live CC reading |

## Founder env after a future authorized Manual Deploy (Save Only — do not rotate)

- Paper keys already staged: `AURA_CAPITAL_BROKER_SANDBOX_KEY` / `_SECRET`
- HMAC→Alpaca PAPER stays **off** until Founder sets `AURA_CAPITAL_ALPACA_PAPER_ROUTING=true` (keys present is not enough)
- Keep `AURA_CAPITAL_LIVE_TRADING_ENABLED=false`
- Do not force TradingView alerts
- Do not enable `IFCDC_DB_BACKUP_UPLOAD_ENABLED` without a separate backup authorization

## Sequence (review only — Tessa must not merge)

1. Founder confirms Auto-Deploy **OFF**.
2. Review this PR. Do **not** merge until Founder authorizes.
3. Manual Deploy **this integration HEAD SHA** only when authorized. Rollback: Manual Deploy `13e2644`.
