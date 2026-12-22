/**
 * Shared AURA speech playback for authorized IFCDC applications.
 * HQ session cookies are required by the caller. Voicebox is never contacted directly.
 */
export type AuraSpeechPlayResult = {
  firstAudioMs: number;
  durationSec: number;
};

let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;

export function stopAuraSpeech() {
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

export async function playAuraSpeech(blob: Blob): Promise<AuraSpeechPlayResult> {
  stopAuraSpeech();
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

  await audio.play();
  const firstAudioMs = Math.round(performance.now() - started);
  audio.onended = () => {
    if (currentAudio === audio) stopAuraSpeech();
  };
  return {
    firstAudioMs,
    durationSec: Number.isFinite(audio.duration) ? audio.duration : 0,
  };
}

export function auraSpeechSupportsProgressivePlayback() {
  return typeof Audio !== "undefined";
}
