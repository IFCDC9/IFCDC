"""Local AURA DJ Intelligence engine. Read-only on music files and the Serato database."""
from __future__ import annotations

import json
import re
import sqlite3
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

INDEX = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\library-index.json")
PENDING = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\pending-serato-import.json")
WATCH_STATE = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\download-watch-state.json")
CRATE_DIR = Path(r"C:\Users\ifcdc\Music\_Serato_\Subcrates")
CRATE_ARCHIVE = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\crates")
SERATO_DB = Path(r"C:\Users\ifcdc\AppData\Local\Serato\Library\master.sqlite")
OUT = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY")
PROTECTED_CRATES = {"PARTY.crate", "WARM UP.crate", "WARM UP%%Crate 1.crate"}

CAMELOT = {
    "g#m": "1A", "abm": "1A", "b": "1B",
    "ebm": "2A", "d#m": "2A", "f#": "2B", "gb": "2B",
    "bbm": "3A", "a#m": "3A", "db": "3B", "c#": "3B",
    "fm": "4A", "ab": "4B", "g#": "4B",
    "cm": "5A", "eb": "5B", "d#": "5B",
    "gm": "6A", "bb": "6B", "a#": "6B",
    "dm": "7A", "f": "7B",
    "am": "8A", "c": "8B",
    "em": "9A", "g": "9B",
    "bm": "10A", "d": "10B",
    "f#m": "11A", "gbm": "11A", "a": "11B",
    "c#m": "12A", "dbm": "12A", "e": "12B",
}

_LIBRARY: dict | None = None
_AUDIO: dict | None = None
AUDIO_ANALYSIS = OUT / "audio-analysis.json"
AUDIO_ANALYSIS_FULL = OUT / "audio-analysis-full.json"


def audio_overlay() -> dict:
    global _AUDIO
    if _AUDIO is not None:
        return _AUDIO
    merged = {}
    for source in (AUDIO_ANALYSIS, AUDIO_ANALYSIS_FULL):
        if not source.exists():
            continue
        rows = json.loads(source.read_text(encoding="utf-8")).get("tracks") or []
        for row in rows:
            if row.get("path"):
                merged[row["path"]] = row
    _AUDIO = merged
    return _AUDIO


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_bpm(value) -> float | None:
    if value is None:
        return None
    try:
        bpm = float(str(value).split()[0])
    except (TypeError, ValueError):
        return None
    if bpm <= 0 or bpm > 220:
        return None
    return bpm


def normalize_key(value) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    text = text.replace("minor", "m").replace("major", "")
    text = text.replace("min", "m").replace(" ", "")
    return text or None


def camelot(value) -> str | None:
    key = normalize_key(value)
    if not key:
        return None
    if re.fullmatch(r"\d{1,2}[ABab]", key):
        return key.upper()
    return CAMELOT.get(key.lower())


def harmonic_score(left, right) -> tuple[int, str]:
    a = camelot(left)
    b = camelot(right)
    if not a or not b:
        return 0, "key unavailable"
    if a == b:
        return 6, f"same key {a}"
    num_a, mode_a = int(a[:-1]), a[-1]
    num_b, mode_b = int(b[:-1]), b[-1]
    if num_a == num_b and mode_a != mode_b:
        return 5, f"relative major/minor {a} to {b}"
    delta = min((num_a - num_b) % 12, (num_b - num_a) % 12)
    if delta == 1 and mode_a == mode_b:
        return 4, f"adjacent Camelot {a} to {b}"
    return 0, f"distant keys {a} and {b}"


def serato_rel(full: str) -> str | None:
    text = str(full)
    if text.lower().startswith("c:\\projects\\"):
        return text[len("C:\\Projects\\") :].replace("\\", "/")
    if text.lower().startswith("c:\\"):
        return text[3:].replace("\\", "/")
    return None


def serato_lookup_keys(full: str) -> list[str]:
    keys = []
    rel = serato_rel(full)
    if rel:
        keys.append(rel.replace("\\", "/").lower())
    text = str(full).replace("\\", "/")
    marker = "/ifcdc_media-music/"
    lowered = text.lower()
    index = lowered.find(marker)
    if index >= 0:
        remainder = text[index + len(marker) :]
        keys.append(remainder.lower())
        keys.append(("ifcdc_media-music/" + remainder).lower())
    if lowered.startswith("c:/users/"):
        keys.append(text[3:].lower())
    unique = []
    for key in keys:
        if key and key not in unique:
            unique.append(key)
    return unique


def match_serato_asset(serato: dict, full: str) -> dict | None:
    hits = []
    for key in serato_lookup_keys(full):
        asset = serato.get(key)
        if asset and asset not in hits:
            hits.append(asset)
    if not hits:
        return None
    merged = dict(hits[0])
    for asset in hits:
        if asset.get("beatgridLocked"):
            merged["beatgridLocked"] = True
        if not merged.get("bpm") and asset.get("bpm"):
            merged["bpm"] = asset["bpm"]
        if not merged.get("key") and asset.get("key"):
            merged["key"] = asset["key"]
        if not merged.get("durationSec") and asset.get("durationSec"):
            merged["durationSec"] = asset["durationSec"]
        if not merged.get("genre") and asset.get("genre"):
            merged["genre"] = asset["genre"]
        if not merged.get("artist") and asset.get("artist"):
            merged["artist"] = asset["artist"]
        if not merged.get("title") and asset.get("title"):
            merged["title"] = asset["title"]
        if asset.get("corrupt"):
            merged["corrupt"] = True
            merged["corruptDescription"] = asset.get("corruptDescription")
    return merged


def resolve_serato_path(portable_id: str) -> Path | None:
    raw = str(portable_id or "").replace("/", "\\")
    if not raw:
        return None
    candidates = [
        Path(r"C:\Projects") / raw,
        Path(r"C:\Projects\IFCDC_MEDIA-MUSIC") / raw,
        Path(r"C:\Users\ifcdc\OneDrive\Desktop") / raw,
        Path("C:/") / raw,
        Path(raw),
    ]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return candidates[0]


def load_serato_assets() -> dict[str, dict]:
    if not SERATO_DB.exists():
        return {}
    con = sqlite3.connect(f"file:{SERATO_DB.as_posix()}?mode=ro", uri=True)
    rows = con.execute(
        """
        SELECT portable_id, file_name, artist, name, genre, bpm, key, length_sec,
               is_corrupt, corrupt_description, is_missing, is_beatgrid_locked, dj_play_count
        FROM asset
        """
    ).fetchall()
    con.close()
    assets = {}
    for row in rows:
        portable = str(row[0] or "")
        assets[portable.replace("\\", "/").lower()] = {
            "portableId": portable,
            "fileName": row[1],
            "artist": row[2],
            "title": row[3],
            "genre": row[4],
            "bpm": parse_bpm(row[5]),
            "key": normalize_key(row[6]),
            "durationSec": float(row[7]) if row[7] else None,
            "corrupt": bool(row[8]),
            "corruptDescription": row[9],
            "missing": bool(row[10]),
            "beatgridLocked": bool(row[11]),
            "playCount": row[12] or 0,
        }
    return assets


def load_library(force: bool = False) -> dict:
    global _LIBRARY
    if _LIBRARY is not None and not force:
        return _LIBRARY
    data = json.loads(INDEX.read_text(encoding="utf-8"))
    serato = load_serato_assets()
    tracks = []
    for raw in data.get("tracks", []):
        path = raw.get("path") or ""
        if Path(path).name.startswith("._"):
            continue
        rel = serato_rel(path)
        asset = match_serato_asset(serato, path)
        labels = [label for label in (raw.get("labels") or []) if label != "ifcdc_original"]
        blob = path.lower()
        if any(token in blob for token in ("kayy drizz", "mike gip", "ifcdc original")):
            labels.append("ifcdc_original")
        bpm = parse_bpm(raw.get("bpm")) or (asset or {}).get("bpm")
        if bpm is not None and bpm < 40:
            bpm = (asset or {}).get("bpm") if (asset or {}).get("bpm") and (asset or {}).get("bpm") >= 40 else None
        key = normalize_key(raw.get("key")) or (asset or {}).get("key")
        audio = audio_overlay().get(path) or {}
        resolved = audio.get("resolved") or {}
        if not bpm and resolved.get("bpmSource") == "waveform":
            bpm = parse_bpm(resolved.get("bpm"))
        if not key and resolved.get("keySource") == "waveform":
            key = normalize_key(resolved.get("key"))
        duration = (asset or {}).get("durationSec") or ((audio.get("analysis") or {}).get("probe") or {}).get("durationSec") or 210.0
        tracks.append(
            {
                "path": path,
                "seratoPath": rel,
                "artist": (raw.get("artist") or (asset or {}).get("artist") or "").strip() or None,
                "title": (raw.get("title") or (asset or {}).get("title") or Path(path).stem).strip(),
                "genre": (raw.get("genre") or (asset or {}).get("genre") or "").strip() or None,
                "year": raw.get("year"),
                "bpm": bpm,
                "key": key,
                "camelot": camelot(key),
                "durationSec": duration,
                "labels": labels,
                "mtime": raw.get("mtime"),
                "bytes": raw.get("bytes"),
                "corrupt": bool((asset or {}).get("corrupt")),
                "playCount": (asset or {}).get("playCount") or 0,
                "beatgridLocked": bool((asset or {}).get("beatgridLocked")),
            }
        )
    _LIBRARY = {"generatedAt": data.get("generatedAt"), "tracks": tracks, "serato": serato}
    return _LIBRARY


def decade_of(track: dict) -> str | None:
    for label in track.get("labels") or []:
        if label.startswith("decade:"):
            return label.split(":", 1)[1]
    year = str(track.get("year") or "")
    match = re.search(r"(19|20)\d{2}", year)
    if match:
        value = int(match.group(0))
        return f"{value // 10 * 10}s"
    return None


def is_clean(track: dict) -> bool:
    labels = set(track.get("labels") or [])
    blob = f"{track.get('title') or ''} {track.get('path') or ''}".lower()
    return "clean" in labels or "clean" in blob or "radio edit" in blob


def is_explicit(track: dict) -> bool:
    labels = set(track.get("labels") or [])
    blob = f"{track.get('title') or ''} {track.get('path') or ''}".lower()
    return "explicit" in labels or "dirty" in blob or "explicit" in blob


def genre_match(track: dict, wanted: str) -> bool:
    blob = " ".join(
        [
            str(track.get("genre") or ""),
            " ".join(track.get("labels") or []),
            str(track.get("path") or ""),
        ]
    ).lower()
    aliases = {
        "hip-hop": ["hip hop", "hip-hop", "hiphop", "rap"],
        "old-school": ["old school", "old-school", "oldschool", "throwback", "90s", "1990", "80s", "1980"],
        "r&b": ["r&b", "rnb", "r and b"],
        "reggae": ["reggae", "roots reggae", "dancehall reggae"],
        "house": ["house", "deep house", "garage"],
        "dancehall": ["dancehall", "bashment"],
        "dembow": ["dembow", "dembow"],
        "r&b": ["r&b", "rnb", "r and b", "rhythm and blues"],
    }
    if wanted == "house":
        genre = str(track.get("genre") or "").lower()
        path = str(track.get("path") or "").lower().replace("/", "\\")
        labels = " ".join(str(label) for label in (track.get("labels") or [])).lower()
        if "house of pain" in blob:
            return "house" in genre and "hip" not in genre
        if any(token in genre for token in ("house", "garage", "deep house")):
            return True
        return any(token in path or token in labels for token in ("\\house\\", "deep house", "funky house", "chicago house"))
    if wanted == "reggae":
        if any(token in blob for token in ("dancehall", "bashment", "dembow")) and "reggae" not in blob:
            return False
        return "reggae" in blob
    if wanted == "dancehall":
        return any(token in blob for token in ("dancehall", "bashment"))
    if wanted == "dembow":
        return "dembow" in blob
    needles = aliases.get(wanted, [wanted])
    return any(needle in blob for needle in needles)


def search_tracks(filters: dict, limit: int = 25) -> list[dict]:
    tracks = load_library()["tracks"]
    hits = []
    for track in tracks:
        if track.get("corrupt"):
            continue
        if filters.get("query"):
            blob = " ".join(str(track.get(k) or "") for k in ("artist", "title", "genre", "path", "bpm", "key")).lower()
            if filters["query"].lower() not in blob:
                continue
        if filters.get("artist") and filters["artist"].lower() not in f"{track.get('artist') or ''} {track['path']}".lower():
            continue
        if filters.get("genre") and not genre_match(track, filters["genre"]):
            continue
        if filters.get("clean") and not is_clean(track):
            continue
        if filters.get("explicit") and not is_explicit(track):
            continue
        if filters.get("originals") and "ifcdc_original" not in (track.get("labels") or []):
            continue
        if filters.get("decade") and decade_of(track) not in filters["decade"] and not genre_match(track, "old-school"):
            if filters.get("oldSchool"):
                decade = decade_of(track)
                if decade not in {"1970s", "1980s", "1990s"} and not genre_match(track, "old-school"):
                    continue
            elif decade_of(track) not in filters["decade"]:
                continue
        if filters.get("oldSchool"):
            decade = decade_of(track)
            if decade not in {"1970s", "1980s", "1990s"} and not genre_match(track, "old-school"):
                continue
        bpm = track.get("bpm")
        if filters.get("bpmMin") is not None and (bpm is None or bpm < filters["bpmMin"]):
            continue
        if filters.get("bpmMax") is not None and (bpm is None or bpm > filters["bpmMax"]):
            continue
        if filters.get("key") and normalize_key(track.get("key") or "") != normalize_key(filters["key"]):
            continue
        hits.append(track)
        if len(hits) >= max(limit, 0) and not filters.get("collectAll"):
            break
    return hits


def energy_target(progress: float, occasion: str) -> float:
    if occasion == "warmup":
        return 88 + progress * 10
    if occasion == "peak":
        return 100 + progress * 18
    return 90 + (18 * progress if progress < 0.7 else 18 * (1.15 - progress))


def build_set(options: dict) -> dict:
    minutes = float(options.get("minutes") or 120)
    occasion = options.get("occasion") or "party"
    clean = options.get("clean", True)
    filters = {
        "genre": options.get("genre"),
        "oldSchool": options.get("oldSchool"),
        "originals": options.get("originals"),
        "clean": clean,
        "bpmMin": options.get("bpmMin"),
        "bpmMax": options.get("bpmMax"),
        "collectAll": True,
    }
    pool = search_tracks(filters, limit=5000)
    if clean:
        pool = [track for track in pool if not is_explicit(track) or is_clean(track)]
    pool = [track for track in pool if track.get("bpm")]
    pool.sort(key=lambda track: (track.get("playCount") or 0, track.get("title") or ""), reverse=True)
    selected = []
    used_paths = set()
    recent_artists: list[str] = []
    total = 0.0
    target = minutes * 60
    current = None
    while pool and total < target and len(selected) < 80:
        progress = 0 if target == 0 else total / target
        target_bpm = energy_target(progress, occasion)
        best = None
        best_score = -1e9
        best_reason = ""
        for track in pool:
            if track["path"] in used_paths:
                continue
            artist = (track.get("artist") or Path(track["path"]).stem).lower()
            if artist in recent_artists[-4:]:
                continue
            bpm = track["bpm"]
            score = 10 - abs(bpm - target_bpm) / 4
            reasons = [f"BPM {bpm:.0f} fits the {occasion} energy target near {target_bpm:.0f}"]
            if current:
                bpm_delta = abs(bpm - current["bpm"])
                if bpm_delta <= 3:
                    score += 6
                    reasons.append(f"BPM stays within {bpm_delta:.0f} of the previous track")
                elif bpm_delta <= 6:
                    score += 3
                    reasons.append(f"BPM moves {bpm_delta:.0f} from the previous track")
                else:
                    score -= bpm_delta / 3
                harm, harm_reason = harmonic_score(current.get("key"), track.get("key"))
                score += harm
                reasons.append(harm_reason)
            if is_clean(track):
                score += 1
                reasons.append("clean version preferred")
            if track.get("genre"):
                reasons.append(f"genre {track['genre']}")
            if score > best_score:
                best = track
                best_score = score
                best_reason = "; ".join(reasons)
        if not best:
            break
        selected.append({**public_track(best), "why": best_reason})
        used_paths.add(best["path"])
        recent_artists.append((best.get("artist") or Path(best["path"]).stem).lower())
        total += float(best.get("durationSec") or 210)
        current = best
        pool = [track for track in pool if track["path"] not in used_paths]
    return {
        "title": options.get("title") or "AURA DJ set",
        "minutesRequested": minutes,
        "minutesPrepared": round(total / 60, 1),
        "trackCount": len(selected),
        "occasion": occasion,
        "cleanPreferred": clean,
        "tracks": selected,
        "explanation": (
            f"Prepared {len(selected)} tracks for about {round(total / 60, 1)} minutes. "
            "Selection used genre and decade filters, BPM flow, Camelot key compatibility, "
            "clean preference, and artist spacing."
        ),
    }


def public_track(track: dict) -> dict:
    return {
        "artist": track.get("artist"),
        "title": track.get("title"),
        "genre": track.get("genre"),
        "bpm": track.get("bpm"),
        "key": track.get("key"),
        "camelot": track.get("camelot"),
        "durationSec": track.get("durationSec"),
        "path": track.get("path"),
        "seratoPath": track.get("seratoPath"),
        "labels": track.get("labels") or [],
    }


def recommend_next(current_path: str | None = None, clean: bool = True) -> dict:
    library = load_library()["tracks"]
    current = None
    if current_path:
        current = next((track for track in library if track["path"] == current_path), None)
    if current is None:
        return {"ok": False, "error": "current_track_required", "spoken": "Tell me the current track."}
    options = {
        "minutes": 8,
        "clean": clean,
        "genre": "hip-hop" if genre_match(current, "hip-hop") else None,
        "title": "Next compatible track",
    }
    built = build_set(options)
    nxt = next((track for track in built["tracks"] if track["path"] != current["path"]), None)
    return {"ok": True, "current": public_track(current), "next": nxt, "explanation": (nxt or {}).get("why")}


def latest_downloads(limit: int = 20) -> dict:
    pending = {"items": []}
    if PENDING.exists():
        pending = json.loads(PENDING.read_text(encoding="utf-8"))
    downloads = []
    root = Path(r"C:\Users\ifcdc\Downloads")
    audio_ext = {".mp3", ".wav", ".flac", ".aiff", ".aif", ".m4a", ".aac", ".ogg", ".wma"}
    if root.exists():
        for path in root.rglob("*"):
            if not path.is_file() or path.suffix.lower() not in audio_ext:
                continue
            parts = {part.lower() for part in path.parts}
            if path.name.startswith("._") or "pro_tools_25.12.0_win" in parts:
                continue
            stat = path.stat()
            downloads.append({"path": str(path), "bytes": stat.st_size, "mtime": stat.st_mtime})
    downloads.sort(key=lambda item: item["mtime"], reverse=True)
    watch = {}
    if WATCH_STATE.exists():
        watch = json.loads(WATCH_STATE.read_text(encoding="utf-8"))
    return {
        "pending": pending.get("items") or [],
        "downloads": downloads[:limit],
        "watchUpdatedAt": watch.get("updatedAt"),
    }


def u16(text: str) -> bytes:
    return text.encode("utf-16-be")


def chunk(tag: bytes, payload: bytes) -> bytes:
    return tag + len(payload).to_bytes(4, "big") + payload


def write_crate(name: str, tracks: list[dict]) -> dict:
    safe = "".join(ch if ch not in '<>:"/\\|?*' else "-" for ch in name).strip()
    filename = safe + ".crate"
    if filename in PROTECTED_CRATES:
        return {"ok": False, "error": "protected_crate"}
    paths = []
    for track in tracks:
        rel = track.get("seratoPath") or serato_rel(track.get("path") or "")
        if rel:
            paths.append(rel)
    header = chunk(b"vrsn", u16("1.0/Serato ScratchLive Crate"))
    columns = b"".join(
        chunk(b"ovct", chunk(b"tvcn", u16(col)) + chunk(b"tvcw", width))
        for col, width in (("song", b"250"), ("artist", b"250"), ("bpm", b"30"), ("key", b"30"))
    )
    body = b"".join(chunk(b"otrk", chunk(b"ptrk", u16(path))) for path in paths)
    payload = header + columns + body
    CRATE_ARCHIVE.mkdir(parents=True, exist_ok=True)
    archive = CRATE_ARCHIVE / filename
    archive.write_bytes(payload)
    target = CRATE_DIR / filename
    temporary = CRATE_DIR / f".{safe}.crate.tmp"

    def commit(destination: Path) -> None:
        temporary.write_bytes(payload)
        temporary.replace(destination)

    try:
        commit(target)
        return {
            "ok": True,
            "crate": str(target),
            "archive": str(archive),
            "tracks": len(paths),
            "databaseEdited": False,
        }
    except OSError as error:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        alternate = CRATE_DIR / f"{safe} {stamp}.crate"
        try:
            commit(alternate)
        except OSError as alt_error:
            if temporary.exists():
                try:
                    temporary.unlink()
                except OSError:
                    pass
            return {
                "ok": False,
                "error": f"{type(error).__name__}: {error}; alternate: {type(alt_error).__name__}: {alt_error}",
                "archive": str(archive),
                "tracks": len(paths),
                "databaseEdited": False,
            }
        return {
            "ok": True,
            "crate": str(alternate),
            "archive": str(archive),
            "tracks": len(paths),
            "databaseEdited": False,
            "note": "The existing crate file was locked, so a new crate was written.",
        }


def restore_exported_crates() -> dict:
    CRATE_ARCHIVE.mkdir(parents=True, exist_ok=True)
    restored = []
    for archive in sorted(CRATE_ARCHIVE.glob("AURA DJ*.crate")):
        target = CRATE_DIR / archive.name
        payload = archive.read_bytes()
        if target.exists() and target.read_bytes() == payload:
            continue
        temporary = CRATE_DIR / f".{archive.stem}.crate.tmp"
        try:
            temporary.write_bytes(payload)
            temporary.replace(target)
            restored.append(str(target))
        except OSError:
            if temporary.exists():
                try:
                    temporary.unlink()
                except OSError:
                    pass
    return {"ok": True, "restored": restored, "databaseEdited": False}


def inspect_header(path: Path) -> dict:
    try:
        with path.open("rb") as handle:
            data = handle.read(16)
        size = path.stat().st_size
    except OSError as error:
        return {"readable": False, "error": str(error)}
    kind = "unknown"
    if data.startswith(b"ID3"):
        kind = "id3"
    elif len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0:
        kind = "mpeg-frame"
    elif data.startswith(b"RIFF"):
        kind = "riff"
    elif data.startswith(b"fLaC"):
        kind = "flac"
    elif data[4:8] == b"ftyp":
        kind = "mp4"
    return {"readable": True, "bytesRead": len(data), "header": kind, "empty": size == 0}


def library_health() -> dict:
    library = load_library()
    serato = library["serato"]
    serato_paths = set(serato)
    matched = set()
    unmatched_index = 0
    for track in library["tracks"]:
        keys = serato_lookup_keys(track.get("path") or "")
        hit = next((key for key in keys if key in serato_paths), None)
        if hit:
            matched.add(hit)
        else:
            unmatched_index += 1
    sidecar_corrupt = 0
    real_corrupt = []
    for asset in serato.values():
        if not asset.get("corrupt"):
            continue
        name = str(asset.get("fileName") or "")
        if name.startswith("._"):
            sidecar_corrupt += 1
            continue
        resolved = resolve_serato_path(asset.get("portableId") or "")
        header = inspect_header(resolved) if resolved and resolved.exists() else {"readable": False, "exists": False}
        real_corrupt.append(
            {
                "fileName": name,
                "portableId": asset.get("portableId"),
                "description": asset.get("corruptDescription"),
                "resolvedPath": str(resolved) if resolved else None,
                "exists": bool(resolved and resolved.exists()),
                "bytes": resolved.stat().st_size if resolved and resolved.exists() else None,
                "header": header,
            }
        )
    missing_artist = sum(1 for track in library["tracks"] if not track.get("artist"))
    missing_bpm = sum(1 for track in library["tracks"] if not track.get("bpm"))
    missing_key = sum(1 for track in library["tracks"] if not track.get("key"))
    return {
        "generatedAt": utc_now(),
        "resolverVersion": 2,
        "indexedTracks": len(library["tracks"]),
        "seratoAssets": len(serato),
        "matchedAssets": len(matched),
        "indexedOnly": unmatched_index,
        "seratoOnly": len(serato_paths - matched),
        "lockedBeatgridsMatched": sum(1 for track in library["tracks"] if track.get("beatgridLocked")),
        "seratoMissing": sum(1 for asset in serato.values() if asset.get("missing")),
        "seratoCorrupt": sum(1 for asset in serato.values() if asset.get("corrupt")),
        "corruptSidecars": sidecar_corrupt,
        "corruptRealFiles": len(real_corrupt),
        "corruptInspected": real_corrupt[:25],
        "lockedBeatgrids": sum(1 for asset in serato.values() if asset.get("beatgridLocked")),
        "missingArtist": missing_artist,
        "missingBpm": missing_bpm,
        "missingKey": missing_key,
        "deleted": False,
    }


def library_stats() -> dict:
    tracks = load_library()["tracks"]
    genres = Counter((track.get("genre") or "Untagged") for track in tracks)
    decades = Counter(decade_of(track) or "Unknown" for track in tracks)
    return {
        "tracks": len(tracks),
        "withBpm": sum(1 for track in tracks if track.get("bpm")),
        "withKey": sum(1 for track in tracks if track.get("key")),
        "clean": sum(1 for track in tracks if is_clean(track)),
        "explicit": sum(1 for track in tracks if is_explicit(track)),
        "originals": sum(
            1
            for track in tracks
            if any(token in track["path"].lower() for token in ("kayy drizz", "mike gip", "ifcdc original"))
        ),
        "topGenres": genres.most_common(8),
        "decades": decades.most_common(),
    }


def parse_command(text: str) -> dict:
    raw = (text or "").strip()
    lowered = raw.lower()
    lowered = re.sub(r"^aura[, ]+", "", lowered).strip(" .")
    if "latest" in lowered and "download" in lowered:
        return {"intent": "downloads"}
    if "ifcdc original" in lowered or "originals playlist" in lowered:
        return {"intent": "originals"}
    if "next compatible" in lowered or "recommend the next" in lowered:
        return {"intent": "next"}
    bpm = re.search(r"between\s+(\d+)\s+and\s+(\d+)\s*bpm", lowered)
    if bpm or ("bpm" in lowered and "find" in lowered):
        return {
            "intent": "search",
            "bpmMin": float(bpm.group(1)) if bpm else None,
            "bpmMax": float(bpm.group(2)) if bpm else None,
            "query": None,
        }
    if "clean" in lowered and ("hip-hop" in lowered or "hip hop" in lowered):
        return {"intent": "search", "genre": "hip-hop", "clean": True}
    if "two-hour" in lowered or "two hour" in lowered or "2-hour" in lowered or "2 hour" in lowered:
        return {
            "intent": "set",
            "minutes": 120,
            "oldSchool": "old-school" in lowered or "old school" in lowered,
            "genre": "hip-hop" if "hip" in lowered else None,
            "occasion": "party",
            "clean": "explicit" not in lowered,
            "title": "AURA two-hour set",
        }
    if lowered.startswith("find ") or lowered.startswith("search "):
        return {"intent": "search", "query": re.sub(r"^(find|search)\s+", "", lowered)}
    if "prepare" in lowered and "playlist" in lowered:
        return {"intent": "set", "minutes": 60, "title": "AURA playlist", "clean": True}
    return {"intent": "search", "query": lowered}


def run_command(text: str) -> dict:
    from adaptive import run_adaptive

    return run_adaptive(text)
