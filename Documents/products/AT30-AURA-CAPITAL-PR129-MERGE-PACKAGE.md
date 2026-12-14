# AT-30 / AURA Capital — FINAL integration readiness (#127/#128/#129)

**Agent:** Tessa  
**Recorded:** 2026-12-14  
**Readiness to merge/deploy:** **FALSE**  
**Production SHA (must remain live):** `13e2644` (`builtAt` 2026-12-14T15:30:03.991Z)  
**Rollback SHA:** `13e2644`  
**Would-be Manual Deploy SHA:** isolated PR #130 branch HEAD after defect fix (do not merge). Production remains `13e2644`. Rollback: Manual Deploy `13e2644`. Restore rehearsal: existing v2 `2026-12-09T12:04:32Z` (integrity-only, not DR). **Do not** enable upload flags. Auto-Deploy still Unknown to this agent.  
**Live trading:** DISABLED. `LIVE_TRADING_HARD_BLOCK` stays true.  
**R2 30-day lock:** not unlocked, not changed. Historical outbox not resent.

No secrets in this file.

---

## Readiness **FALSE** — evidence

| Gate | Observed |
|------|----------|
| Live Render Auto-Deploy `ifcdc-hq` `srv-d8ut5bg0697c73eu6v5g` | **Unknown** — dashboard **login wall**; Render API **401**. Repo `render.yaml` `autoDeploy: false` is **not** a live reading. **STOP merge.** |
| Sequential merge 127→128→129 onto `origin/main` `39fca1a` | **Conflicts.** 127∩128 auto-merge clean. **129 vs 127:** `AuraCapitalCommandCenterPage.tsx`, `auraCapitalPaperIntelligence.ts`. **129 vs 128:** `auraCapitalPaperIntelligence.ts`. #129 **not rebased** (would require force-push). |
| Isolated `aura:capital-test` on #129 `1a44850` | **PASS** (0 failed) this session |
| GitHub CI | Founder-stated PASS on #127 `5af7f76`, #128 `13ce8a6`, #129 `1a44850` (also observed SUCCESS build + grants-qa) |
| HQ TV HMAC (Founder session, live `13e2644`) | Last HMAC **01:11:34Z** `d6249847` `rejected_strategy_mismatch`; **0** `paper_filled`; ticks **109** |
| Backup health (Founder session) | `status: warning`. Latest independently verified off-server object **2026-12-09T12:04:32Z**, age **~125h**, integrity_check **ok**, full DR **not** certified. Oct 19 historical object is **stale/separate**. Daily policy activated **False**. |
| Cloud Alpaca keys on live `13e2644` | Render **Save Only** ≠ this process. `13e2644` **lacks** the #129 Alpaca client. Restart of `13e2644` would not run this code. |
| HQ → Alpaca paper **order routing** | **Not in this build.** Isolated cert script / Founder round-trip ≠ TV HMAC sqlite paper engine ≠ live brokerage. |

---

## Founder-verified external paper round-trip (not this-agent, not TV)

| Item | Value |
|------|--------|
| Result | `paper_round_trip_filled` |
| duplicateRejected | true |
| sellBlockedShort | false |
| leftoverCanceled | true |
| Cash | $100000.00 → after buy **$99298.70** → after sell **$100000.04** |
| Final equity / BP / positions | **$100000.04** / **$200000.08** / **0** |
| Net simulated cash | **+$0.04** |

---

## Controlled sequence (review only — do not merge)

1. Confirm Auto-Deploy **OFF** (action 1 below).  
2. Merge **#127** `5af7f76` to `main`.  
3. Merge **#128** `13ce8a6` to `main` (auto-merges with 127).  
4. **Rebase/fix #129** onto that `main` — resolve CC page + `auraCapitalPaperIntelligence.ts` (Alpaca IEX primary wins over Stooq default; keep #128 daily-report fields).  
5. Merge **#129** only after conflict resolution + CI.  
6. Manual Deploy **the merge commit SHA** (tree must match intended #129-after-rebase). Rollback: Manual Deploy **`13e2644`**.

---

## Cloud Alpaca PAPER after a future authorized deploy

Save Only already staged `AURA_CAPITAL_BROKER_SANDBOX_KEY` / `_SECRET`. They load only after a **new process** of a SHA that includes #129.

| Action | Effect |
|--------|--------|
| Restart **`13e2644`** | May load keys into **old** code — **no** Alpaca paper client. Do not do this to “enable paper.” |
| Manual Deploy merge SHA **then** process start | Keys available to #129 probes (account/IEX). CC greens = **current process only**. |
| HQ placing Alpaca orders from TV HMAC | **Not implemented.** TV path remains sqlite paper engine. Founder round-trip was isolated `paper-api` only. |

Keep `AURA_CAPITAL_LIVE_TRADING_ENABLED=false`. Paper flags may stay on. No paid SIP. No Yahoo.

---

## Exact Founder actions (copy-paste)

**1. Auto-Deploy (hard gate)**  
Open: `https://dashboard.render.com/web/srv-d8ut5bg0697c73eu6v5g/settings`  
Confirm **Auto-Deploy = No / OFF**. If Yes or unclear, **stop**.

**2. Do not merge until (1) is OFF and #129 is rebased onto 127+128 with conflicts resolved.**

**3. When (and only when) you authorize merge+deploy, Manual Deploy the post-rebase merge commit SHA** (Tessa will print it after rebase — it does not exist now). Rollback: Manual Deploy commit `13e2644`. Do **not** deploy “latest main” if it drifted. Do **not** Save Environment. Do **not** set `NODE_TLS_REJECT_UNAUTHORIZED=0`. Do **not** set live trading true.

**4. Env flags (already intended; do not rotate secrets)**  
- Keep Save Only paper keys.  
- `AURA_CAPITAL_LIVE_TRADING_ENABLED` must stay **false**.  
- Paper module flags may stay **true**.  
- After Manual Deploy of the **new** SHA, the process restart that Render does as part of deploy is what loads keys. A Restart of **13e2644** is the wrong SHA.

**5. TV HMAC** remains a separate withheld gate (`paper_filled=0` on live HQ). Do not force alerts.
