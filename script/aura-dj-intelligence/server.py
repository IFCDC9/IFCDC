"""Isolated AURA DJ Intelligence server. Loopback only. Does not control Serato playback."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from audio_decode import ffmpeg_path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import engine
from engine import (
    latest_downloads,
    library_health,
    library_stats,
    load_library,
    public_track,
    restore_exported_crates,
    run_command,
    search_tracks,
)
from live import read_live_context
from session import load_prefs, load_session

HOST = "127.0.0.1"
PORT = 8770
UI = ROOT / "ui.html"
XPU = "http://127.0.0.1:17494"
CPU = "http://127.0.0.1:17493"
PROFILE = "AURA 2.0"


def json_bytes(payload: dict, status: int = 200) -> tuple[int, bytes, str]:
    return status, json.dumps(payload).encode("utf-8"), "application/json; charset=utf-8"


def loopback_json(url: str, timeout: float = 4.0):
    with urlopen(url, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def voice_health() -> dict:
    health = {"xpu": False, "cpu": False, "profile": PROFILE, "publicVoicebox": False, "continuousMic": False}
    try:
        body = loopback_json(f"{XPU}/health")
        health["xpu"] = body.get("status") == "healthy"
    except (URLError, TimeoutError, json.JSONDecodeError, OSError):
        pass
    try:
        body = loopback_json(f"{CPU}/health")
        health["cpu"] = body.get("status") == "healthy"
    except (URLError, TimeoutError, json.JSONDecodeError, OSError):
        pass
    return health


def speak(text: str) -> bytes:
    spoken = " ".join(str(text or "").split())[:280]
    if not spoken:
        raise ValueError("speech_text_required")
    origins = [XPU, CPU]
    last_error = "voice_unavailable"
    for origin in origins:
        try:
            profiles = loopback_json(f"{origin}/profiles", timeout=6)
            match = next((item for item in profiles if item.get("name") == PROFILE), None)
            if not match:
                last_error = "aura_2_0_profile_missing"
                continue
            payload = json.dumps(
                {"model": "tts-1", "input": spoken, "voice": match.get("id") or PROFILE, "response_format": "wav"}
            ).encode("utf-8")
            request = Request(
                f"{origin}/v1/audio/speech",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urlopen(request, timeout=120) as response:
                audio = response.read()
            if audio[:4] == b"RIFF":
                return audio
            last_error = "voice_wav_invalid"
        except (URLError, TimeoutError, json.JSONDecodeError, OSError, StopIteration) as error:
            last_error = str(error)
    raise RuntimeError(last_error)


def wav_duration_seconds(audio: bytes) -> float:
    if len(audio) < 12 or audio[:4] != b"RIFF":
        raise RuntimeError("dj_recording_invalid")
    offset = 12
    sample_rate = 16000
    channels = 1
    bits = 16
    data_size = 0
    while offset + 8 <= len(audio):
        chunk = audio[offset:offset + 4]
        size = int.from_bytes(audio[offset + 4:offset + 8], "little")
        if chunk == b"fmt " and offset + 24 <= len(audio):
            channels = int.from_bytes(audio[offset + 10:offset + 12], "little") or 1
            sample_rate = int.from_bytes(audio[offset + 12:offset + 16], "little") or 16000
            bits = int.from_bytes(audio[offset + 22:offset + 24], "little") or 16
        elif chunk == b"data":
            data_size = size
            break
        offset += 8 + size + (size % 2)
    bytes_per_second = sample_rate * channels * max(bits // 8, 1)
    return data_size / bytes_per_second if bytes_per_second else 0.0


def decode_recording_to_wav(audio: bytes, filename: str) -> bytes:
    suffix = "." + filename.rsplit(".", 1)[-1].lower()
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / f"ptt{suffix}"
        target = Path(tmp) / "ptt.wav"
        source.write_bytes(audio)
        completed = subprocess.run(
            [
                ffmpeg_path(),
                "-v",
                "error",
                "-y",
                "-i",
                str(source),
                "-ac",
                "1",
                "-ar",
                "16000",
                str(target),
            ],
            capture_output=True,
            timeout=30,
            check=False,
        )
        if completed.returncode != 0 or not target.exists() or target.stat().st_size == 0:
            raise RuntimeError("dj_recording_decode_failed")
        return target.read_bytes()


def transcribe(audio: bytes, filename: str = "ptt.webm") -> dict:
    wav = audio if filename.lower().endswith(".wav") and audio[:4] == b"RIFF" else decode_recording_to_wav(audio, filename)
    if wav_duration_seconds(wav) > 21:
        raise RuntimeError("dj_recording_too_long")
    boundary = uuid.uuid4().hex
    body = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="file"; filename="ptt.wav"\r\n'
        "Content-Type: audio/wav\r\n\r\n"
    ).encode("utf-8") + wav + f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\nen\r\n--{boundary}--\r\n".encode("utf-8")
    request = Request(
        f"{CPU}/transcribe",
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urlopen(request, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), format % args))

    def _send(self, status: int, body: bytes, content_type: str):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _route(self) -> str:
        return urlsplit(self.path).path

    def _fail(self, error: Exception):
        traceback.print_exc()
        message = f"{type(error).__name__}: {error}"
        self._send(*json_bytes({"ok": False, "error": message}, 500))

    def do_GET(self):
        try:
            self._get()
        except Exception as error:
            self._fail(error)

    def _get(self):
        path = self._route()
        if path in {"/", "/index.html"}:
            self._send(200, UI.read_bytes(), "text/html; charset=utf-8")
            return
        if path == "/api/status":
            load_library()
            payload = {
                "ok": True,
                "isolated": True,
                "loopback": f"{HOST}:{PORT}",
                "productionDeployed": False,
                "seratoPlaybackControl": False,
                "inactiveDeckLoad": False,
                "mixerAuthority": "Founder",
                "continuousMic": False,
                "pushToTalk": True,
                "monitorOutput": "dedicated-headset",
                "voice": voice_health(),
                "stats": library_stats(),
                "live": read_live_context(),
                "session": load_session(),
                "preferences": load_prefs(),
            }
            self._send(*json_bytes(payload))
            return
        if path == "/api/stats":
            self._send(*json_bytes({"ok": True, **library_stats()}))
            return
        if path == "/api/health":
            self._send(*json_bytes({"ok": True, **library_health()}))
            return
        if path == "/api/downloads":
            self._send(*json_bytes({"ok": True, **latest_downloads()}))
            return
        if path == "/api/analysis":
            summary_path = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\analysis-summary.json")
            if not summary_path.exists():
                self._send(*json_bytes({"ok": False, "error": "analysis_not_ready"}, 404))
                return
            self._send(*json_bytes({"ok": True, **json.loads(summary_path.read_text(encoding="utf-8"))}))
            return
        if path == "/api/discovery":
            from discovery import acquisition_requests, prepare_downloads

            self._send(*json_bytes({"ok": True, "requests": acquisition_requests(), "downloads": prepare_downloads()}))
            return
        if path == "/api/live":
            self._send(*json_bytes(read_live_context()))
            return
        if path == "/api/session":
            self._send(*json_bytes({"ok": True, **load_session()}))
            return
        if path == "/api/monitor":
            session = load_session()
            last = (session.get("conversation") or [{}])[-1]
            self._send(
                *json_bytes(
                    {
                        "ok": True,
                        "monitor": True,
                        "audienceSpeech": False,
                        "spoken": last.get("spoken") or "",
                        "mood": session.get("mood"),
                        "staged": session.get("staged") or [],
                    }
                )
            )
            return
        self._send(*json_bytes({"ok": False, "error": "not_found"}, 404))

    def do_POST(self):
        try:
            self._post()
        except Exception as error:
            self._fail(error)

    def _post(self):
        path = self._route()
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        if path == "/api/command":
            payload = json.loads(raw.decode("utf-8") or "{}")
            result = run_command(str(payload.get("text") or ""))
            self._send(*json_bytes(result))
            return
        if path == "/api/search":
            payload = json.loads(raw.decode("utf-8") or "{}")
            hits = search_tracks(payload, limit=int(payload.get("limit") or 25))
            self._send(*json_bytes({"ok": True, "count": len(hits), "tracks": [public_track(track) for track in hits]}))
            return
        if path == "/api/speak":
            payload = json.loads(raw.decode("utf-8") or "{}")
            try:
                audio = speak(str(payload.get("text") or ""))
            except Exception as error:
                self._send(*json_bytes({"ok": False, "error": str(error)}, 503))
                return
            self._send(200, audio, "audio/wav")
            return
        if path == "/api/monitor-speak":
            payload = json.loads(raw.decode("utf-8") or "{}")
            try:
                from voice_monitor import play_wav_bytes

                audio = speak(str(payload.get("text") or ""))
                played = play_wav_bytes(audio)
            except Exception as error:
                self._send(*json_bytes({"ok": False, "error": str(error)}, 503))
                return
            self._send(*json_bytes({"ok": bool(played.get("ok")), **played}))
            return
        if path == "/api/transcribe":
            try:
                if len(raw) > 1_500_000:
                    self._send(*json_bytes({"ok": False, "error": "dj_recording_too_large"}, 413))
                    return
                filename = str(self.headers.get("X-Filename") or "ptt.webm").replace("\\", "/").split("/")[-1]
                if filename.rsplit(".", 1)[-1].lower() not in {"webm", "mp4", "m4a", "aac", "ogg", "wav"}:
                    self._send(*json_bytes({"ok": False, "error": "dj_recording_invalid"}, 400))
                    return
                result = transcribe(raw, filename)
            except Exception as error:
                message = str(error)
                status = 400 if message in {"dj_recording_invalid", "dj_recording_decode_failed", "dj_recording_too_long"} else 503
                self._send(*json_bytes({"ok": False, "error": message}, status))
                return
            self._send(*json_bytes({"ok": True, "text": result.get("text") or "", "duration": result.get("duration")}))
            return
        self._send(*json_bytes({"ok": False, "error": "not_found"}, 404))


def keep_exported_crates() -> None:
    while True:
        try:
            restore_exported_crates()
        except Exception:
            traceback.print_exc()
        time.sleep(5)


def main() -> None:
    load_library()
    restore_exported_crates()
    threading.Thread(target=keep_exported_crates, name="crate-restore", daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(json.dumps({
        "ok": True,
        "url": f"http://{HOST}:{PORT}/",
        "isolated": True,
        "engineFile": engine.__file__,
        "resolverVersion": library_health().get("resolverVersion"),
    }))
    server.serve_forever()


if __name__ == "__main__":
    main()
