/**
 * Backup reliability alerts. Uses existing @ifcdc/notifications.
 * Authorized-off is not an outage. SMS/email stay off unless IFCDC_BACKUP_RELIABILITY_NOTIFY=true
 * (no extra spend in this PR). Historical uncertain outbox rows are never resent.
 */
type NotificationPayload = {
  to: string;
  subject?: string;
  body: string;
  channel: "email" | "sms" | "push" | "in-app";
  metadata?: Record<string, unknown>;
};
type NotificationResult = { success: boolean; messageId?: string; error?: string };
import { getDb } from "../db";
import { enqueueNotification, ensureNotificationQueueTables } from "./notificationQueue";
import { getFounderEmail } from "./auraFounderTrustEngine";
import { ensureAuraExecutiveTaskTables } from "./auraExecutiveTaskSchema";
import {
  INDEPENDENTLY_VERIFIED_DEC9_V2_BACKUP,
  PROPOSED_BACKUP_RPO_HOURS,
  classifyBackupRunFailure,
  offServerUploadEnabled,
} from "./hqBackupService";

export const BACKUP_RELIABILITY_EVENT_PREFIX = "backup-reliability:";
export const BACKUP_RELIABILITY_NOTIFY_FLAG = "IFCDC_BACKUP_RELIABILITY_NOTIFY";

export type BackupReliabilityKind =
  | "missed_authorized_backup"
  | "stale_recovery_point"
  | "authorized_upload_failed";

export type BackupReliabilityProviders = {
  email?: { send(payload: NotificationPayload): Promise<NotificationResult> };
  sms?: { send(payload: NotificationPayload): Promise<NotificationResult> };
};

export type BackupReliabilityAssessment = {
  kind: BackupReliabilityKind | "authorized_off_not_outage" | null;
  outage: boolean;
  notify: boolean;
  reason: string;
};

export function backupReliabilityNotifyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[BACKUP_RELIABILITY_NOTIFY_FLAG] === "true";
}

export function assessBackupReliability(input: {
  uploadEnabled: boolean;
  lastRunStatus?: string | null;
  lastError?: string | null;
  lastIndependentlyVerifiedAt: string;
  now?: Date;
}): BackupReliabilityAssessment {
  const now = input.now ?? new Date();
  const ageHours = (now.getTime() - Date.parse(input.lastIndependentlyVerifiedAt)) / 3600000;
  const stale = Number.isFinite(ageHours) && ageHours > PROPOSED_BACKUP_RPO_HOURS;

  if (!input.uploadEnabled) {
    return {
      kind: stale ? "stale_recovery_point" : "authorized_off_not_outage",
      outage: false,
      notify: stale,
      reason: stale
        ? "Recovery point is older than the proposed 24h RPO. Uploads remain authorized-off. This is not an R2/network/crypto outage."
        : "Off-server upload is authorized-off. This is not an infrastructure outage.",
    };
  }

  if (input.lastRunStatus === "failed") {
    const classified = classifyBackupRunFailure(new Error(input.lastError ?? "Database backup stopped"));
    if (classified === "upload_not_authorized") {
      return {
        kind: "authorized_off_not_outage",
        outage: false,
        notify: false,
        reason: "Upload flag is not true. Authorized-off is not an outage.",
      };
    }
    return {
      kind: "authorized_upload_failed",
      outage: true,
      notify: true,
      reason: input.lastError ?? "Authorized off-server upload failed (infrastructure).",
    };
  }

  if (stale) {
    return {
      kind: "missed_authorized_backup",
      outage: true,
      notify: true,
      reason: "No independently verified recovery point within the proposed 24h RPO while uploads are authorized.",
    };
  }

  return { kind: null, outage: false, notify: false, reason: "Backup reliability is within the proposed RPO." };
}

export async function ensureBackupReliabilityTables(): Promise<void> {
  const db = await getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS hq_backup_reliability_dispatch (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      channels TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

export function backupReliabilityDedupeKey(kind: BackupReliabilityKind, now: Date, fingerprint = ""): string {
  const day = now.toISOString().slice(0, 10);
  return `${BACKUP_RELIABILITY_EVENT_PREFIX}${kind}:${day}:${fingerprint}`;
}

export async function historicalUncertainOutboxIds(): Promise<string[]> {
  await ensureAuraExecutiveTaskTables();
  const db = await getDb();
  const rows = (await db.all(
    `SELECT id, event_id FROM aura_notification_outbox WHERE status = 'uncertain'`,
  ).catch(() => [])) as { id: string; event_id: string | null }[];
  return rows
    .filter((row) => !String(row.event_id ?? "").startsWith(BACKUP_RELIABILITY_EVENT_PREFIX))
    .map((row) => row.id);
}

function alertCopy(kind: BackupReliabilityKind, reason: string): { title: string; body: string } {
  if (kind === "authorized_upload_failed") {
    return {
      title: "IFCDC HQ: authorized backup upload failed",
      body: `An authorized off-server backup upload failed. ${reason} Open Headquarters Backup Health. This is not an authorized-off skip.`,
    };
  }
  if (kind === "missed_authorized_backup") {
    return {
      title: "IFCDC HQ: missed authorized backup",
      body: `Uploads are authorized and no independently verified recovery point is within the proposed ${PROPOSED_BACKUP_RPO_HOURS}h RPO. ${reason}`,
    };
  }
  return {
    title: "IFCDC HQ: stale backup recovery point",
    body: `Latest independently verified object remains ${INDEPENDENTLY_VERIFIED_DEC9_V2_BACKUP.objectKey}. ${reason} Flag IFCDC_DB_BACKUP_UPLOAD_ENABLED stays false unless Founder authorizes a window.`,
  };
}

export async function evaluateBackupReliabilityAlerts(input?: {
  lastRunStatus?: string | null;
  lastError?: string | null;
  now?: Date;
  providers?: BackupReliabilityProviders;
  founderEmail?: string;
  founderSms?: string | null;
  env?: NodeJS.ProcessEnv;
}): Promise<{
  assessment: BackupReliabilityAssessment;
  dispatched: boolean;
  channels: string[];
  skippedHistoricalUncertain: number;
  dedupeKey?: string;
}> {
  const env = input?.env ?? process.env;
  const now = input?.now ?? new Date();
  const assessment = assessBackupReliability({
    uploadEnabled: offServerUploadEnabled(env),
    lastRunStatus: input?.lastRunStatus,
    lastError: input?.lastError,
    lastIndependentlyVerifiedAt: INDEPENDENTLY_VERIFIED_DEC9_V2_BACKUP.capturedAt,
    now,
  });
  const skippedHistoricalUncertain = (await historicalUncertainOutboxIds()).length;
  if (!assessment.notify || !assessment.kind || assessment.kind === "authorized_off_not_outage") {
    return { assessment, dispatched: false, channels: [], skippedHistoricalUncertain };
  }

  const kind = assessment.kind;
  const dedupeKey = backupReliabilityDedupeKey(kind, now, INDEPENDENTLY_VERIFIED_DEC9_V2_BACKUP.objectKey);
  await ensureBackupReliabilityTables();
  await ensureNotificationQueueTables();
  const db = await getDb();
  const existing = await db.get<{ id: string }>(
    "SELECT id FROM hq_backup_reliability_dispatch WHERE id = ?",
    dedupeKey,
  );
  if (existing) {
    return { assessment, dispatched: false, channels: [], skippedHistoricalUncertain, dedupeKey };
  }

  const copy = alertCopy(kind, assessment.reason);
  const channels: string[] = ["hq"];
  await enqueueNotification({
    type: "backup_reliability",
    title: copy.title,
    message: copy.body,
    priority: assessment.outage ? "high" : "normal",
    channel: "in_app",
    targetEmail: input?.founderEmail ?? getFounderEmail(),
    path: "/hq/security",
    payload: { eventId: dedupeKey, kind, outage: assessment.outage },
  });

  const paidChannels = backupReliabilityNotifyEnabled(env);
  const providers = input?.providers;
  if (paidChannels || providers) {
    const emailTo = input?.founderEmail ?? getFounderEmail();
    const smsTo = input?.founderSms ?? ((env.FOUNDER_PHONE || "").trim() || null);
    const send = async (payload: NotificationPayload): Promise<NotificationResult> => {
      if (payload.channel === "email" && providers?.email) return providers.email.send(payload);
      if (payload.channel === "sms" && providers?.sms) return providers.sms.send(payload);
      const { createNotificationService } = await import("@ifcdc/notifications");
      return createNotificationService({
        email: providers?.email,
        sms: providers?.sms,
      }).send(payload);
    };
    if (emailTo) {
      await send({
        channel: "email",
        to: emailTo,
        subject: copy.title,
        body: copy.body,
        metadata: { emailCategory: "system_alert", eventId: dedupeKey },
      });
      channels.push("email");
    }
    if (smsTo) {
      await send({
        channel: "sms",
        to: smsTo,
        body: copy.body.slice(0, 280),
        metadata: { eventId: dedupeKey },
      });
      channels.push("sms");
    }
  }

  await db.run(
    "INSERT INTO hq_backup_reliability_dispatch (id, kind, channels, created_at) VALUES (?, ?, ?, ?)",
    dedupeKey,
    kind,
    channels.join(","),
    now.toISOString(),
  );

  return { assessment, dispatched: true, channels, skippedHistoricalUncertain, dedupeKey };
}
