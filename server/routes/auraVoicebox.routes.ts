/**
 * Founder/HQ authenticated Voicebox routes plus Dell worker bridge routes.
 * Voicebox itself stays on loopback. These routes never publish the Voicebox API.
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { hqAuthRequired, requireHQModule } from "../middleware/hqAuth";
import { auraExecutiveChat, getAuraProductionCoreStatus } from "../lib/ifcdc";
import { buildAuraExecutiveContext } from "../hq/auraExecutiveContext";
import { getAuraVoiceConfig, getAuraVoiceSharedSettings, isAuraVoiceFounderRole, type AuraVoiceKind } from "../hq/auraVoiceConfig";
import {
  assertVoiceOperationsAllowed,
  completeVoiceJob,
  enqueueVoiceJob,
  failVoiceJob,
  getAuraVoiceServiceSnapshot,
  getPublicVoiceJob,
  getVoiceJob,
  getVoiceJobFirstAudio,
  getVoiceJobRemainderAudio,
  getVoiceJobSegmentAudio,
  cancelVoiceJob,
  leaseVoiceJob,
  progressVoiceJob,
  recordWorkerHeartbeat,
  waitForVoiceJob,
  workerAuthorized,
} from "../hq/auraVoiceService";
import { ensureVoiceboxRunning, getVoiceboxHealth, AURA_VOICEBOX_PRIMARY_PROFILE } from "../hq/auraVoiceboxLocal";

const router = Router();
function founderOnly(req: Request, res: Response, next: NextFunction) {
  if (!isAuraVoiceFounderRole(req.hqUser?.role)) {
    res.status(403).json({ error: "voice_founder_only", voiceboxPublic: false });
    return;
  }
  next();
}

function wantsAsync(req: Request): boolean {
  return req.body?.async !== false;
}

function workerGuard(req: Request, res: Response): boolean {
  if (!getAuraVoiceConfig().workerTokenPresent) {
    res.status(503).json({ error: "voice_worker_token_unconfigured", voiceboxPublic: false });
    return false;
  }
  if (!workerAuthorized(req.header("Authorization"))) {
    res.status(401).json({ error: "voice_worker_unauthorized", voiceboxPublic: false });
    return false;
  }
  return true;
}

function sendAudio(req: Request, res: Response, job: NonNullable<ReturnType<typeof getVoiceJob>>) {
  const audio = job.audio;
  if (!audio) {
    res.status(404).json({ error: "voice_audio_unavailable", voiceboxPublic: false });
    return;
  }
  res.setHeader("Content-Type", job.contentType);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("X-AURA-Voice-Profile", job.profile);
  res.setHeader("X-AURA-Voice-Latency-Ms", String(job.latencyMs ?? 0));
  res.setHeader("X-AURA-Voice-Public", "false");
  res.setHeader("X-AURA-Voice-Bridge", "dell-outbound");
  res.setHeader("X-AURA-Voice-Progressive", "complete-wav");
  res.setHeader("X-AURA-Voice-Streaming-Synthesis", "false");
  const range = String(req.headers.range || "");
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (match) {
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : audio.length - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end >= audio.length || start > end) {
      res.status(416).setHeader("Content-Range", `bytes */${audio.length}`);
      res.end();
      return;
    }
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${audio.length}`);
    res.setHeader("Content-Length", String(end - start + 1));
    res.end(audio.subarray(start, end + 1));
    return;
  }
  res.setHeader("Content-Length", String(audio.length));
  res.send(audio);
}

async function enqueueSpokenJob(text: string, kind: AuraVoiceKind) {
  const snapshot = getAuraVoiceServiceSnapshot();
  assertVoiceOperationsAllowed();
  if (!snapshot.worker.online) throw new Error("voice_worker_offline");
  return enqueueVoiceJob(text, kind);
}

function voiceErrorStatus(message: string): number {
  if (/disabled|offline|timeout|unreachable|approval|queue_full/i.test(message)) return 503;
  if (/too_large|too_long|wav_|truncated|pcm_required|mono_required|sample_rate|16bit|segment_|memory_limit|duplicate/i.test(message)) return 400;
  return 500;
}

async function speakThroughBridge(text: string, kind: AuraVoiceKind) {
  const job = await enqueueSpokenJob(text, kind);
  return waitForVoiceJob(job.id);
}

function sendAsyncJob(res: Response, job: { id: string; status: string; kind: string; profile: string }) {
  res.status(202).json({
    jobId: job.id,
    status: job.status,
    kind: job.kind,
    profile: job.profile,
    async: true,
    audioReady: false,
    voiceboxPublic: false,
  });
}

async function hqVoiceHealth() {
  if (process.env.NODE_ENV === "production") {
    return {
      ok: false,
      reachable: false,
      publicExposure: false,
      hostedOnHq: false,
      primaryProfile: AURA_VOICEBOX_PRIMARY_PROFILE,
      reason: "hq_does_not_host_voicebox",
    };
  }
  return getVoiceboxHealth();
}

router.post("/worker/heartbeat", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  const status = recordWorkerHeartbeat({
    voiceboxOk: Boolean(req.body?.voiceboxOk),
    profile: String(req.body?.profile || AURA_VOICEBOX_PRIMARY_PROFILE),
    loopbackOnly: req.body?.loopbackOnly !== false,
  });
  res.json({ ok: true, worker: status, voiceboxPublic: false });
});

router.post("/worker/lease", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  try {
    assertVoiceOperationsAllowed();
    const leased = leaseVoiceJob();
    res.json({ job: leased?.job ?? null, leaseId: leased?.leaseId ?? null, voiceboxPublic: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : "voice_service_disabled";
    res.status(503).json({ error: message, voiceboxPublic: false });
  }
});

router.post("/worker/progress", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  try {
    assertVoiceOperationsAllowed();
    const encoded = String(req.body?.audioBase64 || "");
    const maxEncoded = Math.ceil(getAuraVoiceConfig().maxAudioBytes * 4 / 3) + 8;
    if (encoded.length > maxEncoded) throw new Error("voice_audio_too_large");
    const audio = encoded ? Buffer.from(encoded, "base64") : undefined;
    const job = progressVoiceJob({
      jobId: String(req.body?.jobId || ""),
      leaseId: String(req.body?.leaseId || ""),
      audio,
      latencyMs: Number(req.body?.latencyMs || 0),
      segmentCount: Number(req.body?.segmentCount || 1),
      segmentIndex: req.body?.segmentIndex == null ? undefined : Number(req.body.segmentIndex),
    });
    res.json({ ok: true, jobId: job.id, firstSegmentReady: true, voiceboxPublic: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : "voice_progress_failed";
    res.status(voiceErrorStatus(message) === 500 ? 400 : voiceErrorStatus(message)).json({ error: message, voiceboxPublic: false });
  }
});

router.post("/worker/complete", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  try {
    assertVoiceOperationsAllowed();
    const encoded = String(req.body?.audioBase64 || "");
    const maxEncoded = Math.ceil(getAuraVoiceConfig().maxAudioBytes * 4 / 3) + 8;
    if (encoded.length > maxEncoded) throw new Error("voice_audio_too_large");
    const audio = Buffer.from(encoded, "base64");
    const job = completeVoiceJob({
      jobId: String(req.body?.jobId || ""),
      leaseId: String(req.body?.leaseId || ""),
      audio,
      contentType: String(req.body?.contentType || "audio/wav"),
      latencyMs: Number(req.body?.latencyMs || 0),
      durationSec: Number(req.body?.durationSec || 0),
    });
    res.json({ ok: true, jobId: job.id, voiceboxPublic: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : "voice_complete_failed";
    res.status(voiceErrorStatus(message) === 500 ? 400 : voiceErrorStatus(message)).json({ error: message, voiceboxPublic: false });
  }
});

router.post("/worker/fail", (req: Request, res: Response) => {
  if (!workerGuard(req, res)) return;
  try {
    assertVoiceOperationsAllowed();
    const job = failVoiceJob({
      jobId: String(req.body?.jobId || ""),
      leaseId: String(req.body?.leaseId || ""),
      error: String(req.body?.error || "voice_job_failed"),
    });
    res.json({ ok: true, jobId: job.id, voiceboxPublic: false });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "voice_fail_failed", voiceboxPublic: false });
  }
});

router.get("/settings", hqAuthRequired, requireHQModule("aura"), founderOnly, (_req: Request, res: Response) => {
  res.json({ ...getAuraVoiceSharedSettings(), worker: getAuraVoiceServiceSnapshot().worker });
});

router.get("/jobs/:jobId", hqAuthRequired, requireHQModule("aura"), founderOnly, (req: Request, res: Response) => {
  const job = getPublicVoiceJob(String(req.params.jobId || ""));
  if (!job) return res.status(404).json({ error: "voice_job_not_found", voiceboxPublic: false });
  res.json(job);
});

router.post("/jobs/:jobId/cancel", hqAuthRequired, requireHQModule("aura"), founderOnly, (req: Request, res: Response) => {
  try {
    const job = cancelVoiceJob(String(req.params.jobId || ""));
    res.json({ ok: true, jobId: job.id, status: job.status, voiceboxPublic: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : "voice_cancel_failed";
    res.status(message === "voice_job_not_found" ? 404 : 400).json({ error: message, voiceboxPublic: false });
  }
});

router.get("/jobs/:jobId/audio", hqAuthRequired, requireHQModule("aura"), founderOnly, (req: Request, res: Response) => {
  const job = getVoiceJob(String(req.params.jobId || ""));
  const part = String(req.query?.part || "");
  if (part === "first") {
    const firstAudio = getVoiceJobFirstAudio(String(req.params.jobId || ""));
    if (!job || !firstAudio) {
      return res.status(404).json({ error: "voice_audio_unavailable", voiceboxPublic: false });
    }
    sendAudio(req, res, { ...job, audio: firstAudio, contentType: "audio/wav" });
    return;
  }
  if (part === "segment") {
    const index = Number(req.query?.index);
    const segment = getVoiceJobSegmentAudio(String(req.params.jobId || ""), index);
    if (!job || !segment) {
      return res.status(404).json({ error: "voice_audio_unavailable", voiceboxPublic: false });
    }
    sendAudio(req, res, { ...job, audio: segment, contentType: "audio/wav" });
    return;
  }
  if (part === "rest") {
    const remainder = getVoiceJobRemainderAudio(String(req.params.jobId || ""));
    if (!job || !remainder) {
      return res.status(404).json({ error: "voice_audio_unavailable", voiceboxPublic: false });
    }
    sendAudio(req, res, { ...job, audio: remainder, contentType: "audio/wav" });
    return;
  }
  if (!job || job.status !== "completed" || !job.audio) {
    return res.status(404).json({ error: "voice_audio_unavailable", voiceboxPublic: false });
  }
  sendAudio(req, res, job);
});

router.get("/status", hqAuthRequired, requireHQModule("aura"), founderOnly, async (_req: Request, res: Response) => {
  const health = await hqVoiceHealth();
  const service = getAuraVoiceServiceSnapshot();
  res.json({
    ...health,
    ...service,
    ok: Boolean(service.enabled && service.worker.online && service.worker.voiceboxOk),
    primaryProfile: AURA_VOICEBOX_PRIMARY_PROFILE,
    spokenResponses: true,
    executiveBriefings: true,
    statusReports: true,
    notifications: true,
    founderApprovalRequired: true,
    founderOnly: true,
    asyncSpeech: true,
    listeningApprovalRequired: !service.listeningApproved,
    voiceboxPublic: false,
    productionDeployed: false,
  });
});

router.post("/recover", hqAuthRequired, requireHQModule("aura"), founderOnly, async (_req: Request, res: Response) => {
  if (process.env.NODE_ENV === "production") {
    return res.status(503).json({ error: "voice_recover_dell_only", voiceboxPublic: false });
  }
  const recovered = await ensureVoiceboxRunning();
  res.status(recovered.ok ? 200 : 503).json({ ...recovered, voiceboxPublic: false });
});

router.post("/speak", hqAuthRequired, requireHQModule("aura"), founderOnly, async (req: Request, res: Response) => {
  try {
    const text = String(req.body?.text || "").trim();
    const kind: AuraVoiceKind =
      req.body?.kind === "briefing" || req.body?.kind === "status" || req.body?.kind === "notification"
        ? req.body.kind
        : "conversation";
    if (!text) return res.status(400).json({ error: "text is required" });
    if (wantsAsync(req)) {
      const job = await enqueueSpokenJob(text, kind);
      return sendAsyncJob(res, job);
    }
    const spoken = await speakThroughBridge(text, kind);
    sendAudio(req, res, spoken);
  } catch (error) {
    const message = error instanceof Error ? error.message : "voicebox_speak_failed";
    res.status(voiceErrorStatus(message)).json({ error: message, voiceboxPublic: false });
  }
});

router.post("/briefing", hqAuthRequired, requireHQModule("aura"), founderOnly, async (req: Request, res: Response) => {
  try {
    const context = await buildAuraExecutiveContext();
    const focus = req.body?.focus === "board" ? "board" : req.body?.focus === "evening" ? "evening" : "daily";
    const prompt =
      focus === "board"
        ? "Generate a short board-ready executive briefing covering governance, financial position, grant portfolio, and strategic priorities. Keep the spoken summary under 80 words."
        : focus === "evening"
          ? "Generate a short founder evening briefing: what moved today, remaining risks, and recommended actions for tomorrow. Keep the spoken summary under 80 words."
          : "Generate a short founder morning briefing: top priorities, financial snapshot, grant deadlines, and recommended actions for today. Keep the spoken summary under 80 words.";
    const briefing = await auraExecutiveChat(prompt, context);
    if (req.body?.speak === false) {
      return res.json({ briefing, focus, spoken: false, profile: AURA_VOICEBOX_PRIMARY_PROFILE });
    }
    if (wantsAsync(req)) {
      const job = await enqueueSpokenJob(briefing, "briefing");
      return sendAsyncJob(res, job);
    }
    const spoken = await speakThroughBridge(briefing, "briefing");
    sendAudio(req, res, spoken);
  } catch (error) {
    const message = error instanceof Error ? error.message : "briefing_unavailable";
    res.status(voiceErrorStatus(message)).json({ error: message, voiceboxPublic: false });
  }
});

router.post("/status-report", hqAuthRequired, requireHQModule("aura"), founderOnly, async (req: Request, res: Response) => {
  try {
    const core = getAuraProductionCoreStatus();
    const health = await hqVoiceHealth();
    const service = getAuraVoiceServiceSnapshot();
    const report = [
      `AURA status report.`,
      `Core ${core.ready ? "ready" : "not ready"}.`,
      `Voice profile ${AURA_VOICEBOX_PRIMARY_PROFILE}.`,
      `Voice service ${service.enabled ? "enabled" : "disabled"}.`,
      `Dell worker ${service.worker.online ? "online" : "offline"}.`,
      `Official voice ${service.officialEngine} on ${service.officialBackend}.`,
      `Public Voicebox exposure is disabled.`,
    ].join(" ");
    if (req.body?.speak === false) {
      return res.json({ report, health, service, profile: AURA_VOICEBOX_PRIMARY_PROFILE, spoken: false });
    }
    if (wantsAsync(req)) {
      const job = await enqueueSpokenJob(report, "status");
      return sendAsyncJob(res, job);
    }
    const spoken = await speakThroughBridge(report, "status");
    sendAudio(req, res, spoken);
  } catch (error) {
    const message = error instanceof Error ? error.message : "status_report_unavailable";
    res.status(voiceErrorStatus(message)).json({ error: message, voiceboxPublic: false });
  }
});

router.post("/notification", hqAuthRequired, requireHQModule("aura"), founderOnly, async (req: Request, res: Response) => {
  try {
    const title = String(req.body?.title || "").trim();
    const message = String(req.body?.message || req.body?.text || "").trim();
    const text = [title, message].filter(Boolean).join(". ");
    if (!text) return res.status(400).json({ error: "notification text is required" });
    if (req.body?.speak === false) {
      return res.json({ notification: text, spoken: false, profile: AURA_VOICEBOX_PRIMARY_PROFILE });
    }
    if (wantsAsync(req)) {
      const job = await enqueueSpokenJob(text, "notification");
      return sendAsyncJob(res, job);
    }
    const spoken = await speakThroughBridge(text, "notification");
    sendAudio(req, res, spoken);
  } catch (error) {
    const message = error instanceof Error ? error.message : "notification_unavailable";
    res.status(voiceErrorStatus(message)).json({ error: message, voiceboxPublic: false });
  }
});

export default router;
