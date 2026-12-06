# Voicebox sklearn freeze — durable product note (AT-30 gated)

**Author:** Tessa (IFCDC HQ)  
**Date:** 2026-12-04  
**Host:** Founder MacBook Pro Intel `x86_64` (macOS 15.8)  
**Priority:** AT-30 certification first — this note is documentation only  
**Live app:** Voicebox **v0.5.0** at `/Applications/Voicebox.app` — **not replaced**

## Explicit non-actions (this session)

| Action | Status |
|---|---|
| Voicebox extraction / PyInstaller MEI extract | **Not run** |
| Isolated `voicebox-server` on **18493** / any second server | **Not started** (18493 not listening) |
| Replace live `Voicebox.app` or bounce live **17493** | **Not done** (17493 still the live listener) |
| Copy sklearn into live `/tmp/_MEI*` as production repair | **Not done** (MEI overlay is diagnostic only) |
| PyInstaller freeze / `--collect-all` rebuild | **Not run** (resource-intensive; disk insufficient) |
| Delete files, merge, deploy HQ, spend money, system Python, disable security | **Not done** |
| Interrupt AT-30 soak | **Not done** |

## AT-30 soak observation (read-only)

Recorded runner: `script/hq-aura-executive-soak.ts --run-72h`  
Evidence dir: `Documents/products/at30-soak-e74a980/`  
Recorded soak pid **39736**, caffeinate pid **39746** (from `LIVE-PID.txt` / `LIVE-CAFFEINATE-PID.txt`).  
`AT30-STATUS.txt` and `at30-72h/status.txt` still say **IN PROGRESS**.  
Window: started `2026-12-02T13:48:48Z`, expected complete **`2026-12-05T13:48:48Z`**.

**Process check 2026-12-04:** pid 39736 and 39746 were **not in the process table**. Tessa did **not** restart soak (would compete with a 2.6 Gi boot-disk remainder and is out of scope). Founder should treat AT-30 as **not certifiable from this note** and inspect soak logs separately after the window.

---

## 1. Read-only disk audit (nothing deleted)

Boot APFS data volume is effectively **full**.

| Filesystem | Size | Used | Avail | Capacity |
|---|---|---|---|---|
| `/` (system snapshot) | 466 Gi | 10 Gi | **2.6 Gi** | 81% |
| `/System/Volumes/Data` (user data) | 466 Gi | **440 Gi** | **2.6 Gi** | **100%** |
| `/Volumes/IFCDC` (external) | 931 Gi | 455 Gi | **477 Gi** | 49% |

Time Machine **local snapshots:** none listed (`tmutil listlocalsnapshots /`).

### Top recovery *candidates* (Founder authorization required — **not deleted**)

Sizes are `du -sh` at audit time. **SAFE** here means “not live Voicebox, not soak evidence, not Hugging Face voice models, not the v0.5.0 rollback tree.” Still review before delete.

| Candidate | Size | Why it is a candidate | Risk if deleted without review |
|---|---|---|---|
| Cursor `state.vscdb` | **32 G** | `~/Library/Application Support/Cursor/User/globalStorage/state.vscdb` | Cursor chat/state history; app may rebuild a smaller DB |
| Cursor `state.vscdb.backup` | **1.8 G** | Same folder | Older Cursor state backup |
| Cursor ShipIt cache | **2.8 G** | `~/Library/Caches/com.todesktop.230313mzl4w4u92.ShipIt` | Cursor updater cache |
| Cursor snapshots/logs/partitions | ~1.7 G combined | `~/Library/Application Support/Cursor/{snapshots,logs,Partitions}` | Agent/debug artifacts |
| Xcode CoreSimulator | **7.2 G** | `~/Library/Developer/CoreSimulator` | iOS simulators (not AT-30 / Voicebox) |
| Chrome Application Support | **5.8 G** | `~/Library/Application Support/Google/Chrome` | Browser profile; **not** “empty cache only” |
| Google cache | **3.0 G** | `~/Library/Caches/Google` | Browser caches |
| Downloads installers (examples) | **~15 G** folder | Ableton 1.9 G, duplicate MPC zips ~1.8 G, VS Code apps ~1.3 G, Docker.dmg 629 M, **keep** Voicebox dmgs until repair done | Re-downloadable installers vs unique HQ restore folders |
| IFCDC `.worktrees/` | **4.8 G** | 32 worktrees; six of them ~700 M each (`node_modules`) | Only prune **merged/abandoned** worktrees after `git worktree list` |
| Hidden `Apps/.hq-*` worktrees | **~4 G+** | Duplicate `node_modules` (mac-bridge, lockfile-bufferutil, grant-pdf, grant-center-tabs, grant-eligibility) | Confirm unused before prune |
| Docker container data | **823 M** | `~/Library/Containers/com.docker.docker` | Images/volumes if Docker Desktop unused |
| Live Voicebox MEI extract | **745 M** | `/var/folders/.../T/_MEI0RsObZ` | **Do not delete while 17493 is up** — this is the running onefile extract |
| Voicebox isolated-repair tree | **45 M** | `~/Backups/Voicebox-isolated-repair-20261204` | Diagnostic overlay; keep until persistent rebuild |
| **Voicebox v0.5.0 backup** | **7.3 G** | `~/Backups/Voicebox-v0.5.0-20261204-055840` | **Do not delete** — rollback tree (6.7 G is HF model copies) |
| Hugging Face hub (live) | **6.7 G** | `~/.cache/huggingface` | **Do not delete** — Voicebox models (Qwen 4.2 G, LuxTTS 1.1 G, …) |

**Do not treat as recovery:** live `/Applications/Voicebox.app` (575 M), 7 voice profiles, Cloudflare tunnel files, Aura proxy, AT-30 evidence under `Documents/products/at30-soak-*`, soak `ifcdc.db` copies.

**Recommended Founder-authorized order after AT-30 (still not executed):**

1. Cursor `state.vscdb` / `.backup` (largest single win; quit Cursor first; expect a smaller DB to recreate).
2. Re-downloadable `~/Downloads` dmgs/zips **except** `Voicebox_0.5.0_*.dmg` and `ifcdc-hq-restore-prep` until Founder says otherwise.
3. CoreSimulator if iOS sim is unused.
4. Cursor ShipIt + Google caches.
5. Merged IFCDC git worktrees / stale `Apps/.hq-*` `node_modules` (after listing).
6. Docker prune **only** if no needed containers.

A freeze or second Voicebox extract is **unsafe at 2.6 Gi free**. Gate all Voicebox rebuilds on Founder confirmation of **sufficient disk** (multiple tens of Gi recommended).

---

## 2. Backup + rollback (preserved, not overwritten)

**Path:** `/Users/fahrealallah/Backups/Voicebox-v0.5.0-20261204-055840/`  
**Size:** 7.3 G  
**`ROLLBACK.sh`:** present, executable (`sha256 4de87880e0cabbf5776e3e0d7f274bead4110f7cf9300defb90e0ed8a1545eea`)

### `ROLLBACK.sh` behavior (summary)

Does **not** modify system Python. Copies with `ditto`:

- `Voicebox.app` → `/Applications/Voicebox.app`
- Application Support / Caches for `sh.voicebox.app`
- `ifcdc-aura-voice` Application Support
- Cloudflare `ifcdc-aura-voicebox.yml` + tunnel JSON
- `Documents/ifcdc-aura-voice-samples`
- Hugging Face voice-model snapshots (Kokoro, Qwen3-TTS, whisper-base/tiny, LuxTTS, tada-codec)
- LaunchAgents plists (does **not** unload LaunchAgents unless Founder later extends the script)

Echoes that Voicebox UI/server should be stopped for a clean restore and that Aura soak should be paused by Founder first.

### Manifest (untouched)

`Voicebox.app`, `Application-Support-sh.voicebox.app`, `Caches-sh.voicebox.app`, `Application-Support-ifcdc-aura-voice`, `Documents-ifcdc-aura-voice-samples`, `huggingface-hub-voice-models`, `cloudflared`, `LaunchAgents`, `MANIFEST.txt`, `INTEGRITY.txt`, `ROLLBACK.sh`.

`INTEGRITY.txt` records live vs backup SHA-256 **MATCH** for `voicebox-server`, `Info.plist`, `voicebox.db`, tunnel yml, proxy cjs; **7 profiles** live and backup.

**This session did not overwrite the backup.**

---

## 3. Missing sklearn / joblib / threadpoolctl (live freeze)

### Live MEI is hollow

Live onefile extract (process-owned, listed only):

`/var/folders/r6/nfny86vn3yg_w2f0h_090z840000gn/T/_MEI0RsObZ` — **745 M** total.

| Check | Live MEI | Diagnostic overlay (`~/Backups/Voicebox-isolated-repair-20261204/sklearn_overlay`) |
|---|---|---|
| `sklearn/` regular files | **0** (directories only; empty `__check_build/`) | **956** files |
| `sklearn.__check_build._check_build` | **missing** (clone error: `No module named sklearn.__check_build._check_build`) | `_check_build.cpython-312-darwin.so` present — **Mach-O 64-bit bundle x86_64** (not an arch mismatch) |
| `joblib/` | **absent** | present (plus `joblib-1.5.3.dist-info`) |
| `threadpoolctl` | **absent** | `threadpoolctl.py` + `threadpoolctl-3.7.0.dist-info` in overlay only |

v0.5.0 `build_binary.py` freeze is CPU `--onefile` **without** `--collect-all sklearn` / `joblib` / `threadpoolctl`. A **fresh** extract of the same binary can unpack sklearn (including `_check_build.cpython-312-darwin.so` x86_64); the **long-lived live MEI** used by pid 2003 is hollow. Even a good extract of this freeze still **lacks** bundled `joblib` / `threadpoolctl` as first-class collected packages.

**MEI overlay is DIAGNOSTIC NOT production.** Copying files into `/tmp/_MEI*` or `_MEI0RsObZ`:

- dies on process restart (new MEI directory)
- can race the live 17493 extract
- does not fix the onefile blob
- is not an App Store / HQ-persistent artifact

---

## 4. Persistent repair design (survives restarts)

**Official approach (Founder-authorized, post AT-30, after disk recovery):**

Rebuild or replace `voicebox-server` with PyInstaller collection flags:

```text
--collect-all sklearn
--copy-metadata scikit-learn
--collect-all joblib
--copy-metadata joblib
--collect-all threadpoolctl
--copy-metadata threadpoolctl
--hidden-import sklearn
--hidden-import sklearn.__check_build
--hidden-import sklearn.__check_build._check_build
```

Companion spec (not executed): `Documents/products/voicebox-intel-sklearn.spec`.

**Alternative:** Official **Voicebox 0.7.0 Intel** (`x86_64`) **if verified** (same 7 profiles, models, Cloudflare, Aura proxy 401-auth, no ARM binary on this Mac).

**Not production:** overlay into live MEI; isolated 18493 experiments; system Python `pip install sklearn`.

**Preserve always:** 7 profiles, HF models, Cloudflare tunnel files, security posture, Aura proxy (17494 / `aura-voice.ifcdcbarbersapp.com` **401-auth required**).

Rollback remains `~/Backups/Voicebox-v0.5.0-20261204-055840/ROLLBACK.sh` until the new binary is proven.

Freeze is **resource-intensive**. Do not run it while Data volume is at **2.6 Gi free** or while AT-30 evidence collection could be disturbed.

---

## 5–8. Gated post-AT-30 isolated tests (NOT completed now)

Port **18493**, second `voicebox-server`, audio/TTS/playback, and restart-survival tests are **GATED**. Run only when **all** of:

1. AT-30 soak has **concluded** (Founder confirms window + evidence), **and**
2. Founder confirms **sufficient disk**, **and**
3. Founder **authorizes** isolated 18493 work.

Until then: **do not** start 18493, **do not** extract, **do not** replace live 0.5.0.

### Checklist (after gates)

- [ ] Audio validation on isolated 18493 (not live 17493)
- [ ] Authorized clone of founder samples only (no new collection without Founder)
- [ ] TTS generation on isolated server
- [ ] Playback verification
- [ ] Aura proxy **17494** and HQ remote (`aura-voice.ifcdcbarbersapp.com`) still **401 without auth**
- [ ] Restart survival of the **persistent rebuilt binary** (not MEI overlay) — quit/relaunch must still import `sklearn.__check_build._check_build`, `joblib`, `threadpoolctl`
- [ ] Live 17493 untouched unless Founder explicitly promotes the new binary
- [ ] 7 profiles, models, Cloudflare, security unchanged

---

## Live process snapshot (untouched)

- `voicebox-server` listening **17493** only (pids 1314/2003 + resource_tracker 74400)
- **18493** not listening
- Profiles: **7** under `~/Library/Application Support/sh.voicebox.app/profiles`

## Related local trees (not deleted)

- Diagnostic: `~/Backups/Voicebox-isolated-repair-20261204/` (sklearn overlay, wheels, notes)
- Installers in Downloads: `Voicebox_0.5.0_x64.dmg` (keep for Intel) vs `Voicebox_0.5.0_aarch64.dmg` (not for this Mac)
