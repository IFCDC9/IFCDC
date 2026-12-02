/**
 * Transactional notification outbox. Delivered only with real receipts.
 * Push remains Unsupported. No sensitive content on SMS / ordinary email.
 */
import crypto from "crypto";
import { getDb } from "../db";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import { serializeSqliteWrite } from "./auraExecutiveTaskStore";
import {
  ordinaryEmailSafe,
  smsSafeBody,
  verifiedFounderDestinations,
} from "./auraExecutiveTaskPolicy";
import {
  parsePostmarkOutboundReceipt,
  parseTwilioMessageReceipt,
} from "./notificationTestCenterEngine";
import type { NotificationChannel, OutboxStatus } from "./auraExecutiveTaskTypes";

export const PUSH_STATUS = "Unsupported" as const;

type Sender = (opts: {
  channel: NotificationChannel;
  to: string;
  subject?: string;
  body: string;
}) => Promise<{
  accepted?: boolean;
  messageId?: string | null;
  providerResponse?: unknown;
  error?: string;
}>;

let sender: Sender | null = null;

export function setExecutiveNotificationSender(next: Sender | null): void {
  sender = next;
}

export function classifyOutboxFromReceipt(
  channel: NotificationChannel,
  payload: unknown
): OutboxStatus {
  if (channel === "push") return "failed";
  if (channel === "hq") return "delivered";
  const parsed =
    channel === "email" ? parsePostmarkOutboundReceipt(payload) : parseTwilioMessageReceipt(payload);
  if (!parsed.knownShape) return "uncertain";
  if (parsed.status === "delivered" || parsed.status === "read") return "delivered";
  if (parsed.status === "failed") return "failed";
  if (parsed.status === "queued" || parsed.status === "provider_accepted") return "accepted";
  return "uncertain";
}

export async function enqueueFounderNotification(opts: {
  eventId: string;
  taskId?: string | null;
  channel: NotificationChannel;
  body: string;
  subject?: string;
  critical?: boolean;
}): Promise<{ id: string; status: OutboxStatus | typeof PUSH_STATUS; skipped?: string }> {
  await ensureAuraExecutiveTaskTables();
  if (opts.channel === "push") {
    return { id: "push", status: PUSH_STATUS, skipped: "Push remains Unsupported" };
  }
  const dest = verifiedFounderDestinations();
  const recipient = opts.channel === "sms" ? dest.sms : dest.email;
  if (!recipient) {
    return { id: "none", status: "failed", skipped: "no_verified_destination" };
  }
  const safe =
    opts.channel === "sms"
      ? { subject: undefined, body: smsSafeBody(opts.body) }
      : ordinaryEmailSafe(opts.body);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await serializeSqliteWrite(async () => {
    const db = await getDb();
    const existing = await db.get<{ id: string; status: string }>(
      "SELECT id, status FROM aura_notification_outbox WHERE event_id = ? OR idempotency_key = ?",
      opts.eventId,
      opts.eventId
    );
    if (existing) return;
    await db.run(
      `INSERT INTO aura_notification_outbox (
        id, event_id, task_id, recipient, channel, status, attempts, idempotency_key, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)`,
      id,
      opts.eventId,
      opts.taskId ?? null,
      recipient,
      opts.channel,
      opts.eventId,
      now,
      now
    );
  });
  const db = await getDb();
  const row = await db.get<{ id: string; status: OutboxStatus }>(
    "SELECT id, status FROM aura_notification_outbox WHERE event_id = ?",
    opts.eventId
  );
  void dispatchOutbox(row?.id || id, safe.subject || opts.subject, safe.body);
  return { id: row?.id || id, status: (row?.status as OutboxStatus) || "queued" };
}

async function dispatchOutbox(id: string, subject: string | undefined, body: string): Promise<void> {
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>("SELECT * FROM aura_notification_outbox WHERE id = ?", id);
  if (!row) return;
  const channel = String(row.channel) as NotificationChannel;
  if (!sender) {
    await db.run(
      "UPDATE aura_notification_outbox SET status = 'uncertain', attempts = attempts + 1, updated_at = ? WHERE id = ?",
      new Date().toISOString(),
      id
    );
    return;
  }
  try {
    const result = await sender({
      channel,
      to: String(row.recipient),
      subject,
      body,
    });
    let status: OutboxStatus = "uncertain";
    if (result.error) status = "failed";
    else if (result.accepted && result.messageId) status = "accepted";
    else if (result.providerResponse) status = classifyOutboxFromReceipt(channel, result.providerResponse);
    else status = "uncertain";
    await db.run(
      `UPDATE aura_notification_outbox SET status = ?, attempts = attempts + 1, message_id = ?,
        provider_response_json = ?, updated_at = ? WHERE id = ?`,
      status,
      result.messageId ?? null,
      JSON.stringify(result.providerResponse ?? { error: result.error ?? null }),
      new Date().toISOString(),
      id
    );
  } catch (err) {
    await db.run(
      `UPDATE aura_notification_outbox SET status = 'failed', attempts = attempts + 1,
        provider_response_json = ?, updated_at = ? WHERE id = ?`,
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      new Date().toISOString(),
      id
    );
  }
}

export async function reconcileOutbox(id: string, providerPayload: unknown): Promise<OutboxStatus> {
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>("SELECT * FROM aura_notification_outbox WHERE id = ?", id);
  if (!row) throw new Error("outbox_not_found");
  const status = classifyOutboxFromReceipt(String(row.channel) as NotificationChannel, providerPayload);
  await db.run(
    "UPDATE aura_notification_outbox SET status = ?, provider_response_json = ?, updated_at = ? WHERE id = ?",
    status,
    JSON.stringify(providerPayload),
    new Date().toISOString(),
    id
  );
  return status;
}

export async function listOutbox(limit = 50) {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  return db.all("SELECT * FROM aura_notification_outbox ORDER BY created_at DESC LIMIT ?", limit);
}

const lastNotify: Record<string, number> = {};

export function shouldDedupeNotify(key: string, windowMs: number): boolean {
  const now = Date.now();
  if (lastNotify[key] && now - lastNotify[key] < windowMs) return true;
  lastNotify[key] = now;
  return false;
}

export function inQuietHours(now = new Date(), tzOffsetHours = -5): boolean {
  const hour = (now.getUTCHours() + 24 + tzOffsetHours) % 24;
  return hour < 8 || hour >= 21;
}

export function resetExecutiveNotifyDedupeForTests(): void {
  for (const key of Object.keys(lastNotify)) delete lastNotify[key];
}
