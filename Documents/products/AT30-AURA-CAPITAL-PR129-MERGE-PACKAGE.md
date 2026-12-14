# AT-30 / AURA Capital — PR #129 merge/deploy authorization package (Tessa)

**Recorded:** 2026-12-14  
**Production SHA (must remain live):** `13e2644`  
**Live trading:** DISABLED. `LIVE_TRADING_HARD_BLOCK` stays true.  
**Auto-Deploy (`ifcdc-hq` / `srv-d8ut5bg0697c73eu6v5g`):** **Unknown → STOP. Do not merge.**

No secrets in this file.

## Founder gates (all required)

1. Live Render dashboard Auto-Deploy reads **No / OFF** (API or screenshot). Repo `render.yaml` is **not** sufficient.  
2. Written Founder authorization to merge **after** rebase of #129 onto #127+#128.  
3. Manual Deploy of **that merge tree only** — not drifted `main`.  
4. Rollback SHA remains **`13e2644`** (or Founder-stated prior).  
5. Do **not** Restart HQ only to load Save Only keys onto `13e2644` (that SHA lacks this client).  
6. No live keys, no `api.alpaca.markets`, no `NODE_TLS_REJECT_UNAUTHORIZED=0`.

## Merge sequence (report only)

1. **PR #127** `5af7f76` — Stooq fail-closed Unknown  
2. **PR #128** `13ce8a6` — daily paper summary  
3. **PR #129** — rebase onto 127+128, then merge (Alpaca **paper** client; live hard-blocked)

## Isolated cert SHA

See `AURA-CAPITAL-ALPACA-PAPER-CERT.md` on `feat/aura-capital-live-readiness`.
