"""Play AURA speech to a dedicated monitor device. Does not change the music output."""
from __future__ import annotations

import io
import json
import wave
from pathlib import Path

import numpy as np
import sounddevice as sd

CONFIG = Path(r"C:\Users\ifcdc\Music\_AURA_DJ_LIBRARY\voice-monitor.json")
PREFERRED = (
    "headphones",
    "headset earphone",
    "hands-free hf audio",
    "ifcdc productions",
)


def list_outputs() -> list[dict]:
    devices = []
    for index, device in enumerate(sd.query_devices()):
        if int(device.get("max_output_channels") or 0) <= 0:
            continue
        devices.append({
            "index": index,
            "name": str(device.get("name") or ""),
            "channels": int(device.get("max_output_channels") or 0),
            "defaultSampleRate": device.get("default_samplerate"),
        })
    return devices


def ranked_monitors() -> list[dict]:
    outputs = list_outputs()
    ranked = []
    for device in outputs:
        name = device["name"].lower()
        score = 0
        if "hands-free" in name or "ifcdc productions" in name:
            score += 8
            if device.get("channels") == 1:
                score += 1
        if "headset earphone" in name or name.startswith("headphones"):
            score += 6
        if "realtek" in name or "speaker" in name:
            score -= 3
        if "ns7" in name or "numark" in name or "line 1/2" in name or "line 3/4" in name:
            score -= 20
        if "mapper" in name or "primary sound" in name:
            score -= 5
        if score > 0:
            ranked.append((score, device))
    ranked.sort(key=lambda item: item[0], reverse=True)
    return [device for _, device in ranked]


def choose_monitor() -> dict:
    outputs = list_outputs()
    ranked = ranked_monitors()
    chosen = ranked[0] if ranked else None
    payload = {
        "outputs": outputs,
        "monitor": chosen,
        "candidates": ranked,
        "musicOutputAssumed": next((item for item in outputs if "realtek xu" in item["name"].lower()), None),
        "audienceInterrupted": False,
    }
    CONFIG.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def _resample_mono(samples: np.ndarray, source_rate: int, target_rate: int) -> np.ndarray:
    if source_rate == target_rate or samples.size == 0:
        return samples.astype(np.float32)
    duration = samples.size / float(source_rate)
    target_size = max(1, int(round(duration * target_rate)))
    source_x = np.linspace(0.0, 1.0, samples.size, endpoint=False)
    target_x = np.linspace(0.0, 1.0, target_size, endpoint=False)
    return np.interp(target_x, source_x, samples).astype(np.float32)


def play_wav_bytes(audio: bytes) -> dict:
    config = choose_monitor()
    candidates = config.get("candidates") or []
    if not candidates:
        return {"ok": False, "error": "monitor_device_unavailable", "config": config}
    with wave.open(io.BytesIO(audio), "rb") as handle:
        channels = handle.getnchannels()
        rate = handle.getframerate()
        width = handle.getsampwidth()
        frames = handle.readframes(handle.getnframes())
    if width != 2:
        return {"ok": False, "error": "unsupported_wav_width", "config": config}
    samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        samples = samples.reshape(-1, channels).mean(axis=1)
    errors = []
    for monitor in candidates:
        target_rate = int(monitor.get("defaultSampleRate") or rate)
        playable = _resample_mono(samples, rate, target_rate)
        try:
            sd.play(playable, target_rate, device=monitor["index"])
            sd.wait()
            config["monitor"] = monitor
            CONFIG.write_text(json.dumps(config, indent=2), encoding="utf-8")
            return {
                "ok": True,
                "device": monitor,
                "musicOutputAssumed": config.get("musicOutputAssumed"),
                "audienceInterrupted": False,
            }
        except Exception as error:
            errors.append({"device": monitor.get("name"), "error": str(error)})
    return {"ok": False, "error": "monitor_playback_failed", "attempts": errors, "config": config}
