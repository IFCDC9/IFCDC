# AT-30 / AURA Capital — isolated integration #127 + #128 + #129

**Agent:** Tessa  
**Recorded:** 2026-12-14  
**Merge/deploy:** **NOT performed.** Production SHA **must remain** `13e2644`.  
**Integration branch:** `feat/aura-capital-127-128-129-integrate`  
**Reviewed deployment SHA:** see git HEAD on this branch after conflict resolution (this document is updated in the same commit).  
**Live trading:** DISABLED. `LIVE_TRADING_HARD_BLOCK` remains true.  
**R2:** 30-day lock prefix `v2/` `IFCDC-HQ-BACKUP-30DAY` — no deletes, no historical outbox resend.

No secrets in this file.

## What this isolated SHA contains

1. #127 `5af7f76` market-data fail-closed helpers (`auraCapitalMarketData.ts`).
2. #128 `13ce8a6` daily paper report.
3. #129 `44528be` Alpaca paper client, Founder-verified external row, Command Center current-process greens.
4. Conflict resolution: **Alpaca IEX is the runtime market-data source.** Stooq is not the default.
5. HQ-process TradingView HMAC → Alpaca **PAPER** routing (`auraCapitalAlpacaPaperRouting.ts`): duplicate `client_order_id`, fill recon, capital limits, emergency shutdown. Cloud HQ, not Founder laptop. Live host never called.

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
| Certified restore path | Isolated rehearsal from existing **v2** object; never overwrite production `ifcdc.db`; never delete locked objects |
| Latest independently verified v2 (prior Founder session) | `2026-12-09T12:04:32Z` object under `v2/IFCDC-BACKUP-KEY-GEN-20261207-v2/daily/` — integrity_check **ok**; full DR **not** certified; age was ~125h at last live CC reading |

## Founder env after a future authorized Manual Deploy (Save Only — do not rotate)

- Paper keys already staged: `AURA_CAPITAL_BROKER_SANDBOX_KEY` / `_SECRET`
- Set `AURA_CAPITAL_ALPACA_PAPER_ROUTING=true` for HMAC→Alpaca PAPER (sqlite_sim remains if unset/false or keys missing)
- Keep `AURA_CAPITAL_LIVE_TRADING_ENABLED=false`
- Do not force TradingView alerts
- Do not enable `IFCDC_DB_BACKUP_UPLOAD_ENABLED` without a separate backup authorization

## Sequence (review only — Tessa must not merge)

1. Founder confirms Auto-Deploy **OFF**.
2. Review this PR. Do **not** merge until Founder authorizes.
3. Manual Deploy **this integration HEAD SHA** only when authorized. Rollback: Manual Deploy `13e2644`.
