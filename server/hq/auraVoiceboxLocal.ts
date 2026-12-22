/**
 * Local Voicebox bridge for AURA HQ.
 * Talks only to a loopback Voicebox API. Never exposes Voicebox publicly.
 */
import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  AURA_VOICE_PRIMARY_PROFILE,
  AURA_VOICE_PRIMARY_PROFILE_ID,
  AURA_VOICEBOX_DEFAULT_URL,
  assertVoiceboxLoopback,
  spokenTextForKind as spokenTextForVoiceKind,
  type AuraVoiceKind,
} from "./auraVoiceConfig";

export const AURA_VOICEBOX_PRIMARY_PROFILE = AURA_VOICE_PRIMARY_PROFILE;
export const AURA_VOICEBOX_PRIMARY_PROFILE_ID = AURA_VOICE_PRIMARY_PROFILE_ID;
export { AURA_VOICEBOX_DEFAULT_URL };

export type VoiceboxSpeakKind = AuraVoiceKind;

type CacheEntry = { audio: Buffer; contentType: string; createdAt: number };

const audioCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 24;

function voiceboxBaseUrl(): string {
  return assertVoiceboxLoopback();
}

export function spokenTextForKind(text: string, kind: VoiceboxSpeakKind): string {
  return spokenTextForVoiceKind(text, kind);
}

export function inspectVoiceWav(audio: Buffer): {
  durationSec: number;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  audioFormat: number;
} {
  if (!audio || audio.length < 44) throw new Error("voicebox_wav_invalid");
  if (audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("voicebox_wav_invalid");
  }
  const audioFormat = audio.readUInt16LE(20);
  const channels = audio.readUInt16LE(22);
  const sampleRate = audio.readUInt32LE(24);
  const byteRate = audio.readUInt32LE(28);
  const bitsPerSample = audio.readUInt16LE(34);
  if (byteRate <= 0) throw new Error("voicebox_wav_invalid");
  let offset = 12;
  let dataBytes = Math.max(0, audio.length - 44);
  while (offset + 8 <= audio.length) {
    const chunkId = audio.toString("ascii", offset, offset + 4);
    const chunkSize = audio.readUInt32LE(offset + 4);
    if (chunkId === "data") {
      dataBytes = Math.min(chunkSize, audio.length - offset - 8);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  return { durationSec: dataBytes / byteRate, sampleRate, channels, bitsPerSample, audioFormat };
}

export function validateOfficialVoiceWav(audio: Buffer): { durationSec: number; sampleRate: number } {
  const wav = inspectVoiceWav(audio);
  if (wav.audioFormat !== 1) throw new Error("voice_wav_pcm_required");
  if (wav.channels !== 1) throw new Error("voice_wav_mono_required");
  if (wav.sampleRate !== 24000) throw new Error("voice_wav_sample_rate_required");
  if (wav.bitsPerSample !== 16) throw new Error("voice_wav_16bit_required");
  return { durationSec: wav.durationSec, sampleRate: wav.sampleRate };
}

export function certifyVoiceWav(text: string, audio: Buffer): { durationSec: number } {
  const wav = inspectVoiceWav(audio);
  const words = String(text || "").trim().split(/\s+/).filter(Boolean).length;
  const minDuration = Math.max(1.2, words * 0.22);
  if (wav.durationSec + 1e-6 < minDuration) {
    throw new Error(`voicebox_audio_truncated:${wav.durationSec.toFixed(2)}`);
  }
  return { durationSec: wav.durationSec };
}

function cacheKey(text: string, kind: VoiceboxSpeakKind): string {
  return crypto.createHash("sha256").update(`${AURA_VOICEBOX_PRIMARY_PROFILE}|${kind}|${text}`).digest("hex");
}

function readCache(key: string): CacheEntry | null {
  const hit = audioCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.createdAt > CACHE_TTL_MS) {
    audioCache.delete(key);
    return null;
  }
  return hit;
}

function writeCache(key: string, entry: CacheEntry) {
  audioCache.set(key, entry);
  if (audioCache.size <= CACHE_MAX) return;
  const oldest = [...audioCache.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
  if (oldest) audioCache.delete(oldest[0]);
}

async function voiceboxFetch(pathname: string, init?: RequestInit, timeoutMs = 8_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${voiceboxBaseUrl()}${pathname}`, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getVoiceboxHealth(): Promise<Record<string, unknown>> {
  const started = Date.now();
  try {
    const res = await voiceboxFetch("/health", undefined, 4_000);
    const body = (await res.json()) as Record<string, unknown>;
    return {
      ok: res.ok && body.status === "healthy",
      reachable: res.ok,
      latencyMs: Date.now() - started,
      bind: "127.0.0.1:17493",
      publicExposure: false,
      primaryProfile: AURA_VOICEBOX_PRIMARY_PROFILE,
      health: {
        status: body.status ?? null,
        modelLoaded: body.model_loaded ?? null,
        modelSize: body.model_size ?? null,
        backend: body.backend_variant ?? null,
        gpuAvailable: body.gpu_available ?? null,
      },
    };
  } catch (error) {
    return {
      ok: false,
      reachable: false,
      latencyMs: Date.now() - started,
      bind: "127.0.0.1:17493",
      publicExposure: false,
      primaryProfile: AURA_VOICEBOX_PRIMARY_PROFILE,
      error: error instanceof Error ? error.message : "voicebox_unreachable",
    };
  }
}

export async function resolveAuraVoiceProfile(): Promise<{ id: string; name: string }> {
  const res = await voiceboxFetch("/profiles", undefined, 6_000);
  if (!res.ok) throw new Error("voicebox_profiles_unavailable");
  const profiles = (await res.json()) as Array<{ id: string; name: string }>;
  const primary = profiles.find((p) => p.name === AURA_VOICEBOX_PRIMARY_PROFILE);
  if (!primary) throw new Error("aura_2_0_profile_missing");
  return { id: primary.id, name: primary.name };
}

export async function speakWithAuraVoice(text: string, kind: VoiceboxSpeakKind = "conversation") {
  const spoken = spokenTextForKind(text, kind);
  if (!spoken) throw new Error("speech_text_required");
  const key = cacheKey(spoken, kind);
  const cached = readCache(key);
  if (cached) {
    return {
      audio: cached.audio,
      contentType: cached.contentType,
      spokenText: spoken,
      profile: AURA_VOICEBOX_PRIMARY_PROFILE,
      cached: true,
      latencyMs: 0,
      publicExposure: false,
    };
  }

  const started = Date.now();
  const profile = await resolveAuraVoiceProfile();
  const res = await voiceboxFetch(
    "/v1/audio/speech",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "tts-1",
        input: spoken,
        voice: profile.name,
        response_format: "wav",
      }),
    },
    120_000,
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`voicebox_speech_failed:${res.status}:${detail.slice(0, 180)}`);
  }
  const audio = Buffer.from(await res.arrayBuffer());
  certifyVoiceWav(spoken, audio);
  const contentType = res.headers.get("content-type") || "audio/wav";
  writeCache(key, { audio, contentType, createdAt: Date.now() });
  return {
    audio,
    contentType,
    spokenText: spoken,
    profile: profile.name,
    cached: false,
    latencyMs: Date.now() - started,
    publicExposure: false,
  };
}

export async function ensureVoiceboxRunning(): Promise<Record<string, unknown>> {
  const before = await getVoiceboxHealth();
  if (before.ok) {
    return { ...before, recovered: false, started: false };
  }
  if (process.platform !== "win32") {
    return { ...before, recovered: false, started: false, reason: "local_windows_voicebox_only" };
  }
  const exe = "C:\\Program Files\\Voicebox\\voicebox.exe";
  if (!fs.existsSync(exe)) {
    return { ...before, recovered: false, started: false, reason: "voicebox_not_installed" };
  }
  spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const health = await getVoiceboxHealth();
    if (health.ok) return { ...health, recovered: true, started: true };
  }
  const after = await getVoiceboxHealth();
  return { ...after, recovered: false, started: true, reason: "voicebox_start_timeout" };
}

export function voiceboxEnsureScriptPath(): string {
  return path.join(process.cwd(), "script", "aura-voicebox-ensure.ps1");
}
