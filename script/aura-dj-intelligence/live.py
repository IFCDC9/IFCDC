"""Read-only Serato live context. Does not control decks, mixer, or playback."""
from __future__ import annotations

import json
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path

SERATO_DB = Path(r"C:\Users\ifcdc\AppData\Local\Serato\Library\master.sqlite")
AUDIO_ANALYSIS = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\audio-analysis-full.json")
STALE_GRACE_SEC = 45
_DURATION_CACHE: dict[str, float] | None = None


def _duration_lookup() -> dict[str, float]:
    global _DURATION_CACHE
    if _DURATION_CACHE is not None:
        return _DURATION_CACHE
    cache: dict[str, float] = {}
    con = _connect()
    if con is not None:
        try:
            for portable, length_sec, length_ms, file_name in con.execute(
                "SELECT portable_id, length_sec, length_ms, file_name FROM asset"
            ):
                duration = float(length_sec) if length_sec else (float(length_ms) / 1000.0 if length_ms else None)
                if not duration:
                    continue
                if portable:
                    cache[str(portable).replace("\\", "/").lower()] = duration
                if file_name:
                    cache[str(file_name).lower()] = duration
        finally:
            con.close()
    if AUDIO_ANALYSIS.exists():
        for row in json.loads(AUDIO_ANALYSIS.read_text(encoding="utf-8")).get("tracks") or []:
            duration = ((row.get("analysis") or {}).get("probe") or {}).get("durationSec")
            path = str(row.get("path") or "")
            if duration and path:
                cache[Path(path).name.lower()] = float(duration)
    _DURATION_CACHE = cache
    return cache


def _resolve_duration(row_duration, portable_id: str | None) -> float | None:
    if row_duration:
        return float(row_duration)
    lookup = _duration_lookup()
    portable = str(portable_id or "").replace("\\", "/").lower()
    if portable in lookup:
        return lookup[portable]
    return lookup.get(Path(portable).name.lower())


def _iso(value) -> str | None:
    if value in (None, "", -1, 0):
        return None
    try:
        return datetime.fromtimestamp(int(value), timezone.utc).isoformat()
    except (TypeError, ValueError, OSError):
        return None


def _connect():
    if not SERATO_DB.exists():
        return None
    return sqlite3.connect(f"file:{SERATO_DB.as_posix()}?mode=ro", uri=True)


def read_live_context() -> dict:
    payload = {
        "ok": True,
        "verified": False,
        "available": False,
        "readOnly": True,
        "playbackControl": False,
        "inactiveDeckLoad": False,
        "requestCurrentTrack": True,
        "reason": "serato_history_unavailable",
        "sessionOpen": False,
        "decks": [],
        "current": None,
        "lastPlayed": None,
        "playbackStatus": "unknown",
    }
    con = _connect()
    if con is None:
        return payload
    try:
        session = con.execute(
            "SELECT id, start_time, end_time, name FROM history_session ORDER BY id DESC LIMIT 1"
        ).fetchone()
        rows = con.execute(
            """
            SELECT id, session_id, deck, artist, name, bpm, key, genre, start_time, end_time,
                   played, device, portable_id, length_sec
            FROM history_entry
            ORDER BY id DESC
            LIMIT 12
            """
        ).fetchall()
    finally:
        con.close()

    now = time.time()
    session_open = bool(session and session[2] in (None, -1, 0))
    payload["sessionOpen"] = session_open
    payload["sessionId"] = session[0] if session else None
    payload["sessionName"] = session[3] if session else None

    decks = []
    last_played = None
    current_session_id = session[0] if session else None
    for row in rows:
        item = {
            "historyId": row[0],
            "sessionId": row[1],
            "deck": str(row[2] or ""),
            "artist": row[3] or None,
            "title": row[4] or None,
            "bpm": float(row[5]) if row[5] else None,
            "key": row[6] or None,
            "genre": row[7] or None,
            "startedAt": _iso(row[8]),
            "endedAt": _iso(row[9]),
            "played": bool(row[10]),
            "device": row[11] or None,
            "seratoPath": row[12] or None,
            "durationSec": float(row[13]) if row[13] else None,
            "openEnded": row[9] in (None, -1, 0),
        }
        if last_played is None:
            last_played = item
        if current_session_id is not None and row[1] != current_session_id:
            continue
        start = float(row[8] or 0)
        duration = _resolve_duration(row[13], row[12])
        age = now - start if start else None
        still_in_window = bool(start and duration and age is not None and age <= duration + STALE_GRACE_SEC)
        item["durationSec"] = duration
        item["ageSec"] = round(age, 1) if age is not None else None
        item["elapsedSec"] = round(age, 1) if age is not None else None
        item["remainingSec"] = round(max(0.0, duration - age), 1) if duration and age is not None else None
        item["playbackPositionSec"] = round(age, 1) if age is not None else None
        item["playbackPositionSource"] = "serato_history_start_elapsed"
        item["withinDuration"] = still_in_window
        decks.append(item)

    payload["decks"] = decks
    payload["lastPlayed"] = last_played

    live_candidates = [
        item
        for item in decks
        if item.get("openEnded") and item.get("withinDuration") and item.get("played")
    ]
    if session_open and live_candidates:
        current = sorted(live_candidates, key=lambda item: item.get("historyId") or 0, reverse=True)[0]
        payload.update(
            {
                "verified": True,
                "available": True,
                "requestCurrentTrack": False,
                "reason": "open_history_within_track_duration",
                "current": current,
                "playbackStatus": "playing",
                "activeDeck": current.get("deck"),
            }
        )
        return payload

    if last_played:
        payload["reason"] = "live_playback_not_verified"
        payload["playbackStatus"] = "unknown"
        payload["requestCurrentTrack"] = True
        payload["available"] = False
        payload["verified"] = False
        return payload

    payload["reason"] = "no_history_entries"
    return payload
