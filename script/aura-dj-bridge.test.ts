import assert from "node:assert/strict";
import test from "node:test";
import {
  assertDjLoopback,
  getAuraDjConfig,
  getAuraDjSharedSettings,
} from "../server/hq/auraDjConfig.ts";
import {
  completeDjJob,
  enqueueDjJob,
  getAuraDjServiceSnapshot,
  leaseDjJob,
  recordDjWorkerHeartbeat,
  resetAuraDjServiceForTests,
  sanitizeDjPayload,
  waitForDjJob,
  workerAuthorized,
} from "../server/hq/auraDjService.ts";
import { AURA_DJ_LIMITS, chooseRecordingFormat, sanitizeRecordingFilename } from "../shared/auraDjLimits.ts";
import { createPushToTalkController, type RecorderLike } from "../shared/auraDjPushToTalk.ts";

test("DJ bridge stays disabled by default and private", () => {
  const previous = process.env.AURA_DJ_SERVICE_ENABLED;
  process.env.AURA_DJ_SERVICE_ENABLED = "false";
  const cfg = getAuraDjConfig();
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.publicDjServer, false);
  assert.equal(cfg.publicVoicebox, false);
  assert.equal(cfg.founderOnly, true);
  assert.equal(cfg.playbackControl, false);
  assert.equal(getAuraDjSharedSettings().autoDeploy, false);
  process.env.AURA_DJ_SERVICE_ENABLED = previous;
});

test("non-loopback DJ URLs are refused", () => {
  assert.throws(() => assertDjLoopback("http://0.0.0.0:8770"), /loopback/);
  assert.equal(assertDjLoopback("http://127.0.0.1:8770"), "http://127.0.0.1:8770");
});

test("worker heartbeat expires into offline status", () => {
  resetAuraDjServiceForTests();
  recordDjWorkerHeartbeat({
    djServerOk: true,
    voiceboxOk: true,
    loopbackOnly: true,
    ns7Present: false,
    liveVerified: false,
    snapshot: { session: { mood: "party" }, preferences: { likedMoods: { party: 1 } } },
  });
  const online = getAuraDjServiceSnapshot();
  assert.equal(online.worker.online, true);
  assert.equal(online.session?.mood, "party");
  assert.equal(online.preferences?.likedMoods?.party, 1);
});

test("queued DJ jobs lease and complete without exposing files", async () => {
  resetAuraDjServiceForTests();
  process.env.AURA_DJ_SERVICE_ENABLED = "true";
  const job = enqueueDjJob("search", { artist: "Ciara" });
  const leased = leaseDjJob();
  assert.equal(leased?.job.id, job.id);
  completeDjJob({
    jobId: job.id,
    leaseId: leased!.leaseId,
    result: { tracks: [{ title: "Body Party", path: "C:\\\\secret\\\\track.mp3", bpm: 134 }] },
  });
  const finished = await waitForDjJob(job.id, 1000);
  const sanitized = sanitizeDjPayload(finished.result) as { tracks: Array<Record<string, unknown>> };
  assert.equal(sanitized.tracks[0].title, "Body Party");
  assert.equal(sanitized.tracks[0].path, undefined);
  process.env.AURA_DJ_SERVICE_ENABLED = "false";
});

test("worker authorization rejects missing tokens", () => {
  const previous = process.env.AURA_DJ_WORKER_TOKEN;
  process.env.AURA_DJ_WORKER_TOKEN = "test-dj-worker-token";
  assert.equal(workerAuthorized(undefined), false);
  assert.equal(workerAuthorized("Bearer wrong-token-value"), false);
  assert.equal(workerAuthorized("Bearer test-dj-worker-token"), true);
  process.env.AURA_DJ_WORKER_TOKEN = previous;
});

test("disabled service is not reported as offline", () => {
  resetAuraDjServiceForTests();
  const previous = process.env.AURA_DJ_SERVICE_ENABLED;
  process.env.AURA_DJ_SERVICE_ENABLED = "false";
  const snapshot = getAuraDjServiceSnapshot();
  assert.equal(snapshot.enabled, false);
  assert.equal(snapshot.disabled, true);
  assert.equal(snapshot.offline, false);
  assert.equal(snapshot.serviceState, "disabled");
  assert.equal(snapshot.founderOnly, true);
  assert.equal(snapshot.playbackControl, false);
  process.env.AURA_DJ_SERVICE_ENABLED = previous;
});

test("enabled bridge reports offline when the worker is missing", () => {
  resetAuraDjServiceForTests();
  const previous = process.env.AURA_DJ_SERVICE_ENABLED;
  process.env.AURA_DJ_SERVICE_ENABLED = "true";
  const snapshot = getAuraDjServiceSnapshot();
  assert.equal(snapshot.enabled, true);
  assert.equal(snapshot.disabled, false);
  assert.equal(snapshot.offline, true);
  assert.equal(snapshot.serviceState, "offline");
  process.env.AURA_DJ_SERVICE_ENABLED = previous;
});

test("recording formats follow iPhone Safari and Android Chrome support", () => {
  assert.deepEqual(chooseRecordingFormat((mime) => mime === "audio/mp4"), { mime: "audio/mp4", filename: "ptt.mp4" });
  assert.deepEqual(
    chooseRecordingFormat((mime) => mime === "audio/webm;codecs=opus" || mime === "audio/webm"),
    { mime: "audio/webm;codecs=opus", filename: "ptt.webm" },
  );
  assert.equal(sanitizeRecordingFilename("ptt.m4a"), "ptt.mp4");
  assert.throws(() => sanitizeRecordingFilename("../secret.wav"), /dj_recording_invalid/);
});

test("queue and upload limits reject extra DJ work", () => {
  resetAuraDjServiceForTests();
  const previous = process.env.AURA_DJ_SERVICE_ENABLED;
  process.env.AURA_DJ_SERVICE_ENABLED = "true";
  for (let index = 0; index < AURA_DJ_LIMITS.maxQueuedJobs; index += 1) {
    enqueueDjJob("search", { artist: `Artist ${index}` });
  }
  assert.throws(() => enqueueDjJob("search", { artist: "Overflow" }), /dj_queue_full/);
  resetAuraDjServiceForTests();
  const oversized = Buffer.alloc(AURA_DJ_LIMITS.maxUploadBytes + 1, 1).toString("base64");
  assert.throws(
    () => enqueueDjJob("transcribe", { audioBase64: oversized, filename: "ptt.mp4" }),
    /dj_recording_too_large/,
  );
  const accepted = enqueueDjJob("transcribe", {
    audioBase64: Buffer.from("safari-clip").toString("base64"),
    filename: "ptt.mp4",
  });
  assert.equal(accepted.payload.filename, "ptt.mp4");
  process.env.AURA_DJ_SERVICE_ENABLED = previous;
});

function fakeRecorder(mime: string): RecorderLike & { stopped: boolean } {
  const recorder: RecorderLike & { stopped: boolean } = {
    mimeType: mime,
    state: "inactive",
    stopped: false,
    start() {
      recorder.state = "recording";
    },
    stop() {
      recorder.stopped = true;
      recorder.state = "inactive";
      recorder.onstop?.();
    },
    ondataavailable: null,
    onstop: null,
    onerror: null,
  };
  return recorder;
}

test("push-to-talk cancel before the microphone opens stops tracks", async () => {
  let resolveStream: ((stream: { getTracks: () => Array<{ stop: () => void }> }) => void) | null = null;
  const stopped: number[] = [];
  const stream = { getTracks: () => [{ stop: () => stopped.push(1) }] };
  const submitted: string[] = [];
  const controller = createPushToTalkController({
    getUserMedia: () => new Promise((resolve) => {
      resolveStream = resolve;
    }),
    createRecorder: (_stream, mime) => fakeRecorder(mime),
    isTypeSupported: (mime) => mime === "audio/mp4",
    onSubmit: (_blob, filename) => {
      submitted.push(filename);
    },
    onError: () => undefined,
  });
  const pending = controller.begin();
  controller.cancel();
  resolveStream?.(stream);
  await pending;
  assert.equal(stopped.length, 1);
  assert.deepEqual(submitted, []);
});

test("push-to-talk submits the Safari recording format and stops the microphone", async () => {
  let now = 1_000;
  const stopped: number[] = [];
  const submitted: Array<{ filename: string; size: number }> = [];
  const stream = { getTracks: () => [{ stop: () => stopped.push(1) }] };
  let recorder: RecorderLike | null = null;
  const controller = createPushToTalkController({
    getUserMedia: async () => stream,
    createRecorder: (_stream, mime) => {
      recorder = fakeRecorder(mime);
      return recorder;
    },
    isTypeSupported: (mime) => mime === "audio/mp4",
    now: () => now,
    makeBlob: (parts, type) => ({
      size: parts.reduce((sum, part) => sum + part.size, 0),
      type,
    }),
    onSubmit: (blob, filename) => {
      submitted.push({ filename, size: blob.size });
    },
    onError: (error) => {
      throw error;
    },
  });
  await controller.begin();
  recorder?.ondataavailable?.({ data: { size: 12 } });
  now = 1_800;
  controller.release();
  assert.equal(stopped.length, 1);
  assert.deepEqual(submitted, [{ filename: "ptt.mp4", size: 12 }]);
});
