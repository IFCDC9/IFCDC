/**
 * AURA MUSIC health + command-center payload for IFCDC HQ.
 *
 * Security:
 * - Never exposes ports 4177/4178 to the public internet.
 * - Cloud/Render HQ returns a clear "production node not on this host" payload
 *   without probing localhost (avoids hangs / false failures).
 * - Local Founder Mac HQ reads ~/Music/IFCDC-MUSIC/status/aura-music-ready.json
 *   (written by the private watchdog) and optionally probes 127.0.0.1 only.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { getLiveSeratoDashboard } from "./seratoLibrary";
import {
  FOUNDER_POWER_REQUIREMENTS,
  mapAuraMusicLaneStatus,
  type AuraMusicConnectivityAlert,
  type AuraMusicLaneStatus,
} from "./auraMusicStatusMap";

const MUSIC_ROOT = join(homedir(), "Music", "IFCDC-MUSIC");
const DEFAULT_STATUS = join(MUSIC_ROOT, "status", "aura-music-ready.json");
const EXPORTS_DIR = join(MUSIC_ROOT, "exports");
const JOBS_DIR = join(MUSIC_ROOT, "jobs");
const JOBS_QUEUE_FILE = join(JOBS_DIR, "queue.json");
const JOBS_CURRENT_FILE = join(JOBS_DIR, "current.json");

export type AuraMusicServiceState =
  | "ONLINE"
  | "OFFLINE"
  | "RECONNECTING"
  | "ERROR"
  | "READY"
  | "NOT READY"
  | "CONNECTED"
  | "DISCONNECTED"
  | "HEALTHY"
  | "NOT_APPLICABLE"
  | "UNKNOWN";

export interface AuraMusicCommandCenter {
  ok: boolean;
  configured: boolean;
  mode: "local_status_file" | "local_live_probe" | "cloud_hq" | "local_offline" | "remote_production_node";
  auraMusicReady: boolean;
  publicExposure: false;
  architecture: string;
  message?: string;
  generatedAt: string;
  statusGeneratedAt: string | null;
  currentPhase: string;
  phases: {
    phase1: { status: string; label: string };
    phase2: { status: string; label: string };
    phase2Hardening: { status: string; label: string };
    phase3: { status: string; label: string };
  };
  services: {
    musicIntelligence: AuraMusicServiceState;
    abletonBridge: AuraMusicServiceState;
    abletonLive: AuraMusicServiceState;
    productionNode: AuraMusicServiceState;
    watchdog: AuraMusicServiceState;
  };
  lastHeartbeatAt: string | null;
  lastHeartbeatAgeMs: number | null;
  bridgeBuild?: string | null;
  bridgeExpectedBuild?: string | null;
  bridgeRestartCount?: number;
  bridgeReconnectAttempts?: number;
  bridgeLastError?: string | null;
  autoRecoveryStatus?: string;
  remoteScriptStatus?: string;
  currentJob: AuraMusicJob | null;
  jobQueue: AuraMusicJob[];
  recentExports: AuraMusicExport[];
  sections: { id: string; label: string; available: boolean; status?: string; note?: string }[];
  summary: Record<string, string>;
  nodeLinked?: boolean;
  connectivityAlerts?: AuraMusicConnectivityAlert[];
  founderPowerRequirements?: readonly string[];
  nodeId?: string;
  nodeLabel?: string;
  modules?: {
    mixingIntelligence: { status: string; label: string };
    samplingMastery: { status: string; label: string; mastered?: string };
    vocalProductionGate: { status: string; label: string };
    masteringEngine: { status: string; label: string };
    abletonMastery: {
      overallPercent: number | null;
      level9Complete: boolean;
      level7Complete: boolean;
      labMatrixPercent?: number | null;
      fullMasteryDomainsMastered?: number | null;
      fullMasteryDomainsTotal?: number | null;
      live10LimitedCount?: number | null;
      layeredCloseoutPercent?: number | null;
    };
  };
}

export interface AuraMusicJob {
  id: string;
  title: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
  detail?: string;
}

export interface AuraMusicExport {
  name: string;
  path: string;
  modifiedAt: string;
  sizeBytes: number;
}

const ARCHITECTURE =
  "Authorized Device → IFCDC HQ → AURA MUSIC → Secure Music Job Queue → Ableton Production Node → Music Library";

function buildSections(): NonNullable<AuraMusicCommandCenter["sections"]> {
  const m = readMasterySnapshot();
  const samplingNote = m.level7Complete
    ? `Level 7 Sampling — ${m.l7Mastered ?? 18}/${m.l7Total ?? 18} mastered · IFCDC Music Library`
    : "Level 7 Sampling — operational · IFCDC Music Library";
  return [
    { id: "dashboard", label: "Dashboard", available: true, status: "ACTIVE" },
    {
      id: "library",
      label: "Library",
      available: true,
      status: "ACTIVE",
      note: "IFCDC Music Library — ingest, rights, search on production node",
    },
    {
      id: "projects",
      label: "Projects",
      available: true,
      status: "ACTIVE",
      note: "MUSIC-###### projects + Signature Sound productions",
    },
    {
      id: "mix",
      label: "Mix",
      available: true,
      status: "ACTIVE",
      note: "Mixing Intelligence — controlled engineering racks + Mix review",
    },
    {
      id: "sampling",
      label: "Sampling",
      available: true,
      status: "ACTIVE",
      note: samplingNote,
    },
    {
      id: "master",
      label: "Master",
      available: true,
      status: "ACTIVE",
      note: "AURA Mastering Engine — validation masters (final human vocal still required)",
    },
    { id: "jobs", label: "Jobs", available: true, status: "ACTIVE", note: "Secure Music Job Queue" },
    {
      id: "ableton",
      label: "Ableton",
      available: true,
      status: "ACTIVE",
      note: `Core Ready ${m.coreProductionReadiness || "PRODUCTION_READY"} · Full capability ${m.fullAbletonCapabilityMasteryPercent ?? 49.6}% continuing`,
    },
    {
      id: "serato",
      label: "AURA DJ",
      available: true,
      status: "ACTIVE",
      note: "Serato Phase 1 — library intelligence (observe/read); separate from Ableton %",
    },
  ];
}

function statusPath(): string {
  return process.env.AURA_MUSIC_STATUS_FILE || DEFAULT_STATUS;
}

/** Local node is available when env is set OR the Mac status file exists on this host. */
function hasLocalNodeSignal(): boolean {
  if (String(process.env.AURA_MUSIC_LOCAL_NODE || "").trim() === "1") return true;
  return existsSync(statusPath());
}

function readJsonFile<T>(path: string): T | null {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

function listRecentExports(limit = 12): AuraMusicExport[] {
  try {
    if (!existsSync(EXPORTS_DIR)) return [];
    return readdirSync(EXPORTS_DIR)
      .filter((n) => !n.startsWith(".") && !n.endsWith(".status.json"))
      .map((name) => {
        const full = join(EXPORTS_DIR, name);
        const st = statSync(full);
        return {
          name,
          path: full,
          modifiedAt: st.mtime.toISOString(),
          sizeBytes: st.size,
        };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
      .slice(0, limit);
  } catch {
    return [];
  }
}

function readJobs(): { current: AuraMusicJob | null; queue: AuraMusicJob[] } {
  const current = readJsonFile<AuraMusicJob>(JOBS_CURRENT_FILE);
  const queueRaw = readJsonFile<{ jobs?: AuraMusicJob[] } | AuraMusicJob[]>(JOBS_QUEUE_FILE);
  let queue: AuraMusicJob[] = [];
  if (Array.isArray(queueRaw)) queue = queueRaw;
  else if (queueRaw && Array.isArray(queueRaw.jobs)) queue = queueRaw.jobs;
  return { current, queue };
}

/** Eligible lab mastery — LIVE_10_COMPATIBILITY_LIMITATION is excluded from the 100% gate. */
export function computeLabMastery(caps: Array<{ status?: string }>): {
  catalogTotal: number;
  mastered: number;
  eligibleTotal: number;
  live10Limited: number;
  labMatrixPercent: number | null;
} {
  const catalogTotal = caps.length;
  const live10Limited = caps.filter((c) => c.status === "LIVE_10_COMPATIBILITY_LIMITATION").length;
  const eligible = caps.filter((c) => c.status !== "LIVE_10_COMPATIBILITY_LIMITATION");
  const mastered = eligible.filter((c) => c.status === "MASTERED").length;
  const eligibleTotal = eligible.length;
  const labMatrixPercent = eligibleTotal
    ? Math.round((mastered / eligibleTotal) * 1000) / 10
    : catalogTotal
      ? 0
      : null;
  return { catalogTotal, mastered, eligibleTotal, live10Limited, labMatrixPercent };
}

function readMasterySnapshot() {
  const masteryRoot = join(MUSIC_ROOT, "mastery");
  const read = (name: string) => readJsonFile<Record<string, unknown>>(join(masteryRoot, name));
  const l7 = read("levels-7-status.json");
  const l9 = read("levels-9-status.json");
  const l10 = read("levels-10-status.json");
  const vocal = read("vocal-gate-status.json");
  const mastering = read("mastering-engine-status.json");
  const matrix = read("capability-matrix.json");

  const level7Complete = Boolean((l7?.level7 as { complete?: boolean })?.complete);
  const level9Complete = Boolean((l9?.level9 as { complete?: boolean })?.complete);
  const level10Complete = Boolean((l10?.level10 as { complete?: boolean })?.complete) || Boolean(l10?.gate);
  const vocalComplete = Boolean(vocal?.gate && String(vocal.gate).includes("ALL CHECKS PASSED"));
  const masteringActive = Boolean(
    mastering?.gate && String(mastering.gate).includes("ALL CHECKS PASSED")
  );

  const foundation = readJsonFile<Record<string, unknown>>(join(masteryRoot, "foundation-readiness.json"));
  // Layered/future closeout meter (historical 49.6) — not the lab catalog.
  const layeredCloseoutPercent =
    typeof foundation?.fullAbletonCapabilityMasteryPercent === "number"
      ? (foundation.fullAbletonCapabilityMasteryPercent as number)
      : 49.6;

  let labMatrixPercent: number | null = null;
  let fullMasteryDomainsMastered: number | null = null;
  let fullMasteryDomainsTotal: number | null = null;
  let live10LimitedCount: number | null = null;
  if (matrix?.capabilities && Array.isArray(matrix.capabilities)) {
    const lab = computeLabMastery(matrix.capabilities as Array<{ status?: string }>);
    fullMasteryDomainsTotal = lab.eligibleTotal;
    fullMasteryDomainsMastered = lab.mastered;
    labMatrixPercent = lab.labMatrixPercent;
    live10LimitedCount = lab.live10Limited;
  }

  const seratoStatus = readJsonFile<Record<string, unknown>>(
    join(MUSIC_ROOT, "library/aura-dj/serato-status.json")
  );

  let liveSerato: ReturnType<typeof getLiveSeratoDashboard> | null = null;
  try {
    liveSerato = getLiveSeratoDashboard();
  } catch {
    liveSerato = null;
  }

  const live = (liveSerato?.live || {}) as Record<string, string>;
  const crates = liveSerato?.crates || [];

  return {
    overallPercent: labMatrixPercent,
    fullAbletonCapabilityMasteryPercent: labMatrixPercent,
    layeredCloseoutPercent,
    labMatrixPercent,
    coreProductionReadiness: (foundation?.coreProductionReadiness as string) || "PRODUCTION_READY",
    fullMasteryDomainsMastered,
    fullMasteryDomainsTotal,
    live10LimitedCount,
    level7Complete,
    level9Complete,
    level10Complete,
    vocalComplete,
    masteringActive,
    l7Mastered: (l7?.level7 as { mastered?: number; total?: number })?.mastered,
    l7Total: (l7?.level7 as { total?: number })?.total ?? 18,
    masteringCaps: mastering?.capabilitiesValidated as number | undefined,
    masteringTotal: mastering?.capabilitiesTotal as number | undefined,
    auraDjSerato: {
      phase: liveSerato?.phase || (seratoStatus?.phase as string) || "PHASE_1_LIBRARY_INTELLIGENCE",
      domains: liveSerato?.domains || (seratoStatus?.domains as Record<string, string>) || {},
      updatedAt: liveSerato?.updatedAt || (seratoStatus?.updatedAt as string) || null,
      live,
      apps: liveSerato?.apps || [],
      libraries: liveSerato?.libraries || [],
      crates: crates.map((c) => ({
        name: c.name,
        path: c.path,
        parent: c.parent,
        trackCount: c.trackCount,
      })),
      sampleTrackCount: liveSerato?.totals?.trackEntriesVisible ?? null,
    },
  };
}

function moduleBlock(remote?: {
  overallPercent?: number | null;
  level7Complete?: boolean;
  level9Complete?: boolean;
  level10Complete?: boolean;
  vocalComplete?: boolean;
  masteringActive?: boolean;
  l7Mastered?: number;
  l7Total?: number;
  masteringCaps?: number;
  masteringTotal?: number;
  auraDjHq?: Record<string, unknown> | null;
} | null) {
  const local = readMasterySnapshot();
  const remoteHq = remote?.auraDjHq || null;
  const auraDjSerato = remoteHq
    ? {
        phase: "AURA_DJ_SERATO_LIVE",
        domains: (remoteHq.domains as Record<string, string>) || local.auraDjSerato?.domains || {},
        updatedAt: (remoteHq.generatedAt as string) || local.auraDjSerato?.updatedAt || null,
        live: (remoteHq.live as Record<string, string>) || local.auraDjSerato?.live || {},
        visibility: remoteHq.visibility || null,
        progress: remoteHq.progress || null,
        currentBlocker: remoteHq.currentBlocker || null,
        coreFoundation: remoteHq.coreFoundation || null,
        certification: remoteHq.certification || null,
        autonomousMode: remoteHq.autonomousMode || null,
        operatingModel: remoteHq.operatingModel || null,
        intelligence: remoteHq.intelligence || null,
        memory: remoteHq.memory || null,
        catalog: remoteHq.catalog || null,
        decks: remoteHq.decks || null,
        apps: local.auraDjSerato?.apps || [],
        libraries: local.auraDjSerato?.libraries || [],
        crates: local.auraDjSerato?.crates || [],
        sampleTrackCount: local.auraDjSerato?.sampleTrackCount ?? null,
        source: remoteHq.source || "remote_production_node",
      }
    : local.auraDjSerato;
  const m = {
    overallPercent: local.overallPercent ?? remote?.overallPercent ?? null,
    level7Complete: local.level7Complete || Boolean(remote?.level7Complete),
    level9Complete: local.level9Complete || Boolean(remote?.level9Complete),
    level10Complete: local.level10Complete || Boolean(remote?.level10Complete),
    vocalComplete: local.vocalComplete || Boolean(remote?.vocalComplete),
    masteringActive: local.masteringActive || Boolean(remote?.masteringActive),
    l7Mastered: local.l7Mastered ?? remote?.l7Mastered,
    l7Total: local.l7Total ?? remote?.l7Total ?? 18,
    masteringCaps: local.masteringCaps ?? remote?.masteringCaps,
    masteringTotal: local.masteringTotal ?? remote?.masteringTotal ?? 44,
    coreProductionReadiness: local.coreProductionReadiness,
    fullAbletonCapabilityMasteryPercent: local.fullAbletonCapabilityMasteryPercent,
    labMatrixPercent: local.labMatrixPercent,
    fullMasteryDomainsMastered: local.fullMasteryDomainsMastered,
    fullMasteryDomainsTotal: local.fullMasteryDomainsTotal,
    live10LimitedCount: local.live10LimitedCount ?? null,
    layeredCloseoutPercent: local.layeredCloseoutPercent ?? null,
    auraDjSerato,
  };
  return {
    mixingIntelligence: { status: "ACTIVE", label: "Mixing Intelligence — engineering racks + Mix review" },
    samplingMastery: {
      status: m.level7Complete ? "COMPLETE" : "ACTIVE",
      label: m.level7Complete
        ? `Sampling Mastery — ${m.l7Mastered ?? 18}/${m.l7Total ?? 18} mastered`
        : "Sampling Mastery — in progress",
      mastered: m.level7Complete ? `${m.l7Mastered ?? 18}/${m.l7Total ?? 18}` : undefined,
    },
    vocalProductionGate: {
      status: m.vocalComplete ? "COMPLETE" : "NOT STARTED",
      label: m.vocalComplete ? "Vocal Production Gate — Hard Street Soul V6" : "Vocal Production Gate — pending",
    },
    masteringEngine: {
      status: "ACTIVE",
      label: m.masteringActive
        ? `AURA Mastering Engine — ${m.masteringCaps ?? 44}/${m.masteringTotal ?? 44} validated (validation masters only)`
        : "AURA Mastering Engine — Premaster → Master A/B/C validation workspace",
    },
    abletonMastery: {
      overallPercent: m.overallPercent,
      level9Complete: m.level9Complete,
      level7Complete: m.level7Complete,
      level10Complete: m.level10Complete,
      coreProductionReadiness: m.coreProductionReadiness || "PRODUCTION_READY",
      fullAbletonCapabilityMasteryPercent:
        m.fullAbletonCapabilityMasteryPercent ?? m.overallPercent,
      labMatrixPercent: m.labMatrixPercent ?? null,
      fullMasteryDomainsMastered: m.fullMasteryDomainsMastered ?? null,
      fullMasteryDomainsTotal: m.fullMasteryDomainsTotal ?? null,
      live10LimitedCount: m.live10LimitedCount ?? null,
      layeredCloseoutPercent: m.layeredCloseoutPercent ?? null,
    },
    auraDjSerato: m.auraDjSerato || null,
  };
}

function attachModules(
  payload: AuraMusicCommandCenter,
  remote?: Parameters<typeof moduleBlock>[0]
): AuraMusicCommandCenter {
  return { ...payload, modules: moduleBlock(remote) };
}

function finalizePayload(
  payload: AuraMusicCommandCenter,
  remote?: Parameters<typeof moduleBlock>[0]
): AuraMusicCommandCenter {
  return attachModules({ ...payload, sections: buildSections() }, remote);
}

function applyLane(payload: AuraMusicCommandCenter, lane: AuraMusicLaneStatus): AuraMusicCommandCenter {
  return {
    ...payload,
    ok: lane.auraMusicReady,
    auraMusicReady: lane.auraMusicReady,
    message: lane.message,
    services: {
      musicIntelligence: lane.musicIntelligence,
      abletonBridge: lane.abletonBridge,
      abletonLive: lane.abletonLive,
      productionNode: lane.productionNode,
      watchdog: lane.watchdog,
    },
    autoRecoveryStatus: lane.autoRecoveryStatus,
    nodeLinked: lane.nodeLinked,
    connectivityAlerts: lane.alerts,
    founderPowerRequirements: [...lane.founderPowerRequirements],
    summary: {
      ...payload.summary,
      "Music Intelligence": lane.musicIntelligence,
      "Ableton Bridge": lane.abletonBridge,
      "Ableton Live": lane.abletonLive,
      "Production Node": lane.productionNode,
      Watchdog: lane.watchdog,
      "Node link": lane.nodeLinked ? "LINKED" : "UNLINKED",
      "Auto-Recovery": lane.autoRecoveryStatus,
    },
  };
}

function phaseBlock(phase3Status: "ACTIVE" | "BLOCKED" = "ACTIVE") {
  return {
    phase1: { status: "PASS", label: "AURA ↔ Ableton Bridge" },
    phase2: { status: "PASS", label: "Audio Intelligence Foundation" },
    phase2Hardening: { status: "PASS", label: "Auto-start / recovery (LaunchAgents)" },
    phase3: {
      status: phase3Status === "ACTIVE" ? "ACTIVE" : "BLOCKED",
      label:
        phase3Status === "ACTIVE"
          ? "Mixing Intelligence — controlled engineering racks + Mix V1"
          : "Automatic mixing — awaiting Founder authorization",
    },
  };
}

function cloudPayload(): AuraMusicCommandCenter {
  const generatedAt = new Date().toISOString();
  const lane = mapAuraMusicLaneStatus({
    musicIntelligence: "OFFLINE",
    abletonBridge: "OFFLINE",
    abletonLive: "DISCONNECTED",
    watchdog: "ERROR",
    nodeLinked: false,
    liveRunning: false,
  });
  return finalizePayload(
    applyLane(
      {
        ok: false,
        configured: false,
        mode: "cloud_hq",
        auraMusicReady: false,
        publicExposure: false,
        architecture: ARCHITECTURE,
        message:
          "AURA MUSIC production node is not linked. Enroll the Founder Mac agent so it can push authenticated heartbeats to HQ. Ports 4177/4178 stay private.",
        generatedAt,
        statusGeneratedAt: null,
        currentPhase: "2 (hardened) — production node offline from this HQ host",
        phases: phaseBlock("ACTIVE"),
        services: {
          musicIntelligence: "OFFLINE",
          abletonBridge: "OFFLINE",
          abletonLive: "DISCONNECTED",
          productionNode: "OFFLINE",
          watchdog: "ERROR",
        },
        lastHeartbeatAt: null,
        lastHeartbeatAgeMs: null,
        bridgeBuild: null,
        bridgeExpectedBuild: null,
        bridgeRestartCount: 0,
        bridgeReconnectAttempts: 0,
        bridgeLastError: null,
        autoRecoveryStatus: "WAITING_FOR_NODE",
        remoteScriptStatus: "UNKNOWN",
        currentJob: null,
        jobQueue: [],
        recentExports: [],
        sections: [],
        summary: {
          "Music Intelligence": "OFFLINE",
          "Ableton Bridge": "OFFLINE",
          "Ableton Live": "DISCONNECTED",
          "Production Node": "OFFLINE",
          Watchdog: "ERROR",
        },
        founderPowerRequirements: [...FOUNDER_POWER_REQUIREMENTS],
      },
      lane
    )
  );
}

function fromRemoteNodeSnapshot(snap: {
  online: boolean;
  nodeId: string | null;
  label: string | null;
  lastSeenAt: string | null;
  ageMs: number | null;
  heartbeat: Record<string, unknown> | null;
  timedOut: boolean;
}): AuraMusicCommandCenter {
  if (!snap.online || !snap.heartbeat) {
    const base = cloudPayload();
    const lane = mapAuraMusicLaneStatus({
      musicIntelligence: "OFFLINE",
      abletonBridge: "OFFLINE",
      abletonLive: "DISCONNECTED",
      watchdog: "ERROR",
      nodeLinked: false,
      liveRunning: false,
    });
    const message = snap.timedOut
      ? `Production node ${snap.nodeId ?? ""} last seen ${snap.lastSeenAt ?? "never"} — heartbeat timed out. Waiting for Mac agent reconnect.`
      : "Production node enrolled but no heartbeat received yet.";
    return finalizePayload(
      applyLane(
        {
          ...base,
          configured: true,
          mode: "remote_production_node",
          message,
          lastHeartbeatAt: snap.lastSeenAt,
          lastHeartbeatAgeMs: snap.ageMs,
          nodeId: snap.nodeId ?? undefined,
        },
        lane
      )
    );
  }

  const hb = snap.heartbeat as {
    services?: Record<string, string>;
    summary?: Record<string, string>;
    lastHeartbeatAt?: string | null;
    lastHeartbeatAgeMs?: number | null;
    bridgeBuild?: string | null;
    bridgeExpectedBuild?: string | null;
    bridgeRestartCount?: number;
    bridgeReconnectAttempts?: number;
    bridgeLastError?: string | null;
    autoRecoveryStatus?: string;
    remoteScriptStatus?: string;
    currentJob?: AuraMusicJob | null;
    jobQueue?: AuraMusicJob[];
    recentExports?: AuraMusicExport[];
    auraMusicReady?: boolean;
    statusGeneratedAt?: string | null;
    workerAvailable?: boolean;
    masterySnapshot?: {
      overallPercent?: number | null;
      fullAbletonCapabilityMasteryPercent?: number | null;
      labMatrixPercent?: number | null;
      fullMasteryDomainsMastered?: number | null;
      fullMasteryDomainsTotal?: number | null;
      live10LimitedCount?: number | null;
      layeredCloseoutPercent?: number | null;
      level7Complete?: boolean;
      level9Complete?: boolean;
      vocalComplete?: boolean;
      l7Mastered?: number;
      l7Total?: number;
    };
    modules?: AuraMusicCommandCenter["modules"];
  };

  const services = hb.services ?? {};
  const lane = mapAuraMusicLaneStatus({
    musicIntelligence: services.musicIntelligence,
    abletonBridge: services.abletonBridge,
    abletonLive: services.abletonLive || summaryRawFallback(hb.summary, "Ableton Live"),
    productionNodeReported: services.productionNode || summaryRawFallback(hb.summary, "Production Node"),
    watchdog: services.watchdog,
    nodeLinked: true,
    liveHeartbeatAgeMs: typeof hb.lastHeartbeatAgeMs === "number" ? hb.lastHeartbeatAgeMs : null,
  });

  const remoteMastery = {
    ...(hb.masterySnapshot || {}),
    overallPercent:
      hb.masterySnapshot?.labMatrixPercent ??
      hb.modules?.abletonMastery?.labMatrixPercent ??
      hb.masterySnapshot?.fullAbletonCapabilityMasteryPercent ??
      hb.masterySnapshot?.overallPercent ??
      hb.modules?.abletonMastery?.overallPercent ??
      null,
    level7Complete: hb.masterySnapshot?.level7Complete ?? hb.modules?.abletonMastery?.level7Complete,
    level9Complete: hb.masterySnapshot?.level9Complete ?? hb.modules?.abletonMastery?.level9Complete,
    vocalComplete:
      hb.masterySnapshot?.vocalComplete ?? hb.modules?.vocalProductionGate?.status === "COMPLETE",
    l7Mastered: hb.masterySnapshot?.l7Mastered,
    l7Total: hb.masterySnapshot?.l7Total,
    auraDjHq: (hb as { auraDjHq?: Record<string, unknown> }).auraDjHq || null,
  };

  return finalizePayload(applyLane({
    ok: lane.auraMusicReady,
    configured: true,
    mode: "remote_production_node",
    auraMusicReady: lane.auraMusicReady,
    publicExposure: false,
    architecture: ARCHITECTURE,
    message: lane.message,
    generatedAt: new Date().toISOString(),
    statusGeneratedAt: hb.statusGeneratedAt ?? snap.lastSeenAt,
    currentPhase: "3 — Mixing Intelligence (remote production node)",
    phases: phaseBlock("ACTIVE"),
    services: {
      musicIntelligence: lane.musicIntelligence,
      abletonBridge: lane.abletonBridge,
      abletonLive: lane.abletonLive,
      productionNode: lane.productionNode,
      watchdog: lane.watchdog,
    },
    lastHeartbeatAt: hb.lastHeartbeatAt ?? snap.lastSeenAt,
    lastHeartbeatAgeMs: hb.lastHeartbeatAgeMs ?? snap.ageMs,
    bridgeBuild: hb.bridgeBuild ?? null,
    bridgeExpectedBuild: hb.bridgeExpectedBuild ?? null,
    bridgeRestartCount: hb.bridgeRestartCount ?? 0,
    bridgeReconnectAttempts: hb.bridgeReconnectAttempts ?? 0,
    bridgeLastError: hb.bridgeLastError ?? null,
    autoRecoveryStatus: lane.autoRecoveryStatus,
    remoteScriptStatus: hb.remoteScriptStatus || "UNKNOWN",
    currentJob: (hb.currentJob as AuraMusicJob | null) ?? null,
    jobQueue: (hb.jobQueue as AuraMusicJob[]) ?? [],
    recentExports: (hb.recentExports as AuraMusicExport[]) ?? [],
    sections: [],
    summary: {
      "Music Intelligence": lane.musicIntelligence,
      "Ableton Bridge": lane.abletonBridge,
      "Ableton Live": lane.abletonLive,
      "Production Node": lane.productionNode,
      Watchdog: lane.watchdog,
      "Node ID": snap.nodeId ?? "—",
      Worker: hb.workerAvailable === false ? "UNAVAILABLE" : "AVAILABLE",
      "Bridge Build": hb.bridgeBuild || hb.summary?.["Bridge Build"] || "UNKNOWN",
    },
    nodeId: snap.nodeId ?? undefined,
    nodeLabel: snap.label ?? undefined,
  }, lane), remoteMastery);
}

function summaryRawFallback(summary: Record<string, string> | undefined, key: string): string | undefined {
  return summary?.[key];
}

function deriveFromStatus(raw: Record<string, unknown>): AuraMusicCommandCenter {
  const servicesRaw = (raw.services ?? {}) as Record<string, { status?: string; detail?: Record<string, unknown> }>;
  const summaryRaw = (raw.summary ?? {}) as Record<string, string>;

  const musicIntelligence = (servicesRaw.musicIntelligence?.status ||
    summaryRaw["Music Intelligence"] ||
    "OFFLINE") as AuraMusicServiceState;
  const abletonBridge = (servicesRaw.abletonBridge?.status ||
    summaryRaw["Ableton Bridge"] ||
    "OFFLINE") as AuraMusicServiceState;
  const nodeDetail = (servicesRaw.abletonProductionNode?.detail ?? {}) as {
    liveRunning?: boolean;
    heartbeatAgeMs?: number | null;
    heartbeat?: { ok?: boolean };
    status?: string;
  };
  const bridgeDetail = (servicesRaw.abletonBridge?.detail ?? {}) as {
    ableton?: { fileQueue?: { lastHeartbeatAt?: string; heartbeatAgeMs?: number; connectedHint?: boolean } };
    build?: string;
    expectedBuild?: string;
    lastHeartbeatAt?: string;
    lastHeartbeatAgeMs?: number;
    restartCount?: number;
    reconnectAttempts?: number;
    lastError?: string;
    autoRecoveryStatus?: string;
    remoteScriptStatus?: string;
  };
  const bridgeService = servicesRaw.abletonBridge as {
    status?: string;
    build?: string;
    expectedBuild?: string;
    lastHeartbeatAt?: string;
    lastHeartbeatAgeMs?: number;
    restartCount?: number;
    reconnectAttempts?: number;
    lastError?: string;
    autoRecoveryStatus?: string;
    remoteScriptStatus?: string;
  } | undefined;
  const fq = bridgeDetail.ableton?.fileQueue;
  const lastHeartbeatAt =
    bridgeService?.lastHeartbeatAt || bridgeDetail.lastHeartbeatAt || fq?.lastHeartbeatAt || null;
  const lastHeartbeatAgeMs =
    typeof bridgeService?.lastHeartbeatAgeMs === "number"
      ? bridgeService.lastHeartbeatAgeMs
      : typeof bridgeDetail.lastHeartbeatAgeMs === "number"
        ? bridgeDetail.lastHeartbeatAgeMs
        : typeof fq?.heartbeatAgeMs === "number"
          ? fq.heartbeatAgeMs
          : typeof nodeDetail.heartbeatAgeMs === "number"
            ? nodeDetail.heartbeatAgeMs
            : null;

  const liveService = servicesRaw.abletonLive as { status?: string } | undefined;
  const statusGeneratedAt = typeof raw.generatedAt === "string" ? raw.generatedAt : null;
  const statusAgeMs = statusGeneratedAt ? Date.now() - Date.parse(statusGeneratedAt) : null;
  const watchdog: AuraMusicServiceState =
    statusAgeMs != null && Number.isFinite(statusAgeMs) && statusAgeMs < 45_000 ? "HEALTHY" : "ERROR";

  const fqV2 = (bridgeDetail.ableton as { fileQueueV2?: { connectedHint?: boolean; heartbeatAgeMs?: number } } | undefined)
    ?.fileQueueV2;
  const liveAge =
    typeof nodeDetail.heartbeatAgeMs === "number"
      ? nodeDetail.heartbeatAgeMs
      : typeof fqV2?.heartbeatAgeMs === "number"
        ? fqV2.heartbeatAgeMs
        : lastHeartbeatAgeMs;
  const lane = mapAuraMusicLaneStatus({
    musicIntelligence,
    abletonBridge,
    abletonLive: liveService?.status || summaryRaw["Ableton Live"],
    productionNodeReported:
      servicesRaw.abletonProductionNode?.status ||
      summaryRaw["Ableton Production Node"] ||
      summaryRaw["Production Node"],
    watchdog,
    nodeLinked: true,
    liveRunning: nodeDetail.liveRunning,
    liveHeartbeatAgeMs: liveAge,
    fileQueueConnectedHint: Boolean(fqV2?.connectedHint || fq?.connectedHint),
  });
  const { current, queue } = readJobs();

  return finalizePayload(applyLane({
    ok: lane.auraMusicReady,
    configured: true,
    mode: "local_status_file",
    auraMusicReady: lane.auraMusicReady,
    publicExposure: false,
    architecture: ARCHITECTURE,
    message: lane.message,
    generatedAt: new Date().toISOString(),
    statusGeneratedAt,
    currentPhase: "3 — Mixing Intelligence",
    phases: phaseBlock("ACTIVE"),
    services: {
      musicIntelligence: lane.musicIntelligence,
      abletonBridge: lane.abletonBridge,
      abletonLive: lane.abletonLive,
      productionNode: lane.productionNode,
      watchdog: lane.watchdog,
    },
    lastHeartbeatAt,
    lastHeartbeatAgeMs,
    bridgeBuild: bridgeService?.build || bridgeDetail.build || null,
    bridgeExpectedBuild: bridgeService?.expectedBuild || bridgeDetail.expectedBuild || null,
    bridgeRestartCount: bridgeService?.restartCount ?? bridgeDetail.restartCount ?? 0,
    bridgeReconnectAttempts: bridgeService?.reconnectAttempts ?? bridgeDetail.reconnectAttempts ?? 0,
    bridgeLastError: bridgeService?.lastError || bridgeDetail.lastError || null,
    autoRecoveryStatus: lane.autoRecoveryStatus,
    remoteScriptStatus: bridgeService?.remoteScriptStatus || bridgeDetail.remoteScriptStatus || "UNKNOWN",
    currentJob: current,
    jobQueue: queue,
    recentExports: listRecentExports(),
    sections: [],
    summary: {
      "Music Intelligence": lane.musicIntelligence,
      "Ableton Bridge": lane.abletonBridge,
      "Ableton Live": lane.abletonLive,
      "Production Node": lane.productionNode,
      Watchdog: lane.watchdog,
      "Bridge Build": bridgeService?.build || bridgeDetail.build || "UNKNOWN",
      "Auto-Recovery": lane.autoRecoveryStatus,
    },
  }, lane));
}

async function probeJson(
  url: string
): Promise<{
  ok: boolean;
  json: {
    ok?: boolean;
    bridgeStatus?: string;
    abletonLive?: string;
    lastHeartbeatAgeMs?: number;
    ableton?: { fileQueueV2?: { connectedHint?: boolean; heartbeatAgeMs?: number } };
  };
}> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      bridgeStatus?: string;
      abletonLive?: string;
      lastHeartbeatAgeMs?: number;
      ableton?: { fileQueueV2?: { connectedHint?: boolean; heartbeatAgeMs?: number } };
    };
    return { ok: res.ok && json.ok !== false, json };
  } catch {
    return { ok: false, json: {} };
  }
}

async function liveProbePayload(): Promise<AuraMusicCommandCenter> {
  const intelUrl = process.env.AURA_MUSIC_INTEL_URL || "http://127.0.0.1:4178/health";
  const bridgeUrl = process.env.AURA_ABLETON_BRIDGE_URL || "http://127.0.0.1:4177/health";
  const [intel, bridge] = await Promise.all([probeJson(intelUrl), probeJson(bridgeUrl)]);
  const fqV2 = bridge.json.ableton?.fileQueueV2;
  const lane = mapAuraMusicLaneStatus({
    musicIntelligence: intel.ok ? "ONLINE" : "OFFLINE",
    abletonBridge: bridge.ok ? bridge.json.bridgeStatus || "ONLINE" : "OFFLINE",
    abletonLive: bridge.json.abletonLive,
    watchdog: intel.ok || bridge.ok ? "HEALTHY" : "ERROR",
    nodeLinked: true,
    liveHeartbeatAgeMs: typeof fqV2?.heartbeatAgeMs === "number" ? fqV2.heartbeatAgeMs : bridge.json.lastHeartbeatAgeMs,
    fileQueueConnectedHint: Boolean(fqV2?.connectedHint),
  });
  const { current, queue } = readJobs();

  return finalizePayload(
    applyLane(
      {
        ok: lane.auraMusicReady,
        configured: true,
        mode: "local_live_probe",
        auraMusicReady: lane.auraMusicReady,
        publicExposure: false,
        architecture: ARCHITECTURE,
        message: lane.message,
        generatedAt: new Date().toISOString(),
        statusGeneratedAt: null,
        currentPhase: "3 — Mixing Intelligence",
        phases: phaseBlock("ACTIVE"),
        services: {
          musicIntelligence: lane.musicIntelligence,
          abletonBridge: lane.abletonBridge,
          abletonLive: lane.abletonLive,
          productionNode: lane.productionNode,
          watchdog: lane.watchdog,
        },
        lastHeartbeatAt: null,
        lastHeartbeatAgeMs: typeof fqV2?.heartbeatAgeMs === "number" ? fqV2.heartbeatAgeMs : null,
        currentJob: current,
        jobQueue: queue,
        recentExports: listRecentExports(),
        sections: [],
        summary: {
          "Music Intelligence": lane.musicIntelligence,
          "Ableton Bridge": lane.abletonBridge,
          "Ableton Live": lane.abletonLive,
          "Production Node": lane.productionNode,
          Watchdog: lane.watchdog,
        },
      },
      lane
    )
  );
}

/** Backward-compatible health summary used by GET /aura/music/health */
export async function getAuraMusicHealthSummary(): Promise<Record<string, unknown>> {
  const cc = await getAuraMusicCommandCenter();
  return {
    ok: cc.ok,
    configured: cc.configured,
    mode: cc.mode,
    auraMusicReady: cc.auraMusicReady,
    ready: cc.auraMusicReady,
    message: cc.message,
    publicExposure: false,
    architecture: cc.architecture,
    generatedAt: cc.generatedAt,
    summary: cc.summary,
    services: cc.services,
    lastHeartbeatAt: cc.lastHeartbeatAt,
    nodeLinked: cc.nodeLinked ?? false,
    connectivityAlerts: cc.connectivityAlerts ?? [],
    autoRecoveryStatus: cc.autoRecoveryStatus,
  };
}

/** Full Command Center payload for HQ UI */
export async function getAuraMusicCommandCenter(): Promise<AuraMusicCommandCenter> {
  // Prefer local Mac status when this HQ process is on the Founder workstation.
  if (hasLocalNodeSignal()) {
    const path = statusPath();
    if (existsSync(path)) {
      try {
        const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
        return deriveFromStatus(raw);
      } catch (err) {
        const base = await liveProbePayload();
        return finalizePayload({
          ...base,
          mode: "local_offline",
          message: err instanceof Error ? err.message : String(err),
          services: { ...base.services, watchdog: "ERROR" },
          summary: { ...base.summary, Watchdog: "ERROR" },
        });
      }
    }
    if (String(process.env.AURA_MUSIC_LOCAL_NODE || "").trim() === "1") {
      return liveProbePayload();
    }
  }

  // Cloud HQ: use authenticated remote production-node heartbeats (never probe 4177/4178).
  try {
    const { getPrimaryAuraMusicNodeSnapshot } = await import("./auraMusicProductionNode");
    const snap = await getPrimaryAuraMusicNodeSnapshot();
    if (snap) {
      return fromRemoteNodeSnapshot({
        ...snap,
        heartbeat: (snap.heartbeat as Record<string, unknown> | null) ?? null,
      });
    }
  } catch (err) {
    console.warn("[aura-music] remote node snapshot unavailable:", err instanceof Error ? err.message : err);
  }

  return cloudPayload();
}

export async function getAuraSpinsDashboard(): Promise<Record<string, unknown>> {
  const local = readJsonFile<Record<string, unknown>>(join(MUSIC_ROOT, "library/aura-spins/status.json"));
  try {
    const { getPrimaryAuraMusicNodeSnapshot } = await import("./auraMusicProductionNode");
    const snap = await getPrimaryAuraMusicNodeSnapshot();
    const remote = (snap?.heartbeat as { auraSpinsHq?: Record<string, unknown> } | null)?.auraSpinsHq;
    if (remote) {
      return { ok: true, source: snap?.online ? "remote_production_node" : "stale_heartbeat", snapshot: remote };
    }
  } catch {
    /* local fallback */
  }
  if (local) return { ok: true, source: "local_status_file", snapshot: local };
  return {
    ok: false,
    source: "none",
    snapshot: {
      spinsDesktop: "OFFLINE",
      spinsBridge: "OFFLINE",
      account: "ACTION REQUIRED",
      message: "AURA SPINS BRIDGE has not reported yet. Audio stays on the Founder Mac.",
    },
  };
}

export async function getFounderSoundDnaDashboard(): Promise<Record<string, unknown>> {
  const local = readJsonFile<Record<string, unknown>>(join(MUSIC_ROOT, "library/founder-sound-dna/hq-snapshot.json"));
  try {
    const { getPrimaryAuraMusicNodeSnapshot } = await import("./auraMusicProductionNode");
    const snap = await getPrimaryAuraMusicNodeSnapshot();
    const remote = (snap?.heartbeat as { founderDnaHq?: Record<string, unknown> } | null)?.founderDnaHq;
    if (remote) {
      return { ok: true, source: snap?.online ? "remote_production_node" : "stale_heartbeat", snapshot: remote };
    }
  } catch {
    /* local fallback */
  }
  if (local) return { ok: true, source: "local_dna_file", snapshot: local };
  return {
    ok: false,
    source: "none",
    snapshot: {
      status: "OPEN",
      message: "Founder Sound DNA has not been seeded on the production Mac yet.",
    },
  };
}

export async function getCurrentSoundDashboard(): Promise<Record<string, unknown>> {
  const trend = readJsonFile<Record<string, unknown>>(join(MUSIC_ROOT, "library/current-trend-dna/hq-snapshot.json"));
  const sound = readJsonFile<Record<string, unknown>>(join(MUSIC_ROOT, "library/current-ifcdc-sound/hq-snapshot.json"));
  const founder = readJsonFile<Record<string, unknown>>(join(MUSIC_ROOT, "library/founder-sound-dna/hq-snapshot.json"));
  try {
    const { getPrimaryAuraMusicNodeSnapshot } = await import("./auraMusicProductionNode");
    const snap = await getPrimaryAuraMusicNodeSnapshot();
    const remote = (snap?.heartbeat as { currentTrendHq?: Record<string, unknown> } | null)?.currentTrendHq;
    if (remote) {
      return { ok: true, source: snap?.online ? "remote_production_node" : "stale_heartbeat", snapshot: remote, currentIfcdcSound: sound, founderSoundDna: founder };
    }
  } catch {
    /* local fallback */
  }
  if (trend) {
    return {
      ok: true,
      source: "local_trend_file",
      snapshot: { ...trend, currentIfcdcSound: sound, founderSoundDna: founder },
    };
  }
  return {
    ok: false,
    source: "none",
    snapshot: { status: "OPEN", message: "Current Trend DNA has not been rebuilt on the production Mac yet." },
  };
}
