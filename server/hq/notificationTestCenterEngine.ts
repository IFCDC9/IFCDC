/**
 * Founder-only HQ Notification Test Center.
 * Sends TEST-labeled messages through existing HQ Postmark / Twilio / in-app queue.
 * Independent of the engineering runner and of USPTO TSDR/ODP probes.
 * Never writes hq_ip_deadline_alerts or other production trademark alert markers.
 */
import crypto from "node:crypto";
import { getDb } from "../db";
import {
  enqueueNotification,
  getNotificationQueueRow,
  isFounderTargetedTestQueueRow,
  listHqQueueInboxForViewer,
} from "./notificationQueue";
import { sendHqNotification, sendFounderSecuritySms } from "../lib/notifications";
import { readPostmarkServerToken } from "../lib/transactionalEmail";
import { getFounderEmail, getLoadedFounderCandidatePhones } from "./auraFounderTrustEngine";
import {
  IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED,
  IFCDC_NOA_DATE_CONFIRMED,
  IFCDC_TRADEMARK_SERIAL,
  IFCDC_WORD_MARK,
} from "../../shared/ifcdcIntellectualProperty";

export const NOTIFICATION_TEST_LABEL = "TEST — IFCDC HQ";
export const NOTIFICATION_TEST_COOLDOWN_MS = 60_000;
export const CHANNEL_RESERVATION_TTL_MS = 120_000;
export type NotificationTestChannel = "email" | "sms" | "in_app" | "push";
export type NotificationTestStatus =
  | "not_configured"
  | "unverified"
  | "queued"
  | "available_in_founder_inbox"
  | "provider_accepted"
  | "delivered"
  | "read"
  | "failed"
  | "unsupported";

const CHANNELS: NotificationTestChannel[] = ["email", "sms", "in_app", "push"];

export type NotificationTestDelivery = {
  id: string;
  runId: string;
  channel: NotificationTestChannel;
  status: NotificationTestStatus;
  provider: string | null;
  providerMessageId: string | null;
  providerStatus: string | null;
  receipt: Record<string, unknown> | null;
  error: string | null;
  skippedReason: "cooldown" | "in_flight" | "idempotent" | null;
  refreshError: string | null;
  requestedAt: string;
  completedAt: string | null;
};

export type NotificationTestEmailSend = {
  success: boolean;
  messageId?: string;
  provider?: string;
  providerStatus?: string | number;
  fallbackUsed?: boolean;
  error?: string;
  providerResponse?: Record<string, unknown>;
};

export type NotificationTestSmsSend = {
  success: boolean;
  messageId?: string;
  providerStatus?: string | number;
  error?: string;
  providerResponse?: Record<string, unknown>;
};

export type NotificationTestReceipt = {
  status?: string;
  providerStatus?: string;
  events?: unknown;
  [key: string]: unknown;
};

type EmailSender = (input: { to: string; subject: string; body: string }) => Promise<NotificationTestEmailSend>;
type SmsSender = (input: { to: string; body: string }) => Promise<NotificationTestSmsSend>;
type ReceiptFetcher = (messageId: string) => Promise<NotificationTestReceipt>;

let emailSender: EmailSender | null = null;
let smsSender: SmsSender | null = null;
let postmarkReceiptFetcher: ReceiptFetcher | null = null;
let twilioReceiptFetcher: ReceiptFetcher | null = null;
const lastProviderAttempt = new Map<NotificationTestChannel, number>();
let reservationChain: Promise<unknown> = Promise.resolve();

export function setNotificationTestSenders(opts: { email?: EmailSender | null; sms?: SmsSender | null }): void {
  if (opts.email !== undefined) emailSender = opts.email;
  if (opts.sms !== undefined) smsSender = opts.sms;
}

export function setNotificationTestReceiptFetchers(opts: {
  postmark?: ReceiptFetcher | null;
  twilio?: ReceiptFetcher | null;
}): void {
  if (opts.postmark !== undefined) postmarkReceiptFetcher = opts.postmark;
  if (opts.twilio !== undefined) twilioReceiptFetcher = opts.twilio;
}

export async function resetNotificationTestCenterGuards(): Promise<void> {
  lastProviderAttempt.clear();
  const db = await getDb();
  await db.exec("DELETE FROM notification_test_channel_reservations").catch(() => undefined);
}

export function isNotificationStatusInquiry(command: string): boolean {
  const c = command.trim();
  if (!c) return false;
  if (isHqNotificationTestAllIntent(c) && hasExplicitConfirmToken(c)) return false;
  if (/\b(did|does|has|have|was|were)\b[\s\S]{0,48}\b(send|sent|go out|go through|deliver(?:ed)?)\b/i.test(c)) return true;
  if (/\b(what is|what's|whats|check|show|get|read|tell me)\b[\s\S]{0,48}\b(notification|delivery|test)\b[\s\S]{0,32}\b(status|history|inbox|result)/i.test(c)) return true;
  if (/\b(notification|delivery) status\b/i.test(c) && !/\b(test all|refresh)\b/i.test(c)) return true;
  return false;
}

export function isHqNotificationTestCommand(command: string): boolean {
  const c = command.trim();
  if (!c) return false;
  const mentionsNotif = /\b(notifications?|postmark|twilio|in-app|trademark (?:deadline )?alerts?)\b/i.test(c);
  const wantsTest = /\b(test|verify delivery|probe delivery|refresh(?: delivery)? status|delivery status)\b/i.test(c);
  if (mentionsNotif && wantsTest) return true;
  if (isNotificationStatusInquiry(c) && (mentionsNotif || /\bdid (it|you|we) (already )?send\b/i.test(c))) return true;
  if (mentionsNotif && isNegativeOrHypotheticalNotificationCommand(c)) return true;
  if (/^\s*(don'?t send|do not send|do not test|would you send|if I confirmed)\b/i.test(c)) return true;
  return false;
}

/** Hard negatives / hypotheticals — never send, even if confirm: true appears in the same sentence. */
export function isNegativeOrHypotheticalNotificationCommand(command: string): boolean {
  const c = command.trim();
  if (/\b(don'?t|do not|never|without)\b[\s\S]{0,48}\b(send|test|notify|email|sms|in-app)\b/i.test(c)) return true;
  if (/^\s*(don'?t send|do not send|do not test)\b/i.test(c)) return true;
  if (/\b(what would happen|what happens if|hypothetic)\b/i.test(c)) return true;
  if (/\bif I\b[\s\S]{0,80}\bconfirm/i.test(c)) return true;
  if (/\b(if I|if we|if you)\b[\s\S]{0,80}\b(send|test|notify)\b/i.test(c)) return true;
  if (/\b(explain|how (?:do|would|does)|informational)\b/i.test(c) && /\b(notification|test)\b/i.test(c)) return true;
  return false;
}

/** Polite wrappers must not strip Founder confirm: true. Without confirm they do not authorize a send. */
export function isAskingPoliteNotificationCommand(command: string): boolean {
  return /\b(could you|would you|can you|should I)\b/i.test(command.trim());
}

export function isHqNotificationTestAllIntent(command: string): boolean {
  return /\btest all\b/i.test(command) || /\ball notifications\b/i.test(command);
}

function hasExplicitConfirmToken(command: string): boolean {
  return /\bconfirm\s*[:=]\s*true\b/i.test(command);
}

export function hasExplicitHqNotificationTestConfirm(command: string, bodyFlag?: boolean): boolean {
  if (isNegativeOrHypotheticalNotificationCommand(command)) return false;
  if (isNotificationStatusInquiry(command)) return false;
  if (bodyFlag === true) return true;
  return hasExplicitConfirmToken(command);
}

function hasExplicitSingleChannelSendIntent(command: string): boolean {
  if (isNegativeOrHypotheticalNotificationCommand(command) || isNotificationStatusInquiry(command)) return false;
  return /\b(test|send|verify delivery|probe delivery)\b/i.test(command);
}

export function parseHqNotificationTestCommand(command: string): {
  mode: "status" | "channel" | "all" | "refresh" | "rejected";
  channel?: NotificationTestChannel;
  confirm: boolean;
  execute: boolean;
  deliveryId?: string;
  rejectReason?: string;
} {
  const confirm = hasExplicitHqNotificationTestConfirm(command);
  if (isNegativeOrHypotheticalNotificationCommand(command)) {
    return {
      mode: "rejected",
      confirm: false,
      execute: false,
      rejectReason: "No notification test was sent (rejected: do-not-send or hypothetical).",
    };
  }
  if (isNotificationStatusInquiry(command)) {
    return { mode: "status", confirm: false, execute: false };
  }
  if (isAskingPoliteNotificationCommand(command) && !confirm) {
    return {
      mode: "rejected",
      confirm: false,
      execute: false,
      rejectReason:
        "No notification test was sent. Asking whether AURA could send is not authorization. Test All requires an imperative command with confirm: true.",
    };
  }
  const uuid = command.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i)?.[0];
  if (/\brefresh\b/i.test(command) && /\b(delivery|status|receipt)\b/i.test(command)) {
    return { mode: "refresh", confirm: false, execute: true, deliveryId: uuid };
  }
  if (isHqNotificationTestAllIntent(command) || /\btrademark\b/i.test(command)) {
    return { mode: "all", confirm, execute: true };
  }
  if (hasExplicitSingleChannelSendIntent(command)) {
    if (/\bpush\b/i.test(command)) return { mode: "channel", channel: "push", confirm, execute: true };
    if (/\bsms\b|\btext\b/i.test(command)) return { mode: "channel", channel: "sms", confirm, execute: true };
    if (/\bin[-\s]?app\b/i.test(command)) return { mode: "channel", channel: "in_app", confirm, execute: true };
    if (/\bemail\b/i.test(command)) return { mode: "channel", channel: "email", confirm, execute: true };
  }
  return { mode: "status", confirm: false, execute: false };
}

function nowIso(): string {
  return new Date().toISOString();
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "[redacted]";
  const keep = local.slice(0, 1);
  return `${keep}•••@${domain}`;
}

function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  if (phone.length < 6) return "••••";
  return `${phone.slice(0, 2)}••••${phone.slice(-4)}`;
}

function postmarkConfigured(): boolean {
  return Boolean(readPostmarkServerToken());
}

function twilioConfigured(): boolean {
  const sid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  const from = (
    process.env.TWILIO_PHONE_NUMBER
    || process.env.HQ_PHONE_NUMBER
    || process.env.TWILIO_SMS_FROM
    || process.env.TWILIO_FROM_NUMBER
    || process.env.TWILIO_MESSAGING_SERVICE_SID
    || ""
  ).trim();
  return Boolean(sid && token && from);
}

function configurationLabel(configured: boolean): "Configured" | "Not Configured" {
  return configured ? "Configured" : "Not Configured";
}

function mapTwilioStatus(raw: string | number | undefined, success: boolean, messageId?: string): NotificationTestStatus {
  const s = String(raw || "").toLowerCase();
  if (s === "delivered") return "delivered";
  if (s === "failed" || s === "undelivered" || s === "canceled") return "failed";
  if (success && messageId) {
    if (s === "queued" || s === "accepted") return "queued";
    return "provider_accepted";
  }
  if (!success) return "failed";
  return "unverified";
}

function mapReceiptStatus(channel: NotificationTestChannel, raw: string | undefined): NotificationTestStatus | null {
  const s = String(raw || "").toLowerCase().replace(/\s+/g, "_");
  if (!s) return null;
  if (s === "delivered") return "delivered";
  if (s === "read" || s === "opened") return "read";
  if (s === "available_in_founder_inbox") return "available_in_founder_inbox";
  if (s === "queued" || s === "accepted" || s === "pending") return channel === "in_app" ? "queued" : "queued";
  if (s === "failed" || s === "undelivered" || s === "bounced" || s === "canceled") return "failed";
  if (s === "sent" || s === "processed") return "provider_accepted";
  return "unverified";
}

export type ProviderReceiptParse = {
  knownShape: boolean;
  status: NotificationTestStatus;
  providerStatus: string | null;
  providerMessageId: string | null;
  dateSent: string | null;
  errorCode: string | number | null;
  events: unknown;
};

function unknownReceiptParse(): ProviderReceiptParse {
  return {
    knownShape: false,
    status: "unverified",
    providerStatus: null,
    providerMessageId: null,
    dateSent: null,
    errorCode: null,
    events: null,
  };
}

function eventType(event: unknown): string {
  if (!event || typeof event !== "object") return "";
  const type = (event as Record<string, unknown>).Type ?? (event as Record<string, unknown>).type;
  return typeof type === "string" ? type.toLowerCase() : "";
}

/** Postmark GetOutboundMessageDetails / MessageEvents — never treat Status "Sent" as delivered. */
export function parsePostmarkOutboundReceipt(payload: unknown): ProviderReceiptParse {
  if (!payload || typeof payload !== "object") return unknownReceiptParse();
  const body = payload as Record<string, unknown>;
  const messageId = body.MessageID ?? body.MessageId ?? body.messageId;
  const events = Array.isArray(body.MessageEvents)
    ? body.MessageEvents
    : Array.isArray(body.messageEvents)
      ? body.messageEvents
      : null;
  const rawStatus = body.Status ?? body.status;
  const knownShape = typeof messageId === "string" && messageId.length > 0 && (events != null || typeof rawStatus === "string");
  if (!knownShape) return unknownReceiptParse();
  const types = (events || []).map(eventType);
  if (types.some((type) => type.includes("bounce") || type === "smtpapierror")) {
    return {
      knownShape: true,
      status: "failed",
      providerStatus: types.find((type) => type.includes("bounce") || type === "smtpapierror") || String(rawStatus || "bounced"),
      providerMessageId: String(messageId),
      dateSent: typeof body.ReceivedAt === "string" ? body.ReceivedAt : null,
      errorCode: null,
      events,
    };
  }
  if (types.includes("delivered")) {
    return {
      knownShape: true,
      status: "delivered",
      providerStatus: "Delivered",
      providerMessageId: String(messageId),
      dateSent: typeof body.ReceivedAt === "string" ? body.ReceivedAt : null,
      errorCode: null,
      events,
    };
  }
  if (types.includes("opened")) {
    return {
      knownShape: true,
      status: "read",
      providerStatus: "Opened",
      providerMessageId: String(messageId),
      dateSent: typeof body.ReceivedAt === "string" ? body.ReceivedAt : null,
      errorCode: null,
      events,
    };
  }
  const mapped = mapReceiptStatus("email", typeof rawStatus === "string" ? rawStatus : undefined) || "unverified";
  const honest = mapped === "delivered" || mapped === "read" ? "unverified" : mapped;
  return {
    knownShape: true,
    status: honest,
    providerStatus: typeof rawStatus === "string" ? rawStatus : null,
    providerMessageId: String(messageId),
    dateSent: typeof body.ReceivedAt === "string" ? body.ReceivedAt : null,
    errorCode: null,
    events,
  };
}

function twilioField(body: Record<string, unknown>, camel: string, snake: string): unknown {
  return body[camel] ?? body[snake] ?? body[camel[0].toUpperCase() + camel.slice(1)];
}

/** Twilio Message resource — status, sid, dateSent, errorCode. Unknown shapes stay unverified. */
export function parseTwilioMessageReceipt(payload: unknown): ProviderReceiptParse {
  if (!payload || typeof payload !== "object") return unknownReceiptParse();
  const body = payload as Record<string, unknown>;
  const sid = twilioField(body, "sid", "Sid");
  const status = twilioField(body, "status", "Status");
  const dateSent = twilioField(body, "dateSent", "date_sent");
  const errorCode = twilioField(body, "errorCode", "error_code");
  const sidOk = typeof sid === "string" && /^(SM|MM|MG|[A-Z]{2})[0-9a-fA-F]{8,}/.test(sid);
  const statusOk = typeof status === "string" && status.trim().length > 0;
  if (!sidOk || !statusOk) return unknownReceiptParse();
  const mapped = mapTwilioStatus(status, true, String(sid));
  const failedByError = errorCode != null && errorCode !== "" && errorCode !== 0 && errorCode !== "0"
    && mapped !== "delivered";
  return {
    knownShape: true,
    status: failedByError ? "failed" : mapped,
    providerStatus: String(status),
    providerMessageId: String(sid),
    dateSent: dateSent == null ? null : String(dateSent),
    errorCode: errorCode == null ? null : (errorCode as string | number),
    events: null,
  };
}

async function ensureTables(): Promise<void> {
  const db = await getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS notification_test_runs (
      id TEXT PRIMARY KEY,
      actor_email TEXT NOT NULL,
      mode TEXT NOT NULL,
      confirm INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_test_runs_idempotency
      ON notification_test_runs(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS notification_test_deliveries (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      provider TEXT,
      provider_message_id TEXT,
      provider_status TEXT,
      receipt_json TEXT,
      error TEXT,
      skipped_reason TEXT,
      refresh_error TEXT,
      requested_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_notification_test_deliveries_channel
      ON notification_test_deliveries(channel, requested_at DESC);
    CREATE TABLE IF NOT EXISTS notification_test_channel_reservations (
      channel TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      acquired_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_test_dispatch_log (
      id TEXT PRIMARY KEY,
      phase TEXT NOT NULL,
      command TEXT NOT NULL,
      actor_email TEXT NOT NULL,
      action_id TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL
    );
  `);
  await db.exec("ALTER TABLE notification_test_deliveries ADD COLUMN refresh_error TEXT").catch(() => undefined);
}

function rowToDelivery(row: Record<string, unknown>): NotificationTestDelivery {
  let receipt: Record<string, unknown> | null = null;
  try {
    receipt = row.receipt_json ? JSON.parse(String(row.receipt_json)) : null;
  } catch {
    receipt = null;
  }
  return {
    id: String(row.id),
    runId: String(row.run_id),
    channel: String(row.channel) as NotificationTestChannel,
    status: String(row.status) as NotificationTestStatus,
    provider: row.provider ? String(row.provider) : null,
    providerMessageId: row.provider_message_id ? String(row.provider_message_id) : null,
    providerStatus: row.provider_status != null ? String(row.provider_status) : null,
    receipt,
    error: row.error ? String(row.error) : null,
    skippedReason: (row.skipped_reason as NotificationTestDelivery["skippedReason"]) || null,
    refreshError: row.refresh_error ? String(row.refresh_error) : null,
    requestedAt: String(row.requested_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

export async function readTrademarkDeadlineVerification(): Promise<{
  mark: string;
  serial: string;
  publicMark: string;
  confirmedNoaDate: string;
  calculatedDue: string;
  storedDueAt: string | null;
  storedDueAtAuthority: string;
  noaVerificationMethod: string;
  noaVerificationLabel: string;
  dueMatchesCalculatedApril2027: boolean;
  alertWindows: number[];
  daysUntilDue: number | null;
  windowStatus: Array<{ windowDays: number; entered: boolean; label: string }>;
  tsdrRequired: false;
  note: string;
}> {
  const { getIntellectualPropertyDashboard } = await import("./intellectualPropertyEngine");
  const dash = await getIntellectualPropertyDashboard();
  const sou = dash.souDeadline;
  const storedDueAt = sou?.dueAt ?? null;
  const dueMs = storedDueAt ? Date.parse(`${storedDueAt}T00:00:00Z`) : NaN;
  const daysUntilDue = Number.isFinite(dueMs) ? Math.ceil((dueMs - Date.now()) / 86_400_000) : null;
  const windows = Array.isArray(sou?.alertWindows) ? sou.alertWindows : [30, 14, 7];
  return {
    mark: IFCDC_WORD_MARK,
    serial: IFCDC_TRADEMARK_SERIAL,
    publicMark: `${IFCDC_WORD_MARK}℠`,
    confirmedNoaDate: sou?.noticeOfAllowanceDate || IFCDC_NOA_DATE_CONFIRMED,
    calculatedDue: sou?.initialCalculatedDue || IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED,
    storedDueAt,
    storedDueAtAuthority: sou?.dueAtAuthority || "unverified",
    noaVerificationMethod: sou?.noaVerificationMethod || "unverified",
    noaVerificationLabel: sou?.noaVerificationLabel || "NOA unverified",
    dueMatchesCalculatedApril2027: storedDueAt === IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED,
    alertWindows: windows,
    daysUntilDue,
    windowStatus: windows.map((windowDays) => ({
      windowDays,
      entered: daysUntilDue != null && daysUntilDue <= windowDays,
      label: `${windowDays}-day window ${daysUntilDue != null && daysUntilDue <= windowDays ? "entered (calculated)" : "not yet (calculated)"}`,
    })),
    tsdrRequired: false,
    note:
      "Deadline display is read-only from the IP engine (Founder-confirmed NOA / calculated TMEP 1108.01). Notification tests do not call TSDR or ODP and do not write hq_ip_deadline_alerts.",
  };
}

export function channelMatrix(): Array<{
  channel: NotificationTestChannel;
  supported: boolean;
  configured: boolean;
  configurationLabel: "Configured" | "Not Configured" | "Unsupported" | "Unverified";
  provider: string;
  honestLabel: string;
}> {
  return [
    {
      channel: "email",
      supported: true,
      configured: postmarkConfigured(),
      configurationLabel: configurationLabel(postmarkConfigured()),
      provider: "postmark",
      honestLabel: postmarkConfigured()
        ? "Postmark Configured — provider accepted is not delivered"
        : "Not Configured",
    },
    {
      channel: "sms",
      supported: true,
      configured: twilioConfigured(),
      configurationLabel: configurationLabel(twilioConfigured()),
      provider: "twilio",
      honestLabel: twilioConfigured()
        ? "Twilio Configured — queued/accepted is not delivered"
        : "Not Configured",
    },
    {
      channel: "in_app",
      supported: true,
      configured: true,
      configurationLabel: "Configured",
      provider: "hq_sqlite",
      honestLabel: "HQ in-app: queued, available in Founder inbox, delivered, and read are distinct",
    },
    {
      channel: "push",
      supported: false,
      configured: false,
      configurationLabel: "Unsupported",
      provider: "none",
      honestLabel: "Unsupported — HQ has no mobile push provider",
    },
  ];
}

export async function getNotificationTestCenter(opts?: { limit?: number }) {
  await ensureTables();
  await recoverInterruptedChannelReservations();
  const db = await getDb();
  const limit = Math.min(Math.max(opts?.limit ?? 40, 1), 100);
  const rows = await db.all(
    `SELECT * FROM notification_test_deliveries ORDER BY requested_at DESC LIMIT ?`,
    limit,
  );
  const founderEmail = getFounderEmail();
  const founderPhone = getLoadedFounderCandidatePhones()[0] || null;
  return {
    label: NOTIFICATION_TEST_LABEL,
    publicMark: `${IFCDC_WORD_MARK}℠`,
    serial: IFCDC_TRADEMARK_SERIAL,
    runnerIndependent: true,
    tsdrRequired: false,
    destinations: {
      email: maskEmail(founderEmail),
      sms: maskPhone(founderPhone),
      inApp: "Founder HQ notification queue",
      push: null,
    },
    channels: channelMatrix(),
    trademarkDeadline: await readTrademarkDeadlineVerification(),
    recent: (rows as Record<string, unknown>[]).map(rowToDelivery),
  };
}

async function loadIdempotentRun(key: string | null): Promise<{ runId: string; deliveries: NotificationTestDelivery[] } | null> {
  if (!key) return null;
  const db = await getDb();
  const run = await db.get<{ id: string }>("SELECT id FROM notification_test_runs WHERE idempotency_key = ?", key);
  if (!run) return null;
  const rows = await db.all("SELECT * FROM notification_test_deliveries WHERE run_id = ? ORDER BY requested_at ASC", run.id);
  return { runId: run.id, deliveries: (rows as Record<string, unknown>[]).map(rowToDelivery) };
}

async function insertRun(opts: {
  actorEmail: string;
  mode: string;
  confirm: boolean;
  idempotencyKey: string | null;
}): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  await db.run(
    `INSERT INTO notification_test_runs (id, actor_email, mode, confirm, idempotency_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    opts.actorEmail,
    opts.mode,
    opts.confirm ? 1 : 0,
    opts.idempotencyKey,
    nowIso(),
  );
  return id;
}

async function persistDelivery(row: {
  id: string;
  runId: string;
  channel: NotificationTestChannel;
  status: NotificationTestStatus;
  provider: string | null;
  providerMessageId: string | null;
  providerStatus: string | null;
  receipt: Record<string, unknown> | null;
  error: string | null;
    skippedReason: NotificationTestDelivery["skippedReason"];
  refreshError?: string | null;
  requestedAt: string;
  completedAt: string | null;
}): Promise<NotificationTestDelivery> {
  const db = await getDb();
  await db.run(
    `INSERT INTO notification_test_deliveries
      (id, run_id, channel, status, provider, provider_message_id, provider_status, receipt_json, error, skipped_reason, refresh_error, requested_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.runId,
    row.channel,
    row.status,
    row.provider,
    row.providerMessageId,
    row.providerStatus,
    row.receipt ? JSON.stringify(row.receipt) : null,
    row.error,
    row.skippedReason,
    row.refreshError ?? null,
    row.requestedAt,
    row.completedAt,
  );
  return {
    id: row.id,
    runId: row.runId,
    channel: row.channel,
    status: row.status,
    provider: row.provider,
    providerMessageId: row.providerMessageId,
    providerStatus: row.providerStatus,
    receipt: row.receipt,
    error: row.error,
    skippedReason: row.skippedReason,
    refreshError: row.refreshError ?? null,
    requestedAt: row.requestedAt,
    completedAt: row.completedAt,
  };
}

async function updateDelivery(id: string, patch: Partial<{
  status: NotificationTestStatus;
  provider: string | null;
  providerMessageId: string | null;
  providerStatus: string | null;
  receipt: Record<string, unknown> | null;
  error: string | null;
  skippedReason: NotificationTestDelivery["skippedReason"];
  refreshError: string | null;
  completedAt: string | null;
}>): Promise<NotificationTestDelivery> {
  const db = await getDb();
  const existing = await db.get("SELECT * FROM notification_test_deliveries WHERE id = ?", id);
  if (!existing) throw new Error("Notification test delivery was not found.");
  const current = rowToDelivery(existing as Record<string, unknown>);
  const next: NotificationTestDelivery = {
    ...current,
    status: patch.status ?? current.status,
    provider: patch.provider !== undefined ? patch.provider : current.provider,
    providerMessageId: patch.providerMessageId !== undefined ? patch.providerMessageId : current.providerMessageId,
    providerStatus: patch.providerStatus !== undefined ? patch.providerStatus : current.providerStatus,
    receipt: patch.receipt !== undefined ? patch.receipt : current.receipt,
    error: patch.error !== undefined ? patch.error : current.error,
    skippedReason: patch.skippedReason !== undefined ? patch.skippedReason : current.skippedReason,
    refreshError: patch.refreshError !== undefined ? patch.refreshError : current.refreshError,
    completedAt: patch.completedAt !== undefined ? patch.completedAt : current.completedAt,
  };
  await db.run(
    `UPDATE notification_test_deliveries
     SET status = ?, provider = ?, provider_message_id = ?, provider_status = ?, receipt_json = ?, error = ?, skipped_reason = ?, refresh_error = ?, completed_at = ?
     WHERE id = ?`,
    next.status,
    next.provider,
    next.providerMessageId,
    next.providerStatus,
    next.receipt ? JSON.stringify(next.receipt) : null,
    next.error,
    next.skippedReason,
    next.refreshError,
    next.completedAt,
    id,
  );
  return next;
}

function testCopy(channel: NotificationTestChannel, deadline: Awaited<ReturnType<typeof readTrademarkDeadlineVerification>>): {
  subject: string;
  body: string;
} {
  const subject = `${NOTIFICATION_TEST_LABEL} — ${channel} — ${IFCDC_WORD_MARK}℠ serial ${IFCDC_TRADEMARK_SERIAL}`;
  const body = [
    NOTIFICATION_TEST_LABEL,
    `This is a Founder-authorized HQ notification test. It is not a USPTO filing, payment, or live trademark alert.`,
    `Public mark: ${IFCDC_WORD_MARK}℠. Application serial ${IFCDC_TRADEMARK_SERIAL} is not a registration number.`,
    `Confirmed NOA (Founder/IP engine, read-only): ${deadline.confirmedNoaDate} (${deadline.noaVerificationMethod}).`,
    `Calculated SOU/extension due (TMEP 1108.01): ${deadline.calculatedDue}. Stored due ${deadline.storedDueAt || "unverified"} (${deadline.storedDueAtAuthority}).`,
    `Alert windows: ${deadline.alertWindows.join("/")} days before the calculated due date.`,
    `TSDR was not called for this test.`,
  ].join("\n");
  return { subject, body };
}

async function lastChannelAttemptAt(channel: NotificationTestChannel): Promise<number> {
  const memory = lastProviderAttempt.get(channel) || 0;
  const db = await getDb();
  const row = await db.get<{ requested_at: string }>(
    `SELECT requested_at FROM notification_test_deliveries
     WHERE channel = ? AND skipped_reason IS NULL
     ORDER BY requested_at DESC LIMIT 1`,
    channel,
  );
  const persisted = row?.requested_at ? Date.parse(row.requested_at) : 0;
  return Math.max(memory, Number.isFinite(persisted) ? persisted : 0);
}

function withReservationTx<T>(fn: () => Promise<T>): Promise<T> {
  const run = reservationChain.then(fn, fn);
  reservationChain = run.then(() => undefined, () => undefined);
  return run;
}

async function tryAcquireChannelReservation(channel: NotificationTestChannel, deliveryId: string, runId: string): Promise<boolean> {
  await ensureTables();
  await recoverInterruptedChannelReservations();
  return withReservationTx(async () => {
    const db = await getDb();
    await db.exec("BEGIN IMMEDIATE");
    try {
      const result = await db.run(
        `INSERT OR IGNORE INTO notification_test_channel_reservations (channel, delivery_id, run_id, acquired_at)
         VALUES (?, ?, ?, ?)`,
        channel,
        deliveryId,
        runId,
        nowIso(),
      );
      const acquired = Number(result.changes || 0) > 0;
      await db.exec("COMMIT");
      return acquired;
    } catch (error) {
      try {
        await db.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw error;
    }
  });
}

async function releaseChannelReservation(channel: NotificationTestChannel, deliveryId: string): Promise<void> {
  const db = await getDb();
  await db.run(
    "DELETE FROM notification_test_channel_reservations WHERE channel = ? AND delivery_id = ?",
    channel,
    deliveryId,
  );
}

export async function recoverInterruptedChannelReservations(opts?: { now?: number }): Promise<{
  released: number;
  resent: false;
  deliveryIds: string[];
}> {
  await ensureTables();
  const now = opts?.now ?? Date.now();
  const db = await getDb();
  const rows = await db.all("SELECT * FROM notification_test_channel_reservations").catch(() => []);
  const deliveryIds: string[] = [];
  for (const raw of rows as Record<string, unknown>[]) {
    const channel = String(raw.channel) as NotificationTestChannel;
    const deliveryId = String(raw.delivery_id);
    const acquiredAt = Date.parse(String(raw.acquired_at || ""));
    const expired = !Number.isFinite(acquiredAt) || now - acquiredAt >= CHANNEL_RESERVATION_TTL_MS;
    const deliveryRow = await db.get("SELECT * FROM notification_test_deliveries WHERE id = ?", deliveryId);
    const delivery = deliveryRow ? rowToDelivery(deliveryRow as Record<string, unknown>) : null;
    const incomplete = !delivery || !delivery.completedAt;
    if (!expired && incomplete) continue;
    await db.run(
      "DELETE FROM notification_test_channel_reservations WHERE channel = ? AND delivery_id = ?",
      channel,
      deliveryId,
    );
    deliveryIds.push(deliveryId);
    if (delivery && incomplete) {
      await updateDelivery(deliveryId, {
        status: delivery.status === "delivered" || delivery.status === "read" ? delivery.status : "unverified",
        error: "Channel reservation expired after an interrupted send. The reservation was released without automatically resending. Founder may retry explicitly.",
        completedAt: nowIso(),
      });
    }
  }
  return { released: deliveryIds.length, resent: false, deliveryIds };
}

export async function listNotificationTestHistory(opts?: { limit?: number }) {
  const center = await getNotificationTestCenter(opts);
  return {
    publicMark: center.publicMark,
    serial: center.serial,
    recent: center.recent,
  };
}

export async function listNotificationTestInbox() {
  await recoverInterruptedChannelReservations();
  const founderEmail = getFounderEmail();
  const rows = await listHqQueueInboxForViewer({ email: founderEmail, isFounder: true });
  const inbox = rows.filter((row) => isFounderTargetedTestQueueRow(row)).map((row) => ({
    id: String(row.id),
    title: String(row.title || ""),
    status: String(row.status || ""),
    targetEmail: String(row.target_email || ""),
    createdAt: String(row.created_at || ""),
  }));
  return {
    recipient: maskEmail(founderEmail),
    inbox,
  };
}

function mapInAppQueueStatus(row: Record<string, unknown> | null, inFounderInbox: boolean): NotificationTestStatus {
  if (!row) return "queued";
  if (row.read_at || String(row.status) === "read") return "read";
  if (row.delivered_at || String(row.status) === "delivered") return "delivered";
  if (inFounderInbox) return "available_in_founder_inbox";
  return "queued";
}

async function describeInAppPresence(queueId: string): Promise<{
  status: NotificationTestStatus;
  inFounderInbox: boolean;
  inStaffInbox: boolean;
  queueRow: Record<string, unknown> | null;
}> {
  const founderEmail = getFounderEmail();
  const queueRow = await getNotificationQueueRow(queueId);
  const founderInbox = await listHqQueueInboxForViewer({ email: founderEmail, isFounder: true });
  const staffInbox = await listHqQueueInboxForViewer({ email: "staff@example.test", isFounder: false });
  const inFounderInbox = founderInbox.some((n) => String(n.id) === queueId);
  const inStaffInbox = staffInbox.some((n) => String(n.id) === queueId);
  return {
    status: mapInAppQueueStatus(queueRow, inFounderInbox),
    inFounderInbox,
    inStaffInbox,
    queueRow,
  };
}

async function runChannel(
  channel: NotificationTestChannel,
  runId: string,
  _actorEmail: string,
  deadline: Awaited<ReturnType<typeof readTrademarkDeadlineVerification>>,
): Promise<NotificationTestDelivery> {
  const requestedAt = nowIso();
  const id = crypto.randomUUID();
  const copy = testCopy(channel, deadline);

  if (channel === "push") {
    return persistDelivery({
      id,
      runId,
      channel,
      status: "unsupported",
      provider: "none",
      providerMessageId: null,
      providerStatus: null,
      receipt: { supported: false, reason: "HQ has no mobile push implementation" },
      error: "Mobile push is unsupported in HQ. No delivery was attempted.",
      skippedReason: null,
      requestedAt,
      completedAt: nowIso(),
    });
  }

  const reserved = await tryAcquireChannelReservation(channel, id, runId);
  if (!reserved) {
    return persistDelivery({
      id,
      runId,
      channel,
      status: "queued",
      provider: null,
      providerMessageId: null,
      providerStatus: null,
      receipt: { inFlight: true, reservation: "denied" },
      error: "Channel test already in flight. No additional provider request was sent.",
      skippedReason: "in_flight",
      requestedAt,
      completedAt: nowIso(),
    });
  }

  try {
    const lastAt = await lastChannelAttemptAt(channel);
    if (lastAt && Date.now() - lastAt < NOTIFICATION_TEST_COOLDOWN_MS) {
      return persistDelivery({
        id,
        runId,
        channel,
        status: "unverified",
        provider: null,
        providerMessageId: null,
        providerStatus: null,
        receipt: { cooldownMs: NOTIFICATION_TEST_COOLDOWN_MS, lastAttemptAt: new Date(lastAt).toISOString() },
        error: `Cooldown active (${NOTIFICATION_TEST_COOLDOWN_MS / 1000}s per channel). Provider was not called.`,
        skippedReason: "cooldown",
        requestedAt,
        completedAt: nowIso(),
      });
    }

    lastProviderAttempt.set(channel, Date.now());
    await persistDelivery({
      id,
      runId,
      channel,
      status: "queued",
      provider: channel === "email" ? "postmark" : channel === "sms" ? "twilio" : "hq_sqlite",
      providerMessageId: null,
      providerStatus: "queued",
      receipt: { queued: true },
      error: null,
      skippedReason: null,
      requestedAt,
      completedAt: null,
    });

    if (channel === "in_app") {
      const queueId = await enqueueNotification({
        type: "alert",
        title: copy.subject,
        message: copy.body,
        priority: "high",
        channel: "in_app",
        targetEmail: getFounderEmail(),
        path: "/hq/notifications",
        payload: { test: true, label: NOTIFICATION_TEST_LABEL, serial: IFCDC_TRADEMARK_SERIAL, recipient: "founder" },
      });
      const presence = await describeInAppPresence(queueId);
      return updateDelivery(id, {
        status: presence.status,
        provider: "hq_sqlite",
        providerMessageId: queueId,
        providerStatus: presence.status,
        receipt: {
          queueId,
          inbox: "hq_notification_queue",
          recipient: getFounderEmail(),
          inFounderInbox: presence.inFounderInbox,
          inStaffInbox: presence.inStaffInbox,
          queuedEqualsDelivered: false,
        },
        error: presence.inStaffInbox ? "Founder test leaked into a staff inbox listing." : null,
        completedAt: nowIso(),
      });
    }

    if (channel === "email") {
      if (!postmarkConfigured() && !emailSender) {
        return updateDelivery(id, {
          status: "not_configured",
          provider: "postmark",
          providerMessageId: null,
          providerStatus: "Not Configured",
          receipt: { configured: false, configurationLabel: "Not Configured" },
          error: "Postmark is not configured. No email was sent.",
          completedAt: nowIso(),
        });
      }
      const send = emailSender
        || (async (input) => {
          const result = await sendHqNotification({
            to: input.to,
            subject: input.subject,
            body: input.body,
            channel: "email",
            metadata: { emailCategory: "hq_operational", test: true },
          });
          return {
            success: result.success,
            messageId: result.messageId,
            provider: "postmark",
            providerStatus: (result as { providerStatus?: string | number }).providerStatus,
            fallbackUsed: (result as { fallbackUsed?: boolean }).fallbackUsed,
            error: result.error,
            providerResponse: (result as { providerResponse?: Record<string, unknown> }).providerResponse,
          };
        });
      const result = await send({
        to: getFounderEmail(),
        subject: copy.subject,
        body: copy.body,
      });
      const accepted = Boolean(result.success && result.messageId);
      return updateDelivery(id, {
        status: accepted ? "provider_accepted" : result.success ? "unverified" : "failed",
        provider: result.provider || "postmark",
        providerMessageId: result.messageId || null,
        providerStatus: result.providerStatus != null ? String(result.providerStatus) : accepted ? "accepted" : null,
        receipt: {
          fallbackUsed: Boolean(result.fallbackUsed),
          ...(result.providerResponse || {}),
          delivered: false,
          note: "Postmark/provider accepted is not a delivery receipt.",
        },
        error: accepted ? null : result.error || "Email provider did not accept the message.",
        completedAt: nowIso(),
      });
    }

    if (!twilioConfigured() && !smsSender) {
      return updateDelivery(id, {
        status: "not_configured",
        provider: "twilio",
        providerMessageId: null,
        providerStatus: "Not Configured",
        receipt: { configured: false, configurationLabel: "Not Configured" },
        error: "Twilio is not configured. No SMS was sent.",
        completedAt: nowIso(),
      });
    }
    const to = getLoadedFounderCandidatePhones()[0] || null;
    if (!to) {
      return updateDelivery(id, {
        status: "failed",
        provider: "twilio",
        providerMessageId: null,
        providerStatus: null,
        receipt: null,
        error: "Founder mobile number is not configured.",
        completedAt: nowIso(),
      });
    }
    const sendSms = smsSender || ((input) => sendFounderSecuritySms(input));
    const result = await sendSms({ to, body: `${NOTIFICATION_TEST_LABEL}: ${copy.body}`.slice(0, 400) });
    const status = mapTwilioStatus(result.providerStatus, result.success, result.messageId);
    return updateDelivery(id, {
      status,
      provider: "twilio",
      providerMessageId: result.messageId || null,
      providerStatus: result.providerStatus != null ? String(result.providerStatus) : null,
      receipt: {
        ...(result.providerResponse || {}),
        delivered: status === "delivered",
        note: "Twilio accepted/queued is not delivered unless status is delivered.",
      },
      error: status === "failed" ? result.error || "Twilio did not accept the message." : null,
      completedAt: nowIso(),
    });
  } catch (error) {
    const existing = await (await getDb()).get("SELECT id FROM notification_test_deliveries WHERE id = ?", id);
    const failed = {
      status: "failed" as const,
      provider: channel === "email" ? "postmark" : channel === "sms" ? "twilio" : "hq_sqlite",
      providerMessageId: null as string | null,
      providerStatus: null as string | null,
      receipt: null as Record<string, unknown> | null,
      error: error instanceof Error ? error.message : "Notification test failed",
      skippedReason: null as NotificationTestDelivery["skippedReason"],
      completedAt: nowIso(),
    };
    if (existing) return updateDelivery(id, failed);
    return persistDelivery({
      id,
      runId,
      channel,
      requestedAt,
      ...failed,
    });
  } finally {
    await releaseChannelReservation(channel, id);
  }
}

export async function runNotificationChannelTest(opts: {
  actorEmail: string;
  channel: NotificationTestChannel;
  confirm?: boolean;
  idempotencyKey?: string | null;
}): Promise<{
  ok: boolean;
  message: string;
  runId: string;
  deliveries: NotificationTestDelivery[];
  trademarkDeadline: Awaited<ReturnType<typeof readTrademarkDeadlineVerification>>;
  center: Awaited<ReturnType<typeof getNotificationTestCenter>>;
}> {
  await ensureTables();
  const idempotencyKey = opts.idempotencyKey?.trim() || null;
  const prior = await loadIdempotentRun(idempotencyKey);
  const deadline = await readTrademarkDeadlineVerification();
  if (prior) {
    return {
      ok: true,
      message: "Idempotent replay — no additional provider request.",
      runId: prior.runId,
      deliveries: prior.deliveries,
      trademarkDeadline: deadline,
      center: await getNotificationTestCenter(),
    };
  }
  const runId = await insertRun({
    actorEmail: opts.actorEmail,
    mode: opts.channel,
    confirm: Boolean(opts.confirm),
    idempotencyKey,
  });
  const delivery = await runChannel(opts.channel, runId, opts.actorEmail, deadline);
  return {
    ok: delivery.status !== "failed",
    message: summarizeDeliveries([delivery]),
    runId,
    deliveries: [delivery],
    trademarkDeadline: deadline,
    center: await getNotificationTestCenter(),
  };
}

export async function runNotificationTestAll(opts: {
  actorEmail: string;
  confirm: boolean;
  idempotencyKey?: string | null;
}): Promise<{
  ok: boolean;
  rejected?: boolean;
  message: string;
  runId: string | null;
  deliveries: NotificationTestDelivery[];
  trademarkDeadline: Awaited<ReturnType<typeof readTrademarkDeadlineVerification>>;
  center: Awaited<ReturnType<typeof getNotificationTestCenter>>;
}> {
  await ensureTables();
  const deadline = await readTrademarkDeadlineVerification();
  if (!opts.confirm) {
    return {
      ok: false,
      rejected: true,
      message: "Test All Notifications requires explicit Founder confirmation (confirm: true).",
      runId: null,
      deliveries: [],
      trademarkDeadline: deadline,
      center: await getNotificationTestCenter(),
    };
  }
  const idempotencyKey = opts.idempotencyKey?.trim() || null;
  const prior = await loadIdempotentRun(idempotencyKey);
  if (prior) {
    return {
      ok: true,
      message: "Idempotent replay — no additional provider request.",
      runId: prior.runId,
      deliveries: prior.deliveries,
      trademarkDeadline: deadline,
      center: await getNotificationTestCenter(),
    };
  }
  const runId = await insertRun({
    actorEmail: opts.actorEmail,
    mode: "all",
    confirm: true,
    idempotencyKey,
  });
  const deliveries: NotificationTestDelivery[] = [];
  for (const channel of CHANNELS) {
    deliveries.push(await runChannel(channel, runId, opts.actorEmail, deadline));
  }
  return {
    ok: deliveries.every((d) => d.status !== "failed"),
    message: summarizeDeliveries(deliveries),
    runId,
    deliveries,
    trademarkDeadline: deadline,
    center: await getNotificationTestCenter(),
  };
}

async function defaultPostmarkReceipt(messageId: string): Promise<NotificationTestReceipt> {
  const token = readPostmarkServerToken();
  if (!token) {
    return { error: "Postmark is not configured.", resent: false };
  }
  const res = await fetch(`https://api.postmarkapp.com/messages/outbound/${encodeURIComponent(messageId)}/details`, {
    method: "GET",
    headers: { Accept: "application/json", "X-Postmark-Server-Token": token },
    signal: AbortSignal.timeout(8_000),
  });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { ...data, resent: false };
}

async function defaultTwilioReceipt(messageId: string): Promise<NotificationTestReceipt> {
  const sid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  if (!sid || !token) {
    return { error: "Twilio is not configured.", resent: false };
  }
  const twilio = await import("twilio");
  const message = await twilio.default(sid, token).messages(messageId).fetch();
  return {
    sid: message.sid,
    status: message.status,
    date_sent: message.dateSent,
    dateSent: message.dateSent,
    error_code: message.errorCode,
    errorCode: message.errorCode,
    resent: false,
  };
}

function isVerifiedDeliveryStatus(status: NotificationTestStatus): boolean {
  return status === "delivered" || status === "read";
}

async function preserveVerifiedOnFailedRefresh(
  current: NotificationTestDelivery,
  refreshError: string,
): Promise<NotificationTestDelivery> {
  return updateDelivery(current.id, {
    refreshError,
    completedAt: current.completedAt || nowIso(),
  });
}

export async function refreshNotificationTestDelivery(opts: {
  actorEmail: string;
  deliveryId: string;
}): Promise<{
  ok: boolean;
  message: string;
  resent: false;
  delivery: NotificationTestDelivery | null;
  center: Awaited<ReturnType<typeof getNotificationTestCenter>>;
}> {
  await ensureTables();
  const db = await getDb();
  const row = await db.get("SELECT * FROM notification_test_deliveries WHERE id = ?", opts.deliveryId);
  if (!row) {
    return {
      ok: false,
      message: "Delivery record was not found. No provider request was sent.",
      resent: false,
      delivery: null,
      center: await getNotificationTestCenter(),
    };
  }
  const current = rowToDelivery(row as Record<string, unknown>);
  if (!current.providerMessageId) {
    const delivery = await updateDelivery(current.id, {
      status: "unsupported",
      receipt: { ...(current.receipt || {}), refresh: "unsupported", resent: false, reason: "No provider message id" },
      error: "Status refresh is unsupported without a provider message id. No resend was attempted.",
      completedAt: nowIso(),
    });
    return {
      ok: true,
      message: summarizeDeliveries([delivery]),
      resent: false,
      delivery,
      center: await getNotificationTestCenter(),
    };
  }

  if (current.channel === "push") {
    return {
      ok: true,
      message: "Push remains unsupported. No resend was attempted.",
      resent: false,
      delivery: current,
      center: await getNotificationTestCenter(),
    };
  }

  if (current.channel === "in_app") {
    const presence = await describeInAppPresence(current.providerMessageId);
    const delivery = await updateDelivery(current.id, {
      status: presence.status,
      providerStatus: presence.status,
      receipt: {
        ...(current.receipt || {}),
        ...presence.queueRow,
        inFounderInbox: presence.inFounderInbox,
        inStaffInbox: presence.inStaffInbox,
        resent: false,
        refresh: "in_app_queue",
      },
      error: presence.inStaffInbox ? "Founder test leaked into a staff inbox listing." : null,
      completedAt: nowIso(),
    });
    return {
      ok: true,
      message: summarizeDeliveries([delivery]),
      resent: false,
      delivery,
      center: await getNotificationTestCenter(),
    };
  }

  const fetcher = current.channel === "email"
    ? (postmarkReceiptFetcher || defaultPostmarkReceipt)
    : (twilioReceiptFetcher || defaultTwilioReceipt);
  let receipt: NotificationTestReceipt;
  try {
    receipt = await fetcher(current.providerMessageId);
  } catch (error) {
    const refreshError = error instanceof Error ? error.message : "Provider status refresh failed.";
    const delivery = isVerifiedDeliveryStatus(current.status)
      ? await preserveVerifiedOnFailedRefresh(current, refreshError)
      : await updateDelivery(current.id, {
        status: "unverified",
        refreshError,
        completedAt: nowIso(),
      });
    return {
      ok: false,
      message: summarizeDeliveries([delivery]),
      resent: false,
      delivery,
      center: await getNotificationTestCenter(),
    };
  }
  const parsed = current.channel === "email"
    ? parsePostmarkOutboundReceipt(receipt)
    : parseTwilioMessageReceipt(receipt);
  if (!parsed.knownShape || parsed.status === "unverified") {
    if (isVerifiedDeliveryStatus(current.status)) {
      const delivery = await preserveVerifiedOnFailedRefresh(
        current,
        parsed.knownShape
          ? "Provider refresh did not confirm a new delivery event. Last verified receipt was kept."
          : "Provider refresh returned an unknown receipt shape. Last verified receipt was kept; status remains unverified from this refresh.",
      );
      return {
        ok: false,
        message: summarizeDeliveries([delivery]),
        resent: false,
        delivery,
        center: await getNotificationTestCenter(),
      };
    }
    const delivery = await updateDelivery(current.id, {
      status: "unverified",
      providerStatus: parsed.providerStatus,
      receipt: { ...(current.receipt || {}), ...receipt, parsed, resent: false, refresh: "provider_get" },
      refreshError: parsed.knownShape ? null : "Unknown provider receipt shape; delivery was not inferred.",
      completedAt: nowIso(),
    });
    return {
      ok: true,
      message: summarizeDeliveries([delivery]),
      resent: false,
      delivery,
      center: await getNotificationTestCenter(),
    };
  }
  const delivery = await updateDelivery(current.id, {
    status: parsed.status,
    providerStatus: parsed.providerStatus,
    providerMessageId: parsed.providerMessageId || current.providerMessageId,
    receipt: { ...(current.receipt || {}), ...receipt, parsed, resent: false, refresh: "provider_get" },
    error: parsed.status === "failed" ? String(receipt.error || "Provider reported failure.") : current.error,
    refreshError: null,
    completedAt: nowIso(),
  });
  return {
    ok: true,
    message: summarizeDeliveries([delivery]),
    resent: false,
    delivery,
    center: await getNotificationTestCenter(),
  };
}

export function summarizeDeliveries(deliveries: NotificationTestDelivery[]): string {
  if (!deliveries.length) return "No notification test was executed.";
  return deliveries
    .map((d) => {
      const id = d.providerMessageId ? ` id=${d.providerMessageId}` : " id=(none)";
      const at = d.completedAt || d.requestedAt;
      const ts = at ? ` at=${at}` : "";
      const skip = d.skippedReason ? ` skipped=${d.skippedReason}` : "";
      const honesty =
        d.status === "provider_accepted" || d.status === "queued"
          ? " (accepted ≠ delivered)"
          : "";
      return `${d.channel}: ${d.status}${id}${ts}${honesty}${skip}`;
    })
    .join("; ");
}

export type NotificationTestDispatchPhase = "requested" | "authorized" | "executed" | "rejected" | "failed";

export async function logNotificationTestDispatch(opts: {
  phase: NotificationTestDispatchPhase;
  command: string;
  actorEmail: string;
  actionId: string;
  detail?: string;
}): Promise<void> {
  await ensureTables();
  const db = await getDb();
  await db.run(
    `INSERT INTO notification_test_dispatch_log (id, phase, command, actor_email, action_id, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    opts.phase,
    opts.command.slice(0, 500),
    opts.actorEmail,
    opts.actionId,
    (opts.detail || "").slice(0, 500),
    nowIso(),
  );
}

export async function listNotificationTestDispatchLog(limit = 20): Promise<
  Array<{ phase: string; command: string; action_id: string; detail: string | null }>
> {
  await ensureTables();
  const db = await getDb();
  return db.all(
    `SELECT phase, command, action_id, detail FROM notification_test_dispatch_log ORDER BY created_at DESC LIMIT ?`,
    Math.min(Math.max(limit, 1), 100),
  );
}

export async function countIpDeadlineAlertRows(): Promise<number> {
  const db = await getDb();
  try {
    const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM hq_ip_deadline_alerts");
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}
