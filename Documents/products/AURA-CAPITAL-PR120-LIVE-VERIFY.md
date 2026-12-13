# AURA Capital — PR #120 live verification (Tessa)

**Date:** 2026-12-11  
**Deployed SHA:** `a072087` (`main`, merge of PR #120)  
**Built at (Render):** `2026-12-12T03:25:22.771Z`  
**Authorization:** Founder confirmed deploy. **No** production Capital activation, brokerage, credentials, real trades, purchases, or further deploy.

All three Capital flags remain **false** in live Command Center and must stay false on Render.

## Operational verification

| Check | Observed | Notes |
|-------|----------|--------|
| `GET https://ifcdc.org/api/health` | **200** `status: healthy`, `ready: true`, `commit: a072087`, `branch: main` | Matches Founder-confirmed SHA. Do not claim a different SHA. |
| HQ health `GET /api/hq/health` | **200** `status: healthy`, phase `6C` | Existing HQ service healthy. |
| AURA executive tasks | `enabled: false`, `hourlyEnabled: false`, `productionReady: false` | Flags `AURA_EXECUTIVE_TASKS_ENABLED` / `AURA_EXECUTIVE_HOURLY_ENABLED` off. |
| AURA AI | Founder session `GET /api/hq/aura/status` **200**; `auraCore: true`; production path `hq_in_process_openai`; model `gpt-4o-mini`; OpenAI configured on `/api/health` | Legacy `:4101` sidecar not required. |
| HQ off-server backup upload | Founder session `GET /api/hq/security/backup/health` **200**; `status: warning`; R2 bucket `ifcdc-hq-db-backups` (AT-30 / `ifcdc.db` only) | Latest recorded off-server objects dated **2026-10-19**. Integrity on those objects: `ok`. Full application recovery **not** verified. **Capital sqlite is not on this path** (`CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED` frozen false). |
| Marketing & SEO | Founder preview **200**; `HQ_MARKETING_SEO_ENABLED` **false**; GSC/GA4 **not** authenticated-sync verified; `autoPublish: false`; no paid SEO SaaS | Rankings remain Unknown. |
| Capital Command Center | Founder session `GET /api/hq/aura/capital/command-center` **200** | `moduleEnabled: false`, `dashboardReadOnly: true`, `paperTrading.enabled: false`, `liveTrading.enabled: false`, `hardBlock: true`, `secretConfigured: false`, monitor `running: false` / `process: ifcdc-hq`. |
| Unauthenticated Capital CC | **401** | Expected. |
| Capital flags on `/api/health` | **Not exposed** | Confirmed only via Command Center (Founder). |
| Independent HQ process | Live `monitor.architecture`: in-process HQ Express, not a microservice; init skipped while module flag false | Monitor ticks `0` because flags off. |
| Founder-only notifications | Code: `founderOnlyNotifications: true`; `defaultCapitalNotify` emails Founder only via `sendHqNotification`; gated by `AURA_CAPITAL_ENABLED` | Live: no Capital notify traffic while module disabled. |
| Cloudflare dash | **Login wall** | Redirect to R2 bucket login; Founder session not present. **Unknown** whether zone already has mTLS or a Worker. |
| Nonprofit segregation | Live snapshot: `AURA_CAPITAL_PAPER` / `FOUNDER_PERSONAL_PAPER_TRADING`; `mixesNonprofitFunds: false` | Unchanged. |

## Gap vs independent review (not in `a072087`)

`a072087` already: atomic-ish no-overwrite for paper dest existence; paper identity; refuse production/existing/aliases; paper integrity + accounting; `IFCDC_DATA_DIR` paths; independent `aura_capital_shutdown.sqlite` latch.

**Missing on `a072087`:** recovery set did **not** back up/restore the shutdown sqlite alongside paper.

Follow-up (this branch, **do not merge/deploy**): `backupCapitalRecoverySet` / `restoreCapitalRecoverySet` preserve **both** Capital SQLite files from Render `IFCDC_DATA_DIR`, require a complete validated paper **and** shutdown set, refuse partial restore from becoming operational, and keep the emergency latch if restore is incomplete. `CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED` frozen false — no AT-30 R2 PUT. Reconciled onto `origin/main` after PR **#122** backup reliability (`c2ea223` / live `5e82b09` identical trees). Full production DR remains **UNCERTIFIED**. Tests: `npm run aura:capital-test` plus HQ backup / executive / Grant Center regressions.

## Founder configuration steps (flags stay false)

Do **not** enable Capital. Do **not** paste a webhook into production TradingView. Do **not** buy Cloudflare/Render products.

1. **Render (ifcdc-hq)** — leave unset or explicitly `false`:
   - `AURA_CAPITAL_ENABLED=false`
   - `AURA_CAPITAL_PAPER_TRADING_ENABLED=false`
   - `AURA_CAPITAL_LIVE_TRADING_ENABLED=false`
   - Do **not** turn on a Capital Render upload flag (none exists; upload is frozen false in code).
2. **HMAC secret** — optional, Founder-later only: `AURA_CAPITAL_WEBHOOK_SECRET` (≥32 chars) in Render env. Live Command Center currently `secretConfigured: false` (fail-closed). Setting the secret does **not** enable ingest while the module flag is false.
3. **Cloudflare (existing only)** — DNS/edge already fronts `ifcdc.org` (`server: cloudflare` on HQ). R2 is already used for **HQ/AT-30** `ifcdc-hq-db-backups`. After a Founder Cloudflare login, inventory only: Workers, mTLS, Transform Rules on `ifcdc.org`. If a paid add-on would be required, **stop**. Do not point Capital sqlite at the AT-30 R2 bucket.
4. **HMAC signer (future, not now)** — only if a Worker (or equivalent) **already** exists on the current plan: pass the **unmodified raw body**, attach `X-IFCDC-Capital-Signature: sha256=<hex>` and optional `X-IFCDC-Capital-Ingress`. Native TradingView cannot set HMAC headers.

## Isolated E2E paper plan (not live)

See `AURA-CAPITAL-TRADINGVIEW-INGRESS-PLAN.md` § Isolated paper E2E. Summary: local `IFCDC_DATA_DIR` temp + `npm run aura:capital-test`; HMAC-signed simulated buy/sell only. Never enable production flags. Never paste the proposed URL (`…/api/hq/webhooks/tradingview/capital-engine`) into TradingView.

## Unknowns

- Cloudflare zone: mTLS / Worker / HMAC signer present? **Unknown** (dash login wall).
- TradingView 2FA / alert webhook field: **Unknown** (HQ does not log into TradingView).
- Render dashboard env panel: not opened this pass (GitHub/Render login tabs were on GitHub OAuth / Render login). Live Command Center is the evidence that Capital flags are off.
- Non-Founder **403** on Capital APIs: not live-probed (would require a non-Founder session).
- HQ backup: off-server full application recovery still **not** verified; last R2 objects from 2026-10-19.
- Email delivery provider: health reports Postmark configured; `actualDeliveryProvider: UNVERIFIED`.
- Grant Center QA: `pass: 1` after deploy (status `pass`); not a Capital test.
