# AURA Voice Service — production deployment and rollback plan

**Date:** 21 Dec 2026  
**Status:** Pilot pull request prepared for Founder review. Production has not been changed.  
**Current production HQ:** `https://ifcdc.org` and `https://ifcdc-hq-wst6.onrender.com`

## Preconditions before any production change

1. Founder listening approval of AURA 2.0 speech. Recorded on the Dell for the approved XPU sample. Production still requires item 2.
2. Separate Founder deployment approval.
3. Confirm Voicebox remains loopback-only on the Dell.
4. Confirm the Dell worker token exists only in a private Dell environment file.
5. Keep `AURA_VOICE_SERVICE_ENABLED` false in production until the approval in item 2.
6. Keep live trading, Beauty checkout, and existing HQ security controls unchanged.

## Deployment sequence, only after Founder approval

1. Record the current production HQ commit and health.
2. Deploy the HQ voice routes, shared settings, and authenticated playback client.
3. Leave production `AURA_VOICE_SERVICE_ENABLED=false` for the first production smoke check.
4. Confirm unauthenticated `/api/hq/aura/voicebox/*` routes return 401.
5. Confirm production HQ cannot reach Dell Voicebox and that Voicebox is not published.
6. Point the Dell worker at the approved HQ URL over outbound HTTPS only.
7. Enable `AURA_VOICE_SERVICE_ENABLED` in production only after Founder approval of that switch.
8. Verify asynchronous spoken conversation, briefing, notification, and status report through an authenticated Founder session on Dell, then Mac, iPhone, and Android.
9. Keep autoplay of private briefings off.

## Rollback sequence

1. Set production `AURA_VOICE_SERVICE_ENABLED=false`.
2. Stop the Dell voice worker.
3. Leave Voicebox installed, loopback-only, and on the preserved AURA 2.0 profile.
4. Redeploy the previously recorded production HQ commit if the voice routes themselves must be removed.
5. Confirm HQ written replies, notifications, and existing security controls still work.
6. Confirm Voicebox is still bound to `127.0.0.1:17493` only.

## Out of scope until later approval

- Replacing the working Voicebox install with an Intel XPU or DirectML source build
- Downloading LuxTTS, Chatterbox, Chatterbox Turbo, or TADA
- Publishing Voicebox
- Hardware purchases
- Production flag changes
