# AURA DJ Intelligence mobile production release packet

Founder deployment authorization is required. Auto-Deploy stays disabled. This packet does not certify untested physical-device or NS7III live functions as operational.

## Release scope

- Founder-only Headquarters page `/hq/aura-dj-intelligence`
- Authenticated HQ routes `/api/hq/aura/dj`
- Dell outbound worker `script/aura-dj-worker.mjs`
- Dell loopback music runtime under `script/aura-dj-intelligence`
- Session and preference snapshots, health, offline status, and recovery
- AURA 2.0 speech returned through HQ
- Push-to-talk microphone cleanup, Safari and Chrome recording formats, and recording, upload, and queue limits
- Dell transcribe decodes those mobile recordings to WAV before AURA 2.0 speech recognition
- Distinct disabled-service and offline-worker status

## Production configuration requirements

Headquarters, after Founder authorization only:

- Keep `autoDeploy: false`
- Set `AURA_DJ_WORKER_TOKEN` to a new private worker secret
- Set `AURA_DJ_SERVICE_ENABLED=true` only when the Founder authorizes enablement
- Do not publish Voicebox or port 8770
- Do not change public website routes

Dell workstation:

- Keep `.env.aura-dj.local` gitignored
- Set `AURA_DJ_HQ_URL=https://ifcdc.org`
- Set `AURA_DJ_LOOPBACK_URL=http://127.0.0.1:8770`
- Use the same worker token as Headquarters
- Keep Voicebox on `127.0.0.1:17494` XPU with CPU fallback `127.0.0.1:17493`
- Keep official AURA 2.0 profile
- Start `npm run aura:dj-worker` on the Dell only

Capital:

- Leave paper trading, `LIVE_TRADING_HARD_BLOCK`, and the existing paper loop unchanged
- Do not enable live brokerage

## Held until after authorized deployment

- Physical testing on iPhone, Samsung Android, iPad, MacBook, and Dell
- Live NS7III audio and playback certification

Local browser emulation, isolated Founder API checks, and regression tests are release evidence only. They are not physical-device or live-hardware certification.

## Rollback

1. Leave Auto-Deploy off.
2. If deployment is later authorized and must be reversed, Manual Deploy the previous production commit `a81354b`.
3. Set `AURA_DJ_SERVICE_ENABLED=false`.
4. Stop the Dell DJ worker.
5. Confirm Voicebox and `127.0.0.1:8770` remain loopback-only.
6. Confirm Capital paper safeguards remain in place.
