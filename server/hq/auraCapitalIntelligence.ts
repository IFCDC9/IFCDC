/**
 * AURA Capital Intelligence — paper-trading engine (isolated development).
 *
 * Module gate: AURA_CAPITAL_ENABLED defaults FALSE and independently gates
 * initialization, webhook ingestion, monitor execution, and notifications.
 * It is distinct from the unconditional live brokerage hard-block.
 *
 * Live brokerage is UNCONDITIONALLY HARD-BLOCKED, even if
 * AURA_CAPITAL_LIVE_TRADING_ENABLED=true. Nonprofit / grant / donation /
 * payroll / operating ledgers are never written. Webhook secrets live in env only.
 *
 * First paper pilot is LONG-ONLY: TradingView strategy.order.action sell/close
 * may flatten an existing long; shorts and reverse-to-short are rejected.
 *
 * Webhook auth: HMAC over the original raw body (X-IFCDC-Capital-Signature sha256).
 * Parsed JSON must never be re-serialized for HMAC. A JSON passphrase is NOT HMAC.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import sqlite3 from "sqlite3";
import { open, type Database } from "sqlite";
import { getDb } from "../db";
import { logHqAudit } from "./hqAuditLog";
import { getFounderEmail } from "./auraFounderTrustEngine";
import { getGrantsOperatorEmail } from "../config/credentials";
import { sendFounderSecuritySms, sendHqNotification } from "../lib/notifications";
import { enqueueNotification, listHqQueueInboxForViewer } from "./notificationQueue";
import { parsePostmarkOutboundReceipt, parseTwilioMessageReceipt } from "./notificationTestCenterEngine";
import { readPostmarkServerToken } from "../lib/transactionalEmail";
import {
  applyPaperFillSimulation,
  getLiveReadinessSnapshot,
  CAPITAL_LIVE_READINESS_LEDGER_NAMESPACE,
  CAPITAL_LIVE_READINESS_FUND_CLASS,
} from "./auraCapitalLiveReadiness";
import { probeAlpacaPaperConnectivity, probeAlpacaPaperTlsVerifyOn } from "./auraCapitalBrokerage";
import {
  ALPACA_PAPER_VENUE,
  cancelOutstandingHmacAlpacaPaperOrders,
  isAlpacaPaperHmacRoutingEnabled,
  routeHmacSignalToAlpacaPaper,
} from "./auraCapitalAlpacaPaperRouting";

export const CAPITAL_MODULE = "aura_capital_intelligence";
export const CAPITAL_STRATEGY = "IFCDC Capital Engine V5 Breakout Trend";
export const CAPITAL_SYMBOL = "SPY";
export const CAPITAL_TIMEFRAME = "1h";
export const CAPITAL_EXCHANGE_DEFAULT = "NYSE";
export const CAPITAL_LEDGER_NAMESPACE = "AURA_CAPITAL_PAPER";
export const CAPITAL_FUND_CLASS = "FOUNDER_PERSONAL_PAPER_TRADING";
export const CAPITAL_WEBHOOK_PATH = "/api/hq/webhooks/tradingview/capital-engine";
export const LIVE_TRADING_HARD_BLOCK = true;
export const HMAC_HEADER_NAME = "X-IFCDC-Capital-Signature";
export const HMAC_SCHEME = "sha256";
export const PASSPHRASE_EQUIVALENT_TO_HMAC = false;
export const TRADINGVIEW_NATIVE_SETS_HMAC_HEADERS = false;
/** TradingView `interval: "1"` is 1 minute, not 1 hour. Only explicit 60 / 1h / 60m map to 1h. */
export const CAPITAL_ACCEPTED_HOUR_INTERVALS = ["60", "1h", "60m"] as const;
export const CAPITAL_PAPER_PILOT = "LONG_ONLY" as const;
export const CAPITAL_WEBHOOK_MAX_BYTES = 32 * 1024;
export const CAPITAL_NOTIFY_FOUNDER_ONLY = true;

/** Nonprofit / operating namespaces this paper engine must never touch. */
export const FORBIDDEN_LEDGER_NAMESPACES = [
  "IFCDC_GRANTS",
  "GRANTS",
  "DONATIONS",
  "PAYROLL",
  "OPERATING",
  "IFCDC_OPERATING",
  "NONPROFIT",
] as const;

export const FORBIDDEN_FUND_CLASSES = [
  "GRANT",
  "GRANTS",
  "DONATION",
  "DONATIONS",
  "PAYROLL",
  "OPERATING",
  "NONPROFIT",
  "IFCDC_OPERATING",
] as const;

const NONPROFIT_TABLES = [
  "finance_expenses",
  "finance_purchase_orders",
  "grant_opportunities",
  "donations",
  "payroll_runs",
  "payroll_entries",
] as const;

const ALLOWED_EXCHANGES = new Set(["NYSE", "ARCA", "NYSEARCA", "NYSE_ARCA", "AMEX", "BATS"]);

export type CapitalAction = "buy" | "sell" | "close";

export interface CapitalSignal {
  strategy: string;
  ticker: string;
  exchange: string;
  interval: string;
  action: CapitalAction;
  qty: number;
  price: number;
  priceSource: "order_price" | "close_fallback";
  timeIso: string;
  orderId: string | null;
  deliveryKey: string | null;
  orderIdentityKey: string;
  dedupeKey: string;
  authMethod?: "hmac" | "passphrase" | "none" | string | null;
}

export interface WebhookAuthResult {
  ok: boolean;
  method: "hmac" | "passphrase" | "none";
  reason: string;
}

export interface IngressContract {
  hmacRequired: true;
  passphraseEquivalentToHmac: false;
  nativeTradingViewSetsHmacHeaders: false;
    hmacHeader: typeof HMAC_HEADER_NAME;
    ingressProofHeader: typeof INGRESS_PROOF_HEADER_NAME;
    hmacScheme: typeof HMAC_SCHEME;
    recommendedPath: "trusted_ingress_mtls_then_hmac";
    steps: string[];
}

export interface IngestResult {
  status: number;
  accepted: boolean;
  queued?: boolean;
  duplicate?: boolean;
  duplicateKind?: "delivery" | "order" | null;
  blocked?: boolean;
  paper?: { filled: boolean; reason: string; orderId?: string; fillPrice?: number; executedQty?: number };
  error?: string;
  signalId?: string;
  liveTrading: { enabled: false; hardBlock: true; reason: string };
}

type CapitalNotifyEvent = { kind: string; title: string; message: string; dedupeKey?: string };
type CapitalChannelName = "email" | "sms" | "hq";
type CapitalChannelState = "accepted" | "delivered" | "failed" | "skipped" | "available_in_founder_inbox";

interface CapitalChannelResult {
  channel: CapitalChannelName;
  state: CapitalChannelState;
  error?: string;
  messageId?: string | null;
  attempts?: number;
}

interface CapitalNotifySendResult {
  ok?: boolean;
  success?: boolean;
  error?: string;
  messageId?: string;
  providerResponse?: unknown;
  channels?: CapitalChannelResult[];
}

type CapitalNotify = (evt: CapitalNotifyEvent) => Promise<void | CapitalNotifySendResult>;

type CapitalChannelSenderResult = {
  success: boolean;
  messageId?: string | null;
  error?: string;
  providerResponse?: unknown;
  skipped?: boolean;
};

type CapitalChannelSenders = {
  email?: (input: { to: string; subject: string; body: string }) => Promise<CapitalChannelSenderResult>;
  sms?: (input: { to: string; body: string }) => Promise<CapitalChannelSenderResult>;
  hq?: (input: { targetEmail: string; title: string; message: string }) => Promise<CapitalChannelSenderResult>;
};

export type CapitalNotifyOutcome =
  | "delivered"
  | "accepted"
  | "duplicate"
  | "failed"
  | "in_flight"
  | "exhausted"
  | "skipped"
  | "recorded";

export interface CapitalNotifyDelivery {
  outcome: CapitalNotifyOutcome;
  error?: string;
  reason?: string;
  channels?: CapitalChannelResult[];
}

export const CAPITAL_DB_FILENAME = "aura_capital_paper.sqlite";
/** Independent of the paper fill transaction — survives fill ROLLBACK. Not AT-30 / ifcdc.db. */
export const CAPITAL_SHUTDOWN_FILENAME = "aura_capital_shutdown.sqlite";
export const CAPITAL_NOTIFY_WINDOW_MS = 15 * 60 * 1000;
export const CAPITAL_TERMINAL_REJECT_PREFIX = "rejected_";
/** Frozen false — Capital backups are local-only and never mix with HQ/AT-30/grants uploads. */
export const CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED = false;
export const CAPITAL_BACKUP_SUBDIR = "aura_capital_backups";
/** HQ Render persistent disk (render.yaml IFCDC_DATA_DIR on ifcdc-hq). Read-only Capital backup source — never a restore destination. */
export const RENDER_IFCDC_DATA_DIR = "/opt/render/project/src/data";
export const CAPITAL_RECOVERY_INCOMPLETE_MARKER = "aura_capital_recovery_incomplete";
export const CAPITAL_INCOMPLETE_RECOVERY_ERROR = "incomplete_recovery_set";
export const INGRESS_PROOF_HEADER_NAME = "X-IFCDC-Capital-Ingress";
export const HQ_NONPROFIT_DB_FILENAME = "ifcdc.db";

let notifyImpl: CapitalNotify = defaultCapitalNotify;
let channelSendersForTests: CapitalChannelSenders | null = null;
let receiptFetchForTests: typeof fetch | null = null;
/** Single worker: webhook fills and recovery replay share this path. */
let capitalWorker: Promise<void> = Promise.resolve();
let paperOrderChain: Promise<unknown> = Promise.resolve();

function serializePaperOrder<T>(fn: () => Promise<T>): Promise<T> {
  const run = paperOrderChain.then(fn, fn);
  paperOrderChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
const paperBySignal = new Map<string, Promise<{ filled: boolean; reason: string; orderId?: string; fillPrice?: number }>>();
let crashHookForTests: string | null = null;
let capitalEmergencyShutdownLatch = false;
let capitalDb: Database | null = null;
let capitalOpening: Promise<Database> | null = null;
let capitalDbPathOpen: string | null = null;
let shutdownDb: Database | null = null;
let shutdownDbPathOpen: string | null = null;

export function getCapitalDbPath(): string {
  const dir = (process.env.IFCDC_DATA_DIR || "").trim() || path.join(process.cwd(), "data");
  return path.join(dir, CAPITAL_DB_FILENAME);
}

export function getCapitalShutdownPath(): string {
  const dir = (process.env.IFCDC_DATA_DIR || "").trim() || path.join(process.cwd(), "data");
  return path.join(dir, CAPITAL_SHUTDOWN_FILENAME);
}

export function getCapitalBackupDir(): string {
  const dir = (process.env.IFCDC_DATA_DIR || "").trim() || path.join(process.cwd(), "data");
  return path.join(dir, CAPITAL_BACKUP_SUBDIR);
}

function capitalDataDir(dir?: string): string {
  return resolveCanonicalPath(dir || (process.env.IFCDC_DATA_DIR || "").trim() || path.join(process.cwd(), "data"));
}

function recoveryIncompleteMarkerPath(dir: string): string {
  return path.join(dir, CAPITAL_RECOVERY_INCOMPLETE_MARKER);
}

function writeIncompleteRecoveryMarker(dir: string, reason: string, emergencyShutdown: boolean): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const payload = {
    incomplete: true,
    operational: false,
    reason: String(reason || CAPITAL_INCOMPLETE_RECOVERY_ERROR).slice(0, 500),
    emergencyShutdown: Boolean(emergencyShutdown),
    at: new Date().toISOString(),
  };
  fs.writeFileSync(recoveryIncompleteMarkerPath(dir), `${JSON.stringify(payload)}\n`);
}

function clearIncompleteRecoveryMarker(dir: string): void {
  const marker = recoveryIncompleteMarkerPath(dir);
  if (fs.existsSync(marker)) fs.unlinkSync(marker);
}

function readIncompleteRecoveryMarker(dir: string): { present: boolean; emergencyShutdown: boolean; reason?: string } {
  const marker = recoveryIncompleteMarkerPath(dir);
  if (!fs.existsSync(marker)) return { present: false, emergencyShutdown: false };
  try {
    const parsed = JSON.parse(fs.readFileSync(marker, "utf8")) as {
      emergencyShutdown?: boolean;
      reason?: string;
    };
    return {
      present: true,
      emergencyShutdown: Boolean(parsed.emergencyShutdown),
      reason: String(parsed.reason || CAPITAL_INCOMPLETE_RECOVERY_ERROR),
    };
  } catch {
    return { present: true, emergencyShutdown: false, reason: "incomplete_recovery_marker_unreadable" };
  }
}

export function getCapitalBackupContract() {
  return {
    sourceFilename: CAPITAL_DB_FILENAME,
    sourceFilenames: [CAPITAL_DB_FILENAME, CAPITAL_SHUTDOWN_FILENAME],
    sourceIfcdcDataDir: true,
    authorizedFromRenderPersistentStorage: true,
    isolatedFromHqNonprofitDb: true,
    hqNonprofitDbFilename: HQ_NONPROFIT_DB_FILENAME,
    neverMixGrantsAt30ProductionBackup: true,
    neverMixAt30V2HqBackups: true,
    neverUploadAt30R2: true,
    completeValidatedPaperAndShutdownRequired: true,
    partialRestoreNotOperational: true,
    incompleteRestoreCannotClearShutdown: true,
    shutdownLatchFilename: CAPITAL_SHUTDOWN_FILENAME,
    shutdownLatchIndependentOfFillTxn: true,
    preservesShutdownLatchInRecovery: true,
    atomicNoOverwrite: true,
    ifcdcDataDirCompatible: true,
    renderUploadEnabled: CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED,
    subdir: CAPITAL_BACKUP_SUBDIR,
    procedure: [
      "Authorized Capital backups read paper + shutdown sqlite from IFCDC_DATA_DIR (Render persistent disk). Never ifcdc.db.",
      "Verify source identity separately for aura_capital_paper.sqlite (paper ledger) and aura_capital_shutdown.sqlite (latch table).",
      "A recovery set is complete only when both files exist and pass identity, integrity_check, and paper accounting validation.",
      "Checkpoint WAL on aura_capital_paper.sqlite only. Shutdown latch uses DELETE journal and is vacuumed independently.",
      "VACUUM INTO a unique temp file, fsync, then link/rename onto a non-existing destination (atomic no-overwrite).",
      "Preserve both Capital SQLite files in one recovery set under aura_capital_backups (never ifcdc.db, grants, production, or AT-30 v2 HQ backup paths).",
      "Protect path aliases via realpath/symlink resolution before copy.",
      "Restore requires both validated backups into an isolated dest (never onto live /opt/render or in-place IFCDC_DATA_DIR paper+shutdown).",
      "Persist incomplete-recovery marker before restore starts; clear only after both paper and shutdown validate. Partial restore is not operational; keep the emergency latch.",
      "Open the restored paper file: PRAGMA integrity_check plus accounting reconciliation on actual rows/P&L. Open restored latch: integrity_check plus shutdown-table identity.",
      "CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED stays frozen false. Do not PUT Capital files to AT-30 R2.",
    ],
  };
}

function uniqueSiblingTemp(dest: string): string {
  const tmp = `${dest}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  if (fs.existsSync(tmp)) throw new Error("capital_backup_temp_collision");
  return tmp;
}

function atomicCommitNoOverwrite(tmpFile: string, destFile: string, role: string): void {
  if (fs.existsSync(destFile)) {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* ignore */
    }
    throw new Error(`capital_${role}_refuses_existing_destination`);
  }
  try {
    fs.linkSync(tmpFile, destFile);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "EEXIST") {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore */
      }
      throw new Error(`capital_${role}_refuses_existing_destination`);
    }
    if (code === "EXDEV") {
      try {
        fs.copyFileSync(tmpFile, destFile, fs.constants.COPYFILE_EXCL);
      } catch (copyErr) {
        const copyCode = (copyErr as NodeJS.ErrnoException)?.code;
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          /* ignore */
        }
        if (copyCode === "EEXIST") throw new Error(`capital_${role}_refuses_existing_destination`);
        throw copyErr;
      }
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore */
      }
      return;
    }
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* ignore */
    }
    throw error;
  }
  try {
    fs.unlinkSync(tmpFile);
  } catch {
    /* ignore */
  }
}

async function vacuumSqliteAtomicNoOverwrite(db: Database, destFile: string, role: string): Promise<void> {
  if (fs.existsSync(destFile)) throw new Error(`capital_${role}_refuses_existing_destination`);
  const tmp = uniqueSiblingTemp(destFile);
  try {
    await db.exec(`VACUUM INTO ${sqlLiteral(tmp)}`);
    fsyncFile(tmp);
    atomicCommitNoOverwrite(tmp, destFile, role);
  } catch (error) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    throw error;
  }
}

async function copySqliteAtomicNoOverwrite(sourceFile: string, destFile: string, role: string): Promise<void> {
  if (fs.existsSync(destFile)) throw new Error(`capital_${role}_refuses_existing_destination`);
  const connection = await open({ filename: sourceFile, driver: sqlite3.Database });
  try {
    await vacuumSqliteAtomicNoOverwrite(connection, destFile, role);
  } finally {
    await connection.close();
  }
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function resolveCanonicalPath(target: string): string {
  const abs = path.resolve(target);
  try {
    return fs.realpathSync(abs);
  } catch {
    const parent = path.dirname(abs);
    try {
      return path.join(fs.realpathSync(parent), path.basename(abs));
    } catch {
      return abs;
    }
  }
}

function posixNormalized(target: string): string {
  return resolveCanonicalPath(target).replace(/\\/g, "/").toLowerCase();
}

function isPathInside(target: string, root: string): boolean {
  const resolvedTarget = posixNormalized(target);
  const resolvedRoot = posixNormalized(root).replace(/\/+$/, "");
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(`${resolvedRoot}/`);
}

function isCapitalSqliteFileName(base: string): boolean {
  return (
    base === CAPITAL_DB_FILENAME ||
    base.startsWith("aura_capital_paper.") ||
    base === CAPITAL_SHUTDOWN_FILENAME ||
    base.startsWith("aura_capital_shutdown.")
  );
}

function isRenderPersistentPrefix(target: string): boolean {
  const resolved = posixNormalized(target);
  return resolved === "/opt/render" || /(^|\/)opt\/render(\/|$)/.test(resolved);
}

/** Live production paths that must not be restore destinations (in-place overwrite). */
export function isProductionDestination(target: string): boolean {
  const resolved = posixNormalized(target);
  if (isRenderPersistentPrefix(target)) return true;
  if (resolved.includes("ifcdc.db.prod")) return true;
  if (/(^|\/)prod(uction)?\//.test(resolved) && resolved.includes(HQ_NONPROFIT_DB_FILENAME)) return true;
  const liveDir = capitalDataDir();
  const liveRoot = posixNormalized(liveDir);
  const livePaper = posixNormalized(path.join(liveDir, CAPITAL_DB_FILENAME));
  const liveShutdown = posixNormalized(path.join(liveDir, CAPITAL_SHUTDOWN_FILENAME));
  if (resolved === liveRoot || resolved === livePaper || resolved === liveShutdown) return true;
  return false;
}

/**
 * Read-only Capital backup sources: paper + shutdown sqlite under the process
 * IFCDC_DATA_DIR or the HQ Render persistent disk (/opt/render/project/src/data).
 */
export function isAuthorizedCapitalBackupSource(target: string): boolean {
  const resolved = resolveCanonicalPath(target);
  const base = path.basename(resolved);
  if (!isCapitalSqliteFileName(base)) return false;
  if (isHqNonprofitOrAt30Path(resolved)) return false;
  return isPathInside(resolved, capitalDataDir()) || isPathInside(resolved, RENDER_IFCDC_DATA_DIR);
}

function refusesBackupDestination(target: string): boolean {
  if (isHqNonprofitOrAt30Path(target)) return true;
  if (!isProductionDestination(target)) return false;
  const backupDir = path.join(capitalDataDir(), CAPITAL_BACKUP_SUBDIR);
  const renderBackupDir = path.join(RENDER_IFCDC_DATA_DIR, CAPITAL_BACKUP_SUBDIR);
  return !(isPathInside(target, backupDir) || isPathInside(target, renderBackupDir));
}

async function openIsolatedSqlite(filename: string): Promise<Database> {
  return open({ filename, driver: sqlite3.Database });
}

export async function inspectCapitalPaperSqlite(sqliteFile: string): Promise<{
  ok: boolean;
  reason?: string;
  file: string;
  integrity: string;
  tables: string[];
  ledgerRows: number;
  fillCount: number;
  realizedPnl: number;
  cash: number;
  positionQty: number;
  ledgerNamespace: string | null;
}> {
  const file = resolveCanonicalPath(sqliteFile);
  const empty = {
    ok: false,
    file,
    integrity: "missing",
    tables: [] as string[],
    ledgerRows: 0,
    fillCount: 0,
    realizedPnl: 0,
    cash: 0,
    positionQty: 0,
    ledgerNamespace: null as string | null,
  };
  if (!fs.existsSync(file)) return { ...empty, reason: "sqlite_missing" };
  const identity = await assertCapitalPaperDbIdentity(file, "inspect");
  if (!identity.ok) return { ...empty, reason: identity.reason, integrity: identity.integrity || "identity_failed" };
  const db = await openIsolatedSqlite(file);
  try {
    const ic = await db.get<{ integrity_check: string }>("PRAGMA integrity_check");
    const integrity = String(ic?.integrity_check || "");
    const tableRows = await db.all<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
    );
    const tables = (Array.isArray(tableRows) ? tableRows : []).map((row) => row.name);
    const ledgerRows = Number(
      (await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM aura_capital_paper_ledger`))?.c ?? 0,
    );
    const fillCount = Number(
      (
        await db.get<{ c: number }>(
          `SELECT COUNT(*) as c FROM aura_capital_paper_ledger WHERE entry_type = 'paper_fill'`,
        )
      )?.c ?? 0,
    );
    const pos = await db.get<{ qty: number; realized_pnl: number }>(
      `SELECT qty, realized_pnl FROM aura_capital_paper_positions WHERE ticker = ? LIMIT 1`,
      CAPITAL_SYMBOL,
    );
    const cashRow = await db.get<{ cash_after: number }>(
      `SELECT cash_after FROM aura_capital_paper_ledger ORDER BY created_at DESC LIMIT 1`,
    );
    const nsRow = await db.get<{ ledger_namespace: string }>(
      `SELECT ledger_namespace FROM aura_capital_paper_ledger LIMIT 1`,
    );
    return {
      ok: integrity === "ok",
      reason: integrity === "ok" ? undefined : "integrity_check_failed",
      file,
      integrity,
      tables,
      ledgerRows,
      fillCount,
      realizedPnl: Number(pos?.realized_pnl ?? 0),
      cash: Number(cashRow?.cash_after ?? 0),
      positionQty: Number(pos?.qty ?? 0),
      ledgerNamespace: nsRow?.ledger_namespace || null,
    };
  } finally {
    await db.close();
  }
}

export async function reconcileInspectedCapitalPaper(sqliteFile: string): Promise<{
  ok: boolean;
  issues: string[];
  cash: number;
  positionQty: number;
  fillCount: number;
  ledgerFillCount: number;
  realizedPnl: number;
}> {
  const file = resolveCanonicalPath(sqliteFile);
  const db = await openIsolatedSqlite(file);
  try {
    const issues: string[] = [];
    const ic = await db.get<{ integrity_check: string }>("PRAGMA integrity_check");
    if (String(ic?.integrity_check) !== "ok") issues.push("integrity_check_failed");
    const rows = await db.all<{ amount: number; cash_after: number }>(
      `SELECT amount, cash_after FROM aura_capital_paper_ledger
       WHERE ledger_namespace = ? AND fund_class = ? ORDER BY created_at ASC`,
      CAPITAL_LEDGER_NAMESPACE,
      CAPITAL_FUND_CLASS,
    );
    const ledger = Array.isArray(rows) ? rows : [];
    let running = 0;
    for (const row of ledger) {
      running += Number(row.amount);
      if (Math.abs(running - Number(row.cash_after)) > 0.0001) {
        issues.push("ledger_cash_after_mismatch");
        break;
      }
    }
    const pos = await db.get<{ qty: number; realized_pnl: number }>(
      "SELECT qty, realized_pnl FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
      CAPITAL_SYMBOL,
      CAPITAL_LEDGER_NAMESPACE,
    );
    const qty = Number(pos?.qty ?? 0);
    if (qty < 0) issues.push("negative_position_not_allowed_long_only");
    const fillCount = Number(
      (
        await db.get<{ c: number }>(
          "SELECT COUNT(*) as c FROM aura_capital_paper_orders WHERE status = 'filled' AND ledger_namespace = ?",
          CAPITAL_LEDGER_NAMESPACE,
        )
      )?.c ?? 0,
    );
    const ledgerFillCount = Number(
      (
        await db.get<{ c: number }>(
          "SELECT COUNT(*) as c FROM aura_capital_paper_ledger WHERE entry_type = 'paper_fill' AND ledger_namespace = ?",
          CAPITAL_LEDGER_NAMESPACE,
        )
      )?.c ?? 0,
    );
    if (fillCount !== ledgerFillCount) issues.push("order_ledger_fill_count_mismatch");
    const cash = Number(
      (
        await db.get<{ cash_after: number }>(
          `SELECT cash_after FROM aura_capital_paper_ledger
           WHERE ledger_namespace = ? AND fund_class = ?
           ORDER BY created_at DESC LIMIT 1`,
          CAPITAL_LEDGER_NAMESPACE,
          CAPITAL_FUND_CLASS,
        )
      )?.cash_after ?? 0,
    );
    return {
      ok: issues.length === 0,
      issues,
      cash,
      positionQty: qty,
      fillCount,
      ledgerFillCount,
      realizedPnl: Number(pos?.realized_pnl ?? 0),
    };
  } finally {
    await db.close();
  }
}

export async function backupCapitalPaperSqlite(opts?: {
  destDir?: string;
}): Promise<{ ok: boolean; reason?: string; file?: string; source?: string; renderUploadEnabled: false }> {
  const source = resolveCanonicalPath(getCapitalDbPath());
  if (!fs.existsSync(source)) {
    return { ok: false, reason: "no_source_sqlite", renderUploadEnabled: false };
  }
  const destDir = resolveCanonicalPath(opts?.destDir || getCapitalBackupDir());
  if (refusesBackupDestination(destDir)) {
    return { ok: false, reason: "capital_backup_refused_hq_nonprofit_or_at30_path", renderUploadEnabled: false };
  }
  const sourceIdentity = await assertCapitalPaperDbIdentity(source, "backup");
  if (!sourceIdentity.ok) {
    return { ok: false, reason: sourceIdentity.reason, renderUploadEnabled: false };
  }
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(destDir, `aura_capital_paper.${stamp}.sqlite`);
  if (fs.existsSync(dest)) {
    return { ok: false, reason: "capital_backup_refuses_existing_destination", renderUploadEnabled: false };
  }
  assertIsolatedCapitalSqlitePath(dest, "backup");
  const db = await getCapitalDb();
  await db.exec("PRAGMA wal_checkpoint(FULL)");
  try {
    await vacuumSqliteAtomicNoOverwrite(db, dest, "backup");
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "capital_backup_failed",
      renderUploadEnabled: false,
    };
  }
  const destIdentity = await assertCapitalPaperDbIdentity(dest, "backup");
  if (!destIdentity.ok) {
    try {
      fs.unlinkSync(dest);
    } catch {
      /* ignore */
    }
    return { ok: false, reason: destIdentity.reason, renderUploadEnabled: false };
  }
  return { ok: true, file: dest, source, renderUploadEnabled: false };
}

export async function restoreCapitalPaperSqlite(opts: {
  backupFile: string;
  destFile: string;
}): Promise<{
  ok: boolean;
  destFile: string;
  renderUploadEnabled: false;
  integrity: string;
  ledgerRows: number;
  fillCount: number;
  realizedPnl: number;
  reconciliationOk: boolean;
}> {
  const backupFile = resolveCanonicalPath(opts.backupFile);
  const destFile = resolveCanonicalPath(opts.destFile);
  if (!fs.existsSync(backupFile)) throw new Error("capital_restore_backup_missing");
  assertIsolatedCapitalSqlitePath(destFile, "restore");
  assertIsolatedCapitalSqlitePath(backupFile, "backup");
  if (isHqNonprofitOrAt30Path(backupFile) || (isProductionDestination(backupFile) && !isAuthorizedCapitalBackupSource(backupFile))) {
    throw new Error("capital_restore_refused_hq_nonprofit_or_at30_path");
  }
  if (isProductionDestination(destFile)) throw new Error("capital_restore_refused_production_destination");
  const backupIdentity = await assertCapitalPaperDbIdentity(backupFile, "restore");
  if (!backupIdentity.ok) throw new Error(backupIdentity.reason || "capital_restore_identity_failed");
  if (fs.existsSync(destFile)) throw new Error("capital_restore_refuses_existing_destination");
  const destDir = path.dirname(destFile);
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  await closeCapitalDbForTests();
  await copySqliteAtomicNoOverwrite(backupFile, destFile, "restore");
  const inspected = await inspectCapitalPaperSqlite(destFile);
  if (!inspected.ok) {
    try {
      fs.unlinkSync(destFile);
    } catch {
      /* ignore */
    }
    throw new Error(inspected.reason || "capital_restore_integrity_failed");
  }
  const recon = await reconcileInspectedCapitalPaper(destFile);
  if (!recon.ok) {
    try {
      fs.unlinkSync(destFile);
    } catch {
      /* ignore */
    }
    throw new Error(`capital_restore_reconciliation_failed:${recon.issues.join(",")}`);
  }
  return {
    ok: true,
    destFile,
    renderUploadEnabled: false,
    integrity: inspected.integrity,
    ledgerRows: inspected.ledgerRows,
    fillCount: inspected.fillCount,
    realizedPnl: inspected.realizedPnl,
    reconciliationOk: true,
  };
}

async function assertCapitalShutdownDbIdentity(
  sqliteFile: string,
  role: "shutdown_backup" | "shutdown_restore" | "inspect",
): Promise<{ ok: boolean; reason?: string; integrity?: string; emergencyShutdown?: boolean }> {
  const resolved = resolveCanonicalPath(sqliteFile);
  const base = path.basename(resolved);
  if (base === HQ_NONPROFIT_DB_FILENAME || base.startsWith(`${HQ_NONPROFIT_DB_FILENAME}-`)) {
    return { ok: false, reason: `capital_${role}_refused_hq_nonprofit_db_identity` };
  }
  if (base === CAPITAL_DB_FILENAME || base.startsWith("aura_capital_paper.")) {
    return { ok: false, reason: `capital_${role}_refused_paper_db_identity` };
  }
  if (base !== CAPITAL_SHUTDOWN_FILENAME && !base.startsWith("aura_capital_shutdown.")) {
    return { ok: false, reason: `capital_${role}_requires_aura_capital_shutdown_sqlite` };
  }
  if (isHqNonprofitOrAt30Path(resolved) || (isProductionDestination(resolved) && !isAuthorizedCapitalBackupSource(resolved))) {
    return { ok: false, reason: `capital_${role}_refused_hq_nonprofit_or_at30_path` };
  }
  const db = await openIsolatedSqlite(resolved);
  try {
    const ic = await db.get<{ integrity_check: string }>("PRAGMA integrity_check");
    const integrity = String(ic?.integrity_check || "");
    if (integrity !== "ok") return { ok: false, reason: `capital_${role}_integrity_check_failed`, integrity };
    const tableRows = await db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`);
    const tables = new Set((Array.isArray(tableRows) ? tableRows : []).map((row) => row.name));
    for (const forbidden of NONPROFIT_TABLES) {
      if (tables.has(forbidden)) {
        return { ok: false, reason: `capital_${role}_refused_nonprofit_db_identity`, integrity };
      }
    }
    if (tables.has("aura_capital_paper_ledger") || tables.has("aura_capital_paper_orders")) {
      return { ok: false, reason: `capital_${role}_refused_paper_ledger_identity`, integrity };
    }
    if (!tables.has("aura_capital_shutdown_latch")) {
      return { ok: false, reason: `capital_${role}_requires_shutdown_latch_identity`, integrity };
    }
    const row = await db.get<{ emergency_shutdown: number }>(
      "SELECT emergency_shutdown FROM aura_capital_shutdown_latch WHERE id = 'default'",
    );
    return { ok: true, integrity, emergencyShutdown: Boolean(row?.emergency_shutdown) };
  } finally {
    await db.close();
  }
}

export type CapitalRecoverySetAssessment = {
  complete: boolean;
  operational: boolean;
  partial: boolean;
  firstRun: boolean;
  paperPresent: boolean;
  shutdownPresent: boolean;
  paperOk: boolean;
  shutdownOk: boolean;
  emergencyShutdown: boolean;
  incompleteMarker: boolean;
  reason?: string;
  dir: string;
};

export async function assessCapitalRecoverySet(dir?: string): Promise<CapitalRecoverySetAssessment> {
  const root = capitalDataDir(dir);
  const paperFile = path.join(root, CAPITAL_DB_FILENAME);
  const shutdownFile = path.join(root, CAPITAL_SHUTDOWN_FILENAME);
  const paperPresent = fs.existsSync(paperFile);
  const shutdownPresent = fs.existsSync(shutdownFile);
  const marker = readIncompleteRecoveryMarker(root);
  let paperOk = false;
  let shutdownOk = false;
  let emergencyShutdown = Boolean(capitalEmergencyShutdownLatch || marker.emergencyShutdown);

  if (paperPresent) {
    const inspected = await inspectCapitalPaperSqlite(paperFile);
    if (inspected.ok && inspected.integrity === "ok") {
      const recon = await reconcileInspectedCapitalPaper(paperFile);
      paperOk = recon.ok;
    }
  }
  if (shutdownPresent) {
    const inspected = await inspectCapitalShutdownSqlite(shutdownFile);
    shutdownOk = Boolean(inspected.ok && inspected.integrity === "ok");
    if (inspected.emergencyShutdown) emergencyShutdown = true;
  }

  const firstRun = !paperPresent && !shutdownPresent && !marker.present;
  const complete = paperOk && shutdownOk && !marker.present;
  /** Established install with either sqlite missing, invalid, corrupted, or a recovery marker. Not first-run. */
  const partial = !complete && !firstRun;
  const operational = complete;
  let reason: string | undefined;
  if (marker.present) reason = marker.reason || CAPITAL_INCOMPLETE_RECOVERY_ERROR;
  else if (complete) reason = undefined;
  else if (firstRun) reason = "first_run_no_capital_sqlite";
  else reason = CAPITAL_INCOMPLETE_RECOVERY_ERROR;

  if (emergencyShutdown) capitalEmergencyShutdownLatch = true;

  return {
    complete,
    operational,
    partial,
    firstRun,
    paperPresent,
    shutdownPresent,
    paperOk,
    shutdownOk,
    emergencyShutdown,
    incompleteMarker: marker.present,
    reason,
    dir: root,
  };
}

export async function inspectCapitalShutdownSqlite(sqliteFile: string): Promise<{
  ok: boolean;
  reason?: string;
  file: string;
  integrity: string;
  emergencyShutdown: boolean;
}> {
  const file = resolveCanonicalPath(sqliteFile);
  if (!fs.existsSync(file)) {
    return { ok: false, reason: "sqlite_missing", file, integrity: "missing", emergencyShutdown: false };
  }
  const identity = await assertCapitalShutdownDbIdentity(file, "inspect");
  return {
    ok: Boolean(identity.ok),
    reason: identity.reason,
    file,
    integrity: identity.integrity || "identity_failed",
    emergencyShutdown: Boolean(identity.emergencyShutdown),
  };
}

export async function backupCapitalShutdownSqlite(opts?: {
  destDir?: string;
}): Promise<{ ok: boolean; reason?: string; file?: string; source?: string; renderUploadEnabled: false }> {
  const source = resolveCanonicalPath(getCapitalShutdownPath());
  if (!fs.existsSync(source)) {
    return { ok: false, reason: "no_source_sqlite", renderUploadEnabled: false };
  }
  const destDir = resolveCanonicalPath(opts?.destDir || getCapitalBackupDir());
  if (refusesBackupDestination(destDir)) {
    return { ok: false, reason: "capital_backup_refused_hq_nonprofit_or_at30_path", renderUploadEnabled: false };
  }
  const sourceIdentity = await assertCapitalShutdownDbIdentity(source, "shutdown_backup");
  if (!sourceIdentity.ok) {
    return { ok: false, reason: sourceIdentity.reason, renderUploadEnabled: false };
  }
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(destDir, `aura_capital_shutdown.${stamp}.sqlite`);
  if (fs.existsSync(dest)) {
    return { ok: false, reason: "capital_shutdown_backup_refuses_existing_destination", renderUploadEnabled: false };
  }
  assertIsolatedCapitalSqlitePath(dest, "shutdown_backup");
  const db = await getShutdownDb(false);
  if (!db) {
    return { ok: false, reason: "no_source_sqlite", renderUploadEnabled: false };
  }
  try {
    await vacuumSqliteAtomicNoOverwrite(db, dest, "shutdown_backup");
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "capital_shutdown_backup_failed",
      renderUploadEnabled: false,
    };
  }
  const destIdentity = await assertCapitalShutdownDbIdentity(dest, "shutdown_backup");
  if (!destIdentity.ok) {
    try {
      fs.unlinkSync(dest);
    } catch {
      /* ignore */
    }
    return { ok: false, reason: destIdentity.reason, renderUploadEnabled: false };
  }
  return { ok: true, file: dest, source, renderUploadEnabled: false };
}

export async function restoreCapitalShutdownSqlite(opts: {
  backupFile: string;
  destFile: string;
}): Promise<{
  ok: boolean;
  destFile: string;
  renderUploadEnabled: false;
  integrity: string;
  emergencyShutdown: boolean;
}> {
  const backupFile = resolveCanonicalPath(opts.backupFile);
  const destFile = resolveCanonicalPath(opts.destFile);
  if (!fs.existsSync(backupFile)) throw new Error("capital_restore_backup_missing");
  assertIsolatedCapitalSqlitePath(destFile, "shutdown_restore");
  assertIsolatedCapitalSqlitePath(backupFile, "shutdown_backup");
  if (isHqNonprofitOrAt30Path(backupFile) || (isProductionDestination(backupFile) && !isAuthorizedCapitalBackupSource(backupFile))) {
    throw new Error("capital_restore_refused_hq_nonprofit_or_at30_path");
  }
  if (isProductionDestination(destFile)) throw new Error("capital_restore_refused_production_destination");
  const backupIdentity = await assertCapitalShutdownDbIdentity(backupFile, "shutdown_restore");
  if (!backupIdentity.ok) throw new Error(backupIdentity.reason || "capital_restore_shutdown_identity_failed");
  if (fs.existsSync(destFile)) throw new Error("capital_restore_refuses_existing_destination");
  const destDir = path.dirname(destFile);
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  await closeCapitalDbForTests();
  await copySqliteAtomicNoOverwrite(backupFile, destFile, "shutdown_restore");
  const inspected = await inspectCapitalShutdownSqlite(destFile);
  if (!inspected.ok) {
    try {
      fs.unlinkSync(destFile);
    } catch {
      /* ignore */
    }
    throw new Error(inspected.reason || "capital_restore_shutdown_integrity_failed");
  }
  return {
    ok: true,
    destFile,
    renderUploadEnabled: false,
    integrity: inspected.integrity,
    emergencyShutdown: inspected.emergencyShutdown,
  };
}

export async function backupCapitalRecoverySet(opts?: { destDir?: string }): Promise<{
  ok: boolean;
  reason?: string;
  paper: Awaited<ReturnType<typeof backupCapitalPaperSqlite>>;
  shutdown: Awaited<ReturnType<typeof backupCapitalShutdownSqlite>>;
  renderUploadEnabled: false;
  neverUploadAt30R2: true;
  source: "ifcdc_data_dir_render_persistent_storage";
}> {
  if (CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED) {
    return {
      ok: false,
      reason: "capital_backup_render_upload_must_stay_false",
      paper: { ok: false, reason: "capital_backup_render_upload_must_stay_false", renderUploadEnabled: false },
      shutdown: { ok: false, reason: "capital_backup_render_upload_must_stay_false", renderUploadEnabled: false },
      renderUploadEnabled: false,
      neverUploadAt30R2: true,
      source: "ifcdc_data_dir_render_persistent_storage",
    };
  }
  const paper = await backupCapitalPaperSqlite(opts);
  const shutdown = await backupCapitalShutdownSqlite(opts);
  const ok = Boolean(paper.ok && shutdown.ok);
  return {
    ok,
    reason: ok ? undefined : paper.reason || shutdown.reason || "capital_backup_incomplete_recovery_set",
    paper,
    shutdown,
    renderUploadEnabled: false,
    neverUploadAt30R2: true,
    source: "ifcdc_data_dir_render_persistent_storage",
  };
}

/** Authorized Capital backup from Render IFCDC_DATA_DIR. Never uploads to AT-30 R2. */
export async function backupCapitalRecoverySetFromRenderPersistentStorage(opts?: { destDir?: string }) {
  return backupCapitalRecoverySet(opts);
}

export async function restoreCapitalRecoverySet(opts: {
  paperBackupFile: string;
  shutdownBackupFile?: string | null;
  destDir: string;
  restoreShutdownBeforePaper?: boolean;
}): Promise<{
  ok: boolean;
  destDir: string;
  paper: Awaited<ReturnType<typeof restoreCapitalPaperSqlite>> | null;
  shutdown: Awaited<ReturnType<typeof restoreCapitalShutdownSqlite>> | null;
  renderUploadEnabled: false;
  operational: boolean;
  complete: boolean;
  emergencyShutdown: boolean;
}> {
  const destDir = resolveCanonicalPath(opts.destDir);
  const sourceShutdown = getCapitalShutdownPath();
  let priorLatch = capitalEmergencyShutdownLatch || (await readIndependentShutdown());
  if (!priorLatch && fs.existsSync(sourceShutdown)) {
    const sourceInspect = await inspectCapitalShutdownSqlite(sourceShutdown);
    if (sourceInspect.emergencyShutdown) priorLatch = true;
  }
  if (isHqNonprofitOrAt30Path(destDir) || isProductionDestination(destDir)) {
    throw new Error("capital_restore_refused_hq_nonprofit_or_at30_path");
  }
  const paperDest = path.join(destDir, CAPITAL_DB_FILENAME);
  const shutdownDest = path.join(destDir, CAPITAL_SHUTDOWN_FILENAME);
  if (!opts.shutdownBackupFile || !String(opts.shutdownBackupFile).trim()) {
    writeIncompleteRecoveryMarker(destDir, "capital_restore_requires_complete_paper_and_shutdown_set", priorLatch);
    if (priorLatch) capitalEmergencyShutdownLatch = true;
    throw new Error("capital_restore_requires_complete_paper_and_shutdown_set");
  }
  if (fs.existsSync(paperDest) || fs.existsSync(shutdownDest)) {
    throw new Error("capital_restore_refuses_existing_destination");
  }
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  writeIncompleteRecoveryMarker(destDir, "capital_restore_in_progress", priorLatch);
  if (priorLatch) capitalEmergencyShutdownLatch = true;
  let paper: Awaited<ReturnType<typeof restoreCapitalPaperSqlite>> | null = null;
  let shutdown: Awaited<ReturnType<typeof restoreCapitalShutdownSqlite>> | null = null;
  try {
    if (opts.restoreShutdownBeforePaper) {
      shutdown = await restoreCapitalShutdownSqlite({
        backupFile: String(opts.shutdownBackupFile),
        destFile: shutdownDest,
      });
      await maybeCrash("after_recovery_shutdown_restore");
      paper = await restoreCapitalPaperSqlite({ backupFile: opts.paperBackupFile, destFile: paperDest });
    } else {
      paper = await restoreCapitalPaperSqlite({ backupFile: opts.paperBackupFile, destFile: paperDest });
      await maybeCrash("after_recovery_paper_restore");
      shutdown = await restoreCapitalShutdownSqlite({
        backupFile: String(opts.shutdownBackupFile),
        destFile: shutdownDest,
      });
    }
    if (!paper || !paper.ok || !paper.reconciliationOk || !shutdown || !shutdown.ok) {
      throw new Error("capital_restore_incomplete_recovery_set");
    }
  } catch (error) {
    capitalEmergencyShutdownLatch = priorLatch || Boolean(shutdown?.emergencyShutdown);
    writeIncompleteRecoveryMarker(
      destDir,
      error instanceof Error ? error.message : CAPITAL_INCOMPLETE_RECOVERY_ERROR,
      capitalEmergencyShutdownLatch,
    );
    throw error;
  }
  if (!paper || !shutdown) throw new Error("capital_restore_incomplete_recovery_set");
  clearIncompleteRecoveryMarker(destDir);
  capitalEmergencyShutdownLatch = Boolean(shutdown.emergencyShutdown);
  return {
    ok: true,
    destDir,
    paper,
    shutdown,
    renderUploadEnabled: false,
    operational: true,
    complete: true,
    emergencyShutdown: capitalEmergencyShutdownLatch,
  };
}

function enqueueCapitalWork<T>(fn: () => Promise<T>): Promise<T> {
  const run = capitalWorker.then(fn, fn);
  capitalWorker = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function closeCapitalDbForTests(): Promise<void> {
  const connection = capitalDb;
  const latchConnection = shutdownDb;
  capitalDb = null;
  capitalOpening = null;
  capitalDbPathOpen = null;
  shutdownDb = null;
  shutdownDbPathOpen = null;
  capitalWorker = Promise.resolve();
  paperOrderChain = Promise.resolve();
  paperBySignal.clear();
  capitalEmergencyShutdownLatch = false;
  if (connection) await connection.close();
  if (latchConnection) await latchConnection.close();
}

async function openCapitalDb(create: boolean): Promise<Database | null> {
  const filename = getCapitalDbPath();
  if (capitalDb && capitalDbPathOpen === filename) return capitalDb;
  if (capitalDb && capitalDbPathOpen !== filename) {
    await closeCapitalDbForTests();
  }
  if (!create && !fs.existsSync(filename)) return null;
  if (create && !fs.existsSync(filename)) {
    const recovery = await assessCapitalRecoverySet();
    if (recovery.emergencyShutdown) capitalEmergencyShutdownLatch = true;
    if (!recovery.firstRun) return null;
    if (!isCapitalModuleEnabled()) return null;
  }
  if (!capitalOpening) {
    capitalOpening = (async () => {
      const dir = path.dirname(filename);
      if (create && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const connection = await open({ filename, driver: sqlite3.Database });
      await connection.exec("PRAGMA busy_timeout = 5000");
      await connection.exec("PRAGMA journal_mode = WAL");
      capitalDb = connection;
      capitalDbPathOpen = filename;
      return connection;
    })().catch((error) => {
      capitalOpening = null;
      throw error;
    });
  }
  return capitalOpening;
}

export async function getCapitalDb(): Promise<Database> {
  const db = await openCapitalDb(true);
  if (!db) throw new Error("capital_db_unavailable");
  return db;
}

async function getCapitalDbReadOnly(): Promise<Database | null> {
  return openCapitalDb(false);
}

export function setCapitalNotifyForTests(fn: CapitalNotify | null): void {
  notifyImpl = fn || defaultCapitalNotify;
}

/** Test hook for Founder email/SMS/HQ transports. Production senders stay in place when null. */
export function setCapitalChannelSendersForTests(senders: CapitalChannelSenders | null): void {
  channelSendersForTests = senders;
}

/** Test hook for Postmark and Twilio receipt fetches. Production uses global fetch. */
export function setCapitalReceiptFetchForTests(fn: typeof fetch | null): void {
  receiptFetchForTests = fn;
}

export function setCapitalCrashHookForTests(hook: string | null): void {
  crashHookForTests = hook;
}

async function maybeCrash(point: string): Promise<void> {
  const hook = crashHookForTests || process.env.AURA_CAPITAL_CRASH_HOOK || "";
  if (hook === "emergency_shutdown" && point === "after_begin") {
    await persistIndependentShutdown(true, `crash-hook:${point}`);
    return;
  }
  if (hook === `emergency_shutdown:${point}`) {
    await persistIndependentShutdown(true, `crash-hook:${point}`);
    throw Object.assign(new Error("emergency_shutdown"), { capitalAbort: "emergency_shutdown" as const });
  }
  if (hook !== point) return;
  if (process.env.AURA_CAPITAL_CRASH_KILL === "1") {
    await persistIndependentShutdown(true, `crash-kill:${point}`);
    process.kill(process.pid, "SIGKILL");
  }
  throw new Error(`capital_crash_hook:${point}`);
}

async function abortIfShutdown(): Promise<void> {
  if (capitalEmergencyShutdownLatch || (await readIndependentShutdown())) {
    capitalEmergencyShutdownLatch = true;
    throw Object.assign(new Error("emergency_shutdown"), { capitalAbort: "emergency_shutdown" as const });
  }
}

function isHqNonprofitOrAt30Path(target: string): boolean {
  const resolved = resolveCanonicalPath(target).replace(/\\/g, "/");
  const base = path.basename(resolved).toLowerCase();
  if (base === HQ_NONPROFIT_DB_FILENAME || base.startsWith(`${HQ_NONPROFIT_DB_FILENAME}-`)) return true;
  if (base === CAPITAL_SHUTDOWN_FILENAME) return false;
  return /at-?30|\/grants\/|nonprofit|hq-db-backup/i.test(resolved);
}

function assertIsolatedCapitalSqlitePath(
  target: string,
  role: "backup" | "restore" | "shutdown_backup" | "shutdown_restore",
): void {
  const resolved = resolveCanonicalPath(target);
  const destRole = role === "restore" || role === "shutdown_restore";
  if (isHqNonprofitOrAt30Path(resolved)) {
    throw new Error(`capital_${role}_refused_hq_nonprofit_or_at30_path`);
  }
  if (destRole && isProductionDestination(resolved)) {
    throw new Error(`capital_${role}_refused_hq_nonprofit_or_at30_path`);
  }
  if (!destRole && isProductionDestination(resolved) && !isAuthorizedCapitalBackupSource(resolved)) {
    throw new Error(`capital_${role}_refused_hq_nonprofit_or_at30_path`);
  }
  const base = path.basename(resolved);
  if (role === "restore" && base !== CAPITAL_DB_FILENAME) {
    throw new Error("capital_restore_requires_aura_capital_paper_sqlite");
  }
  if (role === "backup" && base !== CAPITAL_DB_FILENAME && !base.startsWith("aura_capital_paper.")) {
    throw new Error("capital_backup_requires_aura_capital_paper_sqlite");
  }
  if (role === "shutdown_restore" && base !== CAPITAL_SHUTDOWN_FILENAME) {
    throw new Error("capital_restore_requires_aura_capital_shutdown_sqlite");
  }
  if (role === "shutdown_backup" && base !== CAPITAL_SHUTDOWN_FILENAME && !base.startsWith("aura_capital_shutdown.")) {
    throw new Error("capital_backup_requires_aura_capital_shutdown_sqlite");
  }
}

async function assertCapitalPaperDbIdentity(
  sqliteFile: string,
  role: "backup" | "restore" | "inspect",
): Promise<{ ok: boolean; reason?: string; integrity?: string }> {
  const resolved = resolveCanonicalPath(sqliteFile);
  const base = path.basename(resolved);
  if (base === HQ_NONPROFIT_DB_FILENAME || base.startsWith(`${HQ_NONPROFIT_DB_FILENAME}-`)) {
    return { ok: false, reason: `capital_${role}_refused_hq_nonprofit_db_identity` };
  }
  if (base === CAPITAL_SHUTDOWN_FILENAME || base.startsWith("aura_capital_shutdown.")) {
    return { ok: false, reason: `capital_${role}_refused_shutdown_db_identity` };
  }
  if (base !== CAPITAL_DB_FILENAME && !base.startsWith("aura_capital_paper.")) {
    return { ok: false, reason: `capital_${role}_requires_aura_capital_paper_sqlite` };
  }
  if (isHqNonprofitOrAt30Path(resolved) || (isProductionDestination(resolved) && !isAuthorizedCapitalBackupSource(resolved))) {
    return { ok: false, reason: `capital_${role}_refused_hq_nonprofit_or_at30_path` };
  }
  const db = await openIsolatedSqlite(resolved);
  try {
    const ic = await db.get<{ integrity_check: string }>("PRAGMA integrity_check");
    const integrity = String(ic?.integrity_check || "");
    if (integrity !== "ok") return { ok: false, reason: `capital_${role}_integrity_check_failed`, integrity };
    const tableRows = await db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`);
    const tables = new Set((Array.isArray(tableRows) ? tableRows : []).map((row) => row.name));
    for (const forbidden of NONPROFIT_TABLES) {
      if (tables.has(forbidden)) {
        return { ok: false, reason: `capital_${role}_refused_nonprofit_db_identity`, integrity };
      }
    }
    if (!tables.has("aura_capital_paper_ledger") || !tables.has("aura_capital_control")) {
      return { ok: false, reason: `capital_${role}_requires_paper_ledger_identity`, integrity };
    }
    const mixed = await db.get<{ c: number }>(
      `SELECT COUNT(*) as c FROM aura_capital_paper_ledger
       WHERE ledger_namespace != ? OR fund_class != ?`,
      CAPITAL_LEDGER_NAMESPACE,
      CAPITAL_FUND_CLASS,
    );
    if (Number(mixed?.c ?? 0) > 0) {
      return { ok: false, reason: `capital_${role}_refused_mixed_ledger_namespace`, integrity };
    }
    return { ok: true, integrity };
  } finally {
    await db.close();
  }
}

async function getShutdownDb(create: boolean): Promise<Database | null> {
  const filename = getCapitalShutdownPath();
  if (shutdownDb && shutdownDbPathOpen === filename) return shutdownDb;
  if (shutdownDb && shutdownDbPathOpen !== filename) {
    await shutdownDb.close();
    shutdownDb = null;
    shutdownDbPathOpen = null;
  }
  if (!fs.existsSync(filename) && !create) return null;
  const dir = path.dirname(filename);
  if (create && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const connection = await open({ filename, driver: sqlite3.Database });
  await connection.exec("PRAGMA busy_timeout = 5000");
  await connection.exec("PRAGMA journal_mode = DELETE");
  await connection.exec(`
    CREATE TABLE IF NOT EXISTS aura_capital_shutdown_latch (
      id TEXT PRIMARY KEY,
      emergency_shutdown INTEGER NOT NULL DEFAULT 0,
      shutdown_reason TEXT,
      shutdown_at TEXT,
      updated_at TEXT NOT NULL
    )
  `);
  await connection.run(
    `INSERT OR IGNORE INTO aura_capital_shutdown_latch (id, emergency_shutdown, updated_at) VALUES ('default', 0, ?)`,
    new Date().toISOString(),
  );
  shutdownDb = connection;
  shutdownDbPathOpen = filename;
  return connection;
}

function mayCreateFirstRunShutdownLatch(): boolean {
  const dir = capitalDataDir();
  const paperExists = fs.existsSync(path.join(dir, CAPITAL_DB_FILENAME));
  const shutdownExists = fs.existsSync(path.join(dir, CAPITAL_SHUTDOWN_FILENAME));
  const marker = readIncompleteRecoveryMarker(dir);
  return !paperExists && !shutdownExists && !marker.present;
}

async function initializeFirstRunShutdownLatch(): Promise<void> {
  const filename = getCapitalShutdownPath();
  if (fs.existsSync(filename)) return;
  await maybeCrash("after_first_run_paper_init");
  const db = await getShutdownDb(true);
  if (!db) return;
  await db.close();
  shutdownDb = null;
  shutdownDbPathOpen = null;
  fsyncFile(filename);
  const inspected = await inspectCapitalShutdownSqlite(filename);
  if (!inspected.ok || inspected.integrity !== "ok") {
    writeIncompleteRecoveryMarker(path.dirname(filename), CAPITAL_INCOMPLETE_RECOVERY_ERROR, Boolean(inspected.emergencyShutdown));
  }
}

function preserveEmergencyFromRecovery(recovery: CapitalRecoverySetAssessment): void {
  if (recovery.emergencyShutdown) capitalEmergencyShutdownLatch = true;
}

async function requireCompleteCapitalRecoverySet(): Promise<{
  ok: boolean;
  assessment: CapitalRecoverySetAssessment;
}> {
  if (!isCapitalModuleEnabled()) {
    return { ok: false, assessment: await assessCapitalRecoverySet() };
  }
  let assessment = await assessCapitalRecoverySet();
  preserveEmergencyFromRecovery(assessment);
  if (assessment.complete) return { ok: true, assessment };
  if (assessment.firstRun) {
    await ensureAuraCapitalTables();
    assessment = await assessCapitalRecoverySet();
    preserveEmergencyFromRecovery(assessment);
    if (assessment.complete) return { ok: true, assessment };
    writeIncompleteRecoveryMarker(
      assessment.dir,
      "interrupted_first_run_initialization",
      assessment.emergencyShutdown,
    );
  }
  preserveEmergencyFromRecovery(assessment);
  return { ok: false, assessment };
}

function fsyncFile(target: string): void {
  try {
    const fd = fs.openSync(target, "r+");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    /* latch file may not exist yet */
  }
}

async function persistIndependentShutdown(shutdown: boolean, reason: string): Promise<void> {
  capitalEmergencyShutdownLatch = Boolean(shutdown);
  const filename = getCapitalShutdownPath();
  const exists = fs.existsSync(filename);
  if (!exists && !mayCreateFirstRunShutdownLatch()) {
    return;
  }
  const db = await getShutdownDb(!exists);
  if (!db) return;
  const now = new Date().toISOString();
  await db.exec("PRAGMA synchronous = FULL");
  await db.run(
    `UPDATE aura_capital_shutdown_latch
     SET emergency_shutdown = ?, shutdown_reason = ?, shutdown_at = ?, updated_at = ?
     WHERE id = 'default'`,
    shutdown ? 1 : 0,
    reason.slice(0, 500),
    shutdown ? now : null,
    now,
  );
  await db.close();
  shutdownDb = null;
  shutdownDbPathOpen = null;
  fsyncFile(filename);
}

async function readIndependentShutdown(): Promise<boolean> {
  if (capitalEmergencyShutdownLatch) return true;
  const filename = getCapitalShutdownPath();
  if (!fs.existsSync(filename)) return false;
  const inspected = await inspectCapitalShutdownSqlite(filename);
  if (inspected.emergencyShutdown) {
    capitalEmergencyShutdownLatch = true;
    return true;
  }
  return false;
}

function isUniqueConstraint(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  const msg = String(e?.message || "");
  return e?.code === "SQLITE_CONSTRAINT" || /UNIQUE constraint failed/i.test(msg);
}

/**
 * AURA_CAPITAL_ENABLED defaults FALSE. Independent of live-trading hard-block
 * and of existing AURA executive / grant / marketing / backup flags.
 */
export function isCapitalModuleEnabled(): boolean {
  const v = (process.env.AURA_CAPITAL_ENABLED || "false").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

async function capitalMutableInitAllowed(): Promise<boolean> {
  if (!isCapitalModuleEnabled()) return false;
  const recovery = await assessCapitalRecoverySet();
  if (recovery.partial) {
    if (recovery.emergencyShutdown) capitalEmergencyShutdownLatch = true;
    return false;
  }
  return true;
}

export function capitalNotifyKindEnabled(kind: string): boolean {
  const k = String(kind || "").toLowerCase();
  const flag = (name: string, fallback: boolean) => {
    const v = (process.env[name] || "").trim().toLowerCase();
    if (!v) return fallback;
    if (["0", "false", "no", "off"].includes(v)) return false;
    if (["1", "true", "yes", "on"].includes(v)) return true;
    return fallback;
  };
  if (k === "fill") return flag("AURA_CAPITAL_NOTIFY_FILLS", true);
  if (k === "daily" || k === "daily_summary") return flag("AURA_CAPITAL_NOTIFY_DAILY", true);
  if (k === "risk" || k === "drawdown" || k === "loss_limit" || k === "preservation") {
    return flag("AURA_CAPITAL_NOTIFY_RISK", true);
  }
  if (k === "emergency" || k === "failure" || k === "reject_burst" || k === "rejected" || k === "system") {
    return flag("AURA_CAPITAL_NOTIFY_FAILURES", true);
  }
  return flag("AURA_CAPITAL_NOTIFY_OTHER", true);
}

function capitalNotifyLeaseMs(): number {
  const n = Number(process.env.AURA_CAPITAL_NOTIFY_LEASE_MS);
  if (Number.isFinite(n) && n >= 0) return n;
  return 30_000;
}

function capitalNotifyMaxAttempts(): number {
  return envInt("AURA_CAPITAL_NOTIFY_MAX_ATTEMPTS", 5);
}

function capitalReceiptPollLimit(): number {
  return Math.max(1, Math.min(25, envInt("AURA_CAPITAL_NOTIFY_RECEIPT_POLL_LIMIT", 8)));
}

function capitalReceiptBackoffMs(polls: number): number {
  const base = envInt("AURA_CAPITAL_NOTIFY_RECEIPT_BACKOFF_MS", 60_000);
  const cap = envInt("AURA_CAPITAL_NOTIFY_RECEIPT_BACKOFF_CAP_MS", 15 * 60_000);
  const exponent = Math.max(0, Math.min(8, Math.floor(polls) || 0));
  return Math.min(cap, base * 2 ** exponent);
}

function receiptState(channel: CapitalChannelName, receipt: unknown): CapitalChannelState | null {
  if (channel === "hq") {
    const status = receipt && typeof receipt === "object" ? String((receipt as { status?: unknown }).status || "") : "";
    if (status === "delivered" || status === "read") return "delivered";
    if (status === "available_in_founder_inbox") return "available_in_founder_inbox";
    if (status === "failed") return "failed";
    return null;
  }
  const parsed = channel === "email" ? parsePostmarkOutboundReceipt(receipt) : parseTwilioMessageReceipt(receipt);
  if (!parsed.knownShape) return null;
  if (parsed.status === "delivered" || parsed.status === "read") return "delivered";
  if (parsed.status === "failed") return "failed";
  if (parsed.status === "provider_accepted" || parsed.status === "queued") return "accepted";
  return null;
}

function classifyChannelSend(channel: CapitalChannelName, result: CapitalChannelSenderResult): CapitalChannelResult {
  if (result.skipped) return { channel, state: "skipped" };
  if (!result.success) {
    return { channel, state: "failed", error: String(result.error || "notify_send_failed").slice(0, 300), messageId: result.messageId ?? null };
  }
  const fromReceipt = receiptState(channel, result.providerResponse);
  const state = fromReceipt === "failed" ? "failed" : fromReceipt || "accepted";
  return {
    channel,
    state,
    messageId: result.messageId ?? null,
    error: state === "failed" ? String(result.error || "provider_rejected").slice(0, 300) : undefined,
  };
}

function channelSettled(state: CapitalChannelState): boolean {
  return state === "accepted" || state === "delivered" || state === "available_in_founder_inbox" || state === "skipped";
}

function channelCanRetry(channel: CapitalChannelResult, max = capitalNotifyMaxAttempts()): boolean {
  return channel.state === "failed" && Number(channel.attempts || 0) < max;
}

function channelNeedsSend(prior: CapitalChannelResult | undefined): boolean {
  if (!prior) return true;
  if (channelSettled(prior.state)) return false;
  return channelCanRetry(prior);
}

function parseStoredChannels(raw: string | null | undefined): CapitalChannelResult[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CapitalChannelResult[]) : [];
  } catch {
    return [];
  }
}

/** Provider acceptance is not a delivery receipt. HQ inbox availability is not email delivery. */
export function capitalNotifyOverallState(channels: CapitalChannelResult[]): "accepted" | "delivered" | "failed" | "exhausted" {
  const max = capitalNotifyMaxAttempts();
  if (channels.some((channel) => channelCanRetry(channel, max))) return "failed";
  if (channels.some((channel) => channel.state === "failed")) return "exhausted";
  const email = channels.find((channel) => channel.channel === "email");
  if (!email || email.state === "failed" || email.state === "skipped") return "failed";
  const external = channels.filter((channel) => channel.channel === "email" || channel.channel === "sms");
  const confirmed = external.every((channel) => channel.state === "delivered" || channel.state === "skipped");
  if (confirmed && email.state === "delivered") return "delivered";
  return "accepted";
}

function classifyNotifyResult(result: void | CapitalNotifySendResult): {
  state: "accepted" | "delivered" | "failed" | "exhausted";
  error?: string;
  channels?: CapitalChannelResult[];
} {
  if (!result || typeof result !== "object") return { state: "accepted" };
  if (result.channels && result.channels.length > 0) {
    const state = capitalNotifyOverallState(result.channels);
    const error = result.channels.find((channel) => channel.error)?.error;
    return { state, error, channels: result.channels };
  }
  if (result.ok === false || result.success === false) {
    return { state: "failed", error: String(result.error || "notify_send_failed").slice(0, 300) };
  }
  const fromReceipt = receiptState("email", result.providerResponse) || receiptState("sms", result.providerResponse);
  if (fromReceipt === "delivered") return { state: "delivered" };
  if (fromReceipt === "failed") return { state: "failed", error: String(result.error || "provider_rejected").slice(0, 300) };
  return { state: "accepted" };
}

async function claimCapitalNotify(
  db: Database,
  row: { key: string; kind: string; title: string; message: string },
): Promise<"send" | "duplicate" | "in_flight" | "exhausted" | "recorded"> {
  const max = capitalNotifyMaxAttempts();
  const lease = capitalNotifyLeaseMs();
  for (let race = 0; race < 2; race++) {
    const existing = await db.get<{
      status: string;
      attempts: number;
      updated_at: string | null;
      created_at: string;
      channels_json: string | null;
    }>(
      `SELECT status, attempts, updated_at, created_at, channels_json FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      row.key,
    );
    if (!existing) {
      try {
        const now = new Date().toISOString();
        await db.run(
          `INSERT INTO aura_capital_notify_dedupe
             (dedupe_key, created_at, kind, status, attempts, title, message, updated_at)
           VALUES (?, ?, ?, 'pending', 1, ?, ?, ?)`,
          row.key,
          now,
          row.kind,
          row.title,
          row.message,
          now,
        );
        return "send";
      } catch (err) {
        if (isUniqueConstraint(err)) continue;
        throw err;
      }
    }
    if (existing.status === "recorded") return "recorded";
    const channels = parseStoredChannels(existing.channels_json);
    const retryable = channels.some((channel) => channelCanRetry(channel, max));
    const stamp = Date.parse(existing.updated_at || existing.created_at || "");
    const age = Number.isFinite(stamp) ? Date.now() - stamp : lease + 1;
    if (existing.status === "pending" && age < lease && (channels.length === 0 || retryable)) return "in_flight";
    if (channels.length > 0) {
      const stamp = existing.updated_at || existing.created_at;
      if (retryable) {
        const now = new Date().toISOString();
        const claimed = await db.run(
          `UPDATE aura_capital_notify_dedupe
           SET status = 'pending', title = ?, message = ?, updated_at = ?
           WHERE dedupe_key = ? AND status = ? AND IFNULL(updated_at, created_at) = ?`,
          row.title,
          row.message,
          now,
          row.key,
          existing.status,
          stamp,
        );
        if (Number(claimed?.changes || 0) === 1) return "send";
        continue;
      }
      if (channels.some((channel) => channel.state === "failed")) {
        const now = new Date().toISOString();
        await db.run(
          `UPDATE aura_capital_notify_dedupe
           SET status = 'exhausted', updated_at = ?
           WHERE dedupe_key = ? AND status = ? AND IFNULL(updated_at, created_at) = ?`,
          now,
          row.key,
          existing.status,
          stamp,
        );
        return "exhausted";
      }
      return "duplicate";
    }
    if (existing.status === "delivered" || existing.status === "accepted") return "duplicate";
    const attempts = Number(existing.attempts || 0);
    if (attempts >= max) return "exhausted";
    const now = new Date().toISOString();
    const claimed = await db.run(
      `UPDATE aura_capital_notify_dedupe
       SET status = 'pending', attempts = attempts + 1, title = ?, message = ?, updated_at = ?, last_error = NULL
       WHERE dedupe_key = ? AND status NOT IN ('delivered', 'accepted', 'recorded') AND attempts < ?`,
      row.title,
      row.message,
      now,
      row.key,
      max,
    );
    if (Number(claimed?.changes || 0) === 1) return "send";
    const again = await db.get<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      row.key,
    );
    if (again?.status === "recorded") return "recorded";
    if (again?.status === "delivered" || again?.status === "accepted") return "duplicate";
    if (Number(again?.attempts || 0) >= max) return "exhausted";
    return "in_flight";
  }
  return "in_flight";
}

/**
 * Founder paper notices are durable until send succeeds.
 * A failed send keeps the dedupe row retryable. Callers never see a throw.
 * This does not start a monitor and does not enable live brokerage.
 */
export async function emitCapitalNotify(evt: CapitalNotifyEvent): Promise<CapitalNotifyDelivery> {
  if (!isCapitalModuleEnabled()) return { outcome: "skipped", reason: "module_disabled" };
  if (!capitalNotifyKindEnabled(evt.kind)) return { outcome: "skipped", reason: "kind_disabled" };
  const key = String(evt.dedupeKey || `${evt.kind}|${evt.title}`).slice(0, 200);
  const title = String(evt.title || "").slice(0, 300);
  const message = String(evt.message || "").slice(0, 4000);
  try {
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    const claim = await claimCapitalNotify(db, { key, kind: evt.kind, title, message });
    if (claim === "recorded") return { outcome: "recorded", reason: "historical_unverified" };
    if (claim !== "send") return { outcome: claim };
    try {
      const sent = await notifyImpl({ kind: evt.kind, title, message, dedupeKey: key });
      const classified = classifyNotifyResult(sent);
      const now = new Date().toISOString();
      await db.run(
        `UPDATE aura_capital_notify_dedupe
         SET status = ?, delivered_at = ?, updated_at = ?, last_error = ?, channels_json = ?
         WHERE dedupe_key = ? AND status = 'pending'`,
        classified.state,
        classified.state === "delivered" ? now : null,
        now,
        classified.state === "failed" || classified.state === "exhausted" ? classified.error || "notify_send_failed" : null,
        classified.channels ? JSON.stringify(classified.channels) : null,
        key,
      );
      return { outcome: classified.state, error: classified.error, channels: classified.channels };
    } catch (err) {
      const error = String((err as { message?: string })?.message || "notify_send_failed").slice(0, 300);
      const channels = (err as { channels?: CapitalChannelResult[] }).channels;
      const now = new Date().toISOString();
      await db.run(
        `UPDATE aura_capital_notify_dedupe
         SET status = 'failed', last_error = ?, updated_at = ?, channels_json = COALESCE(?, channels_json)
         WHERE dedupe_key = ? AND status NOT IN ('delivered', 'recorded')`,
        error,
        now,
        channels && channels.length > 0 ? JSON.stringify(channels) : null,
        key,
      );
      return { outcome: "failed", error, channels };
    }
  } catch (err) {
    return {
      outcome: "failed",
      error: String((err as { message?: string })?.message || "notify_persist_failed").slice(0, 300),
    };
  }
}

/** Re-drive failed or stale paper notices. Does not start a timer or contact a broker. */
export async function retryUndeliveredCapitalNotifications(limit = 20): Promise<{
  attempted: number;
  delivered: number;
  accepted: number;
  failed: number;
  skipped: number;
}> {
  const empty = { attempted: 0, delivered: 0, accepted: 0, failed: 0, skipped: 0 };
  if (!isCapitalModuleEnabled()) return empty;
  try {
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    const max = capitalNotifyMaxAttempts();
    const staleBefore = new Date(Date.now() - capitalNotifyLeaseMs()).toISOString();
    const bounded = Math.max(1, Math.min(50, Math.floor(limit) || 20));
    const rows = await db.all<{ dedupe_key: string; kind: string; title: string; message: string }>(
      `SELECT dedupe_key, kind, title, message
       FROM aura_capital_notify_dedupe
       WHERE IFNULL(title, '') != ''
         AND IFNULL(message, '') != ''
         AND attempts < ?
         AND (
           status = 'failed'
           OR (status = 'pending' AND IFNULL(updated_at, created_at) <= ?)
         )
       ORDER BY IFNULL(updated_at, created_at) ASC
       LIMIT ?`,
      max,
      staleBefore,
      bounded,
    );
    const list = Array.isArray(rows) ? rows : [];
    const summary = { ...empty };
    for (const row of list) {
      const result = await emitCapitalNotify({
        kind: row.kind,
        title: row.title,
        message: row.message,
        dedupeKey: row.dedupe_key,
      });
      summary.attempted += 1;
      if (result.outcome === "delivered") summary.delivered += 1;
      else if (result.outcome === "accepted") summary.accepted += 1;
      else if (result.outcome === "failed") summary.failed += 1;
      else summary.skipped += 1;
    }
    return summary;
  } catch {
    return empty;
  }
}

function founderNoticeEmailBody(message: string): string {
  return `${message}\n\nFOUNDER-ONLY personal paper trading notice. Do not forward to non-Founder leadership.\nLedger: ${CAPITAL_LEDGER_NAMESPACE} (${CAPITAL_FUND_CLASS})\nLive trading: DISABLED\nHQ: /hq/aura-capital\n\n— AURA Capital Intelligence`;
}

function founderNoticeSmsBody(kind: string): string {
  return `AURA Capital ${kind}. Founder-only paper notice. Open /hq/aura-capital. Live trading disabled.`;
}

async function defaultEmailChannel(input: { to: string; subject: string; body: string }): Promise<CapitalChannelSenderResult> {
  const result = await sendHqNotification({
    to: input.to,
    channel: "email",
    subject: input.subject,
    body: input.body,
    metadata: {
      module: CAPITAL_MODULE,
      fundClass: CAPITAL_FUND_CLASS,
      founderOnly: true,
      personalTrading: true,
      recipients: "founder_only",
      emailCategory: "hq_operational",
    },
  });
  return {
    success: Boolean(result?.success),
    messageId: result?.messageId ?? null,
    error: result?.error,
    providerResponse: (result as { providerResponse?: unknown })?.providerResponse,
  };
}

async function defaultSmsChannel(input: { to: string; body: string }): Promise<CapitalChannelSenderResult> {
  const result = await sendFounderSecuritySms({ to: input.to, body: input.body });
  return {
    success: Boolean(result?.success),
    messageId: result?.messageId ?? null,
    error: result?.error,
    providerResponse: result?.providerResponse,
  };
}

async function defaultHqChannel(input: { targetEmail: string; title: string; message: string }): Promise<CapitalChannelSenderResult> {
  const id = await enqueueNotification({
    type: "alert",
    title: input.title,
    message: input.message,
    priority: "high",
    channel: "in_app",
    targetEmail: input.targetEmail,
    path: "/hq/aura-capital",
    payload: {
      founderOnly: true,
      module: CAPITAL_MODULE,
      recipients: "founder_only",
      liveTrading: "disabled",
    },
  });
  const founder = input.targetEmail.toLowerCase();
  const founderInbox = await listHqQueueInboxForViewer({ email: founder, isFounder: true });
  const staffInbox = await listHqQueueInboxForViewer({ email: "staff-not-founder@example.test", isFounder: false });
  const inFounder = founderInbox.some((row) => String(row.id) === id);
  const inStaff = staffInbox.some((row) => String(row.id) === id);
  if (!inFounder || inStaff) {
    return { success: false, messageId: id, error: "hq_not_founder_only" };
  }
  return {
    success: true,
    messageId: id,
    providerResponse: { status: "available_in_founder_inbox", queueId: id },
  };
}

async function storedChannelsFor(dedupeKey: string | undefined): Promise<CapitalChannelResult[]> {
  if (!dedupeKey) return [];
  const db = await getCapitalDb();
  const row = await db.get<{ channels_json: string | null }>(
    `SELECT channels_json FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
    dedupeKey,
  );
  return parseStoredChannels(row?.channels_json);
}

function nextChannelAttempt(prior: CapitalChannelResult | undefined, sent: CapitalChannelResult): CapitalChannelResult {
  return {
    ...sent,
    attempts: Number(prior?.attempts || 0) + 1,
    messageId: sent.messageId || prior?.messageId || null,
  };
}

async function dispatchCapitalFounderChannels(evt: CapitalNotifyEvent): Promise<CapitalChannelResult[]> {
  const founder = getFounderEmail().toLowerCase();
  const grants = getGrantsOperatorEmail().toLowerCase();
  if (!founder || founder === grants) {
    throw new Error("founder_email_not_separated");
  }
  const prior = await storedChannelsFor(evt.dedupeKey);
  const priorBy = new Map(prior.map((channel) => [channel.channel, channel]));
  const senders = channelSendersForTests;
  const channels: CapitalChannelResult[] = [];

  const priorEmail = priorBy.get("email");
  if (priorEmail && !channelNeedsSend(priorEmail)) {
    channels.push(priorEmail);
  } else {
    const emailResult = await (senders?.email || defaultEmailChannel)({
      to: founder,
      subject: evt.title,
      body: founderNoticeEmailBody(evt.message),
    });
    channels.push(nextChannelAttempt(priorEmail, classifyChannelSend("email", emailResult)));
  }

  const priorSms = priorBy.get("sms");
  if (priorSms && !channelNeedsSend(priorSms)) {
    channels.push(priorSms);
  } else {
    const phone = (process.env.FOUNDER_PHONE || "").trim();
    if (!phone) {
      channels.push(nextChannelAttempt(priorSms, { channel: "sms", state: "skipped" }));
    } else {
      const smsResult = await (senders?.sms || defaultSmsChannel)({
        to: phone,
        body: founderNoticeSmsBody(evt.kind),
      });
      channels.push(nextChannelAttempt(priorSms, classifyChannelSend("sms", smsResult)));
    }
  }

  const priorHq = priorBy.get("hq");
  if (priorHq && !channelNeedsSend(priorHq)) {
    channels.push(priorHq);
  } else {
    const hqResult = await (senders?.hq || defaultHqChannel)({
      targetEmail: founder,
      title: evt.title,
      message: evt.message,
    });
    channels.push(nextChannelAttempt(priorHq, classifyChannelSend("hq", hqResult)));
  }
  return channels;
}

async function defaultCapitalNotify(evt: CapitalNotifyEvent): Promise<CapitalNotifySendResult> {
  if (!isCapitalModuleEnabled()) return { success: true, channels: [] };
  const channels = await dispatchCapitalFounderChannels(evt);
  const state = channels.length ? capitalNotifyOverallState(channels) : "failed";
  const error = channels.find((channel) => channel.error)?.error;
  return { success: state !== "failed" && state !== "exhausted", channels, error };
}

function receiptMessageId(channel: CapitalChannelName, receipt: unknown): string | null {
  if (!receipt || typeof receipt !== "object") return null;
  const body = receipt as Record<string, unknown>;
  const raw =
    channel === "email"
      ? body.MessageID ?? body.MessageId ?? body.messageId
      : channel === "sms"
        ? body.sid ?? body.Sid ?? body.MessageSid
        : body.queueId ?? body.id;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export function capitalProductionReceiptQuery(
  channel: "email" | "sms",
  messageId: string,
): { ok: true; url: string; headers: Record<string, string> } | { ok: false; reason: string } {
  if (channel === "email") {
    const token = readPostmarkServerToken();
    if (!token) return { ok: false, reason: "postmark_not_configured" };
    return {
      ok: true,
      url: `https://api.postmarkapp.com/messages/outbound/${encodeURIComponent(messageId)}/details`,
      headers: { Accept: "application/json", "X-Postmark-Server-Token": token },
    };
  }
  const sid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  if (!sid || !token) return { ok: false, reason: "twilio_not_configured" };
  return {
    ok: true,
    url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages/${encodeURIComponent(messageId)}.json`,
    headers: {
      Accept: "application/json",
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
    },
  };
}

export async function applyCapitalNotifyReceipt(
  dedupeKey: string,
  channel: CapitalChannelName,
  receipt: unknown,
): Promise<CapitalNotifyDelivery> {
  if (!isCapitalModuleEnabled()) return { outcome: "skipped", reason: "module_disabled" };
  try {
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    const row = await db.get<{ status: string; channels_json: string | null }>(
      `SELECT status, channels_json FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
      dedupeKey,
    );
    if (!row) return { outcome: "skipped", reason: "not_found" };
    if (row.status === "recorded") return { outcome: "recorded", reason: "historical_unverified" };
    if (!["accepted", "delivered", "failed", "exhausted", "pending"].includes(row.status)) {
      return { outcome: "skipped", reason: "not_accepted" };
    }
    const channels = parseStoredChannels(row.channels_json);
    const current = channels.find((item) => item.channel === channel);
    if (!current?.messageId) return { outcome: "skipped", reason: "no_message_id", channels };
    const receiptId = receiptMessageId(channel, receipt);
    if (!receiptId || receiptId !== current.messageId) {
      return { outcome: "skipped", reason: "message_id_mismatch", channels };
    }
    const nextState = receiptState(channel, receipt);
    if (!nextState) {
      return {
        outcome: row.status === "delivered" ? "delivered" : row.status === "recorded" ? "recorded" : "accepted",
        reason: "receipt_unrecognized",
        channels,
      };
    }
    const idx = channels.findIndex((item) => item.channel === channel);
    const keepDelivered = current.state === "delivered" && nextState !== "failed" && nextState !== "delivered";
    channels[idx] = {
      ...current,
      state: keepDelivered ? "delivered" : nextState,
      messageId: current.messageId,
    };
    const state = capitalNotifyOverallState(channels);
    const now = new Date().toISOString();
    await db.run(
      `UPDATE aura_capital_notify_dedupe
       SET status = ?, delivered_at = CASE WHEN ? = 'delivered' THEN COALESCE(delivered_at, ?) ELSE delivered_at END,
           updated_at = ?, channels_json = ?
       WHERE dedupe_key = ? AND status != 'recorded'`,
      state,
      state,
      now,
      now,
      JSON.stringify(channels),
      dedupeKey,
    );
    return { outcome: state, channels };
  } catch (err) {
    return {
      outcome: "failed",
      error: String((err as { message?: string })?.message || "receipt_persist_failed").slice(0, 300),
    };
  }
}

function acceptedReceiptChannels(channels: CapitalChannelResult[]): Array<"email" | "sms"> {
  const due: Array<"email" | "sms"> = [];
  for (const channel of channels) {
    if (channel.channel !== "email" && channel.channel !== "sms") continue;
    if (channel.state !== "accepted" || !channel.messageId) continue;
    due.push(channel.channel);
  }
  return due;
}

async function claimCapitalReceiptPoll(
  db: Database,
  row: { dedupe_key: string; updated_at: string | null; created_at: string; receipt_polls: number | null },
): Promise<boolean> {
  const now = new Date();
  const nextAt = new Date(now.getTime() + capitalReceiptBackoffMs(Number(row.receipt_polls || 0))).toISOString();
  const claimed = await db.run(
    `UPDATE aura_capital_notify_dedupe
     SET receipt_next_at = ?, receipt_polls = IFNULL(receipt_polls, 0) + 1, updated_at = ?
     WHERE dedupe_key = ?
       AND status = 'accepted'
       AND (receipt_next_at IS NULL OR receipt_next_at <= ?)
       AND IFNULL(updated_at, created_at) = ?`,
    nextAt,
    now.toISOString(),
    row.dedupe_key,
    now.toISOString(),
    row.updated_at || row.created_at,
  );
  return Number(claimed?.changes || 0) === 1;
}

/**
 * Poll provider delivery receipts for accepted Founder notices.
 * One claim per row, a capped number of authenticated fetches per call, then exponential backoff.
 * Does not send, start a timer, or mark a notice delivered without a matching receipt.
 */
export async function reconcileAcceptedCapitalReceipts(limit?: number): Promise<{
  fetched: number;
  delivered: number;
  pending: number;
  skipped: number;
}> {
  const empty = { fetched: 0, delivered: 0, pending: 0, skipped: 0 };
  if (!isCapitalModuleEnabled()) return empty;
  try {
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    const budget = Math.max(1, Math.min(25, Math.floor(limit ?? capitalReceiptPollLimit()) || 8));
    const nowIso = new Date().toISOString();
    const rows = await db.all<{
      dedupe_key: string;
      channels_json: string | null;
      updated_at: string | null;
      created_at: string;
      receipt_polls: number | null;
    }>(
      `SELECT dedupe_key, channels_json, updated_at, created_at, IFNULL(receipt_polls, 0) AS receipt_polls
       FROM aura_capital_notify_dedupe
       WHERE status = 'accepted'
         AND (receipt_next_at IS NULL OR receipt_next_at <= ?)
       ORDER BY IFNULL(receipt_next_at, IFNULL(updated_at, created_at)) ASC
       LIMIT ?`,
      nowIso,
      50,
    );
    const summary = { ...empty };
    let fetched = 0;
    for (const row of Array.isArray(rows) ? rows : []) {
      if (fetched >= budget) break;
      const due = acceptedReceiptChannels(parseStoredChannels(row.channels_json));
      const claimed = await claimCapitalReceiptPoll(db, row);
      if (!claimed) {
        summary.skipped += 1;
        continue;
      }
      if (due.length === 0) {
        summary.pending += 1;
        continue;
      }
      let rowDelivered = false;
      for (const channel of due) {
        if (fetched >= budget) break;
        fetched += 1;
        summary.fetched += 1;
        const result = await refreshCapitalNotifyReceipt(row.dedupe_key, channel);
        if (result.outcome === "delivered") rowDelivered = true;
      }
      if (rowDelivered) summary.delivered += 1;
      else summary.pending += 1;
    }
    return summary;
  } catch {
    return empty;
  }
}

/** Fetch a production receipt with the provider credential and apply it only when the message ID matches. */
export async function refreshCapitalNotifyReceipt(
  dedupeKey: string,
  channel: "email" | "sms",
): Promise<CapitalNotifyDelivery> {
  if (!isCapitalModuleEnabled()) return { outcome: "skipped", reason: "module_disabled" };
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const row = await db.get<{ status: string; channels_json: string | null }>(
    `SELECT status, channels_json FROM aura_capital_notify_dedupe WHERE dedupe_key = ?`,
    dedupeKey,
  );
  if (!row) return { outcome: "skipped", reason: "not_found" };
  if (row.status === "recorded") return { outcome: "recorded", reason: "historical_unverified" };
  const current = parseStoredChannels(row.channels_json).find((item) => item.channel === channel);
  if (!current?.messageId) return { outcome: "skipped", reason: "no_message_id" };
  const query = capitalProductionReceiptQuery(channel, current.messageId);
  if (!query.ok) return { outcome: "skipped", reason: query.reason };
  try {
    const fetchImpl = receiptFetchForTests || fetch;
    const res = await fetchImpl(query.url, { method: "GET", headers: query.headers });
    if (!res.ok) return { outcome: "skipped", reason: "receipt_fetch_failed" };
    const body = (await res.json()) as unknown;
    return applyCapitalNotifyReceipt(dedupeKey, channel, body);
  } catch {
    return { outcome: "skipped", reason: "receipt_fetch_failed" };
  }
}

function timingSafeEqualString(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function getCapitalWebhookSecret(): string | null {
  const s = (process.env.AURA_CAPITAL_WEBHOOK_SECRET || "").trim();
  if (s.length < 32) return null;
  return s;
}

/** Notification-only HMAC for Dell experimental paper events. Never used for V5 order routing. */
export function getExperimentalNotifySecret(): string | null {
  const s = (process.env.AURA_CAPITAL_EXPERIMENTAL_NOTIFY_SECRET || "").trim();
  if (s.length < 32) return null;
  return s;
}

function createHmacHex(secret: string, rawBody: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function hmacSha256Hex(secret: string, rawBody: string): string {
  return createHmacHex(secret, rawBody);
}

export function formatHmacSignatureHeader(secret: string, rawBody: string): string {
  return `${HMAC_SCHEME}=${createHmacHex(secret, rawBody)}`;
}

/** Trusted ingress: after cert/mTLS, HMAC-sign the raw body. Passphrase is never used as HMAC. */
export function signTrustedIngress(rawBody: string, secret?: string | null): {
  signatureHeader: string;
  ingressProofHeader: string;
} {
  const s = secret || getCapitalWebhookSecret();
  if (!s) throw new Error("webhook_secret_not_configured");
  return {
    signatureHeader: formatHmacSignatureHeader(s, rawBody),
    ingressProofHeader: `${HMAC_SCHEME}=${createHmacHex(s, `ingress|${rawBody}`)}`,
  };
}

export function getIngressContract(): IngressContract {
  return {
    hmacRequired: true,
    passphraseEquivalentToHmac: false,
    nativeTradingViewSetsHmacHeaders: false,
    hmacHeader: HMAC_HEADER_NAME,
    ingressProofHeader: INGRESS_PROOF_HEADER_NAME,
    hmacScheme: HMAC_SCHEME,
    recommendedPath: "trusted_ingress_mtls_then_hmac",
    steps: [
      "Native TradingView alerts cannot set HMAC headers.",
      "Terminate TradingView (or a compatible forwarder) at a trusted ingress using certificate-based auth or mTLS (Cloudflare mTLS, reverse proxy client certs, or a custom signer).",
      "After the certificate check succeeds, the ingress HMAC-signs the unmodified raw body with AURA_CAPITAL_WEBHOOK_SECRET.",
      `Forward header ${HMAC_HEADER_NAME}: ${HMAC_SCHEME}=<hex(HMAC_SHA256(secret, raw_body))>.`,
      `Optionally forward ${INGRESS_PROOF_HEADER_NAME}: ${HMAC_SCHEME}=<hex(HMAC_SHA256(secret, "ingress|" + raw_body))>.`,
      "JSON passphrase is not HMAC and is insufficient by itself.",
      "Do not paste this URL into production TradingView. Do not enable AURA_CAPITAL_ENABLED or paper ingest flags for this contract.",
    ],
  };
}

export function evaluateTradingViewCertificateIngress(): {
  nativeTradingViewSetsHmacHeaders: false;
  passphraseIsNotHmac: true;
  hmacRequiredAtHq: true;
  viable: true;
  blockedWithoutIngress: true;
  notes: string;
} {
  return {
    nativeTradingViewSetsHmacHeaders: false,
    passphraseIsNotHmac: true,
    hmacRequiredAtHq: true,
    viable: true,
    blockedWithoutIngress: true,
    notes:
      "Certificate-based TradingView auth is viable only through a compatible trusted ingress that HMAC-signs the body after cert/mTLS. HQ does not treat passphrase as HMAC.",
  };
}

function extractPassphraseFromBody(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as { passphrase?: unknown; secret?: unknown };
    return String(parsed.passphrase || parsed.secret || "").trim();
  } catch {
    return "";
  }
}

export function verifyWebhookAuth(
  rawBody: string,
  headers: { signature?: string | null; token?: string | null; ingressProof?: string | null },
): WebhookAuthResult {
  const secret = getCapitalWebhookSecret();
  if (!secret) {
    return { ok: false, method: "none", reason: "webhook_secret_not_configured" };
  }

  const sig = String(headers.signature || "").trim();
  const passphrase = String(headers.token || "").trim() || extractPassphraseFromBody(rawBody);

  if (!sig) {
    if (passphrase) {
      return { ok: false, method: "passphrase", reason: "passphrase_insufficient_hmac_required" };
    }
    return { ok: false, method: "none", reason: "missing_hmac" };
  }

  const expected = formatHmacSignatureHeader(secret, rawBody);
  if (!timingSafeEqualString(sig.toLowerCase(), expected.toLowerCase())) {
    return { ok: false, method: "hmac", reason: "invalid_hmac" };
  }

  const proof = String(headers.ingressProof || "").trim();
  if (proof) {
    const expectedProof = `${HMAC_SCHEME}=${createHmacHex(secret, `ingress|${rawBody}`)}`;
    if (!timingSafeEqualString(proof.toLowerCase(), expectedProof.toLowerCase())) {
      return { ok: false, method: "hmac", reason: "invalid_ingress_proof" };
    }
  }

  return { ok: true, method: "hmac", reason: "hmac_ok" };
}

/**
 * Experimental paper notices authenticate with the dedicated notification secret
 * when it is configured. The V5 TradingView webhook never accepts that secret.
 * Until the dedicated secret is installed, the existing capital webhook secret
 * remains the fail-closed fallback.
 */
export function verifyExperimentalNotifyAuth(
  rawBody: string,
  headers: { signature?: string | null; token?: string | null; ingressProof?: string | null },
): WebhookAuthResult {
  const dedicated = getExperimentalNotifySecret();
  const secret = dedicated || getCapitalWebhookSecret();
  if (!secret) {
    return { ok: false, method: "none", reason: "webhook_secret_not_configured" };
  }

  const sig = String(headers.signature || "").trim();
  const passphrase = String(headers.token || "").trim() || extractPassphraseFromBody(rawBody);

  if (!sig) {
    if (passphrase) {
      return { ok: false, method: "passphrase", reason: "passphrase_insufficient_hmac_required" };
    }
    return { ok: false, method: "none", reason: "missing_hmac" };
  }

  const expected = formatHmacSignatureHeader(secret, rawBody);
  if (!timingSafeEqualString(sig.toLowerCase(), expected.toLowerCase())) {
    return { ok: false, method: "hmac", reason: "invalid_hmac" };
  }

  const proof = String(headers.ingressProof || "").trim();
  if (proof) {
    const expectedProof = `${HMAC_SCHEME}=${createHmacHex(secret, `ingress|${rawBody}`)}`;
    if (!timingSafeEqualString(proof.toLowerCase(), expectedProof.toLowerCase())) {
      return { ok: false, method: "hmac", reason: "invalid_ingress_proof" };
    }
  }

  return { ok: true, method: "hmac", reason: dedicated ? "experimental_notify_hmac_ok" : "hmac_ok" };
}

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function envFloat(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function isPaperTradingEnabled(): boolean {
  if (!isCapitalModuleEnabled()) return false;
  const v = (process.env.AURA_CAPITAL_PAPER_TRADING_ENABLED || "false").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

/**
 * UNCONDITIONAL live brokerage block. Env flag is recorded but never enables execution.
 */
export function liveTradingStatus(): {
  envFlag: boolean;
  brokerageConfigured: false;
  enabled: false;
  hardBlock: true;
  reason: string;
} {
  const envFlag = (process.env.AURA_CAPITAL_LIVE_TRADING_ENABLED || "false").trim().toLowerCase() === "true";
  return {
    envFlag,
    brokerageConfigured: false,
    enabled: false,
    hardBlock: true,
    reason:
      "UNCONDITIONAL live brokerage execution block. No brokerage adapter is registered. AURA_CAPITAL_LIVE_TRADING_ENABLED cannot enable live trades in this build.",
  };
}

export function refuseLiveBrokerageExecution(): never {
  throw new Error("live_brokerage_hard_blocked");
}

export function normalizeTicker(raw: unknown): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9.]/g, "");
}

export function normalizeExchange(raw: unknown): string | null {
  const s = String(raw || "").trim().toUpperCase().replace(/\s+/g, "_");
  if (!s) return CAPITAL_EXCHANGE_DEFAULT;
  if (ALLOWED_EXCHANGES.has(s)) return s === "NYSE_ARCA" ? "ARCA" : s;
  return null;
}

export function normalizeInterval(raw: unknown): string | null {
  const s = String(raw || "").trim().toLowerCase().replace(/\s+/g, "");
  // TradingView interval "1" is 1 minute. Do not treat it as 1 hour.
  if (s === "1" || s === "1m" || s === "1min" || s === "1minute") return null;
  if ((CAPITAL_ACCEPTED_HOUR_INTERVALS as readonly string[]).includes(s)) return "1h";
  return null;
}

function pickTvField(payload: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (payload[key] != null && payload[key] !== "") return payload[key];
  }
  return undefined;
}

export function normalizeAction(raw: unknown): CapitalAction | null {
  const s = String(raw || "").trim().toLowerCase();
  if (["buy", "long", "enter_long"].includes(s)) return "buy";
  // TradingView strategy.order.action is "sell" when flattening a long.
  if (["close", "exit", "flatten", "close_all", "exit_long", "sell"].includes(s)) return "close";
  return null;
}

export function longOnlyRejectReason(raw: unknown, payload?: Record<string, unknown>): string | null {
  const s = String(raw || "").trim().toLowerCase();
  if (["short", "enter_short", "exit_short"].includes(s)) return "long_only_pilot";
  const position = String(
    payload?.market_position || payload?.strategy_market_position || payload?.["strategy.market_position"] || "",
  )
    .trim()
    .toLowerCase();
  if (position === "short") return "long_only_pilot";
  return null;
}

function pickOrderPrice(payload: Record<string, unknown>): { price: number; source: "order_price" | "close_fallback" } | { error: string } {
  const orderRaw =
    payload.order_price ??
    payload.strategy_order_price ??
    payload["strategy.order.price"] ??
    payload.fill_price;
  const closeRaw = payload.close;
  const generic = payload.price;
  const orderNum = Number(orderRaw);
  if (orderRaw != null && Number.isFinite(orderNum) && orderNum > 0) {
    return { price: orderNum, source: "order_price" };
  }
  const genericNum = Number(generic);
  if (generic != null && Number.isFinite(genericNum) && genericNum > 0) {
    return { price: genericNum, source: "order_price" };
  }
  const closeNum = Number(closeRaw);
  if (closeRaw != null && Number.isFinite(closeNum) && closeNum > 0) {
    return { price: closeNum, source: "close_fallback" };
  }
  return { error: "price_invalid" };
}

export function parseAndValidateSignal(payload: Record<string, unknown>): { ok: true; signal: CapitalSignal } | { ok: false; error: string } {
  const strategy = String(payload.strategy || payload.strategyName || "").trim();
  if (strategy !== CAPITAL_STRATEGY) {
    return { ok: false, error: `strategy_mismatch: expected ${CAPITAL_STRATEGY}` };
  }
  const ticker = normalizeTicker(payload.ticker || payload.symbol);
  if (ticker !== CAPITAL_SYMBOL && ticker !== `${CAPITAL_SYMBOL}.US`) {
    return { ok: false, error: `symbol_not_allowed: ${ticker || "empty"}` };
  }
  const exchange = normalizeExchange(payload.exchange || payload.venue);
  if (!exchange) {
    return { ok: false, error: `exchange_not_allowed: ${String(payload.exchange || "")}` };
  }
  const interval = normalizeInterval(payload.interval || payload.timeframe || payload.tf);
  if (!interval) {
    const rawIv = String(payload.interval || payload.timeframe || payload.tf || "").trim();
    if (rawIv === "1" || rawIv.toLowerCase() === "1m") {
      return { ok: false, error: "interval_1_is_one_minute_not_one_hour" };
    }
    return { ok: false, error: "timeframe_must_be_1h" };
  }
  const actionRaw = pickTvField(
    payload,
    "action",
    "side",
    "order_action",
    "strategy.order.action",
    "strategy_order_action",
  );
  const longOnly = longOnlyRejectReason(actionRaw, payload);
  if (longOnly) {
    return { ok: false, error: longOnly };
  }
  const action = normalizeAction(actionRaw);
  if (!action) {
    return { ok: false, error: "action_invalid" };
  }
  const qty = Number(
    pickTvField(payload, "contracts", "qty", "quantity", "strategy.order.contracts", "strategy_order_contracts") ?? 1,
  );
  if (!Number.isFinite(qty) || qty <= 0 || qty > 10_000) {
    return { ok: false, error: "qty_invalid" };
  }
  const priced = pickOrderPrice(payload);
  if ("error" in priced) {
    return { ok: false, error: priced.error };
  }
  const timeRaw = String(payload.time || payload.timenow || payload.timestamp || "").trim();
  if (!timeRaw) {
    return { ok: false, error: "time_required" };
  }
  const parsedMs = Date.parse(timeRaw);
  if (Number.isNaN(parsedMs)) {
    return { ok: false, error: "time_invalid" };
  }
  const timeIso = new Date(parsedMs).toISOString();
  const maxSkewMs = envInt("AURA_CAPITAL_MAX_SIGNAL_AGE_MS", 6 * 60 * 60 * 1000);
  if (Math.abs(Date.now() - parsedMs) > maxSkewMs) {
    return { ok: false, error: "time_skew" };
  }
  const orderId =
    String(pickTvField(payload, "order_id", "alert_id", "id", "strategy.order.id", "strategy_order_id") || "").trim() ||
    null;
  const deliveryKey =
    String(payload.idempotency_key || payload.delivery_id || payload.webhook_id || "").trim() || null;
  const orderIdentityKey = `${orderId || "no_order"}|${timeIso}|${action}|${qty}|${priced.price}`;
  const canonical = [CAPITAL_STRATEGY, CAPITAL_SYMBOL, exchange, interval, action, timeIso, orderId || "", priced.price, qty, deliveryKey || ""].join("|");
  const dedupeKey = crypto.createHash("sha256").update(canonical).digest("hex");
  return {
    ok: true,
    signal: {
      strategy: CAPITAL_STRATEGY,
      ticker: CAPITAL_SYMBOL,
      exchange,
      interval,
      action,
      qty,
      price: priced.price,
      priceSource: priced.source,
      timeIso,
      orderId,
      deliveryKey,
      orderIdentityKey,
      dedupeKey,
    },
  };
}

export function applyPaperFillAdjustments(action: CapitalAction, orderPrice: number): {
  fillPrice: number;
  cost: number;
  slippageBps: number;
  costBps: number;
} {
  const slippageBps = envFloat("AURA_CAPITAL_PAPER_SLIPPAGE_BPS", 5);
  const costBps = envFloat("AURA_CAPITAL_PAPER_COST_BPS", 1);
  const slip = orderPrice * (slippageBps / 10_000);
  const fillPrice = action === "buy" ? orderPrice + slip : Math.max(0.01, orderPrice - slip);
  const cost = (fillPrice * costBps) / 10_000;
  return { fillPrice, cost, slippageBps, costBps };
}

export async function ensureAuraCapitalTables(): Promise<void> {
  if (!(await capitalMutableInitAllowed())) return;
  const firstRunInit = (await assessCapitalRecoverySet()).firstRun;
  const db = await getCapitalDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS aura_capital_control (
      id TEXT PRIMARY KEY,
      emergency_shutdown INTEGER NOT NULL DEFAULT 0,
      shutdown_reason TEXT,
      shutdown_at TEXT,
      paper_starting_cash REAL NOT NULL DEFAULT 100000,
      recovered_at TEXT,
      peak_equity REAL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aura_capital_signals (
      id TEXT PRIMARY KEY,
      received_at TEXT NOT NULL,
      dedupe_key TEXT NOT NULL UNIQUE,
      delivery_key TEXT,
      order_identity_key TEXT,
      strategy TEXT NOT NULL,
      ticker TEXT NOT NULL,
      exchange TEXT,
      interval TEXT NOT NULL,
      action TEXT NOT NULL,
      qty REAL NOT NULL,
      price REAL NOT NULL,
      price_source TEXT,
      signal_time TEXT NOT NULL,
      order_id TEXT,
      auth_method TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      ledger_namespace TEXT NOT NULL,
      fund_class TEXT NOT NULL,
      payload_json TEXT
    );
    CREATE TABLE IF NOT EXISTS aura_capital_paper_orders (
      id TEXT PRIMARY KEY,
      signal_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      action TEXT NOT NULL,
      qty REAL NOT NULL,
      price REAL NOT NULL,
      fill_price REAL,
      notional REAL NOT NULL,
      costs REAL,
      status TEXT NOT NULL,
      reason TEXT,
      ledger_namespace TEXT NOT NULL,
      fund_class TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aura_capital_paper_positions (
      ticker TEXT PRIMARY KEY,
      qty REAL NOT NULL,
      avg_price REAL NOT NULL,
      realized_pnl REAL NOT NULL DEFAULT 0,
      entry_costs REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      ledger_namespace TEXT NOT NULL,
      fund_class TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aura_capital_paper_ledger (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      amount REAL NOT NULL,
      cash_after REAL NOT NULL,
      note TEXT,
      signal_id TEXT,
      ledger_namespace TEXT NOT NULL,
      fund_class TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aura_capital_audit (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT,
      ok INTEGER NOT NULL,
      metadata_json TEXT
    );
    CREATE TABLE IF NOT EXISTS aura_capital_equity_marks (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      equity REAL NOT NULL,
      cash REAL NOT NULL,
      position_qty REAL NOT NULL,
      signal_id TEXT,
      ledger_namespace TEXT NOT NULL,
      fund_class TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aura_capital_notify_dedupe (
      dedupe_key TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      kind TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aura_capital_rate_limit (
      bucket TEXT PRIMARY KEY,
      window_start INTEGER NOT NULL,
      count INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_aura_capital_delivery_key
      ON aura_capital_signals(delivery_key) WHERE delivery_key IS NOT NULL AND delivery_key != '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_aura_capital_order_identity_unique
      ON aura_capital_signals(order_identity_key) WHERE order_identity_key IS NOT NULL AND order_identity_key != '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_aura_capital_ledger_signal_once
      ON aura_capital_paper_ledger(signal_id) WHERE signal_id IS NOT NULL AND entry_type = 'paper_fill';
    CREATE INDEX IF NOT EXISTS idx_aura_capital_signals_received ON aura_capital_signals(received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_aura_capital_signals_status ON aura_capital_signals(status);
    CREATE INDEX IF NOT EXISTS idx_aura_capital_audit_created ON aura_capital_audit(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_aura_capital_equity_created ON aura_capital_equity_marks(created_at ASC);
  `);
  try {
    await db.exec(`ALTER TABLE aura_capital_paper_positions ADD COLUMN entry_costs REAL NOT NULL DEFAULT 0`);
  } catch {
    /* column already present */
  }
  // Historical rows are recorded, not confirmed delivered. A delivery receipt sets delivered_at.
  const notifyReliabilityColumns = [
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN status TEXT NOT NULL DEFAULT 'recorded'`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN last_error TEXT`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN delivered_at TEXT`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN title TEXT`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN message TEXT`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN updated_at TEXT`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN channels_json TEXT`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN receipt_next_at TEXT`,
    `ALTER TABLE aura_capital_notify_dedupe ADD COLUMN receipt_polls INTEGER NOT NULL DEFAULT 0`,
  ];
  for (const sql of notifyReliabilityColumns) {
    try {
      await db.exec(sql);
    } catch {
      /* column already present */
    }
  }
  await db.run(
    `UPDATE aura_capital_notify_dedupe
     SET status = 'recorded'
     WHERE status = 'delivered'
       AND delivered_at IS NULL
       AND (channels_json IS NULL OR channels_json = '')
       AND IFNULL(attempts, 0) = 0`,
  );
  const row = await db.get<{ id: string }>("SELECT id FROM aura_capital_control WHERE id = 'default'");
  if (!row) {
    const now = new Date().toISOString();
    const starting = envInt("AURA_CAPITAL_PAPER_STARTING_CASH", 100_000);
    await db.run(
      `INSERT INTO aura_capital_control (id, emergency_shutdown, paper_starting_cash, peak_equity, updated_at)
       VALUES ('default', 0, ?, ?, ?)`,
      starting,
      starting,
      now,
    );
    await db.run(
      `INSERT INTO aura_capital_paper_ledger
        (id, created_at, entry_type, amount, cash_after, note, signal_id, ledger_namespace, fund_class)
       VALUES (?, ?, 'seed', ?, ?, ?, NULL, ?, ?)`,
      crypto.randomUUID(),
      now,
      starting,
      starting,
      "Paper seed — Founder personal paper namespace only; never grants/donations/payroll/operating",
      CAPITAL_LEDGER_NAMESPACE,
      CAPITAL_FUND_CLASS,
    );
  }
  if (firstRunInit) {
    await initializeFirstRunShutdownLatch();
    const paperFile = getCapitalDbPath();
    const shutdownFile = getCapitalShutdownPath();
    const paperInspect = await inspectCapitalPaperSqlite(paperFile);
    const paperRecon = paperInspect.ok && paperInspect.integrity === "ok" ? await reconcileInspectedCapitalPaper(paperFile) : { ok: false };
    const shutdownInspect = await inspectCapitalShutdownSqlite(shutdownFile);
    if (!paperRecon.ok || !shutdownInspect.ok || shutdownInspect.integrity !== "ok") {
      writeIncompleteRecoveryMarker(
        capitalDataDir(),
        "interrupted_first_run_initialization",
        Boolean(shutdownInspect.emergencyShutdown || capitalEmergencyShutdownLatch),
      );
    }
  }
}

async function capitalAudit(action: string, detail: string, ok: boolean, metadata?: Record<string, unknown>): Promise<void> {
  try {
    if (!isCapitalModuleEnabled()) return;
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    await db.run(
      `INSERT INTO aura_capital_audit (id, created_at, action, detail, ok, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      new Date().toISOString(),
      action,
      detail.slice(0, 2000),
      ok ? 1 : 0,
      metadata ? JSON.stringify(metadata).replace(/(sk-|re_|whsec_|passphrase)[^\s"]{6,}/gi, "$1[REDACTED]") : null,
    );
    await logHqAudit({
      action: `aura_capital_${action}`,
      entityType: CAPITAL_MODULE,
      detail: detail.slice(0, 500),
      metadata: { ...(metadata || {}), ledgerNamespace: CAPITAL_LEDGER_NAMESPACE },
    });
  } catch {
    /* audit must never break ingest */
  }
}

export async function isEmergencyShutdown(): Promise<boolean> {
  if (await readIndependentShutdown()) return true;
  if (!(await capitalMutableInitAllowed())) return capitalEmergencyShutdownLatch;
  const db = await getCapitalDb();
  await ensureAuraCapitalTables();
  const row = await db.get<{ emergency_shutdown: number }>(
    "SELECT emergency_shutdown FROM aura_capital_control WHERE id = 'default'",
  );
  return Boolean(row?.emergency_shutdown);
}

export async function recoverCapitalEngineOnBoot(): Promise<{
  emergencyShutdown: boolean;
  recovered: true;
  liveTradingEnabled: false;
  moduleEnabled: boolean;
  queuedReplayed: number;
  operational: boolean;
  incompleteRecovery: boolean;
}> {
  return enqueueCapitalWork(async () => {
    if (!isCapitalModuleEnabled()) {
      return {
        emergencyShutdown: false,
        recovered: true as const,
        liveTradingEnabled: false as const,
        moduleEnabled: false,
        queuedReplayed: 0,
        operational: false,
        incompleteRecovery: false,
      };
    }
    const gated = await requireCompleteCapitalRecoverySet();
    const assessment = gated.assessment;
    if (!gated.ok) {
      await capitalAudit(
        "boot_recovery_incomplete",
        "Incomplete Capital recovery set is not operational; paper init and queued replay skipped; emergency latch preserved",
        false,
        { emergencyShutdown: assessment.emergencyShutdown, reason: assessment.reason || CAPITAL_INCOMPLETE_RECOVERY_ERROR },
      );
      return {
        emergencyShutdown: assessment.emergencyShutdown,
        recovered: true as const,
        liveTradingEnabled: false as const,
        moduleEnabled: true,
        queuedReplayed: 0,
        operational: false,
        incompleteRecovery: true,
      };
    }
    await ensureAuraCapitalTables();
    const db = await getCapitalDb();
    const now = new Date().toISOString();
    const independent = await readIndependentShutdown();
    const row = await db.get<{ emergency_shutdown: number; shutdown_reason: string | null }>(
      "SELECT emergency_shutdown, shutdown_reason FROM aura_capital_control WHERE id = 'default'",
    );
    const shutdown = independent || Boolean(row?.emergency_shutdown);
    capitalEmergencyShutdownLatch = shutdown;
    if (shutdown && !row?.emergency_shutdown) {
      await db.run(
        `UPDATE aura_capital_control
         SET emergency_shutdown = 1, shutdown_reason = COALESCE(shutdown_reason, ?), shutdown_at = COALESCE(shutdown_at, ?), updated_at = ?
         WHERE id = 'default'`,
        "recovered from independent shutdown latch",
        now,
        now,
      );
    }
    await db.run(`UPDATE aura_capital_control SET recovered_at = ?, updated_at = ? WHERE id = 'default'`, now, now);

    let queuedReplayed = 0;
    if (!shutdown) {
      queuedReplayed = await replayQueuedSignals();
    }

    await capitalAudit(
      "boot_recovery",
      shutdown
        ? `Persisted emergency shutdown recovered: ${row?.shutdown_reason || "no reason"}`
        : `Paper engine recovered; queued replayed=${queuedReplayed}; live brokerage remains hard-blocked`,
      true,
      { emergencyShutdown: shutdown, queuedReplayed, moduleEnabled: true },
    );
    return {
      emergencyShutdown: shutdown,
      recovered: true as const,
      liveTradingEnabled: false as const,
      moduleEnabled: true,
      queuedReplayed,
      operational: !shutdown,
      incompleteRecovery: false,
    };
  });
}

async function replayQueuedSignals(): Promise<number> {
  const gated = await requireCompleteCapitalRecoverySet();
  if (!gated.ok) return 0;
  const db = await getCapitalDb();
  const queued = await db.all<{
    id: string;
    action: string;
    qty: number;
    price: number;
    price_source: string;
    signal_time: string;
    order_id: string | null;
    delivery_key: string | null;
    order_identity_key: string;
    dedupe_key: string;
    exchange: string | null;
    auth_method: string | null;
  }>(`SELECT id, action, qty, price, price_source, signal_time, order_id, delivery_key, order_identity_key, dedupe_key, exchange, auth_method
      FROM aura_capital_signals WHERE status IN ('queued', 'alpaca_paper_pending') ORDER BY received_at ASC`);
  const rows = Array.isArray(queued) ? queued : [];
  let n = 0;
  for (const row of rows) {
    const existingFill = await db.get<{ id: string }>(
      `SELECT id FROM aura_capital_paper_ledger WHERE signal_id = ? AND entry_type = 'paper_fill'`,
      row.id,
    );
    if (existingFill) {
      await db.run(`UPDATE aura_capital_signals SET status = 'paper_filled', error = NULL WHERE id = ?`, row.id);
      continue;
    }
    const signal: CapitalSignal = {
      strategy: CAPITAL_STRATEGY,
      ticker: CAPITAL_SYMBOL,
      exchange: row.exchange || CAPITAL_EXCHANGE_DEFAULT,
      interval: CAPITAL_TIMEFRAME,
      action: row.action as CapitalAction,
      qty: Number(row.qty),
      price: Number(row.price),
      priceSource: row.price_source === "close_fallback" ? "close_fallback" : "order_price",
      timeIso: row.signal_time,
      orderId: row.order_id,
      deliveryKey: row.delivery_key,
      orderIdentityKey: row.order_identity_key,
      dedupeKey: row.dedupe_key,
      authMethod: row.auth_method,
    };
    await processQueuedPaper(signal, row.id);
    n += 1;
  }
  return n;
}

export async function setEmergencyShutdown(opts: {
  shutdown: boolean;
  reason: string;
  actorEmail?: string | null;
}): Promise<{ emergencyShutdown: boolean }> {
  await persistIndependentShutdown(Boolean(opts.shutdown), opts.reason);
  if (!isCapitalModuleEnabled() || !(await capitalMutableInitAllowed())) {
    return { emergencyShutdown: Boolean(opts.shutdown) };
  }
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const now = new Date().toISOString();
  await db.run(
    `UPDATE aura_capital_control
     SET emergency_shutdown = ?, shutdown_reason = ?, shutdown_at = ?, updated_at = ?
     WHERE id = 'default'`,
    opts.shutdown ? 1 : 0,
    opts.reason.slice(0, 500),
    opts.shutdown ? now : null,
    now,
  );
  await capitalAudit(
    opts.shutdown ? "emergency_shutdown" : "resume_paper",
    opts.reason,
    true,
    { actorEmail: opts.actorEmail || null },
  );
  await emitCapitalNotify({
    kind: "emergency",
    title: opts.shutdown
      ? "AURA Capital — EMERGENCY SHUTDOWN"
      : "AURA Capital — paper engine resumed (live still DISABLED)",
    message: opts.reason,
    dedupeKey: `emergency|${opts.shutdown ? "on" : "off"}|${now}`,
  });
  if (opts.shutdown && isAlpacaPaperHmacRoutingEnabled()) {
    try {
      await cancelOutstandingHmacAlpacaPaperOrders();
    } catch {
      /* cancel is best-effort; latch already persisted */
    }
  }
  return { emergencyShutdown: opts.shutdown };
}

async function cashBalance(): Promise<number> {
  const db = await getCapitalDb();
  const row = await db.get<{ cash_after: number }>(
    `SELECT cash_after FROM aura_capital_paper_ledger
     WHERE ledger_namespace = ? AND fund_class = ?
     ORDER BY created_at DESC LIMIT 1`,
    CAPITAL_LEDGER_NAMESPACE,
    CAPITAL_FUND_CLASS,
  );
  return Number(row?.cash_after ?? 0);
}

async function dailyTradeCount(): Promise<number> {
  const db = await getCapitalDb();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const row = await db.get<{ c: number }>(
    `SELECT COUNT(*) as c FROM aura_capital_paper_orders
     WHERE created_at >= ? AND status = 'filled' AND ledger_namespace = ?`,
    since,
    CAPITAL_LEDGER_NAMESPACE,
  );
  return Number(row?.c ?? 0);
}

async function markToMarketEquity(lastPrice: number): Promise<number> {
  const db = await getCapitalDb();
  const cash = await cashBalance();
  const pos = await db.get<{ qty: number; avg_price: number }>(
    "SELECT qty, avg_price FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
    CAPITAL_SYMBOL,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const qty = Number(pos?.qty ?? 0);
  return cash + qty * lastPrice;
}

async function enforceMaxDrawdown(equity: number): Promise<boolean> {
  const maxDdPct = envFloat("AURA_CAPITAL_MAX_DRAWDOWN_PCT", 20);
  const db = await getCapitalDb();
  const row = await db.get<{ peak_equity: number | null; paper_starting_cash: number }>(
    "SELECT peak_equity, paper_starting_cash FROM aura_capital_control WHERE id = 'default'",
  );
  const peak = Math.max(Number(row?.peak_equity ?? 0), Number(row?.paper_starting_cash ?? 0), equity);
  await db.run(`UPDATE aura_capital_control SET peak_equity = ?, updated_at = ? WHERE id = 'default'`, peak, new Date().toISOString());
  if (peak <= 0) return false;
  const ddPct = ((peak - equity) / peak) * 100;
  if (ddPct >= maxDdPct) {
    await setEmergencyShutdown({
      shutdown: true,
      reason: `Max paper drawdown ${ddPct.toFixed(2)}% exceeded limit ${maxDdPct}%`,
    });
    return true;
  }
  return false;
}

async function withCapitalTransaction<T>(fn: (db: Database) => Promise<T>): Promise<T> {
  const db = await getCapitalDb();
  await db.exec("BEGIN IMMEDIATE");
  try {
    const result = await fn(db);
    await maybeCrash("before_commit");
    await abortIfShutdown();
    await db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      await db.exec("ROLLBACK");
    } catch {
      /* already rolled back */
    }
    throw err;
  }
}

export async function executePaperOrder(signal: CapitalSignal, signalId: string): Promise<{
  filled: boolean;
  reason: string;
  orderId?: string;
  fillPrice?: number;
  executedQty?: number;
}> {
  return serializePaperOrder(() => executePaperOrderUnserialized(signal, signalId));
}

async function executePaperOrderUnserialized(signal: CapitalSignal, signalId: string): Promise<{
  filled: boolean;
  reason: string;
  orderId?: string;
  fillPrice?: number;
  executedQty?: number;
}> {
  const live = liveTradingStatus();
  if (live.enabled || !LIVE_TRADING_HARD_BLOCK) {
    return { filled: false, reason: "live_trading_refused" };
  }
  if (!isCapitalModuleEnabled()) {
    return { filled: false, reason: "module_disabled" };
  }
  if (!isPaperTradingEnabled()) {
    return { filled: false, reason: "paper_disabled" };
  }
  const gated = await requireCompleteCapitalRecoverySet();
  if (!gated.ok) {
    return { filled: false, reason: CAPITAL_INCOMPLETE_RECOVERY_ERROR };
  }
  if (capitalEmergencyShutdownLatch || (await isEmergencyShutdown())) {
    return { filled: false, reason: "emergency_shutdown" };
  }

  await ensureAuraCapitalTables();
  const dbPre = await getCapitalDb();
  const priorFill = await dbPre.get<{ id: string }>(
    `SELECT id FROM aura_capital_paper_ledger WHERE signal_id = ? AND entry_type = 'paper_fill'`,
    signalId,
  );
  if (priorFill) {
    await dbPre.run(`UPDATE aura_capital_signals SET status = 'paper_filled', error = NULL WHERE id = ?`, signalId);
    return { filled: true, reason: "paper_fill_idempotent", fillPrice: signal.price };
  }

  const maxQty = envInt("AURA_CAPITAL_MAX_POSITION_QTY", 100);
  const maxNotional = envInt("AURA_CAPITAL_MAX_NOTIONAL", 50_000);
  const maxDaily = envInt("AURA_CAPITAL_MAX_DAILY_TRADES", 10);
  let fillSim = applyPaperFillSimulation(signal.qty);
  let adj = applyPaperFillAdjustments(signal.action === "close" ? "sell" : signal.action, signal.price);
  let venue: "alpaca_paper" | "sqlite_sim" = "sqlite_sim";
  if (isAlpacaPaperHmacRoutingEnabled()) {
    const authRow = await dbPre.get<{ auth_method: string | null }>(
      `SELECT auth_method FROM aura_capital_signals WHERE id = ?`,
      signalId,
    );
    const authMethod = signal.authMethod || authRow?.auth_method || null;
    const posRow = await dbPre.get<{ qty: number }>(
      "SELECT qty FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
      CAPITAL_SYMBOL,
      CAPITAL_LEDGER_NAMESPACE,
    );
    const cashRowPre = await dbPre.get<{ cash_after: number }>(
      `SELECT cash_after FROM aura_capital_paper_ledger
       WHERE ledger_namespace = ? AND fund_class = ?
       ORDER BY created_at DESC LIMIT 1`,
      CAPITAL_LEDGER_NAMESPACE,
      CAPITAL_FUND_CLASS,
    );
    const sincePre = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const dailyPre = await dbPre.get<{ c: number }>(
      `SELECT COUNT(*) as c FROM aura_capital_paper_orders
       WHERE created_at >= ? AND status = 'filled' AND ledger_namespace = ?`,
      sincePre,
      CAPITAL_LEDGER_NAMESPACE,
    );
    const routed = await routeHmacSignalToAlpacaPaper({
      signalId,
      action: signal.action,
      qty: signal.qty,
      price: signal.price,
      emergencyShutdown: capitalEmergencyShutdownLatch || (await isEmergencyShutdown()),
      maxPositionQty: maxQty,
      maxNotional,
      maxDailyTrades: maxDaily,
      dailyFilledTrades: Number(dailyPre?.c ?? 0),
      ledgerPositionQty: Number(posRow?.qty ?? 0),
      ledgerCash: Number(cashRowPre?.cash_after ?? 0),
      authMethod,
      timeoutMs: envInt("AURA_CAPITAL_ALPACA_FILL_WAIT_MS", 8_000),
    });
    if (!routed.filled) {
      if (routed.reason === "alpaca_paper_pending") {
        const db = await getCapitalDb();
        await db.run(
          `UPDATE aura_capital_signals SET status = 'alpaca_paper_pending', error = ? WHERE id = ?`,
          routed.reason,
          signalId,
        );
      }
      return { filled: false, reason: routed.reason };
    }
    fillSim = {
      filled: true,
      reason: routed.reason,
      executedQty: routed.executedQty || signal.qty,
    };
    adj = { fillPrice: routed.fillPrice || signal.price, cost: 0, slippageBps: 0, costBps: 0 };
    venue = ALPACA_PAPER_VENUE;
    const raced = await dbPre.get<{ id: string }>(
      `SELECT id FROM aura_capital_paper_ledger WHERE signal_id = ? AND entry_type = 'paper_fill'`,
      signalId,
    );
    if (raced) {
      await dbPre.run(`UPDATE aura_capital_signals SET status = 'paper_filled', error = NULL WHERE id = ?`, signalId);
      return {
        filled: true,
        reason: "paper_fill_idempotent",
        fillPrice: routed.fillPrice || signal.price,
        executedQty: routed.executedQty,
      };
    }
  }
  if (!fillSim.filled) {
    const db = await getCapitalDb();
    await db.run(
      `UPDATE aura_capital_signals SET status = ?, error = ? WHERE id = ?`,
      `${CAPITAL_TERMINAL_REJECT_PREFIX}${fillSim.reason}`,
      fillSim.reason,
      signalId,
    );
    return { filled: false, reason: fillSim.reason };
  }

  try {
    const result = await withCapitalTransaction(async (db) => {
      await maybeCrash("after_begin");
      await abortIfShutdown();
      const racedFill = await db.get<{ id: string }>(
        `SELECT id FROM aura_capital_paper_ledger WHERE signal_id = ? AND entry_type = 'paper_fill'`,
        signalId,
      );
      if (racedFill) {
        await db.run(`UPDATE aura_capital_signals SET status = 'paper_filled', error = NULL WHERE id = ?`, signalId);
        return {
          filled: true as const,
          reason: "paper_fill_idempotent",
          fillPrice: adj.fillPrice,
          executedQty: fillSim.executedQty,
        };
      }
      const pos = await db.get<{ qty: number; avg_price: number; realized_pnl: number; entry_costs: number }>(
        "SELECT qty, avg_price, realized_pnl, entry_costs FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
        CAPITAL_SYMBOL,
        CAPITAL_LEDGER_NAMESPACE,
      );
      let qty = Number(pos?.qty ?? 0);
      let avg = Number(pos?.avg_price ?? 0);
      let realizedPnl = Number(pos?.realized_pnl ?? 0);
      let entryCosts = Number(pos?.entry_costs ?? 0);
      const cashRow = await db.get<{ cash_after: number }>(
        `SELECT cash_after FROM aura_capital_paper_ledger
         WHERE ledger_namespace = ? AND fund_class = ?
         ORDER BY created_at DESC LIMIT 1`,
        CAPITAL_LEDGER_NAMESPACE,
        CAPITAL_FUND_CLASS,
      );
      let cash = Number(cashRow?.cash_after ?? 0);
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const dailyRow = await db.get<{ c: number }>(
        `SELECT COUNT(*) as c FROM aura_capital_paper_orders
         WHERE created_at >= ? AND status = 'filled' AND ledger_namespace = ?`,
        since,
        CAPITAL_LEDGER_NAMESPACE,
      );
      if (Number(dailyRow?.c ?? 0) >= maxDaily) {
        return { filled: false as const, reason: "daily_trade_limit" };
      }

      let executedQty = 0;
      let cashDelta = 0;
      let note = "";
      let txCost = 0;
      let notional = 0;

      if (signal.action === "buy") {
        executedQty = fillSim.executedQty;
        notional = executedQty * adj.fillPrice;
        txCost = adj.cost * executedQty;
        if (notional > maxNotional) return { filled: false as const, reason: "notional_limit" };
        if (qty + executedQty > maxQty) return { filled: false as const, reason: "position_limit" };
        const cost = notional + txCost;
        if (cash < cost) return { filled: false as const, reason: "insufficient_paper_cash" };
        avg = (avg * qty + notional) / (qty + executedQty);
        qty += executedQty;
        entryCosts += txCost;
        cash -= cost;
        cashDelta = -cost;
        note = `BUY ${executedQty} ${CAPITAL_SYMBOL} @ ${adj.fillPrice} (order ${signal.price}, ${signal.priceSource}; entry cost ${txCost}) ns=${CAPITAL_LEDGER_NAMESPACE} venue=${venue}`;
      } else {
        if (qty <= 0) return { filled: false as const, reason: "would_open_short" };
        executedQty = Math.min(fillSim.executedQty, qty);
        if (executedQty <= 0) return { filled: false as const, reason: "would_open_short" };
        notional = executedQty * adj.fillPrice;
        txCost = adj.cost * executedQty;
        if (notional > maxNotional) return { filled: false as const, reason: "notional_limit" };
        const allocatedEntryCost = qty === executedQty ? entryCosts : entryCosts * (executedQty / qty);
        const proceeds = notional - txCost;
        realizedPnl += (adj.fillPrice - avg) * executedQty - txCost - allocatedEntryCost;
        cash += proceeds;
        cashDelta = proceeds;
        note = `CLOSE LONG ${executedQty} ${CAPITAL_SYMBOL} @ ${adj.fillPrice} (exit cost ${txCost}; entry cost ${allocatedEntryCost}; no short) ns=${CAPITAL_LEDGER_NAMESPACE} venue=${venue}`;
        qty -= executedQty;
        entryCosts -= allocatedEntryCost;
        if (qty <= 0) {
          qty = 0;
          avg = 0;
          entryCosts = 0;
        }
      }

      const now = new Date().toISOString();
      const orderId = crypto.randomUUID();
      await db.run(
        `INSERT INTO aura_capital_paper_orders
          (id, signal_id, created_at, action, qty, price, fill_price, notional, costs, status, reason, ledger_namespace, fund_class)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'filled', 'paper_fill', ?, ?)`,
        orderId,
        signalId,
        now,
        signal.action,
        executedQty,
        signal.price,
        adj.fillPrice,
        notional,
        txCost,
        CAPITAL_LEDGER_NAMESPACE,
        CAPITAL_FUND_CLASS,
      );
      await maybeCrash("after_order_insert");
      await abortIfShutdown();
      await db.run(
        `INSERT INTO aura_capital_paper_positions (ticker, qty, avg_price, realized_pnl, entry_costs, updated_at, ledger_namespace, fund_class)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(ticker) DO UPDATE SET
           qty = excluded.qty,
           avg_price = excluded.avg_price,
           realized_pnl = excluded.realized_pnl,
           entry_costs = excluded.entry_costs,
           updated_at = excluded.updated_at,
           ledger_namespace = excluded.ledger_namespace,
           fund_class = excluded.fund_class`,
        CAPITAL_SYMBOL,
        qty,
        avg,
        realizedPnl,
        entryCosts,
        now,
        CAPITAL_LEDGER_NAMESPACE,
        CAPITAL_FUND_CLASS,
      );
      await db.run(
        `INSERT INTO aura_capital_paper_ledger
          (id, created_at, entry_type, amount, cash_after, note, signal_id, ledger_namespace, fund_class)
         VALUES (?, ?, 'paper_fill', ?, ?, ?, ?, ?, ?)`,
        crypto.randomUUID(),
        now,
        cashDelta,
        cash,
        note,
        signalId,
        CAPITAL_LEDGER_NAMESPACE,
        CAPITAL_FUND_CLASS,
      );
      const equity = cash + qty * adj.fillPrice;
      await db.run(
        `INSERT INTO aura_capital_equity_marks
          (id, created_at, equity, cash, position_qty, signal_id, ledger_namespace, fund_class)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        crypto.randomUUID(),
        now,
        equity,
        cash,
        qty,
        signalId,
        CAPITAL_LEDGER_NAMESPACE,
        CAPITAL_FUND_CLASS,
      );
      await db.run(
        `UPDATE aura_capital_signals SET status = ?, error = NULL WHERE id = ?`,
        "paper_filled",
        signalId,
      );
      await maybeCrash("after_ledger");
      await abortIfShutdown();
      return {
        filled: true as const,
        reason:
          fillSim.reason === "paper_partial_fill" || fillSim.reason === "alpaca_paper_partial_fill"
            ? fillSim.reason
            : fillSim.reason === "alpaca_paper_fill" || fillSim.reason === "alpaca_paper_idempotent"
              ? fillSim.reason
              : "paper_fill",
        orderId,
        fillPrice: adj.fillPrice,
        executedQty,
        equity,
      };
    });

    if (result.filled && result.equity != null) {
      await enforceMaxDrawdown(result.equity);
      try {
        const { enforcePaperLossLimits } = await import("./auraCapitalPaperIntelligence");
        await enforcePaperLossLimits();
      } catch {
        /* intelligence guards must never block fill persistence */
      }
    }
    if (!result.filled) {
      const db = await getCapitalDb();
      await db.run(
        `UPDATE aura_capital_signals SET status = ?, error = ? WHERE id = ?`,
        `${CAPITAL_TERMINAL_REJECT_PREFIX}${result.reason}`,
        result.reason,
        signalId,
      );
    }
    return result;
  } catch (err) {
    if ((err as { capitalAbort?: string }).capitalAbort === "emergency_shutdown") {
      const db = await getCapitalDb();
      await db.run(
        `UPDATE aura_capital_signals SET status = 'blocked_shutdown', error = 'emergency_shutdown' WHERE id = ?`,
        signalId,
      );
      return { filled: false, reason: "emergency_shutdown" };
    }
    if (isUniqueConstraint(err)) {
      const db = await getCapitalDb();
      await db.run(`UPDATE aura_capital_signals SET status = 'paper_filled', error = NULL WHERE id = ?`, signalId);
      return { filled: true, reason: "paper_fill_idempotent", fillPrice: adj.fillPrice };
    }
    throw err;
  }
}

function redactPayload(raw: string): string {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if ("passphrase" in obj) obj.passphrase = "[REDACTED]";
    if ("secret" in obj) obj.secret = "[REDACTED]";
    return JSON.stringify(obj).slice(0, 4000);
  } catch {
    return "[unparseable]";
  }
}

async function processQueuedPaper(signal: CapitalSignal, signalId: string): Promise<{
  filled: boolean;
  reason: string;
  orderId?: string;
  fillPrice?: number;
}> {
  const paper = await executePaperOrder(signal, signalId);
  if (paper.reason === CAPITAL_INCOMPLETE_RECOVERY_ERROR) {
    return paper;
  }
  await capitalAudit("signal_ingest", `${signal.action} ${signal.ticker} paper=${paper.reason}`, paper.filled, {
    signalId,
  });
  if (paper.filled) {
    await emitCapitalNotify({
      kind: "fill",
      title: `AURA Capital — paper ${signal.action.toUpperCase()} ${signal.ticker}`,
      message: `Paper fill executedQty=${paper.executedQty ?? signal.qty} @ ${paper.fillPrice ?? signal.price} (order ${signal.price}, ${signal.priceSource}). Live trading DISABLED. Namespace ${CAPITAL_LEDGER_NAMESPACE}. FOUNDER-ONLY.`,
      dedupeKey: `fill|${signalId}`,
    });
  } else {
    const db = await getCapitalDb();
    const row = await db.get<{ status: string }>(`SELECT status FROM aura_capital_signals WHERE id = ?`, signalId);
    const status = String(row?.status || "");
    if (
      paper.reason === "alpaca_paper_pending" ||
      status === "alpaca_paper_pending"
    ) {
      return paper;
    }
    if (!status.startsWith(CAPITAL_TERMINAL_REJECT_PREFIX) && status !== "blocked_shutdown" && status !== "paper_filled") {
      await db.run(
        `UPDATE aura_capital_signals SET status = ?, error = ? WHERE id = ?`,
        `${CAPITAL_TERMINAL_REJECT_PREFIX}${paper.reason}`,
        paper.reason,
        signalId,
      );
    }
    await emitCapitalNotify({
      kind: "rejected",
      title: `AURA Capital — signal rejected (${paper.reason})`,
      message: `${signal.action.toUpperCase()} ${signal.ticker} reached terminal state ${CAPITAL_TERMINAL_REJECT_PREFIX}${paper.reason}. Live trading DISABLED.`,
      dedupeKey: `rejected|${signalId}`,
    });
  }
  return paper;
}

export async function waitForCapitalPaper(signalId?: string): Promise<void> {
  if (signalId && paperBySignal.has(signalId)) {
    await paperBySignal.get(signalId);
    return;
  }
  await capitalWorker;
}

async function enforceWebhookRateLimit(ip?: string | null): Promise<boolean> {
  const max = envInt("AURA_CAPITAL_WEBHOOK_RATE_LIMIT", 30);
  const windowMs = envInt("AURA_CAPITAL_WEBHOOK_RATE_WINDOW_MS", 60_000);
  const bucket = `ip:${String(ip || "unknown").slice(0, 80)}`;
  const now = Date.now();
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const row = await db.get<{ window_start: number; count: number }>(
    "SELECT window_start, count FROM aura_capital_rate_limit WHERE bucket = ?",
    bucket,
  );
  if (!row || now - Number(row.window_start) >= windowMs) {
    await db.run(
      `INSERT INTO aura_capital_rate_limit (bucket, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(bucket) DO UPDATE SET window_start = excluded.window_start, count = 1`,
      bucket,
      now,
    );
    return true;
  }
  if (Number(row.count) >= max) return false;
  await db.run(`UPDATE aura_capital_rate_limit SET count = count + 1 WHERE bucket = ?`, bucket);
  return true;
}

export async function ingestTradingViewWebhook(opts: {
  rawBody: string;
  signatureHeader?: string | null;
  tokenHeader?: string | null;
  ingressProofHeader?: string | null;
  ip?: string | null;
  processAsync?: boolean;
}): Promise<IngestResult> {
  const live = liveTradingStatus();
  const liveBlock = { enabled: false as const, hardBlock: true as const, reason: live.reason };

  if (!isCapitalModuleEnabled()) {
    return { status: 503, accepted: false, error: "module_disabled", liveTrading: liveBlock };
  }
  const gated = await requireCompleteCapitalRecoverySet();
  if (!gated.ok) {
    return { status: 503, accepted: false, error: CAPITAL_INCOMPLETE_RECOVERY_ERROR, liveTrading: liveBlock };
  }

  const raw = typeof opts.rawBody === "string" ? opts.rawBody : "";
  if (!raw) {
    return { status: 400, accepted: false, error: "missing_raw_body", liveTrading: liveBlock };
  }
  if (Buffer.byteLength(raw, "utf8") > CAPITAL_WEBHOOK_MAX_BYTES) {
    return { status: 413, accepted: false, error: "payload_too_large", liveTrading: liveBlock };
  }

  if (!(await enforceWebhookRateLimit(opts.ip))) {
    await capitalAudit("webhook_rate_limited", String(opts.ip || "unknown"), false, {});
    return { status: 429, accepted: false, error: "rate_limited", liveTrading: liveBlock };
  }

  const auth = verifyWebhookAuth(raw, {
    signature: opts.signatureHeader,
    token: opts.tokenHeader,
    ingressProof: opts.ingressProofHeader,
  });
  if (!auth.ok) {
    await capitalAudit("webhook_auth_fail", auth.reason, false, { ip: opts.ip || null });
    const status = auth.reason === "webhook_secret_not_configured" ? 503 : 401;
    return { status, accepted: false, error: auth.reason, liveTrading: liveBlock };
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { status: 400, accepted: false, error: "invalid_json", liveTrading: liveBlock };
  }

  const parsed = parseAndValidateSignal(payload);
  if (!parsed.ok) {
    const rejectId = await enqueueCapitalWork(async () => {
      await ensureAuraCapitalTables();
      const db = await getCapitalDb();
      const signalId = crypto.randomUUID();
      const rejectStatus = `${CAPITAL_TERMINAL_REJECT_PREFIX}${parsed.error.split(":")[0]}`;
      const dedupeKey = crypto.createHash("sha256").update(`reject|${parsed.error}|${raw}`).digest("hex");
      try {
        await db.run(
          `INSERT INTO aura_capital_signals
            (id, received_at, dedupe_key, delivery_key, order_identity_key, strategy, ticker, exchange, interval, action, qty, price, price_source, signal_time,
             order_id, auth_method, status, error, ledger_namespace, fund_class, payload_json)
           VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 0, 0, 'none', ?, NULL, ?, ?, ?, ?, ?, ?)`,
          signalId,
          new Date().toISOString(),
          dedupeKey,
          CAPITAL_STRATEGY,
          CAPITAL_SYMBOL,
          CAPITAL_EXCHANGE_DEFAULT,
          CAPITAL_TIMEFRAME,
          String(payload.action || payload["strategy.order.action"] || "unknown").slice(0, 32),
          new Date().toISOString(),
          auth.method,
          rejectStatus,
          parsed.error,
          CAPITAL_LEDGER_NAMESPACE,
          CAPITAL_FUND_CLASS,
          redactPayload(raw),
        );
      } catch (err) {
        if (!isUniqueConstraint(err)) throw err;
        const existing = await db.get<{ id: string }>(
          "SELECT id FROM aura_capital_signals WHERE dedupe_key = ?",
          dedupeKey,
        );
        await capitalAudit("signal_invalid", parsed.error, false, { ip: opts.ip || null, signalId: existing?.id });
        return existing?.id || signalId;
      }
      await capitalAudit("signal_invalid", parsed.error, false, { ip: opts.ip || null, signalId });
      return signalId;
    });
    return { status: 400, accepted: false, error: parsed.error, signalId: rejectId, liveTrading: liveBlock };
  }

  return enqueueCapitalWork(async () => {
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();

  const duplicateFromRow = async (
    kind: "delivery" | "order",
    id: string,
  ): Promise<IngestResult> => ({
    status: 200,
    accepted: false,
    duplicate: true,
    duplicateKind: kind,
    signalId: id,
    liveTrading: liveBlock,
  });

  if (parsed.signal.deliveryKey) {
    const dupDelivery = await db.get<{ id: string }>(
      "SELECT id FROM aura_capital_signals WHERE delivery_key = ?",
      parsed.signal.deliveryKey,
    );
    if (dupDelivery) {
      await capitalAudit("duplicate_delivery", dupDelivery.id, true, { deliveryKey: parsed.signal.deliveryKey });
      return duplicateFromRow("delivery", dupDelivery.id);
    }
  }

  const dupOrder = await db.get<{ id: string }>(
    "SELECT id FROM aura_capital_signals WHERE order_identity_key = ?",
    parsed.signal.orderIdentityKey,
  );
  if (dupOrder) {
    await capitalAudit("duplicate_order", dupOrder.id, true, { orderIdentityKey: parsed.signal.orderIdentityKey });
    return duplicateFromRow("order", dupOrder.id);
  }

  const existing = await db.get<{ id: string }>(
    "SELECT id FROM aura_capital_signals WHERE dedupe_key = ?",
    parsed.signal.dedupeKey,
  );
  if (existing) {
    await capitalAudit("duplicate_signal", existing.id, true, { dedupeKey: parsed.signal.dedupeKey });
    return duplicateFromRow("delivery", existing.id);
  }

  const signalId = crypto.randomUUID();
  const shutdown = await isEmergencyShutdown();
  const status = shutdown ? "blocked_shutdown" : "queued";
  try {
    await db.run(
      `INSERT INTO aura_capital_signals
        (id, received_at, dedupe_key, delivery_key, order_identity_key, strategy, ticker, exchange, interval, action, qty, price, price_source, signal_time,
         order_id, auth_method, status, error, ledger_namespace, fund_class, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      signalId,
      new Date().toISOString(),
      parsed.signal.dedupeKey,
      parsed.signal.deliveryKey,
      parsed.signal.orderIdentityKey,
      parsed.signal.strategy,
      parsed.signal.ticker,
      parsed.signal.exchange,
      parsed.signal.interval,
      parsed.signal.action,
      parsed.signal.qty,
      parsed.signal.price,
      parsed.signal.priceSource,
      parsed.signal.timeIso,
      parsed.signal.orderId,
      auth.method,
      status,
      CAPITAL_LEDGER_NAMESPACE,
      CAPITAL_FUND_CLASS,
      redactPayload(raw),
    );
  } catch (err) {
    if (isUniqueConstraint(err)) {
      const winner =
        (parsed.signal.deliveryKey
          ? await db.get<{ id: string }>("SELECT id FROM aura_capital_signals WHERE delivery_key = ?", parsed.signal.deliveryKey)
          : null) ||
        (await db.get<{ id: string }>(
          "SELECT id FROM aura_capital_signals WHERE order_identity_key = ?",
          parsed.signal.orderIdentityKey,
        )) ||
        (await db.get<{ id: string }>("SELECT id FROM aura_capital_signals WHERE dedupe_key = ?", parsed.signal.dedupeKey));
      const kind: "delivery" | "order" = String(err instanceof Error ? err.message : "").includes("order_identity")
        ? "order"
        : "delivery";
      return duplicateFromRow(kind, winner?.id || "unknown");
    }
    throw err;
  }

  if (shutdown) {
    await capitalAudit("signal_blocked_shutdown", signalId, true, {});
    await emitCapitalNotify({
      kind: "blocked",
      title: "AURA Capital — signal blocked (emergency shutdown)",
      message: `${parsed.signal.action.toUpperCase()} ${parsed.signal.ticker} blocked while emergency shutdown is active.`,
      dedupeKey: `blocked|${signalId}`,
    });
    return {
      status: 200,
      accepted: false,
      blocked: true,
      signalId,
      error: "emergency_shutdown",
      liveTrading: liveBlock,
    };
  }

  const asyncMode = opts.processAsync !== false;
  if (asyncMode) {
    const queued = enqueueCapitalWork(() => processQueuedPaper(parsed.signal, signalId));
    paperBySignal.set(signalId, queued);
    return {
      status: 202,
      accepted: true,
      queued: true,
      signalId,
      liveTrading: liveBlock,
    };
  }

  const paper = await processQueuedPaper(parsed.signal, signalId);
  return {
    status: 200,
    accepted: true,
    queued: false,
    signalId,
    paper,
    liveTrading: liveBlock,
  };
  });
}

export function proposedWebhookUrl(publicBase?: string | null): string {
  const base = String(publicBase || process.env.PUBLIC_BASE_URL || "https://ifcdc.org").replace(/\/$/, "");
  return `${base}${CAPITAL_WEBHOOK_PATH}`;
}

function sharpeRatio(returns: number[]): { sharpe: number | null; status: string; sampleSize: number } {
  if (returns.length < 2) {
    return { sharpe: null, status: "insufficient_data", sampleSize: returns.length };
  }
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length - 1);
  const std = Math.sqrt(variance);
  if (std === 0) {
    return { sharpe: null, status: "insufficient_variance", sampleSize: returns.length };
  }
  return { sharpe: mean / std, status: "ok", sampleSize: returns.length };
}

type CapitalAnalytics = {
  fills: number;
  signals: number;
  cash: number;
  positionQty: number;
  avgPrice: number;
  realizedPnl: number;
  unrealized: number | null;
  lastPrice: number | null;
  equity: number | null;
  sharpe: number | null;
  sharpeStatus: string;
  sharpeSampleSize: number;
  winRateUnknown: boolean;
  valuationBasis: "last_accepted_signal_price";
  valuationIsLiveMarket: false;
  valuationLabel: string;
  riskMetricBasis: "fill_based_paper_equity_marks";
  riskMetricsAreLiveMarkToMarket: false;
  sharpeLabel: string;
  paperPilot: typeof CAPITAL_PAPER_PILOT;
  ledgerNamespace: typeof CAPITAL_LEDGER_NAMESPACE;
  fundClass: typeof CAPITAL_FUND_CLASS;
};

export async function getCapitalAnalytics(): Promise<CapitalAnalytics> {
  const empty: CapitalAnalytics = {
    fills: 0,
    signals: 0,
    cash: 0,
    positionQty: 0,
    avgPrice: 0,
    realizedPnl: 0,
    unrealized: null as number | null,
    lastPrice: null as number | null,
    equity: null as number | null,
    sharpe: null as number | null,
    sharpeStatus: "insufficient_data",
    sharpeSampleSize: 0,
    winRateUnknown: true,
    valuationBasis: "last_accepted_signal_price" as const,
    valuationIsLiveMarket: false as const,
    valuationLabel:
      "Signal-based paper valuation using the last accepted (non-rejected) webhook order/close price. Not a live market quote.",
    riskMetricBasis: "fill_based_paper_equity_marks" as const,
    riskMetricsAreLiveMarkToMarket: false as const,
    sharpeLabel:
      "Fill-based paper risk metric from sequential fill equity marks. Not live mark-to-market.",
    paperPilot: CAPITAL_PAPER_PILOT,
    ledgerNamespace: CAPITAL_LEDGER_NAMESPACE,
    fundClass: CAPITAL_FUND_CLASS,
  };
  const db = (await capitalMutableInitAllowed())
    ? await (async () => {
        await ensureAuraCapitalTables();
        return getCapitalDb();
      })()
    : await getCapitalDbReadOnly();
  if (!db) return empty;
  const fills = Number(
    (await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM aura_capital_paper_orders WHERE status = 'filled' AND ledger_namespace = ?",
      CAPITAL_LEDGER_NAMESPACE,
    ))?.c ?? 0,
  );
  const signals = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM aura_capital_signals"))?.c ?? 0);
  const cash = await cashBalance();
  const pos = await db.get<{ qty: number; avg_price: number; realized_pnl: number }>(
    "SELECT qty, avg_price, realized_pnl FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
    CAPITAL_SYMBOL,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const last = await db.get<{ price: number }>(
    `SELECT price FROM aura_capital_signals
     WHERE ledger_namespace = ?
       AND status NOT LIKE ?
       AND status != 'blocked_shutdown'
     ORDER BY received_at DESC LIMIT 1`,
    CAPITAL_LEDGER_NAMESPACE,
    `${CAPITAL_TERMINAL_REJECT_PREFIX}%`,
  );
  const qty = Number(pos?.qty ?? 0);
  const avg = Number(pos?.avg_price ?? 0);
  const realizedPnl = Number(pos?.realized_pnl ?? 0);
  const lastPrice = last?.price != null ? Number(last.price) : null;
  const unrealized = lastPrice != null ? (lastPrice - avg) * qty : null;
  const equity = lastPrice != null ? cash + qty * lastPrice : cash;
  const marksRaw = await db.all<{ equity: number }>(
    `SELECT equity FROM aura_capital_equity_marks
     WHERE ledger_namespace = ? ORDER BY created_at ASC`,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const marks = Array.isArray(marksRaw) ? marksRaw : [];
  const returns: number[] = [];
  for (let i = 1; i < marks.length; i++) {
    const prev = Number(marks[i - 1]?.equity);
    const cur = Number(marks[i]?.equity);
    if (prev > 0) returns.push((cur - prev) / prev);
  }
  const sharpe = sharpeRatio(returns);
  return {
    fills,
    signals,
    cash,
    positionQty: qty,
    avgPrice: avg,
    realizedPnl,
    unrealized,
    lastPrice,
    equity,
    sharpe: sharpe.sharpe,
    sharpeStatus: sharpe.status,
    sharpeSampleSize: sharpe.sampleSize,
    winRateUnknown: sharpe.status !== "ok",
    valuationBasis: "last_accepted_signal_price",
    valuationIsLiveMarket: false,
    valuationLabel:
      "Signal-based paper valuation using the last accepted (non-rejected) webhook order/close price. Not a live market quote.",
    riskMetricBasis: "fill_based_paper_equity_marks",
    riskMetricsAreLiveMarkToMarket: false,
    sharpeLabel:
      "Fill-based paper risk metric from sequential fill equity marks. Not live mark-to-market.",
    paperPilot: CAPITAL_PAPER_PILOT,
    ledgerNamespace: CAPITAL_LEDGER_NAMESPACE,
    fundClass: CAPITAL_FUND_CLASS,
  };
}

export async function reconcileCapitalAccounting(): Promise<{
  ok: boolean;
  issues: string[];
  cash: number;
  positionQty: number;
  fillCount: number;
  ledgerFillCount: number;
}> {
  await ensureAuraCapitalTables();
  const db = await getCapitalDb();
  const issues: string[] = [];
  const rows = await db.all<{ amount: number; cash_after: number; entry_type: string }>(
    `SELECT amount, cash_after, entry_type FROM aura_capital_paper_ledger
     WHERE ledger_namespace = ? AND fund_class = ? ORDER BY created_at ASC`,
    CAPITAL_LEDGER_NAMESPACE,
    CAPITAL_FUND_CLASS,
  );
  const ledger = Array.isArray(rows) ? rows : [];
  let running = 0;
  for (const row of ledger) {
    running += Number(row.amount);
    if (Math.abs(running - Number(row.cash_after)) > 0.0001) {
      issues.push("ledger_cash_after_mismatch");
      break;
    }
  }
  const pos = await db.get<{ qty: number }>(
    "SELECT qty FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
    CAPITAL_SYMBOL,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const qty = Number(pos?.qty ?? 0);
  if (qty < 0) issues.push("negative_position_not_allowed_long_only");
  const fillCount = Number(
    (await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM aura_capital_paper_orders WHERE status = 'filled' AND ledger_namespace = ?",
      CAPITAL_LEDGER_NAMESPACE,
    ))?.c ?? 0,
  );
  const ledgerFillCount = Number(
    (await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM aura_capital_paper_ledger WHERE entry_type = 'paper_fill' AND ledger_namespace = ?",
      CAPITAL_LEDGER_NAMESPACE,
    ))?.c ?? 0,
  );
  if (fillCount !== ledgerFillCount) issues.push("order_ledger_fill_count_mismatch");
  const queuedWithFill = Number(
    (
      await db.get<{ c: number }>(
        `SELECT COUNT(*) as c FROM aura_capital_signals s
         JOIN aura_capital_paper_ledger l ON l.signal_id = s.id AND l.entry_type = 'paper_fill'
         WHERE s.status = 'queued'`,
      )
    )?.c ?? 0,
  );
  if (queuedWithFill > 0) issues.push("queued_signal_already_has_ledger_effect");
  const cash = await cashBalance();
  const starting = Number(
    (await db.get<{ paper_starting_cash: number }>(
      "SELECT paper_starting_cash FROM aura_capital_control WHERE id = 'default'",
    ))?.paper_starting_cash ?? 0,
  );
  const posFull = await db.get<{ qty: number; avg_price: number; realized_pnl: number; entry_costs: number }>(
    "SELECT qty, avg_price, realized_pnl, entry_costs FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
    CAPITAL_SYMBOL,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const realizedPnl = Number(posFull?.realized_pnl ?? 0);
  const entryCostsOpen = Number(posFull?.entry_costs ?? 0);
  const avgPrice = Number(posFull?.avg_price ?? 0);
  const lastMark = await db.get<{ equity: number; cash: number; position_qty: number }>(
    `SELECT equity, cash, position_qty FROM aura_capital_equity_marks
     WHERE ledger_namespace = ? ORDER BY created_at DESC LIMIT 1`,
    CAPITAL_LEDGER_NAMESPACE,
  );
  if (qty === 0) {
    if (Math.abs(cash - starting - realizedPnl) > 0.02) issues.push("realized_pnl_cash_mismatch");
  } else if (lastMark) {
    const expectedEquity = cash + qty * avgPrice;
    if (Math.abs(Number(lastMark.cash) - cash) > 0.02) issues.push("equity_mark_cash_mismatch");
    if (Math.abs(Number(lastMark.position_qty) - qty) > 0.0001) issues.push("equity_mark_qty_mismatch");
    if (Math.abs(Number(lastMark.equity) - (Number(lastMark.cash) + Number(lastMark.position_qty) * Number(posFull?.avg_price ?? 0))) > 0.05) {
      /* fill marks use fill price, not avg; skip avg check */
    }
  }
  const costs = await db.all<{ costs: number; action: string }>(
    `SELECT costs, action FROM aura_capital_paper_orders WHERE status = 'filled' AND ledger_namespace = ?`,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const costRows = Array.isArray(costs) ? costs : [];
  const totalCosts = costRows.reduce((s, r) => s + Number(r.costs || 0), 0);
  if (qty === 0 && totalCosts > 0 && Math.abs(realizedPnl - (cash - starting)) > 0.02) {
    issues.push("entry_exit_costs_unaccounted");
  }
  if (qty > 0 && entryCostsOpen < 0) issues.push("entry_costs_negative");
  return { ok: issues.length === 0, issues, cash, positionQty: qty, fillCount, ledgerFillCount };
}

async function listFromCapital<T>(query: (db: Database) => Promise<T[] | undefined>, empty: T[] = []): Promise<T[]> {
  const db = (await capitalMutableInitAllowed())
    ? await (async () => {
        await ensureAuraCapitalTables();
        return getCapitalDb();
      })()
    : await getCapitalDbReadOnly();
  if (!db) return empty;
  const rows = await query(db);
  return Array.isArray(rows) ? rows : empty;
}

export async function listCapitalSignals(limit = 50) {
  return listFromCapital((db) =>
    db.all(
      `SELECT id, received_at as receivedAt, ticker, interval, action, qty, price, status, error, auth_method as authMethod
     FROM aura_capital_signals ORDER BY received_at DESC LIMIT ?`,
      Math.min(limit, 200),
    ),
  );
}

export async function listCapitalAudit(limit = 50) {
  return listFromCapital((db) =>
    db.all(
      `SELECT id, created_at as createdAt, action, detail, ok FROM aura_capital_audit ORDER BY created_at DESC LIMIT ?`,
      Math.min(limit, 200),
    ),
  );
}

export async function listCapitalLedger(limit = 50) {
  return listFromCapital((db) =>
    db.all(
      `SELECT id, created_at as createdAt, entry_type as entryType, amount, cash_after as cashAfter, note, ledger_namespace as ledgerNamespace, fund_class as fundClass
     FROM aura_capital_paper_ledger WHERE ledger_namespace = ? AND fund_class = ? ORDER BY created_at DESC LIMIT ?`,
      CAPITAL_LEDGER_NAMESPACE,
      CAPITAL_FUND_CLASS,
      Math.min(limit, 200),
    ),
  );
}

export async function assertNonprofitSegregation(): Promise<{ ok: boolean; mixed: string[] }> {
  const hq = await getDb();
  const mixed: string[] = [];
  for (const table of NONPROFIT_TABLES) {
    try {
      await hq.get(`SELECT COUNT(*) as c FROM ${table} WHERE 1=0`);
    } catch {
      /* table may not exist in unit tmp db */
    }
  }
  const db = (await capitalMutableInitAllowed())
    ? await (async () => {
        await ensureAuraCapitalTables();
        return getCapitalDb();
      })()
    : await getCapitalDbReadOnly();
  if (!db) return { ok: true, mixed };
  const badNs = await db.get<{ c: number }>(
    `SELECT COUNT(*) as c FROM aura_capital_paper_ledger
     WHERE ledger_namespace != ? OR fund_class != ?`,
    CAPITAL_LEDGER_NAMESPACE,
    CAPITAL_FUND_CLASS,
  );
  if (Number(badNs?.c ?? 0) > 0) mixed.push("aura_capital_paper_ledger_namespace");
  const forbiddenNs = await db.get<{ c: number }>(
    `SELECT COUNT(*) as c FROM aura_capital_paper_ledger
     WHERE ledger_namespace IN (${FORBIDDEN_LEDGER_NAMESPACES.map(() => "?").join(",")})
        OR fund_class IN (${FORBIDDEN_FUND_CLASSES.map(() => "?").join(",")})`,
    ...FORBIDDEN_LEDGER_NAMESPACES,
    ...FORBIDDEN_FUND_CLASSES,
  );
  if (Number(forbiddenNs?.c ?? 0) > 0) mixed.push("forbidden_nonprofit_namespace");
  return { ok: mixed.length === 0, mixed };
}

export const CAPITAL_WORKER_DEFAULT_URL = "https://aura-capital-webhook.813786b.workers.dev";
const WORKER_PROBE_TTL_MS = 60_000;
/**
 * Founder HQ message "TradingView configuration is complete / corrected JSON accepted"
 * timestamp Sunday 2026-12-13 8:58 PM America/New_York = 2026-12-14T01:58:00.000Z.
 * HMAC row d6249847 at 2026-12-14T01:11:34.105Z is PRE-FIX historical, not post-correction reject.
 */
export const FOUNDER_TV_JSON_COMPLETE_AT = "2026-12-14T01:58:00.000Z";

export type ConnectivityTone = "verified" | "pending" | "blocked";
export type ConnectivityLane = "hq" | "ingress" | "paper" | "market" | "brokerage" | "intelligence";

export interface ConnectivityIndicator {
  id: string;
  label: string;
  tone: ConnectivityTone;
  detail: string;
  lane: ConnectivityLane;
}

type WorkerProbeFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number }>;

interface WorkerProbeResult {
  urlHost: string;
  getStatus: number | null;
  postStatus: number | null;
  get405: boolean;
  unauthorizedPost403: boolean;
  probed: boolean;
  detail: string;
}

let workerProbeFetch: WorkerProbeFetch | null = null;
let workerProbeSkipOverride: boolean | null = null;
let workerProbeCache: { at: number; value: WorkerProbeResult } | null = null;

export function setCapitalWorkerProbeForTests(opts: { fetch?: WorkerProbeFetch | null; skip?: boolean } | null): void {
  if (!opts) {
    workerProbeFetch = null;
    workerProbeSkipOverride = null;
    workerProbeCache = null;
    return;
  }
  if (opts.fetch !== undefined) workerProbeFetch = opts.fetch;
  if (opts.skip !== undefined) workerProbeSkipOverride = opts.skip;
  workerProbeCache = null;
}

function capitalGitSha(): string | null {
  const raw =
    process.env.RENDER_GIT_COMMIT ||
    process.env.GIT_COMMIT ||
    process.env.RENDER_GIT_COMMIT_SHA ||
    "";
  const sha = raw.trim();
  return sha ? sha.slice(0, 7) : null;
}

function workerUrl(): string {
  const override = (process.env.AURA_CAPITAL_WORKER_URL || "").trim();
  return override || CAPITAL_WORKER_DEFAULT_URL;
}

function workerHost(url = workerUrl()): string {
  try {
    return new URL(url).host;
  } catch {
    return "unconfigured";
  }
}

function shouldSkipWorkerProbe(): boolean {
  if (workerProbeSkipOverride != null) return workerProbeSkipOverride;
  const v = (process.env.AURA_CAPITAL_SKIP_WORKER_PROBE || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

async function probeWorkerIngress(): Promise<WorkerProbeResult> {
  const host = workerHost();
  if (shouldSkipWorkerProbe()) {
    return {
      urlHost: host,
      getStatus: null,
      postStatus: null,
      get405: false,
      unauthorizedPost403: false,
      probed: false,
      detail: "Worker probe skipped this process — not verified here",
    };
  }
  const now = Date.now();
  if (workerProbeCache && now - workerProbeCache.at < WORKER_PROBE_TTL_MS) {
    return workerProbeCache.value;
  }
  const url = workerUrl();
  const doFetch: WorkerProbeFetch =
    workerProbeFetch ||
    (async (target, init) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 2500);
      try {
        const res = await fetch(target, {
          method: init?.method || "GET",
          headers: init?.headers,
          body: init?.body,
          signal: ctrl.signal,
        });
        return { status: res.status };
      } finally {
        clearTimeout(t);
      }
    });
  try {
    const getRes = await doFetch(url, { method: "GET" });
    const postRes = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const get405 = getRes.status === 405;
    const unauthorizedPost403 = postRes.status === 403;
    const value: WorkerProbeResult = {
      urlHost: host,
      getStatus: getRes.status,
      postStatus: postRes.status,
      get405,
      unauthorizedPost403,
      probed: true,
      detail: `GET ${getRes.status}${get405 ? " (method_not_allowed verified)" : ""} · unauthorized POST ${postRes.status}${unauthorizedPost403 ? " (fail-closed)" : ""}`,
    };
    workerProbeCache = { at: now, value };
    return value;
  } catch {
    const value: WorkerProbeResult = {
      urlHost: host,
      getStatus: null,
      postStatus: null,
      get405: false,
      unauthorizedPost403: false,
      probed: true,
      detail: "Worker probe failed — pending, not green",
    };
    workerProbeCache = { at: now, value };
    return value;
  }
}

function paperFlagEnabled(): boolean {
  const v = (process.env.AURA_CAPITAL_PAPER_TRADING_ENABLED || "false").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

export function buildOperationalConnectivity(opts: {
  gitSha: string | null;
  moduleEnabled: boolean;
  paperFlag: boolean;
  secretConfigured: boolean;
  hmacSignals: number;
  lastSignalStatus: string | null;
  lastSignalAuthMethod: string | null;
  lastSignalAgeMs: number | null;
  lastSignalReceivedAt?: string | null;
  genuineHmacFills: number;
  fills: number;
  monitorRunning: boolean;
  monitorTicks: number;
  monitorStale: boolean;
  live: { enabled: false; hardBlock: true; brokerageConfigured: false };
  worker: WorkerProbeResult;
  market?: { label?: string; status?: string; source?: string; lastBarDate?: string | null; blockReason?: string | null; probedAt?: string | null } | null;
  intelligencePresent: boolean;
  paperBroker?: {
    keysPresent?: boolean;
    skipped?: boolean;
    authOk?: boolean;
    reason?: string;
    probedAt?: string | null;
    accountStatus?: string | null;
    cash?: number | null;
    buyingPower?: number | null;
    equity?: number | null;
    positionCount?: number;
    spyOk?: boolean;
    spyLast?: number | null;
    spyAgeMs?: number | null;
    spyFeed?: string | null;
    spyLimitation?: string;
    clockOpen?: boolean | null;
    productionCalled?: false;
  } | null;
  paperTls?: {
    ok?: boolean;
    tlsVerified?: boolean;
    unauthStatus?: number | null;
    reason?: string;
    skipped?: boolean;
  } | null;
  hmacAlpacaFills?: number;
  alpacaHmacRoutingEnabled?: boolean;
}): {
  generatedAt: string;
  gitSha: string | null;
  liveTradingHardBlock: true;
  autoDeploy: "unknown";
  merge: false;
  dashboardReady: boolean;
  paperPerformanceCert: "withheld";
  lanes: {
    liveMarketConnectivity: ConnectivityIndicator;
    activePaperTrading: ConnectivityIndicator;
    realMoneyBrokerage: ConnectivityIndicator;
  };
  indicators: ConnectivityIndicator[];
} {
  const lastReject = Boolean(opts.lastSignalStatus && String(opts.lastSignalStatus).startsWith("rejected_"));
  const hmacHistorical = opts.hmacSignals > 0 || opts.lastSignalAuthMethod === "hmac";
  const correctionMs = Date.parse(FOUNDER_TV_JSON_COMPLETE_AT);
  const lastAtMs = opts.lastSignalReceivedAt ? Date.parse(opts.lastSignalReceivedAt) : NaN;
  const lastIsPreFix =
    Number.isFinite(lastAtMs) && Number.isFinite(correctionMs) && lastAtMs < correctionMs;
  const postFixDelivery = Number.isFinite(lastAtMs) && lastAtMs >= correctionMs && opts.lastSignalAuthMethod === "hmac";
  const hmacCurrent = Boolean(opts.lastSignalAuthMethod === "hmac" && !opts.monitorStale && !lastIsPreFix);
  const paperExecutionVerified = opts.genuineHmacFills > 0;
  const tvAcceptedVerified = paperExecutionVerified && !lastReject;
  const marketObserved = opts.market?.label === "observed" && (opts.market?.status === "ok" || opts.market?.status === "observed");
  const signalFresh = opts.lastSignalAgeMs != null && !opts.monitorStale && !lastIsPreFix;

  const hqHealth: ConnectivityIndicator = {
    id: "hq_health",
    label: "HQ health",
    tone: "verified",
    detail: `Command Center snapshot served · SHA ${opts.gitSha || "unknown-this-process"}`,
    lane: "hq",
  };
  const worker405: ConnectivityIndicator = {
    id: "worker_get_405",
    label: "Worker GET 405",
    tone: opts.worker.get405 ? "verified" : "pending",
    detail: opts.worker.detail,
    lane: "ingress",
  };
  const worker403: ConnectivityIndicator = {
    id: "worker_unauthorized_post_403",
    label: "Worker unauthorized POST 403",
    tone: opts.worker.unauthorizedPost403 ? "verified" : "pending",
    detail: opts.worker.probed
      ? `POST status ${opts.worker.postStatus ?? "none"}`
      : "Not probed this process — do not assume green",
    lane: "ingress",
  };
  const hmacIngestHistorical: ConnectivityIndicator = {
    id: "hmac_ingest_historical",
    label: "HMAC ingest (historical)",
    tone: hmacHistorical ? "verified" : "pending",
    detail: hmacHistorical
      ? `${opts.hmacSignals} HMAC signal(s) recorded · last ${opts.lastSignalReceivedAt || "unknown"} ${opts.lastSignalStatus || ""} · not current TV delivery`
      : `No HMAC-authenticated signal observed · secretConfigured=${opts.secretConfigured}`,
    lane: "ingress",
  };
  const hmacIngest: ConnectivityIndicator = {
    id: "hmac_ingest",
    label: "HMAC ingest (current)",
    tone: hmacCurrent ? "verified" : "pending",
    detail: hmacCurrent
      ? `Current HMAC row ${opts.lastSignalReceivedAt || ""} status ${opts.lastSignalStatus || "unknown"} · secretConfigured=${opts.secretConfigured}`
      : lastIsPreFix
        ? `Last HMAC ${opts.lastSignalReceivedAt || "none"} is PRE-FIX vs Founder JSON complete ${FOUNDER_TV_JSON_COMPLETE_AT} — historical only`
        : `No current HMAC delivery (fresh, post-correction) · secretConfigured=${opts.secretConfigured}`,
    lane: "ingress",
  };
  const tvPostCorrection: ConnectivityIndicator = {
    id: "tv_post_correction_delivery",
    label: "TradingView post-correction delivery",
    tone: postFixDelivery ? "verified" : "pending",
    detail: postFixDelivery
      ? `HMAC after ${FOUNDER_TV_JSON_COMPLETE_AT}: ${opts.lastSignalReceivedAt} ${opts.lastSignalStatus || ""}`
      : `No HQ signal after Founder JSON complete ${FOUNDER_TV_JSON_COMPLETE_AT}. Worker cannot see TradingView alert history. Founder: wait for next SPY 1h bar or confirm alert webhook URL is still ${CAPITAL_WORKER_DEFAULT_URL} and JSON strategy exact.`,
    lane: "ingress",
  };
  const modulePaper: ConnectivityIndicator = {
    id: "module_paper_flags",
    label: "Module + paper flags",
    tone: opts.moduleEnabled && opts.paperFlag ? "verified" : "pending",
    detail: `AURA_CAPITAL_ENABLED=${opts.moduleEnabled} · AURA_CAPITAL_PAPER_TRADING_ENABLED=${opts.paperFlag} (flags, not fills)`,
    lane: "paper",
  };
  const monitor: ConnectivityIndicator = {
    id: "monitor_running",
    label: "Autonomous monitor",
    tone: opts.monitorRunning ? "verified" : "pending",
    detail: opts.monitorRunning
      ? `in-process HQ Express running · ticks ${opts.monitorTicks}`
      : "Monitor idle this process",
    lane: "paper",
  };
  const lastSignalFreshness: ConnectivityIndicator = {
    id: "last_signal_freshness",
    label: "Last signal freshness",
    tone: signalFresh ? "verified" : "pending",
    detail:
      opts.lastSignalAgeMs == null
        ? "No signal observed"
        : lastIsPreFix
          ? `Last signal ${opts.lastSignalReceivedAt} ${opts.lastSignalStatus || "unknown"} is PRE-FIX historical (JSON complete ${FOUNDER_TV_JSON_COMPLETE_AT}) — not a post-correction reject`
          : opts.monitorStale
            ? `Last signal ${opts.lastSignalStatus || "unknown"} is stale (${Math.round(opts.lastSignalAgeMs / 60000)}m) — monitor ticks are separate`
            : `Last signal ${opts.lastSignalStatus || "unknown"} age ${Math.round(opts.lastSignalAgeMs / 1000)}s`,
    lane: "ingress",
  };
  const hardBlock: ConnectivityIndicator = {
    id: "live_hard_block",
    label: "Live trading hard-block",
    tone: opts.live.hardBlock && opts.live.enabled === false ? "verified" : "blocked",
    detail: "UNCONDITIONAL live brokerage block until separate cert + Founder auth",
    lane: "brokerage",
  };
  const paperExecution: ConnectivityIndicator = {
    id: "paper_execution",
    label: "Paper execution",
    tone: paperExecutionVerified ? "verified" : "pending",
    detail:
      opts.genuineHmacFills === 0
        ? `0 genuine HMAC paper fills (ledger fills=${opts.fills}) — execution green only with HMAC+paper_filled provenance`
        : `${opts.genuineHmacFills} genuine HMAC paper fill(s)${lastReject ? ` · last signal still ${opts.lastSignalStatus}` : ""}`,
    lane: "paper",
  };
  const tvAccepted: ConnectivityIndicator = {
    id: "tv_accepted_signals",
    label: "TradingView accepted signals",
    tone: tvAcceptedVerified ? "verified" : "pending",
    detail: lastIsPreFix
      ? `Last row ${opts.lastSignalStatus} at ${opts.lastSignalReceivedAt} is PRE-FIX historical — not post-correction reject evidence`
      : lastReject
        ? `Last signal ${opts.lastSignalStatus} — HMAC is not an accepted strategy fill`
        : opts.genuineHmacFills === 0
          ? "0 genuine HMAC paper fills — HMAC delivery is not TV-accepted execution"
          : "Accepted paper fills with HMAC provenance",
    lane: "ingress",
  };
  const brokerage: ConnectivityIndicator = {
    id: "live_brokerage",
    label: "Real-money brokerage execution",
    tone: "blocked",
    detail: "No live brokerage adapter. Never green in this build. LIVE_TRADING_HARD_BLOCK remains.",
    lane: "brokerage",
  };
  const pb = opts.paperBroker || null;
  const paperAuthCurrent = Boolean(pb?.authOk && pb?.probedAt && pb?.productionCalled === false);
  const spyFresh =
    Boolean(pb?.spyOk && pb?.spyLast && pb.spyLast > 0) &&
    pb?.spyAgeMs != null &&
    Number.isFinite(pb.spyAgeMs) &&
    pb.spyAgeMs >= 0 &&
    pb.spyAgeMs <= 24 * 60 * 60 * 1000;
  const tls = opts.paperTls || null;
  const alpacaPaperTls: ConnectivityIndicator = {
    id: "alpaca_paper_tls",
    label: "Alpaca paper TLS verify-on (this process)",
    tone: tls?.ok && tls?.tlsVerified ? "verified" : "pending",
    detail: tls?.ok && tls?.tlsVerified
      ? `CURRENT Node fetch TLS verified · unauth HTTP ${tls.unauthStatus} (expect 401) · ${tls.reason}`
      : tls?.skipped
        ? "TLS probe skipped this process — not green"
        : `Node TLS not current (${tls?.reason || "not probed"}). Python 3.9 empty CA store is not used by HQ.`,
    lane: "brokerage",
  };
  const alpacaPaperAuth: ConnectivityIndicator = {
    id: "alpaca_paper_auth",
    label: "Alpaca paper auth (this process)",
    tone: paperAuthCurrent ? "verified" : "pending",
    detail: paperAuthCurrent
      ? `CURRENT paper-api.alpaca.markets /v2/account ${pb?.accountStatus || "ok"} at ${pb?.probedAt}`
      : pb?.skipped
        ? "Skipped this process (AURA_CAPITAL_SKIP_BROKER_PROBE) — not green"
        : pb?.keysPresent
          ? `Keys present but auth not verified this process (${pb?.reason || "unknown"})`
          : `Sandbox keys unset in this process (${pb?.reason || "sandbox_credentials_unset"}). Render Save Only without restart cannot load keys. Production SHA 13e2644 does not include this client.`,
    lane: "brokerage",
  };
  const alpacaPaperAccount: ConnectivityIndicator = {
    id: "alpaca_paper_account",
    label: "Alpaca paper balances (this process)",
    tone: paperAuthCurrent && pb?.cash != null && pb?.buyingPower != null ? "verified" : "pending",
    detail:
      paperAuthCurrent && pb?.cash != null && pb?.buyingPower != null
        ? `CURRENT cash=${pb.cash} buyingPower=${pb.buyingPower} equity=${pb.equity ?? "n/a"} positions=${pb.positionCount ?? 0}`
        : "No current paper account snapshot this process",
    lane: "brokerage",
  };
  const alpacaPaperMarket: ConnectivityIndicator = {
    id: "alpaca_paper_market_data",
    label: "Alpaca paper IEX SPY (this process)",
    tone: paperAuthCurrent && spyFresh ? "verified" : "pending",
    detail:
      paperAuthCurrent && spyFresh
        ? `CURRENT SPY last=${pb?.spyLast} ageMs=${pb?.spyAgeMs} feed=${pb?.spyFeed || "iex"} · ${pb?.spyLimitation || "IEX not SIP"}`
        : `Paper IEX SPY not current (${pb?.spyLimitation || "IEX not SIP; no Yahoo; no paid SIP"})`,
    lane: "market",
  };
  const hmacAlpacaFills = Number(opts.hmacAlpacaFills || 0);
  const alpacaPaperOrders: ConnectivityIndicator = {
    id: "alpaca_paper_hmac_routing",
    label: "TV HMAC → Alpaca PAPER routing (this HQ process)",
    tone: hmacAlpacaFills > 0 ? "verified" : "pending",
    detail:
      hmacAlpacaFills > 0
        ? `CURRENT ${hmacAlpacaFills} HMAC paper fill(s) persisted from Alpaca PAPER this HQ process. Isolated cert script is a separate row. Founder-verified external is not this process.`
        : opts.alpacaHmacRoutingEnabled
          ? "HMAC→Alpaca PAPER routing armed in this SHA (keys present). 0 HMAC Alpaca fills this process — not green. Isolated cert ≠ HMAC. Founder-verified external ≠ this process."
          : "HMAC→Alpaca PAPER routing idle (sandbox keys unset this process). sqlite_sim remains until keys load after authorized deploy+restart. Isolated cert ≠ HMAC.",
    lane: "brokerage",
  };
  const paperCert: ConnectivityIndicator = {
    id: "paper_cert",
    label: "Paper trading performance cert",
    tone: "pending",
    detail: "WITHHELD — separate from dashboard deploy readiness; requires genuine HMAC fills + Founder cert",
    lane: "paper",
  };
  const dashboardReadyInd: ConnectivityIndicator = {
    id: "dashboard_ready",
    label: "Dashboard deploy readiness",
    tone: opts.moduleEnabled && opts.intelligencePresent && opts.live.hardBlock ? "verified" : "pending",
    detail:
      "Command Center can show honest pending/verified lanes without a trade. Not paper-performance certification. Auto-Deploy is not claimed.",
    lane: "hq",
  };
  const autoDeployInd: ConnectivityIndicator = {
    id: "auto_deploy",
    label: "Render Auto-Deploy",
    tone: "pending",
    detail: "Unknown this process — Render dashboard not probed; Auto-Deploy is not hardcoded OFF or verified",
    lane: "hq",
  };
  const market: ConnectivityIndicator = {
    id: "live_market_data",
    label: "Live market connectivity",
    tone: marketObserved ? "verified" : "pending",
    detail: marketObserved
      ? `Observed public feed (${opts.market?.source || "public"})${opts.market?.lastBarDate ? ` lastBar=${opts.market.lastBarDate}` : ""} — quotes only, not brokerage`
      : `Market data ${opts.market?.status || "unknown"} / ${opts.market?.label || "unknown"}${opts.market?.blockReason ? ` · ${opts.market.blockReason}` : ""} — fail-closed Unknown, not live brokerage`,
    lane: "market",
  };
  const intel: ConnectivityIndicator = {
    id: "financial_intelligence",
    label: "Financial intelligence",
    tone: opts.intelligencePresent ? "verified" : "pending",
    detail: opts.intelligencePresent
      ? "Engine present on this SHA — observed vs ai_generated labels. Performance remains insufficient_data until genuine fills (not a track record)"
      : "Isolated on PR #125 — pending on live until this SHA deploys",
    lane: "intelligence",
  };

  const liveMarketConnectivity: ConnectivityIndicator = {
    ...market,
    id: "live_market_connectivity_lane",
    label: "Live market connectivity",
  };
  const activePaperTrading: ConnectivityIndicator = {
    id: "active_paper_trading_lane",
    label: "Active paper trading",
    tone: opts.moduleEnabled && opts.paperFlag ? (paperExecutionVerified ? "verified" : "pending") : "pending",
    detail: paperExecution.detail,
    lane: "paper",
  };
  const realMoneyBrokerage: ConnectivityIndicator = brokerage;
  const dashboardReady = opts.moduleEnabled && opts.intelligencePresent && opts.live.hardBlock;

  return {
    generatedAt: new Date().toISOString(),
    gitSha: opts.gitSha,
    liveTradingHardBlock: true,
    autoDeploy: "unknown",
    merge: false,
    dashboardReady,
    paperPerformanceCert: "withheld",
    lanes: { liveMarketConnectivity, activePaperTrading, realMoneyBrokerage },
    indicators: [
      hqHealth,
      dashboardReadyInd,
      autoDeployInd,
      worker405,
      worker403,
      hmacIngestHistorical,
      hmacIngest,
      tvPostCorrection,
      modulePaper,
      monitor,
      lastSignalFreshness,
      hardBlock,
      paperExecution,
      tvAccepted,
      brokerage,
      alpacaPaperTls,
      alpacaPaperAuth,
      alpacaPaperAccount,
      alpacaPaperMarket,
      alpacaPaperOrders,
      paperCert,
      market,
      intel,
    ],
  };
}

export async function getCommandCenterSnapshot(publicBase?: string | null) {
  const recovery = await assessCapitalRecoverySet();
  const db = isCapitalModuleEnabled() && !recovery.partial
    ? await (async () => {
        await ensureAuraCapitalTables();
        return getCapitalDb();
      })()
    : await getCapitalDbReadOnly();
  const control = db
    ? await db.get<{
    emergency_shutdown: number;
    shutdown_reason: string | null;
    shutdown_at: string | null;
    paper_starting_cash: number;
    recovered_at: string | null;
    updated_at: string;
  }>("SELECT * FROM aura_capital_control WHERE id = 'default'")
    : undefined;
  const last = db
    ? await db.get<{ received_at: string; status: string; auth_method: string | null }>(
        "SELECT received_at, status, auth_method FROM aura_capital_signals ORDER BY received_at DESC LIMIT 1",
      )
    : undefined;
  const hmacRow = db
    ? await db.get<{ hmac: number }>(
        "SELECT SUM(CASE WHEN auth_method = 'hmac' THEN 1 ELSE 0 END) as hmac FROM aura_capital_signals",
      )
    : undefined;
  const genuineHmacFillRow = db
    ? await db.get<{ c: number }>(
        `SELECT COUNT(*) as c
         FROM aura_capital_signals s
         JOIN aura_capital_paper_ledger l ON l.signal_id = s.id AND l.entry_type = 'paper_fill'
         WHERE s.auth_method = 'hmac' AND s.status = 'paper_filled'`,
      )
    : undefined;
  const hmacAlpacaFillRow = db
    ? await db.get<{ c: number }>(
        `SELECT COUNT(*) as c
         FROM aura_capital_signals s
         JOIN aura_capital_paper_ledger l ON l.signal_id = s.id AND l.entry_type = 'paper_fill'
         WHERE s.auth_method = 'hmac' AND s.status = 'paper_filled' AND l.note LIKE '%venue=alpaca_paper%'`,
      )
    : undefined;
  const analytics = await getCapitalAnalytics();
  const live = liveTradingStatus();
  const secretSet = Boolean(getCapitalWebhookSecret());
  const lastAgeMs = last?.received_at ? Date.now() - Date.parse(last.received_at) : null;
  const monitor = getCapitalMonitorSnapshot();
  const ingress = getIngressContract();
  const tvIngress = evaluateTradingViewCertificateIngress();
  const worker = await probeWorkerIngress();
  const independentShutdown = await readIndependentShutdown();
  const emergencyShutdown = independentShutdown || Boolean(control?.emergency_shutdown) || capitalEmergencyShutdownLatch;
  const snapshot = {
    module: CAPITAL_MODULE,
    product: "AURA Capital Intelligence — Trading Command Center",
    branding: "ifcdc-black-gold",
    moduleEnabled: isCapitalModuleEnabled(),
    dashboardReadOnly: !isCapitalModuleEnabled(),
    paperPilot: CAPITAL_PAPER_PILOT,
    strategy: CAPITAL_STRATEGY,
    symbol: CAPITAL_SYMBOL,
    timeframe: CAPITAL_TIMEFRAME,
    webhook: {
      proposedUrl: proposedWebhookUrl(publicBase),
      path: CAPITAL_WEBHOOK_PATH,
      secretConfigured: secretSet,
      failClosed: true,
      liveEnabled: false,
      hmacRequired: true,
      passphraseEquivalentToHmac: false,
      hmacHeader: HMAC_HEADER_NAME,
      hmacSignsOriginalRawBody: true,
      maxPayloadBytes: CAPITAL_WEBHOOK_MAX_BYTES,
      founderOnlyNotifications: CAPITAL_NOTIFY_FOUNDER_ONLY,
      ingress,
      tradingViewCertificateIngress: tvIngress,
    },
    liveTrading: live,
    recovery,
    paperTrading: {
      enabled: isCapitalModuleEnabled() && isPaperTradingEnabled() && !emergencyShutdown && !recovery.partial,
      pilot: CAPITAL_PAPER_PILOT,
      longOnly: true,
      emergencyShutdown,
      shutdownReason: control?.shutdown_reason || null,
      shutdownAt: control?.shutdown_at || null,
      recoveredAt: control?.recovered_at || null,
      startingCash: Number(control?.paper_starting_cash ?? 100000),
      slippageBps: envFloat("AURA_CAPITAL_PAPER_SLIPPAGE_BPS", 5),
      costBps: envFloat("AURA_CAPITAL_PAPER_COST_BPS", 1),
      maxPositionQty: envInt("AURA_CAPITAL_MAX_POSITION_QTY", 100),
      maxNotional: envInt("AURA_CAPITAL_MAX_NOTIONAL", 50_000),
      maxDrawdownPct: envFloat("AURA_CAPITAL_MAX_DRAWDOWN_PCT", 20),
    },
    segregation: {
      ledgerNamespace: CAPITAL_LEDGER_NAMESPACE,
      fundClass: CAPITAL_FUND_CLASS,
      liveReadinessNamespace: CAPITAL_LIVE_READINESS_LEDGER_NAMESPACE,
      liveReadinessFundClass: CAPITAL_LIVE_READINESS_FUND_CLASS,
      liveReadinessLedgerWritten: false,
      mixesNonprofitFunds: false,
      neverMixGrantsOperatingDonations: true,
      neverMixPayroll: true,
      forbiddenNamespaces: [...FORBIDDEN_LEDGER_NAMESPACES],
    },
    tradingView: {
      strategy: CAPITAL_STRATEGY,
      symbol: CAPITAL_SYMBOL,
      timeframe: "1 hour",
      acceptedIntervals: [...CAPITAL_ACCEPTED_HOUR_INTERVALS],
      intervalOneRejected: true,
      exchange: CAPITAL_EXCHANGE_DEFAULT,
      twoFactorRequired: true,
      twoFactorVerifiedByHq: false,
      twoFactorStatus: "Unknown — Founder account requirement; HQ does not log into TradingView",
      webhookUrlFieldUnlocked: "Founder-configured requirement",
      appAndEmailNotificationsEnabled: "Founder-configured requirement",
      nativeCannotSetHmac: true,
    },
    monitor: {
      ...monitor,
      lastSignalAt: last?.received_at || null,
      lastSignalAgeMs: lastAgeMs,
      lastSignalStatus: last?.status || null,
      stale: lastAgeMs != null && lastAgeMs > 2 * 60 * 60 * 1000,
      architecture: "in-process HQ Express process / in-process monitor (not client-only; not a microservice)",
      independentOfFounderDevice: true,
    },
    backup: getCapitalBackupContract(),
    analytics,
    intelligence: await (async () => {
      try {
        const { getPaperIntelligenceSnapshot } = await import("./auraCapitalPaperIntelligence");
        return await getPaperIntelligenceSnapshot({ includeMarket: true });
      } catch (error) {
        return {
          status: "unknown",
          error: error instanceof Error ? error.message : "intelligence_unavailable",
          liveTrading: live,
        };
      }
    })(),
    operationalConnectivity: null as ReturnType<typeof buildOperationalConnectivity> | null,
    deployment: {
      readyForProduction: false,
      dashboardReady: false,
      paperPerformanceCert: "withheld" as const,
      merge: false,
      autoDeploy: "unknown" as const,
      liveBrokerage: false,
    },
  };
  const intel = snapshot.intelligence as {
    market?: { label?: string; status?: string; source?: string; lastBarDate?: string | null; blockReason?: string | null; probedAt?: string | null };
    strategyLocked?: boolean;
  };
  const paperBroker = await probeAlpacaPaperConnectivity({ useCache: true });
  const paperTls = await probeAlpacaPaperTlsVerifyOn();
  snapshot.operationalConnectivity = buildOperationalConnectivity({
    gitSha: capitalGitSha(),
    moduleEnabled: isCapitalModuleEnabled(),
    paperFlag: paperFlagEnabled(),
    secretConfigured: secretSet,
    hmacSignals: Number(hmacRow?.hmac ?? 0),
    lastSignalStatus: last?.status || null,
    lastSignalAuthMethod: last?.auth_method || null,
    lastSignalAgeMs: lastAgeMs,
    lastSignalReceivedAt: last?.received_at || null,
    genuineHmacFills: Number(genuineHmacFillRow?.c ?? 0),
    fills: Number(analytics.fills ?? 0),
    monitorRunning: Boolean(monitor.running),
    monitorTicks: Number(monitor.ticks ?? 0),
    monitorStale: Boolean(
      lastAgeMs != null && lastAgeMs > 2 * 60 * 60 * 1000,
    ),
    live,
    worker,
    market: intel?.market || null,
    intelligencePresent: Boolean(intel && (intel.strategyLocked === true || intel.market)),
    paperBroker,
    paperTls,
    hmacAlpacaFills: Number(hmacAlpacaFillRow?.c ?? 0),
    alpacaHmacRoutingEnabled: isAlpacaPaperHmacRoutingEnabled(),
  });
  snapshot.deployment.dashboardReady = Boolean(snapshot.operationalConnectivity.dashboardReady);
  snapshot.deployment.paperPerformanceCert = snapshot.operationalConnectivity.paperPerformanceCert;
  const liveReadiness = await getLiveReadinessSnapshot({
    market: intel?.market
      ? {
          status: String(intel.market.status || "unknown"),
          label: intel.market.label,
          lastBarDate: intel.market.lastBarDate ?? null,
          probedAt: intel.market.probedAt ?? null,
        }
      : { status: "unknown" },
    connectivityOk: Boolean(worker.get405 && worker.unauthorizedPost403),
    emergencyShutdown,
  });
  return { ...snapshot, liveReadiness };
}

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let lastMonitorTick: string | null = null;
let monitorTicks = 0;

export function getCapitalMonitorSnapshot() {
  return {
    running: Boolean(monitorTimer),
    lastTickAt: lastMonitorTick,
    ticks: monitorTicks,
    process: "ifcdc-hq",
    independentCloud: "status is served from HQ process; no separate capital microservice",
  };
}

export async function tickCapitalMonitor(): Promise<void> {
  if (!isCapitalModuleEnabled()) return;
  lastMonitorTick = new Date().toISOString();
  monitorTicks += 1;
  try {
    await enqueueCapitalWork(async () => {
      const gated = await requireCompleteCapitalRecoverySet();
      if (!gated.ok) {
        return;
      }
      await ensureAuraCapitalTables();
      await replayQueuedSignals();
      if (await isEmergencyShutdown()) {
        try {
          await cancelOutstandingHmacAlpacaPaperOrders();
        } catch {
          /* outstanding cancel must not crash the HQ monitor */
        }
      }
      const db = await getCapitalDb();
      const since = new Date(Date.now() - CAPITAL_NOTIFY_WINDOW_MS).toISOString();
      const windowId = Math.floor(Date.now() / CAPITAL_NOTIFY_WINDOW_MS);
      const rejects = Number(
        (await db.get<{ c: number }>(
          `SELECT COUNT(*) as c FROM aura_capital_audit WHERE action = 'webhook_auth_fail' AND created_at >= ?`,
          since,
        ))?.c ?? 0,
      );
      if (rejects >= 8) {
        await emitCapitalNotify({
          kind: "reject_burst",
          title: "AURA Capital — webhook auth failures",
          message: `${rejects} failed webhook authentications in the last 15 minutes. Fail-closed HMAC. Live trading remains DISABLED.`,
          dedupeKey: `reject_burst|${windowId}`,
        });
      }
      try {
        const intel = await import("./auraCapitalPaperIntelligence");
        const tick = await intel.tickPaperIntelligence();
        if (tick.dailyDue) {
          await emitCapitalNotify({
            kind: "daily",
            title: "AURA Capital — daily paper summary",
            message: tick.dailyMessage,
            dedupeKey: tick.dailyKey,
          });
        }
      } catch {
        await emitCapitalNotify({
          kind: "failure",
          title: "AURA Capital — intelligence tick failed",
          message: "Paper intelligence tick failed in-process. Live trading remains DISABLED. Founder-only.",
          dedupeKey: `intel-fail|${windowId}`,
        });
      }
      await retryUndeliveredCapitalNotifications();
      await reconcileAcceptedCapitalReceipts();
    });
  } catch {
    /* monitor never crashes HQ */
  }
}

export function startCapitalSignalMonitor(): void {
  if (!isCapitalModuleEnabled()) return;
  if (monitorTimer) return;
  const ms = envInt("AURA_CAPITAL_MONITOR_MS", 60_000);
  void recoverCapitalEngineOnBoot().then(() => tickCapitalMonitor());
  monitorTimer = setInterval(() => {
    void tickCapitalMonitor();
  }, ms);
  if (typeof monitorTimer === "object" && "unref" in monitorTimer) {
    monitorTimer.unref();
  }
}

export function stopCapitalSignalMonitor(): void {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
}
