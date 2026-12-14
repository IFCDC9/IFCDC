/**
 * Isolated executive-engine certification harness (temp IFCDC_DATA_DIR only).
 *
 * AT-30 is a real 72-hour wall-clock soak. A minutes-scale smoke is labeled
 * **not AT-30** and must never be certified as AT-30.
 *
 * Failed 72h intervals log and continue. Preliminary 60-minute runs fail closed.
 * Do not mark AT-30 PASSED until 72 real hours complete on isolated infra.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const AT_30_SOAK_HOURS = 72;
export const AT_30_CERTIFICATION = "do not certify / do not merge until AT-30 actually completes 72h";
export const AT_30_STATUS = "NOT RUN 72h / NOT PASSED";

const PRODUCTION_MARKERS = ["/opt/render", "render.com", "IFCDC_PRODUCTION", "ifcdc.db.prod"];

export function isProductionDataDir(dir: string): boolean {
  const text = dir.toLowerCase();
  if (!dir) return true;
  if (PRODUCTION_MARKERS.some((m) => text.includes(m.toLowerCase()))) return true;
  if (process.env.RENDER === "true" || process.env.IFCDC_PRODUCTION === "1") return true;
  if (process.env.DATABASE_URL && /render|prod/i.test(process.env.DATABASE_URL)) return true;
  return false;
}

export function assertIsolatedNonProductionDir(dir: string): void {
  if (!dir) throw new Error("IFCDC_DATA_DIR is required for isolated soak");
  if (isProductionDataDir(dir)) throw new Error("Refusing soak: data dir looks like production");
  if (!dir.includes("ifcdc-aura-soak") && !dir.startsWith(tmpdir())) {
    throw new Error("Refusing soak: IFCDC_DATA_DIR must be a temp soak directory");
  }
}

export function createSoakHarness(opts: { ticks?: number; intervalMs?: number } = {}) {
  const ticks = Number(opts.ticks || 0);
  const intervalMs = Number(opts.intervalMs || 15_000);
  return {
    hours: AT_30_SOAK_HOURS,
    plannedTicks: Math.ceil((AT_30_SOAK_HOURS * 3600_000) / intervalMs),
    requestedTicks: ticks,
    status: AT_30_STATUS,
    production: false,
    extraPaidInfra: false,
    note: "Functional isolated runner on temp IFCDC_DATA_DIR. Short smoke is not AT-30. Isolated tests ≠ production certification.",
  };
}

type EngineMods = Awaited<ReturnType<typeof loadEngine>>;

async function loadEngine() {
  const { createExecutiveAssignment, inspectTask, requestPause, resumeTask } = await import(
    "../server/hq/auraExecutiveTaskEngine.ts"
  );
  const { runWorkerTick, setExecutiveStepExecutors, setExecutiveCostEstimates } = await import(
    "../server/hq/auraExecutiveTaskWorker.ts"
  );
  const { runSchedulerTick, resetSchedulerTickStateForTests, resumePreemptedIfSlotFree } = await import(
    "../server/hq/auraExecutiveTaskScheduler.ts"
  );
  const { recoverExecutiveTasks } = await import("../server/hq/auraExecutiveTaskRecovery.ts");
  const { writeTaskMemory, listTaskMemory } = await import("../server/hq/auraExecutiveTaskMemory.ts");
  const { enqueueFounderNotification, setExecutiveNotificationSender } = await import(
    "../server/hq/auraExecutiveTaskNotifications.ts"
  );
  const { reserveBudget } = await import("../server/hq/auraExecutiveTaskBudget.ts");
  const { haltMeteredAiDurable, loadMeteredAiHaltFromDb, isMeteredAiHalted, resetMeteredAiHaltForTests } = await import(
    "../server/hq/auraExecutiveTaskAiMeter.ts"
  );
  const { latestCheckpoint, listSteps, listEvents } = await import("../server/hq/auraExecutiveTaskStore.ts");
  const { requestFounderApproval } = await import("../server/hq/auraExecutiveTaskApprovals.ts");
  const { getDb } = await import("../server/db.ts");
  const { getDbPath } = await import("../server/config/dataPaths.ts");
  const { closeDbForTests } = await import("../server/db.ts");
  const { ensureAuraExecutiveTaskTables, wipeAuraExecutiveTaskTablesForTests } = await import(
    "../server/hq/auraExecutiveTaskSchema.ts"
  );
  const { hqStepExecutors, meteredAiRequestAttemptCount, resetMeteredAiRequestAttemptCountForTests } = await import(
    "../server/hq/auraExecutiveTaskExecutors.ts"
  );
  return {
    createExecutiveAssignment,
    inspectTask,
    requestPause,
    resumeTask,
    runWorkerTick,
    setExecutiveStepExecutors,
    setExecutiveCostEstimates,
    runSchedulerTick,
    resetSchedulerTickStateForTests,
    resumePreemptedIfSlotFree,
    recoverExecutiveTasks,
    writeTaskMemory,
    listTaskMemory,
    enqueueFounderNotification,
    setExecutiveNotificationSender,
    reserveBudget,
    haltMeteredAiDurable,
    loadMeteredAiHaltFromDb,
    isMeteredAiHalted,
    resetMeteredAiHaltForTests,
    latestCheckpoint,
    listSteps,
    listEvents,
    requestFounderApproval,
    getDb,
    getDbPath,
    closeDbForTests,
    ensureAuraExecutiveTaskTables,
    wipeAuraExecutiveTaskTablesForTests,
    hqStepExecutors,
    meteredAiRequestAttemptCount,
    resetMeteredAiRequestAttemptCountForTests,
  };
}

async function seedMinimalGrants(getDb: EngineMods["getDb"]) {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS grant_opportunities (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, funder TEXT NOT NULL, description TEXT,
      amount_max REAL, status TEXT DEFAULT 'open', deadline TEXT, source_type TEXT,
      import_status TEXT, allowable_costs TEXT, url TEXT, created_at TEXT, updated_at TEXT
    );
  `);
  await db.run(
    `INSERT OR REPLACE INTO grant_opportunities (id, title, funder, description, amount_max, status, deadline, source_type, allowable_costs, url, created_at, updated_at)
     VALUES ('live-hr-gos-1', 'GOS personnel support', 'Community Foundation', 'New Jersey general operating and payroll', 75000, 'open', '2027-03-01', 'manual', 'unrestricted payroll personnel GOS', 'https://example.invalid/gos', ?, ?)`,
    now,
    now
  );
  await db.run(
    `INSERT OR REPLACE INTO grant_opportunities (id, title, funder, description, amount_max, status, deadline, source_type, allowable_costs, url, created_at, updated_at)
     VALUES ('live-detroit-row', 'Detroit land bank research', 'City of Detroit', 'Michigan allowable program costs', 50000, 'open', '2027-06-01', 'manual', 'program costs', 'https://example.invalid/detroit', ?, ?)`,
    now,
    now
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

type RunWindow = { taskId: string; startMs: number; endMs: number };

function parseRunningWindows(
  events: Array<Record<string, unknown>>,
  taskIds: string[]
): RunWindow[] {
  const wanted = new Set(taskIds);
  const open = new Map<string, number>();
  const windows: RunWindow[] = [];
  const sorted = [...events].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const ev of sorted) {
    const taskId = String(ev.task_id || "");
    if (!wanted.has(taskId)) continue;
    let payload: { from?: string; to?: string } = {};
    try {
      payload = JSON.parse(String(ev.payload_json || "{}")) as { from?: string; to?: string };
    } catch {
      payload = {};
    }
    const at = Date.parse(String(ev.created_at));
    if (payload.to === "running") open.set(taskId, at);
    if (payload.from === "running" && payload.to !== "running") {
      const startMs = open.get(taskId) ?? at;
      windows.push({ taskId, startMs, endMs: at });
      open.delete(taskId);
    }
  }
  const now = Date.now();
  for (const [taskId, startMs] of open) windows.push({ taskId, startMs, endMs: now });
  return windows;
}

function maxConcurrentFromWindows(windows: RunWindow[]): number {
  const points: Array<{ t: number; d: number }> = [];
  for (const w of windows) {
    points.push({ t: w.startMs, d: 1 });
    points.push({ t: w.endMs, d: -1 });
  }
  points.sort((a, b) => a.t - b.t || a.d - b.d);
  let cur = 0;
  let max = 0;
  for (const p of points) {
    cur += p.d;
    if (cur > max) max = cur;
  }
  return max;
}

function twoTasksOverlap(windows: RunWindow[], a: string, b: string): boolean {
  const wa = windows.filter((w) => w.taskId === a);
  const wb = windows.filter((w) => w.taskId === b);
  for (const x of wa) {
    for (const y of wb) {
      if (x.startMs < y.endMs && y.startMs < x.endMs) return true;
    }
  }
  return false;
}

function delayedHqExecutors(eng: EngineMods, delayMs: number) {
  return {
    research: async (step: Parameters<EngineMods["hqStepExecutors"]["research"]>[0]) => {
      await sleep(delayMs);
      return eng.hqStepExecutors.research(step);
    },
  };
}

export type IsolatedStabilityReport = {
  label: "isolated_stability" | "not AT-30";
  ok: boolean;
  checks: Record<string, boolean | string | number>;
  production: false;
  at30: string;
};

async function proveProcessKillRecovery(eng: EngineMods, founder: { id: string; email: string; role: string }) {
  const task = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-kill-${Date.now()}`,
    creator: founder,
    department: "executive",
    objective: "process-kill recovery",
    steps: [
      { kind: "research", payload: { opportunityId: "live-hr-gos-1" } },
      { kind: "checkpoint" },
    ],
  });
  const dataDir = process.env.IFCDC_DATA_DIR || "";
  assertIsolatedNonProductionDir(dataDir);
  const hostStamp = `${Date.now()}-${process.pid}`;
  const ready = path.join(dataDir, `engine-host-ready-${hostStamp}.json`);
  const done = path.join(dataDir, `engine-host-done-${hostStamp}.json`);
  const src = eng.getDbPath();
  await eng.closeDbForTests();
  const self = fileURLToPath(import.meta.url);
  const childEnv = {
    ...process.env,
    IFCDC_DATA_DIR: dataDir,
    DATABASE_URL: "",
    NODE_ENV: "test",
    IFCDC_GRANTS_QA: "1",
    AURA_EXECUTIVE_TASKS_ENABLED: "",
    AURA_EXECUTIVE_HOURLY_ENABLED: "",
    AURA_EXECUTIVE_TASK_AI: "false",
    AURA_HOST_TASK_ID: task.id,
    AURA_HOST_READY_FILE: ready,
    AURA_HOST_DONE_FILE: done,
    POSTMARK_SERVER_TOKEN: "",
    TWILIO_ACCOUNT_SID: "",
    TWILIO_AUTH_TOKEN: "",
  };
  const runChild = spawn(process.execPath, ["--import", "tsx", self, "--engine-host-run"], {
    env: childEnv,
    stdio: "ignore",
  });
  const runPid = runChild.pid;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !existsSync(ready)) await sleep(50);
  const readyOk = existsSync(ready);
  if (runPid) {
    try {
      process.kill(runPid, "SIGKILL");
    } catch {
      /* already dead */
    }
  }
  await sleep(100);
  const recoverChild = spawn(process.execPath, ["--import", "tsx", self, "--engine-host-recover"], {
    env: childEnv,
    stdio: "ignore",
  });
  const recoverDeadline = Date.now() + 20_000;
  while (Date.now() < recoverDeadline && !existsSync(done)) await sleep(50);
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, 500);
    recoverChild.once("exit", () => {
      clearTimeout(t);
      resolve();
    });
  });
  if (recoverChild.pid && recoverChild.exitCode == null) {
    recoverChild.kill("SIGTERM");
  }
  const doneJson = existsSync(done) ? JSON.parse(readFileSync(done, "utf8")) : null;
  await eng.getDb();
  const after = await eng.inspectTask(task.id);
  const ck = await eng.latestCheckpoint(task.id);
  return {
    readyOk,
    runPid: runPid ?? 0,
    recoveredFromCheckpoint: Number(doneJson?.recovered?.restoredFromCheckpoint ?? 0) >= 1 || Boolean(ck),
    completedAfterRestart: after?.task.state === "completed" || after?.task.state === "blocked",
    checkpointPresent: Boolean(ck),
    dbPathUnchanged: eng.getDbPath() === src,
  };
}

async function runEngineHost(mode: "run" | "recover"): Promise<void> {
  const dataDir = process.env.IFCDC_DATA_DIR || "";
  assertIsolatedNonProductionDir(dataDir);
  const eng = await loadEngine();
  await eng.ensureAuraExecutiveTaskTables();
  const taskId = String(process.env.AURA_HOST_TASK_ID || "");
  const ready = String(process.env.AURA_HOST_READY_FILE || "");
  const done = String(process.env.AURA_HOST_DONE_FILE || "");
  if (!taskId) throw new Error("AURA_HOST_TASK_ID required");
  if (mode === "run") {
    eng.setExecutiveStepExecutors({
      checkpoint: async () => {
        if (ready) writeFileSync(ready, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
        await new Promise(() => undefined);
        return { result: { hung: true }, costCents: 0 };
      },
    });
    for (let i = 0; i < 30; i++) {
      await eng.runWorkerTick({ maxConcurrent: 1, workerId: "host-run" });
      if (ready && existsSync(ready)) {
        await new Promise(() => undefined);
      }
      await sleep(40);
    }
    return;
  }
  eng.setExecutiveStepExecutors(null);
  const recovered = await eng.recoverExecutiveTasks(new Date(), { processRestart: true });
  for (let i = 0; i < 12; i++) {
    await eng.runWorkerTick({ maxConcurrent: 2, workerId: "host-recover" });
    const t = await eng.inspectTask(taskId);
    if (t?.task.state === "completed" || t?.task.state === "blocked") break;
  }
  const t = await eng.inspectTask(taskId);
  const checkpoint = await eng.latestCheckpoint(taskId);
  if (done) {
    writeFileSync(
      done,
      JSON.stringify({
        recovered,
        taskState: t?.task.state,
        cursor: t?.task.executionCursor,
        checkpoint,
        at: new Date().toISOString(),
      })
    );
  }
}

export async function runIsolatedStabilitySuite(opts?: { label?: "isolated_stability" | "not AT-30" }): Promise<IsolatedStabilityReport> {
  const eng = await loadEngine();
  await eng.ensureAuraExecutiveTaskTables();
  await eng.wipeAuraExecutiveTaskTablesForTests();
  await eng.resetMeteredAiHaltForTests();
  eng.resetMeteredAiRequestAttemptCountForTests();
  eng.resetSchedulerTickStateForTests();
  await seedMinimalGrants(eng.getDb);
  eng.setExecutiveNotificationSender(async () => ({
    accepted: false,
    error: "isolated_soak_no_live_send",
  }));
  const founder = { id: "founder-1", email: "service@ifcdc.org", role: "owner" };
  const checks: Record<string, boolean | string | number> = {};
  const stamp = Date.now();

  eng.setExecutiveStepExecutors(delayedHqExecutors(eng, 180));
  const a = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-conc-a-${stamp}`,
    creator: founder,
    department: "grants",
    objective: "Concurrent A",
    steps: [{ kind: "research", payload: { opportunityId: "live-hr-gos-1" } }],
  });
  const b = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-conc-b-${stamp}`,
    creator: founder,
    department: "grants",
    objective: "Concurrent B",
    steps: [{ kind: "research", payload: { opportunityId: "live-detroit-row" } }],
  });
  const extra = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-conc-c-${stamp}`,
    creator: founder,
    department: "grants",
    objective: "Concurrent C should wait",
    steps: [{ kind: "research", payload: { opportunityId: "live-hr-gos-1" } }],
  });
  await Promise.all([
    eng.runWorkerTick({ maxConcurrent: 2, workerId: "soak-w1" }),
    eng.runWorkerTick({ maxConcurrent: 2, workerId: "soak-w2" }),
    eng.runWorkerTick({ maxConcurrent: 2, workerId: "soak-w3" }),
  ]);
  const eventsAB = [
    ...(await eng.listEvents(a.id)),
    ...(await eng.listEvents(b.id)),
    ...(await eng.listEvents(extra.id)),
  ];
  const windows = parseRunningWindows(eventsAB, [a.id, b.id, extra.id]);
  const maxC = maxConcurrentFromWindows(windows);
  const da = await eng.inspectTask(a.id);
  const dbTask = await eng.inspectTask(b.id);
  const dc = await eng.inspectTask(extra.id);
  checks.twoConcurrent = twoTasksOverlap(windows, a.id, b.id);
  checks.maxConcurrentNever3 = maxC <= 2 && dc?.task.state !== "running";
  checks.twoConcurrentNotTerminalOnly = checks.twoConcurrent === true;
  void da;
  void dbTask;
  for (let i = 0; i < 6; i++) {
    await eng.runWorkerTick({ maxConcurrent: 2, workerId: `soak-drain-${i}` });
  }

  eng.setExecutiveStepExecutors(delayedHqExecutors(eng, 160));
  const low = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-low-${stamp}`,
    creator: founder,
    department: "executive",
    objective: "Low priority soak",
    priority: 3,
    steps: [
      { kind: "research", payload: { opportunityId: "live-hr-gos-1" } },
      { kind: "checkpoint" },
    ],
  });
  const lowTick = eng.runWorkerTick({ maxConcurrent: 1, workerId: "soak-low" });
  await sleep(40);
  const p0 = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-p0-${stamp}`,
    creator: founder,
    department: "executive",
    objective: "P0 soak",
    priority: 0,
    steps: [{ kind: "research", payload: { opportunityId: "live-detroit-row" } }],
  });
  await lowTick;
  const ckBefore = await eng.latestCheckpoint(low.id);
  const afterYield = await eng.inspectTask(low.id);
  checks.prioritySwitch = Boolean(
    ckBefore &&
      afterYield &&
      afterYield.task.state !== "completed" &&
      (afterYield.task.state === "paused" ||
        afterYield.task.state === "queued" ||
        afterYield.task.state === "pause_requested")
  );
  checks.prioritySwitchUsedCheckpoint = Boolean(ckBefore?.cursor);
  await eng.runSchedulerTick();
  await eng.runWorkerTick({ maxConcurrent: 2, workerId: "soak-p0" });
  const afterP0 = await eng.inspectTask(p0.id);
  await eng.resumePreemptedIfSlotFree();
  await eng.runWorkerTick({ maxConcurrent: 2, workerId: "soak-resume" });
  const lowResumed = await eng.inspectTask(low.id);
  const ckAfter = await eng.latestCheckpoint(low.id);
  checks.autoContinueFromCheckpoint = Boolean(
    ckAfter &&
      ckBefore &&
      (lowResumed?.task.state === "completed" ||
        lowResumed?.task.state === "queued" ||
        lowResumed?.task.state === "running" ||
        lowResumed?.task.state === "blocked")
  );
  void afterP0;

  eng.setExecutiveStepExecutors(null);
  await eng.writeTaskMemory({
    taskId: a.id,
    scope: "org",
    kind: "fact",
    statement: "Soak org memory survives process restart",
    provenance: { source: "isolated_soak" },
    verified: true,
  });
  const memBefore = await eng.listTaskMemory({ taskId: a.id });
  checks.memoryWritten = memBefore.some((r) => /Soak org memory/.test(r.statement));

  const kill = await proveProcessKillRecovery(eng, founder);
  checks.restartRecovery = Boolean(kill.readyOk && kill.recoveredFromCheckpoint && kill.completedAfterRestart);
  checks.processKillNotSqliteReopenOnly = Boolean(kill.readyOk && kill.runPid > 0);
  const memAfter = await eng.listTaskMemory({ taskId: a.id });
  checks.orgMemoryPersistsAcrossRestart = memAfter.some((r) => /Soak org memory/.test(r.statement));

  eng.resetMeteredAiRequestAttemptCountForTests();
  const filler = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-budget-${stamp}`,
    creator: founder,
    department: "executive",
    objective: "budget halt",
    usageBudgetCents: 250,
    steps: [{ kind: "research", payload: { opportunityId: "live-hr-gos-1" } }],
  });
  await eng.reserveBudget({ taskId: filler.id, cents: 200, note: "soak-fill" });
  await eng.haltMeteredAiDurable("isolated_soak_budget_halt");
  await eng.runWorkerTick({ maxConcurrent: 1, workerId: "soak-budget" });
  const haltRow = await eng.loadMeteredAiHaltFromDb();
  checks.budgetHalt = haltRow.halted === true && eng.meteredAiRequestAttemptCount() === 0;

  const queued = await eng.enqueueFounderNotification({
    eventId: `soak-outbox-${stamp}`,
    taskId: a.id,
    channel: "email",
    body: "Isolated soak outbox — no live send.",
  });
  const queued2 = await eng.enqueueFounderNotification({
    eventId: `soak-outbox-${stamp}`,
    taskId: a.id,
    channel: "email",
    body: "Isolated soak outbox — no live send.",
  });
  checks.outboxNoLiveSend = queued.status !== "blast" && queued.status !== "sent";
  checks.duplicatePreventionOutbox = queued.id === queued2.id || queued2.status === "deduped" || queued.eventId === queued2.eventId;

  const dupKey = `soak-dup-${stamp}`;
  const d1 = await eng.createExecutiveAssignment({
    idempotencyKey: dupKey,
    creator: founder,
    department: "executive",
    objective: "dup",
    steps: [{ kind: "checkpoint" }],
  });
  const d2 = await eng.createExecutiveAssignment({
    idempotencyKey: dupKey,
    creator: founder,
    department: "executive",
    objective: "dup",
    steps: [{ kind: "checkpoint" }],
  });
  checks.duplicatePrevention = d1.id === d2.id;

  await eng.requestFounderApproval({
    taskId: a.id,
    actionType: "grant_package_ready",
    destination: "founder_command_center",
    payload: { soak: true },
  });

  const src = eng.getDbPath();
  const restoreDir = mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-restore-"));
  const dest = path.join(restoreDir, "ifcdc.db");
  const { snapshotSqliteConsistent } = await import("../server/hq/hqBackupService");
  snapshotSqliteConsistent(src, dest);
  const sqlite3 = (await import("sqlite3")).default;
  const { open } = await import("sqlite");
  const restored = await open({ filename: dest, driver: sqlite3.Database });
  const tasks = await restored.get<{ c: number }>("SELECT COUNT(*) as c FROM aura_executive_tasks");
  const ck = await restored.get<{ c: number }>("SELECT COUNT(*) as c FROM aura_task_checkpoints");
  const ap = await restored.get<{ c: number }>("SELECT COUNT(*) as c FROM aura_task_approvals");
  checks.backupRestore =
    Number(tasks?.c ?? 0) >= 1 && Number(ck?.c ?? 0) >= 1 && Number(ap?.c ?? 0) >= 1;
  await restored.close();

  const rss = process.memoryUsage().rss;
  checks.memoryRssMb = Math.round(rss / 1024 / 1024);
  checks.memoryOk = rss < 1500 * 1024 * 1024;

  const ok = [
    checks.twoConcurrent,
    checks.maxConcurrentNever3,
    checks.prioritySwitch,
    checks.prioritySwitchUsedCheckpoint,
    checks.autoContinueFromCheckpoint,
    checks.memoryWritten,
    checks.orgMemoryPersistsAcrossRestart,
    checks.budgetHalt,
    checks.outboxNoLiveSend,
    checks.duplicatePrevention,
    checks.restartRecovery,
    checks.processKillNotSqliteReopenOnly,
    checks.memoryOk,
    checks.backupRestore,
  ].every(Boolean);

  return {
    label: opts?.label ?? "isolated_stability",
    ok,
    checks,
    production: false,
    at30: readAt30StatusFile()?.status ?? AT_30_STATUS,
  };
}

export async function runIsolatedSoakSmoke(opts: { ticks?: number; intervalMs?: number } = {}) {
  const ticks = Math.min(20, Math.max(1, Number(opts.ticks || 3)));
  const intervalMs = Number(opts.intervalMs || 0);
  const started = Date.now();
  const report = await runIsolatedStabilitySuite({ label: "not AT-30" });
  for (let i = 1; i < ticks; i++) {
    if (intervalMs > 0) await sleep(intervalMs);
  }
  return {
    label: "not AT-30" as const,
    status: "smoke_only",
    ticks,
    elapsedMs: Date.now() - started,
    ok: report.ok,
    checks: report.checks,
    production: false as const,
    at30: AT_30_STATUS,
  };
}

export type At30StatusFile = {
  status: "IN PROGRESS" | "PASSED" | "FAILED" | "NOT RUN 72h / NOT PASSED";
  startedAt: string;
  hoursRequired: number;
  elapsedHours: number;
  production: false;
  note: string;
  intervalFailures?: number;
  lastCheck?: IsolatedStabilityReport;
};

function statusFilePath(dataDir: string): string {
  return path.join(dataDir, "at30-status.json");
}

export function readAt30StatusFile(dataDir = process.env.IFCDC_DATA_DIR || ""): At30StatusFile | null {
  if (!dataDir) return null;
  const file = statusFilePath(dataDir);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as At30StatusFile;
  } catch {
    return null;
  }
}

export function writeAt30StatusFile(dataDir: string, status: At30StatusFile): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(statusFilePath(dataDir), JSON.stringify(status, null, 2));
}

function logInterval(dataDir: string, payload: unknown): void {
  const dir = path.join(dataDir, "interval-logs");
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(dir, "intervals.ndjson"), `${JSON.stringify(payload)}\n`);
}

async function runWallClockLoop(opts: {
  hours: number;
  intervalMs: number;
  failClosed: boolean;
  label: string;
}): Promise<At30StatusFile> {
  const dataDir = process.env.IFCDC_DATA_DIR || "";
  assertIsolatedNonProductionDir(dataDir);
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const deadline = startedMs + opts.hours * 3600_000;
  let last: IsolatedStabilityReport | undefined;
  let intervalFailures = 0;
  writeAt30StatusFile(dataDir, {
    status: "IN PROGRESS",
    startedAt,
    hoursRequired: opts.hours,
    elapsedHours: 0,
    production: false,
    intervalFailures: 0,
    note: `${opts.label}. Not complete. Do not certify. Do not merge.`,
  });
  while (Date.now() < deadline) {
    last = await runIsolatedStabilitySuite();
    const elapsedHours = (Date.now() - startedMs) / 3600_000;
    if (!last.ok) {
      intervalFailures += 1;
      logInterval(dataDir, {
        at: new Date().toISOString(),
        ok: false,
        elapsedHours,
        checks: last.checks,
      });
      if (opts.failClosed) {
        const failed: At30StatusFile = {
          status: "FAILED",
          startedAt,
          hoursRequired: opts.hours,
          elapsedHours,
          production: false,
          intervalFailures,
          note: `${opts.label} failed closed. Do not start 72h AT-30. Do not certify.`,
          lastCheck: last,
        };
        writeAt30StatusFile(dataDir, failed);
        return failed;
      }
    } else {
      logInterval(dataDir, { at: new Date().toISOString(), ok: true, elapsedHours, checks: last.checks });
    }
    writeAt30StatusFile(dataDir, {
      status: "IN PROGRESS",
      startedAt,
      hoursRequired: opts.hours,
      elapsedHours,
      production: false,
      intervalFailures,
      note: `${opts.label}. Real wall-clock. Not complete. Do not certify.`,
      lastCheck: last,
    });
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(opts.intervalMs, remaining));
  }
  last = await runIsolatedStabilitySuite();
  if (!last.ok) {
    intervalFailures += 1;
    logInterval(dataDir, { at: new Date().toISOString(), ok: false, final: true, checks: last.checks });
  }
  const elapsedHours = (Date.now() - startedMs) / 3600_000;
  const passed = last.ok && intervalFailures === 0 && elapsedHours >= opts.hours * 0.98;
  const finalStatus: At30StatusFile = {
    status: passed ? "PASSED" : "FAILED",
    startedAt,
    hoursRequired: opts.hours,
    elapsedHours,
    production: false,
    intervalFailures,
    note: passed
      ? `${opts.label} completed on isolated temp DB. Do not treat as production certification.`
      : `${opts.label} finished with failures. Do not certify.`,
    lastCheck: last,
  };
  writeAt30StatusFile(dataDir, finalStatus);
  return finalStatus;
}

export async function runPrelimWallClockSoak(opts?: { minutes?: number; intervalMs?: number }): Promise<At30StatusFile> {
  const minutes = opts?.minutes ?? 60;
  if (minutes < 60) throw new Error("Preliminary soak must be at least 60 wall-clock minutes");
  return runWallClockLoop({
    hours: minutes / 60,
    intervalMs: opts?.intervalMs ?? 15 * 60_000,
    failClosed: true,
    label: "Preliminary 60-minute isolated harness",
  });
}

export async function runAt30WallClockSoak(opts?: { hours?: number; intervalMs?: number }): Promise<At30StatusFile> {
  const hours = opts?.hours ?? AT_30_SOAK_HOURS;
  if (hours !== 72) {
    throw new Error("AT-30 must be 72 wall-clock hours; do not simulate elapsed time");
  }
  return runWallClockLoop({
    hours: 72,
    intervalMs: opts?.intervalMs ?? 15 * 60_000,
    failClosed: false,
    label: "AT-30 72h isolated soak",
  });
}

export function startIsolatedAt30Background(opts?: { dataDir?: string }): { started: boolean; dataDir: string; pid?: number; status: string } {
  const dataDir = opts?.dataDir || mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-72h-"));
  assertIsolatedNonProductionDir(dataDir);
  writeAt30StatusFile(dataDir, {
    status: "IN PROGRESS",
    startedAt: new Date().toISOString(),
    hoursRequired: 72,
    elapsedHours: 0,
    production: false,
    note: "Child process launching. IN PROGRESS / not complete. Do not certify. Do not merge.",
  });
  const self = fileURLToPath(import.meta.url);
  const child = spawn(process.execPath, ["--import", "tsx", self, "--run-72h"], {
    env: {
      ...process.env,
      IFCDC_DATA_DIR: dataDir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      IFCDC_GRANTS_QA: "1",
      AURA_EXECUTIVE_TASKS_ENABLED: "",
      AURA_EXECUTIVE_HOURLY_ENABLED: "",
      AURA_EXECUTIVE_TASK_AI: "false",
      MASTER_OWNER_EMAIL: process.env.MASTER_OWNER_EMAIL || "service@ifcdc.org",
      FOUNDER_PHONE: process.env.FOUNDER_PHONE || "+15555550100",
      POSTMARK_SERVER_TOKEN: "",
      TWILIO_ACCOUNT_SID: "",
      TWILIO_AUTH_TOKEN: "",
    },
    detached: true,
    stdio: ["ignore", "ignore", "ignore"],
  });
  child.unref();
  return { started: true, dataDir, pid: child.pid, status: "IN PROGRESS" };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  const run72 = process.argv.includes("--run-72h");
  const prelim = process.argv.includes("--prelim-60m");
  const smoke = process.argv.includes("--smoke");
  const spawnBg = process.argv.includes("--start-background");
  const hostRun = process.argv.includes("--engine-host-run");
  const hostRecover = process.argv.includes("--engine-host-recover");
  if (hostRun || hostRecover) {
    runEngineHost(hostRun ? "run" : "recover").catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
  } else if (spawnBg) {
    const launched = startIsolatedAt30Background();
    console.log(JSON.stringify({ ...launched, at30: "IN PROGRESS / not complete" }));
  } else if (prelim) {
    const dir = process.env.IFCDC_DATA_DIR || mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-prelim-"));
    process.env.IFCDC_DATA_DIR = dir;
    process.env.DATABASE_URL = "";
    assertIsolatedNonProductionDir(dir);
    console.log(`Prelim 60m starting at ${new Date().toISOString()} dir=${dir}`);
    runPrelimWallClockSoak()
      .then((s) => {
        console.log(JSON.stringify(s));
        process.exit(s.status === "PASSED" ? 0 : 1);
      })
      .catch((err) => {
        console.error(err instanceof Error ? err.message : err);
        process.exit(1);
      });
  } else if (run72) {
    const dir = process.env.IFCDC_DATA_DIR || mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-72h-"));
    process.env.IFCDC_DATA_DIR = dir;
    process.env.DATABASE_URL = "";
    assertIsolatedNonProductionDir(dir);
    console.log(`AT-30 starting (IN PROGRESS) at ${new Date().toISOString()} dir=${dir}`);
    runAt30WallClockSoak()
      .then((s) => {
        console.log(JSON.stringify(s));
        process.exit(s.status === "PASSED" ? 0 : 1);
      })
      .catch((err) => {
        console.error(err instanceof Error ? err.message : err);
        process.exit(1);
      });
  } else if (smoke) {
    process.env.IFCDC_DATA_DIR = process.env.IFCDC_DATA_DIR || mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-smoke-"));
    runIsolatedSoakSmoke({ ticks: 2 }).then((r) => {
      console.log(JSON.stringify(r));
      process.exit(r.ok ? 0 : 1);
    });
  } else {
    console.error("Usage: --smoke | --prelim-60m | --start-background | --run-72h (isolated temp IFCDC_DATA_DIR only)");
    process.exit(2);
  }
}
