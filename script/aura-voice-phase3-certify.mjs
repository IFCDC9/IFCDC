/** Isolated Phase 3 voice measurements. Never publishes Voicebox or writes audio into git. */
import fs from "node:fs";
import path from "node:path";

const ORIGIN = "http://127.0.0.1:17493";
const PROFILE_NAME = "AURA 2.0";
const TEXT = "Good morning, Mr. Fahreal. This is AURA. Your voice system is ready for testing.";
const OUT_DIR = path.join(process.env.USERPROFILE || "", "Documents", "AURA-voice-preservation", "AURA-2.0-phase3-2026-12-21");

function inspectWav(bytes) {
  if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF") throw new Error("wav_invalid");
  const byteRate = bytes.readUInt32LE(28);
  return { durationSec: (bytes.length - 44) / byteRate, bytes: bytes.length };
}

async function json(url, init) {
  const res = await fetch(url, { ...init, redirect: "error" });
  const body = await res.json().catch(() => ({}));
  return { res, body };
}

async function resolveProfile() {
  const { res, body } = await json(`${ORIGIN}/profiles`);
  if (!res.ok) throw new Error("profiles_unavailable");
  const matches = (Array.isArray(body) ? body : []).filter((p) => p?.name === PROFILE_NAME);
  if (matches.length !== 1) throw new Error("exactly_one_aura_2_0_profile_required");
  return matches[0].id;
}

async function timedSpeech(profileId, label) {
  const started = Date.now();
  let firstByteMs = null;
  const res = await fetch(`${ORIGIN}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "tts-1", voice: profileId, input: TEXT, response_format: "wav" }),
    redirect: "error",
  });
  const reader = res.body.getReader();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (firstByteMs == null) firstByteMs = Date.now() - started;
    chunks.push(Buffer.from(value));
  }
  const audio = Buffer.concat(chunks);
  if (!res.ok) throw new Error(`speech_http_${res.status}`);
  const wav = inspectWav(audio);
  return { label, status: res.status, firstByteMs, totalMs: Date.now() - started, durationSec: Number(wav.durationSec.toFixed(2)), bytes: wav.bytes };
}

async function timedStream(profileId) {
  const started = Date.now();
  let firstByteMs = null;
  const res = await fetch(`${ORIGIN}/generate/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile_id: profileId, text: TEXT, language: "en", engine: "qwen", model_size: "1.7B", require_downloaded: true }),
    redirect: "error",
  });
  const reader = res.body.getReader();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (firstByteMs == null) firstByteMs = Date.now() - started;
    chunks.push(Buffer.from(value));
  }
  const audio = Buffer.concat(chunks);
  const wav = res.ok ? inspectWav(audio) : { durationSec: 0, bytes: audio.length };
  return { label: "stream-1.7B", status: res.status, firstByteMs, totalMs: Date.now() - started, durationSec: Number(wav.durationSec.toFixed(2)), bytes: wav.bytes };
}

async function generateSize(profileId, modelSize) {
  const started = Date.now();
  const res = await fetch(`${ORIGIN}/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile_id: profileId, text: TEXT, language: "en", engine: "qwen", model_size: modelSize, require_downloaded: true }),
    redirect: "error",
  });
  const body = await res.json().catch(() => ({}));
  return { label: `generate-${modelSize}`, status: res.status, totalMs: Date.now() - started, generationId: body.id || null, duration: body.duration || null };
}

async function restore17b() {
  const res = await fetch(`${ORIGIN}/models/load`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model_name: "qwen-tts-1.7B" }),
    redirect: "error",
  });
  return { status: res.status };
}

const health = await json(`${ORIGIN}/health`);
const accel = await json(`${ORIGIN}/system/accelerator`);
const models = await json(`${ORIGIN}/models/status`);
const profileId = await resolveProfile();
const results = {
  measuredAt: new Date().toISOString(),
  voicebox: {
    status: health.body.status,
    backend: health.body.backend_variant,
    gpuAvailable: health.body.gpu_available,
    modelSize: health.body.model_size,
  },
  accelerator: {
    selected: accel.body.selected,
    reason: accel.body.reason,
  },
  downloadedEngines: (models.body.models || []).filter((m) => m.downloaded && m.engine !== "whisper").map((m) => m.model_name),
  runs: [],
};

results.runs.push(await timedSpeech(profileId, "warm-api-1.7B-1"));
results.runs.push(await timedSpeech(profileId, "warm-api-1.7B-2"));
results.runs.push(await timedStream(profileId));
results.runs.push(await generateSize(profileId, "0.6B"));
results.restore17b = await restore17b();
results.runs.push(await timedSpeech(profileId, "restored-api-1.7B"));

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, "results.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
