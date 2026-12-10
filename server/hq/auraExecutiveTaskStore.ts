/**
 * Serialized SQLite writes for the executive task engine.
 * Never hold a DB transaction open during AI/network I/O.
 */
import crypto from "crypto";
import { getDb } from "../db";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import {
  type AuthorizationPolicy,
  type ExecutiveTask,
  type ExecutiveTaskKind,
  type ExecutiveTaskState,
  type RetryPolicy,
  type TaskPriority,
  type TaskStep,
  type WorkerLease,
  DEFAULT_AUTH_POLICY,
  DEFAULT_RETRY_POLICY,
  PILOT_CONCURRENCY,
  type TaskPauseReason,
} from "./auraExecutiveTaskTypes";

let writeChain: Promise<unknown> = Promise.resolve();

export function serializeSqliteWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function resetAuraExecutiveTaskStoreForTests(): void {
  writeChain = Promise.resolve();
}

function parseTask(row: Record<string, unknown>): ExecutiveTask {
  return {
    id: String(row.id),
    idempotencyKey: String(row.idempotency_key),
    creatorId: String(row.creator_id),
    creatorEmail: String(row.creator_email),
    department: String(row.department),
    objective: String(row.objective),
    priority: Number(row.priority) as TaskPriority,
    deadline: row.deadline ? String(row.deadline) : null,
    state: String(row.state) as ExecutiveTaskState,
    executionCursor: row.execution_cursor ? String(row.execution_cursor) : null,
    checkpointId: row.checkpoint_id ? String(row.checkpoint_id) : null,
    retryPolicy: row.retry_policy_json
      ? (JSON.parse(String(row.retry_policy_json)) as RetryPolicy)
      : DEFAULT_RETRY_POLICY,
    authorizationPolicy: row.authorization_policy_json
      ? (JSON.parse(String(row.authorization_policy_json)) as AuthorizationPolicy)
      : DEFAULT_AUTH_POLICY,
    usageBudgetCents: Number(row.usage_budget_cents ?? 0),
    version: Number(row.version ?? 1),
    grantQualified: Number(row.grant_qualified) === 1,
    kind: String(row.kind || "generic") as ExecutiveTaskKind,
    pauseReason: row.pause_reason ? (String(row.pause_reason) as ExecutiveTask["pauseReason"]) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function parseStep(row: Record<string, unknown>): TaskStep {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    seq: Number(row.seq),
    kind: row.kind as TaskStep["kind"],
    state: String(row.state) as ExecutiveTaskState,
    idempotencyKey: String(row.idempotency_key),
    payloadJson: row.payload_json ? String(row.payload_json) : null,
    resultJson: row.result_json ? String(row.result_json) : null,
    retryCount: Number(row.retry_count ?? 0),
    retrySafe: Number(row.retry_safe) !== 0,
    nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
    providerReconcileJson: row.provider_reconcile_json ? String(row.provider_reconcile_json) : null,
  };
}

export async function insertTaskRecord(input: {
  id: string;
  idempotencyKey: string;
  creatorId: string;
  creatorEmail: string;
  department: string;
  objective: string;
  priority: TaskPriority;
  deadline?: string | null;
  state: ExecutiveTaskState;
  retryPolicy: RetryPolicy;
  authorizationPolicy: AuthorizationPolicy;
  usageBudgetCents: number;
  grantQualified?: boolean;
  kind: ExecutiveTaskKind;
  steps: Array<{ kind: TaskStep["kind"]; payload?: unknown; retrySafe?: boolean; idempotencyKey?: string }>;
  dependencyIds?: string[];
}): Promise<ExecutiveTask> {
  await ensureAuraExecutiveTaskTables();
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const existing = await db.get<Record<string, unknown>>(
      "SELECT * FROM aura_executive_tasks WHERE idempotency_key = ?",
      input.idempotencyKey
    );
    if (existing) return parseTask(existing);
    const now = new Date().toISOString();
    await db.exec("BEGIN IMMEDIATE");
    try {
      await db.run(
        `INSERT INTO aura_executive_tasks (
          id, idempotency_key, creator_id, creator_email, department, objective, priority, deadline,
          state, execution_cursor, checkpoint_id, retry_policy_json, authorization_policy_json,
          usage_budget_cents, version, grant_qualified, kind, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 1, ?, ?, ?, ?)`,
        input.id,
        input.idempotencyKey,
        input.creatorId,
        input.creatorEmail,
        input.department,
        input.objective,
        input.priority,
        input.deadline ?? null,
        input.state,
        JSON.stringify(input.retryPolicy),
        JSON.stringify(input.authorizationPolicy),
        input.usageBudgetCents,
        input.grantQualified ? 1 : 0,
        input.kind,
        now,
        now
      );
      for (const [i, step] of input.steps.entries()) {
        const stepId = crypto.randomUUID();
        await db.run(
          `INSERT INTO aura_task_steps (
            id, task_id, seq, kind, state, idempotency_key, payload_json, retry_safe
          ) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`,
          stepId,
          input.id,
          i,
          step.kind,
          step.idempotencyKey || `${input.idempotencyKey}:step:${i}:${step.kind}`,
          step.payload ? JSON.stringify(step.payload) : null,
          step.retrySafe === false ? 0 : 1
        );
      }
      for (const dep of input.dependencyIds || []) {
        await db.run(
          "INSERT OR IGNORE INTO aura_task_dependencies (id, task_id, depends_on_task_id) VALUES (?, ?, ?)",
          crypto.randomUUID(),
          input.id,
          dep
        );
      }
      await db.run(
        `INSERT INTO aura_task_events (id, task_id, event_type, actor_id, actor_email, payload_json, created_at)
         VALUES (?, ?, 'created', ?, ?, ?, ?)`,
        crypto.randomUUID(),
        input.id,
        input.creatorId,
        input.creatorEmail,
        JSON.stringify({ state: input.state, kind: input.kind }),
        now
      );
      await db.exec("COMMIT");
    } catch (err) {
      await db.exec("ROLLBACK").catch(() => undefined);
      throw err;
    }
    const row = await db.get<Record<string, unknown>>("SELECT * FROM aura_executive_tasks WHERE id = ?", input.id);
    return parseTask(row!);
  });
}

export async function getTask(id: string): Promise<ExecutiveTask | null> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>("SELECT * FROM aura_executive_tasks WHERE id = ?", id);
  return row ? parseTask(row) : null;
}

export async function listTasks(opts?: { state?: ExecutiveTaskState; limit?: number }): Promise<ExecutiveTask[]> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const limit = opts?.limit ?? 100;
  const rows = opts?.state
    ? await db.all<Record<string, unknown>[]>(
        "SELECT * FROM aura_executive_tasks WHERE state = ? ORDER BY priority ASC, created_at ASC LIMIT ?",
        opts.state,
        limit
      )
    : await db.all<Record<string, unknown>[]>(
        "SELECT * FROM aura_executive_tasks ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, priority ASC, created_at ASC LIMIT ?",
        limit
      );
  return (rows as unknown as Record<string, unknown>[]).map(parseTask);
}

export async function listSteps(taskId: string): Promise<TaskStep[]> {
  const db = await getDb();
  const rows = await db.all<Record<string, unknown>[]>(
    "SELECT * FROM aura_task_steps WHERE task_id = ? ORDER BY seq",
    taskId
  );
  return (rows as unknown as Record<string, unknown>[]).map(parseStep);
}

export async function getStep(id: string): Promise<TaskStep | null> {
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>("SELECT * FROM aura_task_steps WHERE id = ?", id);
  return row ? parseStep(row) : null;
}

export async function appendEvent(
  taskId: string,
  eventType: string,
  payload: unknown,
  actor?: { id?: string; email?: string }
): Promise<void> {
  const db = await getDb();
  await db.run(
    `INSERT INTO aura_task_events (id, task_id, event_type, actor_id, actor_email, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    taskId,
    eventType,
    actor?.id ?? null,
    actor?.email ?? null,
    JSON.stringify(payload ?? {}),
    new Date().toISOString()
  );
}

export async function updateTaskState(opts: {
  taskId: string;
  from?: ExecutiveTaskState;
  to: ExecutiveTaskState;
  expectedVersion?: number;
  cursor?: string | null;
  checkpointId?: string | null;
  actor?: { id?: string; email?: string };
  pauseReason?: TaskPauseReason | null;
}): Promise<ExecutiveTask> {
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const now = new Date().toISOString();
    await db.exec("BEGIN IMMEDIATE");
    try {
      const row = await db.get<Record<string, unknown>>(
        "SELECT * FROM aura_executive_tasks WHERE id = ?",
        opts.taskId
      );
      if (!row) throw Object.assign(new Error("Task not found"), { code: "not_found" });
      const current = parseTask(row);
      if (opts.from && current.state !== opts.from) {
        throw Object.assign(new Error(`State mismatch: ${current.state}`), { code: "conflict" });
      }
      if (opts.expectedVersion != null && current.version !== opts.expectedVersion) {
        throw Object.assign(new Error("Version conflict"), { code: "conflict" });
      }
      const pauseReason =
        opts.to === "pause_requested" || opts.to === "paused"
          ? (opts.pauseReason ?? current.pauseReason)
          : opts.to === "queued" || opts.to === "running"
            ? null
            : (opts.pauseReason === undefined ? current.pauseReason : opts.pauseReason);
      await db.run(
        `UPDATE aura_executive_tasks
         SET state = ?, execution_cursor = COALESCE(?, execution_cursor), checkpoint_id = COALESCE(?, checkpoint_id),
             pause_reason = ?, version = version + 1, updated_at = ?
         WHERE id = ?`,
        opts.to,
        opts.cursor ?? null,
        opts.checkpointId ?? null,
        pauseReason,
        now,
        opts.taskId
      );
      await db.run(
        `INSERT INTO aura_task_events (id, task_id, event_type, actor_id, actor_email, payload_json, created_at)
         VALUES (?, ?, 'state', ?, ?, ?, ?)`,
        crypto.randomUUID(),
        opts.taskId,
        opts.actor?.id ?? null,
        opts.actor?.email ?? null,
        JSON.stringify({ from: current.state, to: opts.to, pauseReason }),
        now
      );
      await db.exec("COMMIT");
    } catch (err) {
      await db.exec("ROLLBACK").catch(() => undefined);
      throw err;
    }
    const updated = await db.get<Record<string, unknown>>(
      "SELECT * FROM aura_executive_tasks WHERE id = ?",
      opts.taskId
    );
    return parseTask(updated!);
  });
}

export async function updateStepState(opts: {
  stepId: string;
  state: ExecutiveTaskState;
  result?: unknown;
  retryCount?: number;
  nextRetryAt?: string | null;
  providerReconcile?: unknown;
  fencingToken?: number;
  requireLiveLease?: boolean;
}): Promise<boolean> {
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    if (opts.requireLiveLease || opts.fencingToken != null) {
      const nowIso = new Date().toISOString();
      const lease = await db.get<{ id: string }>(
        `SELECT id FROM aura_worker_leases
         WHERE step_id = ? AND fencing_token = ? AND expires_at > ?`,
        opts.stepId,
        opts.fencingToken ?? -1,
        nowIso
      );
      if (!lease) return false;
    }
    const result = await db.run(
      `UPDATE aura_task_steps SET state = ?, result_json = COALESCE(?, result_json),
        retry_count = COALESCE(?, retry_count), next_retry_at = ?,
        provider_reconcile_json = COALESCE(?, provider_reconcile_json)
       WHERE id = ?`,
      opts.state,
      opts.result != null ? JSON.stringify(opts.result) : null,
      opts.retryCount ?? null,
      opts.nextRetryAt ?? null,
      opts.providerReconcile != null ? JSON.stringify(opts.providerReconcile) : null,
      opts.stepId
    );
    if (opts.requireLiveLease || opts.fencingToken != null) {
      return Number(result.changes ?? 0) === 1;
    }
    return true;
  });
}

export async function insertCheckpoint(opts: {
  taskId: string;
  stepId: string;
  cursor: string;
  snapshot: unknown;
}): Promise<string> {
  const id = crypto.randomUUID();
  await serializeSqliteWrite(async () => {
    const db = await getDb();
    const now = new Date().toISOString();
    await db.exec("BEGIN IMMEDIATE");
    try {
      await db.run(
        `INSERT INTO aura_task_checkpoints (id, task_id, step_id, cursor, snapshot_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        opts.taskId,
        opts.stepId,
        opts.cursor,
        JSON.stringify(opts.snapshot),
        now
      );
      await db.run(
        "UPDATE aura_executive_tasks SET checkpoint_id = ?, execution_cursor = ?, version = version + 1, updated_at = ? WHERE id = ?",
        id,
        opts.cursor,
        now,
        opts.taskId
      );
      await db.exec("COMMIT");
    } catch (err) {
      await db.exec("ROLLBACK").catch(() => undefined);
      throw err;
    }
  });
  return id;
}

export async function latestCheckpoint(taskId: string): Promise<{
  id: string;
  cursor: string;
  snapshot: unknown;
} | null> {
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>(
    "SELECT * FROM aura_task_checkpoints WHERE task_id = ? ORDER BY created_at DESC LIMIT 1",
    taskId
  );
  if (!row) return null;
  return {
    id: String(row.id),
    cursor: String(row.cursor),
    snapshot: JSON.parse(String(row.snapshot_json || "{}")),
  };
}

export async function listDependencies(taskId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.all<{ depends_on_task_id: string }[]>(
    "SELECT depends_on_task_id FROM aura_task_dependencies WHERE task_id = ?",
    taskId
  );
  return (rows as unknown as { depends_on_task_id: string }[]).map((r) => r.depends_on_task_id);
}

/** Claim only queued/running/retry_scheduled. Never auto-resume awaiting_approval or blocked (11cdc925). */
export async function claimNextStep(opts: {
  workerId: string;
  leaseMs: number;
  now?: Date;
  preferGrantSlot?: boolean;
}): Promise<{ task: ExecutiveTask; step: TaskStep; lease: WorkerLease } | null> {
  await ensureAuraExecutiveTaskTables();
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const now = opts.now ?? new Date();
    const nowIso = now.toISOString();
    await db.exec("BEGIN IMMEDIATE");
    try {
      const occupied = await db.get<{ c: number }>(
        `SELECT COUNT(*) as c FROM (
           SELECT id AS task_id FROM aura_executive_tasks WHERE state = 'running'
           UNION
           SELECT task_id FROM aura_worker_leases WHERE expires_at > ?
         )`,
        nowIso
      );
      const runningCount = Number(occupied?.c ?? 0);
      const globalMax = PILOT_CONCURRENCY;
      const grantRunning = await db.get<{ c: number }>(
        "SELECT COUNT(*) as c FROM aura_executive_tasks WHERE state = 'running' AND grant_qualified = 1"
      );
      const grantRunningCount = Number(grantRunning?.c ?? 0);

      let sql = `
        SELECT s.*, t.priority as task_priority, t.grant_qualified, t.state as task_state
        FROM aura_task_steps s
        JOIN aura_executive_tasks t ON t.id = s.task_id
        WHERE s.state IN ('queued', 'retry_scheduled')
          AND t.state IN ('queued', 'running', 'retry_scheduled')
          AND t.state NOT IN ('awaiting_approval', 'blocked')
          AND (s.next_retry_at IS NULL OR s.next_retry_at <= ?)
          AND NOT EXISTS (SELECT 1 FROM aura_worker_leases l WHERE l.step_id = s.id AND l.expires_at > ?)
        ORDER BY t.priority ASC, t.created_at ASC, s.seq ASC
      `;
      if (opts.preferGrantSlot && grantRunningCount === 0 && runningCount >= 1) {
        sql = `
          SELECT s.*, t.priority as task_priority, t.grant_qualified, t.state as task_state
          FROM aura_task_steps s
          JOIN aura_executive_tasks t ON t.id = s.task_id
          WHERE s.state IN ('queued', 'retry_scheduled')
            AND t.state IN ('queued', 'running', 'retry_scheduled')
            AND t.state NOT IN ('awaiting_approval', 'blocked')
            AND t.grant_qualified = 1
            AND (s.next_retry_at IS NULL OR s.next_retry_at <= ?)
            AND NOT EXISTS (SELECT 1 FROM aura_worker_leases l WHERE l.step_id = s.id AND l.expires_at > ?)
          ORDER BY t.priority ASC, t.created_at ASC, s.seq ASC
        `;
      }
      const stepRow = await db.get<Record<string, unknown>>(`${sql} LIMIT 1`, nowIso, nowIso);
      if (!stepRow) {
        await db.exec("COMMIT");
        return null;
      }
      const taskAlreadyRunning = String(stepRow.task_state || "") === "running";
      if (!taskAlreadyRunning && runningCount >= globalMax) {
        await db.exec("COMMIT");
        return null;
      }
      const existingLease = await db.get(
        "SELECT id FROM aura_worker_leases WHERE step_id = ? AND expires_at > ?",
        String(stepRow.id),
        nowIso
      );
      if (existingLease) {
        await db.exec("COMMIT");
        return null;
      }
      const step = parseStep(stepRow);
      const taskRow = await db.get<Record<string, unknown>>(
        "SELECT * FROM aura_executive_tasks WHERE id = ?",
        step.taskId
      );
      const task = parseTask(taskRow!);
      const tokenRow = await db.get<{ m: number }>(
        "SELECT COALESCE(MAX(fencing_token), 0) as m FROM aura_task_steps WHERE id = ?",
        step.id
      );
      const fencingToken = Number(tokenRow?.m ?? 0) + 1;
      const leaseId = crypto.randomUUID();
      const expiresAt = new Date(now.getTime() + opts.leaseMs).toISOString();
      await db.run("DELETE FROM aura_worker_leases WHERE step_id = ? AND expires_at <= ?", step.id, nowIso);
      await db.run(
        `INSERT INTO aura_worker_leases (id, worker_id, task_id, step_id, fencing_token, expires_at, heartbeat_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        leaseId,
        opts.workerId,
        task.id,
        step.id,
        fencingToken,
        expiresAt,
        nowIso
      );
      await db.run("UPDATE aura_task_steps SET state = 'running', fencing_token = ? WHERE id = ?", fencingToken, step.id);
      await db.run(
        "UPDATE aura_executive_tasks SET state = 'running', execution_cursor = ?, version = version + 1, updated_at = ? WHERE id = ?",
        `step:${step.seq}`,
        nowIso,
        task.id
      );
      await db.run(
        `INSERT INTO aura_task_events (id, task_id, event_type, actor_id, actor_email, payload_json, created_at)
         VALUES (?, ?, 'state', ?, ?, ?, ?)`,
        crypto.randomUUID(),
        task.id,
        null,
        opts.workerId,
        JSON.stringify({ from: task.state, to: "running", stepId: step.id }),
        nowIso
      );
      await db.exec("COMMIT");
      const lease: WorkerLease = {
        id: leaseId,
        workerId: opts.workerId,
        taskId: task.id,
        stepId: step.id,
        fencingToken,
        expiresAt,
        heartbeatAt: nowIso,
      };
      return { task: { ...task, state: "running", executionCursor: `step:${step.seq}` }, step: { ...step, state: "running" }, lease };
    } catch (err) {
      await db.exec("ROLLBACK").catch(() => undefined);
      throw err;
    }
  });
}

export async function heartbeatLease(leaseId: string, fencingToken: number, leaseMs: number): Promise<boolean> {
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const now = new Date();
    const result = await db.run(
      `UPDATE aura_worker_leases SET heartbeat_at = ?, expires_at = ?
       WHERE id = ? AND fencing_token = ?`,
      now.toISOString(),
      new Date(now.getTime() + leaseMs).toISOString(),
      leaseId,
      fencingToken
    );
    return Number(result.changes ?? 0) === 1;
  });
}

export async function releaseLease(leaseId: string, fencingToken: number): Promise<void> {
  await serializeSqliteWrite(async () => {
    const db = await getDb();
    await db.run("DELETE FROM aura_worker_leases WHERE id = ? AND fencing_token = ?", leaseId, fencingToken);
  });
}

export async function getLease(stepId: string): Promise<WorkerLease | null> {
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>(
    "SELECT * FROM aura_worker_leases WHERE step_id = ?",
    stepId
  );
  if (!row) return null;
  return {
    id: String(row.id),
    workerId: String(row.worker_id),
    taskId: String(row.task_id),
    stepId: String(row.step_id),
    fencingToken: Number(row.fencing_token),
    expiresAt: String(row.expires_at),
    heartbeatAt: String(row.heartbeat_at),
  };
}

export async function expireLeases(now = new Date()): Promise<number> {
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const iso = now.toISOString();
    const expired = await db.all<{ step_id: string; task_id: string; id: string }[]>(
      "SELECT id, step_id, task_id FROM aura_worker_leases WHERE expires_at <= ?",
      iso
    );
    const rows = expired as unknown as { step_id: string; task_id: string; id: string }[];
    for (const row of rows) {
      await db.run("DELETE FROM aura_worker_leases WHERE id = ?", row.id);
      await db.run(
        "UPDATE aura_task_steps SET state = 'queued' WHERE id = ? AND state = 'running'",
        row.step_id
      );
      const task = await db.get<{ state: string }>("SELECT state FROM aura_executive_tasks WHERE id = ?", row.task_id);
      if (task?.state === "running") {
        await db.run(
          "UPDATE aura_executive_tasks SET state = 'queued', version = version + 1, updated_at = ? WHERE id = ? AND state = 'running'",
          iso,
          row.task_id
        );
      } else if (task?.state === "pause_requested") {
        await db.run(
          "UPDATE aura_executive_tasks SET state = 'paused', version = version + 1, updated_at = ? WHERE id = ? AND state = 'pause_requested'",
          iso,
          row.task_id
        );
      }
      await db.run(
        `INSERT INTO aura_task_events (id, task_id, event_type, payload_json, created_at)
         VALUES (?, ?, 'lease_expired', ?, ?)`,
        crypto.randomUUID(),
        row.task_id,
        JSON.stringify({ stepId: row.step_id }),
        iso
      );
    }
    return rows.length;
  });
}

export async function listEvents(taskId: string): Promise<Array<Record<string, unknown>>> {
  const db = await getDb();
  return db.all("SELECT * FROM aura_task_events WHERE task_id = ? ORDER BY created_at ASC", taskId);
}

export async function countByState(): Promise<Record<string, number>> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const rows = await db.all<{ state: string; c: number }[]>(
    "SELECT state, COUNT(*) as c FROM aura_executive_tasks GROUP BY state"
  );
  const out: Record<string, number> = {};
  for (const row of rows as unknown as { state: string; c: number }[]) out[row.state] = Number(row.c);
  return out;
}

export async function updateTaskPriority(taskId: string, priority: TaskPriority, expectedVersion: number): Promise<ExecutiveTask> {
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const result = await db.run(
      "UPDATE aura_executive_tasks SET priority = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
      priority,
      new Date().toISOString(),
      taskId,
      expectedVersion
    );
    if (Number(result.changes ?? 0) !== 1) {
      throw Object.assign(new Error("Version conflict"), { code: "conflict" });
    }
    const row = await db.get<Record<string, unknown>>("SELECT * FROM aura_executive_tasks WHERE id = ?", taskId);
    return parseTask(row!);
  });
}

export async function workerStatus(): Promise<{
  leases: WorkerLease[];
  running: number;
  queued: number;
}> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const leases = (await db.all<Record<string, unknown>[]>(
    "SELECT * FROM aura_worker_leases ORDER BY heartbeat_at DESC"
  )) as unknown as Record<string, unknown>[];
  const counts = await countByState();
  const mapped = leases.map((row) => ({
    id: String(row.id),
    workerId: String(row.worker_id),
    taskId: String(row.task_id),
    stepId: String(row.step_id),
    fencingToken: Number(row.fencing_token),
    expiresAt: String(row.expires_at),
    heartbeatAt: String(row.heartbeat_at),
  }));
  const liveLeaseTasks = new Set(
    mapped.filter((l) => new Date(l.expiresAt).getTime() > Date.now()).map((l) => l.taskId)
  );
  return {
    leases: mapped,
    running: Math.max(counts.running || 0, liveLeaseTasks.size),
    queued: counts.queued || 0,
  };
}

export async function queuedHigherPriorityThan(taskId: string): Promise<boolean> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const task = await db.get<{ priority: number }>("SELECT priority FROM aura_executive_tasks WHERE id = ?", taskId);
  if (!task) return false;
  const row = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM aura_executive_tasks WHERE state = 'queued' AND id != ? AND priority < ?",
    taskId,
    Number(task.priority)
  );
  return Number(row?.c ?? 0) > 0;
}
