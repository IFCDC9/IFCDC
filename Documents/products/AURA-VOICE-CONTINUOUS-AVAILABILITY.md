# AURA Voice — continuous availability and performance

**Date:** 21 Dec 2026  
**Status:** Isolated Dell recovery and listening samples prepared. Production deployment is not approved.  
**Primary profile:** AURA 2.0 `9e87ec7a-a5c7-43c8-9b6c-af57a55899ec`  
**CPU fallback:** `127.0.0.1:17493`  
**Isolated XPU review backend:** `127.0.0.1:17494`  
**Founder listening page:** `http://127.0.0.1:8766/`

## Why CPU Voicebox stopped

Two separate events occurred.

1. At 11:39 AM ET, Voicebox was shut down on purpose so unauthorized engine downloads could be stopped. That recovery restored loopback health.
2. By 11:52 AM ET, `voicebox-server` was gone and port 17493 was closed, while the Voicebox desktop windows were still open. Windows recorded no Voicebox crash dump and no resource-exhaustion event. The machine was under heavy memory pressure from Qwen CPU and Qwen XPU together, with free RAM near 1.4 GB. The earlier recovery path ran only at Windows logon, so the outage stayed in place until a manual restart.

The server process is launched with `--parent-pid`. Desktop windows remaining open did not keep the API alive.

## Recovery now in place

- `script/aura-voice-recover.ps1` restores loopback Voicebox, reloads Qwen 1.7B and Whisper Base, and restarts the Dell worker
- `script/aura-voice-monitor.ps1` checks health every 30 seconds
- Windows Startup now runs recover and the monitor
- Scheduled-task registration was denied by Windows permissions, so Startup plus the monitor are the active reboot path
- A live Dell reboot was not performed, because it would interrupt local HQ and the Capital observation loop

Measured recovery test: the Voicebox server processes were stopped, the monitor detected the outage, Voicebox returned to healthy in 55 seconds, Qwen 1.7B reloaded, and AURA 2.0 speech completed in 54.38 seconds with a 5.84 second clip.

## LuxTTS evaluation

The existing LuxTTS download is complete: 1126 MB, verified file list present, Voicebox reports downloaded. Load took 7.04 seconds and started no additional downloads.

| Engine | Generation | Clip | Whisper Base |
|---|---|---|---|
| Qwen 1.7B XPU | 30.15 s | 4.88 s | Complete phrase |
| Qwen 1.7B CPU | 45.21 s | 5.28 s | Complete phrase |
| LuxTTS CPU | 5.21 s | 2.88 s | Truncated: `this is all your voice system is ready for testing.` |

LuxTTS is faster and is not usable for AURA 2.0. The original profile was preserved and Qwen 1.7B was restored afterward.

## Incomplete download storage

These files remain on disk. Nothing was deleted.

| Cache | Size | State |
|---|---|---|
| Chatterbox | 767.4 MB | Incomplete |
| Chatterbox Turbo | 987.0 MB | Incomplete |
| TADA 1B | 250.0 MB | Incomplete |
| TADA 3B ML | 0 MB | Marker only |
| Incomplete total | 2004.4 MB | Held pending Founder direction |
| LuxTTS | 1126 MB | Complete, not adopted |
| Whisper Tiny | 148.2 MB | Present after the earlier LuxTTS load |

## Listening samples

Founder playback is available on the Dell at [http://127.0.0.1:8766/](http://127.0.0.1:8766/). All three samples played in the browser. The Founder later approved the second sample as AURA's official voice identity. Production deployment remains unauthorized.

## Preserved controls

- CPU Voicebox and isolated XPU remain loopback-only
- HQ worker still targets CPU Voicebox 17493
- Unauthenticated HQ voice status returned 401
- Voice service tests 9/9 passed
- Capital observation loop remained one process
- No additional downloads, purchases, file deletions, or production deployment
