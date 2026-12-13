# AURA Capital — TradingView trusted ingress (implementation plan only)

**Status:** DOCUMENT ONLY. Do **not** purchase Cloudflare/Render products, do **not** deploy ingress, do **not** paste a webhook URL into production TradingView, do **not** enable Capital flags, do **not** create credentials, do **not** merge.

**Date:** 2026-12-11  
**Prepared by:** Tessa  
**Authorization:** Founder/KeeKee independent review of PR #119 — merge withheld.

## Existing infrastructure (reuse only)

| Piece | Already in use | Role for Capital |
|-------|----------------|------------------|
| HQ Express | `ifcdc-hq` on Render (`ifcdc-hq-wst6.onrender.com`), public `https://ifcdc.org` | HMAC verification + paper engine. Path already implemented: `/api/hq/webhooks/tradingview/capital-engine` |
| Render blueprint | `render.yaml` with **`autoDeploy: false`** | Must stay false. No Render env changes, no webhook secret in this plan. |
| Cloudflare | DNS/edge for `ifcdc.org`; R2 already used for **HQ/AT-30** off-server backups | Edge TLS / optional mTLS in front of Render. **Do not** put Capital paper sqlite on AT-30 R2 backup paths. |
| HQ HMAC contract | `signTrustedIngress`, `X-IFCDC-Capital-Signature`, optional `X-IFCDC-Capital-Ingress` | Ingress must HMAC-sign the **unmodified raw body** after cert success. Passphrase is never HMAC. |

No new `@ifcdc/*` package, no new microservice, no new top-level folder, no extra spend.

## Why ingress is required

Native TradingView alerts **cannot** set HMAC headers. Direct TradingView → HQ with JSON passphrase is rejected (`passphrase_insufficient_hmac_required`). HQ fail-closes without `AURA_CAPITAL_WEBHOOK_SECRET` (≥32 chars) and while `AURA_CAPITAL_ENABLED` is false (production **503** `module_disabled`).

## Target architecture (not deployed)

```
TradingView alert
    → existing ifcdc.org hostname (Cloudflare edge already in front of Render HQ)
    → optional Cloudflare mTLS / client-certificate check (only if already on the current plan; do not buy)
    → signer that does NOT re-serialize JSON:
         X-IFCDC-Capital-Signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>
         optional X-IFCDC-Capital-Ingress: sha256=<hex(HMAC_SHA256(secret, "ingress|" + raw_body))>
    → Render origin POST /api/hq/webhooks/tradingview/capital-engine
    → HQ: HMAC over original raw body → 202 queue (when flags on; currently 503)
```

Origin remains the existing Render HQ service. Do not add a second public webhook host.

## Phased work (Founder-gated; none of this is authorized now)

1. **Inventory only (no purchase):** Confirm whether the current Cloudflare zone already includes mTLS or a Worker. If a paid add-on would be required, **stop** — this plan does not authorize spend.
2. **Signer design:** If a Worker (or equivalent reverse-proxy signer) already exists on the zone, it must pass the request body through unchanged and attach the two headers above. Secret stays in existing secret storage (Render env / Cloudflare secret) — **do not create** a new webhook secret in this PR.
3. **Non-production proof:** Isolated HMAC tests already cover signature, ingress proof, passphrase rejection, 32 KiB bound. Do not point TradingView production alerts at HQ.
4. **Founder enablement (future, explicit):** Only after merge authorization, Render env review, and a Founder order: set flags still default false until a separate written enablement. Live brokerage remains unconditionally hard-blocked.

## Explicit non-goals

- No production webhook paste into TradingView
- No Cloudflare/Render checkout or plan upgrade
- No Worker/mTLS deploy in this change
- No mixing Capital paper sqlite (`aura_capital_paper.sqlite`) with AT-30 v2 HQ backups (`ifcdc.db` / `hq-db-backup`)
- No live trades, no brokerage credentials

## Isolated paper E2E (existing HQ/ifcdc.org/Render/Cloudflare only)

**Do not enable flags. Do not paste the webhook into live TradingView.**

1. Local only: `IFCDC_DATA_DIR` temp directory; `npm run aura:capital-test` (HMAC-signed simulated SPY 1h buy + flatten sell; shutdown latch; recovery set of both sqlite files).
2. Production remains flags-off: Founder-only Command Center **200** read-only (`moduleEnabled: false`, `hardBlock: true`). Webhook without flags stays **503** `module_disabled`.
3. Cloudflare: reuse existing `ifcdc.org` edge TLS. **Inventory only** after Founder dash login — Workers / mTLS / Transform Rules. No purchase. No Worker deploy in this plan. Do not store Capital sqlite on AT-30 R2 (`ifcdc-hq-db-backups`).
4. HMAC secret: Founder may add `AURA_CAPITAL_WEBHOOK_SECRET` later (≥32 chars) on **existing** Render `ifcdc-hq`. Secret alone does not enable ingest.
5. Future isolated proof (still not live TV): a throwaway HMAC client against a **non-production** HQ process, or a Founder-authorized staging host on the same codebase. Production `https://ifcdc.org/api/hq/webhooks/tradingview/capital-engine` stays unused.

## Cloudflare inventory (2026-12-11)

Browser dash was a **login wall** (`dash.cloudflare.com/login`, redirect toward the existing R2 bucket `ifcdc-hq-db-backups`). **Unknown** whether the zone already has mTLS or a Worker.

Repo/docs already say: Cloudflare DNS/edge for `ifcdc.org`; R2 for HQ/AT-30 off-server backups; HQ HMAC in-process (`X-IFCDC-Capital-Signature`). No Cloudflare Worker source in this repo for TradingView ingress. Live HQ responses include `server: cloudflare`.

## Verdict

Ingress is **viable on existing HQ + ifcdc.org + Render** once a signer can attach HMAC after cert success. It is **not implemented and not deployed**. Production Capital flags stay **FALSE**.
