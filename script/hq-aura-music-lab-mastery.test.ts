import test from "node:test";
import assert from "node:assert/strict";
import { computeLabMastery } from "../server/hq/auraMusicHealth";

test("eligible lab mastery excludes Live 10 limitations (133/133 = 100%)", () => {
  const caps = [
    ...Array.from({ length: 133 }, () => ({ status: "MASTERED" })),
    { status: "LIVE_10_COMPATIBILITY_LIMITATION" },
  ];
  const lab = computeLabMastery(caps);
  assert.equal(lab.catalogTotal, 134);
  assert.equal(lab.mastered, 133);
  assert.equal(lab.eligibleTotal, 133);
  assert.equal(lab.live10Limited, 1);
  assert.equal(lab.labMatrixPercent, 100);
});

test("catalog 133/134 without excluding limitations is not the lab gate", () => {
  const caps = [
    ...Array.from({ length: 133 }, () => ({ status: "MASTERED" })),
    { status: "LIVE_10_COMPATIBILITY_LIMITATION" },
  ];
  const naive = Math.round((133 / 134) * 1000) / 10;
  assert.equal(naive, 99.3);
  assert.notEqual(computeLabMastery(caps).labMatrixPercent, naive);
});

test("historical 49.6 is 133/268 and is not the eligible lab meter", () => {
  assert.equal(Math.round((133 / 268) * 1000) / 10, 49.6);
  const lab = computeLabMastery([
    ...Array.from({ length: 133 }, () => ({ status: "MASTERED" })),
    { status: "LIVE_10_COMPATIBILITY_LIMITATION" },
  ]);
  assert.notEqual(lab.labMatrixPercent, 49.6);
});
