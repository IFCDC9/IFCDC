# PR #109 reconciliation onto `origin/main` `bd8e4b8`

**Audience:** Founder / KeeKee STAGE 5 workstream B  
**Branch:** `hq/marketing-pr109-recon-bd8e4b8` (isolated; review only)  
**Preferred keyless Google candidate:** PR [#109](https://github.com/IFCDC9/IFCDC/pull/109) SHA `7c52c59ff8b7a638b93e6e2ab2bd21ef64ac32f5`  
**Base:** `origin/main` `bd8e4b8f58cf5ae90f05faab7ee9bc6fcd080491`  

**Do not merge. Do not deploy. Do not enable flags. No spend. No keys. No production overwrite. No backup upload.**

Original #109 branch `hq/aura-google-sa-auth` stays at `7c52c59`. This recon **does not rewrite** that branch.

---

## Conflict summary

GitHub marked #109 `CONFLICTING` vs `main`. Merge-tree vs `bd8e4b8` had **one** content conflict:

| Path | Resolution |
|---|---|
| `script/hq-intellectual-property.test.ts` | Keep **main**: source assertion that `daysUntil < 0` still returns early in `intellectualPropertyEngine.ts`. #109 only dropped those two lines; `freezeNowIso` is already on both. |

No conflict on `.github/workflows/ci.yml`. **All main CI jobs are kept**, including Off-server backup recovery tests (`npm run test:hq-offserver-backup`) that #109 lacked because it branched before PR #112/#113.

`package.json` keeps `test:hq-offserver-backup` from main (would have been dropped if #109 were merged as-is).

---

## Diff vs certified/tested SHA `7c52c59`

**Zero diff** (bit-identical) for the Google keyless candidate:

- `server/hq/googleMarketingAuth.ts`
- `server/hq/marketingSeoEngine.ts`
- `shared/marketingSeoConnection.ts`
- `script/hq-marketing-seo-command-center.test.ts`
- `client/src/pages/hq/MarketingSeoCommandCenterPage.tsx`
- Marketing SEO product docs that shipped on #109

**Incoming from `bd8e4b8` only** (not part of #109 Google work):

- `.github/workflows/ci.yml` — Off-server backup recovery job
- `package.json` — `test:hq-offserver-backup`
- `server/hq/hqBackupService.ts`, backup tests, `HQ-BACKUP-RECOVERY.md` — v2 namespace / fingerprint / upload gate from main
- IP desk test: two-line production-skip assertion from main
- This recon note

---

## Safeguards (unchanged / from main)

- `HQ_MARKETING_SEO_ENABLED` remains default **false** (commented in `.env.example`; not on Render blueprint)
- `AURA_EXECUTIVE_TASKS_ENABLED=false` on Render blueprint
- `IFCDC_DB_BACKUP_UPLOAD_ENABLED` stays **unset** — no backup upload
- Exec engine files are main’s; this branch does not carry or enable PR #93/#110/#111

**Do not push frozen:** #93, #107, #110, #111.

---

## Recertification

- **No new Google HTTP 200 recertification required** for the keyless GSC/GA4 candidate: auth engine, connection model, and marketing test suite are identical to `7c52c59`.
- **No new 72h AT-30 soak** from this recon (does not change executive executors).
- **Founder review still required** before any merge/deploy. Isolated CI ≠ production certification. Do not set flags. Do not generate JSON keys.

---

## Untouched

| Ref | SHA |
|---|---|
| PR #109 `hq/aura-google-sa-auth` | `7c52c59ff8b7a638b93e6e2ab2bd21ef64ac32f5` |
| PR #107 `hq/marketing-seo-gsc-ga4-auth` | `01bbe7fff6decbe7589429fc13f007844dd197a1` |
| PR #93 `hq/aura-executive-genuine-execution` | `e74a980df3a8f69c2282c331fa434b38f59adc81` |
| PR #110 `hq/aura-executive-pr93-ci-reconcile` | `bf7b71e71be01427f354ae1beb8005af30eafae5` |
| PR #111 `docs/at30-id-level-restore-validation` | `382093d6c0ac6b0448dbe626651d7a507f6d09a6` |
