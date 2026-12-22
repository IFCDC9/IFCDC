/**
 * Central AURA Voice Service configuration.
 * Shared by HQ routes, the Dell worker, and future authorized IFCDC applications.
 * Never logs secret values.
 */
import fs from "fs";
import path from "path";

export const AURA_VOICE_PRIMARY_PROFILE = "AURA 2.0";
export const AURA_VOICE_PRIMARY_PROFILE_ID = "9e87ec7a-a5c7-43c8-9b6c-af57a55899ec";
export const AURA_VOICEBOX_DEFAULT_URL = "http://127.0.0.1:17493";
export const AURA_VOICE_XPU_DEFAULT_URL = "http://127.0.0.1:17494";
export const AURA_VOICE_LOCAL_ENV_FILE = ".env.aura-voice.local";
export const AURA_VOICE_OFFICIAL_ENGINE = "Qwen3-TTS-12Hz-1.7B-Base";
export const AURA_VOICE_OFFICIAL_BACKEND = "xpu";
export const AURA_VOICE_APPROVED_SAMPLE_SHA256 = "A80BF820B40DDBC6E5B52C62FE4E9E94E16DAF078337A139CAD374D80B0C27F9";
export const AURA_VOICE_APPROVED_SAMPLE_RATE = 24000;
export const AURA_VOICE_APPROVED_CHANNELS = 1;
export const AURA_VOICE_APPROVED_BITS = 16;
export const AURA_VOICE_APPROVED_DURATION_SEC = 4.88;
export const AURA_VOICE_APPROVED_PHRASE =
  "Good morning, Mr. Fahreal. This is AURA. Your voice system is ready for testing.";

export type AuraVoiceKind = "conversation" | "briefing" | "status" | "notification";

export type AuraVoiceConfig = {
  enabled: boolean;
  listeningApproved: boolean;
  primaryProfile: string;
  primaryProfileId: string;
  voiceboxUrl: string;
  hqBaseUrl: string;
  workerTokenPresent: boolean;
  publicVoicebox: false;
  productionDeployed: false;
  officialEngine: string;
  officialBackend: string;
  approvedSampleSha256: string;
  futureEngineMustMatchApprovedSample: true;
  allowedKinds: AuraVoiceKind[];
  maxTextChars: Record<AuraVoiceKind, number>;
  jobTimeoutMs: number;
  leaseMs: number;
  audioTtlMs: number;
  maxQueuedJobs: number;
  maxStoredJobs: number;
  maxAudioBytes: number;
  maxRetainedAudioBytes: number;
  maxAudioDurationSec: number;
  workerOnlineMs: number;
  firstAudioTargetMs: number;
  progressivePlayback: true;
  streamingSynthesis: false;
  devices: Array<"dell" | "mac" | "iphone" | "android" | "ipad">;
};

let localEnvLoaded = false;

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  for (const raw of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadAuraVoiceLocalEnv(cwd = process.cwd()): void {
  if (localEnvLoaded) return;
  localEnvLoaded = true;
  const parsed = parseEnvFile(path.join(cwd, AURA_VOICE_LOCAL_ENV_FILE));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] == null || process.env[key] === "") process.env[key] = value;
  }
}

function flag(name: string, fallback = false): boolean {
  const raw = String(process.env[name] ?? "").trim().toLowerCase();
  if (!raw) return fallback;
  return raw === "1" || raw === "true" || raw === "yes";
}

export function getAuraVoiceWorkerToken(): string {
  loadAuraVoiceLocalEnv();
  return String(process.env.AURA_VOICE_WORKER_TOKEN || "").trim();
}

export function getAuraVoiceConfig(): AuraVoiceConfig {
  loadAuraVoiceLocalEnv();
  return {
    enabled: flag("AURA_VOICE_SERVICE_ENABLED", false),
    listeningApproved: flag("AURA_VOICE_LISTENING_APPROVED", false),
    primaryProfile: AURA_VOICE_PRIMARY_PROFILE,
    primaryProfileId: AURA_VOICE_PRIMARY_PROFILE_ID,
    voiceboxUrl: String(process.env.AURA_VOICEBOX_URL || AURA_VOICEBOX_DEFAULT_URL).trim() || AURA_VOICEBOX_DEFAULT_URL,
    hqBaseUrl: String(process.env.AURA_VOICE_HQ_URL || process.env.PUBLIC_APP_URL || "http://127.0.0.1:5000").trim(),
    workerTokenPresent: Boolean(getAuraVoiceWorkerToken()),
    publicVoicebox: false,
    productionDeployed: false,
    officialEngine: AURA_VOICE_OFFICIAL_ENGINE,
    officialBackend: AURA_VOICE_OFFICIAL_BACKEND,
    approvedSampleSha256: AURA_VOICE_APPROVED_SAMPLE_SHA256,
    futureEngineMustMatchApprovedSample: true,
    allowedKinds: ["conversation", "briefing", "status", "notification"],
    maxTextChars: {
      conversation: 280,
      briefing: 480,
      status: 360,
      notification: 280,
    },
    jobTimeoutMs: 120_000,
    leaseMs: 120_000,
    audioTtlMs: 10 * 60_000,
    maxQueuedJobs: 8,
    maxStoredJobs: 16,
    maxAudioBytes: 2_000_000,
    maxRetainedAudioBytes: 8_000_000,
    maxAudioDurationSec: 60,
    workerOnlineMs: 20_000,
    firstAudioTargetMs: 2_000,
    progressivePlayback: true,
    streamingSynthesis: false,
    devices: ["dell", "mac", "iphone", "android", "ipad"],
  };
}

export function getAuraVoiceSharedSettings() {
  const cfg = getAuraVoiceConfig();
  return {
    primaryProfile: cfg.primaryProfile,
    primaryProfileId: cfg.primaryProfileId,
    enabled: cfg.enabled,
    listeningApproved: cfg.listeningApproved,
    allowedKinds: cfg.allowedKinds,
    maxTextChars: cfg.maxTextChars,
    devices: cfg.devices,
    progressivePlayback: cfg.progressivePlayback,
    streamingSynthesis: cfg.streamingSynthesis,
    firstAudioTargetMs: cfg.firstAudioTargetMs,
    jobTimeoutMs: cfg.jobTimeoutMs,
    maxQueuedJobs: cfg.maxQueuedJobs,
    maxAudioBytes: cfg.maxAudioBytes,
    publicVoicebox: false,
    productionDeployed: false,
    auth: "hq_session_required",
    founderOnly: true,
    asyncSpeech: true,
    bridge: "dell_outbound",
    voiceboxBind: "127.0.0.1:17493",
    officialVoiceBind: "127.0.0.1:17494",
    playback: {
      mimeType: "audio/wav",
      playsInline: true,
      autoplayWithoutGesture: false,
    },
    officialEngine: cfg.officialEngine,
    officialBackend: cfg.officialBackend,
    approvedSampleSha256: cfg.approvedSampleSha256,
    approvedSampleRate: AURA_VOICE_APPROVED_SAMPLE_RATE,
    approvedChannels: AURA_VOICE_APPROVED_CHANNELS,
    approvedBits: AURA_VOICE_APPROVED_BITS,
    futureEngineMustMatchApprovedSample: true,
    authorizedApplications: ["ifcdc-hq", "aura-command-center", "aura-notifications", "aura-executive-chat"],
  };
}

export function isAuraVoiceFounderRole(role: string | undefined): boolean {
  return role === "owner" || role === "founder";
}

export function engineMayAdopt(candidate: {
  profileId: string;
  completePhrase: boolean;
  truncated: boolean;
  founderApproved: boolean;
  sampleRate: number;
  channels: number;
}): boolean {
  return (
    candidate.profileId === AURA_VOICE_PRIMARY_PROFILE_ID &&
    candidate.completePhrase === true &&
    candidate.truncated === false &&
    candidate.founderApproved === true &&
    candidate.sampleRate === AURA_VOICE_APPROVED_SAMPLE_RATE &&
    candidate.channels === AURA_VOICE_APPROVED_CHANNELS
  );
}

export function assertVoiceboxLoopback(rawUrl = getAuraVoiceConfig().voiceboxUrl): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("voicebox_url_invalid");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error("voicebox_must_remain_loopback");
  }
  if (parsed.protocol !== "http:") {
    throw new Error("voicebox_http_loopback_only");
  }
  return parsed.origin;
}

export function spokenTextForKind(text: string, kind: AuraVoiceKind): string {
  const cleaned = String(text || "")
    .replace(/[#*_`>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const limit = getAuraVoiceConfig().maxTextChars[kind];
  if (cleaned.length <= limit) return cleaned;
  const sliced = cleaned.slice(0, limit);
  const lastStop = Math.max(sliced.lastIndexOf(". "), sliced.lastIndexOf("? "), sliced.lastIndexOf("! "));
  return (lastStop > 80 ? sliced.slice(0, lastStop + 1) : sliced).trim();
}

export function spokenSummaryForKind(text: string, kind: AuraVoiceKind): string {
  const cleaned = spokenTextForKind(text, kind);
  if (!cleaned) return "";
  const sentences = cleaned.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
  const maxSentences = kind === "notification" ? 3 : 2;
  const maxChars = kind === "notification" ? 220 : 180;
  if (cleaned.length <= maxChars && sentences.length <= maxSentences) return cleaned;
  let summary = (sentences.length ? sentences : [cleaned]).slice(0, maxSentences).join(" ");
  if (summary.length <= maxChars) return summary;
  const sliced = summary.slice(0, maxChars);
  const lastStop = Math.max(sliced.lastIndexOf(". "), sliced.lastIndexOf("? "), sliced.lastIndexOf("! "));
  return (lastStop > 40 ? sliced.slice(0, lastStop + 1) : sliced).trim();
}
