# AURA Official Voice — production pilot checklist

**Date:** 21 Dec 2026  
**Status:** Pull request for Founder review. Do not merge or deploy without separate Founder authorization.  
**Official identity:** AURA 2.0 `9e87ec7a-a5c7-43c8-9b6c-af57a55899ec`  
**Official engine:** Qwen3-TTS-12Hz-1.7B-Base on Intel Arc 140V XPU  
**CPU fallback:** Voicebox Qwen 1.7B on `127.0.0.1:17493`

## What this pilot includes

- Approved XPU voice with CPU fallback
- Authenticated HQ bridge; HQ never publishes Voicebox
- Dell outbound worker
- Automatic Dell recovery and health monitor
- Asynchronous spoken conversation, executive briefings, status reports, and notifications
- Founder-only access
- `AURA_VOICE_SERVICE_ENABLED` disabled by default
- Founder listening approval required before speech jobs are created
- Worker heartbeats continue during speech synthesis
- Bounded queues, audio size limits, memory protection, and server-side WAV validation

## Before any production change

1. Founder reviews and, separately, authorizes merge.
2. Founder separately authorizes production deployment.
3. Record the current production HQ commit and health.
4. Confirm Capital Engine safeguards remain unchanged, including `LIVE_TRADING_HARD_BLOCK`.
5. Confirm Beauty checkout remains closed.
6. Confirm Voicebox and the XPU backend stay loopback-only on the Dell.
7. Place `AURA_VOICE_WORKER_TOKEN` only in the private Dell environment and the production HQ secret store. Never commit it.
8. Leave production `AURA_VOICE_SERVICE_ENABLED=false` for the first smoke check.

## First production smoke check, only after deployment authorization

1. Confirm unauthenticated `/api/hq/aura/voicebox/*` routes return 401.
2. Confirm a non-Founder session cannot use spoken routes.
3. Confirm production HQ does not host or start Voicebox.
4. Confirm HQ written replies, notifications, and Capital paper controls still work.
5. Point the Dell worker at the approved HQ URL over outbound HTTPS only.
6. Enable `AURA_VOICE_SERVICE_ENABLED` only after Founder approval of that switch.
7. Verify asynchronous spoken conversation, briefing, status report, and notification on Dell, then Mac, iPhone, and Android.
8. Keep autoplay of private briefings off.

## Rollback

1. Set production `AURA_VOICE_SERVICE_ENABLED=false`.
2. Stop the Dell voice worker.
3. Leave Voicebox installed, loopback-only, and on AURA 2.0.
4. Redeploy the previously recorded production HQ commit if the voice routes themselves must be removed.

## Held separately

Real-time latency optimization continues outside this pilot. The two-second first-audio target is not required for this review. Streaming synthesis remains unavailable.
