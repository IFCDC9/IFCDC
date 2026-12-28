"""Conversational, context-aware DJ set control. Stages tracks for Founder review."""
from __future__ import annotations

import re
from pathlib import Path

from engine import (
    build_set,
    genre_match,
    harmonic_score,
    is_clean,
    is_explicit,
    latest_downloads,
    load_library,
    public_track,
    search_tracks,
    write_crate,
)
from live import read_live_context
from mood import MOOD_ENERGY, MOODS, classify_cached, load_cache, save_cache
from session import load_prefs, load_session, remember_feedback, remember_turn, save_session

FOLLOW_UP = (
    "more ",
    "less ",
    "make it",
    "bring ",
    "keep ",
    "now ",
    "instead",
    "after this",
    "too ",
    "slow it",
    "speed it",
    "same vibe",
    "continue",
    "move ",
    "then ",
    "switch",
    "shift",
    "into ",
)


def _norm(text: str) -> str:
    lowered = (text or "").strip().lower()
    return re.sub(r"^aura[, ]+", "", lowered).strip(" .")


def detect_mood(text: str) -> str | None:
    aliases = {
        "grown and sexy": ("grown and sexy", "grown & sexy", "grown folks", "grown-folks"),
        "smooth r&b": ("smooth r&b", "smooth rnb", "smooth r and b"),
        "high energy": ("high energy", "high-energy", "turn up", "turnt"),
        "closing session": ("closing session", "close the night", "closing set", "last dance"),
        "old school": ("old school", "old-school", "throwback"),
        "dancehall": ("dancehall", "bashment"),
        "inspirational": ("inspirational", "gospel", "uplift"),
        "romantic": ("romantic", "romance", "love songs", "slow jam", "slow jams"),
        "relaxed": ("relaxed", "chill", "mellow", "laid back", "laid-back", "guest arrival", "guests arriving", "guests are arriving", "guest arriving", "warm-up", "warmup", "keep it warm"),
        "party": ("party", "club", "dance floor", "dancefloor"),
    }
    for mood, needles in aliases.items():
        if any(needle in text for needle in needles):
            return mood
    return None


def parse_adaptive(text: str, session: dict) -> dict:
    raw = (text or "").strip()
    lowered = _norm(raw)
    if not lowered:
        return {"intent": "empty"}
    if any(token in lowered for token in ("current track is", "now playing", "playing now", "the current song")):
        return {"intent": "set_current", "query": re.sub(r".*(current track is|now playing|playing now|the current song is?)\s*", "", lowered)}
    if lowered.startswith("current track ") or lowered.startswith("this is "):
        return {"intent": "set_current", "query": re.sub(r"^(current track|this is)\s+", "", lowered)}
    if any(token in lowered for token in ("that was good", "i like that", "perfect", "keep that")):
        return {"intent": "feedback", "kind": "like"}
    if any(token in lowered for token in ("not that artist", "skip that artist", "don't play that artist", "do not play that artist")):
        return {"intent": "feedback", "kind": "avoid_artist"}
    if any(token in lowered for token in ("too fast", "too slow", "too hard", "too soft")):
        return {"intent": "feedback", "kind": "tempo"}
    if any(token in lowered for token in ("reject that", "don't recommend", "do not recommend", "not that one", "skip that track")):
        return {"intent": "feedback", "kind": "reject"}
    if any(token in lowered for token in ("use that", "play that", "i'll take that", "i will take that", "approve that")):
        return {"intent": "feedback", "kind": "select"}
    if any(token in lowered for token in ("what's missing", "what is missing", "what music is missing", "missing music", "new releases", "acquisition")):
        return {"intent": "discovery"}
    if "latest" in lowered and "download" in lowered:
        return {"intent": "downloads"}
    if "ifcdc original" in lowered or "originals playlist" in lowered:
        return {"intent": "originals"}
    if any(token in lowered for token in ("what's playing", "what is playing", "current track", "which deck")):
        return {"intent": "live"}
    if "next compatible" in lowered or "recommend the next" in lowered or lowered in {"next track", "what next", "what's next"}:
        return {"intent": "next"}

    mood = detect_mood(lowered)
    genre = None
    if "hip-hop" in lowered or "hip hop" in lowered or "rap" in lowered:
        genre = "hip-hop"
    elif "r&b" in lowered or "rnb" in lowered or "r and b" in lowered:
        genre = "r&b"
    elif "dembow" in lowered:
        genre = "dembow"
    elif "dancehall" in lowered:
        genre = "dancehall"
    elif "reggae" in lowered:
        genre = "reggae"
    elif "house" in lowered:
        genre = "house"
    decade = None
    decade_match = re.search(r"\b(70s|80s|90s|2000s|2010s|1970s|1980s|1990s)\b", lowered)
    if decade_match:
        token = decade_match.group(1)
        decade = {"70s": "1970s", "80s": "1980s", "90s": "1990s"}.get(token, token)
    bpm = re.search(r"between\s+(\d+)\s+and\s+(\d+)\s*bpm", lowered)
    artist = None
    artist_match = re.search(r"(?:by|from)\s+([a-z0-9 .&'-]{2,40})", lowered)
    if artist_match:
        artist = artist_match.group(1).strip()
    occasion = None
    if any(token in lowered for token in ("warm-up", "warmup", "guest", "arrival")):
        occasion = "warmup"
    elif any(token in lowered for token in ("wedding", "dinner", "brunch", "slow jam")):
        occasion = "warmup"
    elif any(token in lowered for token in ("club", "party", "peak", "dance floor", "dancefloor")):
        occasion = "party"
    audience = None
    if any(token in lowered for token in ("grown", "adults", "mature")):
        audience = "adults"
    elif any(token in lowered for token in ("clean", "family", "kids")):
        audience = "clean"

    follow = bool(session.get("upcoming") or session.get("mood")) and (
        any(lowered.startswith(token) or token in lowered for token in FOLLOW_UP) or mood or "energy" in lowered
    )
    if "six-hour" in lowered or "six hour" in lowered or "6-hour" in lowered or "6 hour" in lowered:
        return {
            "intent": "party",
            "minutes": 360,
            "mood": mood or "party",
            "genre": genre,
            "clean": "explicit" not in lowered,
            "title": "AURA six-hour party",
        }
    genres_found = []
    if "hip-hop" in lowered or "hip hop" in lowered or "rap" in lowered:
        genres_found.append("hip-hop")
    if "r&b" in lowered or "rnb" in lowered or "r and b" in lowered:
        genres_found.append("r&b")
    if "dancehall" in lowered:
        genres_found.append("dancehall")
    if "reggae" in lowered:
        genres_found.append("reggae")
    if "house" in lowered:
        genres_found.append("house")
    if "then" in lowered and len(genres_found) >= 2:
        return {
            "intent": "genre_shift",
            "genres": genres_found,
            "minutes": 40,
            "clean": "explicit" not in lowered,
            "title": "AURA genre shift",
        }
    if "two-hour" in lowered or "two hour" in lowered or "2-hour" in lowered or "2 hour" in lowered:
        return {
            "intent": "set",
            "minutes": 120,
            "oldSchool": "old-school" in lowered or "old school" in lowered or mood == "old school",
            "genre": genre or ("hip-hop" if "hip" in lowered else None),
            "mood": mood or ("old school" if "old" in lowered else "party"),
            "occasion": occasion or "party",
            "clean": "explicit" not in lowered,
            "title": "AURA two-hour set",
            "followUp": False,
        }
    if genre and not mood:
        return {
            "intent": "adapt" if follow and session.get("upcoming") else "set",
            "minutes": 45,
            "mood": "dancehall" if genre in {"reggae", "dancehall"} else (session.get("mood") or "party"),
            "genre": genre,
            "decade": decade,
            "artist": artist,
            "occasion": occasion or session.get("occasion") or "party",
            "audience": audience,
            "bpmMin": float(bpm.group(1)) if bpm else None,
            "bpmMax": float(bpm.group(2)) if bpm else None,
            "clean": "explicit" not in lowered,
            "oldSchool": False,
            "title": f"AURA {genre} set",
            "followUp": follow,
        }
    if mood or follow or any(token in lowered for token in ("prepare", "build", "make me", "give me", "play some", "i need")):
        minutes = 60
        minute_match = re.search(r"(\d+)\s*(?:minute|min)", lowered)
        if minute_match:
            minutes = int(minute_match.group(1))
        if "hour" in lowered and "two" not in lowered and "2" not in lowered:
            minutes = 60
        return {
            "intent": "adapt" if follow and session.get("upcoming") else "set",
            "minutes": minutes,
            "mood": mood or session.get("mood") or "party",
            "genre": genre if genre else (None if mood else session.get("genre")),
            "decade": decade if decade else (None if mood else session.get("decade")),
            "artist": artist if artist else (None if mood else session.get("artist")),
            "occasion": occasion or session.get("occasion") or "party",
            "audience": audience or session.get("audience"),
            "bpmMin": float(bpm.group(1)) if bpm else None,
            "bpmMax": float(bpm.group(2)) if bpm else None,
            "clean": "explicit" not in lowered,
            "oldSchool": mood == "old school" or decade in {"1970s", "1980s", "1990s"},
            "title": f"AURA {mood or 'adaptive'} set",
            "followUp": follow,
        }
    if "clean" in lowered and ("hip-hop" in lowered or "hip hop" in lowered):
        return {"intent": "search", "genre": "hip-hop", "clean": True}
    if bpm or ("bpm" in lowered and "find" in lowered):
        return {
            "intent": "search",
            "bpmMin": float(bpm.group(1)) if bpm else None,
            "bpmMax": float(bpm.group(2)) if bpm else None,
        }
    if lowered.startswith("find ") or lowered.startswith("search "):
        return {"intent": "search", "query": re.sub(r"^(find|search)\s+", "", lowered)}
    if "prepare" in lowered and "playlist" in lowered:
        return {"intent": "set", "minutes": 60, "title": "AURA playlist", "clean": True, "mood": session.get("mood") or "party"}
    return {"intent": "search", "query": lowered}


def find_track(query: str) -> dict | None:
    needle = (query or "").strip().lower()
    if not needle:
        return None
    hits = []
    for track in load_library()["tracks"]:
        blob = f"{track.get('artist') or ''} {track.get('title') or ''} {track.get('path') or ''}".lower()
        if needle in blob:
            hits.append(track)
            if len(hits) >= 8:
                break
    return hits[0] if hits else None


def resolve_current(session: dict) -> dict:
    live = read_live_context()
    if live.get("available") and live.get("current"):
        current = live["current"]
        matched = find_track(f"{current.get('artist') or ''} {current.get('title') or ''}".strip())
        track = public_track(matched) if matched else {
            "artist": current.get("artist"),
            "title": current.get("title"),
            "bpm": current.get("bpm"),
            "key": current.get("key"),
            "genre": current.get("genre"),
            "path": current.get("seratoPath"),
            "seratoPath": current.get("seratoPath"),
        }
        session["currentTrack"] = track
        session["currentTrackSource"] = "serato_history"
        save_session(session)
        return {"ok": True, "source": "serato_history", "track": track, "live": live}
    if session.get("currentTrack") and session.get("currentTrackSource") == "founder":
        return {"ok": True, "source": "founder", "track": session["currentTrack"], "live": live}
    return {
        "ok": False,
        "source": None,
        "track": None,
        "live": live,
        "spoken": "Tell me the current track.",
    }


def bpm_compat(left, right) -> tuple[int, str]:
    if not left or not right:
        return 0, "BPM unavailable"
    delta = abs(left - right)
    if delta <= 3:
        return 6, f"BPM stays within {delta:.0f}"
    if delta <= 6:
        return 4, f"BPM moves {delta:.0f}"
    half = abs(left - (right * 2))
    double = abs(left - (right / 2))
    if min(half, double) <= 4:
        return 3, "half or double tempo match"
    return max(-6, -delta / 4), f"BPM gap {delta:.0f}"


def phrase_score(track: dict) -> tuple[int, str]:
    bpm = track.get("bpm")
    duration = track.get("durationSec")
    if not bpm or not duration:
        return 0, "phrasing unknown"
    beats = duration * bpm / 60
    phrase = abs((beats / 32) - round(beats / 32))
    if phrase <= 0.08:
        return 2, "near 32-beat phrasing"
    return 0, "phrasing estimated"


def transition_score(current: dict | None, track: dict, mood: str | None, played: list, recent_artists: list, prefs: dict, cache: dict | None = None) -> tuple[float, str]:
    classified = classify_cached(track, cache)
    reasons = []
    score = 0.0
    if current:
        harm, harm_reason = harmonic_score(current.get("key"), track.get("key"))
        score += harm
        reasons.append(harm_reason)
        bpm_points, bpm_reason = bpm_compat(current.get("bpm"), track.get("bpm"))
        score += bpm_points
        reasons.append(bpm_reason)
        if current.get("genre") and track.get("genre") and current.get("genre") != track.get("genre"):
            score += 1
            reasons.append(f"genre shift {current.get('genre')} to {track.get('genre')}")
    if track.get("beatgridLocked"):
        score += 2
        reasons.append("locked beatgrid")
    phrase_points, phrase_reason = phrase_score(track)
    score += phrase_points
    reasons.append(phrase_reason)
    if mood:
        target = MOOD_ENERGY.get(mood, 60)
        score += 6 - abs(classified["energy"] - target) / 8
        reasons.append(f"{classified['mood']} energy {classified['energy']}")
        if classified["mood"] == mood:
            score += 4
        energy_gap = classified["energy"] - MOOD_ENERGY.get(mood, 60)
        if mood in {"romantic", "relaxed", "closing session", "smooth r&b", "grown and sexy"} and energy_gap > 18:
            score -= 10
            reasons.append("too energetic for the requested mood")
        if mood in {"party", "high energy", "dancehall"} and energy_gap < -18:
            score -= 6
            reasons.append("too soft for the requested mood")
        if mood != "dancehall" and classified["mood"] == "dancehall":
            score -= 8
            reasons.append("dancehall held unless requested")
    path = track.get("path")
    if path and path in played:
        score -= 20
        reasons.append("already played this session")
    artist = (track.get("artist") or Path(track.get("path") or "").stem).lower()
    if artist in recent_artists[-4:]:
        score -= 8
        reasons.append("artist recently used")
    if artist and artist in [item.lower() for item in prefs.get("avoidArtists") or []]:
        score -= 30
        reasons.append("Founder asked to avoid this artist")
    title = (track.get("title") or "").strip()
    if title and title in (prefs.get("rejectedTracks") or []):
        score -= 25
        reasons.append("Founder rejected this recommendation")
    if title and title in (prefs.get("selectedTracks") or []):
        score += 3
        reasons.append("Founder previously selected this track")
    current_title = ((current or {}).get("title") or "").strip()
    for item in prefs.get("preferredTransitions") or []:
        to_title = (item.get("toTitle") or item.get("title") or "").strip()
        from_title = (item.get("fromTitle") or "").strip()
        if to_title and to_title == title and (not from_title or from_title == current_title or item.get("mood") == mood):
            score += 4
            reasons.append("Founder previously approved this transition")
            break
    energy_bias = int(prefs.get("energyBias") or 0)
    if energy_bias:
        score += energy_bias * ((classified["energy"] - 60) / 20)
        reasons.append(f"learned energy bias {energy_bias}")
    if is_clean(track):
        score += 1
    return score, "; ".join(reasons)


def candidate_pool(options: dict) -> list[dict]:
    filters = {
        "genre": options.get("genre"),
        "oldSchool": options.get("oldSchool"),
        "originals": options.get("originals"),
        "clean": False if options.get("genre") else options.get("clean", True),
        "bpmMin": options.get("bpmMin"),
        "bpmMax": options.get("bpmMax"),
        "artist": options.get("artist"),
        "collectAll": True,
    }
    if options.get("decade"):
        filters["decade"] = [options["decade"]]
    pool = search_tracks(filters, limit=5000)
    if options.get("clean", True):
        pool = [track for track in pool if not is_explicit(track) or is_clean(track)]
        if options.get("genre"):
            labeled_clean = [track for track in pool if is_clean(track)]
            if len(labeled_clean) < 4:
                pool = [track for track in pool if not is_explicit(track)]
    mood = options.get("mood")
    if options.get("genre"):
        return [track for track in pool if track.get("bpm") and not track.get("corrupt")]
    if mood == "dancehall":
        pool = [track for track in pool if genre_match(track, "dancehall")]
    elif mood in {"smooth r&b", "romantic", "grown and sexy"}:
        preferred = [track for track in pool if genre_match(track, "r&b")]
        if len(preferred) >= 12:
            pool = preferred
    elif mood in {"party", "high energy"}:
        preferred = [track for track in pool if genre_match(track, "hip-hop") or genre_match(track, "party")]
        if len(preferred) >= 12:
            pool = preferred
    elif mood in {"closing session", "relaxed"}:
        preferred = [
            track
            for track in pool
            if (track.get("bpm") or 999) <= 100 and not genre_match(track, "dancehall")
        ]
        if len(preferred) >= 12:
            pool = preferred
    elif mood == "inspirational":
        preferred = [track for track in pool if genre_match(track, "gospel") or "inspire" in f"{track.get('genre') or ''} {track.get('title') or ''}".lower()]
        if preferred:
            pool = preferred
    return [track for track in pool if track.get("bpm") and not track.get("corrupt")]


def build_adaptive_set(options: dict, session: dict, current: dict | None) -> dict:
    prefs = load_prefs()
    cache = load_cache()
    mood = options.get("mood") or session.get("mood") or "party"
    pool = candidate_pool(options)
    ranked = []
    for track in pool:
        classified = classify_cached(track, cache)
        mood_points = classified["scores"].get(mood, 0) + (8 if classified["mood"] == mood else 0)
        ranked.append((mood_points, track))
    ranked.sort(key=lambda item: item[0], reverse=True)
    pool = [track for _, track in ranked[:350]]
    minutes = float(options.get("minutes") or 45)
    target = minutes * 60
    selected = []
    used = set()
    recent_artists = []
    played = [item.get("path") for item in session.get("played") or [] if item.get("path")]
    total = 0.0
    cursor = current
    current_mood = classify_cached(current, cache)["mood"] if current else None
    need_bridge = bool(
        current_mood
        and mood
        and abs(MOOD_ENERGY.get(current_mood, 60) - MOOD_ENERGY.get(mood, 60)) >= 24
    )
    bridge_mood = None
    if need_bridge:
        bridge_mood = "party" if MOOD_ENERGY.get(mood, 60) > MOOD_ENERGY.get(current_mood, 60) else "smooth r&b"
    while pool and total < target and len(selected) < 60:
        active_mood = bridge_mood if need_bridge and len(selected) < 3 else mood
        best = None
        best_score = -1e9
        best_reason = ""
        for track in pool:
            if track["path"] in used:
                continue
            classify_cached(track, cache)
            score, reason = transition_score(cursor, track, active_mood, played, recent_artists, prefs, cache)
            if score > best_score:
                best = track
                best_score = score
                best_reason = reason
        if not best:
            break
        selected.append({**public_track(best), "why": best_reason, "mood": classify_cached(best, cache)["mood"]})
        used.add(best["path"])
        recent_artists.append((best.get("artist") or Path(best["path"]).stem).lower())
        total += float(best.get("durationSec") or 210)
        cursor = best
        pool = [track for track in pool if track["path"] not in used]
    save_cache(cache)
    explanation = (
        f"Staged {len(selected)} tracks toward {mood}. "
        "Scoring used key, BPM or half/double tempo, energy, genre shift, beatgrid, phrasing, and artist spacing."
    )
    if need_bridge:
        explanation += f" Intermediate {bridge_mood} tracks were used for the mood change."
    return {
        "title": options.get("title") or f"AURA {mood} set",
        "mood": mood,
        "minutesRequested": minutes,
        "minutesPrepared": round(total / 60, 1),
        "trackCount": len(selected),
        "tracks": selected,
        "bridgeUsed": need_bridge,
        "explanation": explanation,
        "staged": True,
        "playbackControl": False,
        "inactiveDeckLoad": False,
    }


def stage_tracks(session: dict, tracks: list[dict], mood: str | None) -> dict:
    session["upcoming"] = tracks
    session["staged"] = tracks[:5]
    session["mood"] = mood or session.get("mood")
    session["setTitle"] = session.get("setTitle")
    save_session(session)
    crate = write_crate("AURA DJ - Staged Set", tracks) if tracks else {"ok": False, "error": "no_tracks"}
    return crate


PARTY_ARC = (
    ("Warm-up", 30, "relaxed", "warmup"),
    ("Guest arrival", 30, "grown and sexy", "warmup"),
    ("Dance floor", 90, "party", "party"),
    ("Romantic slow jams", 40, "romantic", "warmup"),
    ("Hip-hop", 40, "party", "party"),
    ("R&B", 30, "smooth r&b", "warmup"),
    ("Reggae", 20, "dancehall", "party"),
    ("House", 20, "high energy", "party"),
    ("Old school", 30, "old school", "party"),
    ("Closing", 30, "closing session", "warmup"),
)


def build_party(session: dict, minutes: int = 360) -> dict:
    scale = minutes / sum(item[1] for item in PARTY_ARC)
    phases = []
    tracks = []
    cursor = session.get("currentTrack")
    for name, phase_minutes, mood, occasion in PARTY_ARC:
        built = build_adaptive_set(
            {
                "minutes": max(8, round(phase_minutes * scale)),
                "mood": mood,
                "genre": "hip-hop" if name == "Hip-hop" else ("r&b" if name == "R&B" else ("reggae" if name == "Reggae" else ("house" if name == "House" else None))),
                "oldSchool": name == "Old school",
                "occasion": occasion,
                "clean": True,
                "title": f"AURA {name}",
            },
            session,
            cursor,
        )
        phases.append(
            {
                "phase": name,
                "mood": mood,
                "minutes": built["minutesPrepared"],
                "tracks": built["trackCount"],
                "bridgeUsed": built["bridgeUsed"],
                "first": built["tracks"][0]["title"] if built["tracks"] else None,
            }
        )
        tracks.extend(built["tracks"])
        if built["tracks"]:
            cursor = built["tracks"][-1]
    return {
        "title": "AURA six-hour party",
        "minutesRequested": minutes,
        "minutesPrepared": round(sum(float(track.get("durationSec") or 210) for track in tracks) / 60, 1),
        "trackCount": len(tracks),
        "tracks": tracks,
        "phases": phases,
        "explanation": "Staged a six-hour party arc from warm-up through closing. Playback stays with the Founder.",
        "playbackControl": False,
        "inactiveDeckLoad": False,
        "mood": "party",
    }


def concise(text: str) -> str:
    return " ".join(str(text or "").split())[:140]


def run_adaptive(text: str) -> dict:
    session = load_session()
    prefs = load_prefs()
    parsed = parse_adaptive(text, session)
    intent = parsed["intent"]
    live = read_live_context()

    if intent == "empty":
        spoken = "Say a mood or the current track."
        remember_turn(session, text, spoken, intent)
        return {"ok": False, "intent": intent, "spoken": spoken, "error": spoken}

    if intent == "live":
        live = read_live_context()
        if live.get("verified") and live.get("current"):
            current = resolve_current(session)
            track = current["track"]
            live_current = live.get("current") or {}
            position = live_current.get("playbackPositionSec")
            position_text = f", {int(position)} seconds in" if position is not None else ""
            spoken = concise(
                f"Deck {live_current.get('deck') or '?'}: {track.get('title') or 'unknown'}, {track.get('bpm') or '—'} BPM, {track.get('key') or 'no key'}{position_text}."
            )
        else:
            current = {"ok": False, "source": None, "track": None, "live": live}
            spoken = "Live playback is unverified. Tell me the current track."
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "result": current, "live": live, "session": load_session()}

    if intent == "set_current":
        matched = find_track(parsed.get("query") or "")
        if not matched:
            spoken = "I could not match that track. Say the artist and title."
            remember_turn(session, text, spoken, intent)
            return {"ok": False, "intent": intent, "spoken": spoken, "error": spoken, "live": live}
        session["currentTrack"] = public_track(matched)
        session["currentTrackSource"] = "founder"
        save_session(session)
        spoken = concise(f"Current track set to {matched.get('title')}.")
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "result": {"current": public_track(matched)}, "live": live, "session": session}

    if intent == "feedback":
        session, prefs = remember_feedback(session, prefs, text, parsed["kind"])
        spoken = "Noted."
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "session": session, "preferences": prefs}

    if intent == "discovery":
        from discovery import acquisition_requests, prepare_downloads

        requests = acquisition_requests()
        downloads = prepare_downloads()
        count = len(requests["requests"])
        noun = "request" if count == 1 else "requests"
        verb = "is" if count == 1 else "are"
        spoken = concise(f"{count} acquisition {noun} {verb} waiting for approval.")
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "result": {"requests": requests, "downloads": downloads}, "session": session}

    if intent == "genre_shift":
        tracks = []
        phases = []
        cursor = session.get("currentTrack")
        for genre_name in parsed.get("genres") or []:
            built = build_adaptive_set(
                {
                    "minutes": int(parsed.get("minutes") or 20),
                    "mood": "dancehall" if genre_name in {"reggae", "dancehall"} else ("smooth r&b" if genre_name == "r&b" else "party"),
                    "genre": genre_name,
                    "clean": parsed.get("clean", True),
                    "title": f"AURA {genre_name}",
                },
                session,
                cursor,
            )
            phases.append({"genre": genre_name, "tracks": built["trackCount"], "minutes": built["minutesPrepared"]})
            tracks.extend(built["tracks"])
            if built["tracks"]:
                cursor = built["tracks"][-1]
        crate = write_crate("AURA DJ - Staged Set", tracks)
        if not crate.get("ok"):
            spoken = crate.get("error") or "The genre-shift crate could not be written."
            remember_turn(session, text, spoken, intent)
            return {"ok": False, "intent": intent, "spoken": spoken, "error": spoken, "crate": crate}
        session["upcoming"] = tracks
        session["staged"] = tracks[:5]
        session["genre"] = (parsed.get("genres") or [None])[-1]
        session["setTitle"] = "AURA genre shift"
        save_session(session)
        spoken = concise(f"Genre shift staged, {len(tracks)} tracks.")
        remember_turn(session, text, spoken, intent)
        return {
            "ok": True,
            "intent": intent,
            "spoken": spoken,
            "result": {"tracks": tracks, "trackCount": len(tracks), "phases": phases, "playbackControl": False, "inactiveDeckLoad": False},
            "crate": crate,
            "session": session,
            "live": live,
        }

    if intent == "party":
        built = build_party(session, int(parsed.get("minutes") or 360))
        crate = write_crate("AURA DJ - Six Hour Party", built["tracks"])
        if not crate.get("ok"):
            spoken = crate.get("error") or "The six-hour party crate could not be written."
            remember_turn(session, text, spoken, intent)
            return {"ok": False, "intent": intent, "spoken": spoken, "error": spoken, "result": built, "crate": crate}
        session["mood"] = "party"
        session["upcoming"] = built["tracks"]
        session["staged"] = built["tracks"][:5]
        session["setTitle"] = built["title"]
        save_session(session)
        spoken = concise(f"Six-hour party staged, {built['trackCount']} tracks.")
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "result": built, "crate": crate, "session": session, "live": live}

    if intent == "downloads":
        data = latest_downloads()
        spoken = f"I found {len(data['downloads'])} recent downloads."
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "result": data, "session": session}

    if intent == "originals":
        built = build_set({"minutes": 60, "originals": True, "clean": False, "title": "IFCDC originals", "occasion": "party"})
        crate = write_crate("AURA DJ - IFCDC Originals Playlist", built["tracks"])
        if not crate.get("ok"):
            spoken = crate.get("error") or "The originals crate could not be written."
            remember_turn(session, text, spoken, intent)
            return {"ok": False, "intent": intent, "spoken": spoken, "error": spoken, "result": built, "crate": crate}
        session["upcoming"] = built["tracks"]
        session["staged"] = built["tracks"][:5]
        session["setTitle"] = "IFCDC originals"
        save_session(session)
        spoken = f"Originals playlist staged, {built['trackCount']} tracks."
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "result": built, "crate": crate, "session": session}

    if intent == "next":
        current = resolve_current(session)
        if not current["ok"]:
            spoken = current["spoken"]
            remember_turn(session, text, spoken, intent)
            return {"ok": True, "intent": intent, "spoken": spoken, "needsCurrentTrack": True, "result": current, "live": live, "session": session}
        built = build_adaptive_set(
            {"minutes": 8, "mood": session.get("mood") or "party", "clean": True, "title": "Next compatible track"},
            session,
            current["track"],
        )
        nxt = next((track for track in built["tracks"] if track.get("path") != current["track"].get("path")), None)
        if nxt:
            session["staged"] = [nxt]
            save_session(session)
        spoken = concise(f"Next staged: {nxt.get('title') if nxt else 'unavailable'}.")
        remember_turn(session, text, spoken, intent)
        return {
            "ok": True,
            "intent": intent,
            "spoken": spoken,
            "result": {"current": current["track"], "next": nxt, "tracks": [nxt] if nxt else [], "explanation": (nxt or {}).get("why")},
            "live": live,
            "session": session,
        }

    if intent in {"set", "adapt"}:
        current_info = resolve_current(session)
        current_track = current_info.get("track")
        if intent == "adapt":
            upcoming = session.get("upcoming") or []
            if upcoming:
                current_track = upcoming[-1]
            elif not current_track:
                spoken = "Tell me the current track."
                remember_turn(session, text, spoken, intent)
                return {"ok": True, "intent": intent, "spoken": spoken, "needsCurrentTrack": True, "live": live, "session": session}
        built = build_adaptive_set(parsed, session, current_track)
        crate_name = "AURA DJ - Two Hour Old School Set" if parsed.get("oldSchool") and parsed.get("minutes") == 120 else "AURA DJ - Staged Set"
        crate = write_crate(crate_name, built["tracks"])
        if not crate.get("ok"):
            spoken = crate.get("error") or "The staged crate could not be written."
            remember_turn(session, text, spoken, intent)
            return {"ok": False, "intent": intent, "spoken": spoken, "error": spoken, "result": built, "crate": crate}
        session["mood"] = built["mood"]
        session["direction"] = parsed.get("mood") or session.get("direction")
        session["genre"] = parsed.get("genre")
        session["decade"] = parsed.get("decade")
        session["occasion"] = parsed.get("occasion") or session.get("occasion")
        session["audience"] = parsed.get("audience") or session.get("audience")
        session["upcoming"] = built["tracks"]
        session["staged"] = built["tracks"][:5]
        session["setTitle"] = built["title"]
        save_session(session)
        spoken = concise(f"{built['mood']} set staged, {built['trackCount']} tracks.")
        remember_turn(session, text, spoken, intent)
        return {"ok": True, "intent": intent, "spoken": spoken, "result": built, "crate": crate, "session": session, "live": live}

    parsed = {**parsed, "collectAll": True}
    hits = search_tracks(parsed, limit=5000)
    shown = hits[:25]
    spoken = f"I found {len(hits)} matching tracks."
    remember_turn(session, text, spoken, intent)
    return {"ok": True, "intent": "search", "spoken": spoken, "result": {"count": len(hits), "tracks": [public_track(t) for t in shown]}, "session": session}
