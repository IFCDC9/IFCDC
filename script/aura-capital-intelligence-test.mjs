#!/usr/bin/env node
/**
 * AURA Capital Intelligence — unit/integration (paper only).
 * Does not connect to brokerage, TradingView, or production Render.
 *
 *   ./node_modules/.bin/tsx script/aura-capital-intelligence-test.mjs
 */
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aura-capital-"));
const crashChild = process.argv.includes("--crash-child");
if (!crashChild) {
  process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
}
process.env.AURA_CAPITAL_ENABLED = process.env.AURA_CAPITAL_ENABLED || "true";
process.env.AURA_CAPITAL_WEBHOOK_SECRET = "ifcdc-capital-dev-secret-do-not-use-live-32";
process.env.AURA_CAPITAL_LIVE_TRADING_ENABLED = "true";
process.env.AURA_CAPITAL_PAPER_TRADING_ENABLED = "true";
process.env.AURA_CAPITAL_MAX_POSITION_QTY = "2";
process.env.AURA_CAPITAL_MAX_NOTIONAL = "50000";
process.env.AURA_CAPITAL_MAX_DAILY_TRADES = "20";
process.env.AURA_CAPITAL_PAPER_STARTING_CASH = "100000";
process.env.AURA_CAPITAL_PAPER_SLIPPAGE_BPS = "10";
process.env.AURA_CAPITAL_PAPER_COST_BPS = "2";
process.env.AURA_CAPITAL_MAX_DRAWDOWN_PCT = "50";
process.env.AURA_CAPITAL_SKIP_MARKET = "1";
process.env.AURA_CAPITAL_SKIP_WORKER_PROBE = "1";
process.env.AURA_CAPITAL_SKIP_BROKER_PROBE = "1";
process.env.AURA_CAPITAL_ALPACA_PAPER_ROUTING = "false";
process.env.AURA_CAPITAL_ALPACA_FILL_WAIT_MS = "40";
process.env.AURA_CAPITAL_AI_ANALYSIS = "false";
fs.mkdirSync(process.env.IFCDC_DATA_DIR, { recursive: true });

const {
  ingestTradingViewWebhook,
  verifyWebhookAuth,
  parseAndValidateSignal,
  liveTradingStatus,
  setEmergencyShutdown,
  getCommandCenterSnapshot,
  getCapitalAnalytics,
  assertNonprofitSegregation,
  listCapitalLedger,
  hmacSha256Hex,
  signTrustedIngress,
  getIngressContract,
  evaluateTradingViewCertificateIngress,
  recoverCapitalEngineOnBoot,
  executePaperOrder,
  waitForCapitalPaper,
  applyPaperFillAdjustments,
  setCapitalNotifyForTests,
  setCapitalCrashHookForTests,
  stopCapitalSignalMonitor,
  startCapitalSignalMonitor,
  setCapitalWorkerProbeForTests,
  tickCapitalMonitor,
  reconcileCapitalAccounting,
  isCapitalModuleEnabled,
  normalizeInterval,
  normalizeAction,
  closeCapitalDbForTests,
  getCapitalDbPath,
  backupCapitalPaperSqlite,
  restoreCapitalPaperSqlite,
  backupCapitalRecoverySet,
  backupCapitalRecoverySetFromRenderPersistentStorage,
  restoreCapitalRecoverySet,
  assessCapitalRecoverySet,
  getCapitalBackupContract,
  CAPITAL_INCOMPLETE_RECOVERY_ERROR,
  CAPITAL_RECOVERY_INCOMPLETE_MARKER,
  inspectCapitalPaperSqlite,
  inspectCapitalShutdownSqlite,
  reconcileInspectedCapitalPaper,
  isEmergencyShutdown,
  CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED,
  CAPITAL_BACKUP_SUBDIR,
  CAPITAL_DB_FILENAME,
  CAPITAL_SHUTDOWN_FILENAME,
  RENDER_IFCDC_DATA_DIR,
  isAuthorizedCapitalBackupSource,
  isProductionDestination,
  CAPITAL_TERMINAL_REJECT_PREFIX,
  PASSPHRASE_EQUIVALENT_TO_HMAC,
  TRADINGVIEW_NATIVE_SETS_HMAC_HEADERS,
  CAPITAL_STRATEGY,
  CAPITAL_SYMBOL,
  CAPITAL_TIMEFRAME,
  CAPITAL_LEDGER_NAMESPACE,
  CAPITAL_FUND_CLASS,
  CAPITAL_WEBHOOK_PATH,
  LIVE_TRADING_HARD_BLOCK,
  buildOperationalConnectivity,
  CAPITAL_PAPER_PILOT,
  CAPITAL_NOTIFY_FOUNDER_ONLY,
  CAPITAL_WEBHOOK_MAX_BYTES,
} = await import("../server/hq/auraCapitalIntelligence.ts");
import { closeDbForTests } from "../server/db.ts";

async function closeTestDbs() {
  await closeCapitalDbForTests();
  await closeDbForTests();
}
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

setCapitalNotifyForTests(async () => {});

const SECRET = process.env.AURA_CAPITAL_WEBHOOK_SECRET;
let fail = 0;
function assert(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else {
    console.log(`✗ ${msg}`);
    fail += 1;
  }
}

function payload(extra = {}) {
  return {
    strategy: CAPITAL_STRATEGY,
    ticker: "SPY",
    exchange: "NYSE",
    interval: "60",
    action: "buy",
    contracts: 1,
    order_price: 500,
    close: 499,
    time: new Date().toISOString(),
    order_id: `t-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    idempotency_key: `d-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    ...extra,
  };
}

function signed(bodyObj) {
  const raw = JSON.stringify(bodyObj);
  const sig = `sha256=${createHmac("sha256", SECRET).update(raw, "utf8").digest("hex")}`;
  return { raw, sig };
}

function copySqliteWithSidecars(src, dest) {
  fs.copyFileSync(src, dest);
  for (const extra of ["-wal", "-shm"]) {
    if (fs.existsSync(src + extra)) fs.copyFileSync(src + extra, dest + extra);
  }
}

if (crashChild) {
  setCapitalCrashHookForTests("after_order_insert");
  const crashPayload = payload({ order_id: "crash-fill-1" });
  const crashSigned = signed(crashPayload);
  try {
    await ingestTradingViewWebhook({
      rawBody: crashSigned.raw,
      signatureHeader: crashSigned.sig,
      processAsync: false,
    });
  } catch (error) {
    console.error(String(error?.message || error));
  }
  process.exit(2);
}

const live = liveTradingStatus();
assert(LIVE_TRADING_HARD_BLOCK === true, "live trading hard-block constant");
assert(live.enabled === false, "live trading enabled=false even if env flag true");
assert(live.brokerageConfigured === false, "no brokerage configured");
assert(live.envFlag === true, "test host sees env flag true (must still refuse)");
assert(live.hardBlock === true, "unconditional hardBlock remains true");

const saved = process.env.AURA_CAPITAL_WEBHOOK_SECRET;
delete process.env.AURA_CAPITAL_WEBHOOK_SECRET;
const closed = verifyWebhookAuth("{}", {});
assert(closed.ok === false && closed.reason === "webhook_secret_not_configured", "fail-closed without secret");
process.env.AURA_CAPITAL_WEBHOOK_SECRET = saved;

const p1 = payload();
const s1 = signed(p1);
const hmacOk = verifyWebhookAuth(s1.raw, { signature: s1.sig });
assert(hmacOk.ok && hmacOk.method === "hmac", "HMAC signature accepted");
const hmacBad = verifyWebhookAuth(s1.raw, { signature: "sha256=" + "ab".repeat(32) });
assert(!hmacBad.ok && hmacBad.reason === "invalid_hmac", "bad HMAC rejected");

assert(PASSPHRASE_EQUIVALENT_TO_HMAC === false, "passphrase is not equivalent to HMAC");
const passOnly = verifyWebhookAuth(JSON.stringify({ ...p1, passphrase: SECRET }), {});
assert(!passOnly.ok && passOnly.reason === "passphrase_insufficient_hmac_required", "JSON passphrase insufficient without HMAC");
const tokenOnly = verifyWebhookAuth(s1.raw, { token: SECRET });
assert(!tokenOnly.ok && tokenOnly.reason === "passphrase_insufficient_hmac_required", "token header insufficient without HMAC");

const ingress = signTrustedIngress(s1.raw, SECRET);
assert(ingress.signatureHeader === s1.sig, "trusted ingress HMAC matches body signature");
const ingressOk = verifyWebhookAuth(s1.raw, { signature: ingress.signatureHeader, ingressProof: ingress.ingressProofHeader });
assert(ingressOk.ok, "trusted ingress HMAC + proof accepted");
const ingressBad = verifyWebhookAuth(s1.raw, { signature: ingress.signatureHeader, ingressProof: "sha256=" + "cd".repeat(32) });
assert(!ingressBad.ok && ingressBad.reason === "invalid_ingress_proof", "bad ingress proof rejected");

const contract = getIngressContract();
assert(contract.hmacRequired && contract.passphraseEquivalentToHmac === false, "ingress contract HMAC required");
assert(contract.nativeTradingViewSetsHmacHeaders === false, "contract records native TV cannot set HMAC");
const tvEval = evaluateTradingViewCertificateIngress();
assert(tvEval.viable && tvEval.blockedWithoutIngress && tvEval.passphraseIsNotHmac, "cert/mTLS ingress evaluation");
assert(TRADINGVIEW_NATIVE_SETS_HMAC_HEADERS === false, "native TradingView HMAC headers = false");

const badStrat = parseAndValidateSignal({ ...p1, strategy: "Other" });
assert(!badStrat.ok, "wrong strategy rejected");
const badSym = parseAndValidateSignal({ ...p1, ticker: "QQQ" });
assert(!badSym.ok, "non-SPY rejected");
const badTf = parseAndValidateSignal({ ...p1, interval: "5" });
assert(!badTf.ok, "non-1h timeframe rejected");
const intervalOne = parseAndValidateSignal({ ...p1, interval: "1" });
assert(
  !intervalOne.ok && intervalOne.error === "interval_1_is_one_minute_not_one_hour",
  "TradingView interval 1 is 1 minute and is rejected (not 1 hour)",
);
assert(normalizeInterval("1") === null, "normalizeInterval(1) is not 1h");
assert(normalizeInterval("60") === "1h", "interval 60 is 1 hour");
assert(normalizeInterval("1h") === "1h", "interval 1h is 1 hour");
assert(normalizeInterval("60m") === "1h", "interval 60m is 1 hour");
assert(normalizeInterval("1hour") === null, "1hour alias is not accepted");
const tvSell = parseAndValidateSignal({ ...p1, action: "sell" });
assert(tvSell.ok && tvSell.signal.action === "close", "TV strategy.order.action sell is a long-exit (close), not a short");
assert(normalizeAction("sell") === "close", "normalizeAction(sell) flattens long");
const short2 = parseAndValidateSignal({ ...p1, action: "enter_short" });
assert(!short2.ok && short2.error === "long_only_pilot", "enter_short rejected in long-only pilot");
const shortPos = parseAndValidateSignal({ ...p1, action: "buy", market_position: "short" });
assert(!shortPos.ok && shortPos.error === "long_only_pilot", "market_position short rejected");
assert(CAPITAL_PAPER_PILOT === "LONG_ONLY", "paper pilot is LONG_ONLY");
assert(CAPITAL_NOTIFY_FOUNDER_ONLY === true, "notifications are Founder-only");
const badEx = parseAndValidateSignal({ ...p1, exchange: "BINANCE" });
assert(!badEx.ok, "disallowed exchange rejected");
const noTime = parseAndValidateSignal({ ...p1, time: "" });
assert(!noTime.ok, "missing timestamp rejected");
const good = parseAndValidateSignal(p1);
assert(good.ok && good.signal.ticker === "SPY" && good.signal.interval === "1h", "SPY 1h buy validates");
assert(good.ok && good.signal.priceSource === "order_price" && good.signal.price === 500, "uses strategy.order.price not close");

const closeOnly = parseAndValidateSignal({ ...p1, order_price: undefined, price: undefined, close: 498 });
assert(closeOnly.ok && closeOnly.signal.priceSource === "close_fallback" && closeOnly.signal.price === 498, "close fallback only when order price missing");

const adj = applyPaperFillAdjustments("buy", 500);
assert(adj.fillPrice > 500 && adj.slippageBps === 10, "buy fill applies configurable slippage");

const ingest1 = await ingestTradingViewWebhook({ rawBody: s1.raw, signatureHeader: s1.sig, processAsync: true });
assert(ingest1.status === 202 && ingest1.accepted && ingest1.queued, `fast ACK 202 (${ingest1.status})`);
await waitForCapitalPaper(ingest1.signalId);
assert(ingest1.liveTrading.enabled === false, "ingest never enables live");
assert(fs.existsSync(getCapitalDbPath()), "first-run ingest persisted paper sqlite before accepting");
assert(fs.existsSync(path.join(path.dirname(getCapitalDbPath()), CAPITAL_SHUTDOWN_FILENAME)), "first-run ingest persisted shutdown sqlite before accepting");

const { listCapitalSignals } = await import("../server/hq/auraCapitalIntelligence.ts");
const afterAck = await listCapitalSignals(5);
assert(afterAck.some((r) => r.id === ingest1.signalId && r.status === "paper_filled"), "async paper fill completed after ACK");

const dupDelivery = await ingestTradingViewWebhook({ rawBody: s1.raw, signatureHeader: s1.sig, processAsync: false });
assert(dupDelivery.duplicate === true && dupDelivery.duplicateKind === "delivery", "duplicate webhook delivery distinguished");

const repeatOrder = payload({
  order_id: p1.order_id,
  time: new Date(Date.now() + 1000).toISOString(),
  idempotency_key: `d-repeat-${Math.random().toString(16).slice(2)}`,
});
const sRepeat = signed(repeatOrder);
const legitRepeat = await ingestTradingViewWebhook({ rawBody: sRepeat.raw, signatureHeader: sRepeat.sig, processAsync: false });
assert(legitRepeat.accepted === true && !legitRepeat.duplicate, "same order_id at new time is a new strategy order");

const sameOrderSameTime = payload({
  order_id: p1.order_id,
  time: p1.time,
  idempotency_key: `d-other-${Math.random().toString(16).slice(2)}`,
});
const sSame = signed(sameOrderSameTime);
const orderDup = await ingestTradingViewWebhook({ rawBody: sSame.raw, signatureHeader: sSame.sig, processAsync: false });
assert(orderDup.duplicate === true && orderDup.duplicateKind === "order", "order_id+time duplicate vs new delivery key");

const unauth = await ingestTradingViewWebhook({ rawBody: s1.raw, signatureHeader: "sha256=deadbeef" });
assert(unauth.status === 401 && unauth.accepted === false, "unauthenticated ingest 401");

const pLimit = payload({ contracts: 3, order_id: "limit-1" });
const sLimit = signed(pLimit);
const limited = await ingestTradingViewWebhook({ rawBody: sLimit.raw, signatureHeader: sLimit.sig, processAsync: false });
assert(limited.accepted && limited.paper && limited.paper.filled === false && limited.paper.reason === "position_limit", `position limit (${limited.paper?.reason})`);
const limitedSignals = await listCapitalSignals(20);
assert(
  limitedSignals.some((r) => r.id === limited.signalId && String(r.status).startsWith(CAPITAL_TERMINAL_REJECT_PREFIX)),
  `position limit is explicit terminal rejected_* (${limitedSignals.find((r) => r.id === limited.signalId)?.status})`,
);

await setEmergencyShutdown({ shutdown: true, reason: "test halt" });
const recovered = await recoverCapitalEngineOnBoot();
assert(recovered.emergencyShutdown === true && recovered.liveTradingEnabled === false, "boot recovers persisted shutdown");
const pHalt = payload({ order_id: "halt-1" });
const sHalt = signed(pHalt);
const halted = await ingestTradingViewWebhook({ rawBody: sHalt.raw, signatureHeader: sHalt.sig, processAsync: false });
assert(halted.blocked === true && halted.accepted === false, "emergency shutdown blocks paper after recovery");
await setEmergencyShutdown({ shutdown: false, reason: "test resume" });

setCapitalCrashHookForTests("emergency_shutdown");
const pMid = payload({ order_id: "shutdown-mid-fill", order_price: 420 });
const sMid = signed(pMid);
const midHalt = await ingestTradingViewWebhook({ rawBody: sMid.raw, signatureHeader: sMid.sig, processAsync: false });
assert(
  midHalt.paper?.filled === false && midHalt.paper?.reason === "emergency_shutdown",
  `emergency shutdown during active fill aborts (${midHalt.paper?.reason})`,
);
const midRows = await listCapitalSignals(30);
assert(
  midRows.some((r) => r.id === midHalt.signalId && (r.status === "blocked_shutdown" || String(r.status).includes("emergency"))),
  "mid-fill shutdown leaves signal blocked, not filled",
);
setCapitalCrashHookForTests(null);
await setEmergencyShutdown({ shutdown: false, reason: "test resume after mid-fill abort" });

process.env.AURA_CAPITAL_MAX_POSITION_QTY = "20";

async function assertUncommittedShutdown(hook, orderId) {
  setCapitalCrashHookForTests(hook);
  const before = await reconcileCapitalAccounting();
  const body = payload({ order_id: orderId, order_price: 421 });
  const signedBody = signed(body);
  const result = await ingestTradingViewWebhook({
    rawBody: signedBody.raw,
    signatureHeader: signedBody.sig,
    processAsync: false,
  });
  assert(
    result.paper?.filled === false && result.paper?.reason === "emergency_shutdown",
    `${hook} prevents uncommitted paper fill (${result.paper?.reason})`,
  );
  const after = await reconcileCapitalAccounting();
  assert(after.fillCount === before.fillCount, `${hook} committed no fill`);
  assert((await isEmergencyShutdown()) === true, `${hook} latch set before close`);
  await closeTestDbs();
  process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
  assert((await isEmergencyShutdown()) === true, `${hook} latch still set after fill rollback`);
  const recoveredLatch = await recoverCapitalEngineOnBoot();
  assert(recoveredLatch.emergencyShutdown === true, `${hook} recovered latch after rollback`);
  setCapitalCrashHookForTests(null);
  await setEmergencyShutdown({ shutdown: false, reason: `test resume after ${hook}` });
}

await assertUncommittedShutdown("emergency_shutdown:after_order_insert", "shutdown-after-order");
await assertUncommittedShutdown("emergency_shutdown:after_ledger", "shutdown-after-ledger");
await assertUncommittedShutdown("emergency_shutdown:before_commit", "shutdown-before-commit");

const snap = await getCommandCenterSnapshot("https://ifcdc.org");
assert(snap.webhook.proposedUrl === `https://ifcdc.org${CAPITAL_WEBHOOK_PATH}`, "proposed webhook URL");
assert(snap.webhook.hmacRequired === true && snap.webhook.passphraseEquivalentToHmac === false, "snapshot HMAC required");
assert(snap.deployment.readyForProduction === false, "not production ready");
assert(snap.deployment.autoDeploy === "unknown", "autoDeploy unknown not hardcoded false");
assert(snap.deployment.paperPerformanceCert === "withheld", "paper performance cert withheld on deployment object");
assert(snap.operationalConnectivity.autoDeploy === "unknown" && snap.operationalConnectivity.merge === false, "connectivity Auto-Deploy unknown, merge false");
assert(snap.operationalConnectivity.paperPerformanceCert === "withheld", "paper cert withheld separately from dashboard");
assert(snap.operationalConnectivity.liveTradingHardBlock === true, "connectivity hard-block true");
const connById = Object.fromEntries(snap.operationalConnectivity.indicators.map((i) => [i.id, i]));
assert(connById.hq_health.tone === "verified", "HQ health green when snapshot serves");
assert(connById.live_hard_block.tone === "verified", "hard-block is verified green");
assert(connById.live_brokerage.tone === "blocked", "live brokerage never green");
assert(connById.alpaca_paper_tls.tone === "pending", "Alpaca paper TLS pending when broker probe skipped");
assert(connById.alpaca_paper_auth.tone === "pending", "Alpaca paper auth pending without current probe");
assert(connById.alpaca_paper_account.tone === "pending", "Alpaca paper balances pending without current probe");
assert(connById.alpaca_paper_market_data.tone === "pending", "Alpaca paper IEX pending without current probe");
assert(connById.alpaca_paper_hmac_routing.tone === "pending", "HMAC→Alpaca PAPER routing pending without fills");
assert(connById.worker_get_405.tone === "pending", "skipped worker probe is pending not green");
assert(connById.financial_intelligence.tone === "verified", "financial intelligence greens only when engine snapshot is present");
assert(connById.paper_cert.tone === "pending", "paper cert withheld pending");
assert(connById.auto_deploy.tone === "pending", "Auto-Deploy is pending/unknown not verified");
assert(connById.dashboard_ready.tone === "verified", "dashboard ready without requiring a trade");
assert(connById.paper_execution.tone === "pending" || connById.paper_execution.tone === "verified", "paper execution is explicit");
assert(connById.last_signal_freshness.tone === "verified" || connById.last_signal_freshness.tone === "pending", "signal freshness is not fake blocked");
assert(connById.module_paper_flags.tone === "verified", "module+paper flags green when env true");
assert(connById.hmac_ingest_historical.tone === "verified", "historical HMAC ingest green after hmac signal");
assert(connById.hmac_ingest.tone === "verified" || connById.hmac_ingest.tone === "pending", "current HMAC is explicit");
assert(snap.operationalConnectivity.lanes.realMoneyBrokerage.tone === "blocked", "brokerage lane blocked");
{
  const liveLike = buildOperationalConnectivity({
    gitSha: "4d1ae6f",
    moduleEnabled: true,
    paperFlag: true,
    secretConfigured: true,
    hmacSignals: 1,
    lastSignalStatus: "rejected_strategy_mismatch",
    lastSignalAuthMethod: "hmac",
    lastSignalAgeMs: 4 * 60 * 60 * 1000,
    lastSignalReceivedAt: "2026-12-14T01:11:34.105Z",
    genuineHmacFills: 0,
    fills: 0,
    monitorRunning: true,
    monitorTicks: 259,
    monitorStale: true,
    live: { enabled: false, hardBlock: true, brokerageConfigured: false },
    worker: {
      urlHost: "aura-capital-webhook.813786b.workers.dev",
      getStatus: 405,
      postStatus: 403,
      get405: true,
      unauthorizedPost403: true,
      probed: true,
      detail: "GET 405 (method_not_allowed verified) · unauthorized POST 403 (fail-closed)",
    },
    market: { label: "unknown", status: "unknown" },
    intelligencePresent: false,
  });
  const byId = Object.fromEntries(liveLike.indicators.map((i) => [i.id, i]));
  assert(byId.hmac_ingest_historical.tone === "verified", "live-like historical HMAC ingest green");
  assert(byId.hmac_ingest.tone === "pending", "live-like PRE-FIX HMAC is not current ingest green");
  assert(byId.tv_post_correction_delivery.tone === "pending", "live-like 01:11:34Z is not post-correction delivery");
  assert(byId.auto_deploy.tone === "pending", "live-like Auto-Deploy not hardcoded verified");
  assert(byId.dashboard_ready.tone === "pending", "live-like dashboard pending when intelligence engine absent");
  assert(byId.monitor_running.tone === "verified", "live-like monitor green even if last signal stale");
  assert(byId.last_signal_freshness.tone === "pending", "live-like stale last signal is pending not green");
  assert(byId.paper_execution.tone === "pending", "live-like 0 fills paper execution pending");
  assert(byId.tv_accepted_signals.tone === "pending", "live-like rejected strategy is not TV-accepted green");
  assert(byId.financial_intelligence.tone === "pending", "live-like missing intelligence engine is pending");
  assert(byId.live_brokerage.tone === "blocked", "live-like brokerage blocked");
  assert(liveLike.lanes.liveMarketConnectivity.tone === "pending", "live-like market pending unless observed");
  assert(liveLike.lanes.activePaperTrading.tone === "pending", "live-like paper lane pending without fills");
  const postFix = buildOperationalConnectivity({
    gitSha: "a2ed42b",
    moduleEnabled: true,
    paperFlag: true,
    secretConfigured: true,
    hmacSignals: 2,
    lastSignalStatus: "queued",
    lastSignalAuthMethod: "hmac",
    lastSignalAgeMs: 60_000,
    lastSignalReceivedAt: "2026-12-14T16:00:00.000Z",
    genuineHmacFills: 0,
    fills: 0,
    monitorRunning: true,
    monitorTicks: 2,
    monitorStale: false,
    live: { enabled: false, hardBlock: true, brokerageConfigured: false },
    worker: {
      urlHost: "aura-capital-webhook.813786b.workers.dev",
      getStatus: 405,
      postStatus: 403,
      get405: true,
      unauthorizedPost403: true,
      probed: true,
      detail: "GET 405 · POST 403",
    },
    market: { label: "unknown", status: "unknown", blockReason: "stooq_javascript_challenge" },
    intelligencePresent: true,
  });
  const postById = Object.fromEntries(postFix.indicators.map((i) => [i.id, i]));
  assert(postById.hmac_ingest.tone === "verified", "post-correction fresh HMAC is current ingest green");
  assert(postById.tv_post_correction_delivery.tone === "verified", "post-correction HMAC delivery green");
  assert(postById.paper_execution.tone === "pending", "post-correction without fills is not execution green");
  assert(postById.dashboard_ready.tone === "verified", "dashboard ready with 0 fills");
  assert(postFix.dashboardReady === true && postFix.paperPerformanceCert === "withheld", "dashboard ready split from paper cert");
}
assert(snap.segregation.ledgerNamespace === CAPITAL_LEDGER_NAMESPACE, "paper namespace");
assert(snap.segregation.fundClass === CAPITAL_FUND_CLASS, "founder paper fund class");
assert(snap.segregation.mixesNonprofitFunds === false, "does not mix nonprofit funds");
assert(snap.segregation.neverMixPayroll === true, "payroll segregated");
assert(snap.monitor.architecture.includes("in-process"), "in-process monitor documented");
assert(typeof snap.analytics.realizedPnl === "number", "realized P&L reported");
assert(snap.analytics.sharpeStatus === "insufficient_data" || snap.analytics.sharpeStatus === "ok" || snap.analytics.sharpeStatus === "insufficient_variance", `sharpe documented (${snap.analytics.sharpeStatus})`);
assert(snap.analytics.valuationIsLiveMarket === false, "valuation is not live market");
assert(String(snap.analytics.valuationLabel || "").toLowerCase().includes("signal"), "valuation labeled signal-based");
assert(snap.analytics.riskMetricsAreLiveMarkToMarket === false, "Sharpe/risk metrics are not live MTM");
assert(String(snap.analytics.sharpeLabel || "").toLowerCase().includes("fill-based"), "Sharpe labeled fill-based not MTM");
assert(snap.paperTrading.longOnly === true && snap.paperPilot === "LONG_ONLY", "command center long-only pilot");
assert(snap.webhook.hmacSignsOriginalRawBody === true, "HMAC signs original raw body");
assert(snap.paperTrading.slippageBps === 10 && snap.paperTrading.costBps === 2, "slippage and costs configurable");
assert(isCapitalModuleEnabled() === true, "module enabled in test host");

const seg = await assertNonprofitSegregation();
assert(seg.ok, "ledger namespace segregation");
const ledger = await listCapitalLedger(20);
assert(ledger.every((r) => r.ledgerNamespace === CAPITAL_LEDGER_NAMESPACE && r.fundClass === CAPITAL_FUND_CLASS), "every ledger row paper-only");

const hex = hmacSha256Hex(SECRET, s1.raw);
assert(s1.sig === `sha256=${hex}`, "hmac helper matches header");

const pretty = JSON.stringify(p1, null, 2);
const prettySig = `sha256=${createHmac("sha256", SECRET).update(pretty, "utf8").digest("hex")}`;
assert(verifyWebhookAuth(pretty, { signature: prettySig }).ok, "HMAC of original pretty raw body accepted");
assert(
  !verifyWebhookAuth(JSON.stringify(JSON.parse(pretty)), { signature: prettySig }).ok,
  "HMAC fails if JSON is re-serialized",
);

const tooBig = `${"x".repeat(CAPITAL_WEBHOOK_MAX_BYTES + 8)}`;
const tooBigIngest = await ingestTradingViewWebhook({
  rawBody: tooBig,
  signatureHeader: `sha256=${createHmac("sha256", SECRET).update(tooBig, "utf8").digest("hex")}`,
});
assert(tooBigIngest.status === 413 && tooBigIngest.error === "payload_too_large", "bounded webhook payload rejected");

const missingRaw = await ingestTradingViewWebhook({
  rawBody: "",
  signatureHeader: s1.sig,
});
assert(missingRaw.error === "missing_raw_body", "empty body is missing_raw_body not HMAC of stringify");

const tSame = new Date(Date.now() + 5000).toISOString();
const concA = payload({ order_id: "concurrent-order", time: tSame, idempotency_key: "conc-a" });
const concB = payload({ order_id: "concurrent-order", time: tSame, idempotency_key: "conc-b" });
const sA = signed(concA);
const sB = signed(concB);
const [c1, c2] = await Promise.all([
  ingestTradingViewWebhook({ rawBody: sA.raw, signatureHeader: sA.sig, processAsync: false }),
  ingestTradingViewWebhook({ rawBody: sB.raw, signatureHeader: sB.sig, processAsync: false }),
]);
const acceptedN = [c1, c2].filter((r) => r.accepted).length;
const dupN = [c1, c2].filter((r) => r.duplicate).length;
assert(acceptedN === 1 && dupN === 1, `simultaneous duplicate order identity (${acceptedN} accepted, ${dupN} dup)`);

const tvExit = {
  strategy: CAPITAL_STRATEGY,
  ticker: "SPY",
  exchange: "NYSE",
  interval: "60",
  action: "sell",
  "strategy.order.action": "sell",
  contracts: 99,
  "strategy.order.contracts": 99,
  order_price: 510,
  "strategy.order.price": 510,
  close: 509,
  time: new Date().toISOString(),
  order_id: "tv-v5-sell-flatten",
  "strategy.order.id": "tv-v5-sell-flatten",
  idempotency_key: `tv-exit-${Date.now()}`,
  market_position: "flat",
  prev_market_position: "long",
};
const sClose = signed(tvExit);
const closedPos = await ingestTradingViewWebhook({
  rawBody: sClose.raw,
  signatureHeader: sClose.sig,
  processAsync: false,
});
assert(closedPos.accepted && closedPos.paper?.filled, `TV sell flattens existing long (${closedPos.paper?.reason})`);
assert(closedPos.paper?.executedQty > 0, "TV sell covers/flattens existing long qty only");

const shortWhileFlat = payload({ action: "sell", contracts: 1, order_id: "would-short-1" });
const sShortFlat = signed(shortWhileFlat);
const noShort = await ingestTradingViewWebhook({
  rawBody: sShortFlat.raw,
  signatureHeader: sShortFlat.sig,
  processAsync: false,
});
assert(
  noShort.accepted && noShort.paper && noShort.paper.filled === false && noShort.paper.reason === "would_open_short",
  `sell while flat does not open a short (${noShort.paper?.reason})`,
);
const noShortRows = await listCapitalSignals(20);
assert(
  noShortRows.some((r) => r.id === noShort.signalId && r.status === `${CAPITAL_TERMINAL_REJECT_PREFIX}would_open_short`),
  "flat sell reaches terminal rejected_would_open_short",
);

await closeTestDbs();
const simDir = path.join(tmp, "sim-buy-sell");
fs.mkdirSync(simDir, { recursive: true });
process.env.IFCDC_DATA_DIR = simDir;
process.env.AURA_CAPITAL_ENABLED = "true";
process.env.AURA_CAPITAL_PAPER_TRADING_ENABLED = "true";
const buySimBody = payload({ order_id: "sim-buy-1", contracts: 1, order_price: 400 });
const buySimSigned = signed(buySimBody);
const buySim = await ingestTradingViewWebhook({
  rawBody: buySimSigned.raw,
  signatureHeader: buySimSigned.sig,
  processAsync: false,
});
assert(buySim.accepted && buySim.paper?.filled, "controlled simulated buy fills");
const snapBuy = await getCommandCenterSnapshot("https://ifcdc.org");
assert(snapBuy.analytics.positionQty === 1, "simulated buy opens long qty 1");
assert(Number(snapBuy.analytics.lastPrice) === 400, "valuation uses accepted buy price");
const rejectVal = payload({ action: "enter_short", order_id: "reject-val-price", order_price: 999 });
const rejectValSigned = signed(rejectVal);
const rejectValIngest = await ingestTradingViewWebhook({
  rawBody: rejectValSigned.raw,
  signatureHeader: rejectValSigned.sig,
  processAsync: false,
});
assert(rejectValIngest.accepted === false, "rejected short is not accepted");
const snapRejectVal = await getCommandCenterSnapshot("https://ifcdc.org");
assert(Number(snapRejectVal.analytics.lastPrice) === 400, "rejected 999 price is excluded from portfolio valuation");
assert(Number(snapRejectVal.analytics.lastPrice) !== 999, "valuation lastPrice is not the rejected signal");
const rejectConn = Object.fromEntries(snapRejectVal.operationalConnectivity.indicators.map((i) => [i.id, i]));
assert(rejectConn.tv_accepted_signals.tone === "pending", "last reject does not green TV accepted signals");
assert(rejectConn.paper_execution.tone === "verified", "prior genuine fills stay verified when last signal is a reject");
const sellSimBody = payload({
  action: "sell",
  contracts: 1,
  order_id: "sim-sell-flatten",
  order_price: 410,
  market_position: "flat",
  prev_market_position: "long",
});
const sellSimSigned = signed(sellSimBody);
const sellSim = await ingestTradingViewWebhook({
  rawBody: sellSimSigned.raw,
  signatureHeader: sellSimSigned.sig,
  processAsync: false,
});
assert(sellSim.accepted && sellSim.paper?.filled, "controlled simulated long-only flatten sell fills");
const snapFlat = await getCommandCenterSnapshot("https://ifcdc.org");
assert(snapFlat.analytics.positionQty === 0, "flatten sell closes the long");
const simRecon = await reconcileCapitalAccounting();
assert(simRecon.ok && simRecon.positionQty === 0, `simulated buy-sell accounting (${simRecon.issues.join(",")})`);

const bakContract = getCapitalBackupContract();
assert(bakContract.renderUploadEnabled === false && CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED === false, "capital backup render upload frozen false");
assert(bakContract.neverMixAt30V2HqBackups === true, "capital backup never mixes AT-30 v2 HQ backups");
assert(bakContract.preservesShutdownLatchInRecovery === true && bakContract.atomicNoOverwrite === true, "recovery set preserves both sqlite files atomically");
assert(bakContract.ifcdcDataDirCompatible === true, "recovery destinations are IFCDC_DATA_DIR compatible");
assert(bakContract.completeValidatedPaperAndShutdownRequired === true, "complete validated paper+shutdown set required");
assert(bakContract.partialRestoreNotOperational === true, "partial restore is not operational");
assert(bakContract.neverUploadAt30R2 === true && bakContract.renderUploadEnabled === false, "Capital never uploads to AT-30 R2");
assert(bakContract.authorizedFromRenderPersistentStorage === true, "authorized Capital backups come from IFCDC_DATA_DIR");
assert(bakContract.incompleteRestoreCannotClearShutdown === true, "incomplete restore cannot clear shutdown latch");
assert(Array.isArray(bakContract.sourceFilenames) && bakContract.sourceFilenames.includes(CAPITAL_SHUTDOWN_FILENAME), "backup contract lists shutdown sqlite");
const bak = await backupCapitalPaperSqlite({ destDir: path.join(tmp, "aura_capital_backups") });
assert(bak.ok && bak.file && bak.file.includes("aura_capital_paper"), `isolated capital backup (${bak.reason || bak.file})`);
assert(!String(bak.file).includes("ifcdc.db"), "capital backup is not HQ nonprofit ifcdc.db");
const restoreDir = path.join(tmp, "capital-restore");
const restoreDest = path.join(restoreDir, CAPITAL_DB_FILENAME);
const restored = await restoreCapitalPaperSqlite({ backupFile: bak.file, destFile: restoreDest });
assert(restored.ok && restored.destFile.endsWith(CAPITAL_DB_FILENAME), "capital restore writes aura_capital_paper.sqlite only");
assert(restored.integrity === "ok" && restored.reconciliationOk === true, "restore reports integrity_check and reconciliation");
assert(restored.ledgerRows > 0, "restore inspected actual ledger rows");
const restoredInspect = await inspectCapitalPaperSqlite(restored.destFile);
assert(restoredInspect.ok && restoredInspect.integrity === "ok", "opened restored DB integrity_check ok");
assert(restoredInspect.tables.includes("aura_capital_paper_ledger"), "restored DB has paper ledger table");
assert(restoredInspect.tables.includes("aura_capital_paper_orders"), "restored DB has paper orders table");
assert(restoredInspect.ledgerRows === restored.ledgerRows && restoredInspect.ledgerRows > 0, "restored DB ledger row count");
assert(restoredInspect.ledgerNamespace === CAPITAL_LEDGER_NAMESPACE, "restored DB paper namespace identity");
assert(typeof restoredInspect.realizedPnl === "number", "restored DB realized P&L present");
const restoredRecon = await reconcileInspectedCapitalPaper(restored.destFile);
assert(restoredRecon.ok, `restored DB accounting reconciliation (${restoredRecon.issues.join(",")})`);
assert(restoredRecon.fillCount === restored.fillCount, "restored DB fill count matches inspected contents");
let mixThrew = false;
try {
  await restoreCapitalPaperSqlite({ backupFile: bak.file, destFile: path.join(tmp, "ifcdc.db") });
} catch {
  mixThrew = true;
}
assert(mixThrew, "restore refuses HQ nonprofit ifcdc.db destination");
let existingThrew = false;
try {
  await restoreCapitalPaperSqlite({ backupFile: bak.file, destFile: restoreDest });
} catch (error) {
  existingThrew = String(error?.message || error).includes("capital_restore_refuses_existing_destination");
}
assert(existingThrew, "restore refuses existing destination file");
let prodThrew = false;
try {
  await restoreCapitalPaperSqlite({
    backupFile: bak.file,
    destFile: path.join("/opt/render/project/src/data", CAPITAL_DB_FILENAME),
  });
} catch {
  prodThrew = true;
}
assert(prodThrew, "restore refuses production destination");
const aliasDir = path.join(tmp, "capital-alias");
fs.mkdirSync(aliasDir, { recursive: true });
const hqTrap = path.join(tmp, "ifcdc.db");
fs.writeFileSync(hqTrap, "not-a-capital-ledger");
const aliasDest = path.join(aliasDir, CAPITAL_DB_FILENAME);
fs.symlinkSync(hqTrap, aliasDest);
let aliasThrew = false;
try {
  await restoreCapitalPaperSqlite({ backupFile: bak.file, destFile: aliasDest });
} catch {
  aliasThrew = true;
}
assert(aliasThrew, "restore protects realpath/symlink aliases away from ifcdc.db");
const at30Dir = path.join(tmp, "at30-hq-backups");
fs.mkdirSync(at30Dir, { recursive: true });
const at30Alias = path.join(tmp, "capital-backups-alias");
fs.symlinkSync(at30Dir, at30Alias);
const refusedAliasBackup = await backupCapitalPaperSqlite({ destDir: at30Alias });
assert(refusedAliasBackup.ok === false, "backup protects destDir symlink into AT-30 path");
const refusedHqDir = await backupCapitalPaperSqlite({ destDir: at30Dir });
assert(refusedHqDir.ok === false, "backup refuses AT-30 / HQ backup destination");

const shutdownBeforeSet = await setEmergencyShutdown({ shutdown: true, reason: "isolated recovery-set test", actorEmail: "founder@ifcdc.org" });
assert(shutdownBeforeSet.emergencyShutdown === true, "emergency shutdown latch set before recovery backup");
assert(fs.existsSync(path.join(process.env.IFCDC_DATA_DIR, CAPITAL_SHUTDOWN_FILENAME)), "shutdown sqlite exists under IFCDC_DATA_DIR");
const recoveryBak = await backupCapitalRecoverySet({ destDir: path.join(tmp, "aura_capital_recovery") });
assert(recoveryBak.ok && recoveryBak.paper.ok && recoveryBak.shutdown.ok, `recovery set backs up paper+shutdown (${recoveryBak.reason})`);
const sourceLatchAfterBackup = await inspectCapitalShutdownSqlite(path.join(process.env.IFCDC_DATA_DIR, CAPITAL_SHUTDOWN_FILENAME));
assert(sourceLatchAfterBackup.emergencyShutdown === true, "source shutdown still latched after recovery backup");
assert(recoveryBak.renderUploadEnabled === false, "recovery set upload frozen false");
assert(String(recoveryBak.shutdown.file).includes("aura_capital_shutdown"), "shutdown backup filename identity");
const recoveryDest = path.join(tmp, "capital-recovery-dest");
const recoveryRestored = await restoreCapitalRecoverySet({
  paperBackupFile: recoveryBak.paper.file,
  shutdownBackupFile: recoveryBak.shutdown.file,
  destDir: recoveryDest,
});
assert(recoveryRestored.ok && recoveryRestored.paper.ok && recoveryRestored.shutdown?.ok, "recovery restore writes both capital sqlite files");
assert(recoveryRestored.paper.integrity === "ok" && recoveryRestored.paper.reconciliationOk === true, "restored paper integrity + accounting");
assert(recoveryRestored.shutdown.integrity === "ok" && recoveryRestored.shutdown.emergencyShutdown === true, "restored shutdown latch identity and flag");
const sourceLatchAfterDestRestore = await inspectCapitalShutdownSqlite(path.join(process.env.IFCDC_DATA_DIR, CAPITAL_SHUTDOWN_FILENAME));
assert(sourceLatchAfterDestRestore.emergencyShutdown === true, "source shutdown still latched after dest restore");
assert(fs.existsSync(path.join(recoveryDest, CAPITAL_DB_FILENAME)), "restored paper lives at IFCDC_DATA_DIR basename");
assert(fs.existsSync(path.join(recoveryDest, CAPITAL_SHUTDOWN_FILENAME)), "restored shutdown lives at IFCDC_DATA_DIR basename");
const restoredShutdownInspect = await inspectCapitalShutdownSqlite(path.join(recoveryDest, CAPITAL_SHUTDOWN_FILENAME));
assert(restoredShutdownInspect.ok && restoredShutdownInspect.emergencyShutdown === true, "opened restored shutdown DB");
await closeTestDbs();
process.env.IFCDC_DATA_DIR = recoveryDest;
assert(await isEmergencyShutdown(), "restored IFCDC_DATA_DIR shutdown latch is active");
await closeTestDbs();
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
let recoveryExistingThrew = false;
try {
  await restoreCapitalRecoverySet({
    paperBackupFile: recoveryBak.paper.file,
    shutdownBackupFile: recoveryBak.shutdown.file,
    destDir: recoveryDest,
  });
} catch (error) {
  recoveryExistingThrew = String(error?.message || error).includes("capital_restore_refuses_existing_destination");
}
assert(recoveryExistingThrew, "recovery restore refuses existing dest files");
let recoveryMixThrew = false;
try {
  await restoreCapitalRecoverySet({
    paperBackupFile: recoveryBak.paper.file,
    shutdownBackupFile: recoveryBak.shutdown.file,
    destDir: path.join(tmp, "ifcdc.db-parent", "ifcdc.db"),
  });
} catch {
  recoveryMixThrew = true;
}
assert(recoveryMixThrew, "recovery restore refuses HQ nonprofit dest dir");

const renderLivePaper = path.join(RENDER_IFCDC_DATA_DIR, CAPITAL_DB_FILENAME);
const renderLiveShutdown = path.join(RENDER_IFCDC_DATA_DIR, CAPITAL_SHUTDOWN_FILENAME);
const renderStampPaper = path.join(RENDER_IFCDC_DATA_DIR, CAPITAL_BACKUP_SUBDIR, "aura_capital_paper.2026-stamp.sqlite");
const renderStampShutdown = path.join(RENDER_IFCDC_DATA_DIR, CAPITAL_BACKUP_SUBDIR, "aura_capital_shutdown.2026-stamp.sqlite");
assert(RENDER_IFCDC_DATA_DIR === "/opt/render/project/src/data", "HQ IFCDC_DATA_DIR on ifcdc-hq is /opt/render/project/src/data");
assert(isProductionDestination(renderLivePaper) === true, "live /opt/render paper path is a prohibited restore destination");
assert(isProductionDestination(renderLiveShutdown) === true, "live /opt/render shutdown path is a prohibited restore destination");
assert(isProductionDestination(RENDER_IFCDC_DATA_DIR) === true, "Render IFCDC_DATA_DIR itself is a prohibited restore destination");
assert(isAuthorizedCapitalBackupSource(renderLivePaper) === true, "read-only paper source under /opt/render/project/src/data is authorized");
assert(isAuthorizedCapitalBackupSource(renderLiveShutdown) === true, "read-only shutdown source under /opt/render/project/src/data is authorized");
assert(isAuthorizedCapitalBackupSource(renderStampPaper) === true, "timestamped paper backup under Render IFCDC_DATA_DIR is an authorized source");
assert(isAuthorizedCapitalBackupSource(renderStampShutdown) === true, "timestamped shutdown backup under Render IFCDC_DATA_DIR is an authorized source");
assert(isAuthorizedCapitalBackupSource(path.join(process.env.IFCDC_DATA_DIR, CAPITAL_DB_FILENAME)) === true, "IFCDC_DATA_DIR paper sqlite is an authorized read-only source");
assert(isAuthorizedCapitalBackupSource(path.join(process.env.IFCDC_DATA_DIR, CAPITAL_SHUTDOWN_FILENAME)) === true, "IFCDC_DATA_DIR shutdown sqlite is an authorized read-only source");
assert(isProductionDestination(path.join(process.env.IFCDC_DATA_DIR, CAPITAL_DB_FILENAME)) === true, "in-place IFCDC_DATA_DIR paper dest is prohibited");
assert(isProductionDestination(path.join(tmp, "capital-restore", CAPITAL_DB_FILENAME)) === false, "isolated dest is not a production restore destination");

const ifcdcSourcePaper = path.join(process.env.IFCDC_DATA_DIR, CAPITAL_DB_FILENAME);
const ifcdcSourceShutdown = path.join(process.env.IFCDC_DATA_DIR, CAPITAL_SHUTDOWN_FILENAME);
const fromIfcdcPaper = await inspectCapitalPaperSqlite(ifcdcSourcePaper);
const fromIfcdcShutdown = await inspectCapitalShutdownSqlite(ifcdcSourceShutdown);
assert(fromIfcdcPaper.ok && fromIfcdcPaper.integrity === "ok", "paper identity validator accepts IFCDC_DATA_DIR source");
assert(fromIfcdcShutdown.ok === true, "shutdown identity validator accepts IFCDC_DATA_DIR source");

const renderLayoutRoot = path.join(tmp, "opt", "render", "project", "src", "data");
fs.mkdirSync(path.join(renderLayoutRoot, CAPITAL_BACKUP_SUBDIR), { recursive: true });
const nestedRenderPaper = path.join(renderLayoutRoot, CAPITAL_DB_FILENAME);
const nestedRenderShutdown = path.join(renderLayoutRoot, CAPITAL_SHUTDOWN_FILENAME);
fs.copyFileSync(ifcdcSourcePaper, nestedRenderPaper);
fs.copyFileSync(ifcdcSourceShutdown, nestedRenderShutdown);
const priorIfcdc = process.env.IFCDC_DATA_DIR;
process.env.IFCDC_DATA_DIR = renderLayoutRoot;
const nestedPaperIdentity = await inspectCapitalPaperSqlite(nestedRenderPaper);
const nestedShutdownIdentity = await inspectCapitalShutdownSqlite(nestedRenderShutdown);
assert(nestedPaperIdentity.ok === true, "paper identity allows authorized source under IFCDC_DATA_DIR that uses Render path segments");
assert(nestedShutdownIdentity.ok === true, "shutdown identity allows authorized source under IFCDC_DATA_DIR that uses Render path segments");
assert(isAuthorizedCapitalBackupSource(nestedRenderPaper) === true, "Render layout under IFCDC_DATA_DIR is an authorized backup source");
assert(isProductionDestination(renderLivePaper) === true, "absolute /opt/render live dest stays prohibited while nested IFCDC_DATA_DIR source is authorized");
process.env.IFCDC_DATA_DIR = priorIfcdc;

let restoreFromIfcdcOk = false;
const restoreFromIfcdcDest = path.join(tmp, "capital-restore-from-ifcdc-source", CAPITAL_DB_FILENAME);
try {
  const restoredFromIfcdc = await restoreCapitalPaperSqlite({ backupFile: ifcdcSourcePaper, destFile: restoreFromIfcdcDest });
  restoreFromIfcdcOk = restoredFromIfcdc.ok === true;
} catch (error) {
  restoreFromIfcdcOk = false;
  console.log(`restore from IFCDC_DATA_DIR source failed: ${error?.message || error}`);
}
assert(restoreFromIfcdcOk, "restore may read authorized IFCDC_DATA_DIR source into an isolated dest");

const renderDiskBak = await backupCapitalRecoverySetFromRenderPersistentStorage({
  destDir: path.join(tmp, "aura_capital_render_disk"),
});
assert(renderDiskBak.ok && renderDiskBak.neverUploadAt30R2 === true, "authorized backup from Render IFCDC_DATA_DIR does not upload");
assert(renderDiskBak.source === "ifcdc_data_dir_render_persistent_storage", "backup source is persistent IFCDC_DATA_DIR");
assert(renderDiskBak.renderUploadEnabled === false, "CAPITAL_BACKUP_RENDER_UPLOAD_ENABLED stays false");

const relatch = await setEmergencyShutdown({ shutdown: true, reason: "preserve latch through incomplete restore", actorEmail: "founder@ifcdc.org" });
assert(relatch.emergencyShutdown === true && (await isEmergencyShutdown()), "emergency latch armed before incomplete restore");

let incompleteRestoreThrew = false;
const incompleteDest = path.join(tmp, "capital-incomplete-dest");
try {
  await restoreCapitalRecoverySet({
    paperBackupFile: recoveryBak.paper.file,
    destDir: incompleteDest,
  });
} catch (error) {
  incompleteRestoreThrew = String(error?.message || error).includes("capital_restore_requires_complete_paper_and_shutdown_set");
}
assert(incompleteRestoreThrew, "restore refuses paper-only incomplete recovery set");
assert(!fs.existsSync(path.join(incompleteDest, CAPITAL_DB_FILENAME)), "incomplete restore did not leave paper dest operational");
assert(!fs.existsSync(path.join(incompleteDest, CAPITAL_SHUTDOWN_FILENAME)), "incomplete restore did not write shutdown dest");
assert(fs.existsSync(path.join(incompleteDest, CAPITAL_RECOVERY_INCOMPLETE_MARKER)), "incomplete restore writes non-operational marker");
assert(await isEmergencyShutdown(), "incomplete restore did not clear emergency shutdown latch");

await closeTestDbs();
process.env.IFCDC_DATA_DIR = incompleteDest;
const incompleteAssess = await assessCapitalRecoverySet();
assert(incompleteAssess.partial === true && incompleteAssess.operational === false, "incomplete dest is not operational");
const incompleteIngest = await ingestTradingViewWebhook({
  rawBody: signed(payload({ order_id: "blocked-incomplete" })).raw,
  signatureHeader: signed(payload({ order_id: "blocked-incomplete" })).sig,
  processAsync: false,
});
assert(incompleteIngest.status === 503 && incompleteIngest.error === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "ingest refuses incomplete recovery set");
const incompleteBoot = await recoverCapitalEngineOnBoot();
assert(incompleteBoot.incompleteRecovery === true && incompleteBoot.queuedReplayed === 0, "boot does not init/trade on incomplete set");
assert(incompleteBoot.operational === false && incompleteBoot.liveTradingEnabled === false, "incomplete boot is not operational");
assert(incompleteBoot.emergencyShutdown === true, "boot preserves emergency latch on incomplete recovery");
assert(!fs.existsSync(path.join(incompleteDest, CAPITAL_DB_FILENAME)), "incomplete dest still has no operational paper sqlite");
const incompleteSnap = await getCommandCenterSnapshot("https://ifcdc.org");
assert(incompleteSnap.paperTrading.enabled === false, "command center does not enable paper on incomplete set");
assert(incompleteSnap.recovery.partial === true, "snapshot reports partial recovery");

await closeTestDbs();
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
const relatchInterrupt = await setEmergencyShutdown({ shutdown: true, reason: "preserve latch through mid-restore interrupt", actorEmail: "founder@ifcdc.org" });
assert(relatchInterrupt.emergencyShutdown === true && (await isEmergencyShutdown()), "emergency latch armed before mid-restore interrupt");

setCapitalCrashHookForTests("after_recovery_paper_restore");
const interruptPaperFirstDest = path.join(tmp, "capital-interrupt-paper-then-shutdown");
let paperFirstInterrupt = false;
try {
  await restoreCapitalRecoverySet({
    paperBackupFile: recoveryBak.paper.file,
    shutdownBackupFile: recoveryBak.shutdown.file,
    destDir: interruptPaperFirstDest,
  });
} catch (error) {
  paperFirstInterrupt = String(error?.message || error).includes("capital_crash_hook:after_recovery_paper_restore");
}
setCapitalCrashHookForTests(null);
assert(paperFirstInterrupt, "restore interrupts after paper and before shutdown");
assert(fs.existsSync(path.join(interruptPaperFirstDest, CAPITAL_RECOVERY_INCOMPLETE_MARKER)), "marker persisted before restore remains after paper-then-shutdown interrupt");
assert(fs.existsSync(path.join(interruptPaperFirstDest, CAPITAL_DB_FILENAME)), "paper dest exists after interrupt between restores");
assert(!fs.existsSync(path.join(interruptPaperFirstDest, CAPITAL_SHUTDOWN_FILENAME)), "shutdown dest was not written after paper-then-shutdown interrupt");
assert(await isEmergencyShutdown(), "latch preserved after paper-then-shutdown interrupt");

await closeTestDbs();
process.env.IFCDC_DATA_DIR = interruptPaperFirstDest;
const interruptPaperAssess = await assessCapitalRecoverySet();
assert(interruptPaperAssess.incompleteMarker === true && interruptPaperAssess.operational === false, "module not operational after paper-then-shutdown interrupt");
assert(interruptPaperAssess.emergencyShutdown === true, "assess preserves latch after paper-then-shutdown interrupt");
const interruptPaperIngest = await ingestTradingViewWebhook({
  rawBody: signed(payload({ order_id: "blocked-interrupt-paper" })).raw,
  signatureHeader: signed(payload({ order_id: "blocked-interrupt-paper" })).sig,
  processAsync: false,
});
assert(interruptPaperIngest.status === 503 && interruptPaperIngest.error === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "ingest refuses mid-restore paper-then-shutdown interrupt");
const interruptPaperBoot = await recoverCapitalEngineOnBoot();
assert(interruptPaperBoot.incompleteRecovery === true && interruptPaperBoot.operational === false, "boot does not operate after paper-then-shutdown interrupt");
assert(interruptPaperBoot.liveTradingEnabled === false && interruptPaperBoot.emergencyShutdown === true, "interrupt boot keeps live off and latch on");

await closeTestDbs();
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
assert(await isEmergencyShutdown(), "source latch still armed for shutdown-then-paper interrupt");

setCapitalCrashHookForTests("after_recovery_shutdown_restore");
const interruptShutdownFirstDest = path.join(tmp, "capital-interrupt-shutdown-then-paper");
let shutdownFirstInterrupt = false;
try {
  await restoreCapitalRecoverySet({
    paperBackupFile: recoveryBak.paper.file,
    shutdownBackupFile: recoveryBak.shutdown.file,
    destDir: interruptShutdownFirstDest,
    restoreShutdownBeforePaper: true,
  });
} catch (error) {
  shutdownFirstInterrupt = String(error?.message || error).includes("capital_crash_hook:after_recovery_shutdown_restore");
}
setCapitalCrashHookForTests(null);
assert(shutdownFirstInterrupt, "restore interrupts after shutdown and before paper");
assert(fs.existsSync(path.join(interruptShutdownFirstDest, CAPITAL_RECOVERY_INCOMPLETE_MARKER)), "marker remains after shutdown-then-paper interrupt");
assert(fs.existsSync(path.join(interruptShutdownFirstDest, CAPITAL_SHUTDOWN_FILENAME)), "shutdown dest exists after interrupt between restores");
assert(!fs.existsSync(path.join(interruptShutdownFirstDest, CAPITAL_DB_FILENAME)), "paper dest was not written after shutdown-then-paper interrupt");
assert(await isEmergencyShutdown(), "latch preserved after shutdown-then-paper interrupt");

await closeTestDbs();
process.env.IFCDC_DATA_DIR = interruptShutdownFirstDest;
const interruptShutdownAssess = await assessCapitalRecoverySet();
assert(interruptShutdownAssess.incompleteMarker === true && interruptShutdownAssess.operational === false, "module not operational after shutdown-then-paper interrupt");
assert(interruptShutdownAssess.emergencyShutdown === true, "assess preserves latch after shutdown-then-paper interrupt");
const interruptShutdownIngest = await ingestTradingViewWebhook({
  rawBody: signed(payload({ order_id: "blocked-interrupt-shutdown" })).raw,
  signatureHeader: signed(payload({ order_id: "blocked-interrupt-shutdown" })).sig,
  processAsync: false,
});
assert(interruptShutdownIngest.status === 503 && interruptShutdownIngest.error === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "ingest refuses mid-restore shutdown-then-paper interrupt");

await closeTestDbs();
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");

const recon = await reconcileCapitalAccounting();
assert(recon.ok, `accounting reconciliation (${recon.issues.join(",")})`);
assert(recon.positionQty >= 0, "long-only position qty never negative");

const recoveredQueue = await recoverCapitalEngineOnBoot();
assert(recoveredQueue.liveTradingEnabled === false, "recovery never enables live");
const recon2 = await reconcileCapitalAccounting();
assert(recon2.ok && recon2.ledgerFillCount === recon2.fillCount, "exactly-once ledger after recovery replay");

process.env.AURA_CAPITAL_ENABLED = "false";
const flagOff = await ingestTradingViewWebhook({ rawBody: s1.raw, signatureHeader: s1.sig, processAsync: false });
assert(flagOff.status === 503 && flagOff.error === "module_disabled", "AURA_CAPITAL_ENABLED=false blocks ingest");
const snapOff = await getCommandCenterSnapshot("https://ifcdc.org");
assert(snapOff.moduleEnabled === false, "snapshot reflects module flag off");
assert(snapOff.dashboardReadOnly === true, "disabled dashboard is read-only");
process.env.AURA_CAPITAL_ENABLED = "true";

await closeTestDbs();
const disabledDir = path.join(tmp, "disabled-dashboard");
fs.mkdirSync(disabledDir, { recursive: true });
process.env.IFCDC_DATA_DIR = disabledDir;
process.env.AURA_CAPITAL_ENABLED = "false";
const capitalPathBefore = getCapitalDbPath();
assert(!fs.existsSync(capitalPathBefore), "disabled dashboard starts without capital sqlite");
const snapDisabled = await getCommandCenterSnapshot("https://ifcdc.org");
const ledgerDisabled = await listCapitalLedger(10);
assert(snapDisabled.moduleEnabled === false && snapDisabled.dashboardReadOnly === true, "fresh disabled snapshot is read-only");
assert(!fs.existsSync(capitalPathBefore), "disabled dashboard did not initialize paper ledger sqlite");
assert(ledgerDisabled.length === 0, "disabled dashboard did not seed ledger rows");
process.env.AURA_CAPITAL_ENABLED = "true";
await closeTestDbs();
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");

const completePaper = path.join(tmp, "data", CAPITAL_DB_FILENAME);
const completeShutdown = path.join(tmp, "data", CAPITAL_SHUTDOWN_FILENAME);
assert(fs.existsSync(completePaper) && fs.existsSync(completeShutdown), "established installation has both Capital sqlite files");

await closeTestDbs();
const paperOnlyDir = path.join(tmp, "paper-only-no-marker");
fs.mkdirSync(paperOnlyDir, { recursive: true });
copySqliteWithSidecars(completePaper, path.join(paperOnlyDir, CAPITAL_DB_FILENAME));
process.env.IFCDC_DATA_DIR = paperOnlyDir;
const paperOnlyAssess = await assessCapitalRecoverySet();
assert(paperOnlyAssess.firstRun === false, "paper-only without marker is not first-run");
assert(paperOnlyAssess.partial === true && paperOnlyAssess.complete === false && paperOnlyAssess.operational === false, "paper-only without marker is incomplete");
assert(paperOnlyAssess.reason === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "paper-only without marker uses incomplete_recovery_set");
assert(paperOnlyAssess.incompleteMarker === false, "paper-only fixture has no recovery marker");
const paperOnlyIngest = await ingestTradingViewWebhook({
  rawBody: signed(payload({ order_id: "blocked-paper-only" })).raw,
  signatureHeader: signed(payload({ order_id: "blocked-paper-only" })).sig,
  processAsync: false,
});
assert(paperOnlyIngest.status === 503 && paperOnlyIngest.error === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "ingest 503 incomplete_recovery_set on paper-only without marker");
const paperOnlyExec = await executePaperOrder(
  {
    strategy: CAPITAL_STRATEGY,
    ticker: CAPITAL_SYMBOL,
    exchange: "NYSE",
    interval: CAPITAL_TIMEFRAME,
    action: "buy",
    qty: 1,
    price: 500,
    priceSource: "order_price",
    timeIso: new Date().toISOString(),
    orderId: "queued-exec-paper-only",
    deliveryKey: "queued-exec-paper-only",
    orderIdentityKey: "queued-exec-paper-only",
    dedupeKey: "queued-exec-paper-only",
  },
  "queued-exec-paper-only",
);
assert(paperOnlyExec.filled === false && paperOnlyExec.reason === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "queued execution blocked on paper-only without marker");
const paperOnlyBoot = await recoverCapitalEngineOnBoot();
assert(paperOnlyBoot.incompleteRecovery === true && paperOnlyBoot.queuedReplayed === 0 && paperOnlyBoot.operational === false, "boot recovery does not init/trade on paper-only without marker");
await tickCapitalMonitor();
assert(!fs.existsSync(path.join(paperOnlyDir, CAPITAL_SHUTDOWN_FILENAME)), "monitor must not silently recreate missing shutdown sqlite");
await setEmergencyShutdown({ shutdown: true, reason: "must not recreate shutdown sqlite", actorEmail: "founder@ifcdc.org" });
assert(!fs.existsSync(path.join(paperOnlyDir, CAPITAL_SHUTDOWN_FILENAME)), "established install must not silently recreate missing shutdown sqlite");
assert(await isEmergencyShutdown(), "in-memory emergency latch preserved when shutdown sqlite is missing");

await closeTestDbs();
const shutdownOnlyDir = path.join(tmp, "shutdown-only-no-marker");
fs.mkdirSync(shutdownOnlyDir, { recursive: true });
copySqliteWithSidecars(completeShutdown, path.join(shutdownOnlyDir, CAPITAL_SHUTDOWN_FILENAME));
process.env.IFCDC_DATA_DIR = shutdownOnlyDir;
const shutdownOnlyAssess = await assessCapitalRecoverySet();
assert(shutdownOnlyAssess.firstRun === false, "shutdown-only without marker is not first-run");
assert(shutdownOnlyAssess.partial === true && shutdownOnlyAssess.complete === false, "shutdown-only without marker is incomplete");
assert(shutdownOnlyAssess.reason === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "shutdown-only without marker uses incomplete_recovery_set");
assert(shutdownOnlyAssess.incompleteMarker === false, "shutdown-only fixture has no recovery marker");
const shutdownOnlyIngest = await ingestTradingViewWebhook({
  rawBody: signed(payload({ order_id: "blocked-shutdown-only" })).raw,
  signatureHeader: signed(payload({ order_id: "blocked-shutdown-only" })).sig,
  processAsync: false,
});
assert(shutdownOnlyIngest.status === 503 && shutdownOnlyIngest.error === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "ingest 503 incomplete_recovery_set on shutdown-only without marker");
const shutdownOnlyBoot = await recoverCapitalEngineOnBoot();
assert(shutdownOnlyBoot.incompleteRecovery === true && shutdownOnlyBoot.queuedReplayed === 0, "boot does not create paper on shutdown-only without marker");
await tickCapitalMonitor();
assert(!fs.existsSync(path.join(shutdownOnlyDir, CAPITAL_DB_FILENAME)), "monitor must not silently create missing paper sqlite on shutdown-only");

await closeTestDbs();
const interruptFirstRunDir = path.join(tmp, "interrupt-first-run");
fs.mkdirSync(interruptFirstRunDir, { recursive: true });
process.env.IFCDC_DATA_DIR = interruptFirstRunDir;
setCapitalCrashHookForTests("after_first_run_paper_init");
let firstRunInterrupted = false;
try {
  await ingestTradingViewWebhook({
    rawBody: signed(payload({ order_id: "interrupt-first-run" })).raw,
    signatureHeader: signed(payload({ order_id: "interrupt-first-run" })).sig,
    processAsync: false,
  });
} catch (error) {
  firstRunInterrupted = String(error?.message || error).includes("capital_crash_hook:after_first_run_paper_init");
}
setCapitalCrashHookForTests(null);
assert(firstRunInterrupted, "first-run initialization interrupts after paper and before shutdown");
assert(fs.existsSync(path.join(interruptFirstRunDir, CAPITAL_DB_FILENAME)), "interrupted first-run left paper sqlite");
assert(!fs.existsSync(path.join(interruptFirstRunDir, CAPITAL_SHUTDOWN_FILENAME)), "interrupted first-run did not persist shutdown sqlite");
await closeTestDbs();
process.env.IFCDC_DATA_DIR = interruptFirstRunDir;
const interruptFirstRunAssess = await assessCapitalRecoverySet();
assert(interruptFirstRunAssess.firstRun === false && interruptFirstRunAssess.partial === true, "interrupted first-run is not classified as first-run");
assert(interruptFirstRunAssess.reason === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "interrupted first-run uses incomplete_recovery_set");
const interruptFirstRunIngest = await ingestTradingViewWebhook({
  rawBody: signed(payload({ order_id: "blocked-interrupt-first-run" })).raw,
  signatureHeader: signed(payload({ order_id: "blocked-interrupt-first-run" })).sig,
  processAsync: false,
});
assert(interruptFirstRunIngest.status === 503 && interruptFirstRunIngest.error === CAPITAL_INCOMPLETE_RECOVERY_ERROR, "ingest refuses interrupted first-run initialization");
assert(!fs.existsSync(path.join(interruptFirstRunDir, CAPITAL_SHUTDOWN_FILENAME)), "retry must not silently recreate shutdown after interrupted first-run");

await closeTestDbs();
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");

const rejectShort = payload({ action: "enter_short", order_id: "reject-short-term" });
const sRejectShort = signed(rejectShort);
const rejectedIngest = await ingestTradingViewWebhook({
  rawBody: sRejectShort.raw,
  signatureHeader: sRejectShort.sig,
  processAsync: false,
});
assert(rejectedIngest.accepted === false && rejectedIngest.error === "long_only_pilot", "enter_short ingest rejected");
const rejectedRows = await listCapitalSignals(30);
assert(
  rejectedRows.some((r) => r.id === rejectedIngest.signalId && String(r.status).startsWith(CAPITAL_TERMINAL_REJECT_PREFIX)),
  "rejected invalid signal persisted in terminal rejected_* state",
);

const notifyEvents = [];
setCapitalNotifyForTests(async (evt) => {
  notifyEvents.push(evt);
});
for (let i = 0; i < 8; i++) {
  await ingestTradingViewWebhook({ rawBody: s1.raw, signatureHeader: "sha256=" + "ab".repeat(32) });
}
await tickCapitalMonitor();
await tickCapitalMonitor();
const burst = notifyEvents.filter((e) => e.kind === "reject_burst");
assert(burst.length === 1, `reject_burst notification deduped across monitor ticks (${burst.length})`);
setCapitalNotifyForTests(async () => {});

const {
  pairRoundTrips,
  profitFactorFromTrips,
  maxDrawdownFromMarks,
  spyBuyAndHold,
  evaluateLossLimits,
  suggestedPositionSize,
  parseStooqCsv,
  stooqBlockReason,
  observedMarketStats,
  capitalNotifyKindEnabled,
  setCapitalMarketFetchForTests,
  clearCapitalMarketCacheForTests,
  setCapitalAuraChatForTests,
  getPaperIntelligenceSnapshot,
  fetchObservedSpyDaily,
  MARKET_DATA_PROVIDER_DECISION,
  MARKET_DATA_ALTERNATIVES_TRIED,
  STOOQ_SPY_DAILY_CSV,
  isAuthorizedStooqCsvUrl,
  classifyMarketBody,
  createResearchProposal,
  reviewResearchProposal,
  harvestRejectedLessons,
  generateAiMarketCommentary,
  buildDailyPaperReport,
  formatDailyPaperReport,
  dailySummaryMessage,
  BUFFETT_SOURCED_VERIFIED_QUOTES,
  CAPITAL_STRATEGY_LOCKED,
  CAPITAL_RESEARCH_ISOLATED,
  isCapitalAiAnalysisEnabled,
} = await import("../server/hq/auraCapitalPaperIntelligence.ts");

assert(CAPITAL_STRATEGY_LOCKED === true, "active strategy is locked");
assert(CAPITAL_RESEARCH_ISOLATED === true, "research env is isolated");
assert(LIVE_TRADING_HARD_BLOCK === true && live.enabled === false, "intelligence layer cannot enable live trading");
assert(isCapitalAiAnalysisEnabled() === false, "AI analysis default off (no extra spend)");
assert(capitalNotifyKindEnabled("fill") === true, "fill notify default on");
assert(capitalNotifyKindEnabled("risk") === true, "risk notify default on");
process.env.AURA_CAPITAL_NOTIFY_FILLS = "false";
assert(capitalNotifyKindEnabled("fill") === false, "fill notify can be turned off");
delete process.env.AURA_CAPITAL_NOTIFY_FILLS;

const trips = pairRoundTrips([
  { createdAt: "2026-01-01T00:00:00Z", action: "buy", qty: 1, fillPrice: 100, costs: 0.1 },
  { createdAt: "2026-01-02T00:00:00Z", action: "close", qty: 1, fillPrice: 110, costs: 0.1 },
  { createdAt: "2026-01-03T00:00:00Z", action: "buy", qty: 1, fillPrice: 110, costs: 0.1 },
  { createdAt: "2026-01-04T00:00:00Z", action: "close", qty: 1, fillPrice: 100, costs: 0.1 },
]);
assert(trips.status === "ok" && trips.trips.length === 2, "round trips pair buy/close");
const pf = profitFactorFromTrips(trips.trips);
assert(pf.wins === 1 && pf.losses === 1 && pf.status === "ok", "win/loss from round trips");
assert(Math.abs(pf.profitFactor - 1) < 0.05, `profit factor near 1 (${pf.profitFactor})`);
assert(maxDrawdownFromMarks([{ equity: 100 }, { equity: 90 }, { equity: 95 }]).maxDrawdownPct === 10, "max drawdown 10%");
assert(maxDrawdownFromMarks([{ equity: 100 }]).status === "insufficient_data", "single mark is insufficient_data");
const bhUnknown = spyBuyAndHold({ startingCash: 100000, startClose: null, lastClose: null, paperEquity: 100000 });
assert(bhUnknown.status === "insufficient_data" && bhUnknown.label === "unknown", "B&H unknown without public closes");
const bhOk = spyBuyAndHold({ startingCash: 100000, startClose: 100, lastClose: 110, paperEquity: 105000 });
assert(bhOk.status === "ok" && bhOk.label === "observed" && Math.abs(bhOk.spyReturnPct - 10) < 0.001, "SPY B&H observed 10%");
assert(evaluateLossLimits({ equity: 80000, startingCash: 100000, maxLossPct: 15, preservationCash: 0 }).breach === "max_loss", "max loss halt");
assert(evaluateLossLimits({ equity: 70000, startingCash: 100000, maxLossPct: 50, preservationCash: 75000 }).breach === "preservation", "preservation cash halt");
assert(suggestedPositionSize({ cash: 100000, price: 500, maxQty: 100, maxNotional: 50000, riskPerTradePct: 1 }).qty === 2, "risk size 1% of 100k at 500 is 2");
const csvBars = parseStooqCsv("Date,Open,High,Low,Close,Volume\n2026-01-01,100,101,99,100,10\n2026-01-02,100,102,99,101,12\n");
assert(stooqBlockReason("<!DOCTYPE html><html>verify your browser", "text/html", 200) === "stooq_javascript_challenge", "Stooq JS challenge is fail-closed unknown");
assert(stooqBlockReason("Date,Open,High,Low,Close,Volume\n2026-01-01,1,1,1,1,1\n", "text/csv", 200) == null, "valid Stooq CSV is not blocked");
assert(csvBars.length === 2 && observedMarketStats(csvBars).label === "observed", "stooq csv observed");
assert(observedMarketStats([]).status === "insufficient_data", "empty bars unknown");
assert(MARKET_DATA_PROVIDER_DECISION.paidKeys === false, "no paid market-data keys");
assert(MARKET_DATA_PROVIDER_DECISION.additionalExpenses === false, "no additional market-data expenses");
assert(MARKET_DATA_PROVIDER_DECISION.tvStrategyUnchanged === true, "TV strategy stays locked");
assert(MARKET_DATA_PROVIDER_DECISION.whenStooqBlocked === "fail_closed_unknown", "blocked Stooq is Unknown");
assert(isAuthorizedStooqCsvUrl(STOOQ_SPY_DAILY_CSV) === true, "authorized Stooq CSV URL");
assert(isAuthorizedStooqCsvUrl("https://query1.finance.yahoo.com/v8/finance/chart/SPY") === false, "Yahoo unofficial URL rejected");
assert(
  stooqBlockReason("<!DOCTYPE html><html>verify your browser</html>", "text/html", 200) === "stooq_javascript_challenge",
  "JS challenge detected",
);
assert(parseStooqCsv("<!DOCTYPE html>\nDate,Open,High,Low,Close,Volume\n2026-01-01,1,1,1,1,1").length === 0, "HTML is not parsed as CSV");

clearCapitalMarketCacheForTests();
const challengeUrls = [];
setCapitalMarketFetchForTests(async (url) => {
  challengeUrls.push(url);
  return {
    ok: true,
    status: 200,
    contentType: "text/html",
    text: "<!DOCTYPE html><html><body>Just a moment... verify your browser</body></html>",
  };
});
const blocked = await fetchObservedSpyDaily();
assert(challengeUrls.length === 1 && challengeUrls[0] === STOOQ_SPY_DAILY_CSV, "challenge probe hits Stooq CSV only");
assert(blocked.status === "unknown" && blocked.dashboardLabel === "Unknown", "JS challenge fail-closed Unknown");
assert(blocked.blockReason === "stooq_javascript_challenge", "blockReason is stooq_javascript_challenge");
assert(blocked.bars.length === 0 && blocked.lastBarDate == null, "challenge does not invent prices");
assert(blocked.liveQuote === false && blocked.notLiveQuote === true, "challenge feed is not a live quote");
assert(classifyMarketBody("<!DOCTYPE html><html>", "text/html") === "html", "HTML body classified html");
assert(classifyMarketBody("Date,Open,High,Low,Close,Volume\n2026-01-01,1,1,1,1,1", "text/csv") === "csv", "CSV body classified csv");
assert(blocked.bodyKind === "html" && blocked.connectivityResolved === false, "HTML challenge stays unresolved Unknown");
assert(String(blocked.connectivityEvidence || "").includes("HTML"), "evidence records HTML not CSV");
assert(
  Array.isArray(blocked.alternativesTried) &&
    blocked.alternativesTried.some((row) => row.id === "fred_sp500_csv_no_key" && row.authorizedRuntime === false) &&
    blocked.alternativesTried.some((row) => row.id === "nasdaq_trader_listed_txt" && row.result === "symbols_only_no_prices"),
  "TOS-clean alternatives documented without becoming quote sources",
);
assert(
  MARKET_DATA_ALTERNATIVES_TRIED.every((row) => row.id !== "yahoo_unofficial") && MARKET_DATA_PROVIDER_DECISION.rejected.some((row) => row.id === "yahoo_unofficial"),
  "Yahoo unofficial remains rejected",
);
setCapitalMarketFetchForTests(null);
clearCapitalMarketCacheForTests();

const csvUrls = [];
setCapitalMarketFetchForTests(async (url) => {
  csvUrls.push(url);
  return {
    ok: true,
    status: 200,
    contentType: "text/csv",
    text: "Date,Open,High,Low,Close,Volume\n2026-01-01,400,401,399,400,1000\n2026-01-02,400,405,398,404,1100\n",
  };
});
setCapitalAuraChatForTests(async () => "AI: paper-only literacy note. Not a live quote.");
process.env.AURA_CAPITAL_AI_ANALYSIS = "true";
const ai = await generateAiMarketCommentary({ trend: "up", realizedVolPct: 12, lastClose: 404, sampleSize: 2 });
assert(ai.label === "ai_generated" && ai.text.includes("paper-only"), "AI commentary labeled ai_generated via mock @ifcdc/aura-ai");
process.env.AURA_CAPITAL_AI_ANALYSIS = "false";

const harvested = await harvestRejectedLessons();
const intelBefore = await getPaperIntelligenceSnapshot({ includeMarket: false });
assert(
  harvested >= 1 || (intelBefore.learning?.lessons || []).length >= 1,
  `rejected opportunities persisted as lessons (harvested=${harvested} stored=${(intelBefore.learning?.lessons || []).length})`,
);
const proposal = await createResearchProposal({ title: "widen breakout", proposal: "research only", actorEmail: "founder@ifcdc.org" });
assert(proposal.appliesToActiveStrategy === false && proposal.isolated === true, "proposal cannot apply to active strategy");
const reviewed = await reviewResearchProposal({ id: proposal.id, decision: "approve", actorEmail: "founder@ifcdc.org" });
assert(reviewed.ok && reviewed.appliesToActiveStrategy === false && reviewed.status === "approved_pending_code_change", "Founder approve does not mutate strategy");
assert((await reviewResearchProposal({ id: "missing", decision: "reject" })).ok === false, "missing proposal rejected");

const intelSnap = await getPaperIntelligenceSnapshot({ includeMarket: true });
assert(intelSnap.liveTrading.enabled === false && intelSnap.liveHardBlock === true, "intel snapshot live still blocked");
assert(intelSnap.strategyLocked === true, "intel snapshot strategy locked");
assert(intelSnap.activeStrategy === CAPITAL_STRATEGY, "intel snapshot uses locked strategy name");
assert(intelSnap.performance.outOfSample.status === "insufficient_data", "short history overfitting caution");
assert(csvUrls.every((u) => u === STOOQ_SPY_DAILY_CSV) && csvUrls.length >= 1, "snapshot market fetch is Stooq CSV only");
assert(intelSnap.market.label === "observed" && intelSnap.market.dashboardLabel === "Observed", "mocked CSV labeled Observed");
assert(intelSnap.market.liveQuote === false && intelSnap.market.notLiveQuote === true, "observed CSV is still not a live quote");
assert(intelSnap.market.bodyKind === "csv" && intelSnap.market.connectivityResolved === true, "mocked CSV is resolved Observed");
assert(intelSnap.market.providerDecision.yahooUnofficial === false, "Yahoo unofficial disabled");
assert(intelSnap.aiCommentary.via === "@ifcdc/aura-ai", "AI path is @ifcdc/aura-ai");
assert(intelSnap.notifyFlags.via === "@ifcdc/notifications", "notify via @ifcdc/notifications");

const zeroFillReport = {
  asOf: "2026-12-14T15:00:00.000Z",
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
    unrealized: null,
    fills: 0,
    dailyStatus: "insufficient_data",
    cumulativeStatus: "insufficient_data",
    trackRecordStatus: "insufficient_data",
  },
  signals: {
    accepted: 0,
    rejected: 1,
    total: 1,
    hmac: 1,
    historical: { count: 1, lastAt: "2026-12-14T01:11:34.105Z", lastStatus: "rejected_strategy_mismatch" },
    current: { count: 0, lastAt: null, lastStatus: null },
  },
  risk: {
    exposureQty: 0,
    exposureNotional: 0,
    preservationStatus: "intact",
    maxDrawdownPctObserved: null,
    maxDrawdownStatus: "insufficient_data",
  },
  connectivity: {
    marketData: { status: "unknown", label: "unknown", source: "stooq", note: "unknown this cycle — not a live brokerage quote" },
    tradingView: {
      historicalHmac: true,
      currentHmac: false,
      postCorrectionDelivery: false,
      note: "historical HMAC is recorded; current TradingView delivery after the Founder JSON correction is pending",
    },
  },
};
const zeroMsg = formatDailyPaperReport(zeroFillReport);
assert(zeroMsg.includes("Starting capital: $100,000.00"), "daily report names starting capital in USD");
assert(zeroMsg.includes("Current portfolio value: $100,000.00"), "daily report names current portfolio value");
assert(zeroMsg.includes("Available cash: $100,000.00"), "daily report names available cash");
assert(zeroMsg.includes("Open positions: none"), "daily report names open positions");
assert(zeroMsg.includes("Daily P&L:") && zeroMsg.includes("$0.00"), "0 fills is honest $0 daily P&L");
assert(zeroMsg.includes("Cumulative P&L:") && zeroMsg.includes("insufficient data — 0 paper fills"), "0 fills is insufficient_data not a track record");
assert(zeroMsg.includes("Accepted (paper filled): 0"), "daily report accepted signals");
assert(zeroMsg.includes("Rejected: 1"), "daily report rejected signals");
assert(zeroMsg.includes("Realized gains/losses: $0.00"), "daily report realized");
assert(/Unrealized gains\/losses: insufficient data/.test(zeroMsg), "unrealized is insufficient_data when unmarked");
assert(zeroMsg.includes("Capital preservation: intact"), "daily report preservation status");
assert(zeroMsg.includes("Market data: unknown"), "daily report market-data connectivity");
assert(zeroMsg.includes("TradingView:"), "daily report TradingView connectivity");
assert(zeroMsg.includes("Historical HMAC activity:"), "daily report historical signal activity");
assert(zeroMsg.includes("Current signal activity"), "daily report current signal activity");
assert(!/AURA_CAPITAL_[A-Z0-9_]+/.test(zeroMsg), "daily report must not leak raw environment variable names");
assert(zeroMsg.includes("Founder-only") && zeroMsg.includes("Live brokerage remains disabled"), "daily report is founder-only paper with live disabled");
assert(zeroMsg.includes("not a certified performance track record"), "zero-fill copy refuses fabricated track record");

const liveReport = await buildDailyPaperReport({ includeMarket: true });
const liveMsg = formatDailyPaperReport(liveReport);
const liveAnalytics = await getCapitalAnalytics();
assert(liveReport.audience === "founder_only" && liveReport.liveTrading === "disabled", "built report is founder-only paper");
assert(liveReport.mixesNonprofitFunds === false, "daily report keeps nonprofit segregation");
assert(liveReport.pnl.fills === Number(liveAnalytics.fills ?? 0), "report fills match paper ledger");
assert(Math.abs(liveReport.pnl.realized - Number(liveAnalytics.realizedPnl ?? 0)) < 1e-9, "report realized P&L matches ledger");
assert(Math.abs(liveReport.capital.availableCash - Number(liveAnalytics.cash ?? 0)) < 1e-9, "report cash matches ledger");
if (liveReport.pnl.fills === 0) {
  assert(liveReport.pnl.daily === 0 && liveReport.pnl.cumulative === 0, "zero fills cannot invent P&L");
  assert(liveReport.pnl.dailyStatus === "insufficient_data" && liveReport.pnl.cumulativeStatus === "insufficient_data", "zero fills are insufficient_data");
} else {
  assert(liveReport.pnl.cumulativeStatus === "ok", "nonzero fills report ledger cumulative P&L");
  assert(liveReport.pnl.trackRecordStatus === "insufficient_data" || liveAnalytics.fills >= 20, "do not fabricate a long track record");
}
assert(!/AURA_CAPITAL_[A-Z0-9_]+/.test(liveMsg), "ledger-backed daily message has no raw env var names");
const fromHelper = await dailySummaryMessage();
assert(fromHelper.includes("Starting capital:") && fromHelper.includes("@ifcdc/notifications"), "dailySummaryMessage uses professional payload");
assert(fromHelper.includes("Historical HMAC activity:"), "dailySummaryMessage includes historical vs current signals");
const snap2 = await getCommandCenterSnapshot("https://ifcdc.org");
assert(snap2.intelligence && snap2.intelligence.strategyLocked === true, "Command Center includes intelligence (no second dashboard)");
assert(snap2.liveTrading.enabled === false, "command center live still disabled");
assert(snap2.intelligence.market.label === "observed" || snap2.intelligence.market.label === "unknown", "intel market data-source labeled");
assert(snap2.intelligence.aiCommentary.label === "ai_generated" || snap2.intelligence.aiCommentary.status === "disabled" || snap2.intelligence.aiCommentary.label === "unknown", "AI commentary labeled not invented as live");
setCapitalWorkerProbeForTests({
  skip: false,
  fetch: async (_url, init) => ({ status: init?.method === "POST" ? 403 : 405 }),
});
startCapitalSignalMonitor();
const snapConn = await getCommandCenterSnapshot("https://ifcdc.org");
const liveConn = Object.fromEntries(snapConn.operationalConnectivity.indicators.map((i) => [i.id, i]));
assert(liveConn.worker_get_405.tone === "verified" && liveConn.worker_get_405.detail.includes("405"), "Worker GET 405 greens only on 405");
assert(liveConn.worker_unauthorized_post_403.tone === "verified", "unauthorized POST 403 greens only on 403");
assert(liveConn.monitor_running.tone === "verified", "monitor running greens when in-process timer is active");
assert(liveConn.live_brokerage.tone !== "verified", "brokerage stays blocked");
assert(liveConn.financial_intelligence.tone === "verified", "intelligence greens when snapshot engine is present");
assert(liveConn.paper_cert.tone === "pending", "paper cert stays withheld");
assert(snapConn.operationalConnectivity.lanes.liveMarketConnectivity.lane === "market", "market lane is not paper");
assert(snapConn.operationalConnectivity.lanes.activePaperTrading.lane === "paper", "paper lane is not brokerage");
assert(snapConn.operationalConnectivity.lanes.realMoneyBrokerage.tone === "blocked", "brokerage lane blocked after worker probe");
setCapitalWorkerProbeForTests({
  skip: false,
  fetch: async () => ({ status: 200 }),
});
const snapBadWorker = await getCommandCenterSnapshot("https://ifcdc.org");
const badWorker = snapBadWorker.operationalConnectivity.indicators.find((i) => i.id === "worker_get_405");
assert(badWorker.tone === "pending", "Worker GET 200 is not green");
stopCapitalSignalMonitor();
setCapitalWorkerProbeForTests(null);
process.env.AURA_CAPITAL_SKIP_WORKER_PROBE = "1";
setCapitalMarketFetchForTests(null);
setCapitalAuraChatForTests(null);

const {
  REGULATED_BROKER_TABLE,
  readSandboxBrokerCredentials,
  probeBrokerSandbox,
  probeAlpacaPaperTlsVerifyOn,
  tlsVerificationDisabled,
  probeAlpacaPaperConnectivity,
  runAlpacaPaperLongOnlyRoundTrip,
  FOUNDER_VERIFIED_ALPACA_PAPER,
  placeAlpacaPaperOrder,
  evaluatePaperSandboxOrderGate,
  setPaperBrokerFetchForTests,
  clearPaperBrokerProbeCache,
  executeLiveBrokerOrder,
  isForbiddenLiveBrokerBase,
  ALPACA_LIVE_API_BASE,
  ALPACA_DATA_API_BASE,
} = await import("../server/hq/auraCapitalBrokerage.ts");
const {
  evaluateLiveExecutionGate,
  executeLivePathOrThrow,
  applyPaperFillSimulation,
  setPaperFillSimulationForTests,
  setSandboxFetchForTests,
  founderInvestmentLimits,
  evaluateDailyLossLimit,
  evaluateMaxInvestment,
  marketDataIsStale,
  getLiveReadinessSnapshot,
  CAPITAL_LIVE_READINESS_LEDGER_NAMESPACE,
} = await import("../server/hq/auraCapitalLiveReadiness.ts");

assert(tlsVerificationDisabled() === false, "tests must not disable TLS verification");
const tlsMock = await probeAlpacaPaperTlsVerifyOn({
  fetchImpl: async (url) => {
    assert(String(url).startsWith("https://paper-api.alpaca.markets"), "tls probe paper-api only");
    return { ok: false, status: 401, json: { message: "unauthorized." } };
  },
});
assert(tlsMock.ok && tlsMock.tlsVerified && tlsMock.unauthStatus === 401, "unauth 401 proves TLS verify-on");
assert(REGULATED_BROKER_TABLE.some((b) => b.id === "alpaca" && b.sandboxAvailability === "official_paper_api"), "Alpaca official paper API listed");
assert(REGULATED_BROKER_TABLE.every((b) => b.productionOrdersAllowedInThisBuild === false), "no broker allows production orders in this build");
assert(REGULATED_BROKER_TABLE.find((b) => b.id === "schwab")?.sandboxAvailability === "platform_only_no_order_api", "Schwab paperMoney is not an order API");
assert(isForbiddenLiveBrokerBase(ALPACA_LIVE_API_BASE) === true, "Alpaca live API base is forbidden");
assert(readSandboxBrokerCredentials().reason === "sandbox_credentials_unset", "sandbox keys unset fail-closed");
const unsetProbe = await probeBrokerSandbox();
assert(unsetProbe.ok === false && unsetProbe.calledNetwork === false && unsetProbe.productionCalled === false, "no sandbox keys → no network, no production");
setSandboxFetchForTests(async (url) => {
  assert(!isForbiddenLiveBrokerBase(url), "mock sandbox fetch must not target live Alpaca");
  return { ok: true, status: 200, json: { status: "ACTIVE" } };
});
process.env.AURA_CAPITAL_BROKER_SANDBOX_KEY = "paper-key";
process.env.AURA_CAPITAL_BROKER_SANDBOX_SECRET = "paper-secret";
const mocked = await probeBrokerSandbox({
  fetchImpl: async (url) => {
    assert(String(url).startsWith("https://paper-api.alpaca.markets"), `sandbox URL ${url}`);
    return { ok: true, status: 200, json: { status: "ACTIVE" } };
  },
});
assert(mocked.ok && mocked.calledNetwork && mocked.accountStatus === "ACTIVE", "injected sandbox fetch can probe paper account");
clearPaperBrokerProbeCache();
const mockFetch = async (url, init) => {
  assert(!isForbiddenLiveBrokerBase(url), "mock must not target live Alpaca");
  const u = String(url);
  if (u.includes("/v2/account") && !u.includes("orders")) {
    return { ok: true, status: 200, json: { status: "ACTIVE", cash: "100000", buying_power: "200000", equity: "100000", last_equity: "100000", account_number: "PA12345678", pattern_day_trader: false, trading_blocked: false, shorting_enabled: false } };
  }
  if (u.includes("/v2/positions")) return { ok: true, status: 200, json: [] };
  if (u.includes("/v2/clock")) return { ok: true, status: 200, json: { is_open: true, timestamp: new Date().toISOString() } };
  if (u.startsWith(ALPACA_DATA_API_BASE) && u.includes("/SPY/snapshot")) {
    return { ok: true, status: 200, json: { latestTrade: { p: 601.25, t: new Date().toISOString() } } };
  }
  if (u.includes("/v2/orders") && init?.method === "POST") {
    const body = JSON.parse(init.body || "{}");
    if (body.client_order_id === "dup-1") return { ok: false, status: 422, json: { message: "duplicate client_order_id" } };
    return { ok: true, status: 200, json: { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", status: "filled", filled_qty: "1", client_order_id: body.client_order_id } };
  }
  if (u.includes("/v2/orders") && init?.method === "DELETE") return { ok: true, status: 204, json: {} };
  if (u.includes("/v2/orders")) return { ok: true, status: 200, json: [] };
  return { ok: false, status: 404, json: { error: "unexpected mock url" } };
};
setPaperBrokerFetchForTests(mockFetch);
const prevSkip = process.env.AURA_CAPITAL_SKIP_BROKER_PROBE;
process.env.AURA_CAPITAL_SKIP_BROKER_PROBE = "";
clearPaperBrokerProbeCache();
const paperConn = await probeAlpacaPaperConnectivity({ fetchImpl: mockFetch, useCache: false });
assert(paperConn.authOk && paperConn.cash === 100000 && paperConn.buyingPower === 200000, `paper account numbers cash=${paperConn.cash} bp=${paperConn.buyingPower}`);
assert(paperConn.spyOk && paperConn.spyLast === 601.25 && paperConn.spyFeed === "iex", "paper IEX SPY last");
assert(paperConn.accountNumberLast4 === "…5678", "account number last4 only");
assert(paperConn.productionCalled === false, "paper probe never sets productionCalled");
const buyMock = await placeAlpacaPaperOrder({ fetchImpl: mockFetch, side: "buy", qty: 1, clientOrderId: "buy-1" });
assert(buyMock.ok && buyMock.orderIdLast4 === "…eeee", "paper buy last4 only");
const dupMock = await placeAlpacaPaperOrder({ fetchImpl: mockFetch, side: "buy", qty: 1, clientOrderId: "dup-1" });
assert(dupMock.ok === false, "duplicate client_order_id rejected");
assert(evaluatePaperSandboxOrderGate({ qty: 1, estimatedPrice: 601.25, maxPositionQty: 2, maxNotional: 50000 }).ok === true, "paper order gate allows 1 SPY");
assert(evaluatePaperSandboxOrderGate({ qty: 1, estimatedPrice: 601.25, maxPositionQty: 2, maxNotional: 50000, emergencyShutdown: true }).ok === false, "emergency shutdown blocks paper sandbox orders");
assert(evaluatePaperSandboxOrderGate({ qty: 1, estimatedPrice: null, maxPositionQty: 2, maxNotional: 50000 }).ok === false, "stale price blocks paper sandbox orders");
const snapPaper = await getCommandCenterSnapshot("https://ifcdc.org");
const paperInd = Object.fromEntries(snapPaper.operationalConnectivity.indicators.map((i) => [i.id, i]));
assert(paperInd.alpaca_paper_auth.tone === "verified", "CC Alpaca paper auth greens only on current mock probe");
assert(paperInd.alpaca_paper_account.tone === "verified", "CC Alpaca paper balances green on current numbers");
assert(
  paperInd.alpaca_paper_market_data.tone === "verified",
  `CC Alpaca paper IEX green on current SPY (${paperInd.alpaca_paper_market_data.detail})`,
);
assert(paperInd.alpaca_paper_hmac_routing.tone === "pending", "CC HMAC→Alpaca routing stays pending without HMAC Alpaca fills");
assert(paperInd.live_brokerage.tone === "blocked", "live brokerage stays blocked while paper Alpaca is verified");
assert(snapPaper.liveReadiness.paperBroker.authOk === true, "liveReadiness paperBroker current");
assert(snapPaper.liveReadiness.founderVerifiedPaper.thisAgentObserved === false, "Founder-verified is not this-process");
assert(FOUNDER_VERIFIED_ALPACA_PAPER.cash === 100000 && FOUNDER_VERIFIED_ALPACA_PAPER.spyLast === 703.03, "Founder-verified numbers recorded");
assert(FOUNDER_VERIFIED_ALPACA_PAPER.roundTrip.reason === "paper_round_trip_filled", "Founder-verified round-trip recorded");
assert(FOUNDER_VERIFIED_ALPACA_PAPER.roundTrip.autonomousTvStrategy === false, "round-trip is not TV HMAC");
assert(snapPaper.liveReadiness.paperRouting.liveBrokerage === "blocked", "paperRouting live_brokerage blocked");
assert(snapPaper.liveReadiness.paperRouting.founderVerifiedExternalIsNotThisProcess === true, "Founder-verified not this process");

{
  const { isAlpacaPaperHmacRoutingEnabled, alpacaPaperClientOrderId } = await import("../server/hq/auraCapitalAlpacaPaperRouting.ts");
  assert(isAlpacaPaperHmacRoutingEnabled() === false, "HMAC→Alpaca routing defaults false even with sandbox keys");
  process.env.AURA_CAPITAL_ALPACA_PAPER_ROUTING = "true";
  await setEmergencyShutdown({ shutdown: false, reason: "resume isolated hmac-alpaca routing test" });
  const prevMaxQty = process.env.AURA_CAPITAL_MAX_POSITION_QTY;
  const prevDaily = process.env.AURA_CAPITAL_MAX_DAILY_TRADES;
  process.env.AURA_CAPITAL_MAX_POSITION_QTY = "100";
  process.env.AURA_CAPITAL_MAX_DAILY_TRADES = "100";
  assert(isAlpacaPaperHmacRoutingEnabled() === true, "HMAC→Alpaca routing on only with explicit Founder flag");
  const hmacOrders = new Map();
  let hmacPos = 0;
  let hmacPosts = 0;
  let hmacDeletes = 0;
  let lastPostedQty = 0;
  let spyTradeAt = () => new Date().toISOString();
  let accountOk = true;
  let forcePartial = false;
  let holdUnfilled = false;
  const hmacSig = (over = {}) => ({
    strategy: CAPITAL_STRATEGY,
    ticker: CAPITAL_SYMBOL,
    exchange: "NYSE",
    interval: CAPITAL_TIMEFRAME,
    action: "buy",
    qty: 1,
    price: 601.25,
    priceSource: "order_price",
    timeIso: new Date().toISOString(),
    orderId: "hmac-alpaca-1",
    deliveryKey: "hmac-alpaca-1",
    orderIdentityKey: "hmac-alpaca-1",
    dedupeKey: "hmac-alpaca-1",
    authMethod: "hmac",
    ...over,
  });
  const hmacFetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/v2/account") && !u.includes("orders")) {
      if (!accountOk) return { ok: false, status: 500, json: { message: "disconnect" } };
      return { ok: true, status: 200, json: { status: "ACTIVE", cash: "100000", buying_power: "200000", equity: "100000", account_number: "PA12345678", trading_blocked: false } };
    }
    if (u.includes("/v2/positions/SPY")) {
      return hmacPos > 0 ? { ok: true, status: 200, json: { qty: String(hmacPos) } } : { ok: false, status: 404, json: {} };
    }
    if (u.includes("/v2/positions")) return { ok: true, status: 200, json: hmacPos ? [{ symbol: "SPY", qty: String(hmacPos) }] : [] };
    if (u.includes("/v2/clock")) return { ok: true, status: 200, json: { is_open: true, timestamp: new Date().toISOString() } };
    if (u.startsWith(ALPACA_DATA_API_BASE)) {
      return { ok: true, status: 200, json: { latestTrade: { p: 601.25, t: spyTradeAt() } } };
    }
    if (u.includes("/v2/orders") && init?.method === "POST") {
      hmacPosts += 1;
      const body = JSON.parse(init.body || "{}");
      lastPostedQty = Number(body.qty);
      if (hmacOrders.has(body.client_order_id)) return { ok: false, status: 409, json: { message: "duplicate client_order_id" } };
      const filledQty = holdUnfilled ? "0" : forcePartial ? "1" : String(body.qty);
      hmacOrders.set(body.client_order_id, {
        id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        status: holdUnfilled ? "new" : forcePartial ? "partially_filled" : "filled",
        filled_qty: filledQty,
        filled_avg_price: holdUnfilled ? "0" : "601.25",
        side: body.side,
        client_order_id: body.client_order_id,
      });
      if (!holdUnfilled) {
        if (body.side === "buy") hmacPos += Number(filledQty);
        if (body.side === "sell") hmacPos = Math.max(0, hmacPos - Number(filledQty));
      }
      return { ok: true, status: 200, json: hmacOrders.get(body.client_order_id) };
    }
    if (u.includes("/v2/orders") && init?.method === "DELETE") {
      hmacDeletes += 1;
      const id = u.includes("client_order_id=") ? new URL(u).searchParams.get("client_order_id") : null;
      if (id && hmacOrders.has(id)) hmacOrders.get(id).status = "canceled";
      return { ok: true, status: 204, json: {} };
    }
    if (u.includes("orders:by_client_order_id")) {
      const id = new URL(u).searchParams.get("client_order_id");
      const row = hmacOrders.get(id);
      return row ? { ok: true, status: 200, json: row } : { ok: false, status: 404, json: {} };
    }
    if (u.includes("/v2/orders") && u.includes("status=open")) {
      return {
        ok: true,
        status: 200,
        json: [...hmacOrders.values()].filter((row) => row.status === "new" || row.status === "accepted" || row.status === "partially_filled"),
      };
    }
    return { ok: false, status: 404, json: {} };
  };
  setPaperBrokerFetchForTests(hmacFetch);
  const unsigned = await executePaperOrder(hmacSig({ authMethod: "none", orderId: "no-hmac", deliveryKey: "no-hmac", orderIdentityKey: "no-hmac", dedupeKey: "no-hmac" }), randomUUID());
  assert(unsigned.filled === false && unsigned.reason === "hmac_required_for_alpaca_paper", `unsigned recovered path cannot hit Alpaca (${unsigned.reason})`);
  assert(hmacPosts === 0, "no Alpaca POST without HMAC");
  spyTradeAt = () => "2020-01-01T00:00:00.000Z";
  const stale = await executePaperOrder(hmacSig({ orderId: "stale", deliveryKey: "stale", orderIdentityKey: "stale", dedupeKey: "stale" }), randomUUID());
  assert(stale.filled === false && stale.reason === "stale_or_unknown_market_data", `stale IEX fail-closed (${stale.reason})`);
  assert(hmacPosts === 0, "no Alpaca POST on stale market");
  spyTradeAt = () => new Date().toISOString();
  accountOk = false;
  const disconnected = await executePaperOrder(hmacSig({ orderId: "disc", deliveryKey: "disc", orderIdentityKey: "disc", dedupeKey: "disc" }), randomUUID());
  assert(disconnected.filled === false && disconnected.reason === "connectivity_failure", `disconnect fail-closed (${disconnected.reason})`);
  assert(hmacPosts === 0, "no Alpaca POST on disconnect");
  accountOk = true;
  const hmacBuyId = randomUUID();
  const hmacBuy = await executePaperOrder(hmacSig(), hmacBuyId);
  assert(hmacBuy.filled === true && hmacBuy.reason === "alpaca_paper_fill", `HMAC→Alpaca buy filled (${hmacBuy.reason})`);
  const postsAfterBuy = hmacPosts;
  const hmacDup = await executePaperOrder(hmacSig(), hmacBuyId);
  assert(hmacDup.filled === true && hmacDup.reason === "paper_fill_idempotent", "HMAC→Alpaca duplicate signal_id is sqlite+client idempotent");
  assert(hmacPosts === postsAfterBuy, "idempotent fill does not POST a second Alpaca order");
  const concId = randomUUID();
  const postsBeforeConc = hmacPosts;
  const [concX, concY] = await Promise.all([
    executePaperOrder(hmacSig({ orderId: "conc-x", deliveryKey: "conc-x", orderIdentityKey: "conc-x", dedupeKey: "conc-x" }), concId),
    executePaperOrder(hmacSig({ orderId: "conc-y", deliveryKey: "conc-y", orderIdentityKey: "conc-y", dedupeKey: "conc-y" }), concId),
  ]);
  const concFilled = [concX, concY].filter((r) => r.reason === "alpaca_paper_fill" || r.reason === "paper_fill_idempotent");
  assert(concFilled.length === 2, `concurrent same-signal duplicate protection (${concX.reason}/${concY.reason})`);
  assert(hmacPosts === postsBeforeConc + 1, `concurrent signals POST once (${hmacPosts - postsBeforeConc})`);
  hmacPos = 1;
  const sellOver = await executePaperOrder(
    hmacSig({ action: "close", qty: 99, orderId: "sell-cap", deliveryKey: "sell-cap", orderIdentityKey: "sell-cap", dedupeKey: "sell-cap" }),
    randomUUID(),
  );
  assert(sellOver.filled === true, `sell against Alpaca available (${sellOver.reason})`);
  assert(lastPostedQty === 1, `sell qty capped to Alpaca available 1 not HQ ledger 99 (posted ${lastPostedQty})`);
  forcePartial = true;
  const partialId = randomUUID();
  const partial = await executePaperOrder(hmacSig({ qty: 2, orderId: "partial", deliveryKey: "partial", orderIdentityKey: "partial", dedupeKey: "partial" }), partialId);
  assert(partial.filled === true && partial.reason === "alpaca_paper_partial_fill" && partial.executedQty === 1, `partial-fill recovery (${partial.reason} qty=${partial.executedQty})`);
  const partialAgain = await executePaperOrder(hmacSig({ qty: 2, orderId: "partial", deliveryKey: "partial", orderIdentityKey: "partial", dedupeKey: "partial" }), partialId);
  assert(partialAgain.reason === "paper_fill_idempotent", "restart recovery does not double-fill partial");
  forcePartial = false;
  holdUnfilled = true;
  const pendingId = randomUUID();
  const pending = await executePaperOrder(
    hmacSig({ orderId: "pending-open", deliveryKey: "pending-open", orderIdentityKey: "pending-open", dedupeKey: "pending-open" }),
    pendingId,
  );
  assert(pending.filled === false && pending.reason === "alpaca_paper_pending", `outstanding order stays pending (${pending.reason})`);
  await setEmergencyShutdown({ shutdown: true, reason: "hmac routing shutdown drill" });
  assert(hmacDeletes >= 1, `emergency shutdown cancels outstanding Alpaca paper orders (deletes=${hmacDeletes})`);
  holdUnfilled = false;
  const hmacShut = await executePaperOrder(hmacSig({ orderId: "hmac-alpaca-shut", deliveryKey: "hmac-alpaca-shut", orderIdentityKey: "hmac-alpaca-shut", dedupeKey: "hmac-alpaca-shut" }), randomUUID());
  assert(hmacShut.filled === false && hmacShut.reason === "emergency_shutdown", "emergency shutdown blocks HMAC→Alpaca");
  await setEmergencyShutdown({ shutdown: false, reason: "resume after hmac routing shutdown drill" });
  process.env.AURA_CAPITAL_ALPACA_PAPER_ROUTING = "false";
  process.env.AURA_CAPITAL_MAX_POSITION_QTY = prevMaxQty;
  process.env.AURA_CAPITAL_MAX_DAILY_TRADES = prevDaily;
  assert(alpacaPaperClientOrderId(hmacBuyId).startsWith("tv-"), "Alpaca client_order_id is tv-prefixed");
  setPaperBrokerFetchForTests(mockFetch);
}

const seenClients = new Set();
let spyQty = 0;
const roundFetch = async (url, init) => {
  assert(!isForbiddenLiveBrokerBase(url), "roundtrip mock not live");
  const u = String(url);
  if (u.includes("/v2/account") && !u.includes("orders")) {
    return { ok: true, status: 200, json: { status: "ACTIVE", cash: spyQty ? "99296.97" : "100000", buying_power: spyQty ? "198593.94" : "200000", equity: "100000", account_number: "PA12345678" } };
  }
  if (u.includes("/v2/positions/SPY")) {
    return spyQty > 0
      ? { ok: true, status: 200, json: { symbol: "SPY", qty: String(spyQty) } }
      : { ok: false, status: 404, json: { message: "position does not exist" } };
  }
  if (u.includes("/v2/positions")) return { ok: true, status: 200, json: spyQty ? [{ symbol: "SPY", qty: String(spyQty) }] : [] };
  if (u.includes("/v2/clock")) return { ok: true, status: 200, json: { is_open: true, timestamp: new Date().toISOString() } };
  if (u.startsWith(ALPACA_DATA_API_BASE)) {
    return { ok: true, status: 200, json: { latestTrade: { p: 703.03, t: new Date().toISOString() } } };
  }
  if (u.includes("/v2/orders") && init?.method === "POST") {
    const body = JSON.parse(init.body || "{}");
    if (seenClients.has(body.client_order_id)) return { ok: false, status: 422, json: { message: "duplicate client_order_id" } };
    seenClients.add(body.client_order_id);
    if (body.side === "buy") spyQty += Number(body.qty);
    if (body.side === "sell") spyQty = Math.max(0, spyQty - Number(body.qty));
    return { ok: true, status: 200, json: { id: "11111111-2222-3333-4444-555555555555", status: "filled", filled_qty: body.qty, filled_avg_price: "703.03", client_order_id: body.client_order_id, side: body.side } };
  }
  if (u.includes("by_client_order_id")) {
    return { ok: true, status: 200, json: { id: "11111111-2222-3333-4444-555555555555", status: "filled", filled_qty: "1", filled_avg_price: "703.03" } };
  }
  if (u.includes("/v2/orders") && init?.method === "DELETE") return { ok: true, status: 204, json: {} };
  if (u.includes("/v2/orders")) return { ok: true, status: 200, json: [] };
  return { ok: false, status: 404, json: {} };
};
const rt = await runAlpacaPaperLongOnlyRoundTrip({
  fetchImpl: roundFetch,
  timeoutMs: 50,
  pollMs: 1,
  sleep: async () => {},
});
assert(rt.ok && rt.buy.fill.filled && rt.sell.fill.filled, `fill-then-sell ${rt.reason}`);
assert(rt.duplicate.ok === false, "duplicate client_order_id rejected in roundtrip");
assert(rt.sellBlockedShort === false, "sell after confirmed long");
assert(rt.reconAfterBuy.positionCount === 1, "recon after buy has SPY");
assert(rt.reconAfterSell.positionCount === 0, "recon after sell flat");

const noLongFetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/v2/account") && !u.includes("orders")) {
    return { ok: true, status: 200, json: { status: "ACTIVE", cash: "100000", buying_power: "200000", equity: "100000" } };
  }
  if (u.includes("/v2/positions")) return { ok: false, status: 404, json: {} };
  if (u.includes("/v2/clock")) return { ok: true, status: 200, json: { is_open: true } };
  if (u.startsWith(ALPACA_DATA_API_BASE)) return { ok: true, status: 200, json: { latestTrade: { p: 703.03, t: new Date().toISOString() } } };
  if (u.includes("/v2/orders") && init?.method === "POST") {
    const body = JSON.parse(init.body || "{}");
    if (body.side === "sell") throw new Error("sell submitted without long");
    if (String(body.client_order_id).includes("sell")) throw new Error("sell client posted");
    return { ok: true, status: 200, json: { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee1", status: "filled", filled_qty: "1", filled_avg_price: "703.03", client_order_id: body.client_order_id } };
  }
  if (u.includes("by_client_order_id")) {
    return { ok: true, status: 200, json: { status: "filled", filled_qty: "1", filled_avg_price: "703.03", id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee1" } };
  }
  if (u.includes("/v2/orders")) return { ok: true, status: 200, json: [] };
  return { ok: false, status: 404, json: {} };
};
const shortBlocked = await runAlpacaPaperLongOnlyRoundTrip({ fetchImpl: noLongFetch, timeoutMs: 20, pollMs: 1, sleep: async () => {} });
assert(shortBlocked.sellBlockedShort && shortBlocked.sell == null, "sell not submitted without long position");
assert(snapPaper.liveTrading.hardBlock === true, "hard-block remains during paper Alpaca probe");
process.env.AURA_CAPITAL_SKIP_BROKER_PROBE = prevSkip || "1";
delete process.env.AURA_CAPITAL_BROKER_SANDBOX_KEY;
delete process.env.AURA_CAPITAL_BROKER_SANDBOX_SECRET;
setSandboxFetchForTests(null);
setPaperBrokerFetchForTests(null);
clearPaperBrokerProbeCache();
process.env.APCA_API_BASE_URL = ALPACA_LIVE_API_BASE;
process.env.APCA_API_KEY_ID = "live-looking";
process.env.APCA_API_SECRET_KEY = "live-looking-secret";
assert(readSandboxBrokerCredentials().reason === "production_broker_base_refused", "production Alpaca base refused even with keys");
delete process.env.APCA_API_BASE_URL;
delete process.env.APCA_API_KEY_ID;
delete process.env.APCA_API_SECRET_KEY;

let liveThrew = false;
try {
  executeLiveBrokerOrder({ symbol: "SPY", qty: 1 });
} catch (e) {
  liveThrew = String(e?.message || e) === "live_brokerage_hard_blocked";
}
assert(liveThrew, "LIVE brokerage execute throws hard-block");
let livePathThrew = false;
try {
  executeLivePathOrThrow();
} catch (e) {
  livePathThrew = String(e?.message || e) === "live_brokerage_hard_blocked";
}
assert(livePathThrew, "LIVE readiness path throws hard-block");
const gate = evaluateLiveExecutionGate({
  marketStatus: "ok",
  marketLastBarDate: "2026-12-13",
  marketProbedAt: new Date().toISOString(),
  connectivityOk: true,
  dailyRealizedPnl: 0,
  deployedNotional: 0,
});
assert(gate.allowed === false && gate.hardBlock === true && gate.reasons.includes("LIVE_TRADING_HARD_BLOCK"), "live gate never allows");
assert(evaluateDailyLossLimit({ dailyRealizedPnl: 0, maxDailyLoss: 0 }).reason === "daily_loss_limit_fail_closed", "live daily loss default 0 fail-closed");
assert(evaluateMaxInvestment({ deployedNotional: 1, maxInvestment: 0 }).reason === "max_investment_fail_closed", "live max investment default 0 fail-closed");
assert(marketDataIsStale({ lastBarDate: null, probedAt: null, status: "unknown" }) === true, "unknown market is stale/fail-closed");
assert(founderInvestmentLimits().livePathFailClosed === true, "live path limits fail-closed");

process.env.AURA_CAPITAL_MAX_DAILY_TRADES = "100";
process.env.AURA_CAPITAL_MAX_POSITION_QTY = "20";
process.env.AURA_CAPITAL_WEBHOOK_RATE_LIMIT = "500";
assert(applyPaperFillSimulation(2).filled === true, "default paper sim is full");
setPaperFillSimulationForTests("reject");
assert(applyPaperFillSimulation(2).filled === false && applyPaperFillSimulation(2).reason === "simulated_reject", "paper sim reject");
await closeTestDbs();
const fillSimDir = path.join(tmp, "fill-sim");
fs.mkdirSync(fillSimDir, { recursive: true });
copySqliteWithSidecars(completePaper, path.join(fillSimDir, CAPITAL_DB_FILENAME));
copySqliteWithSidecars(completeShutdown, path.join(fillSimDir, CAPITAL_SHUTDOWN_FILENAME));
process.env.IFCDC_DATA_DIR = fillSimDir;
await recoverCapitalEngineOnBoot();
await setEmergencyShutdown({ shutdown: false, reason: "resume isolated fill-sim fixture" });
const simReject = await executePaperOrder(
  {
    strategy: CAPITAL_STRATEGY,
    ticker: CAPITAL_SYMBOL,
    exchange: "NYSE",
    interval: CAPITAL_TIMEFRAME,
    action: "buy",
    qty: 1,
    price: 430,
    priceSource: "order_price",
    timeIso: new Date().toISOString(),
    orderId: "sim-reject-1",
    deliveryKey: "sim-reject-1",
    orderIdentityKey: "sim-reject-1",
    dedupeKey: "sim-reject-1",
  },
  randomUUID(),
);
assert(simReject.filled === false && simReject.reason === "simulated_reject", `paper simulated reject (${simReject.reason})`);
setPaperFillSimulationForTests("partial");
const simPartial = await executePaperOrder(
  {
    strategy: CAPITAL_STRATEGY,
    ticker: CAPITAL_SYMBOL,
    exchange: "NYSE",
    interval: CAPITAL_TIMEFRAME,
    action: "buy",
    qty: 2,
    price: 431,
    priceSource: "order_price",
    timeIso: new Date().toISOString(),
    orderId: "sim-partial-1",
    deliveryKey: "sim-partial-1",
    orderIdentityKey: "sim-partial-1",
    dedupeKey: "sim-partial-1",
  },
  randomUUID(),
);
assert(
  simPartial.filled === true && simPartial.reason === "paper_partial_fill" && simPartial.executedQty === 1,
  `paper partial fill executedQty=${simPartial.executedQty} reason=${simPartial.reason}`,
);
setPaperFillSimulationForTests(null);
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
await closeTestDbs();

const emptyDaily = formatDailyPaperReport({
  asOf: "2026-12-14T00:00:00.000Z",
  audience: "founder_only",
  mode: "paper",
  liveTrading: "disabled",
  mixesNonprofitFunds: false,
  capital: { startingCapital: 100000, currentPortfolioValue: 100000, availableCash: 100000, openPositionQty: 0, openPositionNotional: 0 },
  pnl: {
    daily: 0,
    cumulative: 0,
    realized: 0,
    unrealized: null,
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
  connectivity: { marketData: { status: "unknown", label: "unknown", note: "unknown this cycle" } },
});
assert(emptyDaily.includes("$0.00") && emptyDaily.includes("insufficient data — 0 paper fills"), "daily report $0 insufficient_data with no fills");
const builtDaily = await buildDailyPaperReport({ includeMarket: false });
assert(builtDaily.liveTrading === "disabled" && builtDaily.mixesNonprofitFunds === false, "built daily report live disabled, personal ledger");
assert(BUFFETT_SOURCED_VERIFIED_QUOTES.every((q) => q.label === "buffett_sourced_verified" && q.url.includes("berkshirehathaway.com")), "Buffett quotes cited public Berkshire letters");
assert(stooqBlockReason("<html>Just a moment", "text/html", 200) === "stooq_javascript_challenge", "Just a moment JS challenge fail-closed");

const snapLr = await getCommandCenterSnapshot("https://ifcdc.org");
assert(snapLr.liveTrading.enabled === false && snapLr.liveTrading.hardBlock === true, "command center live still disabled after readiness");
assert(LIVE_TRADING_HARD_BLOCK === true, "LIVE_TRADING_HARD_BLOCK not removed");
assert(snapLr.liveReadiness.liveEnabled === false && snapLr.liveReadiness.liveHardBlock === true, "liveReadiness flags off");
assert(snapLr.liveReadiness.livePath.allowed === false, "live path not allowed");
assert(snapLr.segregation.liveReadinessNamespace === CAPITAL_LIVE_READINESS_LEDGER_NAMESPACE, "live-readiness namespace distinct");
assert(snapLr.segregation.liveReadinessLedgerWritten === false, "live-readiness ledger unwritten");
assert(snapLr.intelligence.buffettLiteracy.label === "buffett_sourced_verified", "Buffett lane labeled");
assert(snapLr.intelligence.market.dashboardLabel === "Observed" || snapLr.intelligence.market.dashboardLabel === "Unknown", "market dashboard Observed or Unknown");
const lr = await getLiveReadinessSnapshot({ market: { status: "unknown" }, connectivityOk: false });
assert(lr.sandbox.calledNetwork === false, "readiness snapshot does not hit production brokerage");
assert(lr.notify.via === "@ifcdc/notifications" && lr.notify.liveFlagsOff === true, "live-readiness notify path flags off");

const crashDir = path.join(tmp, "crash-data");
fs.mkdirSync(crashDir, { recursive: true });
const childEnv = {
  ...process.env,
  IFCDC_DATA_DIR: crashDir,
  AURA_CAPITAL_ENABLED: "true",
  AURA_CAPITAL_PAPER_TRADING_ENABLED: "true",
  AURA_CAPITAL_CRASH_HOOK: "after_order_insert",
  AURA_CAPITAL_CRASH_KILL: "1",
};
const scriptPath = fileURLToPath(import.meta.url);
const child = spawn(process.execPath, ["./node_modules/tsx/dist/cli.mjs", scriptPath, "--crash-child"], {
  env: childEnv,
  cwd: process.cwd(),
  stdio: "ignore",
});
const childCode = await new Promise((resolve) => child.on("close", resolve));
assert(childCode !== 0, `process kill during simulated fill (exit ${childCode})`);
await closeTestDbs();
process.env.IFCDC_DATA_DIR = crashDir;
const recoveredKill = await recoverCapitalEngineOnBoot();
assert(recoveredKill.recovered === true, "queued-signal recovery after kill");
assert(recoveredKill.emergencyShutdown === true, "kill after insert persisted independent shutdown latch");
assert(fs.existsSync(path.join(crashDir, CAPITAL_SHUTDOWN_FILENAME)), "shutdown sqlite survived fill process kill");
const reconKill = await reconcileCapitalAccounting();
assert(reconKill.ok, `kill recovery accounting (${reconKill.issues.join(",")})`);
assert(reconKill.fillCount === 0, "kill after insert before commit left no fill");
assert(reconKill.fillCount === reconKill.ledgerFillCount, "exactly-once ledger effects after crash recovery");
const recoveredKill2 = await recoverCapitalEngineOnBoot();
assert(recoveredKill2.queuedReplayed === 0, "second recovery does not double-apply ledger");
assert(recoveredKill2.emergencyShutdown === true, "latch remains after rollback and recovery");

stopCapitalSignalMonitor();

console.log(`\n=== AURA Capital Intelligence tests: ${fail === 0 ? "PASS" : "FAIL"} (${fail} failed) ===\n`);
process.exit(fail > 0 ? 1 : 0);
