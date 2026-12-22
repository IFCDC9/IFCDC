/**
 * Shared AURA speech playback for authorized IFCDC applications.
 * HQ session cookies are required by the caller. Voicebox is never contacted directly.
 */
export type AuraSpeechPlayResult = {
  firstAudioMs: number;
  durationSec: number;
  needsGesture: boolean;
};

export type AuraSpeechPlaybackJob = {
  jobId: string | null;
  firstBlob: Blob;
  remainingSegments: AsyncGenerator<Blob> | null;
  firstAudioMs: number;
};

export class AuraSpeechNeedsGestureError extends Error {
  blob: Blob;
  firstAudioMs: number;
  durationSec: number;
  remainingSegments: AsyncGenerator<Blob> | null;
  jobId: string | null;

  constructor(
    blob: Blob,
    firstAudioMs: number,
    durationSec: number,
    remainingSegments: AsyncGenerator<Blob> | null = null,
    jobId: string | null = null,
  ) {
    super("AURA speech is ready. Press Play to hear it.");
    this.name = "AuraSpeechNeedsGestureError";
    this.blob = blob;
    this.firstAudioMs = firstAudioMs;
    this.durationSec = durationSec;
    this.remainingSegments = remainingSegments;
    this.jobId = jobId;
  }
}

let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let pendingGestureBlob: Blob | null = null;
let pendingRemainingSegments: AsyncGenerator<Blob> | null = null;
let playbackInFlight = false;
let playbackCancelled = false;
let activeJobId: string | null = null;

export function stopAuraSpeech() {
  playbackCancelled = true;
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
  if (currentUrl) {
    URL.revokeObjectURL(currentUrl);
    currentUrl = null;
  }
}

export function getActiveAuraSpeechJobId() {
  return activeJobId;
}

export function getPendingAuraSpeechBlob() {
  return pendingGestureBlob;
}

export function clearPendingAuraSpeech() {
  pendingGestureBlob = null;
  pendingRemainingSegments = null;
}

async function prepareAudio(blob: Blob) {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
  if (currentUrl) {
    URL.revokeObjectURL(currentUrl);
    currentUrl = null;
  }
  const started = performance.now();
  const url = URL.createObjectURL(blob);
  const audio = new Audio();
  audio.preload = "auto";
  audio.setAttribute("playsinline", "true");
  audio.setAttribute("webkit-playsinline", "true");
  audio.src = url;
  currentAudio = audio;
  currentUrl = url;

  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("AURA speech playback failed"));
    };
    const cleanup = () => {
      audio.removeEventListener("canplay", onReady);
      audio.removeEventListener("error", onError);
    };
    audio.addEventListener("canplay", onReady);
    audio.addEventListener("error", onError);
    audio.load();
  });

  return { audio, started };
}

async function waitForAudioEnd(audio: HTMLAudioElement) {
  if (audio.ended || playbackCancelled) return;
  await new Promise<void>((resolve) => {
    const onEnded = () => {
      audio.removeEventListener("ended", onEnded);
      resolve();
    };
    audio.addEventListener("ended", onEnded);
  });
}

export async function playAuraSpeech(blob: Blob): Promise<AuraSpeechPlayResult> {
  const { audio, started } = await prepareAudio(blob);
  try {
    await audio.play();
  } catch (error) {
    const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "NotSupportedError");
    if (denied) {
      pendingGestureBlob = blob;
      throw new AuraSpeechNeedsGestureError(
        blob,
        Math.round(performance.now() - started),
        Number.isFinite(audio.duration) ? audio.duration : 0,
      );
    }
    throw error;
  }
  pendingGestureBlob = null;
  const firstAudioMs = Math.round(performance.now() - started);
  audio.onended = () => {
    if (currentAudio === audio) {
      currentAudio = null;
    }
  };
  return {
    firstAudioMs,
    durationSec: Number.isFinite(audio.duration) ? audio.duration : 0,
    needsGesture: false,
  };
}

async function playRemainingSegments(remaining: AsyncGenerator<Blob> | null | undefined) {
  if (!remaining) return;
  const firstAudio = currentAudio;
  if (firstAudio && !firstAudio.ended) await waitForAudioEnd(firstAudio);
  for await (const segment of remaining) {
    if (playbackCancelled) return;
    const played = await playAuraSpeech(segment);
    const audio = currentAudio;
    if (audio && !audio.ended) await waitForAudioEnd(audio);
    void played;
  }
}

export async function playPendingAuraSpeech(): Promise<AuraSpeechPlayResult> {
  const blob = pendingGestureBlob;
  const remaining = pendingRemainingSegments;
  if (!blob) throw new Error("AURA speech is not waiting for Play");
  pendingRemainingSegments = null;
  const first = await playAuraSpeech(blob);
  await playRemainingSegments(remaining);
  return first;
}

export async function playAuraSpeechProgressive(
  firstBlob: Blob,
  remainingSegments?: AsyncGenerator<Blob> | null,
  jobId: string | null = null,
): Promise<AuraSpeechPlayResult> {
  activeJobId = jobId;
  try {
    const first = await playAuraSpeech(firstBlob);
    await playRemainingSegments(remainingSegments);
    return first;
  } catch (error) {
    if (isAuraSpeechNeedsGesture(error)) {
      pendingRemainingSegments = remainingSegments ?? null;
      throw new AuraSpeechNeedsGestureError(
        error.blob,
        error.firstAudioMs,
        error.durationSec,
        remainingSegments ?? null,
        jobId,
      );
    }
    throw error;
  } finally {
    if (!pendingGestureBlob) activeJobId = null;
  }
}

export async function playAuraVoiceJob(playback: AuraSpeechPlaybackJob): Promise<AuraSpeechPlayResult> {
  if (playbackInFlight) throw new Error("AURA speech is already in progress");
  playbackInFlight = true;
  playbackCancelled = false;
  try {
    const result = await playAuraSpeechProgressive(playback.firstBlob, playback.remainingSegments, playback.jobId);
    return { ...result, firstAudioMs: playback.firstAudioMs };
  } finally {
    playbackInFlight = false;
  }
}

export function auraSpeechSupportsProgressivePlayback() {
  return typeof Audio !== "undefined";
}

export function isAuraSpeechNeedsGesture(error: unknown): error is AuraSpeechNeedsGestureError {
  return error instanceof AuraSpeechNeedsGestureError;
}
