/**
 * AURA Capital Intelligence — paper-trading engine (isolated development).
 *
 * Live brokerage is UNCONDITIONALLY HARD-BLOCKED, even if
 * AURA_CAPITAL_LIVE_TRADING_ENABLED=true. Nonprofit / grant / donation /
 * payroll / operating ledgers are never written. Webhook secrets live in env only.
 *
 * Webhook auth: HMAC (X-IFCDC-Capital-Signature sha256) is required.
 * A JSON passphrase is NOT equivalent to HMAC and is insufficient.
 */
import crypto from "crypto";
import { getDb } from "../db";
import { logHqAudit } from "./hqAuditLog";
import { createLeadershipAlert } from "./criticalAlerts";
import { getFounderEmail } from "./auraFounderTrustEngine";
import { sendHqNotification } from "../lib/notifications";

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
  paper?: { filled: boolean; reason: string; orderId?: string; fillPrice?: number };
  error?: string;
  signalId?: string;
  liveTrading: { enabled: false; hardBlock: true; reason: string };
}

type CapitalNotify = (evt: { kind: string; title: string; message: string }) => Promise<void>;

let notifyImpl: CapitalNotify = defaultCapitalNotify;
let paperChain: Promise<void> = Promise.resolve();
const paperBySignal = new Map<string, Promise<{ filled: boolean; reason: string; orderId?: string; fillPrice?: number }>>();

export function setCapitalNotifyForTests(fn: CapitalNotify | null): void {
  notifyImpl = fn || defaultCapitalNotify;
}

async function defaultCapitalNotify(evt: { kind: string; title: string; message: string }): Promise<void> {
  try {
    await createLeadershipAlert({
      alertType: "aura_capital",
      title: evt.title,
      message: evt.message,
      priority: evt.kind === "emergency" || evt.kind === "reject_burst" ? "high" : "normal",
      sourceModule: CAPITAL_MODULE,
      path: "/hq/aura-capital",
    });
  } catch {
    /* never throw into webhook */
  }
  try {
    const to = getFounderEmail();
    await sendHqNotification({
      to,
      channel: "email",
      subject: evt.title,
      body: `${evt.message}\n\nLedger: ${CAPITAL_LEDGER_NAMESPACE} (${CAPITAL_FUND_CLASS})\nLive trading: DISABLED\nHQ: /hq/aura-capital\n\n— AURA Capital Intelligence`,
      metadata: { module: CAPITAL_MODULE, kind: evt.kind, fundClass: CAPITAL_FUND_CLASS },
    });
  } catch {
    /* Founder email may be unset in unit tests */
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
    hmacScheme: HMAC_SCHEME,
    recommendedPath: "trusted_ingress_mtls_then_hmac",
    steps: [
      "Native TradingView alerts cannot set HMAC headers.",
      "Terminate TradingView (or a compatible forwarder) at a trusted ingress using certificate-based auth or mTLS (Cloudflare mTLS, reverse proxy client certs, or a custom signer).",
      "After the certificate check succeeds, the ingress HMAC-signs the unmodified raw body with AURA_CAPITAL_WEBHOOK_SECRET.",
      `Forward header ${HMAC_HEADER_NAME}: ${HMAC_SCHEME}=<hex>.`,
      "JSON passphrase is not HMAC and is insufficient by itself.",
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

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function envFloat(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function isPaperTradingEnabled(): boolean {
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
  if (["60", "60m", "1h", "1hour", "60min", "1"].includes(s)) return "1h";
  return null;
}

export function normalizeAction(raw: unknown): CapitalAction | null {
  const s = String(raw || "").trim().toLowerCase();
  if (["buy", "long", "enter_long"].includes(s)) return "buy";
  if (["sell", "short", "enter_short"].includes(s)) return "sell";
  if (["close", "exit", "flatten", "close_all", "exit_long", "exit_short"].includes(s)) return "close";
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
    return { ok: false, error: "timeframe_must_be_1h" };
  }
  const action = normalizeAction(payload.action || payload.side || payload.order_action);
  if (!action) {
    return { ok: false, error: "action_invalid" };
  }
  const qty = Number(payload.contracts ?? payload.qty ?? payload.quantity ?? 1);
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
  const orderId = String(payload.order_id || payload.alert_id || payload.id || "").trim() || null;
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
  const db = await getDb();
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
    CREATE UNIQUE INDEX IF NOT EXISTS idx_aura_capital_delivery_key
      ON aura_capital_signals(delivery_key) WHERE delivery_key IS NOT NULL AND delivery_key != '';
    CREATE INDEX IF NOT EXISTS idx_aura_capital_order_identity ON aura_capital_signals(order_identity_key);
    CREATE INDEX IF NOT EXISTS idx_aura_capital_signals_received ON aura_capital_signals(received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_aura_capital_audit_created ON aura_capital_audit(created_at DESC);
  `);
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
}

async function capitalAudit(action: string, detail: string, ok: boolean, metadata?: Record<string, unknown>): Promise<void> {
  try {
    await ensureAuraCapitalTables();
    const db = await getDb();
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
  await ensureAuraCapitalTables();
  const db = await getDb();
  const row = await db.get<{ emergency_shutdown: number }>(
    "SELECT emergency_shutdown FROM aura_capital_control WHERE id = 'default'",
  );
  return Boolean(row?.emergency_shutdown);
}

export async function recoverCapitalEngineOnBoot(): Promise<{
  emergencyShutdown: boolean;
  recovered: true;
  liveTradingEnabled: false;
}> {
  await ensureAuraCapitalTables();
  const db = await getDb();
  const now = new Date().toISOString();
  const row = await db.get<{ emergency_shutdown: number; shutdown_reason: string | null }>(
    "SELECT emergency_shutdown, shutdown_reason FROM aura_capital_control WHERE id = 'default'",
  );
  const shutdown = Boolean(row?.emergency_shutdown);
  await db.run(`UPDATE aura_capital_control SET recovered_at = ?, updated_at = ? WHERE id = 'default'`, now, now);
  await capitalAudit(
    "boot_recovery",
    shutdown
      ? `Persisted emergency shutdown recovered: ${row?.shutdown_reason || "no reason"}`
      : "Paper engine recovered; live brokerage remains hard-blocked",
    true,
    { emergencyShutdown: shutdown },
  );
  return { emergencyShutdown: shutdown, recovered: true, liveTradingEnabled: false };
}

export async function setEmergencyShutdown(opts: {
  shutdown: boolean;
  reason: string;
  actorEmail?: string | null;
}): Promise<{ emergencyShutdown: boolean }> {
  await ensureAuraCapitalTables();
  const db = await getDb();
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
  await notifyImpl({
    kind: "emergency",
    title: opts.shutdown
      ? "AURA Capital — EMERGENCY SHUTDOWN"
      : "AURA Capital — paper engine resumed (live still DISABLED)",
    message: opts.reason,
  });
  return { emergencyShutdown: opts.shutdown };
}

async function cashBalance(): Promise<number> {
  const db = await getDb();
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
  const db = await getDb();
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
  const db = await getDb();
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
  const db = await getDb();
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

export async function executePaperOrder(signal: CapitalSignal, signalId: string): Promise<{
  filled: boolean;
  reason: string;
  orderId?: string;
  fillPrice?: number;
}> {
  const live = liveTradingStatus();
  if (live.enabled || !LIVE_TRADING_HARD_BLOCK) {
    return { filled: false, reason: "live_trading_refused" };
  }
  if (!isPaperTradingEnabled()) {
    return { filled: false, reason: "paper_disabled" };
  }
  if (await isEmergencyShutdown()) {
    return { filled: false, reason: "emergency_shutdown" };
  }

  const maxQty = envInt("AURA_CAPITAL_MAX_POSITION_QTY", 100);
  const maxNotional = envInt("AURA_CAPITAL_MAX_NOTIONAL", 50_000);
  const maxDaily = envInt("AURA_CAPITAL_MAX_DAILY_TRADES", 10);
  const adj = applyPaperFillAdjustments(signal.action, signal.price);
  const notional = signal.qty * adj.fillPrice;
  if (notional > maxNotional) {
    return { filled: false, reason: "notional_limit" };
  }
  if ((await dailyTradeCount()) >= maxDaily) {
    return { filled: false, reason: "daily_trade_limit" };
  }

  await ensureAuraCapitalTables();
  const db = await getDb();
  const pos = await db.get<{ qty: number; avg_price: number; realized_pnl: number }>(
    "SELECT qty, avg_price, realized_pnl FROM aura_capital_paper_positions WHERE ticker = ? AND ledger_namespace = ?",
    CAPITAL_SYMBOL,
    CAPITAL_LEDGER_NAMESPACE,
  );
  let qty = Number(pos?.qty ?? 0);
  let avg = Number(pos?.avg_price ?? 0);
  let realizedPnl = Number(pos?.realized_pnl ?? 0);
  let cash = await cashBalance();
  const txCost = adj.cost * signal.qty;

  const realized: { cashDelta: number; note: string }[] = [];
  if (signal.action === "buy") {
    if (qty + signal.qty > maxQty) return { filled: false, reason: "position_limit" };
    const cost = notional + txCost;
    if (cash < cost) return { filled: false, reason: "insufficient_paper_cash" };
    avg = qty + signal.qty === 0 ? 0 : (avg * qty + notional) / (qty + signal.qty);
    qty += signal.qty;
    cash -= cost;
    realized.push({
      cashDelta: -cost,
      note: `BUY ${signal.qty} ${CAPITAL_SYMBOL} @ ${adj.fillPrice} (order ${signal.price}, ${signal.priceSource}) ns=${CAPITAL_LEDGER_NAMESPACE}`,
    });
  } else if (signal.action === "sell") {
    if (qty <= 0) {
      if (Math.abs(qty - signal.qty) > maxQty) return { filled: false, reason: "position_limit" };
      const proceeds = notional - txCost;
      avg = qty - signal.qty === 0 ? 0 : (avg * Math.abs(qty) + notional) / Math.abs(qty - signal.qty);
      qty -= signal.qty;
      cash += proceeds;
      realized.push({
        cashDelta: proceeds,
        note: `SHORT ${signal.qty} ${CAPITAL_SYMBOL} @ ${adj.fillPrice} ns=${CAPITAL_LEDGER_NAMESPACE}`,
      });
    } else {
      const closeQty = Math.min(qty, signal.qty);
      const proceeds = closeQty * adj.fillPrice - adj.cost * closeQty;
      realizedPnl += (adj.fillPrice - avg) * closeQty;
      cash += proceeds;
      qty -= closeQty;
      if (qty === 0) avg = 0;
      realized.push({
        cashDelta: proceeds,
        note: `SELL ${closeQty} ${CAPITAL_SYMBOL} @ ${adj.fillPrice} ns=${CAPITAL_LEDGER_NAMESPACE}`,
      });
    }
  } else {
    if (qty === 0) return { filled: false, reason: "flat_already" };
    const proceeds = qty * adj.fillPrice - adj.cost * Math.abs(qty);
    realizedPnl += (adj.fillPrice - avg) * qty;
    cash += proceeds;
    realized.push({
      cashDelta: proceeds,
      note: `CLOSE ${qty} ${CAPITAL_SYMBOL} @ ${adj.fillPrice} ns=${CAPITAL_LEDGER_NAMESPACE}`,
    });
    qty = 0;
    avg = 0;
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
    signal.qty,
    signal.price,
    adj.fillPrice,
    notional,
    txCost,
    CAPITAL_LEDGER_NAMESPACE,
    CAPITAL_FUND_CLASS,
  );
  await db.run(
    `INSERT INTO aura_capital_paper_positions (ticker, qty, avg_price, realized_pnl, updated_at, ledger_namespace, fund_class)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(ticker) DO UPDATE SET
       qty = excluded.qty,
       avg_price = excluded.avg_price,
       realized_pnl = excluded.realized_pnl,
       updated_at = excluded.updated_at,
       ledger_namespace = excluded.ledger_namespace,
       fund_class = excluded.fund_class`,
    CAPITAL_SYMBOL,
    qty,
    avg,
    realizedPnl,
    now,
    CAPITAL_LEDGER_NAMESPACE,
    CAPITAL_FUND_CLASS,
  );
  for (const r of realized) {
    await db.run(
      `INSERT INTO aura_capital_paper_ledger
        (id, created_at, entry_type, amount, cash_after, note, signal_id, ledger_namespace, fund_class)
       VALUES (?, ?, 'paper_fill', ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      now,
      r.cashDelta,
      cash,
      r.note,
      signalId,
      CAPITAL_LEDGER_NAMESPACE,
      CAPITAL_FUND_CLASS,
    );
  }

  const equity = await markToMarketEquity(adj.fillPrice);
  await enforceMaxDrawdown(equity);

  return { filled: true, reason: "paper_fill", orderId, fillPrice: adj.fillPrice };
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
  const db = await getDb();
  await db.run(
    `UPDATE aura_capital_signals SET status = ?, error = ? WHERE id = ?`,
    paper.filled ? "paper_filled" : `paper_${paper.reason}`,
    paper.filled ? null : paper.reason,
    signalId,
  );
  await capitalAudit("signal_ingest", `${signal.action} ${signal.ticker} paper=${paper.reason}`, paper.filled, {
    signalId,
  });
  if (paper.filled) {
    await notifyImpl({
      kind: "fill",
      title: `AURA Capital — paper ${signal.action.toUpperCase()} ${signal.ticker}`,
      message: `Paper fill ${signal.qty} @ ${paper.fillPrice ?? signal.price} (order ${signal.price}, ${signal.priceSource}). Live trading DISABLED. Namespace ${CAPITAL_LEDGER_NAMESPACE}.`,
    });
  }
  return paper;
}

export async function waitForCapitalPaper(signalId?: string): Promise<void> {
  if (signalId && paperBySignal.has(signalId)) {
    await paperBySignal.get(signalId);
    return;
  }
  await paperChain;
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

  const auth = verifyWebhookAuth(opts.rawBody, {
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
    payload = JSON.parse(opts.rawBody) as Record<string, unknown>;
  } catch {
    return { status: 400, accepted: false, error: "invalid_json", liveTrading: liveBlock };
  }

  const parsed = parseAndValidateSignal(payload);
  if (!parsed.ok) {
    await capitalAudit("signal_invalid", parsed.error, false, { ip: opts.ip || null });
    return { status: 400, accepted: false, error: parsed.error, liveTrading: liveBlock };
  }

  await ensureAuraCapitalTables();
  const db = await getDb();

  if (parsed.signal.deliveryKey) {
    const dupDelivery = await db.get<{ id: string }>(
      "SELECT id FROM aura_capital_signals WHERE delivery_key = ?",
      parsed.signal.deliveryKey,
    );
    if (dupDelivery) {
      await capitalAudit("duplicate_delivery", dupDelivery.id, true, { deliveryKey: parsed.signal.deliveryKey });
      return {
        status: 200,
        accepted: false,
        duplicate: true,
        duplicateKind: "delivery",
        signalId: dupDelivery.id,
        liveTrading: liveBlock,
      };
    }
  }

  const dupOrder = await db.get<{ id: string }>(
    "SELECT id FROM aura_capital_signals WHERE order_identity_key = ?",
    parsed.signal.orderIdentityKey,
  );
  if (dupOrder) {
    await capitalAudit("duplicate_order", dupOrder.id, true, { orderIdentityKey: parsed.signal.orderIdentityKey });
    return {
      status: 200,
      accepted: false,
      duplicate: true,
      duplicateKind: "order",
      signalId: dupOrder.id,
      liveTrading: liveBlock,
    };
  }

  const existing = await db.get<{ id: string }>(
    "SELECT id FROM aura_capital_signals WHERE dedupe_key = ?",
    parsed.signal.dedupeKey,
  );
  if (existing) {
    await capitalAudit("duplicate_signal", existing.id, true, { dedupeKey: parsed.signal.dedupeKey });
    return {
      status: 200,
      accepted: false,
      duplicate: true,
      duplicateKind: "delivery",
      signalId: existing.id,
      liveTrading: liveBlock,
    };
  }

  const signalId = crypto.randomUUID();
  const shutdown = await isEmergencyShutdown();
  const status = shutdown ? "blocked_shutdown" : "queued";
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
    redactPayload(opts.rawBody),
  );

  if (shutdown) {
    await capitalAudit("signal_blocked_shutdown", signalId, true, {});
    await notifyImpl({
      kind: "blocked",
      title: "AURA Capital — signal blocked (emergency shutdown)",
      message: `${parsed.signal.action.toUpperCase()} ${parsed.signal.ticker} blocked while emergency shutdown is active.`,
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

  const run = () => processQueuedPaper(parsed.signal, signalId);
  const asyncMode = opts.processAsync !== false;
  if (asyncMode) {
    const queued = paperChain.then(run, run);
    paperChain = queued.then(
      () => undefined,
      () => undefined,
    );
    paperBySignal.set(signalId, queued);
    return {
      status: 202,
      accepted: true,
      queued: true,
      signalId,
      liveTrading: liveBlock,
    };
  }

  const paper = await run();
  return {
    status: 200,
    accepted: true,
    queued: false,
    signalId,
    paper,
    liveTrading: liveBlock,
  };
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

export async function getCapitalAnalytics(): Promise<{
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
  ledgerNamespace: typeof CAPITAL_LEDGER_NAMESPACE;
  fundClass: typeof CAPITAL_FUND_CLASS;
}> {
  await ensureAuraCapitalTables();
  const db = await getDb();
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
    "SELECT price FROM aura_capital_signals ORDER BY received_at DESC LIMIT 1",
  );
  const qty = Number(pos?.qty ?? 0);
  const avg = Number(pos?.avg_price ?? 0);
  const realizedPnl = Number(pos?.realized_pnl ?? 0);
  const lastPrice = last?.price != null ? Number(last.price) : null;
  const unrealized = lastPrice != null ? (lastPrice - avg) * qty : null;
  const equity = lastPrice != null ? cash + qty * lastPrice : cash;
  const ordersRaw = await db.all<{ fill_price: number; action: string; qty: number }>(
    `SELECT fill_price, action, qty FROM aura_capital_paper_orders
     WHERE status = 'filled' AND ledger_namespace = ? ORDER BY created_at ASC`,
    CAPITAL_LEDGER_NAMESPACE,
  );
  const orders = Array.isArray(ordersRaw) ? ordersRaw : [];
  const returns: number[] = [];
  for (let i = 1; i < orders.length; i++) {
    const prev = Number(orders[i - 1]?.fill_price);
    const cur = Number(orders[i]?.fill_price);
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
    ledgerNamespace: CAPITAL_LEDGER_NAMESPACE,
    fundClass: CAPITAL_FUND_CLASS,
  };
}

export async function listCapitalSignals(limit = 50) {
  await ensureAuraCapitalTables();
  const db = await getDb();
  return db.all(
    `SELECT id, received_at as receivedAt, ticker, interval, action, qty, price, status, error, auth_method as authMethod
     FROM aura_capital_signals ORDER BY received_at DESC LIMIT ?`,
    Math.min(limit, 200),
  );
}

export async function listCapitalAudit(limit = 50) {
  await ensureAuraCapitalTables();
  const db = await getDb();
  return db.all(
    `SELECT id, created_at as createdAt, action, detail, ok FROM aura_capital_audit ORDER BY created_at DESC LIMIT ?`,
    Math.min(limit, 200),
  );
}

export async function listCapitalLedger(limit = 50) {
  await ensureAuraCapitalTables();
  const db = await getDb();
  return db.all(
    `SELECT id, created_at as createdAt, entry_type as entryType, amount, cash_after as cashAfter, note, ledger_namespace as ledgerNamespace, fund_class as fundClass
     FROM aura_capital_paper_ledger WHERE ledger_namespace = ? AND fund_class = ? ORDER BY created_at DESC LIMIT ?`,
    CAPITAL_LEDGER_NAMESPACE,
    CAPITAL_FUND_CLASS,
    Math.min(limit, 200),
  );
}

export async function assertNonprofitSegregation(): Promise<{ ok: boolean; mixed: string[] }> {
  await ensureAuraCapitalTables();
  const db = await getDb();
  const mixed: string[] = [];
  for (const table of NONPROFIT_TABLES) {
    try {
      await db.get(`SELECT COUNT(*) as c FROM ${table} WHERE 1=0`);
    } catch {
      /* table may not exist in unit tmp db */
    }
  }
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

export async function getCommandCenterSnapshot(publicBase?: string | null) {
  await ensureAuraCapitalTables();
  const db = await getDb();
  const control = await db.get<{
    emergency_shutdown: number;
    shutdown_reason: string | null;
    shutdown_at: string | null;
    paper_starting_cash: number;
    recovered_at: string | null;
    updated_at: string;
  }>("SELECT * FROM aura_capital_control WHERE id = 'default'");
  const last = await db.get<{ received_at: string; status: string }>(
    "SELECT received_at, status FROM aura_capital_signals ORDER BY received_at DESC LIMIT 1",
  );
  const analytics = await getCapitalAnalytics();
  const live = liveTradingStatus();
  const secretSet = Boolean(getCapitalWebhookSecret());
  const lastAgeMs = last?.received_at ? Date.now() - Date.parse(last.received_at) : null;
  const monitor = getCapitalMonitorSnapshot();
  const ingress = getIngressContract();
  const tvIngress = evaluateTradingViewCertificateIngress();
  return {
    module: CAPITAL_MODULE,
    product: "AURA Capital Intelligence — Trading Command Center",
    branding: "ifcdc-black-gold",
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
      ingress,
      tradingViewCertificateIngress: tvIngress,
    },
    liveTrading: live,
    paperTrading: {
      enabled: isPaperTradingEnabled() && !Boolean(control?.emergency_shutdown),
      emergencyShutdown: Boolean(control?.emergency_shutdown),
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
      mixesNonprofitFunds: false,
      neverMixGrantsOperatingDonations: true,
      neverMixPayroll: true,
      forbiddenNamespaces: [...FORBIDDEN_LEDGER_NAMESPACES],
    },
    tradingView: {
      strategy: CAPITAL_STRATEGY,
      symbol: CAPITAL_SYMBOL,
      timeframe: "1 hour",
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
      architecture: "in-process HQ monitor (not a microservice)",
    },
    analytics,
    deployment: {
      readyForProduction: false,
      merge: false,
      autoDeploy: false,
      liveBrokerage: false,
    },
  };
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
  lastMonitorTick = new Date().toISOString();
  monitorTicks += 1;
  try {
    await ensureAuraCapitalTables();
    const db = await getDb();
    const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const rejects = Number(
      (await db.get<{ c: number }>(
        `SELECT COUNT(*) as c FROM aura_capital_audit WHERE action = 'webhook_auth_fail' AND created_at >= ?`,
        since,
      ))?.c ?? 0,
    );
    if (rejects >= 8) {
      await notifyImpl({
        kind: "reject_burst",
        title: "AURA Capital — webhook auth failures",
        message: `${rejects} failed webhook authentications in the last 15 minutes. Fail-closed HMAC. Live trading remains DISABLED.`,
      });
    }
  } catch {
    /* monitor never crashes HQ */
  }
}

export function startCapitalSignalMonitor(): void {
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
