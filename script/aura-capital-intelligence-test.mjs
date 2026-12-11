#!/usr/bin/env node
/**
 * AURA Capital Intelligence — unit/integration (paper only).
 * Does not connect to brokerage, TradingView, or production Render.
 *
 *   ./node_modules/.bin/tsx script/aura-capital-intelligence-test.mjs
 */
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aura-capital-"));
process.env.IFCDC_DATA_DIR = path.join(tmp, "data");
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
fs.mkdirSync(process.env.IFCDC_DATA_DIR, { recursive: true });

const {
  ingestTradingViewWebhook,
  verifyWebhookAuth,
  parseAndValidateSignal,
  liveTradingStatus,
  setEmergencyShutdown,
  getCommandCenterSnapshot,
  assertNonprofitSegregation,
  listCapitalLedger,
  hmacSha256Hex,
  signTrustedIngress,
  getIngressContract,
  evaluateTradingViewCertificateIngress,
  recoverCapitalEngineOnBoot,
  waitForCapitalPaper,
  applyPaperFillAdjustments,
  setCapitalNotifyForTests,
  stopCapitalSignalMonitor,
  PASSPHRASE_EQUIVALENT_TO_HMAC,
  TRADINGVIEW_NATIVE_SETS_HMAC_HEADERS,
  CAPITAL_STRATEGY,
  CAPITAL_LEDGER_NAMESPACE,
  CAPITAL_FUND_CLASS,
  CAPITAL_WEBHOOK_PATH,
  LIVE_TRADING_HARD_BLOCK,
} = await import("../server/hq/auraCapitalIntelligence.ts");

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

await setEmergencyShutdown({ shutdown: true, reason: "test halt" });
const recovered = await recoverCapitalEngineOnBoot();
assert(recovered.emergencyShutdown === true && recovered.liveTradingEnabled === false, "boot recovers persisted shutdown");
const pHalt = payload({ order_id: "halt-1" });
const sHalt = signed(pHalt);
const halted = await ingestTradingViewWebhook({ rawBody: sHalt.raw, signatureHeader: sHalt.sig, processAsync: false });
assert(halted.blocked === true && halted.accepted === false, "emergency shutdown blocks paper after recovery");
await setEmergencyShutdown({ shutdown: false, reason: "test resume" });

const snap = await getCommandCenterSnapshot("https://ifcdc.org");
assert(snap.webhook.proposedUrl === `https://ifcdc.org${CAPITAL_WEBHOOK_PATH}`, "proposed webhook URL");
assert(snap.webhook.hmacRequired === true && snap.webhook.passphraseEquivalentToHmac === false, "snapshot HMAC required");
assert(snap.deployment.readyForProduction === false, "not production ready");
assert(snap.deployment.autoDeploy === false, "autoDeploy false");
assert(snap.segregation.ledgerNamespace === CAPITAL_LEDGER_NAMESPACE, "paper namespace");
assert(snap.segregation.fundClass === CAPITAL_FUND_CLASS, "founder paper fund class");
assert(snap.segregation.mixesNonprofitFunds === false, "does not mix nonprofit funds");
assert(snap.segregation.neverMixPayroll === true, "payroll segregated");
assert(snap.monitor.architecture.includes("in-process"), "in-process monitor documented");
assert(typeof snap.analytics.realizedPnl === "number", "realized P&L reported");
assert(snap.analytics.sharpeStatus === "insufficient_data" || snap.analytics.sharpeStatus === "ok" || snap.analytics.sharpeStatus === "insufficient_variance", `sharpe documented (${snap.analytics.sharpeStatus})`);
assert(snap.paperTrading.slippageBps === 10 && snap.paperTrading.costBps === 2, "slippage and costs configurable");

const seg = await assertNonprofitSegregation();
assert(seg.ok, "ledger namespace segregation");
const ledger = await listCapitalLedger(20);
assert(ledger.every((r) => r.ledgerNamespace === CAPITAL_LEDGER_NAMESPACE && r.fundClass === CAPITAL_FUND_CLASS), "every ledger row paper-only");

const hex = hmacSha256Hex(SECRET, s1.raw);
assert(s1.sig === `sha256=${hex}`, "hmac helper matches header");

stopCapitalSignalMonitor();

console.log(`\n=== AURA Capital Intelligence tests: ${fail === 0 ? "PASS" : "FAIL"} (${fail} failed) ===\n`);
process.exit(fail > 0 ? 1 : 0);
