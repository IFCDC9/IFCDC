/** Shared AURA DJ recording and queue limits. Playback and mixer control stay with the Founder. */
export const AURA_DJ_LIMITS = {
  maxQueuedJobs: 8,
  maxRecordingMs: 20_000,
  minRecordingMs: 300,
  maxUploadBytes: 1_500_000,
  maxCommandChars: 500,
  maxSpeakChars: 280,
} as const;

const RECORDING_FORMATS = [
  { mime: "audio/webm;codecs=opus", filename: "ptt.webm" },
  { mime: "audio/webm", filename: "ptt.webm" },
  { mime: "audio/mp4", filename: "ptt.mp4" },
  { mime: "audio/aac", filename: "ptt.aac" },
  { mime: "audio/ogg;codecs=opus", filename: "ptt.ogg" },
  { mime: "audio/wav", filename: "ptt.wav" },
] as const;

const ALLOWED_EXTENSIONS = new Set(["webm", "mp4", "m4a", "aac", "ogg", "wav"]);

export function chooseRecordingFormat(isSupported: (mime: string) => boolean) {
  for (const format of RECORDING_FORMATS) {
    if (isSupported(format.mime)) return { mime: format.mime, filename: format.filename };
  }
  return { mime: "", filename: "ptt.webm" };
}

export function filenameForMime(mime: string) {
  const lower = mime.toLowerCase();
  if (lower.includes("mp4") || lower.includes("m4a")) return "ptt.mp4";
  if (lower.includes("aac")) return "ptt.aac";
  if (lower.includes("ogg")) return "ptt.ogg";
  if (lower.includes("wav")) return "ptt.wav";
  if (lower.includes("webm")) return "ptt.webm";
  return "ptt.webm";
}

export function sanitizeRecordingFilename(name: string) {
  const raw = String(name || "").trim();
  if (!raw || raw.includes("..") || /[/\\]/.test(raw)) throw new Error("dj_recording_invalid");
  const base = raw;
  if (!/^[a-z0-9._-]{1,40}$/i.test(base)) throw new Error("dj_recording_invalid");
  const ext = base.split(".").pop()?.toLowerCase() || "";
  if (!ALLOWED_EXTENSIONS.has(ext)) throw new Error("dj_recording_invalid");
  return filenameForMime(ext === "m4a" ? "audio/mp4" : `audio/${ext}`);
}

export function decodedUploadBytes(base64: string) {
  const compact = String(base64 || "").replace(/\s/g, "");
  if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new Error("dj_recording_invalid");
  }
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((compact.length * 3) / 4) - padding);
}

export function assertUploadWithinLimit(base64: string) {
  const bytes = decodedUploadBytes(base64);
  if (bytes <= 0 || bytes > AURA_DJ_LIMITS.maxUploadBytes) throw new Error("dj_recording_too_large");
  return bytes;
}
