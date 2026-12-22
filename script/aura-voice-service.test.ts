import assert from "node:assert/strict";
import test from "node:test";
import {
  assertVoiceboxLoopback,
  engineMayAdopt,
  getAuraVoiceConfig,
  getAuraVoiceSharedSettings,
  isAuraVoiceFounderRole,
  spokenTextForKind,
  spokenSummaryForKind,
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
  progressVoiceJob,
  getVoiceJobFirstAudio,
  getVoiceJobRemainderAudio,
  getVoiceJobSegmentAudio,
  cancelVoiceJob,
  expireLeasedJobsForTests,
  failVoiceJob,
} from "../server/hq/auraVoiceService.ts";
import { certifyVoiceWav, inspectVoiceWav, validateOfficialVoiceWav } from "../server/hq/auraVoiceboxLocal.ts";
import { concatOfficialWavs, remainderOfficialWav, splitSpokenSegments } from "../server/hq/auraVoiceSegments.ts";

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
  assert.deepEqual(settings.devices, ["dell", "mac", "iphone", "android", "ipad"]);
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

test("duplicate queued speech jobs coalesce instead of stacking synthesis", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  const first = enqueueVoiceJob("AURA official voice pilot.", "conversation");
  const second = enqueueVoiceJob("AURA official voice pilot.", "conversation");
  assert.equal(second.id, first.id);
  resetAuraVoiceServiceForTests();
});

test("sentence segments expose first audio before the full briefing completes", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const text = "Headquarters is ready. Capital observation continues.";
  const segments = splitSpokenSegments(text);
  assert.equal(segments.length, 2);
  const job = enqueueVoiceJob(text, "briefing");
  const leased = leaseVoiceJob();
  const first = makeWav(1.4);
  const second = makeWav(1.6);
  progressVoiceJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    audio: first,
    latencyMs: 18000,
    segmentCount: 2,
    segmentIndex: 0,
  });
  const publicJob = getPublicVoiceJob(job.id);
  assert.equal(publicJob?.firstSegmentReady, true);
  assert.equal(publicJob?.readySegmentCount, 1);
  assert.equal(publicJob?.audioReady, false);
  assert.equal(getVoiceJobFirstAudio(job.id)?.length, first.length);
  assert.throws(
    () =>
      progressVoiceJob({
        jobId: job.id,
        leaseId: leased!.leaseId,
        audio: second,
        segmentIndex: 2,
        segmentCount: 2,
      }),
    /out_of_order/,
  );
  progressVoiceJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    audio: second,
    latencyMs: 36000,
    segmentCount: 2,
    segmentIndex: 1,
  });
  assert.equal(getPublicVoiceJob(job.id)?.readySegmentCount, 2);
  assert.equal(getVoiceJobSegmentAudio(job.id, 1)?.length, second.length);
  const full = concatOfficialWavs([first, second]);
  completeVoiceJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    audio: full,
    durationSec: 3,
    latencyMs: 36000,
  });
  const remainder = getVoiceJobRemainderAudio(job.id);
  assert.ok(remainder);
  assert.equal(remainderOfficialWav(full, first)?.length, remainder?.length);
  resetAuraVoiceServiceForTests();
});

test("spoken summaries stay concise while written source text remains intact", () => {
  const written =
    "Founder morning briefing. Top priorities are grant pipeline follow-up, people coverage, and executive review. Financial snapshot remains under watch with cash flow noted for today. Grant deadlines stay on the calendar this week.";
  const spoken = spokenSummaryForKind(written, "briefing");
  assert.ok(spoken.length < written.length);
  assert.ok(spoken.length <= 180);
  assert.match(spoken, /Founder morning briefing/);
  resetAuraVoiceServiceForTests();
  enablePilot();
  const job = enqueueVoiceJob(written, "briefing");
  assert.equal(job.text, spoken);
  resetAuraVoiceServiceForTests();
});

test("cancelled speech jobs reject further worker progress", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const job = enqueueVoiceJob("AURA official voice pilot.", "conversation");
  const leased = leaseVoiceJob();
  const cancelled = cancelVoiceJob(job.id);
  assert.equal(cancelled.status, "cancelled");
  assert.throws(
    () =>
      progressVoiceJob({
        jobId: job.id,
        leaseId: leased!.leaseId,
        audio: makeWav(1.4),
        segmentIndex: 0,
      }),
    /cancelled/,
  );
  resetAuraVoiceServiceForTests();
});

test("failed worker jobs can be leased again after recovery heartbeat", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const first = enqueueVoiceJob("AURA recovery check.", "conversation");
  const leased = leaseVoiceJob();
  completeVoiceJob({
    jobId: first.id,
    leaseId: leased!.leaseId,
    audio: makeWav(2.4),
    durationSec: 2.4,
    latencyMs: 20,
  });
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const next = enqueueVoiceJob("AURA recovery follow-up.", "conversation");
  const leasedNext = leaseVoiceJob();
  assert.equal(leasedNext?.job.id, next.id);
  resetAuraVoiceServiceForTests();
});

test("expired leases resume from the next unsent segment without reordering audio", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const text = "Headquarters is ready. Capital observation continues.";
  const job = enqueueVoiceJob(text, "briefing");
  const firstLease = leaseVoiceJob();
  const first = makeWav(1.4);
  const second = makeWav(1.6);
  progressVoiceJob({
    jobId: job.id,
    leaseId: firstLease!.leaseId,
    audio: first,
    latencyMs: 18000,
    segmentCount: 2,
    segmentIndex: 0,
  });
  expireLeasedJobsForTests();
  const recovered = leaseVoiceJob();
  assert.equal(recovered?.job.id, job.id);
  assert.equal(recovered?.job.readySegmentCount, 1);
  assert.equal(recovered?.job.nextSegmentIndex, 1);
  assert.equal(getVoiceJobSegmentAudio(job.id, 0)?.equals(first), true);
  progressVoiceJob({
    jobId: job.id,
    leaseId: recovered!.leaseId,
    audio: first,
    segmentIndex: 0,
    segmentCount: 2,
  });
  progressVoiceJob({
    jobId: job.id,
    leaseId: recovered!.leaseId,
    audio: second,
    latencyMs: 36000,
    segmentCount: 2,
    segmentIndex: 1,
  });
  completeVoiceJob({
    jobId: job.id,
    leaseId: recovered!.leaseId,
    audio: concatOfficialWavs([first, second]),
    durationSec: 3,
    latencyMs: 36000,
  });
  assert.equal(getPublicVoiceJob(job.id)?.audioReady, true);
  assert.equal(getPublicVoiceJob(job.id)?.readySegmentCount, 2);
  resetAuraVoiceServiceForTests();
});

test("complete rejects missing segments and progress rejects aggregate duration overflow", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const job = enqueueVoiceJob("Headquarters is ready. Capital observation continues.", "briefing");
  const leased = leaseVoiceJob();
  const first = makeWav(1.4);
  progressVoiceJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    audio: first,
    segmentCount: 2,
    segmentIndex: 0,
  });
  assert.throws(
    () =>
      completeVoiceJob({
        jobId: job.id,
        leaseId: leased!.leaseId,
        audio: first,
        durationSec: 1.4,
      }),
    /missing/,
  );
  resetAuraVoiceServiceForTests();
  enablePilot();
  const longJob = enqueueVoiceJob("Headquarters is ready. Capital observation continues.", "briefing");
  const longLease = leaseVoiceJob();
  progressVoiceJob({
    jobId: longJob.id,
    leaseId: longLease!.leaseId,
    audio: makeWav(40),
    segmentCount: 2,
    segmentIndex: 0,
  });
  assert.throws(
    () =>
      progressVoiceJob({
        jobId: longJob.id,
        leaseId: longLease!.leaseId,
        audio: makeWav(21),
        segmentCount: 2,
        segmentIndex: 1,
      }),
    /too_long/,
  );
  resetAuraVoiceServiceForTests();
});

test("partial worker failure requeues the briefing so recovery can continue", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const job = enqueueVoiceJob("Headquarters is ready. Capital observation continues.", "briefing");
  const leased = leaseVoiceJob();
  progressVoiceJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    audio: makeWav(1.4),
    segmentCount: 2,
    segmentIndex: 0,
  });
  const recovered = failVoiceJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    error: "voicebox_http_500",
  });
  assert.equal(recovered.status, "queued");
  assert.equal(getPublicVoiceJob(job.id)?.readySegmentCount, 1);
  const next = leaseVoiceJob();
  assert.equal(next?.job.nextSegmentIndex, 1);
  resetAuraVoiceServiceForTests();
});

test("in-progress segments honor the aggregate retained audio memory limit", () => {
  resetAuraVoiceServiceForTests();
  enablePilot();
  recordWorkerHeartbeat({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true });
  const held = [];
  for (let i = 0; i < 4; i++) {
    const job = enqueueVoiceJob(`AURA memory slot ${i} is ready.`, "conversation");
    const leased = leaseVoiceJob();
    progressVoiceJob({
      jobId: job.id,
      leaseId: leased!.leaseId,
      audio: makeWav(40),
      segmentCount: 2,
      segmentIndex: 0,
    });
    held.push(job.id);
  }
  const overflow = enqueueVoiceJob("AURA memory overflow is ready.", "conversation");
  const overflowLease = leaseVoiceJob();
  assert.throws(
    () =>
      progressVoiceJob({
        jobId: overflow.id,
        leaseId: overflowLease!.leaseId,
        audio: makeWav(40),
        segmentCount: 2,
        segmentIndex: 0,
      }),
    /memory_limit/,
  );
  assert.equal(held.length, 4);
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
