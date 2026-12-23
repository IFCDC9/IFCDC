/**
 * Experimental paper Founder notification ingest and daily reporting.
 * Records events only. Never submits brokerage orders.
 * Experimental authorization is not strategy qualification.
 */
import fs from "fs";
import path from "path";
import { LIVE_TRADING_HARD_BLOCK } from "./auraCapitalIntelligence";
import { capitalDailySummaryDecision } from "./auraCapitalNotifySchedule";

export const WIN_EXPERIMENTAL_INTEL = "aura_capital_win_experimental_paper_intelligence.jsonl";
export const WIN_EXPERIMENTAL_DAILY = "aura_capital_win_experimental_paper_daily.json";
export const WIN_EXPERIMENTAL_NOTICE_KEYS = "aura_capital_win_experimental_paper_notice_keys.json";
export const WIN_EXPERIMENTAL_HQ_OUTBOX = "aura_capital_win_experimental_paper_hq_outbox.jsonl";
export const WIN_EXPERIMENTAL_HQ_SNAPSHOT_TABLE = "aura_capital_experimental_snapshot";
export const WIN_EXPERIMENTAL_HQ_EVENT_TABLE = "aura_capital_experimental_events";
export const WIN_EXPERIMENTAL_WEBHOOK_PATH = "/api/hq/webhooks/capital/experimental-paper";
export const EXPERIMENTAL_REPLAY_WINDOW_MS = 15 * 60 * 1000;
export const EXPERIMENTAL_NOTIFY_KINDS = ["fill", "close", "risk", "failure", "snapshot"] as const;

const FORBIDDEN_ORDER_KEYS = [
  "placeOrder",
  "submitOrder",
  "brokerOrder",
  "alpacaOrder",
  "executeOrder",
  "orders",
];

function dataDir(): string {
  return (process.env.IFCDC_DATA_DIR || "").trim() || path.join(process.cwd(), "data");
}

function filePath(name: string): string {
  return path.join(dataDir(), name);
}

function readJson<T>(name: string, fallback: T): T {
  const p = filePath(name);
  if (!fs.existsSync(p)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(name: string, value: unknown) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(filePath(name), JSON.stringify(value, null, 2));
}

function appendJsonl(name: string, row: Record<string, unknown>) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.appendFileSync(filePath(name), `${JSON.stringify(row)}\n`);
}

export function experimentalHqExecutionEnabled(): boolean {
  return false;
}

export function experimentalNoticeAlreadySent(key: string): boolean {
  const keys = readJson<string[]>(WIN_EXPERIMENTAL_NOTICE_KEYS, []);
  return keys.includes(key);
}

export function rememberExperimentalNotice(key: string) {
  const keys = readJson<string[]>(WIN_EXPERIMENTAL_NOTICE_KEYS, []);
  if (keys.includes(key)) return;
  keys.push(key);
  writeJson(WIN_EXPERIMENTAL_NOTICE_KEYS, keys.slice(-500));
}

export function queueExperimentalHqNotice(row: Record<string, unknown>) {
  appendJsonl(WIN_EXPERIMENTAL_HQ_OUTBOX, {
    ...row,
    queuedAt: new Date().toISOString(),
    delivered: false,
    experimental: true,
    qualified: false,
    liveTradingHardBlock: true,
    createsOrders: false,
  });
}

export function recordExperimentalIntelligence(row: Record<string, unknown>) {
  const realized = Number(row.realizedPnl ?? 0);
  const unrealized = Number(row.unrealizedPnl ?? 0);
  const pnl = Number.isFinite(Number(row.pnl)) ? Number(row.pnl) : realized + unrealized;
  appendJsonl(WIN_EXPERIMENTAL_INTEL, {
    at: row.at || new Date().toISOString(),
    experimental: true,
    qualified: false,
    v5: false,
    shadow: false,
    engineeringTest: false,
    liveTradingHardBlock: LIVE_TRADING_HARD_BLOCK,
    outcome: pnl > 0 ? "profitable" : pnl < 0 ? "unprofitable" : "flat",
    ...row,
    pnl,
  });
}

export type ExperimentalDailySnapshot = {
  generatedAt: string;
  nyDate: string;
  experimentalAuthorization: true;
  qualified: false;
  liveTradingHardBlock: true;
  v5Separate: true;
  shadowSeparate: true;
  engineeringTestSeparate: true;
  paper: {
    cash: number | null;
    equity: number | null;
    clockOpen: boolean | null;
    positionCount: number | null;
  };
  positions: Array<{ strategyId: string; symbol: string; qty: number; entry: number; unrealizedPnl: number }>;
  ledgers: Array<{
    strategyId: string;
    equity: number;
    realizedPnl: number;
    unrealizedPnl: number;
    lastAction: string | null;
    lastReason: string | null;
  }>;
  fills: number;
  closes: number;
  realizedPnl: number;
  unrealizedPnl: number;
  rejects: Array<{ strategyId: string; reason: string }>;
  haltReason: string | null;
  reconMatched: boolean | null;
};

export function writeExperimentalDailySnapshot(snapshot: ExperimentalDailySnapshot) {
  writeJson(WIN_EXPERIMENTAL_DAILY, snapshot);
  queueExperimentalHqNotice({
    eventId: `snapshot|${snapshot.nyDate}|${snapshot.generatedAt}`,
    occurredAt: snapshot.generatedAt,
    kind: "snapshot",
    title: "AURA Capital — experimental paper snapshot",
    message: "Experimental paper snapshot recorded for the Founder daily report. No brokerage order was submitted.",
    snapshot,
    createsOrders: false,
  });
  return snapshot;
}

export function loadExperimentalDailySnapshot(): ExperimentalDailySnapshot | null {
  return readJson<ExperimentalDailySnapshot | null>(WIN_EXPERIMENTAL_DAILY, null);
}

export function loadExperimentalFillRows(): Array<Record<string, unknown>> {
  const p = filePath("aura_capital_win_experimental_paper_fills.jsonl");
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((row): row is Record<string, unknown> => Boolean(row));
}

function usd(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatExperimentalDailySection(snapshot: ExperimentalDailySnapshot | null): string {
  const schedule = capitalDailySummaryDecision(new Date());
  if (!snapshot) {
    return [
      "Section 2 — Experimental paper pilot",
      "Separate from V5 HMAC activity, engineering tests, and shadow results.",
      `- Status: snapshot unavailable on this host for New York date ${schedule.nyDate}.`,
      "- Qualification: experimental authorization is not certified performance.",
      "- Live trading: DISABLED.",
    ].join("\n");
  }
  const positions =
    snapshot.positions.length === 0
      ? "none"
      : snapshot.positions.map((row) => `${row.strategyId} ${row.qty} ${row.symbol} @ ${row.entry}`).join("; ");
  const rejects =
    snapshot.rejects.length === 0
      ? "none"
      : snapshot.rejects.map((row) => `${row.strategyId}: ${row.reason}`).join("; ");
  return [
    "Section 2 — Experimental paper pilot",
    "Separate from V5 HMAC activity, engineering tests, and shadow results.",
    `- New York date: ${snapshot.nyDate}`,
    `- Generated: ${snapshot.generatedAt}`,
    `- Alpaca paper cash: ${snapshot.paper.cash == null ? "unavailable" : usd(snapshot.paper.cash)}`,
    `- Alpaca paper equity: ${snapshot.paper.equity == null ? "unavailable" : usd(snapshot.paper.equity)}`,
    `- Open experimental positions: ${positions}`,
    `- Experimental fills recorded: ${snapshot.fills}`,
    `- Experimental closes recorded: ${snapshot.closes}`,
    `- Realized P&L: ${usd(snapshot.realizedPnl)}`,
    `- Unrealized P&L: ${usd(snapshot.unrealizedPnl)}`,
    `- Meaningful rejects: ${rejects}`,
    `- Reconciliation matched: ${snapshot.reconMatched == null ? "unknown" : snapshot.reconMatched ? "yes" : "no"}`,
    `- Halt: ${snapshot.haltReason || "none"}`,
    "- Qualification: 0. Experimental paper trades are research, not certified performance.",
    "- Engineering tests: excluded from this section.",
    "- Shadow results: excluded from this section.",
    "- Live trading: DISABLED.",
  ].join("\n");
}

async function ensureExperimentalHqTables() {
  const intel = await import("./auraCapitalIntelligence");
  await intel.ensureAuraCapitalTables();
  const db = await intel.getCapitalDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ${WIN_EXPERIMENTAL_HQ_SNAPSHOT_TABLE} (
      id TEXT PRIMARY KEY,
      updated_at TEXT NOT NULL,
      snapshot_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${WIN_EXPERIMENTAL_HQ_EVENT_TABLE} (
      event_id TEXT PRIMARY KEY,
      received_at TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      delivered_at TEXT,
      kind TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      creates_orders INTEGER NOT NULL DEFAULT 0
    );
  `);
  return db;
}

async function loadPersistedExperimentalSnapshot(): Promise<ExperimentalDailySnapshot | null> {
  const db = await ensureExperimentalHqTables();
  const row = await db.get<{ snapshot_json: string }>(
    `SELECT snapshot_json FROM ${WIN_EXPERIMENTAL_HQ_SNAPSHOT_TABLE} WHERE id = 'latest'`,
  );
  if (!row?.snapshot_json) return null;
  try {
    return JSON.parse(row.snapshot_json) as ExperimentalDailySnapshot;
  } catch {
    return null;
  }
}

export async function persistExperimentalSnapshotToCapitalDb(snapshot: ExperimentalDailySnapshot) {
  const db = await ensureExperimentalHqTables();
  const incomingMs = Date.parse(String(snapshot?.generatedAt || ""));
  if (!Number.isFinite(incomingMs)) {
    return { applied: false, reason: "snapshot_timestamp_required" };
  }
  const existing = await loadPersistedExperimentalSnapshot();
  const existingMs = Date.parse(String(existing?.generatedAt || ""));
  if (existing && Number.isFinite(existingMs) && incomingMs < existingMs) {
    return { applied: false, reason: "stale_snapshot" };
  }
  await db.run(
    `INSERT INTO ${WIN_EXPERIMENTAL_HQ_SNAPSHOT_TABLE} (id, updated_at, snapshot_json)
     VALUES ('latest', ?, ?)
     ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, snapshot_json = excluded.snapshot_json`,
    snapshot.generatedAt,
    JSON.stringify(snapshot),
  );
  return { applied: true, reason: "snapshot_applied" };
}

export async function loadExperimentalFounderSection(): Promise<string> {
  try {
    const intel = await import("./auraCapitalIntelligence");
    const db = await intel.getCapitalDb();
    const row = await db.get<{ snapshot_json: string }>(
      `SELECT snapshot_json FROM ${WIN_EXPERIMENTAL_HQ_SNAPSHOT_TABLE} WHERE id = 'latest'`,
    );
    if (row?.snapshot_json) {
      return formatExperimentalDailySection(JSON.parse(row.snapshot_json) as ExperimentalDailySnapshot);
    }
  } catch {
    /* HQ sqlite snapshot is optional until the first authenticated ingest. */
  }
  return formatExperimentalDailySection(loadExperimentalDailySnapshot());
}

function hqNotifyKind(kind: string): string {
  if (kind === "risk") return "risk";
  if (kind === "failure") return "failure";
  return "fill";
}

function bodyHasOrderIntent(body: Record<string, unknown>): boolean {
  if (body.createsOrders === true || body.execute === true) return true;
  return FORBIDDEN_ORDER_KEYS.some((key) => Object.prototype.hasOwnProperty.call(body, key));
}

export async function ingestExperimentalFounderNotice(input: {
  rawBody: string;
  signatureHeader?: string | null;
  tokenHeader?: string | null;
  ingressProofHeader?: string | null;
  nowMs?: number;
}) {
  const intel = await import("./auraCapitalIntelligence");
  if (!intel.LIVE_TRADING_HARD_BLOCK) {
    return { ok: false, status: 503, reason: "live_hard_block_missing", createsOrders: false };
  }
  const auth = intel.verifyExperimentalNotifyAuth(input.rawBody, {
    signature: input.signatureHeader,
    token: input.tokenHeader,
    ingressProof: input.ingressProofHeader,
  });
  if (!auth.ok) {
    return { ok: false, status: 401, reason: auth.reason, createsOrders: false };
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(input.rawBody) as Record<string, unknown>;
  } catch {
    return { ok: false, status: 400, reason: "invalid_json", createsOrders: false };
  }
  if (body.experimental !== true || body.qualified === true) {
    return { ok: false, status: 400, reason: "experimental_unqualified_required", createsOrders: false };
  }
  if (bodyHasOrderIntent(body)) {
    return { ok: false, status: 400, reason: "experimental_webhook_records_events_only", createsOrders: false };
  }
  const kind = String(body.kind || "");
  if (!EXPERIMENTAL_NOTIFY_KINDS.includes(kind as (typeof EXPERIMENTAL_NOTIFY_KINDS)[number])) {
    return { ok: false, status: 400, reason: "unsupported_experimental_kind", createsOrders: false };
  }
  const eventId = String(body.eventId || "").trim();
  const occurredAt = String(body.occurredAt || "").trim();
  const deliveredAt = String(body.deliveredAt || "").trim();
  const occurredMs = Date.parse(occurredAt);
  const deliveredMs = Date.parse(deliveredAt);
  const nowMs = input.nowMs ?? Date.now();
  if (!eventId || !occurredAt || !Number.isFinite(occurredMs)) {
    return { ok: false, status: 400, reason: "event_identity_required", createsOrders: false };
  }
  if (!deliveredAt || !Number.isFinite(deliveredMs)) {
    return { ok: false, status: 400, reason: "delivery_timestamp_required", createsOrders: false };
  }
  if (Math.abs(nowMs - deliveredMs) > EXPERIMENTAL_REPLAY_WINDOW_MS) {
    return { ok: false, status: 409, reason: "replay_window_exceeded", createsOrders: false };
  }
  if (occurredMs - deliveredMs > EXPERIMENTAL_REPLAY_WINDOW_MS) {
    return { ok: false, status: 409, reason: "occurred_after_delivery", createsOrders: false };
  }
  if (occurredMs - nowMs > EXPERIMENTAL_REPLAY_WINDOW_MS) {
    return { ok: false, status: 409, reason: "occurred_at_in_future", createsOrders: false };
  }

  const db = await ensureExperimentalHqTables();
  const existing = await db.get<{ event_id: string }>(
    `SELECT event_id FROM ${WIN_EXPERIMENTAL_HQ_EVENT_TABLE} WHERE event_id = ?`,
    eventId,
  );
  if (existing?.event_id) {
    return {
      ok: true,
      status: 200,
      reason: "duplicate_event",
      duplicate: true,
      createsOrders: false,
      liveTradingHardBlock: true,
    };
  }

  let snapshotApplied = false;
  if (body.snapshot && typeof body.snapshot === "object") {
    const persisted = await persistExperimentalSnapshotToCapitalDb(body.snapshot as ExperimentalDailySnapshot);
    snapshotApplied = persisted.applied;
  }

  const title = String(body.title || "AURA Capital — experimental paper notice").slice(0, 300);
  const message = String(body.message || "").slice(0, 4000);
  const dedupeKey = String(body.dedupeKey || `win-exp|${eventId}`).slice(0, 200);
  await db.run(
    `INSERT INTO ${WIN_EXPERIMENTAL_HQ_EVENT_TABLE}
     (event_id, received_at, occurred_at, delivered_at, kind, dedupe_key, creates_orders)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
    eventId,
    new Date(nowMs).toISOString(),
    occurredAt,
    deliveredAt,
    kind,
    dedupeKey,
  );

  let delivery: unknown = { outcome: "recorded", reason: "snapshot_only" };
  if (kind !== "snapshot") {
    delivery = await intel.emitCapitalNotify({
      kind: hqNotifyKind(kind),
      title,
      message,
      dedupeKey,
    });
  }
  return {
    ok: true,
    status: 200,
    reason: "experimental_notice_accepted",
    duplicate: false,
    delivery,
    snapshotApplied,
    occurredAt,
    deliveredAt,
    createsOrders: false,
    liveTradingHardBlock: true,
  };
}

export async function flushExperimentalHqOutbox(opts?: {
  fetchImpl?: typeof fetch;
  hqBaseUrl?: string;
  nowIso?: string;
}) {
  const dedicated = (process.env.AURA_CAPITAL_EXPERIMENTAL_NOTIFY_SECRET || "").trim();
  const fallback = (process.env.AURA_CAPITAL_WEBHOOK_SECRET || "").trim();
  const secret = dedicated.length >= 32 ? dedicated : fallback;
  if (secret.length < 32) return { ok: false, reason: "webhook_secret_unset", attempted: 0, delivered: 0 };
  const intel = await import("./auraCapitalIntelligence");
  const outboxPath = filePath(WIN_EXPERIMENTAL_HQ_OUTBOX);
  if (!fs.existsSync(outboxPath)) return { ok: true, reason: "outbox_empty", attempted: 0, delivered: 0 };
  const rows = fs
    .readFileSync(outboxPath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const pending = rows.filter((row) => row.delivered !== true);
  const base = (opts?.hqBaseUrl || process.env.AURA_CAPITAL_EXPERIMENTAL_HQ_URL || "https://ifcdc.org").replace(/\/$/, "");
  const fetchImpl = opts?.fetchImpl || fetch;
  let delivered = 0;
  for (const row of pending) {
    const deliveredAt = opts?.nowIso || new Date().toISOString();
    const payload = {
      experimental: true,
      qualified: false,
      createsOrders: false,
      eventId: String(row.eventId || row.dedupeKey || `${row.kind}|${row.queuedAt}`),
      occurredAt: String(row.occurredAt || row.at || row.queuedAt || deliveredAt),
      deliveredAt,
      kind: String(row.kind || "fill"),
      title: String(row.title || "AURA Capital — experimental paper notice"),
      message: String(row.message || ""),
      dedupeKey: String(row.dedupeKey || row.eventId || ""),
      snapshot: row.snapshot,
    };
    const rawBody = JSON.stringify(payload);
    const signature = intel.formatHmacSignatureHeader(secret, rawBody);
    try {
      const res = await fetchImpl(`${base}${WIN_EXPERIMENTAL_WEBHOOK_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-IFCDC-Capital-Signature": signature,
        },
        body: rawBody,
      });
      if (res.ok) {
        row.delivered = true;
        delivered += 1;
      }
    } catch {
      /* leave queued for the next recovery cycle */
    }
  }
  fs.writeFileSync(outboxPath, `${rows.map((row) => JSON.stringify(row)).join("\n")}${rows.length ? "\n" : ""}`);
  return { ok: true, reason: "outbox_flushed", attempted: pending.length, delivered };
}
