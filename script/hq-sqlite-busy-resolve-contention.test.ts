import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  assert.match(dbSource, /PRAGMA journal_mode = WAL/);
  assert.match(dbSource, /configureHqSqliteConnection/);
  assert.match(bootstrapSource, /configureHqSqliteConnection/);
  assert.match(resolveSource, /configureHqSqliteConnection/);
  assert.match(resolveSource, /serializeResolveOp/);
  assert.equal(/if \(message\.includes\("timed out"\)\) \{\s*await resetResolveDb/m.test(resolveSource), false);
  assert.match(resolveSource, /SQLITE_BUSY/);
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
  await resolve.closeResolveDbForTests();
  await closeDbForTests();
});

test.after(() => {
  rmSync(dataDir, { recursive: true, force: true });
});
