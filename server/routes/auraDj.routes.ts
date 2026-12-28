/**
 * Founder-authenticated DJ routes plus Dell worker bridge routes.
 * The local music server and Voicebox stay on loopback.
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { hqAuthRequired } from "../middleware/hqAuth";
import { getAuraDjConfig, getAuraDjSharedSettings } from "../hq/auraDjConfig";
import {
  assertFounderPayload,
  completeDjJob,
  enqueueDjJob,
  failDjJob,
  getAuraDjServiceSnapshot,
  getDjJob,
  getPublicDjJob,
  leaseDjJob,
  recordDjRecovery,
  recordDjWorkerHeartbeat,
  sanitizeDjPayload,
  waitForDjJob,
  workerAuthorized,
} from "../hq/auraDjService";
import type { AuraDjJobKind } from "../hq/auraDjConfig";

const router = Router();

function founderOnly(req: Request, res: Response, next: NextFunction) {
  const role = String(req.hqUser?.role || "").toLowerCase();
  if (role === "owner" || role === "founder") return next();
  return res.status(403).json({ error: "Founder-only AURA DJ access", publicDjServer: false, publicVoicebox: false });
}

function workerGuard(req: Request, res: Response): boolean {
  if (!getAuraDjConfig().workerTokenPresent) {
    res.status(503).json({ error: "dj_worker_token_unconfigured", publicDjServer: false, publicVoicebox: false });
    return false;
  }
  if (!workerAuthorized(req.header("Authorization"))) {
    res.status(401).json({ error: "dj_worker_unauthorized", publicDjServer: false, publicVoicebox: false });
    return false;
  }
  return true;
}

async function runFounderJob(kind: AuraDjJobKind, payload: Record<string, unknown> = {}) {
  const snapshot = getAuraDjServiceSnapshot();
  if (!snapshot.enabled) throw new Error("dj_service_disabled");
  if (!snapshot.worker.online) throw new Error("dj_worker_offline");
  assertFounderPayload(kind, payload);
  const job = enqueueDjJob(kind, payload);
  return waitForDjJob(job.id);
}

router.post("/worker/heartbeat", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  const status = recordDjWorkerHeartbeat({
    djServerOk: Boolean(req.body?.djServerOk),
    voiceboxOk: Boolean(req.body?.voiceboxOk),
    loopbackOnly: req.body?.loopbackOnly !== false,
    ns7Present: Boolean(req.body?.ns7Present),
    liveVerified: Boolean(req.body?.liveVerified),
    snapshot: (req.body?.snapshot && typeof req.body.snapshot === "object" ? req.body.snapshot : {}) as Record<string, unknown>,
  });
  res.json({ ok: true, worker: status, publicDjServer: false, publicVoicebox: false });
});

router.post("/worker/lease", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  if (!getAuraDjConfig().enabled) {
    return res.status(503).json({ error: "dj_service_disabled", publicDjServer: false, publicVoicebox: false });
  }
  const leased = leaseDjJob();
  res.json({ job: leased?.job ?? null, leaseId: leased?.leaseId ?? null, publicDjServer: false });
});

router.post("/worker/complete", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  try {
    const audioBase64 = String(req.body?.audioBase64 || "");
    const job = completeDjJob({
      jobId: String(req.body?.jobId || ""),
      leaseId: String(req.body?.leaseId || ""),
      result: (req.body?.result && typeof req.body.result === "object" ? req.body.result : {}) as Record<string, unknown>,
      audio: audioBase64 ? Buffer.from(audioBase64, "base64") : null,
      contentType: String(req.body?.contentType || "application/json"),
    });
    res.json({ ok: true, jobId: job.id, publicDjServer: false });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "dj_complete_failed", publicDjServer: false });
  }
});

router.post("/worker/fail", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  try {
    const job = failDjJob({
      jobId: String(req.body?.jobId || ""),
      leaseId: String(req.body?.leaseId || ""),
      error: String(req.body?.error || "dj_job_failed"),
    });
    res.json({ ok: true, jobId: job.id, publicDjServer: false });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "dj_fail_failed", publicDjServer: false });
  }
});

router.post("/worker/recovery", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  recordDjRecovery(Boolean(req.body?.ok));
  res.json({ ok: true, publicDjServer: false });
});

const founder = [hqAuthRequired, founderOnly] as const;

router.get("/settings", ...founder, (_req: Request, res: Response) => {
  res.json({ ...getAuraDjSharedSettings(), worker: getAuraDjServiceSnapshot().worker });
});

router.get("/status", ...founder, (_req: Request, res: Response) => {
  const snapshot = getAuraDjServiceSnapshot();
  res.json({
    ok: Boolean(snapshot.enabled && snapshot.worker.online && snapshot.worker.djServerOk),
    ...snapshot,
    publicDjServer: false,
    publicVoicebox: false,
    playbackControl: false,
  });
});

router.get("/jobs/:jobId", ...founder, (req: Request, res: Response) => {
  const job = getPublicDjJob(String(req.params.jobId || ""));
  if (!job) return res.status(404).json({ error: "dj_job_not_found", publicDjServer: false });
  res.json(job);
});

router.get("/jobs/:jobId/audio", ...founder, (req: Request, res: Response) => {
  const job = getDjJob(String(req.params.jobId || ""));
  if (!job || job.status !== "completed" || !job.audio) {
    return res.status(404).json({ error: "dj_audio_unavailable", publicDjServer: false, publicVoicebox: false });
  }
  res.setHeader("Content-Type", job.contentType || "audio/wav");
  res.setHeader("X-AURA-Voice-Public", "false");
  res.setHeader("X-AURA-DJ-Public", "false");
  res.send(job.audio);
});

async function founderJob(req: Request, res: Response, kind: AuraDjJobKind, payload: Record<string, unknown>) {
  try {
    const job = await runFounderJob(kind, payload);
    if (kind === "speak" && job.audio) {
      return res.json({
        ok: true,
        jobId: job.id,
        spoken: (job.result || {}).spoken ?? null,
        audioUrl: `/api/hq/aura/dj/jobs/${job.id}/audio`,
        publicDjServer: false,
        publicVoicebox: false,
      });
    }
    res.json({
      ok: true,
      jobId: job.id,
      result: sanitizeDjPayload(job.result),
      publicDjServer: false,
      publicVoicebox: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "dj_request_failed";
    const status =
      message === "dj_recording_too_large" ? 413
        : message === "dj_queue_full" ? 429
          : message === "dj_recording_invalid" || message === "dj_recording_decode_failed" || message === "dj_recording_too_long" || message === "dj_command_required" || message === "dj_command_too_long" || message === "dj_speak_required" || message === "dj_speak_too_long" ? 400
            : message === "dj_worker_offline" || message === "dj_service_disabled" ? 503
              : 500;
    res.status(status).json({
      ok: false,
      error: message,
      disabled: message === "dj_service_disabled",
      offline: message === "dj_worker_offline",
      publicDjServer: false,
      publicVoicebox: false,
      playbackControl: false,
    });
  }
}

router.post("/search", ...founder, (req, res) => founderJob(req, res, "search", req.body || {}));
router.post("/command", ...founder, (req, res) => founderJob(req, res, "command", { text: String(req.body?.text || "") }));
router.post("/speak", ...founder, (req, res) => founderJob(req, res, "speak", { text: String(req.body?.text || "") }));
router.post("/transcribe", ...founder, (req, res) =>
  founderJob(req, res, "transcribe", {
    audioBase64: String(req.body?.audioBase64 || ""),
    filename: String(req.body?.filename || "ptt.webm"),
  }),
);
router.post("/recover", ...founder, (req, res) => founderJob(req, res, "recover", {}));
router.get("/live", ...founder, (req, res) => founderJob(req, res, "live", {}));
router.get("/session", ...founder, (req, res) => founderJob(req, res, "session", {}));

export default router;
