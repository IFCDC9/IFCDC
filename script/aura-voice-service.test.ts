import assert from "node:assert/strict";
import test from "node:test";
import {
  assertVoiceboxLoopback,
  engineMayAdopt,
  getAuraVoiceConfig,
  getAuraVoiceSharedSettings,
  isAuraVoiceFounderRole,
  spokenTextForKind,
  AURA_VOICE_PRIMARY_PROFILE_ID,
} from "../server/hq/auraVoiceConfig.ts";
import {
  completeVoiceJob,
  enqueueVoiceJob,
  getAuraVoiceServiceSnapshot,
  getPublicVoiceJob,
  leaseVoiceJob,
  recordWorkerHeartbeat,
  resetAuraVoiceServiceForTests,
  waitForVoiceJob,
  workerAuthorized,
} from "../server/hq/auraVoiceService.ts";
import { certifyVoiceWav, inspectVoiceWav, validateOfficialVoiceWav } from "../server/hq/auraVoiceboxLocal.ts";

function enablePilot() {
  process.env.AURA_VOICE_SERVICE_ENABLED = "true";
  process.env.AURA_VOICE_LISTENING_APPROVED = "true";
}

function makeWav(seconds: number) {
  const sampleRate = 24000;
  const samples = Math.round(seconds * sampleRate);
  const dataSize = samples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

test("voice service stays disabled by default and Voicebox stays private", () => {
  const previous = process.env.AURA_VOICE_SERVICE_ENABLED;
  process.env.AURA_VOICE_SERVICE_ENABLED = "false";
  const cfg = getAuraVoiceConfig();
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.publicVoicebox, false);
  assert.equal(cfg.productionDeployed, false);
  assert.equal(cfg.primaryProfile, "AURA 2.0");
  if (previous == null) delete process.env.AURA_VOICE_SERVICE_ENABLED;
  else process.env.AURA_VOICE_SERVICE_ENABLED = previous;
});

test("non-loopback Voicebox URLs are refused", () => {
  assert.throws(() => assertVoiceboxLoopback("http://0.0.0.0:17493"), /loopback/);
  assert.equal(assertVoiceboxLoopback("http://127.0.0.1:17493"), "http://127.0.0.1:17493");
});

test("spoken notification and conversation text stay bounded", () => {
  const long = `${"Priority item. ".repeat(40)}`;
  assert.ok(spokenTextForKind(long, "conversation").length <= 280);
  assert.ok(spokenTextForKind(long, "notification").length <= 280);
});

test("worker token comparison rejects missing or wrong credentials", () => {
  const previous = process.env.AURA_VOICE_WORKER_TOKEN;
  process.env.AURA_VOICE_WORKER_TOKEN = "local-test-token";
  assert.equal(workerAuthorized("Bearer local-test-token"), true);
  assert.equal(workerAuthorized("Bearer wrong-token"), false);
  assert.equal(workerAuthorized(undefined), false);
  if (previous == null) delete process.env.AURA_VOICE_WORKER_TOKEN;
  else process.env.AURA_VOICE_WORKER_TOKEN = previous;
});

test("queue lease complete and wait returns Dell worker audio", async () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const job = enqueueVoiceJob("AURA voice bridge check.", "conversation");
  const leased = leaseVoiceJob();
  assert.equal(leased?.job.id, job.id);
  const wav = makeWav(2.4);
  completeVoiceJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    audio: wav,
    durationSec: 2.4,
    latencyMs: 12,
  });
  const done = await waitForVoiceJob(job.id, 1000);
  assert.equal(done.status, "completed");
  assert.equal(done.audio?.length, wav.length);
  const snapshot = getAuraVoiceServiceSnapshot();
  assert.equal(snapshot.worker.online, true);
  const publicJob = getPublicVoiceJob(job.id);
  assert.equal(publicJob?.audioReady, true);
  assert.equal(publicJob?.voiceboxPublic, false);
  resetAuraVoiceServiceForTests();
});

test("offline worker is reported without exposing Voicebox", () => {
  resetAuraVoiceServiceForTests();
  const snapshot = getAuraVoiceServiceSnapshot();
  assert.equal(snapshot.worker.online, false);
  assert.equal(snapshot.publicVoicebox, false);
  resetAuraVoiceServiceForTests();
});

test("shared voice settings stay private and list authorized devices", () => {
  const settings = getAuraVoiceSharedSettings();
  assert.equal(settings.primaryProfile, "AURA 2.0");
  assert.equal(settings.publicVoicebox, false);
  assert.equal(settings.productionDeployed, false);
  assert.equal(settings.progressivePlayback, true);
  assert.equal(settings.streamingSynthesis, false);
  assert.deepEqual(settings.devices, ["dell", "mac", "iphone", "android"]);
  assert.equal(settings.playback.autoplayWithoutGesture, false);
  assert.equal(settings.primaryProfileId, AURA_VOICE_PRIMARY_PROFILE_ID);
  assert.equal(settings.futureEngineMustMatchApprovedSample, true);
  assert.equal(settings.officialBackend, "xpu");
  assert.equal(settings.officialEngine, "Qwen3-TTS-12Hz-1.7B-Base");
  assert.equal(settings.approvedSampleSha256, "A80BF820B40DDBC6E5B52C62FE4E9E94E16DAF078337A139CAD374D80B0C27F9");
  assert.deepEqual(settings.authorizedApplications, ["ifcdc-hq", "aura-command-center", "aura-notifications", "aura-executive-chat"]);
  assert.equal(settings.founderOnly, true);
  assert.equal(settings.asyncSpeech, true);
  assert.equal(isAuraVoiceFounderRole("founder"), true);
  assert.equal(isAuraVoiceFounderRole("owner"), true);
  assert.equal(isAuraVoiceFounderRole("grant_manager"), false);
});

test("async enqueue returns a queued job without waiting for audio", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const job = enqueueVoiceJob("AURA official voice pilot.", "conversation");
  assert.equal(job.status, "queued");
  assert.equal(job.audio, null);
  const publicJob = getPublicVoiceJob(job.id);
  assert.equal(publicJob?.audioReady, false);
  resetAuraVoiceServiceForTests();
});

test("future engines cannot adopt unless they match the approved AURA sample", () => {
  assert.equal(
    engineMayAdopt({
      profileId: AURA_VOICE_PRIMARY_PROFILE_ID,
      completePhrase: true,
      truncated: false,
      founderApproved: true,
      sampleRate: 24000,
      channels: 1,
    }),
    true,
  );
  assert.equal(
    engineMayAdopt({
      profileId: AURA_VOICE_PRIMARY_PROFILE_ID,
      completePhrase: false,
      truncated: true,
      founderApproved: false,
      sampleRate: 48000,
      channels: 1,
    }),
    false,
  );
});

test("truncated WAV audio is rejected", () => {
  const wav = makeWav(0.32);
  assert.equal(inspectVoiceWav(wav).durationSec < 0.4, true);
  assert.throws(() => certifyVoiceWav("Good morning Mr Fahreal this is AURA", wav), /truncated/);
});

test("speech jobs require Founder listening approval", () => {
  resetAuraVoiceServiceForTests();
  process.env.AURA_VOICE_SERVICE_ENABLED = "true";
  process.env.AURA_VOICE_LISTENING_APPROVED = "false";
  assert.throws(() => enqueueVoiceJob("AURA official voice pilot.", "conversation"), /listening_approval/);
  resetAuraVoiceServiceForTests();
});

test("production kill switch blocks speech jobs and leases", () => {
  resetAuraVoiceServiceForTests();
  process.env.AURA_VOICE_SERVICE_ENABLED = "false";
  process.env.AURA_VOICE_LISTENING_APPROVED = "true";
  assert.throws(() => enqueueVoiceJob("AURA official voice pilot.", "conversation"), /disabled/);
  assert.throws(() => leaseVoiceJob(), /disabled/);
  resetAuraVoiceServiceForTests();
});

test("queue rejects work beyond the bounded job limit", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  for (let i = 0; i < 8; i++) enqueueVoiceJob(`AURA queue slot ${i}.`, "conversation");
  assert.throws(() => enqueueVoiceJob("AURA queue overflow.", "conversation"), /queue_full/);
  resetAuraVoiceServiceForTests();
});

test("server rejects non-WAV uploads and oversized audio", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const job = enqueueVoiceJob("AURA official voice pilot.", "conversation");
  const leased = leaseVoiceJob();
  assert.equal(leased?.job.id, job.id);
  assert.throws(() => validateOfficialVoiceWav(Buffer.from("not-a-wav-file")), /wav_invalid/);
  assert.throws(
    () =>
      completeVoiceJob({
        jobId: job.id,
        leaseId: leased!.leaseId,
        audio: Buffer.from("not-a-wav-file-with-enough-bytes-to-pass-length-check!!!!"),
      }),
    /wav_invalid/,
  );
  const huge = Buffer.alloc(2_000_001, 1);
  assert.throws(
    () =>
      completeVoiceJob({
        jobId: job.id,
        leaseId: leased!.leaseId,
        audio: huge,
      }),
    /too_large/,
  );
  resetAuraVoiceServiceForTests();
});

test("official WAV validation requires 24 kHz mono 16-bit PCM", () => {
  const wav = makeWav(1.5);
  const inspected = validateOfficialVoiceWav(wav);
  assert.equal(inspected.sampleRate, 24000);
  const stereo = Buffer.from(wav);
  stereo.writeUInt16LE(2, 22);
  assert.throws(() => validateOfficialVoiceWav(stereo), /mono/);
});
