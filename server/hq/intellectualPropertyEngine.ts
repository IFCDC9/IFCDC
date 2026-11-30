/**
 * Intellectual Property Management Center — HQ SQLite + read-only USPTO TSDR.
 * Never files, pays, or writes USPTO records.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb } from "../db";
import { getDataDir } from "../config/dataPaths";
import { enqueueNotification } from "./notificationQueue";
import { sendHqNotification } from "../lib/notifications";
import { getSuperAdminEmail } from "../config/credentials";
import type { NotificationPayload, NotificationResult } from "@ifcdc/notifications";
import {
  CONNECTION_TEST_COOLDOWN_MS,
  DEADLINE_ALERT_WINDOWS_DAYS,
  IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED,
  IFCDC_NOA_DATE_CONFIRMED,
  IFCDC_TRADEMARK_CLASS,
  IFCDC_TRADEMARK_SERIAL,
  IFCDC_WEBSITE,
  IFCDC_WORD_MARK,
  MIN_TSDR_MANUAL_REFRESH_MS,
  MIN_TSDR_SCHEDULED_INTERVAL_MS,
  SOU_OR_EXTENSION_DEADLINE_ID,
  USPTO_ASSIGNMENT_PUBLIC_URL,
  USPTO_ITU_FORMS_URL,
  USPTO_ODP_AUTH_PROBE_PATH,
  USPTO_ODP_MANAGE_KEY_URL,
  USPTO_ODP_SERIAL_PROBE_PATH,
  USPTO_ODP_TMD_PUBLIC_URL,
  USPTO_ODP_TMD_SEARCH_PATH,
  USPTO_TSDR_API_MANAGER_URL,
  USPTO_TSDR_BULK_DATA_URL,
  USPTO_TSDR_FAQ_URL,
  USPTO_TSDR_KEY_GUIDE_PDF_URL,
  USPTO_TSDR_PUBLIC_URL,
  canEnableRegisteredSymbol,
  extractNoticeOfAllowanceDateFromOfficialXml,
  fingerprintDocumentList,
  fingerprintTsdrChange,
  isAllowedEvidenceUrl,
  odpClassificationIsLive,
  odpClassificationLabel,
  parseTsdrSnapshot,
  publicMarkDisplay,
  publicMarkSymbol,
  reconcileSouOrExtensionDeadline,
  validateFounderUsptoImport,
  type IpNoaVerificationMethod,
  type OdpProbeClassification,
  type OdpProbeKind,
  type TsdrConnectivity,
} from "../../shared/ifcdcIntellectualProperty";
import {
  fetchTsdrCaseStatus,
  fetchTsdrDocumentBundlePdf,
  fetchTsdrDocumentIndex,
  parseDocumentIndexXml,
  tsdrKeyConfigured,
} from "./usptoTsdrClient";
import { fetchOdpTrademarkDecisions, odpKeyConfigured, resetOdpProbeGenerations, type OdpReadResult } from "./usptoOdpClient";

const MARK_ID = "ifcdc-word-mark";

export async function ensureIntellectualPropertyTables(): Promise<void> {
  const db = await getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS hq_ip_marks (
      id TEXT PRIMARY KEY,
      word_mark TEXT NOT NULL,
      serial_number TEXT NOT NULL,
      international_class TEXT NOT NULL,
      website TEXT NOT NULL,
      founder_approved_registered_symbol INTEGER NOT NULL DEFAULT 0,
      registered_symbol_approved_at TEXT,
      registered_symbol_approved_by TEXT,
      status_override_note TEXT,
      status_override_at TEXT,
      status_override_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_ip_tsdr_snapshots (
      id TEXT PRIMARY KEY,
      connectivity TEXT NOT NULL,
      http_status INTEGER,
      error TEXT,
      payload_json TEXT,
      fingerprint TEXT,
      fetched_at TEXT NOT NULL,
      source TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hq_ip_tsdr_fetched ON hq_ip_tsdr_snapshots(fetched_at DESC);

    CREATE TABLE IF NOT EXISTS hq_ip_documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      document_code TEXT,
      official_date TEXT,
      source TEXT NOT NULL,
      retrieved_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_ip_deadlines (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      due_at TEXT,
      source TEXT NOT NULL,
      notes TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_ip_evidence (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      http_status INTEGER,
      content_type TEXT,
      sha256 TEXT,
      title_excerpt TEXT,
      published INTEGER NOT NULL DEFAULT 0,
      published_at TEXT,
      published_by TEXT,
      created_by TEXT
    );

    CREATE TABLE IF NOT EXISTS hq_ip_audit (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      actor_email TEXT,
      detail TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_ip_deadline_alerts (
      deadline_id TEXT NOT NULL,
      window_days INTEGER NOT NULL,
      due_at TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'in_app',
      PRIMARY KEY (deadline_id, window_days, due_at, channel)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hq_ip_deadline_alerts_channel
      ON hq_ip_deadline_alerts(deadline_id, window_days, due_at, channel);

    CREATE TABLE IF NOT EXISTS hq_ip_change_deliveries (
      event_key TEXT NOT NULL,
      channel TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      PRIMARY KEY (event_key, channel)
    );

    CREATE TABLE IF NOT EXISTS hq_ip_odp_snapshots (
      id TEXT PRIMARY KEY,
      connectivity TEXT NOT NULL,
      http_status INTEGER,
      error TEXT,
      count INTEGER,
      fetched_at TEXT NOT NULL
    );
  `);
  const cols = await db.all<{ name: string }[]>("PRAGMA table_info(hq_ip_documents)");
  const names = new Set((cols ?? []).map((c) => c.name));
  if (!names.has("local_path")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN local_path TEXT");
  if (!names.has("sha256")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN sha256 TEXT");
  if (!names.has("byte_length")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN byte_length INTEGER");
  if (!names.has("verification_status")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN verification_status TEXT");
  if (!names.has("original_filename")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN original_filename TEXT");
  if (!names.has("imported_by")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN imported_by TEXT");
  if (!names.has("founder_confirmed_at")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN founder_confirmed_at TEXT");
  if (!names.has("founder_confirmed_by")) await db.exec("ALTER TABLE hq_ip_documents ADD COLUMN founder_confirmed_by TEXT");

  const deadlineCols = await db.all<{ name: string }[]>("PRAGMA table_info(hq_ip_deadlines)");
  const deadlineNames = new Set((deadlineCols ?? []).map((c) => c.name));
  if (!deadlineNames.has("due_at_authority")) await db.exec("ALTER TABLE hq_ip_deadlines ADD COLUMN due_at_authority TEXT");
  if (!deadlineNames.has("noa_authority")) await db.exec("ALTER TABLE hq_ip_deadlines ADD COLUMN noa_authority TEXT");
  if (!deadlineNames.has("granted_extension_count")) await db.exec("ALTER TABLE hq_ip_deadlines ADD COLUMN granted_extension_count INTEGER");
  if (!deadlineNames.has("classification_json")) await db.exec("ALTER TABLE hq_ip_deadlines ADD COLUMN classification_json TEXT");

  const alertCols = await db.all<{ name: string }[]>("PRAGMA table_info(hq_ip_deadline_alerts)");
  const alertNames = new Set((alertCols ?? []).map((c) => c.name));
  if (alertCols?.length && !alertNames.has("channel")) {
    await db.exec(`
      CREATE TABLE hq_ip_deadline_alerts_v2 (
        deadline_id TEXT NOT NULL,
        window_days INTEGER NOT NULL,
        due_at TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        channel TEXT NOT NULL,
        PRIMARY KEY (deadline_id, window_days, due_at, channel)
      );
      INSERT OR IGNORE INTO hq_ip_deadline_alerts_v2 (deadline_id, window_days, due_at, sent_at, channel)
        SELECT deadline_id, window_days, due_at, sent_at, 'in_app' FROM hq_ip_deadline_alerts;
      DROP TABLE hq_ip_deadline_alerts;
      ALTER TABLE hq_ip_deadline_alerts_v2 RENAME TO hq_ip_deadline_alerts;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_hq_ip_deadline_alerts_channel
        ON hq_ip_deadline_alerts(deadline_id, window_days, due_at, channel);
    `);
  }

  const odpCols = await db.all<{ name: string }[]>("PRAGMA table_info(hq_ip_odp_snapshots)");
  const odpNames = new Set((odpCols ?? []).map((c) => c.name));
  if (!odpNames.has("payload_json")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN payload_json TEXT");
  if (!odpNames.has("fingerprint")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN fingerprint TEXT");
  if (!odpNames.has("probe_kind")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN probe_kind TEXT");
  if (!odpNames.has("classification")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN classification TEXT");
  if (!odpNames.has("request_identifier")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN request_identifier TEXT");
  if (!odpNames.has("error_details_json")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN error_details_json TEXT");
  if (!odpNames.has("content_type")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN content_type TEXT");
  if (!odpNames.has("body_kind")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN body_kind TEXT");
  if (!odpNames.has("path")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN path TEXT");
  if (!odpNames.has("started_at")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN started_at TEXT");
  if (!odpNames.has("finished_at")) await db.exec("ALTER TABLE hq_ip_odp_snapshots ADD COLUMN finished_at TEXT");

  const now = new Date().toISOString();
  await db.run(
    `INSERT OR IGNORE INTO hq_ip_marks (id, word_mark, serial_number, international_class, website, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    MARK_ID,
    IFCDC_WORD_MARK,
    IFCDC_TRADEMARK_SERIAL,
    IFCDC_TRADEMARK_CLASS,
    IFCDC_WEBSITE,
    now,
  );
}

async function audit(action: string, actorEmail: string | null, detail: string): Promise<void> {
  const db = await getDb();
  await db.run(
    `INSERT INTO hq_ip_audit (id, action, actor_email, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    action,
    actorEmail,
    detail.slice(0, 4000),
    new Date().toISOString(),
  );
}

function parseStoredPayload(raw: string | null | undefined) {
  if (!raw) return parseTsdrSnapshot(null);
  try {
    return parseTsdrSnapshot(JSON.parse(raw));
  } catch {
    return parseTsdrSnapshot(null);
  }
}

async function lastSuccessfulSnapshot() {
  const db = await getDb();
  return db.get<{
    connectivity: string;
    http_status: number | null;
    error: string | null;
    payload_json: string | null;
    fingerprint: string | null;
    fetched_at: string;
    source: string;
  }>(
    `SELECT connectivity, http_status, error, payload_json, fingerprint, fetched_at, source
     FROM hq_ip_tsdr_snapshots WHERE connectivity = 'live_read' ORDER BY fetched_at DESC LIMIT 1`,
  );
}

async function lastAttempt() {
  const db = await getDb();
  return db.get<{ fetched_at: string; connectivity: string; source: string; error: string | null }>(
    `SELECT fetched_at, connectivity, source, error FROM hq_ip_tsdr_snapshots ORDER BY fetched_at DESC LIMIT 1`,
  );
}

type OdpSnapshotRow = {
  connectivity: string;
  http_status: number | null;
  error: string | null;
  count: number | null;
  fetched_at: string;
  started_at: string | null;
  finished_at: string | null;
  fingerprint: string | null;
  probe_kind: string | null;
  classification: string | null;
  request_identifier: string | null;
  error_details_json: string | null;
  content_type: string | null;
  body_kind: string | null;
  path: string | null;
};

const ODP_SNAPSHOT_SELECT = `connectivity, http_status, error, count, fetched_at, started_at, finished_at, fingerprint, probe_kind, classification, request_identifier, error_details_json, content_type, body_kind, path`;
const ODP_ORDER_BY_FINISH = `ORDER BY COALESCE(finished_at, fetched_at) DESC, fetched_at DESC LIMIT 1`;

async function lastSuccessfulOdp(kind: OdpProbeKind = "serial") {
  const db = await getDb();
  return db.get<OdpSnapshotRow>(
    `SELECT ${ODP_SNAPSHOT_SELECT} FROM hq_ip_odp_snapshots
     WHERE connectivity = 'live_read' AND (probe_kind = ? OR (probe_kind IS NULL AND ? = 'serial'))
     ${ODP_ORDER_BY_FINISH}`,
    kind,
    kind,
  );
}

async function lastOdpAttempt(kind?: OdpProbeKind) {
  const db = await getDb();
  if (kind) {
    return db.get<OdpSnapshotRow>(
      `SELECT ${ODP_SNAPSHOT_SELECT} FROM hq_ip_odp_snapshots
       WHERE probe_kind = ? OR (probe_kind IS NULL AND ? = 'serial')
       ${ODP_ORDER_BY_FINISH}`,
      kind,
      kind,
    );
  }
  return db.get<OdpSnapshotRow>(
    `SELECT ${ODP_SNAPSHOT_SELECT} FROM hq_ip_odp_snapshots ${ODP_ORDER_BY_FINISH}`,
  );
}

function parseOdpErrorDetails(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function odpFinishTime(row: Pick<OdpSnapshotRow, "finished_at" | "fetched_at"> | undefined): string {
  return row?.finished_at || row?.fetched_at || "";
}

function odpProbeView(row: OdpSnapshotRow | undefined, kind: OdpProbeKind) {
  const classification = (row?.classification as OdpProbeClassification | null) || "unverified";
  const live = odpClassificationIsLive(classification);
  return {
    kind,
    path: row?.path || (kind === "auth" ? USPTO_ODP_AUTH_PROBE_PATH : USPTO_ODP_SERIAL_PROBE_PATH),
    classification,
    label: odpClassificationLabel(classification),
    connectivity: live ? ("live_read" as const) : ("unverified" as const),
    httpStatus: row?.http_status ?? null,
    requestIdentifier: row?.request_identifier ?? null,
    errorDetails: parseOdpErrorDetails(row?.error_details_json ?? null),
    contentType: row?.content_type ?? null,
    bodyKind: row?.body_kind ?? null,
    count: row?.count ?? null,
    fetchedAt: row?.fetched_at ?? null,
    startedAt: row?.started_at ?? null,
    finishedAt: row?.finished_at ?? row?.fetched_at ?? null,
    error: live ? null : row?.error ?? null,
  };
}

type AlertMailer = (payload: NotificationPayload) => Promise<NotificationResult>;
let alertMailer: AlertMailer = sendHqNotification;

/** Test hook only — production always uses sendHqNotification. */
export function setIntellectualPropertyAlertMailer(fn: AlertMailer | null): void {
  alertMailer = fn || sendHqNotification;
}

async function lastDocumentFingerprint(): Promise<string | null> {
  const db = await getDb();
  const rows = await db.all<{ title: string; document_code: string | null; official_date: string | null }[]>(
    `SELECT title, document_code, official_date FROM hq_ip_documents WHERE source = ? ORDER BY official_date, title`,
    USPTO_TSDR_PUBLIC_URL,
  );
  if (!rows?.length) return null;
  return fingerprintDocumentList(
    rows.map((row) => ({ title: row.title, date: row.official_date, code: row.document_code })),
  );
}

async function persistSnapshot(opts: {
  connectivity: TsdrConnectivity;
  httpStatus: number | null;
  error: string | null;
  payload: unknown | null;
  fingerprint: string;
  source: string;
}) {
  const db = await getDb();
  await db.run(
    `INSERT INTO hq_ip_tsdr_snapshots (id, connectivity, http_status, error, payload_json, fingerprint, fetched_at, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    opts.connectivity,
    opts.httpStatus,
    opts.error,
    opts.payload ? JSON.stringify(opts.payload).slice(0, 500_000) : null,
    opts.fingerprint,
    new Date().toISOString(),
    opts.source,
  );
}

async function markChannelDelivered(eventKey: string, channel: "in_app" | "email"): Promise<boolean> {
  const db = await getDb();
  const reserved = await db.run(
    "INSERT OR IGNORE INTO hq_ip_change_deliveries (event_key, channel, sent_at) VALUES (?, ?, ?)",
    eventKey,
    channel,
    new Date().toISOString(),
  );
  return (reserved.changes ?? 0) > 0;
}

async function notifyMeaningfulChange(summary: string, eventKey: string): Promise<void> {
  const founder = getSuperAdminEmail();
  if (await markChannelDelivered(eventKey, "in_app")) {
    await enqueueNotification({
      type: "alert",
      title: "USPTO TSDR change for IFCDC",
      message: summary,
      priority: "high",
      channel: "in_app",
      targetEmail: founder,
      path: "/hq/intellectual-property",
    });
  }
  const mail = await alertMailer({
    to: founder,
    channel: "email",
    subject: "IFCDC trademark — USPTO TSDR change",
    body: `${summary}\n\nSerial ${IFCDC_TRADEMARK_SERIAL}. Review in HQ Intellectual Property Center. This is not a registration claim.`,
  }).catch((error: unknown) => ({
    success: false as const,
    error: error instanceof Error ? error.message : "notification send failed",
  }));
  if (!mail.success) {
    console.error("IP Center TSDR change email was not delivered", mail.error || "unknown error");
    return;
  }
  await markChannelDelivered(eventKey, "email");
}

export async function refreshTsdr(opts: {
  actorEmail: string | null;
  source: "manual" | "scheduled";
  force?: boolean;
}): Promise<{ connectivity: TsdrConnectivity; message: string; skipped?: boolean }> {
  await ensureIntellectualPropertyTables();
  const gate = acquireConnectionTest("tsdr", { ignoreCooldown: Boolean(opts.force) });
  if (!gate.ok) {
    const prefix = opts.source === "scheduled" ? "TSDR refresh skipped: " : "";
    return { ...gate, message: `${prefix}${gate.message}`, skipped: true };
  }
  let probed = false;
  try {
  const last = await lastAttempt();
  const minMs = opts.source === "scheduled" ? MIN_TSDR_SCHEDULED_INTERVAL_MS : MIN_TSDR_MANUAL_REFRESH_MS;
  if (!opts.force && last?.fetched_at) {
    const elapsed = Date.now() - Date.parse(last.fetched_at);
    if (Number.isFinite(elapsed) && elapsed < minMs) {
      return {
        connectivity: last.connectivity === "live_read" ? "live_read" : "unverified",
        message: `TSDR refresh skipped to avoid throttling (last attempt ${last.fetched_at}).`,
        skipped: true,
      };
    }
  }

  probed = true;
  const result = await fetchTsdrCaseStatus();
  const parsed = result.ok ? parseTsdrSnapshot(result.payload) : parseTsdrSnapshot(null);
  const fingerprint = fingerprintTsdrChange(parsed);
  const prior = await lastSuccessfulSnapshot();
  await persistSnapshot({
    connectivity: result.connectivity,
    httpStatus: result.httpStatus,
    error: result.error,
    payload: result.payload,
    fingerprint,
    source: opts.source,
  });
  await audit("tsdr_refresh", opts.actorEmail, result.ok ? "live_read" : result.error || "unverified");

  if (result.ok && prior?.fingerprint && prior.fingerprint !== fingerprint) {
    await notifyMeaningfulChange(
      `TSDR payload changed for serial ${IFCDC_TRADEMARK_SERIAL}. Last successful read stored. Status text: ${parsed.statusText || "not stated in payload"}.`,
      `tsdr:${fingerprint}`,
    );
  }

  if (result.ok) {
    await ingestDocumentIndex();
    await persistSouDeadlineFromTsdr(parsed);
    if (opts.source === "manual") {
      await retrieveOfficialDocumentBundle(opts.actorEmail);
    }
    await maybeSendDeadlineAlerts();
  }

  return {
    connectivity: result.connectivity,
    message: result.ok
      ? "Live TSDR read stored. Application serial is not treated as a registration."
      : result.error || "unverified",
  };
  } finally {
    releaseConnectionTest("tsdr", probed);
  }
}

export async function getPublicTrademarkMark() {
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  const mark = await db.get<{
    founder_approved_registered_symbol: number;
  }>("SELECT founder_approved_registered_symbol FROM hq_ip_marks WHERE id = ?", MARK_ID);
  const live = await lastSuccessfulSnapshot();
  const parsed = parseStoredPayload(live?.payload_json);
  const gate = {
    serialNumber: IFCDC_TRADEMARK_SERIAL,
    registrationNumber: parsed.registrationNumber,
    registrationDate: parsed.registrationDate,
    founderApprovedRegisteredSymbol: Boolean(mark?.founder_approved_registered_symbol),
  };
  const symbol = publicMarkSymbol(gate);
  return {
    wordMark: IFCDC_WORD_MARK,
    symbol,
    display: publicMarkDisplay(gate),
    serialNumber: IFCDC_TRADEMARK_SERIAL,
    internationalClass: IFCDC_TRADEMARK_CLASS,
    tsdrUrl: USPTO_TSDR_PUBLIC_URL,
    assignmentUrl: USPTO_ASSIGNMENT_PUBLIC_URL,
    registrationClaim: symbol === "®",
    notice:
      symbol === "®"
        ? "Registered trademark symbol enabled after official registration number, registration date, and Founder approval."
        : "IFCDC℠ is used as a service mark. USPTO serial 99748115 is an application serial, not a registration number. This is not a claim of USPTO registration.",
  };
}

export async function getIntellectualPropertyDashboard() {
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  const mark = await db.get<Record<string, unknown>>("SELECT * FROM hq_ip_marks WHERE id = ?", MARK_ID);
  const live = await lastSuccessfulSnapshot();
  const attempt = await lastAttempt();
  const parsed = parseStoredPayload(live?.payload_json);
  const gate = {
    serialNumber: IFCDC_TRADEMARK_SERIAL,
    registrationNumber: parsed.registrationNumber,
    registrationDate: parsed.registrationDate,
    founderApprovedRegisteredSymbol: Boolean(mark?.founder_approved_registered_symbol),
  };
  const registeredGate = canEnableRegisteredSymbol(gate);
  const documents = await db.all("SELECT * FROM hq_ip_documents ORDER BY retrieved_at DESC LIMIT 80");
  const deadlines = await db.all("SELECT * FROM hq_ip_deadlines ORDER BY due_at IS NULL, due_at ASC LIMIT 40");
  const evidence = await db.all("SELECT * FROM hq_ip_evidence ORDER BY captured_at DESC LIMIT 80");
  const audits = await db.all("SELECT * FROM hq_ip_audit ORDER BY created_at DESC LIMIT 40");
  const odpLive = await lastSuccessfulOdp("serial");
  const odpAuth = await lastOdpAttempt("auth");
  const odpSerial = await lastOdpAttempt("serial");
  const odpAttempt = await lastOdpAttempt();
  const odpAuthView = odpProbeView(odpAuth ?? undefined, "auth");
  const odpSerialView = odpProbeView(odpSerial ?? undefined, "serial");
  const odpAuthLive = odpClassificationIsLive(odpAuthView.classification);
  const odpSerialLive = odpClassificationIsLive(odpSerialView.classification);
  const authFinish = odpFinishTime(odpAuth ?? undefined);
  const serialFinish = odpFinishTime(odpSerial ?? undefined);
  const newestIsAuth = Boolean(odpAuth) && (!odpSerial || authFinish >= serialFinish);
  const headlineRow = newestIsAuth ? odpAuth : odpSerial;
  const headlineView = newestIsAuth ? odpAuthView : odpSerialView;
  const odpConnected = odpClassificationIsLive(
    (headlineRow?.classification as OdpProbeClassification | null) || "unverified",
  );
  const alerts = await db.all("SELECT deadline_id, window_days, due_at, sent_at, channel FROM hq_ip_deadline_alerts ORDER BY sent_at DESC LIMIT 40");
  const lastProbeConnectivity: TsdrConnectivity = attempt?.connectivity === "live_read" ? "live_read" : "unverified";
  const lastSuccessfulConnectivity: TsdrConnectivity = live ? "live_read" : "unverified";
  const cachedUnverified = Boolean(live) && lastProbeConnectivity !== "live_read";
  const noaPdf = (documents as Array<{ source?: string; local_path?: string | null; verification_status?: string | null; sha256?: string | null; byte_length?: number | null }>).find(
    (doc) => doc.source === "tsdr_casedocs_pdf",
  );
  const noaPdfStored = Boolean(noaPdf?.local_path);
  const souRow = (deadlines as Array<{
    id: string;
    due_at: string | null;
    source: string;
    due_at_authority?: string | null;
    granted_extension_count?: number | null;
    classification_json?: string | null;
    noa_authority?: string | null;
  }>).find((d) => d.id === SOU_OR_EXTENSION_DEADLINE_ID);
  let classification: Record<string, unknown> = {};
  try {
    classification = souRow?.classification_json ? JSON.parse(souRow.classification_json) : {};
  } catch {
    classification = {};
  }
  const liveNoa = lastProbeConnectivity === "live_read" ? parsed.noticeOfAllowanceDate : null;
  const storedNoa = typeof classification.noticeOfAllowanceDate === "string" ? classification.noticeOfAllowanceDate : null;
  const noaVerificationMethod: IpNoaVerificationMethod = liveNoa
    ? "live_tsdr_api"
    : String(souRow?.source || "").startsWith("founder_verified")
      ? "manual_founder_verification"
      : "unverified";
  const noaVerificationLabel =
    noaVerificationMethod === "live_tsdr_api"
      ? "Live TSDR API verification"
      : noaVerificationMethod === "manual_founder_verification"
        ? "Manual Founder verification of an official imported NOA. Not a live TSDR API verification. Imported PDF/XML is never treated as a live API read."
        : "NOA date unverified — no live TSDR API read and no Founder-confirmed official NOA import.";
  return {
    mark: {
      wordMark: IFCDC_WORD_MARK,
      serialNumber: IFCDC_TRADEMARK_SERIAL,
      internationalClass: IFCDC_TRADEMARK_CLASS,
      website: IFCDC_WEBSITE,
      publicDisplay: publicMarkDisplay(gate),
      symbol: publicMarkSymbol(gate),
      founderApprovedRegisteredSymbol: Boolean(mark?.founder_approved_registered_symbol),
      registeredSymbolApprovedAt: mark?.registered_symbol_approved_at ?? null,
      statusOverrideNote: mark?.status_override_note ?? null,
    },
    tsdr: {
      connectivity: lastProbeConnectivity,
      lastSuccessfulConnectivity,
      cachedReadUnverified: cachedUnverified,
      apiKeyConfigured: tsdrKeyConfigured(),
      lastLiveReadAt: live?.fetched_at ?? null,
      lastAttemptAt: attempt?.fetched_at ?? null,
      lastAttemptConnectivity: attempt?.connectivity ?? "unverified",
      lastProbeError: lastProbeConnectivity === "live_read" ? null : attempt?.error || "Last TSDR probe was not a live read. Status is unverified.",
      lastError: lastProbeConnectivity === "live_read"
        ? null
        : cachedUnverified
          ? `Connection health is unverified. Last successful TSDR payload is cached from ${live?.fetched_at}. Do not treat this as Connected.`
          : attempt
            ? attempt.error || "Last TSDR probe was not a live read."
            : "No TSDR probe has succeeded. Status is unverified.",
      parsed,
      publicTsdrUrl: USPTO_TSDR_PUBLIC_URL,
      publicAssignmentUrl: USPTO_ASSIGNMENT_PUBLIC_URL,
      apiManagerUrl: USPTO_TSDR_API_MANAGER_URL,
      faqUrl: USPTO_TSDR_FAQ_URL,
      bulkDataUrl: USPTO_TSDR_BULK_DATA_URL,
      keyGuidePdfUrl: USPTO_TSDR_KEY_GUIDE_PDF_URL,
      neverTreatSerialAsRegistration: true,
    },
    odp: {
      apiKeyConfigured: odpKeyConfigured(),
      connectivity: odpConnected ? "live_read" : "unverified",
      classification: headlineView.classification,
      classificationLabel: headlineView.label,
      lastSuccessfulConnectivity: odpLive || odpAuthLive || odpSerialLive ? "live_read" : "unverified",
      cachedReadUnverified: Boolean(odpLive) && !odpConnected,
      lastLiveReadAt: odpLive?.finished_at ?? odpLive?.fetched_at ?? (odpAuthLive ? odpAuthView.finishedAt : null),
      lastAttemptAt: odpAttempt?.finished_at ?? odpAttempt?.fetched_at ?? null,
      lastError: odpConnected
        ? null
        : odpAuthView.error ||
          odpSerialView.error ||
          "ODP Trademark Decisions and Proceedings have not been live-read. Status is unverified.",
      count: odpSerialView.count ?? odpAuthView.count,
      authProbe: odpAuthView,
      serialProbe: odpSerialView,
      publicUrl: USPTO_ODP_TMD_PUBLIC_URL,
      manageKeyUrl: USPTO_ODP_MANAGE_KEY_URL,
      note: `ODP uses USPTO_ODP_API_KEY + X-API-KEY on api.uspto.gov GET ${USPTO_ODP_TMD_SEARCH_PATH} (official catalog ${USPTO_ODP_TMD_PUBLIC_URL}). Auth probe is GET ${USPTO_ODP_AUTH_PROBE_PATH} (limit=1 only). Serial monitoring is GET ${USPTO_ODP_SERIAL_PROBE_PATH} with documented offset/limit pagination (not limit=1). JSON 404 is connected-empty only with documented empty-search evidence. HTTP 200 is connected only after search-envelope validation. Auth and serial results are stored separately; last-write-wins by probe finish time. TSDR uses USPTO_TSDR_API_KEY + USPTO-API-KEY on tsdrapi.uspto.gov.`,
    },
    souDeadline: {
      dueAt: souRow?.due_at ?? null,
      source: souRow?.source ?? null,
      noticeOfAllowanceDate: liveNoa || storedNoa,
      noticeOfAllowanceAuthority: liveNoa || storedNoa ? "confirmed_uspto" : "unverified",
      noaVerificationMethod,
      noaVerificationLabel,
      dueAtLabel: souRow?.due_at
        ? `Calculated (TMEP 1108.01) — ${souRow.due_at}${souRow.due_at === IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED ? " (initial window from Oct 13 2026 NOA)" : ""}`
        : "Calculated due date unverified",
      dueAtAuthority: souRow?.due_at_authority ?? "unverified",
      grantedExtensionCount: souRow?.granted_extension_count ?? 0,
      formula:
        "TMEP 1108.01: due = original NOA + 6 months × (1 + granted_extension_count). Official: https://www.uspto.gov/trademarks/apply/intent-use-itu-forms",
      initialCalculatedDue: IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED,
      confirmedNoaDefault: IFCDC_NOA_DATE_CONFIRMED,
      ituFormsUrl: USPTO_ITU_FORMS_URL,
      recommendation:
        "Recommendation: file SOU or an extension request before the calculated window expires. This desk does not file or pay.",
      recommendationAuthority: "recommendation",
      alertWindows: [30, 14, 7],
      alertsSent: alerts,
      officialDocumentBundleStored: noaPdfStored,
      officialDocumentBundleVerification: noaPdf?.local_path ? "stored" : noaPdf?.verification_status || "unverified",
      officialDocumentSha256: noaPdf?.sha256 ?? null,
      officialDocumentBytes: noaPdf?.byte_length ?? null,
    },
    registeredSymbolGate: registeredGate,
    documents,
    deadlines,
    evidence,
    audits,
    forbidden: [
      "USPTO filings",
      "USPTO payments",
      "TEAS",
      "Modifying USPTO records",
      "Live production deploy from this desk",
    ],
  };
}

export async function approveRegisteredSymbol(actorEmail: string): Promise<{ ok: boolean; message: string }> {
  await ensureIntellectualPropertyTables();
  const live = await lastSuccessfulSnapshot();
  if (!live?.payload_json) {
    return { ok: false, message: "No live TSDR read is stored. Status remains unverified. ® is not enabled." };
  }
  const parsed = parseStoredPayload(live.payload_json);
  const gate = {
    serialNumber: IFCDC_TRADEMARK_SERIAL,
    registrationNumber: parsed.registrationNumber,
    registrationDate: parsed.registrationDate,
    founderApprovedRegisteredSymbol: true,
  };
  const check = canEnableRegisteredSymbol(gate);
  if (!check.ok) return { ok: false, message: check.reason };
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run(
    `UPDATE hq_ip_marks SET founder_approved_registered_symbol = 1, registered_symbol_approved_at = ?, registered_symbol_approved_by = ?, updated_at = ? WHERE id = ?`,
    now,
    actorEmail,
    now,
    MARK_ID,
  );
  await audit("approve_registered_symbol", actorEmail, `registration ${parsed.registrationNumber} dated ${parsed.registrationDate}`);
  return { ok: true, message: "Founder approved ®. Public site will show ® only while registration number and date remain on the last live TSDR payload." };
}

export async function revokeRegisteredSymbol(actorEmail: string): Promise<void> {
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  await db.run(
    `UPDATE hq_ip_marks SET founder_approved_registered_symbol = 0, registered_symbol_approved_at = NULL, registered_symbol_approved_by = NULL, updated_at = ? WHERE id = ?`,
    new Date().toISOString(),
    MARK_ID,
  );
  await audit("revoke_registered_symbol", actorEmail, "Public mark returns to ℠");
}

export async function recordStatusOverride(actorEmail: string, note: string): Promise<{ ok: boolean; message: string }> {
  const text = note.trim().slice(0, 2000);
  if (!text) return { ok: false, message: "Override note is required." };
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run(
    `UPDATE hq_ip_marks SET status_override_note = ?, status_override_at = ?, status_override_by = ?, updated_at = ? WHERE id = ?`,
    text,
    now,
    actorEmail,
    now,
    MARK_ID,
  );
  await audit("status_override", actorEmail, text);
  return {
    ok: true,
    message: "Founder override note stored. Connectivity cannot be set to connected without a live TSDR read.",
  };
}

export async function captureWebsiteEvidence(opts: {
  url: string;
  actorEmail: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; message: string; id?: string }> {
  if (!isAllowedEvidenceUrl(opts.url)) {
    return { ok: false, message: "Evidence URLs must be https://ifcdc.org or https://www.ifcdc.org pages." };
  }
  await ensureIntellectualPropertyTables();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await (opts.fetchImpl || fetch)(opts.url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { Accept: "text/html,application/xhtml+xml" },
    });
    const body = await response.text();
    const sha256 = crypto.createHash("sha256").update(body).digest("hex");
    const title = body.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim().slice(0, 180) || null;
    const id = crypto.randomUUID();
    const db = await getDb();
    await db.run(
      `INSERT INTO hq_ip_evidence (id, url, captured_at, http_status, content_type, sha256, title_excerpt, published, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      id,
      opts.url,
      new Date().toISOString(),
      response.status,
      response.headers.get("content-type")?.slice(0, 120) || null,
      sha256,
      title,
      opts.actorEmail,
    );
    await audit("capture_evidence", opts.actorEmail, opts.url);
    return { ok: true, message: "Captured genuine ifcdc.org response metadata (URL, date, hash). Not a fabricated screenshot.", id };
  } catch {
    return { ok: false, message: "Could not capture the ifcdc.org URL. Evidence was not stored." };
  } finally {
    clearTimeout(timer);
  }
}

export async function publishEvidence(id: string, actorEmail: string, published: boolean): Promise<{ ok: boolean; message: string }> {
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  const row = await db.get("SELECT id FROM hq_ip_evidence WHERE id = ?", id);
  if (!row) return { ok: false, message: "Evidence record not found." };
  const now = new Date().toISOString();
  await db.run(
    `UPDATE hq_ip_evidence SET published = ?, published_at = ?, published_by = ? WHERE id = ?`,
    published ? 1 : 0,
    published ? now : null,
    published ? actorEmail : null,
    id,
  );
  await audit(published ? "publish_evidence" : "unpublish_evidence", actorEmail, id);
  return { ok: true, message: published ? "Founder published this use-evidence record." : "Evidence unpublished." };
}

export async function upsertDeadline(opts: {
  label: string;
  dueAt: string | null;
  notes: string;
  actorEmail: string;
}): Promise<void> {
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  await db.run(
    `INSERT INTO hq_ip_deadlines (id, label, due_at, source, notes, updated_at) VALUES (?, ?, ?, 'founder', ?, ?)`,
    crypto.randomUUID(),
    opts.label.trim().slice(0, 180),
    opts.dueAt,
    opts.notes.trim().slice(0, 1000),
    new Date().toISOString(),
  );
  await audit("deadline_add", opts.actorEmail, opts.label);
}

let schedulerStarted = false;

export function startIntellectualPropertyScheduler(): void {
  if (schedulerStarted || process.env.NODE_ENV === "test") return;
  schedulerStarted = true;
  const tick = () => {
    void refreshTsdr({ actorEmail: "system@ifcdc.org", source: "scheduled" }).catch(() => undefined);
    void probeOdpConnection({
      actorEmail: "system@ifcdc.org",
      source: "scheduled",
      enforceGuards: true,
      scope: "serial",
    }).catch(() => undefined);
    void maybeSendDeadlineAlerts().catch(() => undefined);
  };
  setTimeout(tick, MIN_TSDR_SCHEDULED_INTERVAL_MS);
  setInterval(tick, MIN_TSDR_SCHEDULED_INTERVAL_MS);
}

async function ingestDocumentIndex(): Promise<void> {
  const priorFingerprint = await lastDocumentFingerprint();
  const docs = await fetchTsdrDocumentIndex();
  if (!docs.ok || typeof docs.payload !== "string") return;
  const parsedDocs = parseDocumentIndexXml(docs.payload);
  const db = await getDb();
  await db.run("DELETE FROM hq_ip_documents WHERE source = ?", USPTO_TSDR_PUBLIC_URL);
  const retrievedAt = new Date().toISOString();
  for (const doc of parsedDocs) {
    await db.run(
      `INSERT INTO hq_ip_documents (id, title, document_code, official_date, source, retrieved_at, verification_status) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      doc.title.slice(0, 300),
      doc.code,
      doc.date,
      USPTO_TSDR_PUBLIC_URL,
      retrievedAt,
      "live_read",
    );
  }
  const nextFingerprint = fingerprintDocumentList(parsedDocs);
  if (priorFingerprint && nextFingerprint && priorFingerprint !== nextFingerprint) {
    await notifyMeaningfulChange(
      `Official TSDR document list changed for serial ${IFCDC_TRADEMARK_SERIAL}. Review the Documents tab on public TSDR. This desk does not file.`,
      `docs:${nextFingerprint}`,
    );
  }
}

export async function persistSouDeadlineFromTsdr(
  parsed: ReturnType<typeof parseTsdrSnapshot>,
  opts?: { verification?: IpNoaVerificationMethod },
): Promise<{
  active: boolean;
  dueAt: string | null;
  source: string;
}> {
  const reconciled = reconcileSouOrExtensionDeadline(parsed, IFCDC_TRADEMARK_SERIAL, opts);
  const db = await getDb();
  const now = new Date().toISOString();
  const existing = await db.get<{ due_at: string | null; source: string | null }>(
    "SELECT due_at, source FROM hq_ip_deadlines WHERE id = ?",
    SOU_OR_EXTENSION_DEADLINE_ID,
  );
  if (
    opts?.verification !== "manual_founder_verification" &&
    reconciled.source === "unverified" &&
    !reconciled.noticeOfAllowanceDate &&
    String(existing?.source || "").startsWith("founder_verified")
  ) {
    return { active: Boolean(existing?.due_at), dueAt: existing?.due_at ?? null, source: existing?.source || "founder_verified_noa" };
  }
  await db.run("DELETE FROM hq_ip_deadlines WHERE id = ?", SOU_OR_EXTENSION_DEADLINE_ID);
  await db.run(
    `INSERT INTO hq_ip_deadlines (id, label, due_at, source, notes, updated_at, due_at_authority, noa_authority, granted_extension_count, classification_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    SOU_OR_EXTENSION_DEADLINE_ID,
    "Statement of Use or Extension of Time",
    reconciled.active ? reconciled.dueAt : null,
    reconciled.source,
    reconciled.reason,
    now,
    reconciled.dueAtAuthority,
    reconciled.noticeOfAllowanceAuthority,
    reconciled.grantedExtensionCount,
    JSON.stringify({
      formula: reconciled.formula,
      recommendation: reconciled.recommendation,
      recommendationAuthority: reconciled.recommendationAuthority,
      noticeOfAllowanceDate: reconciled.noticeOfAllowanceDate,
      dueAtAuthority: reconciled.dueAtAuthority,
      noticeOfAllowanceAuthority: reconciled.noticeOfAllowanceAuthority,
      noaVerificationMethod: reconciled.noaVerificationMethod,
    }),
  );
  if (!reconciled.active || (existing?.due_at && reconciled.dueAt && existing.due_at !== reconciled.dueAt)) {
    await db.run("DELETE FROM hq_ip_deadline_alerts WHERE deadline_id = ?", SOU_OR_EXTENSION_DEADLINE_ID);
  }
  return { active: reconciled.active, dueAt: reconciled.dueAt, source: reconciled.source };
}

async function retrieveOfficialDocumentBundle(actorEmail: string | null): Promise<void> {
  const pdf = await fetchTsdrDocumentBundlePdf();
  const db = await getDb();
  await db.run("DELETE FROM hq_ip_documents WHERE source = ?", "tsdr_casedocs_pdf");
  if (!pdf.ok || !pdf.bytes) {
    await db.run(
      `INSERT INTO hq_ip_documents (id, title, document_code, official_date, source, retrieved_at, local_path, sha256, byte_length, verification_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      "Notice of Allowance PDF unverified — TSDR casedocs bundle.pdf was not retrieved (XML/metadata-only until a live PDF GET succeeds)",
      "NOA",
      null,
      "tsdr_casedocs_pdf",
      new Date().toISOString(),
      null,
      null,
      null,
      "unverified",
    );
    await audit("tsdr_docs_pdf", actorEmail, pdf.error || "unverified");
    return;
  }
  const dir = path.join(getDataDir(), "ip", IFCDC_TRADEMARK_SERIAL);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* best-effort private HQ data dir */
  }
  const filePath = path.join(dir, "tsdr-casedocs-bundle.pdf");
  fs.writeFileSync(filePath, pdf.bytes, { mode: 0o600 });
  const sha256 = crypto.createHash("sha256").update(pdf.bytes).digest("hex");
  await db.run(
    `INSERT INTO hq_ip_documents (id, title, document_code, official_date, source, retrieved_at, local_path, sha256, byte_length, verification_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    "TSDR official casedocs bundle (includes Notice of Allowance if present on the case)",
    "BUNDLE",
    null,
    "tsdr_casedocs_pdf",
    new Date().toISOString(),
    filePath,
    sha256,
    pdf.bytes.length,
    "stored",
  );
  await audit("tsdr_docs_pdf", actorEmail, `stored ${pdf.bytes.length} bytes sha256=${sha256}`);
}

const inFlightConnectionTests = { tsdr: false, odp: false };
const lastConnectionTestAt = { tsdr: 0, odp: 0 };

export function resetIntellectualPropertyConnectionGuards(): void {
  inFlightConnectionTests.tsdr = false;
  inFlightConnectionTests.odp = false;
  lastConnectionTestAt.tsdr = 0;
  lastConnectionTestAt.odp = 0;
  resetOdpProbeGenerations();
}

export function intellectualPropertyConnectionGuardState(): {
  tsdrInFlight: boolean;
  odpInFlight: boolean;
} {
  return { tsdrInFlight: inFlightConnectionTests.tsdr, odpInFlight: inFlightConnectionTests.odp };
}

function acquireConnectionTest(
  connector: "tsdr" | "odp",
  opts?: { ignoreCooldown?: boolean },
): { ok: true } | { ok: false; connectivity: TsdrConnectivity; message: string } {
  if (inFlightConnectionTests[connector]) {
    return {
      ok: false,
      connectivity: "unverified",
      message: `${connector.toUpperCase()} connection test already in flight. Overlapping probes are rejected.`,
    };
  }
  const elapsed = Date.now() - lastConnectionTestAt[connector];
  if (!opts?.ignoreCooldown && lastConnectionTestAt[connector] > 0 && elapsed < CONNECTION_TEST_COOLDOWN_MS) {
    const wait = Math.ceil((CONNECTION_TEST_COOLDOWN_MS - elapsed) / 1000);
    return {
      ok: false,
      connectivity: "unverified",
      message: `${connector.toUpperCase()} connection test cooldown (${CONNECTION_TEST_COOLDOWN_MS / 1000}s). Retry in ${wait}s.`,
    };
  }
  inFlightConnectionTests[connector] = true;
  return { ok: true };
}

function releaseConnectionTest(connector: "tsdr" | "odp", probed = true): void {
  inFlightConnectionTests[connector] = false;
  if (probed) lastConnectionTestAt[connector] = Date.now();
}

async function persistOdpSnapshot(result: OdpReadResult): Promise<boolean> {
  if (result.stale) return false;
  const prior = await lastOdpAttempt(result.kind);
  const priorFinish = odpFinishTime(prior ?? undefined);
  if (priorFinish && result.finishedAt && priorFinish > result.finishedAt) return false;
  const db = await getDb();
  await db.run(
    `INSERT INTO hq_ip_odp_snapshots (
      id, connectivity, http_status, error, count, fetched_at, payload_json, fingerprint,
      probe_kind, classification, request_identifier, error_details_json, content_type, body_kind, path,
      started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    result.connectivity,
    result.httpStatus,
    result.ok ? null : result.error,
    result.count,
    result.fetchedAt,
    result.payload && result.bodyKind === "json" ? JSON.stringify(result.payload).slice(0, 200_000) : null,
    result.fingerprint,
    result.kind,
    result.classification,
    result.requestIdentifier,
    result.errorDetails != null ? JSON.stringify(result.errorDetails).slice(0, 4000) : null,
    result.contentType,
    result.bodyKind,
    result.path,
    result.startedAt,
    result.finishedAt,
  );
  return true;
}

export async function probeOdpConnection(opts: {
  actorEmail: string | null;
  source?: "manual" | "scheduled" | "connection_test";
  enforceGuards?: boolean;
  scope?: "auth" | "serial" | "auth_and_serial";
}): Promise<{
  connectivity: TsdrConnectivity;
  classification: OdpProbeClassification;
  message: string;
  auth?: ReturnType<typeof odpProbeView>;
  serial?: ReturnType<typeof odpProbeView> | null;
}> {
  await ensureIntellectualPropertyTables();
  const guards = opts.enforceGuards === true || opts.source === "connection_test";
  if (guards) {
    const gate = acquireConnectionTest("odp");
    if (!gate.ok) {
      return { ...gate, classification: "unverified" };
    }
  }
  try {
  const priorSerial = await lastSuccessfulOdp("serial");
  const scope = opts.scope ?? "auth_and_serial";
  let authResult: OdpReadResult | null = null;
  if (scope !== "serial") {
    authResult = await fetchOdpTrademarkDecisions("auth");
    if (!authResult.stale) {
      await persistOdpSnapshot(authResult);
      await audit(
        "odp_auth_probe",
        opts.actorEmail,
        `${authResult.classification} HTTP ${authResult.httpStatus ?? "none"}`,
      );
    }
  }

  let serialResult: OdpReadResult | null = null;
  const authLive = authResult && !authResult.stale ? odpClassificationIsLive(authResult.classification) : false;
  if (scope === "serial" || (scope === "auth_and_serial" && authLive)) {
    serialResult = await fetchOdpTrademarkDecisions("serial");
    if (!serialResult.stale) {
      await persistOdpSnapshot(serialResult);
      await audit(
        "odp_serial_probe",
        opts.actorEmail,
        `${serialResult.classification} HTTP ${serialResult.httpStatus ?? "none"}`,
      );
    }
    if (
      !serialResult.stale &&
      serialResult.ok &&
      priorSerial?.fingerprint &&
      serialResult.fingerprint &&
      priorSerial.fingerprint !== serialResult.fingerprint
    ) {
      await notifyMeaningfulChange(
        `ODP Trademark Decisions and Proceedings payload changed for serial ${IFCDC_TRADEMARK_SERIAL}. Opposition or extension proceedings may be present. Review ODP and TSDR. This desk does not file.`,
        `odp:${serialResult.fingerprint}`,
      );
    }
  }

  void import("./integrationsHubEngine")
    .then((m) => m.invalidateIntegrationsHubCache())
    .catch(() => undefined);

  const authForView = authResult && !authResult.stale ? authResult : null;
  const serialForView = serialResult && !serialResult.stale ? serialResult : null;
  const authView = authForView
    ? odpProbeView(
        {
          connectivity: authForView.connectivity,
          http_status: authForView.httpStatus,
          error: authForView.error,
          count: authForView.count,
          fetched_at: authForView.fetchedAt,
          started_at: authForView.startedAt,
          finished_at: authForView.finishedAt,
          fingerprint: authForView.fingerprint,
          probe_kind: authForView.kind,
          classification: authForView.classification,
          request_identifier: authForView.requestIdentifier,
          error_details_json: authForView.errorDetails != null ? JSON.stringify(authForView.errorDetails) : null,
          content_type: authForView.contentType,
          body_kind: authForView.bodyKind,
          path: authForView.path,
        },
        "auth",
      )
    : authResult?.stale
      ? odpProbeView((await lastOdpAttempt("auth")) ?? undefined, "auth")
      : undefined;
  const serialView = serialForView
    ? odpProbeView(
        {
          connectivity: serialForView.connectivity,
          http_status: serialForView.httpStatus,
          error: serialForView.error,
          count: serialForView.count,
          fetched_at: serialForView.fetchedAt,
          started_at: serialForView.startedAt,
          finished_at: serialForView.finishedAt,
          fingerprint: serialForView.fingerprint,
          probe_kind: serialForView.kind,
          classification: serialForView.classification,
          request_identifier: serialForView.requestIdentifier,
          error_details_json: serialForView.errorDetails != null ? JSON.stringify(serialForView.errorDetails) : null,
          content_type: serialForView.contentType,
          body_kind: serialForView.bodyKind,
          path: serialForView.path,
        },
        "serial",
      )
    : serialResult?.stale
      ? odpProbeView((await lastOdpAttempt("serial")) ?? undefined, "serial")
      : null;

  const live = Boolean(
    (authView && odpClassificationIsLive(authView.classification)) ||
      (serialView && odpClassificationIsLive(serialView.classification)),
  );
  const headline = serialView && authView
    ? `Auth: ${authView.label}. Serial ${IFCDC_TRADEMARK_SERIAL}: ${serialView.label}. Independent of TSDR.`
    : serialView
      ? `Serial ${IFCDC_TRADEMARK_SERIAL}: ${serialView.label}. Independent of TSDR.`
      : authView && odpClassificationIsLive(authView.classification)
        ? `Auth: ${authView.label}. Serial probe skipped (auth-only). Independent of TSDR.`
        : authResult?.error || `Auth: ${authView?.label ?? "unverified"}. Serial ${IFCDC_TRADEMARK_SERIAL} not probed.`;

  return {
    connectivity: live ? "live_read" : "unverified",
    classification: serialView?.classification ?? authView?.classification ?? "unverified",
    message: headline,
    auth: authView,
    serial: serialView,
  };
  } finally {
    if (guards) releaseConnectionTest("odp");
  }
}

export async function probeTsdrConnection(opts: {
  actorEmail: string | null;
  enforceGuards?: boolean;
}): Promise<{ connectivity: TsdrConnectivity; message: string }> {
  await ensureIntellectualPropertyTables();
  const guards = opts.enforceGuards === true;
  if (guards) {
    const gate = acquireConnectionTest("tsdr");
    if (!gate.ok) return gate;
  }
  try {
  const result = await fetchTsdrCaseStatus();
  const parsed = result.ok ? parseTsdrSnapshot(result.payload) : parseTsdrSnapshot(null);
  await persistSnapshot({
    connectivity: result.connectivity,
    httpStatus: result.httpStatus,
    error: result.error,
    payload: result.payload,
    fingerprint: fingerprintTsdrChange(parsed),
    source: "connection_test",
  });
  await audit("tsdr_probe", opts.actorEmail, result.ok ? "live_read" : result.error || "unverified");
  if (result.ok) {
    await persistSouDeadlineFromTsdr(parsed);
  }
  return {
    connectivity: result.connectivity,
    message: result.ok
      ? "TSDR connection probe succeeded (casestatus live read). Independent of ODP."
      : result.error || "TSDR unverified",
  };
  } finally {
    if (guards) releaseConnectionTest("tsdr");
  }
}

async function reserveDeadlineChannel(
  deadlineId: string,
  windowDays: number,
  dueAt: string,
  channel: "in_app" | "email",
): Promise<boolean> {
  const db = await getDb();
  let began = false;
  try {
    await db.exec("BEGIN IMMEDIATE");
    began = true;
  } catch {
    began = false;
  }
  try {
    const reserved = await db.run(
      "INSERT OR IGNORE INTO hq_ip_deadline_alerts (deadline_id, window_days, due_at, sent_at, channel) VALUES (?, ?, ?, ?, ?)",
      deadlineId,
      windowDays,
      dueAt,
      new Date().toISOString(),
      channel,
    );
    if (began) await db.exec("COMMIT");
    return (reserved.changes ?? 0) > 0;
  } catch (error) {
    if (began) {
      try {
        await db.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
    }
    throw error;
  }
}

export async function maybeSendDeadlineAlerts(): Promise<{
  sent: number;
  skipped: number;
  failed: number;
  inAppDelivered: number;
  emailDelivered: number;
}> {
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  const row = await db.get<{ id: string; due_at: string; source: string }>(
    "SELECT id, due_at, source FROM hq_ip_deadlines WHERE id = ?",
    SOU_OR_EXTENSION_DEADLINE_ID,
  );
  const counts = { sent: 0, skipped: 0, failed: 0, inAppDelivered: 0, emailDelivered: 0 };
  const alertableSources = new Set([
    "tsdr_noa",
    "tsdr_extension",
    "founder_verified_noa",
    "founder_verified_extension",
  ]);
  if (!row?.due_at || !alertableSources.has(row.source)) return counts;
  const dueMs = Date.parse(`${row.due_at}T00:00:00Z`);
  if (!Number.isFinite(dueMs)) return counts;
  const daysUntil = Math.ceil((dueMs - Date.now()) / 86_400_000);
  if (daysUntil < 0) return counts;
  const founder = getSuperAdminEmail();
  for (const window of DEADLINE_ALERT_WINDOWS_DAYS) {
    if (daysUntil > window) {
      counts.skipped += 1;
      continue;
    }
    const summary = `IFCDC℠ Statement of Use or Extension of Time calculated due ${row.due_at} (${daysUntil} day(s) remaining; ${window}-day window). Calculated from confirmed NOA using TMEP 1108.01 — not USPTO-stated requirement text unless TSDR includes that due date. Serial ${IFCDC_TRADEMARK_SERIAL} is not a registration number. This desk does not file or pay.`;
    const inAppInserted = await reserveDeadlineChannel(row.id, window, row.due_at, "in_app");
    if (inAppInserted) {
      await enqueueNotification({
        type: "alert",
        title: `USPTO deadline — ${window} days`,
        message: summary,
        priority: "high",
        channel: "in_app",
        targetEmail: founder,
        path: "/hq/intellectual-property",
      });
      counts.inAppDelivered += 1;
    }
    const emailReserved = await reserveDeadlineChannel(row.id, window, row.due_at, "email");
    if (!emailReserved) {
      counts.skipped += 1;
      continue;
    }
    const mail = await alertMailer({
      to: founder,
      channel: "email",
      subject: `IFCDC trademark — ${window}-day USPTO deadline notice`,
      body: `${summary}\n\nIntellectual Property Center: /hq/intellectual-property\nOfficial TSDR: ${USPTO_TSDR_PUBLIC_URL}`,
    }).catch((error: unknown) => ({
      success: false as const,
      error: error instanceof Error ? error.message : "notification send failed",
    }));
    if (!mail.success) {
      console.error("IP Center deadline email was not delivered", window, mail.error || "unknown error");
      await db.run(
        "DELETE FROM hq_ip_deadline_alerts WHERE deadline_id = ? AND window_days = ? AND due_at = ? AND channel = 'email'",
        row.id,
        window,
        row.due_at,
      );
      counts.failed += 1;
      continue;
    }
    await audit("deadline_alert", "system@ifcdc.org", `${window} days due ${row.due_at} email`);
    counts.emailDelivered += 1;
    counts.sent += 1;
  }
  return counts;
}

export async function importFounderOfficialDocument(opts: {
  actorEmail: string;
  fileName: string;
  base64: string;
}): Promise<{ ok: boolean; message: string; id?: string }> {
  await ensureIntellectualPropertyTables();
  const payload = opts.base64.includes(",") ? opts.base64.split(",").pop()! : opts.base64;
  let bytes: Buffer;
  try {
    bytes = Buffer.from(payload, "base64");
  } catch {
    return { ok: false, message: "Invalid file encoding." };
  }
  const validated = validateFounderUsptoImport(bytes, opts.fileName);
  if (!validated.ok) return { ok: false, message: validated.error };
  const dir = path.join(getDataDir(), "ip", IFCDC_TRADEMARK_SERIAL);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* best-effort */
  }
  const capturedAt = new Date().toISOString();
  const storedName = `${capturedAt.replace(/[:.]/g, "-")}-${validated.safeName}`;
  const filePath = path.join(dir, storedName);
  fs.writeFileSync(filePath, bytes, { mode: 0o600 });
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const id = crypto.randomUUID();
  const db = await getDb();
  await db.run(
    `INSERT INTO hq_ip_documents (id, title, document_code, official_date, source, retrieved_at, local_path, sha256, byte_length, verification_status, original_filename, imported_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    `Founder import: ${validated.safeName}`,
    validated.kind.toUpperCase(),
    null,
    "manual_founder_import",
    capturedAt,
    filePath,
    sha256,
    bytes.length,
    "hash_type_checked",
    opts.fileName.replace(/\\/g, "/").split("/").pop() || validated.safeName,
    opts.actorEmail,
  );
  await audit(
    "manual_founder_import",
    opts.actorEmail,
    `source=manual_founder_import captured=${capturedAt} file=${opts.fileName} sha256=${sha256} bytes=${bytes.length}`,
  );
  return {
    ok: true,
    message: `Stored official USPTO ${validated.kind.toUpperCase()} under data/ip/${IFCDC_TRADEMARK_SERIAL} (gitignored, 0700). Hash and type checked. Import is not a live TSDR API read and does not start the TMEP clock until Founder confirms a genuine Notice of Allowance.`,
    id,
  };
}

export async function confirmFounderVerifiedNoa(opts: {
  actorEmail: string;
  documentId: string;
  confirm: boolean;
}): Promise<{ ok: boolean; message: string }> {
  if (opts.confirm !== true) {
    return { ok: false, message: "Founder confirmation is required before using an imported NOA for deadline tracking." };
  }
  await ensureIntellectualPropertyTables();
  const db = await getDb();
  const doc = await db.get<{
    id: string;
    source: string;
    local_path: string | null;
    original_filename: string | null;
  }>("SELECT id, source, local_path, original_filename FROM hq_ip_documents WHERE id = ?", opts.documentId);
  if (!doc || doc.source !== "manual_founder_import") {
    return { ok: false, message: "Confirm only a Founder-imported official USPTO PDF or XML." };
  }
  if (doc.local_path && fs.existsSync(doc.local_path)) {
    const bytes = fs.readFileSync(doc.local_path);
    const head = bytes.subarray(0, 5).toString("latin1");
    if (!head.startsWith("%PDF")) {
      const xml = bytes.toString("utf8");
      const extracted = extractNoticeOfAllowanceDateFromOfficialXml(xml);
      if (extracted && extracted !== IFCDC_NOA_DATE_CONFIRMED) {
        return {
          ok: false,
          message: `Imported XML NOA date ${extracted} does not match the preserved official NOA date ${IFCDC_NOA_DATE_CONFIRMED}.`,
        };
      }
    }
  }
  const now = new Date().toISOString();
  await db.run(
    `UPDATE hq_ip_documents SET verification_status = ?, founder_confirmed_at = ?, founder_confirmed_by = ? WHERE id = ?`,
    "founder_confirmed",
    now,
    opts.actorEmail,
    opts.documentId,
  );
  await audit("founder_confirm_noa", opts.actorEmail, `document=${opts.documentId} noa=${IFCDC_NOA_DATE_CONFIRMED}`);
  const attempt = await lastAttempt();
  const live = await lastSuccessfulSnapshot();
  const liveParsed = parseStoredPayload(live?.payload_json);
  if (attempt?.connectivity === "live_read" && liveParsed.noticeOfAllowanceDate) {
    await persistSouDeadlineFromTsdr(liveParsed);
    return {
      ok: true,
      message:
        "Founder confirmed the imported official NOA. Live TSDR API verification already supplies the NOA date. The imported file is not a live API read.",
    };
  }
  const persisted = await persistSouDeadlineFromTsdr(
    parseTsdrSnapshot({ noticeOfAllowanceDate: IFCDC_NOA_DATE_CONFIRMED }),
    { verification: "manual_founder_verification" },
  );
  return {
    ok: true,
    message: `Founder confirmed official NOA ${IFCDC_NOA_DATE_CONFIRMED} (manual Founder verification, not live TSDR API). Calculated SOU/extension due ${persisted.dueAt} remains a calculated TMEP date.`,
  };
}

export function usptoHubCardStatus(): { status: "not_configured" | "degraded"; healthy: false; message: string } {
  if (!tsdrKeyConfigured()) {
    return {
      status: "not_configured",
      healthy: false,
      message: "USPTO TSDR key not configured. Connection health is unverified — never Connected.",
    };
  }
  return {
    status: "degraded",
    healthy: false,
    message: "USPTO TSDR is read-only. Hub GET does not probe. Connection health is the last probe, not a cached live payload.",
  };
}

export function usptoOdpHubCardStatus(classification: OdpProbeClassification | null): {
  status: "not_configured" | "connected" | "degraded";
  healthy: boolean;
  message: string;
} {
  if (!odpKeyConfigured()) {
    return {
      status: "not_configured",
      healthy: false,
      message: "USPTO_ODP_API_KEY is not configured. ODP is separate from TSDR.",
    };
  }
  if (classification && odpClassificationIsLive(classification)) {
    return {
      status: "connected",
      healthy: true,
      message: odpClassificationLabel(classification),
    };
  }
  if (classification === "authentication_failed") {
    return {
      status: "degraded",
      healthy: false,
      message: "Authentication failed (401/403 or missing key). ODP key is not the TSDR key.",
    };
  }
  if (classification === "rate_limited") {
    return { status: "degraded", healthy: false, message: "Rate limited (HTTP 429)." };
  }
  if (classification === "endpoint_unavailable") {
    return {
      status: "degraded",
      healthy: false,
      message: "Endpoint unavailable (5xx, HTML/SPA 404, or unclassified 404).",
    };
  }
  return {
    status: "degraded",
    healthy: false,
    message:
      "ODP key is configured but Trademark Decisions are unverified until Founder Test ODP. Hub GET does not auto-probe api.uspto.gov.",
  };
}
