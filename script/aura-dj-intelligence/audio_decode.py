"""Local waveform analysis using Gyan FFmpeg. Does not modify original audio."""
from __future__ import annotations

import json
import math
import shutil
import subprocess
from pathlib import Path

import numpy as np

SAMPLE_RATE = 22050
ANALYZER_VERSION = 2
FFMPEG_CANDIDATES = [
    shutil.which("ffmpeg"),
    r"C:\Users\ifcdc\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin\ffmpeg.exe",
]
FFPROBE_CANDIDATES = [
    shutil.which("ffprobe"),
    r"C:\Users\ifcdc\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin\ffprobe.exe",
]

MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
KEY_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"]


def _first_existing(candidates: list[str | None]) -> str | None:
    for candidate in candidates:
        if candidate and Path(candidate).exists():
            return candidate
    winget = Path(r"C:\Users\ifcdc\AppData\Local\Microsoft\WinGet\Packages")
    if winget.exists():
        name = "ffmpeg.exe" if "ffmpeg" in str(candidates[0] or "ffmpeg") else "ffprobe.exe"
        matches = list(winget.rglob(name))
        if matches:
            return str(matches[0])
    return None


def ffmpeg_path() -> str:
    path = _first_existing(FFMPEG_CANDIDATES)
    if not path:
        raise FileNotFoundError("ffmpeg_not_found")
    return path


def ffprobe_path() -> str:
    path = _first_existing(FFPROBE_CANDIDATES)
    if not path:
        raise FileNotFoundError("ffprobe_not_found")
    return path


def probe_file(path: Path) -> dict:
    command = [
        ffprobe_path(),
        "-v",
        "error",
        "-show_entries",
        "format=duration,bit_rate,format_name:stream=codec_name,sample_rate,channels",
        "-of",
        "json",
        str(path),
    ]
    try:
        completed = subprocess.run(command, capture_output=True, text=True, timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        return {"ok": False, "error": str(error)}
    if completed.returncode != 0:
        return {"ok": False, "error": (completed.stderr or "ffprobe_failed")[:240]}
    payload = json.loads(completed.stdout or "{}")
    stream = next((item for item in payload.get("streams") or [] if item.get("codec_name")), {})
    fmt = payload.get("format") or {}
    duration = float(fmt["duration"]) if fmt.get("duration") else None
    return {
        "ok": True,
        "durationSec": duration,
        "bitRate": int(fmt["bit_rate"]) if fmt.get("bit_rate") else None,
        "format": fmt.get("format_name"),
        "codec": stream.get("codec_name"),
        "sampleRate": int(stream["sample_rate"]) if stream.get("sample_rate") else None,
        "channels": stream.get("channels"),
    }


def decode_mono(path: Path, start: float = 0.0, duration: float = 45.0) -> np.ndarray:
    command = [
        ffmpeg_path(),
        "-v",
        "error",
        "-ss",
        f"{max(start, 0):.3f}",
        "-t",
        f"{duration:.3f}",
        "-i",
        str(path),
        "-ac",
        "1",
        "-ar",
        str(SAMPLE_RATE),
        "-f",
        "f32le",
        "pipe:1",
    ]
    completed = subprocess.run(command, capture_output=True, timeout=60, check=False)
    if completed.returncode != 0 or not completed.stdout:
        raise RuntimeError((completed.stderr or b"decode_failed")[:240])
    audio = np.frombuffer(completed.stdout, dtype=np.float32)
    if audio.size == 0:
        raise RuntimeError("empty_decode")
    return audio


def _frames(audio: np.ndarray, n_fft: int, hop: int) -> np.ndarray:
    if audio.size < n_fft:
        return np.zeros((0, n_fft), dtype=np.float32)
    count = 1 + (audio.size - n_fft) // hop
    shape = (count, n_fft)
    strides = (audio.strides[0] * hop, audio.strides[0])
    return np.lib.stride_tricks.as_strided(audio, shape=shape, strides=strides).copy()


def _onset_envelope(audio: np.ndarray, hop: int = 512) -> np.ndarray:
    n_fft = 1024
    frames = _frames(audio, n_fft, hop)
    if frames.shape[0] < 2:
        return np.zeros(1, dtype=np.float32)
    window = np.hanning(n_fft).astype(np.float32)
    spectrum = np.abs(np.fft.rfft(frames * window, axis=1))
    flux = np.maximum(0.0, np.diff(spectrum, axis=0, prepend=spectrum[:1])).sum(axis=1)
    peak = float(flux.max())
    if peak > 0:
        flux = flux / peak
    return flux.astype(np.float32)


def _interp_corr(corr: np.ndarray, lag: float) -> float:
    if lag < 1 or lag >= corr.size - 1:
        return 0.0
    left = int(math.floor(lag))
    frac = lag - left
    return float(corr[left] * (1.0 - frac) + corr[left + 1] * frac)


def _comb_score(corr: np.ndarray, bpm: float, hop: int) -> float:
    lag = 60.0 * SAMPLE_RATE / (bpm * hop)
    return (
        _interp_corr(corr, lag)
        + 0.55 * _interp_corr(corr, lag * 2.0)
        + 0.25 * _interp_corr(corr, lag * 3.0)
        + 0.35 * _interp_corr(corr, lag * 0.5)
    )


def _onset_bpm(envelope: np.ndarray, hop: int) -> float | None:
    if envelope.size < 8:
        return None
    threshold = max(0.28, float(np.median(envelope) + 0.35 * np.std(envelope)))
    peaks = []
    for index in range(1, envelope.size - 1):
        if envelope[index] >= threshold and envelope[index] >= envelope[index - 1] and envelope[index] >= envelope[index + 1]:
            if not peaks or index - peaks[-1] >= 4:
                peaks.append(index)
    if len(peaks) < 4:
        return None
    intervals = np.diff(np.array(peaks, dtype=np.float64)) * hop / SAMPLE_RATE
    intervals = intervals[(intervals >= 0.28) & (intervals <= 1.05)]
    if intervals.size < 3:
        return None
    bpm = 60.0 / float(np.median(intervals))
    while bpm < 70:
        bpm *= 2
    while bpm > 180:
        bpm /= 2
    return bpm


def estimate_bpm(audio: np.ndarray) -> dict:
    hop = 512
    envelope = _onset_envelope(audio, hop)
    if envelope.size < 16 or float(envelope.max()) <= 0:
        return {"bpm": None, "confidence": 0.0, "uncertain": True, "candidates": []}
    centered = envelope - envelope.mean()
    corr = np.correlate(centered, centered, mode="full")[centered.size - 1 :]
    if corr[0] > 0:
        corr = corr / corr[0]
    scored = []
    for bpm in np.arange(70.0, 180.5, 0.5):
        scored.append((float(bpm), _comb_score(corr, float(bpm), hop)))
    scored.sort(key=lambda item: item[1], reverse=True)
    best_bpm, best_score = scored[0]
    onset_bpm = _onset_bpm(envelope, hop)
    candidates = [round(item[0], 1) for item in scored[:6]]
    if onset_bpm:
        half = best_bpm / 2.0
        double = best_bpm * 2.0
        options = [best_bpm]
        if 70 <= half <= 180:
            options.append(half)
        if 70 <= double <= 180:
            options.append(double)
        best_bpm = min(options, key=lambda value: abs(value - onset_bpm))
        if onset_bpm not in candidates:
            candidates = [round(onset_bpm, 1)] + candidates
    second = next((score for bpm, score in scored if abs(bpm - best_bpm) > 3), 0.0)
    confidence = max(0.0, min(1.0, (best_score - second) / (abs(best_score) + 1e-9)))
    if onset_bpm and abs(best_bpm - onset_bpm) <= 3:
        confidence = min(1.0, confidence + 0.15)
    return {
        "bpm": round(float(best_bpm), 1),
        "confidence": round(confidence, 3),
        "uncertain": confidence < 0.12,
        "candidates": candidates[:4],
        "onsetBpm": round(onset_bpm, 1) if onset_bpm else None,
    }


def estimate_key(audio: np.ndarray) -> dict:
    if audio.size < SAMPLE_RATE:
        return {"key": None, "confidence": 0.0, "uncertain": True}
    n_fft = 8192
    hop = 4096
    frames = _frames(audio, n_fft, hop)
    if frames.shape[0] == 0:
        return {"key": None, "confidence": 0.0, "uncertain": True}
    window = np.hanning(n_fft)
    spectra = np.abs(np.fft.rfft(frames * window, axis=1))
    freqs = np.fft.rfftfreq(n_fft, 1.0 / SAMPLE_RATE)
    harmonic = np.maximum(0.0, spectra - np.median(spectra, axis=1, keepdims=True))
    chroma_frames = np.zeros((harmonic.shape[0], 12), dtype=np.float64)
    bass_frames = np.zeros((harmonic.shape[0], 12), dtype=np.float64)
    valid = (freqs >= 55) & (freqs <= 2500)
    bass = (freqs >= 55) & (freqs <= 250)
    midi = 69 + 12 * np.log2(np.maximum(freqs, 1e-6) / 440.0)
    pitch_class = np.mod(np.round(midi).astype(int), 12)
    for index, pitch in enumerate(pitch_class):
        if valid[index]:
            chroma_frames[:, int(pitch)] += harmonic[:, index]
        if bass[index]:
            bass_frames[:, int(pitch)] += harmonic[:, index]
    chroma = np.median(chroma_frames, axis=0) + 0.45 * np.median(bass_frames, axis=0)
    if chroma.sum() <= 0:
        return {"key": None, "confidence": 0.0, "uncertain": True}
    chroma = chroma / chroma.sum()
    best_score = -1e9
    second = -1e9
    best_key = None
    for shift in range(12):
        rotated = np.roll(chroma, -shift)
        major = float(np.corrcoef(rotated, MAJOR_PROFILE)[0, 1])
        minor = float(np.corrcoef(rotated, MINOR_PROFILE)[0, 1])
        for score, label in ((major, KEY_NAMES[shift]), (minor, KEY_NAMES[shift] + "m")):
            if score > best_score:
                second = best_score
                best_score = score
                best_key = label
            elif score > second:
                second = score
    confidence = max(0.0, min(1.0, (best_score - second) * 2.5))
    relative = None
    if best_key:
        relative = best_key[:-1] if best_key.endswith("m") else best_key + "m"
    relative_gap = abs(best_score - second)
    return {
        "key": best_key,
        "confidence": round(confidence, 3),
        "uncertain": confidence < 0.28 or best_score < 0.70 or relative_gap < 0.05,
        "score": round(best_score, 3),
        "relativeCandidate": relative,
    }


def silence_edges(audio: np.ndarray, threshold: float = 0.015) -> dict:
    hop = 512
    if audio.size < hop:
        return {"introSilenceSec": None, "outroSilenceSec": None, "uncertain": True}
    frames = audio.size // hop
    rms = np.array([np.sqrt(np.mean(audio[i * hop : (i + 1) * hop] ** 2) + 1e-12) for i in range(frames)])
    active = np.where(rms >= threshold)[0]
    if active.size == 0:
        duration = audio.size / SAMPLE_RATE
        return {"introSilenceSec": round(duration, 2), "outroSilenceSec": round(duration, 2), "uncertain": False}
    intro = active[0] * hop / SAMPLE_RATE
    outro = (frames - 1 - active[-1]) * hop / SAMPLE_RATE
    return {"introSilenceSec": round(float(intro), 2), "outroSilenceSec": round(float(outro), 2), "uncertain": False}


def phrase_markers(bpm: float | None, intro_silence: float | None, duration: float | None, audio: np.ndarray | None = None) -> dict:
    if not bpm or not duration:
        return {"phraseSec": None, "mixInSec": None, "mixOutSec": None, "beatSec": None, "alignment": None, "uncertain": True}
    beat = 60.0 / float(bpm)
    phrase = beat * 32.0
    mix_in = (intro_silence or 0.0) + phrase
    mix_out = max(0.0, duration - phrase)
    bars = duration / (beat * 4.0) if beat else None
    alignment = None
    first_onset = None
    grid_alignment = None
    if audio is not None and audio.size > SAMPLE_RATE:
        envelope = _onset_envelope(audio)
        hop = 512
        period = beat * SAMPLE_RATE / hop
        if envelope.size > 8:
            peak = int(np.argmax(envelope[: min(envelope.size, int(8 * SAMPLE_RATE / hop))]))
            first_onset = peak * hop / SAMPLE_RATE
            phase = abs(((first_onset - (intro_silence or 0.0)) / beat) - round((first_onset - (intro_silence or 0.0)) / beat))
            alignment = round(1.0 - min(1.0, phase * 2.0), 3)
        if envelope.size > 8 and period >= 2:
            best = 0.0
            span = max(1, int(round(period)))
            for offset in range(span):
                indexes = np.arange(offset, envelope.size, period)
                score = float(envelope[np.clip(np.round(indexes).astype(int), 0, envelope.size - 1)].mean())
                if score > best:
                    best = score
            baseline = float(np.median(envelope)) + 1e-9
            grid_alignment = round(max(0.0, min(1.0, best / (best + baseline))), 3)
            if alignment is None:
                alignment = grid_alignment
            elif grid_alignment is not None:
                alignment = round((alignment + grid_alignment) / 2.0, 3)
    return {
        "phraseSec": round(phrase, 2),
        "mixInSec": round(mix_in, 2),
        "mixOutSec": round(mix_out, 2),
        "beatSec": round(beat, 4),
        "bars": round(bars, 2) if bars else None,
        "firstOnsetSec": round(first_onset, 3) if first_onset is not None else None,
        "alignment": alignment,
        "gridAlignment": grid_alignment,
        "uncertain": alignment is None or alignment < 0.55,
        "reason": "phrase_from_measured_bpm_and_onset_alignment",
    }


def analyze_path(path: Path) -> dict:
    probe = probe_file(path)
    if not probe.get("ok"):
        return {"path": str(path), "ok": False, "error": probe.get("error"), "uncertain": True, "analyzerVersion": ANALYZER_VERSION}
    duration = probe.get("durationSec") or 0.0
    start = 20.0 if duration > 50 else 0.0
    window = 40.0 if duration > 45 else max(duration, 8.0)
    try:
        body = decode_mono(path, start=start, duration=window)
        intro = decode_mono(path, start=0.0, duration=min(16.0, max(duration, 1.0)))
        outro_start = max(0.0, duration - 16.0) if duration else 0.0
        outro = decode_mono(path, start=outro_start, duration=min(16.0, max(duration, 1.0)))
    except Exception as error:
        return {"path": str(path), "ok": False, "error": str(error), "probe": probe, "uncertain": True, "analyzerVersion": ANALYZER_VERSION}
    bpm = estimate_bpm(body)
    key = estimate_key(body)
    energy = float(np.sqrt(np.mean(body * body) + 1e-12))
    intro_silence = silence_edges(intro)
    outro_silence = silence_edges(outro)
    phrases = phrase_markers(bpm.get("bpm") if not bpm.get("uncertain") else None, intro_silence.get("introSilenceSec"), duration, body)
    return {
        "path": str(path),
        "ok": True,
        "probe": probe,
        "waveform": {
            "sampleRate": SAMPLE_RATE,
            "analyzedSec": round(body.size / SAMPLE_RATE, 2),
            "rms": round(energy, 5),
            "energy": round(min(100.0, energy * 180.0), 1),
            "peak": round(float(np.max(np.abs(body))), 4),
        },
        "bpm": bpm,
        "key": key,
        "intro": intro_silence,
        "outro": outro_silence,
        "phrase": phrases,
        "decoder": "gyan-ffmpeg-9.1",
        "analyzerVersion": ANALYZER_VERSION,
        "originalModified": False,
    }
