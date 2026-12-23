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
  flushExperimentalHqOutbox,
  formatExperimentalDailySection,
  ingestExperimentalFounderNotice,
  queueExperimentalHqNotice,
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
    deliveredAt: new Date().toISOString(),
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

test("stale delivery timestamp is rejected as a replay", async () => {
  const stale = await ingestExperimentalFounderNotice(
    signed(
      fillEvent({
        eventId: "evt-stale",
        occurredAt: "2026-12-22T10:00:00.000Z",
        deliveredAt: "2026-12-22T10:00:00.000Z",
      }),
    ),
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.equal(stale.reason, "replay_window_exceeded");
});

test("tampered delivery timestamp fails HMAC authentication", async () => {
  const signedBody = signed(fillEvent({ eventId: "evt-tamper-delivery" }));
  const tampered = JSON.parse(signedBody.rawBody) as Record<string, unknown>;
  tampered.deliveredAt = "2026-12-22T16:59:00.000Z";
  const rejected = await ingestExperimentalFounderNotice({
    rawBody: JSON.stringify(tampered),
    signatureHeader: signedBody.signatureHeader,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 401);
});

test("missing delivery timestamp is rejected", async () => {
  const body = fillEvent({ eventId: "evt-no-delivery" });
  delete body.deliveredAt;
  const missing = await ingestExperimentalFounderNotice(signed(body));
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 400);
  assert.equal(missing.reason, "delivery_timestamp_required");
});

test("delayed queued fill is accepted when the delivery timestamp is fresh", async () => {
  let calls = 0;
  setCapitalNotifyForTests(async () => {
    calls += 1;
  });
  const nowMs = Date.now();
  const occurredAt = new Date(nowMs - 20 * 60 * 1000).toISOString();
  const deliveredAt = new Date(nowMs).toISOString();
  const delayed = await ingestExperimentalFounderNotice({
    ...signed(
      fillEvent({
        eventId: "evt-delayed-fill",
        dedupeKey: "win-exp|evt-delayed-fill",
        occurredAt,
        deliveredAt,
        snapshot: undefined,
      }),
    ),
    nowMs,
  });
  assert.equal(delayed.ok, true);
  assert.equal(delayed.duplicate, false);
  assert.equal(delayed.occurredAt, occurredAt);
  assert.equal(delayed.deliveredAt, deliveredAt);
  assert.equal(calls, 1);

  const replay = await ingestExperimentalFounderNotice({
    ...signed(
      fillEvent({
        eventId: "evt-delayed-fill",
        dedupeKey: "win-exp|evt-delayed-fill",
        occurredAt,
        deliveredAt: new Date(nowMs + 1000).toISOString(),
        snapshot: undefined,
      }),
    ),
    nowMs: nowMs + 1000,
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.duplicate, true);
  assert.equal(calls, 1);
});

test("delayed snapshot cannot overwrite a newer portfolio snapshot", async () => {
  const nowMs = Date.now();
  const newerAt = new Date(nowMs + 2 * 60 * 60 * 1000).toISOString();
  const olderAt = new Date(nowMs - 20 * 60 * 1000).toISOString();
  const newer = await ingestExperimentalFounderNotice({
    ...signed(
      fillEvent({
        eventId: "evt-snap-new",
        kind: "snapshot",
        title: "snapshot-new",
        message: "snapshot-new",
        occurredAt: new Date(nowMs).toISOString(),
        deliveredAt: new Date(nowMs).toISOString(),
        snapshot: {
          ...fillEvent().snapshot,
          generatedAt: newerAt,
          paper: { cash: 90374.39, equity: 99990, clockOpen: true, positionCount: 2 },
        },
      }),
    ),
    nowMs,
  });
  assert.equal(newer.ok, true);
  assert.equal(newer.snapshotApplied, true);

  const delayed = await ingestExperimentalFounderNotice({
    ...signed(
      fillEvent({
        eventId: "evt-snap-old",
        kind: "snapshot",
        title: "snapshot-old",
        message: "snapshot-old",
        occurredAt: olderAt,
        deliveredAt: new Date(nowMs).toISOString(),
        snapshot: {
          ...fillEvent().snapshot,
          generatedAt: olderAt,
          paper: { cash: 1, equity: 1, clockOpen: true, positionCount: 0 },
        },
      }),
    ),
    nowMs,
  });
  assert.equal(delayed.ok, true);
  assert.equal(delayed.snapshotApplied, false);

  const { loadExperimentalFounderSection } = await import("../server/hq/auraCapitalWinExperimentalIntel.ts");
  const section = await loadExperimentalFounderSection();
  assert.match(section, /\$99,990.00/);
  assert.doesNotMatch(section, /Alpaca paper equity: \$1.00/);
});

test("outbox flush preserves the original trade timestamp and signs a fresh delivery timestamp", async () => {
  const occurredAt = "2026-12-22T15:23:51.799Z";
  queueExperimentalHqNotice({
    eventId: "evt-outbox-delayed",
    occurredAt,
    kind: "fill",
    title: "AURA Capital — experimental paper order filled",
    message: "delayed fill",
    dedupeKey: "win-exp|evt-outbox-delayed",
  });
  let posted: Record<string, unknown> | null = null;
  const deliveredAt = "2026-12-22T16:12:00.000Z";
  const flushed = await flushExperimentalHqOutbox({
    nowIso: deliveredAt,
    hqBaseUrl: "https://ifcdc.org",
    fetchImpl: (async (_url, init) => {
      posted = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      const signature = String((init?.headers as Record<string, string>)["X-IFCDC-Capital-Signature"] || "");
      const accepted = await ingestExperimentalFounderNotice({
        rawBody: String(init?.body || ""),
        signatureHeader: signature,
        nowMs: Date.parse(deliveredAt),
      });
      return new Response(JSON.stringify(accepted), { status: accepted.status });
    }) as typeof fetch,
  });
  assert.equal(flushed.delivered, 1);
  assert.equal(posted?.occurredAt, occurredAt);
  assert.equal(posted?.deliveredAt, deliveredAt);
  assert.equal(posted?.createsOrders, false);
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

test("dedicated notification secret authenticates experimental notices and cannot sign V5 webhooks", async () => {
  const previousNotify = process.env.AURA_CAPITAL_EXPERIMENTAL_NOTIFY_SECRET;
  const previousWebhook = process.env.AURA_CAPITAL_WEBHOOK_SECRET;
  process.env.AURA_CAPITAL_EXPERIMENTAL_NOTIFY_SECRET = "experimental-notify-only-secret-32ch";
  try {
    const body = fillEvent({ eventId: "evt-dedicated", dedupeKey: "win-exp|evt-dedicated" });
    const rawBody = JSON.stringify(body);
    const dedicatedSig = formatHmacSignatureHeader(process.env.AURA_CAPITAL_EXPERIMENTAL_NOTIFY_SECRET, rawBody);
    const webhookSig = formatHmacSignatureHeader(previousWebhook || "", rawBody);
    const accepted = await ingestExperimentalFounderNotice({ rawBody, signatureHeader: dedicatedSig });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.createsOrders, false);
    const rejectedWebhook = await ingestExperimentalFounderNotice({
      rawBody: JSON.stringify({ ...body, eventId: "evt-dedicated-webhook" }),
      signatureHeader: formatHmacSignatureHeader(
        previousWebhook || "",
        JSON.stringify({ ...body, eventId: "evt-dedicated-webhook" }),
      ),
    });
    assert.equal(rejectedWebhook.ok, false);
    assert.equal(rejectedWebhook.status, 401);
    const { verifyWebhookAuth } = await import("../server/hq/auraCapitalIntelligence.ts");
    const v5 = verifyWebhookAuth(rawBody, { signature: dedicatedSig });
    assert.equal(v5.ok, false);
    assert.equal(v5.reason, "invalid_hmac");
    assert.equal(webhookSig.startsWith("sha256="), true);
  } finally {
    if (previousNotify == null) delete process.env.AURA_CAPITAL_EXPERIMENTAL_NOTIFY_SECRET;
    else process.env.AURA_CAPITAL_EXPERIMENTAL_NOTIFY_SECRET = previousNotify;
  }
});

test("experimental ingest source does not import brokerage order placement", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "server", "hq", "auraCapitalWinExperimentalIntel.ts"), "utf8");
  assert.doesNotMatch(src, /placeAlpacaPaperOrder/);
  assert.doesNotMatch(src, /auraCapitalBrokerage/);
  assert.doesNotMatch(src, /auraCapitalAlpacaPaperRouting/);
});
