"""Local DJ session memory and approved preference learning."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

SESSION_PATH = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\session-memory.json")
PREFS_PATH = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\dj-preferences.json")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def default_session() -> dict:
    return {
        "startedAt": utc_now(),
        "updatedAt": utc_now(),
        "mood": None,
        "direction": None,
        "occasion": None,
        "audience": None,
        "genre": None,
        "decade": None,
        "artist": None,
        "currentTrack": None,
        "currentTrackSource": None,
        "played": [],
        "upcoming": [],
        "staged": [],
        "feedback": [],
        "conversation": [],
        "setTitle": None,
    }


def default_prefs() -> dict:
    return {
        "likedMoods": {},
        "avoidArtists": [],
        "rejectedTracks": [],
        "preferredTransitions": [],
        "selectedTracks": [],
        "energyBias": 0,
        "preferClean": True,
        "notes": [],
        "updatedAt": utc_now(),
    }


def load_session() -> dict:
    if SESSION_PATH.exists():
        data = json.loads(SESSION_PATH.read_text(encoding="utf-8"))
        base = default_session()
        base.update(data)
        return base
    return default_session()


def save_session(session: dict) -> dict:
    session["updatedAt"] = utc_now()
    SESSION_PATH.write_text(json.dumps(session, indent=2), encoding="utf-8")
    return session


def load_prefs() -> dict:
    if PREFS_PATH.exists():
        data = json.loads(PREFS_PATH.read_text(encoding="utf-8"))
        base = default_prefs()
        base.update(data)
        return base
    return default_prefs()


def save_prefs(prefs: dict) -> dict:
    prefs["updatedAt"] = utc_now()
    PREFS_PATH.write_text(json.dumps(prefs, indent=2), encoding="utf-8")
    return prefs


def remember_turn(session: dict, text: str, spoken: str, intent: str) -> dict:
    session.setdefault("conversation", []).append(
        {"at": utc_now(), "text": text, "spoken": spoken, "intent": intent}
    )
    session["conversation"] = session["conversation"][-40:]
    return save_session(session)


def remember_feedback(session: dict, prefs: dict, text: str, kind: str) -> tuple[dict, dict]:
    session.setdefault("feedback", []).append({"at": utc_now(), "text": text, "kind": kind})
    session["feedback"] = session["feedback"][-40:]
    if kind == "like" and session.get("mood"):
        liked = prefs.setdefault("likedMoods", {})
        liked[session["mood"]] = int(liked.get(session["mood"]) or 0) + 1
    if kind == "avoid_artist" and session.get("currentTrack"):
        artist = (session["currentTrack"].get("artist") or "").strip()
        if artist and artist not in prefs.setdefault("avoidArtists", []):
            prefs["avoidArtists"].append(artist)
    if kind == "reject":
        staged = (session.get("staged") or [{}])[0]
        title = (staged.get("title") or "").strip()
        if title and title not in prefs.setdefault("rejectedTracks", []):
            prefs["rejectedTracks"].append(title)
        prefs["rejectedTracks"] = prefs["rejectedTracks"][-80:]
    if kind == "select":
        staged = (session.get("staged") or [{}])[0]
        title = (staged.get("title") or "").strip()
        current = session.get("currentTrack") or {}
        if title and title not in prefs.setdefault("selectedTracks", []):
            prefs["selectedTracks"].append(title)
        prefs["selectedTracks"] = prefs["selectedTracks"][-80:]
        prefs.setdefault("preferredTransitions", []).append(
            {
                "at": utc_now(),
                "mood": session.get("mood"),
                "fromTitle": (current.get("title") or "").strip() or None,
                "toTitle": title or None,
                "title": title,
            }
        )
        prefs["preferredTransitions"] = prefs["preferredTransitions"][-80:]
    if kind == "tempo":
        lowered = (text or "").lower()
        bias = int(prefs.get("energyBias") or 0)
        if "too fast" in lowered or "too hard" in lowered:
            bias -= 1
        if "too slow" in lowered or "too soft" in lowered:
            bias += 1
        prefs["energyBias"] = max(-5, min(5, bias))
    save_prefs(prefs)
    save_session(session)
    return session, prefs
