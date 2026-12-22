import test from 'node:test';
import assert from 'node:assert/strict';
import {
  certifySpeech,
  createLocalVoicebox,
  inspectWav,
  phraseIsComplete,
} from './aura-voicebox-local.mjs';

const profile = { id: 'stable-id', name: 'AURA 2.0' };
const TEST_TEXT = 'Good morning, Mr. Fahreal. This is AURA. Your voice system is ready for testing.';

function makeWav(seconds, { silent = false, sampleRate = 24000 } = {}) {
  const samples = Math.round(seconds * sampleRate);
  const dataSize = samples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  if (!silent) {
    for (let i = 0; i < samples; i += 1) buf.writeInt16LE(1200, 44 + i * 2);
  }
  return buf;
}

const completeWav = makeWav(5.4);
const truncatedWav = makeWav(0.32);
const json = x => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
const audio = (wav = completeWav) => new Response(wav, { headers: { 'content-type': 'audio/wav' } });

function mock({
  profiles = [profile],
  speech = () => audio(),
  transcript = 'Good morning Mr Farrell this is Aura your voice system is ready for testing',
} = {}) {
  return async (url, options) => {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:17493');
    assert.equal(options.redirect, 'error');
    if (url.endsWith('/profiles')) return json(profiles);
    if (url.endsWith('/transcribe')) {
      assert.equal(options.method, 'POST');
      return json({ text: transcript, duration: 5.4 });
    }
    assert.equal(url, 'http://127.0.0.1:17493/v1/audio/speech');
    assert.equal(options.method, 'POST');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'tts-1');
    assert.equal(body.voice, 'stable-id');
    assert.equal(body.response_format, 'wav');
    assert.equal(typeof body.input, 'string');
    return speech();
  };
}

test('resolves exact profile and certifies complete WAV speech', async () => {
  const v = createLocalVoicebox({ fetchImpl: mock({ profiles: [{ id: 'old', name: 'AURA' }, profile] }) });
  assert.equal(await v.resolveProfile(), 'stable-id');
  const result = await v.synthesize(TEST_TEXT);
  assert.equal(result.audio.length, completeWav.length);
  assert.equal(result.certification.transcript.includes('ready for testing'), true);
});

test('rejects missing or duplicate profiles', async () => {
  for (const profiles of [[], [profile, { ...profile, id: 'duplicate' }]]) {
    await assert.rejects(createLocalVoicebox({ fetchImpl: mock({ profiles }) }).synthesize('hello'), /Exactly one/);
  }
});

test('rejects invalid text without network', async () => {
  const v = createLocalVoicebox({ fetchImpl: () => assert.fail('network used') });
  for (const text of ['', ' ', null, 'x'.repeat(1001)]) await assert.rejects(v.synthesize(text), /Speech text/);
});

test('rejects HTTP error, wrong content, and oversized audio', async () => {
  for (const [fn, pattern] of [
    [() => new Response('no', { status: 503 }), /HTTP 503/],
    [() => json({ error: 'not audio' }), /WAV/],
    [() => new Response('no', { headers: { 'content-type': 'audio/wav' } }), /WAV/],
    [() => new Response(completeWav, { headers: { 'content-type': 'audio/wav', 'content-length': String(20 * 1024 * 1024) } }), /too large/],
  ]) await assert.rejects(createLocalVoicebox({ fetchImpl: mock({ speech: fn }) }).synthesize(TEST_TEXT), pattern);
});

test('rejects truncated audio even when the WAV header is valid', async () => {
  const v = createLocalVoicebox({ fetchImpl: mock({ speech: () => audio(truncatedWav), transcript: 'you' }) });
  await assert.rejects(v.synthesize(TEST_TEXT), /truncated/);
});

test('rejects complete-length audio that does not speak the phrase', async () => {
  const v = createLocalVoicebox({
    fetchImpl: mock({ transcript: 'Good boy good boy good good good' }),
  });
  await assert.rejects(v.synthesize(TEST_TEXT), /complete phrase/);
});

test('phrase certification accepts Whisper name variants and rejects reference bleed', () => {
  assert.equal(phraseIsComplete(TEST_TEXT, 'Good morning Mr Farrell. This is Aura. Your voice system is ready for testing.'), true);
  assert.equal(phraseIsComplete(TEST_TEXT, 'whether people are bright about broadway hot honey chicken'), false);
  assert.equal(inspectWav(completeWav).durationSec > 5, true);
  assert.throws(() => certifySpeech({ text: TEST_TEXT, audio: truncatedWav, transcript: 'you' }), /truncated/);
});

test('serializes generation and recovers after failure', async () => {
  let release; let entered;
  const ready = new Promise(r => { entered = r; });
  const wait = new Promise(r => { release = r; });
  let calls = 0;
  const v = createLocalVoicebox({
    fetchImpl: mock({
      speech: async () => {
        if (++calls === 1) { entered(); await wait; return new Response('', { status: 500 }); }
        return audio();
      },
    }),
  });
  const first = v.synthesize(TEST_TEXT); await ready;
  await assert.rejects(v.synthesize(TEST_TEXT), /busy/);
  release(); await assert.rejects(first, /HTTP 500/);
  const recovered = await v.synthesize(TEST_TEXT);
  assert.equal(recovered.audio.length, completeWav.length);
});
