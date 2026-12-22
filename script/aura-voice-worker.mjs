/** Dell outbound AURA Voice worker. Connects to HQ; Voicebox stays on loopback. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const LOCAL_ENV = path.join(process.cwd(), ".env.aura-voice.local");

function loadLocalEnv() {
  if (!fs.existsSync(LOCAL_ENV)) return;
  for (const raw of fs.readFileSync(LOCAL_ENV, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (process.env[key] == null || process.env[key] === "") process.env[key] = value;
  }
}

function loopbackOrigin(raw) {
  const parsed = new URL(raw || "http://127.0.0.1:17493");
  const host = parsed.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1"].includes(host) || parsed.protocol !== "http:") {
    throw new Error("voicebox_must_remain_loopback");
  }
  return parsed.origin;
}

function inspectWav(bytes) {
  if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("voicebox_wav_invalid");
  }
  const byteRate = bytes.readUInt32LE(28);
  return { durationSec: (bytes.length - 44) / byteRate };
}

function certify(text, bytes) {
  const wav = inspectWav(bytes);
  const words = String(text || "").trim().split(/\s+/).filter(Boolean).length;
  const minDuration = Math.max(1.2, words * 0.22);
  if (wav.durationSec + 1e-6 < minDuration) throw new Error("voicebox_audio_truncated");
  return wav;
}

async function hq(pathname, token, body) {
  const base = String(process.env.AURA_VOICE_HQ_URL || "http://127.0.0.1:5000").replace(/\/$/, "");
  const response = await fetch(`${base}/api/hq/aura/voicebox${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? {}),
    redirect: "error",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `hq_http_${response.status}`);
  return payload;
}

async function voiceboxHealth(origin) {
  const response = await fetch(`${origin}/health`, { redirect: "error" });
  const body = await response.json();
  return response.ok && body.status === "healthy" && body.model_loaded !== false;
}

async function resolveSynthesisOrigin() {
  const cpu = loopbackOrigin(process.env.AURA_VOICEBOX_URL);
  const preferXpu = ["1", "true", "yes"].includes(String(process.env.AURA_VOICE_PREFER_XPU || "").trim().toLowerCase());
  if (!preferXpu) return cpu;
  try {
    const xpu = loopbackOrigin(process.env.AURA_VOICE_XPU_URL || "http://127.0.0.1:17494");
    if (await voiceboxHealth(xpu)) return xpu;
  } catch {
    // Fall back to the preserved CPU Voicebox path.
  }
  return cpu;
}

function profileList(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") return [payload];
  return [];
}

async function resolveProfile(origin) {
  const response = await fetch(`${origin}/profiles`, { redirect: "error" });
  const profiles = profileList(await response.json());
  const matches = profiles.filter((p) => p?.name === "AURA 2.0" || p?.id === "9e87ec7a-a5c7-43c8-9b6c-af57a55899ec");
  if (matches.length !== 1) throw new Error("exactly_one_aura_2_0_profile_required");
  if (matches[0].id !== "9e87ec7a-a5c7-43c8-9b6c-af57a55899ec") throw new Error("aura_official_profile_mismatch");
  return matches[0].id;
}

const HEARTBEAT_INTERVAL_MS = 5_000;
const SEGMENT_MAX_CHARS = 90;
const audioCache = new Map();
const CACHE_MAX = 16;
let synthLock = Promise.resolve();

function splitSpokenSegments(text, maxChars = SEGMENT_MAX_CHARS) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const sentences = cleaned.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
  const segments = [];
  for (const sentence of sentences.length ? sentences : [cleaned]) {
    if (sentence.length <= maxChars) {
      segments.push(sentence);
      continue;
    }
    let current = "";
    for (const word of sentence.split(" ")) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > maxChars && current) {
        segments.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) segments.push(current);
  }
  return segments;
}

function concatWavs(parts) {
  if (parts.length === 1) return parts[0];
  const pcm = Buffer.concat(parts.map((part) => {
    let offset = 12;
    while (offset + 8 <= part.length) {
      const chunkId = part.toString("ascii", offset, offset + 4);
      const size = part.readUInt32LE(offset + 4);
      if (chunkId === "data") return part.subarray(offset + 8, offset + 8 + size);
      offset += 8 + size + (size % 2);
    }
    throw new Error("voicebox_wav_invalid");
  }));
  const header = Buffer.from(parts[0].subarray(0, 44));
  header.writeUInt32LE(36 + pcm.length, 4);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function cacheGet(text) {
  return audioCache.get(text) || null;
}

function cacheSet(text, value) {
  audioCache.set(text, value);
  if (audioCache.size <= CACHE_MAX) return;
  const oldest = audioCache.keys().next().value;
  if (oldest) audioCache.delete(oldest);
}

function withSynthLock(work) {
  const run = synthLock.then(work, work);
  synthLock = run.then(() => undefined, () => undefined);
  return run;
}

async function sendHeartbeat(token, voiceboxOk) {
  await hq("/worker/heartbeat", token, { voiceboxOk, profile: "AURA 2.0", loopbackOnly: true });
}

async function withHeartbeats(token, voiceboxOk, work) {
  await sendHeartbeat(token, voiceboxOk);
  const timer = setInterval(() => {
    void sendHeartbeat(token, voiceboxOk).catch(() => undefined);
  }, HEARTBEAT_INTERVAL_MS);
  try {
    return await work();
  } finally {
    clearInterval(timer);
    await sendHeartbeat(token, voiceboxOk).catch(() => undefined);
  }
}

async function synthesize(origin, profileId, text) {
  const started = Date.now();
  const response = await fetch(`${origin}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "tts-1", voice: profileId, input: text, response_format: "wav" }),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`voicebox_http_${response.status}`);
  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length > 2_000_000) throw new Error("voice_audio_too_large");
  const wav = certify(text, audio);
  return { audio, durationSec: wav.durationSec, latencyMs: Date.now() - started };
}

export async function runWorkerCycle({ once = false } = {}) {
  loadLocalEnv();
  const token = String(process.env.AURA_VOICE_WORKER_TOKEN || "").trim();
  if (!token) throw new Error("voice_worker_token_unconfigured");
  const origin = await resolveSynthesisOrigin();
  const voiceboxOk = await voiceboxHealth(origin);
  await sendHeartbeat(token, voiceboxOk);
  if (!voiceboxOk) return { idle: true, voiceboxOk: false };
  const leased = await hq("/worker/lease", token, {});
  if (!leased.job) return { idle: true, voiceboxOk: true };
  try {
    if (leased.job.profile !== "AURA 2.0") throw new Error("voice_profile_rejected");
    const spoken = await withHeartbeats(token, voiceboxOk, async () => {
      return withSynthLock(async () => {
        const segments = splitSpokenSegments(leased.job.text);
        const resumeFrom = Math.max(0, Number(leased.job.readySegmentCount || leased.job.nextSegmentIndex || 0));
        const cached = cacheGet(leased.job.text);
        if (cached?.parts?.length) {
          if (segments.length > 1) {
            for (let i = resumeFrom; i < cached.parts.length; i++) {
              await hq("/worker/progress", token, {
                jobId: leased.job.id,
                leaseId: leased.leaseId,
                segmentIndex: i,
                audioBase64: cached.parts[i].toString("base64"),
                latencyMs: 0,
                segmentCount: cached.parts.length,
              });
            }
          }
          return cached;
        }
        const profileId = await resolveProfile(origin);
        const started = Date.now();
        const parts = [];
        for (let i = 0; i < segments.length; i++) {
          const piece = await synthesize(origin, profileId, segments[i]);
          parts.push(piece.audio);
          if (segments.length > 1 && i >= resumeFrom) {
            await hq("/worker/progress", token, {
              jobId: leased.job.id,
              leaseId: leased.leaseId,
              segmentIndex: i,
              audioBase64: piece.audio.toString("base64"),
              latencyMs: Date.now() - started,
              segmentCount: segments.length,
            });
          }
        }
        const audio = concatWavs(parts);
        if (audio.length > 2_000_000) throw new Error("voice_audio_too_large");
        const wav = certify(leased.job.text, audio);
        const result = {
          audio,
          durationSec: wav.durationSec,
          latencyMs: Date.now() - started,
          parts,
          cached: false,
        };
        cacheSet(leased.job.text, { ...result, cached: true, latencyMs: 0 });
        return result;
      });
    });
    await hq("/worker/complete", token, {
      jobId: leased.job.id,
      leaseId: leased.leaseId,
      audioBase64: spoken.audio.toString("base64"),
      contentType: "audio/wav",
      latencyMs: spoken.latencyMs,
      durationSec: spoken.durationSec,
    });
    return { idle: false, jobId: leased.job.id, durationSec: spoken.durationSec, latencyMs: spoken.latencyMs, cached: Boolean(spoken.cached) };
  } catch (error) {
    await hq("/worker/fail", token, {
      jobId: leased.job.id,
      leaseId: leased.leaseId,
      error: error instanceof Error ? error.message : "voice_worker_failed",
    }).catch(() => undefined);
    throw error;
  }
}

async function main() {
  const once = process.argv.includes("--once");
  if (once) {
    const result = await runWorkerCycle({ once: true });
    console.log(JSON.stringify({ ok: true, ...result, voiceboxPublic: false }));
    return;
  }
  console.log("AURA voice worker started. Voicebox remains loopback-only.");
  for (;;) {
    try {
      await runWorkerCycle();
    } catch (error) {
      console.error("AURA voice worker cycle failed:", error instanceof Error ? error.message : "unknown");
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error("AURA voice worker failed:", error instanceof Error ? error.message : "unknown");
    process.exitCode = 1;
  });
}
