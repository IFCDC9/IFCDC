"""Local music discovery, download preparation, and acquisition requests. No purchases or downloads."""
from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from engine import genre_match, inspect_header, latest_downloads, load_library
from mood import classify_track

OUT = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY")
REQUESTS = OUT / "acquisition-requests.json"
PREP = OUT / "download-prep.json"

TARGET_GENRES = ("hip-hop", "r&b", "reggae", "house", "dancehall", "dembow")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def library_gaps() -> dict:
    tracks = load_library()["tracks"]
    counts = {genre: sum(1 for track in tracks if genre_match(track, genre)) for genre in TARGET_GENRES}
    decades = Counter()
    for track in tracks:
        for label in track.get("labels") or []:
            if str(label).startswith("decade:"):
                decades[str(label).split(":", 1)[1]] += 1
    missing = []
    if counts["house"] < 80:
        missing.append({"need": "house", "reason": "House coverage is thin for dance-floor continuity.", "count": counts["house"]})
    if counts["r&b"] < 400:
        missing.append({"need": "r&b", "reason": "More verified R&B would support romantic and closing sets.", "count": counts["r&b"]})
    if decades.get("2020s", 0) < 400:
        missing.append({"need": "contemporary 2020s", "reason": "Contemporary coverage is limited versus older decades.", "count": decades.get("2020s", 0)})
    return {"genreCounts": counts, "decades": dict(decades), "missing": missing}


def prepare_downloads() -> dict:
    latest = latest_downloads()
    prepared = []
    for item in latest.get("downloads") or []:
        path = Path(item["path"])
        header = inspect_header(path) if path.exists() else {"readable": False}
        fake = {
            "path": str(path),
            "title": path.stem,
            "artist": None,
            "genre": None,
            "bpm": None,
            "key": None,
            "labels": [],
        }
        mood = classify_track(fake)
        prepared.append(
            {
                "path": str(path),
                "bytes": item.get("bytes"),
                "header": header.get("header"),
                "readable": bool(header.get("readable")),
                "mood": mood["mood"],
                "uncertain": ["bpm", "key", "genre"],
                "seratoReady": False,
                "note": "Prepared for Founder review. Not imported into Serato.",
            }
        )
    payload = {"generatedAt": utc_now(), "downloads": prepared, "moved": False, "imported": False}
    PREP.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def acquisition_requests() -> dict:
    gaps = library_gaps()
    requests = []
    for item in gaps["missing"]:
        requests.append(
            {
                "title": f"Acquire authorized {item['need']} tracks",
                "reason": item["reason"],
                "libraryCount": item["count"],
                "status": "awaiting_founder_approval",
                "purchase": False,
                "download": False,
            }
        )
    payload = {
        "generatedAt": utc_now(),
        "requests": requests,
        "unauthorizedDownloads": False,
        "purchases": False,
        "gaps": gaps,
    }
    REQUESTS.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload
