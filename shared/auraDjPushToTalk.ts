/**
 * Push-to-talk session for Founder devices.
 * Cancelling or releasing before the microphone opens always stops tracks.
 */
import { AURA_DJ_LIMITS, chooseRecordingFormat, filenameForMime } from "./auraDjLimits";

type AudioTrackLike = { stop: () => void };
type StreamLike = { getTracks: () => AudioTrackLike[] };
type BlobPartLike = { size: number };
type BlobLike = { size: number; type: string };

export type RecorderLike = {
  mimeType: string;
  state: string;
  start: (timeslice?: number) => void;
  stop: () => void;
  ondataavailable: ((event: { data?: BlobPartLike }) => void) | null;
  onstop: (() => void) | null;
  onerror: (() => void) | null;
};

type Session = {
  stream: StreamLike;
  recorder: RecorderLike;
  chunks: BlobPartLike[];
  startedAt: number;
  cancelled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  filename: string;
};

export type PushToTalkController = {
  begin: () => Promise<void>;
  release: () => void;
  cancel: () => void;
  dispose: () => void;
};

export function createPushToTalkController(options: {
  getUserMedia: () => Promise<StreamLike>;
  createRecorder: (stream: StreamLike, mime: string) => RecorderLike;
  isTypeSupported: (mime: string) => boolean;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  makeBlob?: (parts: BlobPartLike[], type: string) => BlobLike;
  onSubmit: (blob: BlobLike, filename: string) => Promise<void> | void;
  onError: (error: Error) => void;
}): PushToTalkController {
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  const makeBlob = options.makeBlob ?? ((parts, type) => new Blob(parts as ConstructorParameters<typeof Blob>[0], { type }));
  let holding = false;
  let generation = 0;
  let session: Session | null = null;

  function stopStream(stream: StreamLike) {
    for (const track of stream.getTracks()) track.stop();
  }

  function finish(cancel: boolean) {
    const current = session;
    if (!current) return;
    current.cancelled = cancel || now() - current.startedAt < AURA_DJ_LIMITS.minRecordingMs;
    if (current.timer) clearTimer(current.timer);
    if (current.recorder.state !== "inactive") {
      current.recorder.stop();
      return;
    }
    stopStream(current.stream);
    session = null;
  }

  async function begin() {
    if (holding || session) return;
    holding = true;
    const id = ++generation;
    let stream: StreamLike;
    try {
      stream = await options.getUserMedia();
    } catch (error) {
      holding = false;
      options.onError(error instanceof Error ? error : new Error("dj_microphone_unavailable"));
      return;
    }
    if (!holding || id !== generation) {
      stopStream(stream);
      return;
    }
    const format = chooseRecordingFormat(options.isTypeSupported);
    let recorder: RecorderLike;
    try {
      recorder = options.createRecorder(stream, format.mime);
    } catch (error) {
      holding = false;
      stopStream(stream);
      options.onError(error instanceof Error ? error : new Error("dj_recording_invalid"));
      return;
    }
    const chunks: BlobPartLike[] = [];
    const next: Session = {
      stream,
      recorder,
      chunks,
      startedAt: now(),
      cancelled: false,
      timer: null,
      filename: format.filename,
    };
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };
    recorder.onerror = () => finish(true);
    recorder.onstop = () => {
      if (session === next) session = null;
      holding = false;
      if (next.timer) clearTimer(next.timer);
      stopStream(stream);
      if (next.cancelled) return;
      const duration = now() - next.startedAt;
      const blob = makeBlob(chunks, recorder.mimeType || format.mime || "application/octet-stream");
      if (duration > AURA_DJ_LIMITS.maxRecordingMs + 1_000 || blob.size <= 0 || blob.size > AURA_DJ_LIMITS.maxUploadBytes) {
        options.onError(new Error(blob.size > AURA_DJ_LIMITS.maxUploadBytes ? "dj_recording_too_large" : "dj_recording_invalid"));
        return;
      }
      void Promise.resolve(options.onSubmit(blob, filenameForMime(blob.type || format.mime || next.filename))).catch((error) => {
        options.onError(error instanceof Error ? error : new Error("dj_recording_invalid"));
      });
    };
    session = next;
    try {
      recorder.start(250);
    } catch (error) {
      session = null;
      holding = false;
      stopStream(stream);
      options.onError(error instanceof Error ? error : new Error("dj_recording_invalid"));
      return;
    }
    next.timer = setTimer(() => finish(false), AURA_DJ_LIMITS.maxRecordingMs);
  }

  function release() {
    holding = false;
    if (!session) {
      generation += 1;
      return;
    }
    finish(false);
  }

  function cancel() {
    holding = false;
    generation += 1;
    finish(true);
  }

  return {
    begin,
    release,
    cancel,
    dispose: cancel,
  };
}
