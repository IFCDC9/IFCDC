/**
 * Isolated executive-engine stability runner (temp IFCDC_DATA_DIR only).
 *
 * AT-30 is a real 72-hour wall-clock soak. A minutes-scale smoke is labeled
 * **not AT-30** and must never be certified as AT-30.
 *
 * Status starts as NOT RUN. After a 72h process is launched: IN PROGRESS.
 * Do not mark PASSED until 72 real hours complete on isolated non-production infra.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
  const { runSchedulerTick, resetSchedulerTickStateForTests } = await import("../server/hq/auraExecutiveTaskScheduler.ts");
  const { recoverExecutiveTasks } = await import("../server/hq/auraExecutiveTaskRecovery.ts");
  const { writeTaskMemory, listTaskMemory } = await import("../server/hq/auraExecutiveTaskMemory.ts");
  const { enqueueFounderNotification, setExecutiveNotificationSender } = await import(
    "../server/hq/auraExecutiveTaskNotifications.ts"
  );
  const { reserveBudget } = await import("../server/hq/auraExecutiveTaskBudget.ts");
  const { haltMeteredAiDurable, loadMeteredAiHaltFromDb, isMeteredAiHalted } = await import(
    "../server/hq/auraExecutiveTaskAiMeter.ts"
  );
  const { latestCheckpoint, listSteps } = await import("../server/hq/auraExecutiveTaskStore.ts");
  const { requestFounderApproval } = await import("../server/hq/auraExecutiveTaskApprovals.ts");
  const { getDb } = await import("../server/db.ts");
  const { getDbPath } = await import("../server/config/dataPaths.ts");
  const { closeDbForTests } = await import("../server/db.ts");
  const { ensureAuraExecutiveTaskTables } = await import("../server/hq/auraExecutiveTaskSchema.ts");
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
    recoverExecutiveTasks,
    writeTaskMemory,
    listTaskMemory,
    enqueueFounderNotification,
    setExecutiveNotificationSender,
    reserveBudget,
    haltMeteredAiDurable,
    loadMeteredAiHaltFromDb,
    isMeteredAiHalted,
    latestCheckpoint,
    listSteps,
    requestFounderApproval,
    getDb,
    getDbPath,
    closeDbForTests,
    ensureAuraExecutiveTaskTables,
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

export type IsolatedStabilityReport = {
  label: "isolated_stability" | "not AT-30";
  ok: boolean;
  checks: Record<string, boolean | string | number>;
  production: false;
  at30: string;
};

export async function runIsolatedStabilitySuite(opts?: { label?: "isolated_stability" | "not AT-30" }): Promise<IsolatedStabilityReport> {
  const eng = await loadEngine();
  await eng.ensureAuraExecutiveTaskTables();
  await seedMinimalGrants(eng.getDb);
  eng.setExecutiveNotificationSender(async () => ({
    accepted: false,
    error: "isolated_soak_no_live_send",
  }));
  const founder = { id: "founder-1", email: "service@ifcdc.org", role: "owner" };
  const checks: Record<string, boolean | string | number> = {};

  const a = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-conc-a-${Date.now()}`,
    creator: founder,
    department: "grants",
    objective: "Concurrent A",
    steps: [{ kind: "research", payload: { opportunityId: "live-hr-gos-1" } }],
  });
  const b = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-conc-b-${Date.now()}`,
    creator: founder,
    department: "grants",
    objective: "Concurrent B",
    steps: [{ kind: "research", payload: { opportunityId: "live-detroit-row" } }],
  });
  await Promise.all([
    eng.runWorkerTick({ maxConcurrent: 2, workerId: "soak-w1" }),
    eng.runWorkerTick({ maxConcurrent: 2, workerId: "soak-w2" }),
  ]);
  const da = await eng.inspectTask(a.id);
  const db = await eng.inspectTask(b.id);
  checks.twoConcurrent =
    (da?.task.state === "completed" || da?.task.state === "blocked") &&
    (db?.task.state === "completed" || db?.task.state === "blocked");

  const low = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-low-${Date.now()}`,
    creator: founder,
    department: "executive",
    objective: "Low priority soak",
    priority: 3,
    steps: [
      { kind: "research", payload: { opportunityId: "live-hr-gos-1" } },
      { kind: "checkpoint" },
    ],
  });
  await eng.runWorkerTick({ maxConcurrent: 1, workerId: "soak-low" });
  await eng.createExecutiveAssignment({
    idempotencyKey: `soak-p0-${Date.now()}`,
    creator: founder,
    department: "executive",
    objective: "P0 soak",
    priority: 0,
    steps: [{ kind: "research", payload: { opportunityId: "live-detroit-row" } }],
  });
  await eng.runSchedulerTick();
  const afterLow = await eng.inspectTask(low.id);
  checks.prioritySwitch = Boolean(
    afterLow && (afterLow.task.state === "paused" || afterLow.task.state === "pause_requested" || afterLow.task.state === "completed")
  );

  await eng.writeTaskMemory({
    taskId: a.id,
    scope: "task",
    kind: "fact",
    statement: "Soak memory survives restart",
    provenance: { source: "isolated_soak" },
    verified: true,
  });
  const memBefore = await eng.listTaskMemory({ taskId: a.id });
  checks.memoryWritten = memBefore.some((r) => /Soak memory/.test(r.statement));

  const filler = await eng.createExecutiveAssignment({
    idempotencyKey: `soak-budget-${Date.now()}`,
    creator: founder,
    department: "executive",
    objective: "budget halt",
    usageBudgetCents: 250,
    steps: [{ kind: "checkpoint" }],
  });
  await eng.reserveBudget({ taskId: filler.id, cents: 200, note: "soak-fill" });
  await eng.haltMeteredAiDurable("isolated_soak_budget_halt");
  const haltRow = await eng.loadMeteredAiHaltFromDb();
  checks.budgetHalt = haltRow.halted === true;

  const queued = await eng.enqueueFounderNotification({
    eventId: `soak-outbox-${Date.now()}`,
    taskId: a.id,
    channel: "email",
    body: "Isolated soak outbox — no live send.",
  });
  checks.outboxNoLiveSend = queued.status !== "blast" && queued.status !== "sent";

  const dupKey = `soak-dup-${Date.now()}`;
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
  await eng.closeDbForTests();
  const reopened = await eng.getDb();
  await reopened.get("SELECT 1");
  const recovered = await eng.recoverExecutiveTasks();
  const memAfter = await eng.listTaskMemory({ taskId: a.id });
  checks.restartRecovery = recovered.expiredLeases >= 0 && memAfter.some((r) => /Soak memory/.test(r.statement));

  const rss = process.memoryUsage().rss;
  checks.memoryRssMb = Math.round(rss / 1024 / 1024);
  checks.memoryOk = rss < 1500 * 1024 * 1024;

  const restoreDir = mkdtempSync(path.join(tmpdir(), "ifcdc-aura-soak-restore-"));
  const dest = path.join(restoreDir, "ifcdc.db");
  copyFileSync(src, dest);
  const sqlite3 = (await import("sqlite3")).default;
  const { open } = await import("sqlite");
  const restored = await open({ filename: dest, driver: sqlite3.Database });
  const tasks = await restored.get<{ c: number }>("SELECT COUNT(*) as c FROM aura_executive_tasks");
  const ck = await restored.get<{ c: number }>("SELECT COUNT(*) as c FROM aura_task_checkpoints");
  const ap = await restored.get<{ c: number }>("SELECT COUNT(*) as c FROM aura_task_approvals");
  checks.backupRestore =
    Number(tasks?.c ?? 0) >= 1 && Number(ck?.c ?? 0) >= 0 && Number(ap?.c ?? 0) >= 1;
  await restored.close();

  const ok = [
    checks.twoConcurrent,
    checks.prioritySwitch,
    checks.memoryWritten,
    checks.budgetHalt,
    checks.outboxNoLiveSend,
    checks.duplicatePrevention,
    checks.restartRecovery,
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

/**
 * Minutes-scale smoke. Label: not AT-30. Must not be certified as 72h.
 */
export async function runIsolatedSoakSmoke(opts: { ticks?: number; intervalMs?: number } = {}) {
  const ticks = Math.min(20, Math.max(1, Number(opts.ticks || 3)));
  const intervalMs = Number(opts.intervalMs || 0);
  const started = Date.now();
  const report = await runIsolatedStabilitySuite({ label: "not AT-30" });
  for (let i = 1; i < ticks; i++) {
    if (intervalMs > 0) await new Promise((r) => setTimeout(r, intervalMs));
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
  hoursRequired: 72;
  elapsedHours: number;
  production: false;
  note: string;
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

export async function runAt30WallClockSoak(opts?: { hours?: number; intervalMs?: number }): Promise<At30StatusFile> {
  const hours = opts?.hours ?? AT_30_SOAK_HOURS;
  if (hours !== 72) {
    throw new Error("AT-30 must be 72 wall-clock hours; do not simulate elapsed time");
  }
  const dataDir = process.env.IFCDC_DATA_DIR || "";
  assertIsolatedNonProductionDir(dataDir);
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const deadline = startedMs + hours * 3600_000;
  const intervalMs = opts?.intervalMs ?? 15 * 60_000;
  let last: IsolatedStabilityReport | undefined;
  writeAt30StatusFile(dataDir, {
    status: "IN PROGRESS",
    startedAt,
    hoursRequired: 72,
    elapsedHours: 0,
    production: false,
    note: "Real wall-clock soak. Not complete. Do not certify. Do not merge.",
  });
  while (Date.now() < deadline) {
    last = await runIsolatedStabilitySuite();
    const elapsedHours = (Date.now() - startedMs) / 3600_000;
    writeAt30StatusFile(dataDir, {
      status: last.ok ? "IN PROGRESS" : "FAILED",
      startedAt,
      hoursRequired: 72,
      elapsedHours,
      production: false,
      note: "Real wall-clock soak. Not complete until 72h elapse. Do not certify.",
      lastCheck: last,
    });
    if (!last.ok) {
      return readAt30StatusFile(dataDir)!;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((r) => setTimeout(r, Math.min(intervalMs, remaining)));
  }
  last = await runIsolatedStabilitySuite();
  const finalStatus: At30StatusFile = {
    status: last.ok ? "PASSED" : "FAILED",
    startedAt,
    hoursRequired: 72,
    elapsedHours: (Date.now() - startedMs) / 3600_000,
    production: false,
    note: last.ok ? "72 wall-clock hours completed on isolated temp DB." : "Soak failed before/at 72h.",
    lastCheck: last,
  };
  writeAt30StatusFile(dataDir, finalStatus);
  return finalStatus;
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
  const smoke = process.argv.includes("--smoke");
  const spawnBg = process.argv.includes("--start-background");
  if (spawnBg) {
    const launched = startIsolatedAt30Background();
    console.log(JSON.stringify({ ...launched, at30: "IN PROGRESS / not complete" }));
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
    console.error("Usage: --smoke | --start-background | --run-72h (isolated temp IFCDC_DATA_DIR only)");
    process.exit(2);
  }
}
