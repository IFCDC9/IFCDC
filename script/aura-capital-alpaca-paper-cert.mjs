#!/usr/bin/env node
/**
 * Isolated Alpaca PAPER brokerage certification (fill-then-sell, long-only).
 * Never prints credential values. Never calls api.alpaca.markets.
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
process.env.AURA_CAPITAL_SKIP_BROKER_PROBE = "";

const {
  ALPACA_LIVE_API_BASE,
  FOUNDER_VERIFIED_ALPACA_PAPER,
  isForbiddenLiveBrokerBase,
  readSandboxBrokerCredentials,
  probeAlpacaPaperConnectivity,
  probeAlpacaPaperTlsVerifyOn,
  tlsVerificationDisabled,
  runAlpacaPaperLongOnlyRoundTrip,
  evaluatePaperSandboxOrderGate,
  clearPaperBrokerProbeCache,
} = await import("../server/hq/auraCapitalBrokerage.ts");
const { evaluateLiveExecutionGate, founderInvestmentLimits } = await import("../server/hq/auraCapitalLiveReadiness.ts");

function fail(msg) {
  console.error(`FAIL ${msg}`);
  process.exitCode = 1;
}

if (tlsVerificationDisabled()) {
  fail("NODE_TLS_REJECT_UNAUTHORIZED=0 is forbidden");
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
        founderVerifiedPaper: FOUNDER_VERIFIED_ALPACA_PAPER,
        founderCommand: "bash read -s header in this script — never paste keys",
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
const liveGate = evaluateLiveExecutionGate({
  marketStatus: before.spyOk ? "ok" : "unknown",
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
});

const allowOrders = (process.env.AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS || "").trim() === "1";
let roundTrip = null;
if (allowOrders && orderGate.ok && before.authOk) {
  roundTrip = await runAlpacaPaperLongOnlyRoundTrip({ timeoutMs: 60_000, pollMs: 750 });
} else if (allowOrders && !orderGate.ok) {
  fail(`paper order gate ${orderGate.reasons.join(",")}`);
}

const afterBuy = roundTrip?.reconAfterBuy || null;
const afterSell = roundTrip?.reconAfterSell || before;
const recon = {
  afterBuy: afterBuy && {
    cash: afterBuy.cash,
    buyingPower: afterBuy.buyingPower,
    equity: afterBuy.equity,
    positionCount: afterBuy.positionCount,
    cashDiff: before.cash != null && afterBuy.cash != null ? Number((afterBuy.cash - before.cash).toFixed(4)) : null,
  },
  afterSell: afterSell && {
    cash: afterSell.cash,
    buyingPower: afterSell.buyingPower,
    equity: afterSell.equity,
    positionCount: afterSell.positionCount,
    cashDiff: before.cash != null && afterSell.cash != null ? Number((afterSell.cash - before.cash).toFixed(4)) : null,
    positionDiff: afterSell.positionCount - before.positionCount,
  },
};

const report = {
  tls,
  founderVerifiedPaper: FOUNDER_VERIFIED_ALPACA_PAPER,
  ok: Boolean(
    tls.ok &&
      before.authOk &&
      liveGate.allowed === false &&
      (!allowOrders || (roundTrip?.ok && roundTrip.duplicate?.ok === false && !roundTrip.sellBlockedShort)),
  ),
  productionCalled: false,
  liveTradingHardBlock: true,
  productionShaMustRemain: "13e2644",
  accountBefore: {
    status: before.accountStatus,
    cash: before.cash,
    buyingPower: before.buyingPower,
    equity: before.equity,
    positions: before.positionSymbols,
    clockOpen: before.clockOpen,
  },
  spy: {
    last: before.spyLast,
    ageMs: before.spyAgeMs,
    feed: before.spyFeed,
    limitation: before.spyLimitation,
  },
  orders: allowOrders
    ? {
        buy: roundTrip?.buy,
        sell: roundTrip?.sell,
        duplicateRejected: roundTrip?.duplicate?.ok === false,
        sellBlockedShort: roundTrip?.sellBlockedShort,
        leftoverCanceled: roundTrip?.leftoverCanceled,
        reason: roundTrip?.reason,
      }
    : { skipped: true, reason: "set AURA_CAPITAL_ALPACA_PAPER_CERT_ORDERS=1" },
  recon,
};

console.log(JSON.stringify(report, null, 2));
if (!before.authOk) fail("alpaca paper auth");
if (liveGate.allowed) fail("live gate must stay blocked");
if (allowOrders && roundTrip && !roundTrip.ok) fail(roundTrip.reason);
if (allowOrders && roundTrip?.duplicate?.ok) fail("duplicate client_order_id must not succeed");
if (allowOrders && roundTrip?.sellBlockedShort) fail("sell blocked as would_open_short");
