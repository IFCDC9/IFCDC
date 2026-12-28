/** Dell outbound AURA DJ worker. HQ never reaches the loopback music server or Voicebox. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const LOCAL_ENV = path.join(process.cwd(), ".env.aura-dj.local");
const DJ_DIR = path.join(process.cwd(), "script", "aura-dj-intelligence");

function loadLocalEnv() {
  if (!fs.existsSync(LOCAL_ENV)) return;
  for (const raw of fs.readFileSync(LOCAL_ENV, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (process.env[key] == null || process.env[key] === "") process.env[key] = value;
  }
}

function loopbackOrigin(raw) {
  const parsed = new URL(raw || "http://127.0.0.1:8770");
  const host = parsed.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1"].includes(host) || parsed.protocol !== "http:") {
    throw new Error("dj_server_must_remain_loopback");
  }
  return parsed.origin;
}

function voiceboxOrigin(raw, fallback) {
  const parsed = new URL(raw || fallback);
  const host = parsed.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1"].includes(host) || parsed.protocol !== "http:") {
    throw new Error("voicebox_must_remain_loopback");
  }
  return parsed.origin;
}

async function hq(pathname, token, body) {
  const base = String(process.env.AURA_DJ_HQ_URL || "http://127.0.0.1:5000").replace(/\/$/, "");
  const response = await fetch(`${base}/api/hq/aura/dj${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? {}),
    redirect: "error",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `hq_http_${response.status}`);
  return payload;
}

async function djJson(origin, pathname, options = {}) {
  const response = await fetch(`${origin}${pathname}`, { redirect: "error", ...options });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `dj_http_${response.status}`);
  return payload;
}

async function djHealth(origin) {
  try {
    const status = await djJson(origin, "/api/status");
    return { ok: Boolean(status.ok), status };
  } catch {
    return { ok: false, status: null };
  }
}

async function voiceboxHealth() {
  const origins = [
    voiceboxOrigin(process.env.AURA_VOICE_XPU_URL, "http://127.0.0.1:17494"),
    voiceboxOrigin(process.env.AURA_VOICEBOX_URL, "http://127.0.0.1:17493"),
  ];
  for (const origin of origins) {
    try {
      const response = await fetch(`${origin}/health`, { redirect: "error" });
      const body = await response.json();
      if (response.ok && body.status === "healthy") return true;
    } catch {
      // Keep Voicebox private; a failed health check is reported as offline.
    }
  }
  return false;
}

async function ns7Present() {
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const execFileAsync = promisify(execFile);
    const { stdout } = await execFileAsync("powershell", [
      "-NoProfile",
      "-Command",
      "(@(Get-PnpDevice | Where-Object { $_.FriendlyName -eq 'Numark NS7 III' -and $_.Present }).Count -gt 0).ToString()",
    ], { timeout: 8000, windowsHide: true });
    return String(stdout || "").trim().toLowerCase() === "true";
  } catch {
    return false;
  }
}

async function recoverDj(origin) {
  const python = process.env.AURA_DJ_PYTHON || "C:\\Python314\\python.exe";
  spawn(python, ["server.py"], {
    cwd: DJ_DIR,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  }).unref();
  for (let i = 0; i < 20; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const health = await djHealth(origin);
    if (health.ok) return true;
  }
  return false;
}

async function executeJob(origin, job) {
  const kind = job.kind;
  const payload = job.payload || {};
  if (kind === "status" || kind === "session" || kind === "live") {
    const pathName = kind === "status" ? "/api/status" : kind === "session" ? "/api/session" : "/api/live";
    return { result: await djJson(origin, pathName) };
  }
  if (kind === "search") {
    return {
      result: await djJson(origin, "/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    };
  }
  if (kind === "command") {
    return {
      result: await djJson(origin, "/api/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: payload.text || "" }),
      }),
    };
  }
  if (kind === "speak") {
    const response = await fetch(`${origin}/api/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: payload.text || "" }),
      redirect: "error",
    });
    if (!response.ok) throw new Error(`dj_speak_${response.status}`);
    const audio = Buffer.from(await response.arrayBuffer());
    return { result: { spoken: payload.text || "" }, audio, contentType: "audio/wav" };
  }
  if (kind === "transcribe") {
    const audio = Buffer.from(String(payload.audioBase64 || ""), "base64");
    if (!audio.length || audio.length > 1_500_000) throw new Error("dj_recording_too_large");
    const filename = String(payload.filename || "ptt.webm").split(/[/\\]/).pop() || "ptt.webm";
    const response = await fetch(`${origin}/api/transcribe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Filename": filename,
      },
      body: audio,
      redirect: "error",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `dj_transcribe_${response.status}`);
    return { result };
  }
  if (kind === "recover") {
    const ok = (await djHealth(origin)).ok || (await recoverDj(origin));
    return { result: { ok, recovered: ok, publicDjServer: false } };
  }
  throw new Error("dj_job_kind_unsupported");
}

export async function runWorkerCycle({ once = false } = {}) {
  loadLocalEnv();
  const token = String(process.env.AURA_DJ_WORKER_TOKEN || "").trim();
  if (!token) throw new Error("dj_worker_token_unconfigured");
  const origin = loopbackOrigin(process.env.AURA_DJ_LOOPBACK_URL);
  let health = await djHealth(origin);
  if (!health.ok) {
    const recovered = await recoverDj(origin);
    await hq("/worker/recovery", token, { ok: recovered }).catch(() => undefined);
    health = await djHealth(origin);
  }
  const voiceboxOk = await voiceboxHealth();
  const status = health.status || {};
  await hq("/worker/heartbeat", token, {
    djServerOk: health.ok,
    voiceboxOk,
    loopbackOnly: true,
    ns7Present: await ns7Present(),
    liveVerified: Boolean(status.live?.verified),
    snapshot: {
      stats: status.stats || null,
      live: status.live || null,
      session: status.session || null,
      preferences: status.preferences || null,
      voice: status.voice || null,
    },
  });
  if (!health.ok) return { idle: true, djServerOk: false };
  const leased = await hq("/worker/lease", token, {});
  if (!leased.job) return { idle: true, djServerOk: true };
  try {
    const executed = await executeJob(origin, leased.job);
    await hq("/worker/complete", token, {
      jobId: leased.job.id,
      leaseId: leased.leaseId,
      result: executed.result || {},
      audioBase64: executed.audio ? executed.audio.toString("base64") : "",
      contentType: executed.contentType || "application/json",
    });
    return { idle: false, djServerOk: true, jobId: leased.job.id };
  } catch (error) {
    await hq("/worker/fail", token, {
      jobId: leased.job.id,
      leaseId: leased.leaseId,
      error: error instanceof Error ? error.message : "dj_job_failed",
    });
    return { idle: false, djServerOk: true, failed: true };
  } finally {
    if (once) return;
  }
}

async function main() {
  const once = process.argv.includes("--once");
  if (once) {
    console.log(JSON.stringify(await runWorkerCycle({ once: true })));
    return;
  }
  for (;;) {
    try {
      await runWorkerCycle();
    } catch (error) {
      console.error(error instanceof Error ? error.message : "dj_worker_cycle_failed");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("aura-dj-worker.mjs")) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "dj_worker_failed");
    process.exit(1);
  });
}
