# AURA Voice — official identity

**Date:** 21 Dec 2026  
**Status:** Founder listening approval recorded on the Dell. Production deployment is not authorized.  
**Official identity:** AURA 2.0  
**Profile ID:** `9e87ec7a-a5c7-43c8-9b6c-af57a55899ec`  
**Official engine:** Qwen3-TTS-12Hz-1.7B-Base  
**Official backend:** Intel Arc 140V XPU, loopback `127.0.0.1:17494`  
**CPU fallback:** Voicebox Qwen 1.7B, loopback `127.0.0.1:17493`

## Founder approval

The Founder approved the second sample on the Dell listening page at [http://127.0.0.1:8766/](http://127.0.0.1:8766/).

That sample is `qwen-xpu.wav`:

| Characteristic | Approved value |
|---|---|
| Engine | Qwen3-TTS-12Hz-1.7B-Base |
| Backend | Intel Arc 140V XPU |
| Profile | AURA 2.0 `9e87ec7a-a5c7-43c8-9b6c-af57a55899ec` |
| Phrase | Good morning, Mr. Fahreal. This is AURA. Your voice system is ready for testing. |
| Duration | 4.88 s |
| Format | 24 kHz, mono, 16-bit WAV |
| Bytes | 234284 |
| SHA-256 | `A80BF820B40DDBC6E5B52C62FE4E9E94E16DAF078337A139CAD374D80B0C27F9` |

The exact approved WAV is preserved at `Documents\AURA-voice-preservation\AURA-official-voice-identity-qwen-xpu.wav`. The listening copy and the official copy have the same hash. The original AURA 2.0 reference recording remains unchanged, SHA-256 `E4E13752C0898A78E4218E107025817B388F9E7A0A66943CE3FE5B7A2BBE6715`.

## Official designation

AURA's official voice identity is the approved XPU sample of profile AURA 2.0. Local HQ now reports:

- `listeningApproved: true` on the Dell
- official engine Qwen3-TTS-12Hz-1.7B-Base
- official backend `xpu`
- `productionDeployed: false`
- `publicVoicebox: false`

The Dell worker prefers the healthy XPU backend and falls back to CPU Voicebox if XPU is unavailable. Both backends stay on loopback. CPU Voicebox and the installed Voicebox application were not replaced.

## Future engine match rule

A later engine may be adopted only when it matches this approved sample:

- same AURA 2.0 profile ID
- complete certification phrase
- not truncated
- Founder approved
- 24 kHz
- mono

LuxTTS remains unadopted. Its earlier clip was 2.88 seconds and Whisper Base heard a truncated phrase.

## Performance path that keeps the approved voice

The official engine stays Qwen 1.7B on the isolated XPU backend. CPU Voicebox remains the fallback. Progressive playback of completed WAV files remains in place. Streaming synthesis is still unavailable. The two-second first-audio target is not yet met.

A same-day verification clip used the official profile on XPU:

| Check | Result |
|---|---|
| Generation | 31.39 s |
| Clip | 5.84 s, 24 kHz mono 16-bit |
| Whisper Base | Complete phrase: `Good morning Mr. Farrell. This is Aura. Your voice system is ready for testing.` |

New generations keep the approved engine, profile, and format. They are not required to be byte-identical to the approved WAV.

## Secure integration prepared

Authorized applications use authenticated HQ routes. They do not call Voicebox or the XPU backend directly.

| Surface | Path |
|---|---|
| IFCDC HQ | authenticated `/api/hq/aura/voicebox/*` |
| AURA Command Center | HQ speech client |
| AURA Notifications | HQ speech client |
| AURA Executive Chat | HQ speech client |
| Dell, Mac, iPhone, Android | HQ session playback |

Unauthenticated local HQ `/status` and `/settings` returned 401. Worker heartbeat succeeded with `voiceboxPublic: false`. Production HQ was not changed.

## Verification

- Approved WAV hash matched on the listening copy and the official copy
- CPU Voicebox healthy, Qwen 1.7B loaded, one AURA 2.0 profile
- XPU healthy, same profile ID, loopback only
- Listening page played the approved 4.864 second sample
- Voice service tests 10/10 passed
- Recovery static checks passed
- Capital observation loop remained one process
- No additional downloads, purchases, file deletions, or production deployment

## Evening recheck, 21 Dec 2026, 7:00 PM ET

The official identity remained in place. Approved hashes, 24 kHz mono format, profile ID, loopback binds, local HQ 200, and unauthenticated voice status 401 all matched the morning record. XPU generated the certification phrase again in 31.55 seconds as a 5.68 second 24 kHz mono clip. Whisper Base heard the complete phrase. Production HQ voice status returned 404, so production was still undeployed.

## Still requiring separate Founder authorization

Production deployment, production `AURA_VOICE_SERVICE_ENABLED`, public Voicebox exposure, hardware purchases, and adoption of any unmatched engine.
