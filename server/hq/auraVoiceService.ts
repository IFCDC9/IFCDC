/**
 * Unified AURA Voice Service queue.
 * HQ never calls Voicebox. The Dell worker leases jobs over authenticated outbound HTTPS/HTTP.
 */
import crypto from "crypto";
import {
  getAuraVoiceConfig,
  getAuraVoiceWorkerToken,
  spokenSummaryForKind,
  type AuraVoiceKind,
} from "./auraVoiceConfig";
import { certifyVoiceWav, inspectVoiceWav, validateOfficialVoiceWav } from "./auraVoiceboxLocal";
import { concatOfficialWavs, remainderOfficialWav } from "./auraVoiceSegments";

export type AuraVoiceJobStatus = "queued" | "leased" | "completed" | "failed" | "expired" | "cancelled";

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
  firstAudio: Buffer | null;
  remainderAudio: Buffer | null;
  segments: Buffer[];
  firstAudioLatencyMs: number | null;
  contentType: string;
  latencyMs: number | null;
  durationSec: number | null;
  segmentCount: number;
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
    if (job.status === "leased" && job.leasedAt != null && t - job.leasedAt > cfg.leaseMs) {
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
      job.firstAudio = null;
      job.remainderAudio = null;
      job.segments = [];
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
  for (const job of jobs.values()) {
    total += job.audio?.length ?? 0;
    for (const segment of job.segments) total += segment.length;
  }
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
    oldest.firstAudio = null;
    oldest.remainderAudio = null;
    oldest.segments = [];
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
  const spoken = spokenSummaryForKind(text, kind);
  if (!spoken) throw new Error("speech_text_required");
  const duplicate = [...jobs.values()].find(
    (job) => (job.status === "queued" || job.status === "leased") && job.kind === kind && job.text === spoken,
  );
  if (duplicate) return duplicate;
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
    firstAudio: null,
    remainderAudio: null,
    segments: [],
    firstAudioLatencyMs: null,
    contentType: "audio/wav",
    latencyMs: null,
    durationSec: null,
    segmentCount: 1,
  };
  jobs.set(job.id, job);
  return job;
}

export function leaseVoiceJob(): {
  job: Pick<AuraVoiceJob, "id" | "kind" | "text" | "profile"> & { readySegmentCount: number; nextSegmentIndex: number };
  leaseId: string;
} | null {
  purgeExpired();
  assertVoiceOperationsAllowed();
  const next = [...jobs.values()].find((job) => job.status === "queued");
  if (!next) return null;
  next.status = "leased";
  next.leasedAt = now();
  next.leaseId = crypto.randomUUID();
  return {
    job: {
      id: next.id,
      kind: next.kind,
      text: next.text,
      profile: next.profile,
      readySegmentCount: next.segments.length,
      nextSegmentIndex: next.segments.length,
    },
    leaseId: next.leaseId,
  };
}

function segmentDurationSec(job: AuraVoiceJob) {
  return job.segments.reduce((total, segment) => total + inspectVoiceWav(segment).durationSec, 0);
}

export function progressVoiceJob(input: {
  jobId: string;
  leaseId: string;
  audio?: Buffer;
  latencyMs?: number;
  segmentCount?: number;
  segmentIndex?: number;
}): AuraVoiceJob {
  purgeExpired();
  assertVoiceOperationsAllowed();
  const cfg = getAuraVoiceConfig();
  const job = jobs.get(input.jobId);
  if (!job) throw new Error("voice_job_not_found");
  if (job.status === "cancelled") throw new Error("voice_job_cancelled");
  if (job.status !== "leased" || job.leaseId !== input.leaseId) throw new Error("voice_job_lease_invalid");
  job.leasedAt = now();
  if (!input.audio?.length) {
    if (!job.segments.length) throw new Error("voice_audio_required");
    return job;
  }
  if (input.audio.length > cfg.maxAudioBytes) throw new Error("voice_audio_too_large");
  const wav = validateOfficialVoiceWav(input.audio);
  const segmentIndex = Number.isFinite(Number(input.segmentIndex)) ? Number(input.segmentIndex) : job.segments.length;
  if (segmentIndex < job.segments.length) {
    const existing = job.segments[segmentIndex];
    if (existing && existing.equals(input.audio)) return job;
    throw new Error("voice_segment_duplicate");
  }
  if (segmentIndex !== job.segments.length) throw new Error("voice_segment_out_of_order");
  if (segmentDurationSec(job) + wav.durationSec > cfg.maxAudioDurationSec) throw new Error("voice_audio_too_long");
  job.segments.push(input.audio);
  if (retainedAudioBytes() > cfg.maxRetainedAudioBytes) {
    job.segments.pop();
    protectMemory();
    if (retainedAudioBytes() + input.audio.length > cfg.maxRetainedAudioBytes) {
      throw new Error("voice_audio_memory_limit");
    }
    job.segments.push(input.audio);
  }
  if (!job.firstAudio) {
    job.firstAudio = input.audio;
    job.firstAudioLatencyMs = input.latencyMs ?? null;
  }
  job.segmentCount = Math.max(job.segments.length, Number(input.segmentCount || job.segmentCount || 1));
  protectMemory();
  return job;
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
  if (job.status === "cancelled") throw new Error("voice_job_cancelled");
  if (job.status !== "leased" || job.leaseId !== input.leaseId) throw new Error("voice_job_lease_invalid");
  if (!input.audio?.length) throw new Error("voice_audio_required");
  if (input.audio.length > cfg.maxAudioBytes) throw new Error("voice_audio_too_large");
  const wav = validateOfficialVoiceWav(input.audio);
  if (wav.durationSec > cfg.maxAudioDurationSec) throw new Error("voice_audio_too_long");
  certifyVoiceWav(job.text, input.audio);
  let audio = input.audio;
  if (job.segments.length) {
    if (job.segmentCount > 1 && job.segments.length !== job.segmentCount) throw new Error("voice_segment_missing");
    try {
      const rebuilt = concatOfficialWavs(job.segments);
      const rebuiltWav = inspectVoiceWav(rebuilt);
      if (rebuiltWav.durationSec > cfg.maxAudioDurationSec) throw new Error("voice_audio_too_long");
      audio = rebuilt;
      certifyVoiceWav(job.text, audio);
    } catch (error) {
      if (error instanceof Error && /voice_segment_|voice_audio_|truncated|wav_|pcm_|mono_|sample_rate|16bit/.test(error.message)) {
        throw error;
      }
      throw new Error("voice_segment_mismatch");
    }
  }
  job.status = "completed";
  job.finishedAt = now();
  job.audio = audio;
  if (!job.segments.length) {
    job.segments = [input.audio];
    job.segmentCount = 1;
  }
  if (!job.firstAudio) {
    job.firstAudio = job.segments[0] ?? input.audio;
    job.firstAudioLatencyMs = input.latencyMs ?? null;
  } else {
    try {
      job.remainderAudio = remainderOfficialWav(audio, job.firstAudio);
    } catch {
      job.remainderAudio = null;
    }
  }
  job.contentType = "audio/wav";
  job.latencyMs = input.latencyMs ?? null;
  job.durationSec = inspectVoiceWav(audio).durationSec;
  job.error = null;
  protectMemory();
  return job;
}

export function failVoiceJob(input: { jobId: string; leaseId: string; error: string }): AuraVoiceJob {
  assertVoiceOperationsAllowed();
  const job = jobs.get(input.jobId);
  if (!job) throw new Error("voice_job_not_found");
  if (job.status === "cancelled" || job.status === "completed") return job;
  if (job.status !== "leased" || job.leaseId !== input.leaseId) throw new Error("voice_job_lease_invalid");
  if (job.segments.length) {
    job.status = "queued";
    job.leasedAt = null;
    job.leaseId = null;
    job.error = String(input.error || "voice_job_retry").slice(0, 180);
    return job;
  }
  job.status = "failed";
  job.finishedAt = now();
  job.error = String(input.error || "voice_job_failed").slice(0, 180);
  job.audio = null;
  job.firstAudio = null;
  job.remainderAudio = null;
  job.segments = [];
  return job;
}

export function cancelVoiceJob(jobId: string): AuraVoiceJob {
  assertVoiceOperationsAllowed();
  const job = jobs.get(jobId);
  if (!job) throw new Error("voice_job_not_found");
  if (job.status === "completed" || job.status === "failed" || job.status === "expired" || job.status === "cancelled") {
    return job;
  }
  job.status = "cancelled";
  job.finishedAt = now();
  job.error = "voice_job_cancelled";
  job.audio = null;
  job.firstAudio = null;
  job.remainderAudio = null;
  job.segments = [];
  job.leaseId = null;
  job.leasedAt = null;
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
    if (job.status === "failed" || job.status === "expired" || job.status === "cancelled") {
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

export function expireLeasedJobsForTests() {
  for (const job of jobs.values()) {
    if (job.status === "leased") job.leasedAt = 0;
  }
  purgeExpired();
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
    firstSegmentReady: Boolean(job.segments.length || job.firstAudio),
    readySegmentCount: job.segments.length,
    firstAudioLatencyMs: job.firstAudioLatencyMs,
    segmentCount: job.segmentCount,
    contentType: job.contentType,
    voiceboxPublic: false,
  };
}

export function getVoiceJobFirstAudio(jobId: string): Buffer | null {
  const job = getVoiceJob(jobId);
  return job?.firstAudio ?? null;
}

export function getVoiceJobRemainderAudio(jobId: string): Buffer | null {
  const job = getVoiceJob(jobId);
  return job?.remainderAudio ?? null;
}

export function getVoiceJobSegmentAudio(jobId: string, index: number): Buffer | null {
  const job = getVoiceJob(jobId);
  if (!job || !Number.isInteger(index) || index < 0) return null;
  return job.segments[index] ?? null;
}
