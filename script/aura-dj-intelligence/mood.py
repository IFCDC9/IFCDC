"""Local mood classification from metadata and optional WAV analysis."""
from __future__ import annotations

import json
import wave
from pathlib import Path

CACHE = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\mood-index.json")

MOODS = (
    "relaxed",
    "romantic",
    "grown and sexy",
    "party",
    "high energy",
    "old school",
    "inspirational",
    "dancehall",
    "smooth r&b",
    "closing session",
)

MOOD_ENERGY = {
    "relaxed": 28,
    "romantic": 34,
    "grown and sexy": 42,
    "smooth r&b": 46,
    "closing session": 32,
    "old school": 58,
    "inspirational": 50,
    "party": 74,
    "dancehall": 78,
    "high energy": 88,
}

KEYWORDS = {
    "relaxed": ("chill", "relax", "lounge", "mellow", "ambient"),
    "romantic": ("love", "romance", "romantic", "baby", "heart", "forever"),
    "grown and sexy": ("sexy", "grown", "quiet storm", "slow jam"),
    "party": ("party", "club", "turn up", "dance"),
    "high energy": ("turn up", "banger", "hype", "festival"),
    "old school": ("old school", "throwback", "classic", "90s", "80s"),
    "inspirational": ("gospel", "inspire", "faith", "hope", "rise", "bless"),
    "dancehall": ("dancehall", "bashment", "reggae", "riddim"),
    "smooth r&b": ("r&b", "rnb", "soul"),
    "closing session": ("closing", "last dance", "goodbye", "home"),
}


def _blob(track: dict) -> str:
    return " ".join(
        [
            str(track.get("artist") or ""),
            str(track.get("title") or ""),
            str(track.get("genre") or ""),
            str(track.get("path") or ""),
            " ".join(track.get("labels") or []),
        ]
    ).lower()


def wav_energy(path: str) -> float | None:
    file_path = Path(path)
    if file_path.suffix.lower() not in {".wav", ".wave"} or not file_path.exists():
        return None
    try:
        with wave.open(str(file_path), "rb") as handle:
            frames = min(handle.getnframes(), handle.getframerate() * 2)
            raw = handle.readframes(frames)
            width = handle.getsampwidth()
    except (wave.Error, OSError):
        return None
    if not raw or width not in {1, 2}:
        return None
    total = 0
    count = 0
    step = width
    limit = min(len(raw) - step, 80000)
    for index in range(0, max(limit, 0), step * 8):
        if width == 1:
            sample = raw[index] - 128
        else:
            sample = int.from_bytes(raw[index : index + 2], "little", signed=True)
        total += abs(sample)
        count += 1
    if not count:
        return None
    peak = 128 if width == 1 else 32768
    return round(min(100.0, (total / count) / peak * 140), 1)


def classify_track(track: dict) -> dict:
    blob = _blob(track)
    bpm = track.get("bpm")
    decade = None
    for label in track.get("labels") or []:
        if str(label).startswith("decade:"):
            decade = str(label).split(":", 1)[1]
    scores = {mood: 0.0 for mood in MOODS}
    if bpm:
        if bpm < 90:
            scores["relaxed"] += 3
            scores["romantic"] += 2
            scores["closing session"] += 2
        elif bpm < 105:
            scores["smooth r&b"] += 3
            scores["grown and sexy"] += 2
        elif bpm < 120:
            scores["party"] += 2
            scores["old school"] += 1
        else:
            scores["high energy"] += 3
            scores["party"] += 2
            scores["dancehall"] += 1
    if any(token in blob for token in ("r&b", "rnb", "soul")):
        scores["smooth r&b"] += 4
        scores["grown and sexy"] += 3
        scores["romantic"] += 2
    if any(token in blob for token in ("hip hop", "hip-hop", "rap")):
        scores["party"] += 2
        scores["old school"] += 1
    if any(token in blob for token in ("dancehall", "reggae", "bashment")):
        scores["dancehall"] += 6
    if any(token in blob for token in ("gospel", "inspir")):
        scores["inspirational"] += 6
    if decade in {"1970s", "1980s", "1990s"}:
        scores["old school"] += 4
    for mood, words in KEYWORDS.items():
        if any(word in blob for word in words):
            scores[mood] += 3
    key = str(track.get("key") or "").lower()
    if key.endswith("m"):
        scores["romantic"] += 1
        scores["smooth r&b"] += 1
    audio = wav_energy(track.get("path") or "")
    if audio is not None:
        if audio < 25:
            scores["relaxed"] += 2
            scores["closing session"] += 1
        elif audio > 55:
            scores["high energy"] += 2
            scores["party"] += 1
    ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    mood = ranked[0][0] if ranked[0][1] > 0 else "party"
    energy = MOOD_ENERGY[mood]
    if bpm:
        energy = round((energy * 0.6) + (min(bpm, 160) / 160 * 100 * 0.4), 1)
    if audio is not None:
        energy = round((energy * 0.75) + (audio * 0.25), 1)
    return {
        "mood": mood,
        "energy": energy,
        "scores": {name: round(value, 1) for name, value in ranked[:4]},
        "audioEnergy": audio,
        "source": "metadata+wav" if audio is not None else "metadata",
    }


def load_cache() -> dict:
    if CACHE.exists():
        return json.loads(CACHE.read_text(encoding="utf-8"))
    return {}


def save_cache(cache: dict) -> None:
    CACHE.write_text(json.dumps(cache), encoding="utf-8")


def classify_cached(track: dict, cache: dict | None = None) -> dict:
    store = cache if cache is not None else load_cache()
    key = track.get("path") or ""
    if key in store:
        return store[key]
    result = classify_track(track)
    store[key] = result
    return result
