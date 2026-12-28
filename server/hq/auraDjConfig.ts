/**
 * AURA DJ Intelligence bridge configuration.
 * Dell remains the music workstation. HQ never publishes the local DJ server or Voicebox.
 */
import fs from "fs";
import path from "path";
import { AURA_DJ_LIMITS } from "../../shared/auraDjLimits";

export const AURA_DJ_LOCAL_ENV_FILE = ".env.aura-dj.local";
export const AURA_DJ_LOOPBACK_DEFAULT_URL = "http://127.0.0.1:8770";
export const AURA_DJ_HQ_DEFAULT_URL = "http://127.0.0.1:5000";

export type AuraDjJobKind = "status" | "search" | "command" | "live" | "session" | "speak" | "transcribe" | "recover";

export type AuraDjConfig = {
  enabled: boolean;
  hqBaseUrl: string;
  loopbackUrl: string;
  workerTokenPresent: boolean;
  publicDjServer: false;
  publicVoicebox: false;
  productionDeployed: false;
  founderOnly: true;
  dellWorkstation: true;
  playbackControl: false;
  jobTimeoutMs: number;
  leaseMs: number;
  heartbeatStaleMs: number;
  maxQueuedJobs: number;
  maxRecordingMs: number;
  maxUploadBytes: number;
  devices: Array<"dell" | "macbook" | "iphone" | "android" | "ipad">;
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

export function loadAuraDjLocalEnv(cwd = process.cwd()): void {
  if (localEnvLoaded) return;
  localEnvLoaded = true;
  const parsed = parseEnvFile(path.join(cwd, AURA_DJ_LOCAL_ENV_FILE));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] == null || process.env[key] === "") process.env[key] = value;
  }
}

function flag(name: string, fallback = false): boolean {
  const raw = String(process.env[name] ?? "").trim().toLowerCase();
  if (!raw) return fallback;
  return raw === "1" || raw === "true" || raw === "yes";
}

export function assertDjLoopback(rawUrl = getAuraDjConfig().loopbackUrl): string {
  const parsed = new URL(rawUrl || AURA_DJ_LOOPBACK_DEFAULT_URL);
  const host = parsed.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1"].includes(host) || parsed.protocol !== "http:") {
    throw new Error("dj_server_must_remain_loopback");
  }
  return parsed.origin;
}

export function getAuraDjWorkerToken(): string {
  loadAuraDjLocalEnv();
  return String(process.env.AURA_DJ_WORKER_TOKEN || "").trim();
}

export function getAuraDjConfig(): AuraDjConfig {
  loadAuraDjLocalEnv();
  const loopbackUrl = String(process.env.AURA_DJ_LOOPBACK_URL || AURA_DJ_LOOPBACK_DEFAULT_URL).trim() || AURA_DJ_LOOPBACK_DEFAULT_URL;
  return {
    enabled: flag("AURA_DJ_SERVICE_ENABLED", false),
    hqBaseUrl: String(process.env.AURA_DJ_HQ_URL || process.env.PUBLIC_APP_URL || AURA_DJ_HQ_DEFAULT_URL).trim(),
    loopbackUrl,
    workerTokenPresent: Boolean(getAuraDjWorkerToken()),
    publicDjServer: false,
    publicVoicebox: false,
    productionDeployed: false,
    founderOnly: true,
    dellWorkstation: true,
    playbackControl: false,
    jobTimeoutMs: 90_000,
    leaseMs: 90_000,
    heartbeatStaleMs: 45_000,
    maxQueuedJobs: AURA_DJ_LIMITS.maxQueuedJobs,
    maxRecordingMs: AURA_DJ_LIMITS.maxRecordingMs,
    maxUploadBytes: AURA_DJ_LIMITS.maxUploadBytes,
    devices: ["dell", "macbook", "iphone", "android", "ipad"],
  };
}

export function getAuraDjSharedSettings() {
  const cfg = getAuraDjConfig();
  return {
    enabled: cfg.enabled,
    publicDjServer: false,
    publicVoicebox: false,
    productionDeployed: false,
    founderOnly: true,
    dellWorkstation: true,
    playbackControl: false,
    mixerAuthority: "Founder",
    devices: cfg.devices,
    autoDeploy: false,
  };
}
