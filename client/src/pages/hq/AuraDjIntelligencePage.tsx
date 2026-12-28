/**
 * Founder AURA DJ Intelligence for Headquarters.
 * Talks only to authenticated HQ routes. The Dell worker reaches the loopback music server.
 * Does not load decks, move the mixer, or publish Voicebox.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import HQLayout from "../../layouts/HQLayout";
import { HqPanel } from "../../components/hq/HqPanel";
import { StatusBadge } from "../../components/hq/StatusBadge";
import { playAuraSpeech } from "../../lib/auraSpeech";
import { AURA_DJ_LIMITS } from "@shared/auraDjLimits";
import { createPushToTalkController, type PushToTalkController } from "@shared/auraDjPushToTalk";

type DjStatus = {
  ok?: boolean;
  enabled?: boolean;
  disabled?: boolean;
  offline?: boolean;
  serviceState?: "disabled" | "offline" | "online";
  publicDjServer?: boolean;
  publicVoicebox?: boolean;
  playbackControl?: boolean;
  mixerAuthority?: string;
  worker?: {
    online?: boolean;
    djServerOk?: boolean;
    voiceboxOk?: boolean;
    ns7Present?: boolean;
    liveVerified?: boolean;
    lastHeartbeatAt?: string | null;
    lastRecoveryAt?: string | null;
    lastRecoveryOk?: boolean | null;
  };
  live?: {
    verified?: boolean;
    current?: { artist?: string; title?: string; bpm?: number; key?: string; playbackPositionSec?: number; deck?: string };
    reason?: string;
  } | null;
  session?: {
    mood?: string | null;
    staged?: unknown[];
    upcoming?: unknown[];
    currentTrack?: { title?: string; artist?: string } | null;
  } | null;
  preferences?: {
    likedMoods?: Record<string, number>;
    preferredTransitions?: unknown[];
  } | null;
  stats?: { tracks?: number; withBpm?: number; withKey?: number };
  error?: string;
};

type TrackRow = {
  artist?: string;
  title?: string;
  bpm?: number;
  key?: string;
  why?: string;
};

const COMMANDS = [
  "AURA, what's playing?",
  "AURA, recommend the next compatible track.",
  "AURA, make it more romantic.",
  "AURA, bring the energy up for the party.",
  "Move into some reggae, then house.",
  "AURA, prepare a two-hour old-school set.",
];

async function djFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/hq/aura/dj${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }
  return payload as T;
}

const AuraDjIntelligencePage: React.FC = () => {
  const [status, setStatus] = useState<DjStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [reply, setReply] = useState("");
  const [tracks, setTracks] = useState<TrackRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [artist, setArtist] = useState("");
  const [genre, setGenre] = useState("");
  const talkRef = useRef<PushToTalkController | null>(null);
  const runCommandRef = useRef<(text: string) => Promise<void>>(async () => undefined);
  const [talking, setTalking] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await djFetch<DjStatus>("/status");
      setStatus(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "DJ status unavailable");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const healthLabel = useMemo(() => {
    if (!status) return "Checking Dell bridge";
    if (status.disabled || status.enabled === false || status.serviceState === "disabled") {
      return "DJ service disabled until Founder enablement";
    }
    if (status.offline || status.serviceState === "offline" || !status.worker?.online) return "Dell workstation offline";
    return "Dell workstation online";
  }, [status]);

  const commandsBlocked = Boolean(
    busy || !status || status.disabled || status.enabled === false || status.offline || status.serviceState !== "online",
  );

  async function runCommand(text: string) {
    const spoken = text.trim();
    if (!spoken) return;
    if (spoken.length > AURA_DJ_LIMITS.maxCommandChars) {
      setReply("Command is too long.");
      return;
    }
    setBusy(true);
    setReply("Preparing…");
    try {
      const payload = await djFetch<{ result?: { spoken?: string; result?: { tracks?: TrackRow[]; next?: TrackRow } } }>("/command", {
        method: "POST",
        body: JSON.stringify({ text: spoken }),
      });
      const result = payload.result || {};
      setReply(result.spoken || "Command complete.");
      const nextTracks = result.result?.tracks || (result.result?.next ? [result.result.next] : []);
      setTracks(nextTracks);
      await refresh();
    } catch (err) {
      setReply(err instanceof Error ? err.message : "Command failed");
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    setBusy(true);
    try {
      const payload = await djFetch<{ result?: { tracks?: TrackRow[] } }>("/search", {
        method: "POST",
        body: JSON.stringify({ artist, genre }),
      });
      setTracks(payload.result?.tracks || []);
      setReply(`Found ${(payload.result?.tracks || []).length} tracks.`);
    } catch (err) {
      setReply(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  async function speakReply() {
    if (!reply) return;
    setBusy(true);
    try {
      const payload = await djFetch<{ audioUrl?: string }>("/speak", {
        method: "POST",
        body: JSON.stringify({ text: reply }),
      });
      if (!payload.audioUrl) throw new Error("AURA 2.0 audio unavailable");
      const audio = await fetch(payload.audioUrl, { credentials: "include" });
      if (!audio.ok) throw new Error("AURA 2.0 audio unavailable");
      await playAuraSpeech(await audio.blob());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice reply failed");
    } finally {
      setBusy(false);
    }
  }

  async function recover() {
    setBusy(true);
    try {
      await djFetch("/recover", { method: "POST", body: JSON.stringify({}) });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recovery failed");
    } finally {
      setBusy(false);
    }
  }

  async function blobToBase64(blob: Blob) {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  }

  useEffect(() => {
    runCommandRef.current = runCommand;
  });

  useEffect(() => {
    const controller = createPushToTalkController({
      getUserMedia: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      createRecorder: (stream, mime) =>
        (mime ? new MediaRecorder(stream as MediaStream, { mimeType: mime }) : new MediaRecorder(stream as MediaStream)) as never,
      isTypeSupported: (mime) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime),
      onSubmit: async (blob, filename) => {
        setBusy(true);
        try {
          if (blob.size > AURA_DJ_LIMITS.maxUploadBytes) throw new Error("dj_recording_too_large");
          const payload = await djFetch<{ result?: { text?: string } }>("/transcribe", {
            method: "POST",
            body: JSON.stringify({ audioBase64: await blobToBase64(blob as Blob), filename }),
          });
          const text = payload.result?.text || "";
          setCommand(text);
          if (text) await runCommandRef.current(text);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Push-to-talk failed");
        } finally {
          setBusy(false);
          setTalking(false);
        }
      },
      onError: (error) => {
        setTalking(false);
        setError(error.message || "Push-to-talk failed");
      },
    });
    talkRef.current = controller;
    return () => {
      controller.dispose();
      talkRef.current = null;
    };
  }, []);

  async function startTalk() {
    if (commandsBlocked) return;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot record audio. Type the command instead.");
      return;
    }
    setTalking(true);
    setError(null);
    await talkRef.current?.begin();
  }

  function stopTalk() {
    talkRef.current?.release();
    setTalking(false);
  }

  function cancelTalk() {
    talkRef.current?.cancel();
    setTalking(false);
  }

  const live = status?.live;
  const liveLine = live?.verified && live.current
    ? `Deck ${live.current.deck || "—"} · ${live.current.artist || "Unknown"} · ${live.current.title || "Unknown"} · ${live.current.bpm || "—"} BPM · ${live.current.key || "no key"}`
    : "Live track is unverified. Tell AURA the current track rather than guessing.";

  return (
    <HQLayout>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        <div>
          <h1 style={{ margin: 0, color: "var(--hq-gold)" }}>AURA DJ Intelligence</h1>
          <p style={{ color: "var(--hq-muted, #b7b09f)", marginTop: "0.4rem" }}>
            Founder-only cross-device command center. Dell remains the Serato and analysis workstation.
          </p>
        </div>
        <StatusBadge
          label={status?.disabled || status?.enabled === false ? "DISABLED" : status?.offline ? "OFFLINE" : "RC"}
          variant="gold"
        />
      </div>

      <div style={{ display: "grid", gap: "1rem" }}>
        <HqPanel title="Connection health" subtitle="Authenticated HQ bridge. Voicebox and the local music server stay private.">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "0.75rem" }}>
            {[
              ["Bridge", healthLabel],
              ["DJ server", status?.worker?.djServerOk ? "Online" : "Offline"],
              ["AURA 2.0", status?.worker?.voiceboxOk ? "Ready" : "Offline"],
              ["NS7III", status?.worker?.ns7Present ? "Present" : "Disconnected"],
              ["Live playback", status?.worker?.liveVerified ? "Verified" : "Unverified"],
              ["Library", status?.stats?.tracks ? `${status.stats.tracks} tracks` : "—"],
            ].map(([label, value]) => (
              <div key={label} style={{ border: "1px solid var(--hq-gold-border, rgba(201,162,39,0.35))", borderRadius: 8, padding: "0.75rem" }}>
                <div style={{ color: "var(--hq-muted, #b7b09f)", fontSize: 12, textTransform: "uppercase" }}>{label}</div>
                <div style={{ color: "var(--hq-gold)", marginTop: 4 }}>{value}</div>
              </div>
            ))}
          </div>
          {(status?.disabled || status?.enabled === false || status?.offline || error) && (
            <p style={{ color: "#f0d78c" }}>
              {error
                || (status?.disabled || status?.enabled === false
                  ? "DJ service is disabled. Commands are not accepted until Founder enablement."
                  : status?.worker?.online
                    ? "Dell DJ server is offline. Recover can restart the private loopback server."
                    : "Dell workstation is offline. Commands fail closed until the worker heartbeat returns.")}
            </p>
          )}
          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", marginTop: "0.8rem" }}>
            <button type="button" onClick={() => void refresh()} disabled={busy}>Refresh health</button>
            <button
              type="button"
              onClick={() => void recover()}
              disabled={busy || Boolean(status?.disabled || status?.enabled === false || !status?.worker?.online)}
            >
              Recover Dell bridge
            </button>
          </div>
        </HqPanel>

        <HqPanel title="Live musical context" subtitle="Playback, decks, and mixer stay with the Founder.">
          <p>{liveLine}</p>
          <p style={{ color: "var(--hq-muted, #b7b09f)" }}>
            Mood {status?.session?.mood || "unset"} · staged {(status?.session?.staged || []).length} · upcoming {(status?.session?.upcoming || []).length}
          </p>
        </HqPanel>

        <HqPanel title="Spoken and typed commands" subtitle={`Push-to-talk on this device. Recordings stop at ${AURA_DJ_LIMITS.maxRecordingMs / 1000} seconds. Replies use AURA 2.0 through Headquarters.`}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginBottom: "0.8rem" }}>
            {COMMANDS.map((text) => (
              <button key={text} type="button" onClick={() => { setCommand(text); void runCommand(text); }} disabled={commandsBlocked}>
                {text}
              </button>
            ))}
          </div>
          <textarea
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            rows={3}
            placeholder="AURA, recommend the next compatible track."
            style={{ width: "100%", marginBottom: "0.6rem" }}
          />
          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
            <button type="button" onClick={() => void runCommand(command)} disabled={commandsBlocked}>Run command</button>
            <button
              type="button"
              onPointerDown={(event) => {
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                void startTalk();
              }}
              onPointerUp={stopTalk}
              onPointerCancel={cancelTalk}
              disabled={commandsBlocked}
            >
              {talking ? "Listening…" : "Hold to talk"}
            </button>
            <button type="button" onClick={() => void speakReply()} disabled={busy || !reply || Boolean(status?.disabled || status?.offline)}>Speak last reply</button>
          </div>
          <p>{reply}</p>
        </HqPanel>

        <HqPanel title="Library search" subtitle="Metadata only. Music files stay on the Dell library.">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "0.6rem" }}>
            <input value={artist} onChange={(event) => setArtist(event.target.value)} placeholder="Artist" />
            <input value={genre} onChange={(event) => setGenre(event.target.value)} placeholder="Genre" />
            <button type="button" onClick={() => void runSearch()} disabled={commandsBlocked}>Search</button>
          </div>
          <div style={{ overflowX: "auto", marginTop: "0.8rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th align="left">Artist</th>
                  <th align="left">Title</th>
                  <th align="left">BPM</th>
                  <th align="left">Key</th>
                  <th align="left">Why</th>
                </tr>
              </thead>
              <tbody>
                {tracks.map((track, index) => (
                  <tr key={`${track.title || "track"}-${index}`}>
                    <td>{track.artist || "—"}</td>
                    <td>{track.title || "—"}</td>
                    <td>{track.bpm ?? "—"}</td>
                    <td>{track.key || "—"}</td>
                    <td>{track.why || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </HqPanel>
      </div>
    </HQLayout>
  );
};

export default AuraDjIntelligencePage;
