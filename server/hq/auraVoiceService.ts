/**
 * Unified AURA Voice Service queue.
 * HQ never calls Voicebox. The Dell worker leases jobs over authenticated outbound HTTPS/HTTP.
 */
import crypto from "crypto";
import {
  getAuraVoiceConfig,
  getAuraVoiceWorkerToken,
  spokenTextForKind,
  type AuraVoiceKind,
} from "./auraVoiceConfig";
import { certifyVoiceWav, validateOfficialVoiceWav } from "./auraVoiceboxLocal";

export type AuraVoiceJobStatus = "queued" | "leased" | "completed" | "failed" | "expired";

export type AuraVoiceJob = {
  id: string;
  kind: AuraVoiceKind;
  text: string;
  profile: string;
  status: AuraVoiceJobStatus;
  createdAt: number;
  leasedAt: number | null;
  leaseId: string | null;
  finishedAt: number | null;
  error: string | null;
  audio: Buffer | null;
  contentType: string;
  latencyMs: number | null;
  durationSec: number | null;
};

type WorkerHeartbeat = {
  at: number;
  voiceboxOk: boolean;
  profile: string;
  loopbackOnly: boolean;
};

const jobs = new Map<string, AuraVoiceJob>();
let heartbeat: WorkerHeartbeat | null = null;

function now() {
  return Date.now();
}

function purgeExpired() {
  const cfg = getAuraVoiceConfig();
  const t = now();
  for (const [id, job] of jobs) {
    if (job.status === "leased" && job.leasedAt && t - job.leasedAt > cfg.leaseMs) {
      job.status = "queued";
      job.leasedAt = null;
      job.leaseId = null;
    }
    if (job.finishedAt && t - job.finishedAt > cfg.audioTtlMs) {
      jobs.delete(id);
    } else if (!job.finishedAt && t - job.createdAt > cfg.jobTimeoutMs + cfg.leaseMs) {
      job.status = "expired";
      job.finishedAt = t;
      job.error = "voice_job_expired";
      job.audio = null;
    }
  }
}

export function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function workerAuthorized(header: string | undefined): boolean {
  const expected = getAuraVoiceWorkerToken();
  if (!expected) return false;
  const token = String(header || "").replace(/^Bearer\s+/i, "").trim();
  return tokensMatch(token, expected);
}

export function recordWorkerHeartbeat(input: { voiceboxOk: boolean; profile: string; loopbackOnly: boolean }) {
  heartbeat = {
    at: now(),
    voiceboxOk: Boolean(input.voiceboxOk),
    profile: String(input.profile || ""),
    loopbackOnly: Boolean(input.loopbackOnly),
  };
  return getVoiceWorkerStatus();
}

export function getVoiceWorkerStatus() {
  const ageMs = heartbeat ? now() - heartbeat.at : null;
  const online = Boolean(heartbeat && ageMs != null && ageMs < getAuraVoiceConfig().workerOnlineMs && heartbeat.loopbackOnly);
  return {
    online,
    lastHeartbeatAt: heartbeat ? new Date(heartbeat.at).toISOString() : null,
    ageMs,
    voiceboxOk: heartbeat?.voiceboxOk ?? false,
    profile: heartbeat?.profile || getAuraVoiceConfig().primaryProfile,
    loopbackOnly: heartbeat?.loopbackOnly ?? true,
  };
}

function activeJobCount() {
  return [...jobs.values()].filter((job) => job.status === "queued" || job.status === "leased").length;
}

function retainedAudioBytes() {
  let total = 0;
  for (const job of jobs.values()) total += job.audio?.length ?? 0;
  return total;
}

function protectMemory() {
  const cfg = getAuraVoiceConfig();
  const finished = [...jobs.values()]
    .filter((job) => job.finishedAt)
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
  while (jobs.size > cfg.maxStoredJobs && finished.length) {
    const oldest = finished.shift();
    if (oldest) jobs.delete(oldest.id);
  }
  while (retainedAudioBytes() > cfg.maxRetainedAudioBytes && finished.length) {
    const oldest = finished.shift();
    if (!oldest) break;
    oldest.audio = null;
    if (oldest.status === "completed") oldest.status = "expired";
    oldest.error = oldest.error || "voice_audio_released";
  }
}

export function assertVoiceOperationsAllowed() {
  const cfg = getAuraVoiceConfig();
  if (!cfg.enabled) throw new Error("voice_service_disabled");
  if (!cfg.listeningApproved) throw new Error("voice_listening_approval_required");
}

export function enqueueVoiceJob(text: string, kind: AuraVoiceKind): AuraVoiceJob {
  purgeExpired();
  protectMemory();
  const cfg = getAuraVoiceConfig();
  assertVoiceOperationsAllowed();
  if (activeJobCount() >= cfg.maxQueuedJobs) throw new Error("voice_queue_full");
  if (jobs.size >= cfg.maxStoredJobs) throw new Error("voice_queue_full");
  const spoken = spokenTextForKind(text, kind);
  if (!spoken) throw new Error("speech_text_required");
  const job: AuraVoiceJob = {
    id: crypto.randomUUID(),
    kind,
    text: spoken,
    profile: cfg.primaryProfile,
    status: "queued",
    createdAt: now(),
    leasedAt: null,
    leaseId: null,
    finishedAt: null,
    error: null,
    audio: null,
    contentType: "audio/wav",
    latencyMs: null,
    durationSec: null,
  };
  jobs.set(job.id, job);
  return job;
}

export function leaseVoiceJob(): { job: Pick<AuraVoiceJob, "id" | "kind" | "text" | "profile">; leaseId: string } | null {
  purgeExpired();
  assertVoiceOperationsAllowed();
  const next = [...jobs.values()].find((job) => job.status === "queued");
  if (!next) return null;
  next.status = "leased";
  next.leasedAt = now();
  next.leaseId = crypto.randomUUID();
  return {
    job: { id: next.id, kind: next.kind, text: next.text, profile: next.profile },
    leaseId: next.leaseId,
  };
}

export function completeVoiceJob(input: {
  jobId: string;
  leaseId: string;
  audio: Buffer;
  contentType?: string;
  latencyMs?: number;
  durationSec?: number;
}): AuraVoiceJob {
  purgeExpired();
  assertVoiceOperationsAllowed();
  const cfg = getAuraVoiceConfig();
  const job = jobs.get(input.jobId);
  if (!job) throw new Error("voice_job_not_found");
  if (job.status !== "leased" || job.leaseId !== input.leaseId) throw new Error("voice_job_lease_invalid");
  if (!input.audio?.length) throw new Error("voice_audio_required");
  if (input.audio.length > cfg.maxAudioBytes) throw new Error("voice_audio_too_large");
  const wav = validateOfficialVoiceWav(input.audio);
  if (wav.durationSec > cfg.maxAudioDurationSec) throw new Error("voice_audio_too_long");
  certifyVoiceWav(job.text, input.audio);
  job.status = "completed";
  job.finishedAt = now();
  job.audio = input.audio;
  job.contentType = "audio/wav";
  job.latencyMs = input.latencyMs ?? null;
  job.durationSec = wav.durationSec;
  job.error = null;
  protectMemory();
  return job;
}

export function failVoiceJob(input: { jobId: string; leaseId: string; error: string }): AuraVoiceJob {
  assertVoiceOperationsAllowed();
  const job = jobs.get(input.jobId);
  if (!job) throw new Error("voice_job_not_found");
  if (job.status !== "leased" || job.leaseId !== input.leaseId) throw new Error("voice_job_lease_invalid");
  job.status = "failed";
  job.finishedAt = now();
  job.error = String(input.error || "voice_job_failed").slice(0, 180);
  job.audio = null;
  return job;
}

export function getVoiceJob(jobId: string): AuraVoiceJob | null {
  purgeExpired();
  return jobs.get(jobId) || null;
}

export async function waitForVoiceJob(jobId: string, timeoutMs = getAuraVoiceConfig().jobTimeoutMs): Promise<AuraVoiceJob> {
  const started = now();
  while (now() - started < timeoutMs) {
    const job = getVoiceJob(jobId);
    if (!job) throw new Error("voice_job_not_found");
    if (job.status === "completed" && job.audio) return job;
    if (job.status === "failed" || job.status === "expired") {
      throw new Error(job.error || "voice_job_failed");
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const job = getVoiceJob(jobId);
  if (job && (job.status === "queued" || job.status === "leased")) {
    job.status = "expired";
    job.finishedAt = now();
    job.error = "voice_worker_timeout";
  }
  throw new Error("voice_worker_timeout");
}

export function resetAuraVoiceServiceForTests() {
  jobs.clear();
  heartbeat = null;
}

export function getAuraVoiceServiceSnapshot() {
  purgeExpired();
  const cfg = getAuraVoiceConfig();
  const worker = getVoiceWorkerStatus();
  return {
    enabled: cfg.enabled,
    listeningApproved: cfg.listeningApproved,
    primaryProfile: cfg.primaryProfile,
    primaryProfileId: cfg.primaryProfileId,
    publicVoicebox: false,
    productionDeployed: false,
    founderOnly: true,
    asyncSpeech: true,
    officialEngine: cfg.officialEngine,
    officialBackend: cfg.officialBackend,
    workerTokenPresent: cfg.workerTokenPresent,
    worker,
    queued: [...jobs.values()].filter((job) => job.status === "queued").length,
    leased: [...jobs.values()].filter((job) => job.status === "leased").length,
    crossDeviceAccess: "authenticated_hq_only",
    devices: cfg.devices,
    voiceboxBind: "127.0.0.1:17493",
    progressivePlayback: cfg.progressivePlayback,
    streamingSynthesis: cfg.streamingSynthesis,
    firstAudioTargetMs: cfg.firstAudioTargetMs,
  };
}

export function getPublicVoiceJob(jobId: string) {
  const job = getVoiceJob(jobId);
  if (!job) return null;
  return {
    id: job.id,
    kind: job.kind,
    profile: job.profile,
    status: job.status,
    error: job.error,
    latencyMs: job.latencyMs,
    durationSec: job.durationSec,
    audioReady: Boolean(job.status === "completed" && job.audio),
    contentType: job.contentType,
    voiceboxPublic: false,
  };
}
