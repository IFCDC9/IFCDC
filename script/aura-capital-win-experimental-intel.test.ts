import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LIVE_TRADING_HARD_BLOCK } from "../server/hq/auraCapitalIntelligence.ts";
import {
  experimentalNoticeAlreadySent,
  formatExperimentalDailySection,
  ingestExperimentalFounderNotice,
  loadExperimentalDailySnapshot,
  recordExperimentalIntelligence,
  rememberExperimentalNotice,
  writeExperimentalDailySnapshot,
} from "../server/hq/auraCapitalWinExperimentalIntel.ts";

assert.equal(LIVE_TRADING_HARD_BLOCK, true);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "win-exp-intel-"));
process.env.IFCDC_DATA_DIR = tmp;

recordExperimentalIntelligence({
  at: "2026-12-22T15:40:00.000Z",
  kind: "mark",
  strategyId: "qqq_relative_strength_v1",
  realizedPnl: 0,
  unrealizedPnl: -1.31,
});
const intel = fs.readFileSync(path.join(tmp, "aura_capital_win_experimental_paper_intelligence.jsonl"), "utf8");
assert.match(intel, /"outcome":"unprofitable"/);
assert.match(intel, /"qualified":false/);

rememberExperimentalNotice("win-exp|reject|weekly_trend_v1|bar|weekly_trend_not_up");
assert.equal(experimentalNoticeAlreadySent("win-exp|reject|weekly_trend_v1|bar|weekly_trend_not_up"), true);

writeExperimentalDailySnapshot({
  generatedAt: "2026-12-22T15:40:00.000Z",
  nyDate: "2026-12-22",
  experimentalAuthorization: true,
  qualified: false,
  liveTradingHardBlock: true,
  v5Separate: true,
  shadowSeparate: true,
  engineeringTestSeparate: true,
  paper: { cash: 90374.39, equity: 99999.74, clockOpen: true, positionCount: 2 },
  positions: [
    { strategyId: "daily_sector_rotation_v1", symbol: "XLK", qty: 30, entry: 164.73, unrealizedPnl: 0.3 },
    { strategyId: "qqq_relative_strength_v1", symbol: "QQQ", qty: 7, entry: 669.097143, unrealizedPnl: -1.31 },
  ],
  ledgers: [],
  fills: 2,
  closes: 0,
  realizedPnl: 0,
  unrealizedPnl: -1.01,
  rejects: [{ strategyId: "weekly_trend_v1", reason: "weekly_trend_not_up" }],
  haltReason: null,
  reconMatched: true,
});
const snapshot = loadExperimentalDailySnapshot();
assert.equal(snapshot?.qualified, false);
const section = formatExperimentalDailySection(snapshot);
assert.match(section, /Separate from V5/);
assert.match(section, /QQQ/);
assert.match(section, /Unrealized P&L: -\$1.01/);
assert.match(section, /research, not certified performance/);

const denied = await ingestExperimentalFounderNotice({
  rawBody: JSON.stringify({ experimental: true, qualified: false, kind: "fill", title: "t", message: "m" }),
  signatureHeader: null,
});
assert.equal(denied.ok, false);
assert.equal(denied.status, 401);

console.log("aura-capital-win-experimental-intel tests passed");
