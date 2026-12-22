/** Isolated Dell-side speech adapter. Never binds a network listener. Node >=20. */
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';

const ORIGIN = 'http://127.0.0.1:17493';
const PROFILE = 'AURA 2.0';
const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const TEST_TEXT = 'Good morning, Mr. Fahreal. This is AURA. Your voice system is ready for testing.';
const NAME_ALIASES = {
  fahreal: ['fahreal', 'farrell', 'farrio', 'fibreo', 'farreal'],
  aura: ['aura', 'ora'],
};

export function normalizeSpeech(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inspectWav(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 44) throw new Error('Voicebox did not return WAV audio');
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Voicebox did not return WAV audio');
  }
  const format = bytes.readUInt16LE(20);
  const channels = bytes.readUInt16LE(22);
  const sampleRate = bytes.readUInt32LE(24);
  const byteRate = bytes.readUInt32LE(28);
  const bits = bytes.readUInt16LE(34);
  if (format !== 1 || channels < 1 || sampleRate < 8000 || bits !== 16 || byteRate <= 0) {
    throw new Error('Voicebox WAV header is invalid');
  }
  let offset = 12;
  let dataBytes = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = bytes.toString('ascii', offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      dataBytes = Math.min(chunkSize, bytes.length - offset - 8);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (dataBytes < 2) throw new Error('Voicebox WAV contains no audio samples');
  const durationSec = dataBytes / byteRate;
  let peak = 0;
  let sum = 0;
  let samples = 0;
  const start = bytes.length - dataBytes;
  for (let i = start; i + 1 < bytes.length; i += 2) {
    const sample = Math.abs(bytes.readInt16LE(i));
    sum += sample;
    if (sample > peak) peak = sample;
    samples += 1;
  }
  return {
    durationSec,
    sampleRate,
    channels,
    bits,
    peak,
    meanAbs: samples ? sum / samples : 0,
    dataBytes,
  };
}

export function minimumDurationSec(text) {
  const words = normalizeSpeech(text).split(' ').filter(Boolean).length;
  return Math.max(1.6, Number((words * 0.28).toFixed(2)));
}

function tokenPresent(heard, token) {
  const aliases = NAME_ALIASES[token] || [token];
  return aliases.some(alias => heard.split(' ').includes(alias) || heard.includes(alias));
}

export function phraseIsComplete(expected, heard) {
  const want = normalizeSpeech(expected);
  const got = normalizeSpeech(heard);
  if (!want || !got) return false;
  if ((got.includes('broadway') || got.includes('chicken') || got.includes('honey')) && !want.includes('broadway')) {
    return false;
  }
  const required = want.split(' ').filter(word => word.length >= 4 || word === 'aura');
  if (!required.length) return got.includes(want);
  const hits = required.filter(word => tokenPresent(got, word)).length;
  return hits / required.length >= 0.75;
}

export function certifySpeech({ text, audio, transcript }) {
  const wav = inspectWav(audio);
  if (wav.peak < 400 || wav.meanAbs < 80) throw new Error('Generated audio is silent or too quiet');
  const minDuration = minimumDurationSec(text);
  if (wav.durationSec + 1e-6 < minDuration) {
    throw new Error(`Generated audio is truncated (${wav.durationSec.toFixed(2)}s < ${minDuration.toFixed(2)}s)`);
  }
  if (!phraseIsComplete(text, transcript)) {
    throw new Error('Generated audio did not speak the complete phrase');
  }
  return { ...wav, transcript: String(transcript || '').trim(), minDurationSec: minDuration };
}

export function createLocalVoicebox({ fetchImpl = fetch, timeoutMs = 120_000 } = {}) {
  let inFlight = false;
  async function request(path, options, limit) {
    const response = await fetchImpl(ORIGIN + path, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Voicebox HTTP ${response.status}`);
    }
    return { bytes: await readBounded(response, limit), type: response.headers.get('content-type') || '' };
  }
  async function resolveProfile() {
    const { bytes } = await request('/profiles', { method: 'GET' }, MAX_JSON_BYTES);
    const profiles = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(profiles)) throw new Error('Unexpected Voicebox profile response');
    const matches = profiles.filter(p => p?.name === PROFILE);
    if (matches.length !== 1 || typeof matches[0].id !== 'string' || !matches[0].id.trim()) {
      throw new Error('Exactly one AURA 2.0 profile is required');
    }
    return matches[0].id;
  }
  async function transcribe(audio) {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: 'audio/wav' }), 'speech.wav');
    form.append('language', 'en');
    form.append('model', 'base');
    const { bytes } = await request('/transcribe', { method: 'POST', body: form }, MAX_JSON_BYTES);
    const payload = JSON.parse(bytes.toString('utf8'));
    if (!payload || typeof payload.text !== 'string') throw new Error('Voicebox transcription failed');
    return payload.text;
  }
  async function synthesize(text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) throw new Error('Speech text must contain 1–1000 characters');
    if (inFlight) throw new Error('Voicebox busy');
    inFlight = true;
    try {
      const profileId = await resolveProfile();
      const start = performance.now();
      const { bytes, type } = await request('/v1/audio/speech', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'tts-1', voice: profileId, input: text, response_format: 'wav' }),
      }, MAX_AUDIO_BYTES);
      if (!/^audio\/(wav|wave|x-wav)(;|$)/i.test(type)) throw new Error('Voicebox did not return WAV audio');
      inspectWav(bytes);
      const transcript = await transcribe(bytes);
      const certification = certifySpeech({ text, audio: bytes, transcript });
      return { audio: bytes, elapsedMs: Math.round(performance.now() - start), certification };
    } finally { inFlight = false; }
  }
  return { resolveProfile, synthesize, transcribe };
}

async function readBounded(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Voicebox response too large');
  }
  if (!response.body) throw new Error('Voicebox returned no body');
  const reader = response.body.getReader();
  let total = 0;
  const chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error('Voicebox response too large');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function main() {
  const [command, output, extra] = process.argv.slice(2);
  const voice = createLocalVoicebox();
  if (command === 'check' && !output) {
    await voice.resolveProfile();
    console.log('AURA 2.0 profile: verified locally. Speech not tested.');
  } else if (command === 'sample' && output && !extra && /\.wav$/i.test(output)) {
    const { audio, elapsedMs, certification } = await voice.synthesize(TEST_TEXT);
    await writeFile(output, audio, { flag: 'wx' });
    console.log(JSON.stringify({
      profile: PROFILE,
      elapsedMs,
      bytes: audio.length,
      durationSec: Number(certification.durationSec.toFixed(2)),
      transcript: certification.transcript,
      status: 'certified',
    }));
  } else {
    throw new Error('Usage: node script/aura-voicebox-local.mjs check | sample <new-output.wav>');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error('AURA voice verification failed:', err.message); process.exitCode = 1; });
}
