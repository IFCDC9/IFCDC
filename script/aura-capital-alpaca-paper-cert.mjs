#!/usr/bin/env node
/**
 * Isolated Alpaca PAPER brokerage certification.
 * Never prints credential values. Never calls api.alpaca.markets.
 * Does not merge, deploy, or enable live trading.
 *
 * Founder hidden entry — bash only (do not use python3 HTTPS; macOS CPython 3.9
 * has an empty CA store and raises URLError while curl/Node verify OK):
 *
 *   cd /Users/fahrealallah/Development/IFCDC/.worktrees/aura-capital-live-readiness
 *   unset APCA_API_BASE_URL AURA_CAPITAL_SKIP_BROKER_PROBE NODE_TLS_REJECT_UNAUTHORIZED
 *   printf 'AURA_CAPITAL_BROKER_SANDBOX_KEY (hidden): '
 *   read -r -s AURA_CAPITAL_BROKER_SANDBOX_KEY; echo
 *   printf 'AURA_CAPITAL_BROKER_SANDBOX_SECRET (hidden): '
 *   read -r -s AURA_CAPITAL_BROKER_SANDBOX_SECRET; echo
 *   export AURA_CAPITAL_BROKER_SANDBOX_KEY AURA_CAPITAL_BROKER_SANDBOX_SECRET
 *   export AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS=1
 *   npm run aura:capital-alpaca-paper-cert
 *   unset AURA_CAPITAL_BROKER_SANDBOX_KEY AURA_CAPITAL_BROKER_SANDBOX_SECRET
 */
import { randomUUID } from "node:crypto";

process.env.AURA_CAPITAL_SKIP_BROKER_PROBE = "";

const {
  ALPACA_LIVE_API_BASE,
  isForbiddenLiveBrokerBase,
  readSandboxBrokerCredentials,
  probeAlpacaPaperConnectivity,
  probeAlpacaPaperTlsVerifyOn,
  tlsVerificationDisabled,
  placeAlpacaPaperOrder,
  cancelAlpacaPaperOrder,
  listOpenAlpacaPaperOrders,
  evaluatePaperSandboxOrderGate,
  clearPaperBrokerProbeCache,
} = await import("../server/hq/auraCapitalBrokerage.ts");
const { evaluateLiveExecutionGate, evaluateDailyLossLimit, evaluateMaxInvestment, founderInvestmentLimits } =
  await import("../server/hq/auraCapitalLiveReadiness.ts");

function fail(msg) {
  console.error(`FAIL ${msg}`);
  process.exitCode = 1;
}

if (tlsVerificationDisabled()) {
  fail("NODE_TLS_REJECT_UNAUTHORIZED=0 is forbidden — certificate verification must stay on");
  process.exit(1);
}

const tls = await probeAlpacaPaperTlsVerifyOn();
if (!tls.ok) {
  fail(`paper-api TLS probe ${tls.reason}`);
  process.exit(1);
}

const requestedBase = (process.env.APCA_API_BASE_URL || process.env.AURA_CAPITAL_BROKER_SANDBOX_BASE || "").trim();
if (requestedBase && isForbiddenLiveBrokerBase(requestedBase)) {
  fail(`production broker base refused (${ALPACA_LIVE_API_BASE} never called)`);
  process.exit(1);
}

const creds = readSandboxBrokerCredentials();
if (!creds.present) {
  console.log(
    JSON.stringify(
      {
        ok: false,
        tls,
        productionCalled: false,
        liveTradingHardBlock: true,
        reason: creds.reason,
        founderCommand:
          "bash read -s wrapper in script/aura-capital-alpaca-paper-cert.mjs header — never paste keys into chat; do not use python3 HTTPS",
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

clearPaperBrokerProbeCache();
const before = await probeAlpacaPaperConnectivity({ useCache: false });
const limits = founderInvestmentLimits();
const daily = evaluateDailyLossLimit({ dailyRealizedPnl: 0, maxDailyLoss: limits.maxDailyLoss });
const invest = evaluateMaxInvestment({ deployedNotional: 0, maxInvestment: limits.maxInvestment });
const liveGate = evaluateLiveExecutionGate({
  marketStatus: before.spyOk ? "ok" : "unknown",
  marketLastBarDate: null,
  marketProbedAt: before.probedAt,
  connectivityOk: before.authOk,
});
const orderGate = evaluatePaperSandboxOrderGate({
  emergencyShutdown: false,
  qty: 1,
  estimatedPrice: before.spyLast,
  maxPositionQty: Math.max(1, limits.maxPositionQty),
  maxNotional: Math.max(1, limits.maxNotional),
  staleMarket: !before.spyOk,
  connectivityOk: before.authOk,
  duplicateClientOrderId: false,
});

const allowOrders = (process.env.AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS || "").trim() === "1";
const clientBuy = `ifcdc-ac-cert-buy-${randomUUID().slice(0, 8)}`;
const clientSell = `ifcdc-ac-cert-sell-${randomUUID().slice(0, 8)}`;
const clientDup = clientBuy;
let buy = null;
let sell = null;
let dup = null;
const cancels = [];

if (allowOrders && orderGate.ok && before.authOk) {
  buy = await placeAlpacaPaperOrder({ side: "buy", qty: 1, clientOrderId: clientBuy, type: "market" });
  dup = await placeAlpacaPaperOrder({ side: "buy", qty: 1, clientOrderId: clientDup, type: "market" });
  sell = await placeAlpacaPaperOrder({ side: "sell", qty: 1, clientOrderId: clientSell, type: "market" });
  const open = await listOpenAlpacaPaperOrders();
  for (const row of open.orders) {
    if (row.clientOrderId && String(row.clientOrderId).startsWith("ifcdc-ac-cert-")) {
      cancels.push(await cancelAlpacaPaperOrder({ clientOrderId: row.clientOrderId }));
    }
  }
  if (buy?.orderIdLast4) cancels.push(await cancelAlpacaPaperOrder({ clientOrderId: clientBuy }));
  if (sell?.orderIdLast4) cancels.push(await cancelAlpacaPaperOrder({ clientOrderId: clientSell }));
}

clearPaperBrokerProbeCache();
const after = await probeAlpacaPaperConnectivity({ useCache: false });
const recon = {
  cashDiff: before.cash != null && after.cash != null ? Number((after.cash - before.cash).toFixed(4)) : null,
  equityDiff: before.equity != null && after.equity != null ? Number((after.equity - before.equity).toFixed(4)) : null,
  positionCountBefore: before.positionCount,
  positionCountAfter: after.positionCount,
};

const report = {
  tls,
  ok: Boolean(tls.ok && before.authOk && before.spyOk && liveGate.hardBlock === true && liveGate.allowed === false),
  productionCalled: false,
  liveTradingHardBlock: true,
  productionShaMustRemain: "13e2644",
  items: {
    auth: before.authOk,
    balances: before.cash != null && before.buyingPower != null,
    marketData: before.spyOk,
    ordersAttempted: Boolean(allowOrders),
    duplicateRejected: dup ? dup.ok === false : null,
    leftoverCanceled: cancels.length ? cancels.every((c) => c.ok) : null,
  },
  account: {
    status: before.accountStatus,
    accountNumberLast4: before.accountNumberLast4,
    cash: before.cash,
    buyingPower: before.buyingPower,
    equity: before.equity,
    lastEquity: before.lastEquity,
    patternDayTrader: before.patternDayTrader,
    tradingBlocked: before.tradingBlocked,
    positions: before.positionSymbols,
    clockOpen: before.clockOpen,
  },
  spy: {
    last: before.spyLast,
    timestamp: before.spyTimestamp,
    ageMs: before.spyAgeMs,
    feed: before.spyFeed,
    limitation: before.spyLimitation,
  },
  risk: {
    liveGateAllowed: liveGate.allowed,
    liveGateReasons: liveGate.reasons,
    paperOrderGate: orderGate,
    dailyLossDefaultFailClosed: daily.reason,
    maxInvestmentDefault: invest.reason,
  },
  orders: allowOrders
    ? {
        buy: buy && {
          ok: buy.ok,
          reason: buy.reason,
          idLast4: buy.orderIdLast4,
          clientOrderIdSuffix: clientBuy.slice(-8),
          alpacaStatus: buy.alpacaStatus,
        },
        sell: sell && {
          ok: sell.ok,
          reason: sell.reason,
          idLast4: sell.orderIdLast4,
          clientOrderIdSuffix: clientSell.slice(-8),
          alpacaStatus: sell.alpacaStatus,
        },
        duplicate: dup && { ok: dup.ok, reason: dup.reason },
        cancels: cancels.map((c) => ({ ok: c.ok, reason: c.reason, status: c.status })),
      }
    : { skipped: true, reason: "set AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS=1 in the hidden wrapper" },
  recon,
  after,
};

console.log(JSON.stringify(report, null, 2));
if (!before.authOk) fail("alpaca paper auth");
if (before.productionCalled) fail("productionCalled must stay false");
if (liveGate.allowed) fail("live gate must stay blocked");
if (allowOrders && orderGate.ok && buy && !buy.ok && before.clockOpen) fail("paper buy");
if (allowOrders && dup && dup.ok) fail("duplicate client_order_id must not succeed");
