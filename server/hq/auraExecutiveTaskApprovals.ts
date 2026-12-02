/**
 * Founder high-impact approvals bound to task + action + destination + payload hash.
 * Expiration, single-use, reject, revoke, replay prevention. Material payload change invalidates.
 */
import crypto from "crypto";
import { getDb } from "../db";
import { canonicalPayloadHash, isAuthenticatedFounder } from "./auraExecutiveTaskPolicy";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import { serializeSqliteWrite, appendEvent } from "./auraExecutiveTaskStore";
import { transitionTask } from "./auraExecutiveTaskEngine";
import type { HighImpactActionType } from "./auraExecutiveTaskTypes";

export type ApprovalRecord = {
  id: string;
  taskId: string;
  actionType: HighImpactActionType;
  destination: string;
  payloadHash: string;
  status: "pending" | "approved" | "rejected" | "revoked" | "expired" | "used";
  expiresAt: string;
};

export async function requestFounderApproval(opts: {
  taskId: string;
  actionType: HighImpactActionType;
  destination: string;
  payload: unknown;
  ttlMs?: number;
}): Promise<ApprovalRecord> {
  await ensureAuraExecutiveTaskTables();
  const hash = canonicalPayloadHash(opts.payload);
  const id = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (opts.ttlMs ?? 24 * 60 * 60_000)).toISOString();
  await serializeSqliteWrite(async () => {
    const db = await getDb();
    await db.run(
      `INSERT INTO aura_task_approvals (
        id, task_id, action_type, destination, payload_hash, payload_json, status, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id,
      opts.taskId,
      opts.actionType,
      opts.destination,
      hash,
      JSON.stringify(opts.payload),
      expiresAt,
      now.toISOString()
    );
  });
  await transitionTask({ taskId: opts.taskId, to: "awaiting_approval" }).catch(() => undefined);
  await appendEvent(opts.taskId, "approval_requested", { id, actionType: opts.actionType, hash });
  return {
    id,
    taskId: opts.taskId,
    actionType: opts.actionType,
    destination: opts.destination,
    payloadHash: hash,
    status: "pending",
    expiresAt,
  };
}

export async function decideApproval(opts: {
  approvalId: string;
  decision: "approved" | "rejected" | "revoked";
  founder: { id: string; email: string; role?: string };
  payload?: unknown;
}): Promise<{ ok: boolean; reason?: string; approval?: ApprovalRecord }> {
  if (!isAuthenticatedFounder(opts.founder)) {
    return { ok: false, reason: "founder_required" };
  }
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const row = await db.get<Record<string, unknown>>(
      "SELECT * FROM aura_task_approvals WHERE id = ?",
      opts.approvalId
    );
    if (!row) return { ok: false, reason: "not_found" };
    const now = new Date();
    if (String(row.status) !== "pending") return { ok: false, reason: "not_pending" };
    if (new Date(String(row.expires_at)).getTime() <= now.getTime()) {
      await db.run("UPDATE aura_task_approvals SET status = 'expired' WHERE id = ?", opts.approvalId);
      return { ok: false, reason: "expired" };
    }
    if (opts.payload != null) {
      const hash = canonicalPayloadHash(opts.payload);
      if (hash !== String(row.payload_hash)) {
        await db.run("UPDATE aura_task_approvals SET status = 'revoked' WHERE id = ?", opts.approvalId);
        return { ok: false, reason: "payload_changed" };
      }
    }
    const status = opts.decision;
    await db.run(
      `UPDATE aura_task_approvals SET status = ?, founder_user_id = ?, founder_email = ?,
        used_at = CASE WHEN ? = 'approved' THEN ? ELSE used_at END,
        revoked_at = CASE WHEN ? IN ('rejected','revoked') THEN ? ELSE revoked_at END
       WHERE id = ?`,
      status === "approved" ? "used" : status,
      opts.founder.id,
      opts.founder.email,
      status,
      now.toISOString(),
      status,
      now.toISOString(),
      opts.approvalId
    );
    await appendEvent(String(row.task_id), `approval_${status}`, { approvalId: opts.approvalId }, opts.founder);
    if (status === "approved") {
      await db.run(
        "UPDATE aura_executive_tasks SET state = 'queued', version = version + 1, updated_at = ? WHERE id = ? AND state = 'awaiting_approval'",
        now.toISOString(),
        String(row.task_id)
      );
    } else if (status === "rejected") {
      await db.run(
        "UPDATE aura_executive_tasks SET state = 'cancelled', version = version + 1, updated_at = ? WHERE id = ?",
        now.toISOString(),
        String(row.task_id)
      );
    }
    return {
      ok: true,
      approval: {
        id: String(row.id),
        taskId: String(row.task_id),
        actionType: String(row.action_type) as HighImpactActionType,
        destination: String(row.destination),
        payloadHash: String(row.payload_hash),
        status: status === "approved" ? "used" : status,
        expiresAt: String(row.expires_at),
      },
    };
  });
}

/** Consume an already-issued approval; rejects replay. */
export async function consumeApproval(approvalId: string, payload: unknown): Promise<{ ok: boolean; reason?: string }> {
  return serializeSqliteWrite(async () => {
    const db = await getDb();
    const row = await db.get<Record<string, unknown>>(
      "SELECT * FROM aura_task_approvals WHERE id = ?",
      approvalId
    );
    if (!row) return { ok: false, reason: "not_found" };
    if (String(row.status) === "used") return { ok: false, reason: "replay" };
    if (String(row.status) !== "pending" && String(row.status) !== "approved") {
      return { ok: false, reason: String(row.status) };
    }
    if (canonicalPayloadHash(payload) !== String(row.payload_hash)) {
      return { ok: false, reason: "payload_changed" };
    }
    if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
      await db.run("UPDATE aura_task_approvals SET status = 'expired' WHERE id = ?", approvalId);
      return { ok: false, reason: "expired" };
    }
    const result = await db.run(
      "UPDATE aura_task_approvals SET status = 'used', used_at = ? WHERE id = ? AND status IN ('pending','approved') AND used_at IS NULL",
      new Date().toISOString(),
      approvalId
    );
    if (Number(result.changes ?? 0) !== 1) return { ok: false, reason: "replay" };
    return { ok: true };
  });
}

export async function listPendingApprovals(): Promise<ApprovalRecord[]> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const rows = (await db.all(
    "SELECT * FROM aura_task_approvals WHERE status = 'pending' ORDER BY created_at DESC"
  )) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    taskId: String(row.task_id),
    actionType: String(row.action_type) as HighImpactActionType,
    destination: String(row.destination),
    payloadHash: String(row.payload_hash),
    status: "pending",
    expiresAt: String(row.expires_at),
  }));
}
