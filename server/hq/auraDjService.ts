/**
 * AURA DJ Intelligence queue and Dell heartbeat cache.
 * HQ never calls the loopback DJ server. The Dell worker leases jobs outbound.
 */
import crypto from "crypto";
import { getAuraDjConfig, getAuraDjWorkerToken, type AuraDjJobKind } from "./auraDjConfig";
import { AURA_DJ_LIMITS, assertUploadWithinLimit, sanitizeRecordingFilename } from "../../shared/auraDjLimits";

export type AuraDjJobStatus = "queued" | "leased" | "completed" | "failed" | "expired";

export type AuraDjJob = {
  id: string;
  kind: AuraDjJobKind;
  payload: Record<string, unknown>;
  status: AuraDjJobStatus;
  createdAt: number;
  leasedAt: number | null;
  leaseId: string | null;
  finishedAt: number | null;
  error: string | null;
  result: Record<string, unknown> | null;
  audio: Buffer | null;
  contentType: string;
};

type DjHeartbeat = {
  at: number;
  djServerOk: boolean;
  voiceboxOk: boolean;
  loopbackOnly: boolean;
  ns7Present: boolean;
  liveVerified: boolean;
  snapshot: Record<string, unknown>;
};

const jobs = new Map<string, AuraDjJob>();
let heartbeat: DjHeartbeat | null = null;
let lastRecoveryAt: number | null = null;
let lastRecoveryOk: boolean | null = null;

function now() {
  return Date.now();
}

function purgeExpired() {
  const cfg = getAuraDjConfig();
  const t = now();
  for (const [id, job] of jobs) {
    if (job.status === "leased" && job.leasedAt && t - job.leasedAt > cfg.leaseMs) {
      job.status = "queued";
      job.leasedAt = null;
      job.leaseId = null;
    }
    if (job.finishedAt && t - job.finishedAt > 10 * 60_000) {
      jobs.delete(id);
    } else if (!job.finishedAt && t - job.createdAt > cfg.jobTimeoutMs + cfg.leaseMs) {
      job.status = "expired";
      job.finishedAt = t;
      job.error = "dj_job_expired";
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
  const expected = getAuraDjWorkerToken();
  if (!expected) return false;
  const token = String(header || "").replace(/^Bearer\s+/i, "").trim();
  return tokensMatch(token, expected);
}

export function recordDjWorkerHeartbeat(input: {
  djServerOk: boolean;
  voiceboxOk: boolean;
  loopbackOnly: boolean;
  ns7Present?: boolean;
  liveVerified?: boolean;
  snapshot?: Record<string, unknown>;
}) {
  heartbeat = {
    at: now(),
    djServerOk: Boolean(input.djServerOk),
    voiceboxOk: Boolean(input.voiceboxOk),
    loopbackOnly: input.loopbackOnly !== false,
    ns7Present: Boolean(input.ns7Present),
    liveVerified: Boolean(input.liveVerified),
    snapshot: input.snapshot && typeof input.snapshot === "object" ? input.snapshot : {},
  };
  return getDjWorkerStatus();
}

export function recordDjRecovery(ok: boolean) {
  lastRecoveryAt = now();
  lastRecoveryOk = ok;
}

export function getDjWorkerStatus() {
  const cfg = getAuraDjConfig();
  const ageMs = heartbeat ? now() - heartbeat.at : null;
  const online = Boolean(heartbeat && ageMs != null && ageMs < cfg.heartbeatStaleMs && heartbeat.loopbackOnly);
  return {
    online,
    lastHeartbeatAt: heartbeat ? new Date(heartbeat.at).toISOString() : null,
    ageMs,
    djServerOk: heartbeat?.djServerOk ?? false,
    voiceboxOk: heartbeat?.voiceboxOk ?? false,
    loopbackOnly: heartbeat?.loopbackOnly ?? true,
    ns7Present: heartbeat?.ns7Present ?? false,
    liveVerified: heartbeat?.liveVerified ?? false,
    lastRecoveryAt: lastRecoveryAt ? new Date(lastRecoveryAt).toISOString() : null,
    lastRecoveryOk,
  };
}

export function getDjSessionSnapshot() {
  return heartbeat?.snapshot ?? {};
}

function activeJobCount() {
  return [...jobs.values()].filter((job) => job.status === "queued" || job.status === "leased").length;
}

export function assertFounderPayload(kind: AuraDjJobKind, payload: Record<string, unknown>) {
  if (kind === "command") {
    const text = String(payload.text || "").trim();
    if (!text) throw new Error("dj_command_required");
    if (text.length > AURA_DJ_LIMITS.maxCommandChars) throw new Error("dj_command_too_long");
  }
  if (kind === "speak") {
    const text = String(payload.text || "").trim();
    if (!text) throw new Error("dj_speak_required");
    if (text.length > AURA_DJ_LIMITS.maxSpeakChars) throw new Error("dj_speak_too_long");
  }
  if (kind === "transcribe") {
    const audioBase64 = String(payload.audioBase64 || "");
    assertUploadWithinLimit(audioBase64);
    payload.filename = sanitizeRecordingFilename(String(payload.filename || "ptt.webm"));
  }
}

export function enqueueDjJob(kind: AuraDjJobKind, payload: Record<string, unknown> = {}): AuraDjJob {
  purgeExpired();
  const cfg = getAuraDjConfig();
  if (!cfg.enabled) throw new Error("dj_service_disabled");
  assertFounderPayload(kind, payload);
  if (activeJobCount() >= cfg.maxQueuedJobs) throw new Error("dj_queue_full");
  const job: AuraDjJob = {
    id: crypto.randomUUID(),
    kind,
    payload,
    status: "queued",
    createdAt: now(),
    leasedAt: null,
    leaseId: null,
    finishedAt: null,
    error: null,
    result: null,
    audio: null,
    contentType: "application/json",
  };
  jobs.set(job.id, job);
  return job;
}

export function leaseDjJob(): { job: Pick<AuraDjJob, "id" | "kind" | "payload">; leaseId: string } | null {
  purgeExpired();
  const next = [...jobs.values()].find((job) => job.status === "queued");
  if (!next) return null;
  next.status = "leased";
  next.leasedAt = now();
  next.leaseId = crypto.randomUUID();
  return {
    job: { id: next.id, kind: next.kind, payload: next.payload },
    leaseId: next.leaseId,
  };
}

export function completeDjJob(input: {
  jobId: string;
  leaseId: string;
  result?: Record<string, unknown>;
  audio?: Buffer | null;
  contentType?: string;
}): AuraDjJob {
  purgeExpired();
  const job = jobs.get(input.jobId);
  if (!job) throw new Error("dj_job_not_found");
  if (job.status !== "leased" || job.leaseId !== input.leaseId) throw new Error("dj_job_lease_invalid");
  if (input.audio && input.audio.length > 8_000_000) throw new Error("dj_audio_too_large");
  job.status = "completed";
  job.finishedAt = now();
  job.result = input.result ?? {};
  job.audio = input.audio ?? null;
  job.contentType = input.contentType || (input.audio ? "audio/wav" : "application/json");
  return job;
}

export function failDjJob(input: { jobId: string; leaseId: string; error: string }): AuraDjJob {
  const job = jobs.get(input.jobId);
  if (!job) throw new Error("dj_job_not_found");
  if (job.status !== "leased" || job.leaseId !== input.leaseId) throw new Error("dj_job_lease_invalid");
  job.status = "failed";
  job.finishedAt = now();
  job.error = input.error;
  return job;
}

export function getDjJob(jobId: string): AuraDjJob | null {
  purgeExpired();
  return jobs.get(jobId) ?? null;
}

export function getPublicDjJob(jobId: string) {
  const job = getDjJob(jobId);
  if (!job) return null;
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    error: job.error,
    result: sanitizeDjPayload(job.result),
    hasAudio: Boolean(job.audio?.length),
  };
}

export async function waitForDjJob(jobId: string, timeoutMs = getAuraDjConfig().jobTimeoutMs): Promise<AuraDjJob> {
  const started = now();
  while (now() - started < timeoutMs) {
    const job = getDjJob(jobId);
    if (!job) throw new Error("dj_job_not_found");
    if (job.status === "completed") return job;
    if (job.status === "failed" || job.status === "expired") throw new Error(job.error || "dj_job_failed");
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("dj_job_timeout");
}

export function getAuraDjServiceSnapshot() {
  const cfg = getAuraDjConfig();
  const worker = getDjWorkerStatus();
  const snapshot = getDjSessionSnapshot();
  const bridgeOffline = !worker.online || !worker.djServerOk;
  return {
    enabled: cfg.enabled,
    disabled: !cfg.enabled,
    publicDjServer: false,
    publicVoicebox: false,
    productionDeployed: false,
    founderOnly: true,
    dellWorkstation: true,
    playbackControl: false,
    mixerAuthority: "Founder",
    worker,
    offline: cfg.enabled && bridgeOffline,
    serviceState: !cfg.enabled ? "disabled" : bridgeOffline ? "offline" : "online",
    queuedJobs: activeJobCount(),
    limits: {
      maxQueuedJobs: cfg.maxQueuedJobs,
      maxRecordingMs: cfg.maxRecordingMs,
      maxUploadBytes: cfg.maxUploadBytes,
    },
    session: sanitizeDjPayload(snapshot.session ?? null),
    preferences: sanitizeDjPayload(snapshot.preferences ?? null),
    live: sanitizeDjPayload(snapshot.live ?? null),
    stats: sanitizeDjPayload(snapshot.stats ?? null),
    voice: sanitizeDjPayload(snapshot.voice ?? null),
  };
}

export function resetAuraDjServiceForTests() {
  jobs.clear();
  heartbeat = null;
  lastRecoveryAt = null;
  lastRecoveryOk = null;
}

export function sanitizeDjPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitizeDjPayload(item));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (["path", "seratoPath", "file", "filename"].includes(key)) continue;
    out[key] = sanitizeDjPayload(item);
  }
  return out;
}
