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
