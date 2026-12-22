/**
 * Experimental paper HQ notification integration.
 * HMAC, replay protection, duplicate prevention, record-only webhook, notify reliability.
 * Does not submit brokerage orders or enable live trading.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aura-exp-notify-"));
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
process.env.AURA_CAPITAL_ENABLED = "true";
process.env.AURA_CAPITAL_LIVE_TRADING_ENABLED = "false";
process.env.AURA_CAPITAL_PAPER_TRADING_ENABLED = "false";
process.env.AURA_CAPITAL_ALPACA_PAPER_ROUTING = "false";
process.env.AURA_CAPITAL_SKIP_MARKET = "1";
process.env.AURA_CAPITAL_SKIP_WORKER_PROBE = "1";
process.env.AURA_CAPITAL_SKIP_BROKER_PROBE = "1";
process.env.AURA_CAPITAL_EXPERIMENTAL_HQ_EXECUTION = "false";
process.env.AURA_CAPITAL_WEBHOOK_SECRET = "experimental-notify-test-secret-32ch";
fs.mkdirSync(process.env.IFCDC_DATA_DIR, { recursive: true });

const {
  formatHmacSignatureHeader,
  setCapitalNotifyForTests,
  ensureAuraCapitalTables,
  getCapitalDb,
  closeCapitalDbForTests,
  LIVE_TRADING_HARD_BLOCK,
} = await import("../server/hq/auraCapitalIntelligence.ts");
const { closeDbForTests } = await import("../server/db.ts");
const {
  experimentalHqExecutionEnabled,
  formatExperimentalDailySection,
  ingestExperimentalFounderNotice,
} = await import("../server/hq/auraCapitalWinExperimentalIntel.ts");
const { formatDailyPaperReport, dailySummaryMessage } = await import("../server/hq/auraCapitalPaperIntelligence.ts");

function signed(body: Record<string, unknown>) {
  const rawBody = JSON.stringify(body);
  return {
    rawBody,
    signatureHeader: formatHmacSignatureHeader(process.env.AURA_CAPITAL_WEBHOOK_SECRET || "", rawBody),
  };
}

function fillEvent(overrides: Record<string, unknown> = {}) {
  return {
    experimental: true,
    qualified: false,
    createsOrders: false,
    eventId: "evt-fill-1",
    occurredAt: new Date().toISOString(),
    kind: "fill",
    title: "AURA Capital — experimental paper order filled",
    message: "daily_sector_rotation_v1 bought 30 XLK. Experimental research only. Live trading DISABLED.",
    dedupeKey: "win-exp|evt-fill-1",
    snapshot: {
      generatedAt: new Date().toISOString(),
      nyDate: "2026-12-22",
      experimentalAuthorization: true,
      qualified: false,
      liveTradingHardBlock: true,
      v5Separate: true,
      shadowSeparate: true,
      engineeringTestSeparate: true,
      paper: { cash: 90374.39, equity: 99976.4, clockOpen: true, positionCount: 2 },
      positions: [{ strategyId: "daily_sector_rotation_v1", symbol: "XLK", qty: 30, entry: 164.73, unrealizedPnl: -12 }],
      ledgers: [],
      fills: 2,
      closes: 0,
      realizedPnl: 0,
      unrealizedPnl: -23.11,
      rejects: [],
      haltReason: null,
      reconMatched: true,
    },
    ...overrides,
  };
}

test.after(async () => {
  setCapitalNotifyForTests(null);
  await closeCapitalDbForTests();
  await closeDbForTests();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("live trading hard block remains on and HQ experimental execution stays off", () => {
  assert.equal(LIVE_TRADING_HARD_BLOCK, true);
  assert.equal(experimentalHqExecutionEnabled(), false);
  assert.equal((process.env.AURA_CAPITAL_EXPERIMENTAL_HQ_EXECUTION || "").toLowerCase(), "false");
});

test("missing or invalid HMAC is rejected", async () => {
  const body = fillEvent();
  const rawBody = JSON.stringify(body);
  const missing = await ingestExperimentalFounderNotice({ rawBody, signatureHeader: null });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 401);
  const bad = await ingestExperimentalFounderNotice({
    rawBody,
    signatureHeader: "sha256=" + "ab".repeat(32),
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);
  const passphrase = await ingestExperimentalFounderNotice({
    rawBody,
    tokenHeader: process.env.AURA_CAPITAL_WEBHOOK_SECRET,
  });
  assert.equal(passphrase.ok, false);
  assert.equal(passphrase.status, 401);
});

test("authenticated fill is recorded and notified once", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  const first = await ingestExperimentalFounderNotice(signed(fillEvent()));
  assert.equal(first.ok, true);
  assert.equal(first.createsOrders, false);
  assert.equal(first.duplicate, false);
  assert.equal(calls, 1);

  const replay = await ingestExperimentalFounderNotice(signed(fillEvent()));
  assert.equal(replay.ok, true);
  assert.equal(replay.duplicate, true);
  assert.equal(calls, 1);
});

test("stale occurredAt is rejected as a replay", async () => {
  const stale = await ingestExperimentalFounderNotice(
    signed(
      fillEvent({
        eventId: "evt-stale",
        occurredAt: "2026-12-22T10:00:00.000Z",
      }),
    ),
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.equal(stale.reason, "replay_window_exceeded");
});

test("webhook rejects order-placement payloads and never creates orders", async () => {
  const blocked = await ingestExperimentalFounderNotice(
    signed(
      fillEvent({
        eventId: "evt-order",
        createsOrders: true,
        placeOrder: true,
      }),
    ),
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "experimental_webhook_records_events_only");
  assert.equal(blocked.createsOrders, false);
});

test("failed Founder delivery stays retryable through existing notify reliability", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
    if (calls === 1) throw new Error("smtp_down");
  });
  const first = await ingestExperimentalFounderNotice(
    signed(fillEvent({ eventId: "evt-retry", dedupeKey: "win-exp|evt-retry" })),
  );
  assert.equal(first.ok, true);
  assert.equal((first.delivery as { outcome?: string }).outcome, "failed");

  const { retryUndeliveredCapitalNotifications } = await import("../server/hq/auraCapitalIntelligence.ts");
  const retried = await retryUndeliveredCapitalNotifications();
  assert.ok(retried.attempted >= 1);
  assert.equal(calls, 2);
});

test("daily report keeps V5, experimental, engineering, and shadow sections separate", async () => {
  await ingestExperimentalFounderNotice(
    signed(
      fillEvent({
        eventId: "evt-daily",
        kind: "snapshot",
        title: "snapshot",
        message: "snapshot",
      }),
    ),
  );
  const message = await dailySummaryMessage();
  assert.match(message, /Section 1 — V5 HMAC paper ledger/);
  assert.match(message, /Section 2 — Experimental paper pilot/);
  assert.match(message, /Engineering tests and shadow results are excluded/);
  assert.match(message, /engineering tests, and shadow results/);
  const v5Only = formatDailyPaperReport({
    asOf: new Date().toISOString(),
    audience: "founder_only",
    mode: "paper",
    liveTrading: "disabled",
    mixesNonprofitFunds: false,
    capital: {
      startingCapital: 100000,
      currentPortfolioValue: 100000,
      availableCash: 100000,
      openPositionQty: 0,
      openPositionNotional: 0,
    },
    pnl: {
      daily: 0,
      cumulative: 0,
      realized: 0,
      unrealized: 0,
      fills: 0,
      dailyStatus: "insufficient_data",
      cumulativeStatus: "insufficient_data",
      trackRecordStatus: "insufficient_data",
    },
    signals: { accepted: 0, rejected: 0, total: 0, hmac: 0 },
    risk: {
      exposureQty: 0,
      exposureNotional: 0,
      preservationStatus: "intact",
      maxDrawdownPctObserved: null,
      maxDrawdownStatus: "insufficient_data",
    },
    connectivity: { marketData: { status: "unknown", label: "unknown", note: "test" } },
  });
  assert.match(v5Only, /Section 1 — V5 HMAC paper ledger/);
  assert.doesNotMatch(v5Only, /Section 2 — Experimental paper pilot/);
  assert.match(formatExperimentalDailySection(null), /Section 2 — Experimental paper pilot/);
});

test("experimental ingest source does not import brokerage order placement", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "server", "hq", "auraCapitalWinExperimentalIntel.ts"), "utf8");
  assert.doesNotMatch(src, /placeAlpacaPaperOrder/);
  assert.doesNotMatch(src, /auraCapitalBrokerage/);
  assert.doesNotMatch(src, /auraCapitalAlpacaPaperRouting/);
});
