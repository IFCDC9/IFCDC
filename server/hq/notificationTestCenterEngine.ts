/**
 * Founder-only HQ Notification Test Center.
 * Sends TEST-labeled messages through existing HQ Postmark / Twilio / in-app queue.
 * Independent of the engineering runner and of USPTO TSDR/ODP probes.
 * Never writes hq_ip_deadline_alerts or other production trademark alert markers.
 */
import crypto from "node:crypto";
import { getDb } from "../db";
import { enqueueNotification } from "./notificationQueue";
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
export type NotificationTestChannel = "email" | "sms" | "in_app" | "push";
export type NotificationTestStatus =
  | "configured"
  | "queued"
  | "provider_accepted"
  | "delivered"
  | "failed"
  | "unsupported"
  | "unverified";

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

type EmailSender = (input: { to: string; subject: string; body: string }) => Promise<NotificationTestEmailSend>;
type SmsSender = (input: { to: string; body: string }) => Promise<NotificationTestSmsSend>;

let emailSender: EmailSender | null = null;
let smsSender: SmsSender | null = null;
const inFlight = new Set<NotificationTestChannel>();
const lastProviderAttempt = new Map<NotificationTestChannel, number>();

export function setNotificationTestSenders(opts: { email?: EmailSender | null; sms?: SmsSender | null }): void {
  if (opts.email !== undefined) emailSender = opts.email;
  if (opts.sms !== undefined) smsSender = opts.sms;
}

export function resetNotificationTestCenterGuards(): void {
  inFlight.clear();
  lastProviderAttempt.clear();
}

export function isHqNotificationTestCommand(command: string): boolean {
  const c = command.trim();
  if (!c) return false;
  const mentionsNotif = /\b(notifications?|postmark|twilio|in-app|trademark (?:deadline )?alerts?)\b/i.test(c);
  const wantsTest = /\b(test|verify delivery|probe delivery)\b/i.test(c);
  return mentionsNotif && wantsTest;
}

export function parseHqNotificationTestCommand(command: string): {
  mode: "status" | "channel" | "all";
  channel?: NotificationTestChannel;
  confirm: boolean;
} {
  const confirm = /\bconfirm(?:ed|ation)?\b/i.test(command) || /\bconfirm\s*:\s*true\b/i.test(command);
  if (/\btest all\b/i.test(command) || /\ball notifications\b/i.test(command) || /\btrademark\b/i.test(command)) {
    return { mode: "all", confirm };
  }
  if (/\bpush\b/i.test(command)) return { mode: "channel", channel: "push", confirm };
  if (/\bsms\b|\btext\b/i.test(command)) return { mode: "channel", channel: "sms", confirm };
  if (/\bin[-\s]?app\b/i.test(command)) return { mode: "channel", channel: "in_app", confirm };
  if (/\bemail\b/i.test(command)) return { mode: "channel", channel: "email", confirm };
  return { mode: "status", confirm: false };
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
      requested_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_notification_test_deliveries_channel
      ON notification_test_deliveries(channel, requested_at DESC);
  `);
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
  provider: string;
  honestLabel: string;
}> {
  return [
    {
      channel: "email",
      supported: true,
      configured: postmarkConfigured(),
      provider: "postmark",
      honestLabel: postmarkConfigured()
        ? "Postmark configured — provider accepted is not delivered"
        : "Postmark not configured",
    },
    {
      channel: "sms",
      supported: true,
      configured: twilioConfigured(),
      provider: "twilio",
      honestLabel: twilioConfigured()
        ? "Twilio configured — queued/accepted is not delivered"
        : "Twilio not configured",
    },
    {
      channel: "in_app",
      supported: true,
      configured: true,
      provider: "hq_sqlite",
      honestLabel: "HQ in-app queue (local delivery receipt = queue row)",
    },
    {
      channel: "push",
      supported: false,
      configured: false,
      provider: "none",
      honestLabel: "Unsupported — HQ has no mobile push provider",
    },
  ];
}

export async function getNotificationTestCenter(opts?: { limit?: number }) {
  await ensureTables();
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
  requestedAt: string;
  completedAt: string | null;
}): Promise<NotificationTestDelivery> {
  const db = await getDb();
  await db.run(
    `INSERT INTO notification_test_deliveries
      (id, run_id, channel, status, provider, provider_message_id, provider_status, receipt_json, error, skipped_reason, requested_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    requestedAt: row.requestedAt,
    completedAt: row.completedAt,
  };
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

  if (inFlight.has(channel)) {
    return persistDelivery({
      id,
      runId,
      channel,
      status: "queued",
      provider: null,
      providerMessageId: null,
      providerStatus: null,
      receipt: { inFlight: true },
      error: "Channel test already in flight. No additional provider request was sent.",
      skippedReason: "in_flight",
      requestedAt,
      completedAt: nowIso(),
    });
  }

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

  inFlight.add(channel);
  lastProviderAttempt.set(channel, Date.now());
  try {
    if (channel === "in_app") {
      const queueId = await enqueueNotification({
        type: "alert",
        title: copy.subject,
        message: copy.body,
        priority: "high",
        channel: "in_app",
        targetEmail: getFounderEmail(),
        path: "/hq/notifications",
        payload: { test: true, label: NOTIFICATION_TEST_LABEL, serial: IFCDC_TRADEMARK_SERIAL },
      });
      return persistDelivery({
        id,
        runId,
        channel,
        status: "delivered",
        provider: "hq_sqlite",
        providerMessageId: queueId,
        providerStatus: "queued_in_hq",
        receipt: { queueId, inbox: "hq_notification_queue" },
        error: null,
        skippedReason: null,
        requestedAt,
        completedAt: nowIso(),
      });
    }

    if (channel === "email") {
      if (!postmarkConfigured() && !emailSender) {
        return persistDelivery({
          id,
          runId,
          channel,
          status: "configured",
          provider: "postmark",
          providerMessageId: null,
          providerStatus: null,
          receipt: { configured: false },
          error: "Postmark is not configured. No email was sent.",
          skippedReason: null,
          requestedAt,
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
      return persistDelivery({
        id,
        runId,
        channel,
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
        skippedReason: null,
        requestedAt,
        completedAt: nowIso(),
      });
    }

    if (!twilioConfigured() && !smsSender) {
      return persistDelivery({
        id,
        runId,
        channel,
        status: "configured",
        provider: "twilio",
        providerMessageId: null,
        providerStatus: null,
        receipt: { configured: false },
        error: "Twilio is not configured. No SMS was sent.",
        skippedReason: null,
        requestedAt,
        completedAt: nowIso(),
      });
    }
    const to = getLoadedFounderCandidatePhones()[0] || null;
    if (!to) {
      return persistDelivery({
        id,
        runId,
        channel,
        status: "failed",
        provider: "twilio",
        providerMessageId: null,
        providerStatus: null,
        receipt: null,
        error: "Founder mobile number is not configured.",
        skippedReason: null,
        requestedAt,
        completedAt: nowIso(),
      });
    }
    const sendSms = smsSender || ((input) => sendFounderSecuritySms(input));
    const result = await sendSms({ to, body: `${NOTIFICATION_TEST_LABEL}: ${copy.body}`.slice(0, 400) });
    const status = mapTwilioStatus(result.providerStatus, result.success, result.messageId);
    return persistDelivery({
      id,
      runId,
      channel,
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
      skippedReason: null,
      requestedAt,
      completedAt: nowIso(),
    });
  } catch (error) {
    return persistDelivery({
      id,
      runId,
      channel,
      status: "failed",
      provider: channel === "email" ? "postmark" : channel === "sms" ? "twilio" : "hq_sqlite",
      providerMessageId: null,
      providerStatus: null,
      receipt: null,
      error: error instanceof Error ? error.message : "Notification test failed",
      skippedReason: null,
      requestedAt,
      completedAt: nowIso(),
    });
  } finally {
    inFlight.delete(channel);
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

export function summarizeDeliveries(deliveries: NotificationTestDelivery[]): string {
  if (!deliveries.length) return "No notification test was executed.";
  return deliveries
    .map((d) => {
      const id = d.providerMessageId ? ` id=${d.providerMessageId}` : "";
      const skip = d.skippedReason ? ` skipped=${d.skippedReason}` : "";
      return `${d.channel}: ${d.status}${id}${skip}`;
    })
    .join("; ");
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
