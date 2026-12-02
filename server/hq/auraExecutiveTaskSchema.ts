/**
 * Additive versioned SQLite migrations for the AURA Executive Task Engine.
 * Isolated DBs only in tests. Does not change production SQLite PRAGMA settings.
 */
import { getDb } from "../db";

export const EXECUTIVE_TASK_MIGRATIONS: Array<{ name: string; sql: string }> = [
  {
    name: "001_aura_executive_core",
    sql: `
      CREATE TABLE IF NOT EXISTS aura_executive_schema_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aura_executive_tasks (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        creator_id TEXT NOT NULL,
        creator_email TEXT NOT NULL,
        department TEXT NOT NULL,
        objective TEXT NOT NULL,
        priority INTEGER NOT NULL CHECK (priority BETWEEN 0 AND 4),
        deadline TEXT,
        state TEXT NOT NULL,
        execution_cursor TEXT,
        checkpoint_id TEXT,
        retry_policy_json TEXT NOT NULL,
        authorization_policy_json TEXT NOT NULL,
        usage_budget_cents INTEGER NOT NULL DEFAULT 50,
        version INTEGER NOT NULL DEFAULT 1,
        grant_qualified INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL DEFAULT 'generic',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_aura_exec_tasks_state ON aura_executive_tasks(state, priority, created_at);
      CREATE TABLE IF NOT EXISTS aura_task_steps (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        kind TEXT NOT NULL,
        state TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        payload_json TEXT,
        result_json TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        retry_safe INTEGER NOT NULL DEFAULT 1,
        next_retry_at TEXT,
        provider_reconcile_json TEXT,
        UNIQUE(task_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_aura_task_steps_task ON aura_task_steps(task_id, seq);
      CREATE TABLE IF NOT EXISTS aura_task_checkpoints (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        cursor TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aura_task_dependencies (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        depends_on_task_id TEXT NOT NULL,
        UNIQUE(task_id, depends_on_task_id)
      );
      CREATE TABLE IF NOT EXISTS aura_task_events (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor_id TEXT,
        actor_email TEXT,
        payload_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_aura_task_events ON aura_task_events(task_id, created_at);
      CREATE TABLE IF NOT EXISTS aura_worker_leases (
        id TEXT PRIMARY KEY,
        worker_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        step_id TEXT NOT NULL UNIQUE,
        fencing_token INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        heartbeat_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aura_task_memory (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        scope TEXT NOT NULL,
        kind TEXT NOT NULL,
        statement TEXT NOT NULL,
        provenance_json TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        approved INTEGER NOT NULL DEFAULT 0,
        permissions_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aura_task_approvals (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        destination TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        founder_user_id TEXT,
        founder_email TEXT,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aura_notification_outbox (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL UNIQUE,
        task_id TEXT,
        recipient TEXT NOT NULL,
        channel TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        provider_response_json TEXT,
        message_id TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aura_usage_ledger (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        kind TEXT NOT NULL,
        cents INTEGER NOT NULL,
        reserved INTEGER NOT NULL DEFAULT 1,
        reconciled INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aura_execution_policies (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT
      );
    `,
  },
  {
    name: "002_aura_executive_evidence_repair",
    sql: `
      CREATE TABLE IF NOT EXISTS aura_executive_repair_runs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        actor TEXT,
        boot_once INTEGER NOT NULL DEFAULT 0,
        scanned INTEGER NOT NULL DEFAULT 0,
        marked INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    name: "003_aura_executive_pause_reason",
    sql: `
      ALTER TABLE aura_executive_tasks ADD COLUMN pause_reason TEXT;
    `,
  },
  {
    name: "004_aura_executive_step_fencing",
    sql: `
      ALTER TABLE aura_task_steps ADD COLUMN fencing_token INTEGER NOT NULL DEFAULT 0;
    `,
  },
];

let migrated = false;

export async function ensureAuraExecutiveTaskTables(): Promise<void> {
  if (migrated) return;
  const db = await getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS aura_executive_schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL
    );
  `);
  for (const migration of EXECUTIVE_TASK_MIGRATIONS) {
    const row = await db.get<{ name: string }>(
      "SELECT name FROM aura_executive_schema_migrations WHERE name = ?",
      migration.name
    );
    if (row) continue;
    await db.exec("BEGIN IMMEDIATE");
    try {
      await db.exec(migration.sql);
      await db.run(
        "INSERT INTO aura_executive_schema_migrations (name, applied_at) VALUES (?, ?)",
        migration.name,
        new Date().toISOString()
      );
      await db.exec("COMMIT");
    } catch (err) {
      await db.exec("ROLLBACK").catch(() => undefined);
      throw err;
    }
  }
  const now = new Date().toISOString();
  await db.run(
    `INSERT OR IGNORE INTO aura_execution_policies (key, value_json, updated_at, updated_by)
     VALUES ('pilot', ?, ?, 'system')`,
    JSON.stringify({
      maxConcurrent: 2,
      heartbeatMs: 10_000,
      leaseMs: 60_000,
      idlePollMs: 15_000,
      maxRetries: 3,
      dailyBudgetCents: 200,
      window30dBudgetCents: 6_000,
      perTaskBudgetCents: 50,
      grantSlotReserved: true,
    }),
    now
  );
  migrated = true;
}

export function resetAuraExecutiveTaskSchemaForTests(): void {
  migrated = false;
}

export async function wipeAuraExecutiveTaskTablesForTests(): Promise<void> {
  const db = await getDb();
  await db.exec(`
    DELETE FROM aura_worker_leases;
    DELETE FROM aura_task_events;
    DELETE FROM aura_task_checkpoints;
    DELETE FROM aura_task_dependencies;
    DELETE FROM aura_task_steps;
    DELETE FROM aura_executive_tasks;
    DELETE FROM aura_task_memory;
    DELETE FROM aura_task_approvals;
    DELETE FROM aura_notification_outbox;
    DELETE FROM aura_usage_ledger;
    DELETE FROM aura_executive_repair_runs;
    DELETE FROM aura_execution_policies WHERE key = 'metered_ai_halt';
  `);
  try {
    await db.exec(`DELETE FROM grant_feed_sync WHERE provider = 'grants_gov'`);
  } catch {
    /* table may not exist in isolated DBs */
  }
}

export async function listAppliedExecutiveMigrations(): Promise<string[]> {
  const db = await getDb();
  const rows = (await db.all(
    "SELECT name FROM aura_executive_schema_migrations ORDER BY id"
  )) as { name: string }[];
  return rows.map((r) => r.name);
}
