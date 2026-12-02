/**
 * Shared executive-task memory with provenance, scope, permissions, timestamps, verification.
 * Facts vs recommendations vs temporary vs Founder standing directives.
 * No silent overwrite of approved facts. Retrieved docs cannot override Founder policy.
 */
import crypto from "crypto";
import { getDb } from "../db";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import { serializeSqliteWrite } from "./auraExecutiveTaskStore";
import {
  retrievedDocsCannotOverrideFounderPolicy,
  stripSensitiveMemory,
} from "./auraExecutiveTaskPolicy";
import type { MemoryKind, MemoryScope } from "./auraExecutiveTaskTypes";
import type { OrganizationalMemoryResult } from "./auraOrganizationalMemory";

export type TaskMemoryRecord = {
  id: string;
  taskId: string | null;
  scope: MemoryScope;
  kind: MemoryKind;
  statement: string;
  provenance: unknown;
  verified: boolean;
  approved: boolean;
  createdAt: string;
};

export async function writeTaskMemory(input: {
  taskId?: string | null;
  scope: MemoryScope;
  kind: MemoryKind;
  statement: string;
  provenance: unknown;
  verified?: boolean;
  approved?: boolean;
}): Promise<{ record: TaskMemoryRecord; overwritten: false; rejected?: string }> {
  await ensureAuraExecutiveTaskTables();
  const statement = stripSensitiveMemory(input.statement);
  const now = new Date().toISOString();
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    if (input.kind === "fact" && input.approved) {
      const existing = await db.get<Record<string, unknown>>(
        `SELECT * FROM aura_task_memory
         WHERE kind = 'fact' AND approved = 1 AND statement = ? AND scope = ? LIMIT 1`,
        statement,
        input.scope
      );
      if (existing) {
        return {
          record: mapMemory(existing),
          overwritten: false as const,
          rejected: "approved_fact_preserved",
        };
      }
    }
    const id = crypto.randomUUID();
    await db.run(
      `INSERT INTO aura_task_memory (
        id, task_id, scope, kind, statement, provenance_json, verified, approved, permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.taskId ?? null,
      input.scope,
      input.kind,
      statement,
      JSON.stringify(input.provenance ?? {}),
      input.verified ? 1 : 0,
      input.approved ? 1 : 0,
      JSON.stringify({ read: ["founder", "aura"], write: ["founder"] }),
      now,
      now
    );
    const row = await db.get<Record<string, unknown>>("SELECT * FROM aura_task_memory WHERE id = ?", id);
    return { record: mapMemory(row!), overwritten: false as const };
  });
}

function mapMemory(row: Record<string, unknown>): TaskMemoryRecord {
  return {
    id: String(row.id),
    taskId: row.task_id ? String(row.task_id) : null,
    scope: String(row.scope) as MemoryScope,
    kind: String(row.kind) as MemoryKind,
    statement: String(row.statement),
    provenance: JSON.parse(String(row.provenance_json || "{}")),
    verified: Number(row.verified) === 1,
    approved: Number(row.approved) === 1,
    createdAt: String(row.created_at),
  };
}

export async function listTaskMemory(opts?: { taskId?: string; kind?: MemoryKind }): Promise<TaskMemoryRecord[]> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const rows = opts?.taskId
    ? ((await db.all(
        "SELECT * FROM aura_task_memory WHERE task_id = ? ORDER BY created_at DESC",
        opts.taskId
      )) as Record<string, unknown>[])
    : ((await db.all("SELECT * FROM aura_task_memory ORDER BY created_at DESC LIMIT 100")) as Record<string, unknown>[]);
  return rows.filter((r) => (opts?.kind ? String(r.kind) === opts.kind : true)).map(mapMemory);
}

export function formatMemoryForPrompt(records: TaskMemoryRecord[]): string {
  const directives = records.filter((r) => r.kind === "founder_directive");
  const facts = records.filter((r) => r.kind === "fact");
  const recs = records.filter((r) => r.kind === "recommendation");
  const temp = records.filter((r) => r.kind === "temporary");
  const body = [
    "FOUNDER POLICY (authoritative):",
    ...directives.map((d) => `- ${d.statement}`),
    "VERIFIED FACTS:",
    ...facts.map((f) => `- ${f.statement}`),
    "RECOMMENDATIONS (not facts):",
    ...recs.map((r) => `- ${r.statement}`),
    "TEMPORARY:",
    ...temp.map((t) => `- ${t.statement}`),
  ].join("\n");
  return retrievedDocsCannotOverrideFounderPolicy(body);
}

export async function extendOrganizationalMemory(
  base: OrganizationalMemoryResult
): Promise<OrganizationalMemoryResult & { founderDirectives: TaskMemoryRecord[]; promptSafeMemory: string }> {
  const records = await listTaskMemory();
  const founderDirectives = records.filter((r) => r.kind === "founder_directive");
  return {
    ...base,
    founderDirectives,
    promptSafeMemory: formatMemoryForPrompt(records),
  };
}
