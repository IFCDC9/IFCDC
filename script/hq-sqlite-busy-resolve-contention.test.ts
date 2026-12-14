import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RESOLVE_SOURCE = path.join(ROOT, "server/hq/auraResolveProductionNode.ts");
const DB_SOURCE = path.join(ROOT, "server/db.ts");
const BOOTSTRAP_SOURCE = path.join(ROOT, "server/monolith/legacyDbBootstrap.ts");

const dataDir = mkdtempSync(path.join(os.tmpdir(), "ifcdc-sqlite-busy-"));
process.env.IFCDC_DATA_DIR = dataDir;

test("HQ and Resolve connections enable WAL instead of raising busy_timeout", () => {
  const dbSource = readFileSync(DB_SOURCE, "utf8");
  const resolveSource = readFileSync(RESOLVE_SOURCE, "utf8");
  const bootstrapSource = readFileSync(BOOTSTRAP_SOURCE, "utf8");
  const backupSource = readFileSync(path.join(ROOT, "server/hq/hqBackupService.ts"), "utf8");
  const hqRoutes = readFileSync(path.join(ROOT, "server/routes/hq.routes.ts"), "utf8");
  const capitalSource = readFileSync(path.join(ROOT, "server/hq/auraCapitalIntelligence.ts"), "utf8");
  assert.match(dbSource, /PRAGMA journal_mode = WAL/);
  assert.match(dbSource, /configureHqSqliteConnection/);
  assert.match(bootstrapSource, /configureHqSqliteConnection/);
  assert.match(resolveSource, /configureHqSqliteConnection/);
  assert.match(resolveSource, /serializeResolveOp/);
  assert.match(resolveSource, /if \(message\.includes\("timed out"\)\) await work\.catch/);
  assert.match(resolveSource, /if \(message\.includes\("timed out"\)\) await schemaWork\.catch/);
  assert.equal(/if \(message\.includes\("timed out"\)\) \{\s*await resetResolveDb/m.test(resolveSource), false);
  assert.match(resolveSource, /SQLITE_BUSY/);
  assert.match(backupSource, /export function snapshotSqliteConsistent/);
  assert.match(backupSource, /VACUUM INTO \?/);
  const restoreFn = backupSource.slice(
    backupSource.indexOf("export async function restoreFromBackup"),
    backupSource.indexOf("export function storedEvidenceFromKnownRecord"),
  );
  assert.equal(restoreFn.includes("copyFileSync"), false);
  assert.match(restoreFn, /isLiveHqDatabasePath/);
  assert.equal(restoreFn.includes("unlinkSqliteWalSidecars"), false);
  assert.equal(restoreFn.includes("renameSync"), false);
  assert.equal(restoreFn.includes("success: true"), false);
  assert.match(hqRoutes, /res.status\(503\)/);
  assert.match(
    hqRoutes.slice(hqRoutes.indexOf('router.post("/aura/resolve/node/heartbeat"')),
    /res.status\(503\)/,
  );
  const copyHelper = capitalSource.slice(
    capitalSource.indexOf("async function copySqliteAtomicNoOverwrite"),
    capitalSource.indexOf("export async function backupCapitalPaperSqlite"),
  );
  assert.match(copyHelper, /vacuumSqliteAtomicNoOverwrite/);
  assert.equal(copyHelper.includes("copyFileSync"), false);
});

test("overlapping Resolve heartbeats and concurrent HQ writes do not SQLITE_BUSY", async () => {
  const { getDb, closeDbForTests } = await import("../server/db.ts");
  const resolve = await import("../server/hq/auraResolveProductionNode.ts");
  const db = await getDb();
  const journal = await db.get<{ journal_mode: string }>("PRAGMA journal_mode");
  assert.equal(String(journal?.journal_mode || "").toLowerCase(), "wal");

  const enrolled = await resolve.enrollAuraResolveNode({ label: "busy-contention" });
  const req = {
    headers: { authorization: `Bearer ${enrolled.token}` },
    body: { nodeId: enrolled.nodeId },
  };

  const writer = (async () => {
    for (let i = 0; i < 25; i++) {
      await db.exec(`CREATE TABLE IF NOT EXISTS hq_busy_probe_${i} (id TEXT PRIMARY KEY, note TEXT)`);
      await db.run(`INSERT INTO hq_busy_probe_${i} (id, note) VALUES (?, ?)`, `row-${i}`, "probe");
    }
  })();

  const heartbeats = Promise.all(
    Array.from({ length: 16 }, async (_, i) => {
      const node = await resolve.authenticateAuraResolveNode(req);
      assert.ok(node, `auth failed on overlap ${i}`);
      await resolve.recordAuraResolveHeartbeat(node.nodeId, { probe: i });
      await resolve.claimAuraResolveCommands(node.nodeId);
    }),
  );

  await Promise.all([writer, heartbeats]);

  const node = await resolve.authenticateAuraResolveNode(req);
  assert.ok(node);

  await Promise.all([
    resolve.ensureAuraResolveNodeTables(),
    resolve.authenticateAuraResolveNode(req),
    resolve.recordAuraResolveHeartbeat(node.nodeId, { startup: true }),
    resolve.claimAuraResolveCommands(node.nodeId),
  ]);

  await db.exec("BEGIN IMMEDIATE");
  try {
    await assert.rejects(
      () => resolve.recordAuraResolveHeartbeat(node.nodeId, { locked: true }),
      /SQLITE_BUSY|database is locked|timed out/i,
    );
  } finally {
    await db.exec("ROLLBACK");
  }
  await resolve.recordAuraResolveHeartbeat(node.nodeId, { recovered: true });
  const recovered = await resolve.authenticateAuraResolveNode(req);
  assert.ok(recovered);

  const live = path.join(dataDir, "ifcdc.db");
  const wal = `${live}-wal`;
  const shm = `${live}-shm`;
  const liveBefore = readFileSync(live);
  const walBefore = existsSync(wal) ? readFileSync(wal) : null;
  const shmBefore = existsSync(shm) ? readFileSync(shm) : null;
  const { snapshotSqliteConsistent, restoreFromBackup, isLiveHqDatabasePath } = await import(
    "../server/hq/hqBackupService.ts"
  );
  assert.equal(isLiveHqDatabasePath(live), true);
  const refused = await restoreFromBackup("live-open-handles");
  assert.equal(refused.success, false);
  assert.match(refused.message, /live Headquarters database is online/);
  assert.deepEqual(readFileSync(live), liveBefore);
  if (walBefore) {
    assert.equal(existsSync(wal), true);
    assert.deepEqual(readFileSync(wal), walBefore);
  }
  if (shmBefore) {
    assert.equal(existsSync(shm), true);
    assert.deepEqual(readFileSync(shm), shmBefore);
  }

  const restoreDir = mkdtempSync(path.join(os.tmpdir(), "ifcdc-wal-restore-"));
  const dest = path.join(restoreDir, "ifcdc.db");
  snapshotSqliteConsistent(live, dest);
  const { open } = await import("sqlite");
  const sqlite3 = (await import("sqlite3")).default;
  const restored = await open({ filename: dest, driver: sqlite3.Database });
  try {
    const ic = await restored.get<{ integrity_check: string }>("PRAGMA integrity_check");
    assert.equal(ic?.integrity_check, "ok");
    const nodes = await restored.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM aura_resolve_production_nodes",
    );
    assert.ok(Number(nodes?.c) >= 1);
  } finally {
    await restored.close();
    rmSync(restoreDir, { recursive: true, force: true });
  }

  await resolve.closeResolveDbForTests();
  await closeDbForTests();
});

test.after(() => {
  rmSync(dataDir, { recursive: true, force: true });
});
