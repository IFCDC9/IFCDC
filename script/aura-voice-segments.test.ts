import assert from "node:assert/strict";
import test from "node:test";
import { concatOfficialWavs, remainderOfficialWav, splitSpokenSegments } from "../server/hq/auraVoiceSegments.ts";
import { spokenSummaryForKind } from "../server/hq/auraVoiceConfig.ts";

function makeWav(seconds: number) {
  const sampleRate = 24000;
  const samples = Math.round(seconds * sampleRate);
  const dataSize = samples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

test("spoken briefing text splits on sentences and short clauses", () => {
  const segments = splitSpokenSegments(
    "Founder morning briefing. Top priorities are grant pipeline follow-up, people coverage, and executive review. Financial snapshot remains under watch.",
  );
  assert.ok(segments.length >= 3);
  assert.ok(segments.every((part) => part.length <= 90));
});

test("briefing speech uses a short summary rather than the full written report", () => {
  const written =
    "Founder morning briefing. Top priorities are grant pipeline follow-up, people coverage, and executive review. Financial snapshot remains under watch.";
  const spoken = spokenSummaryForKind(written, "briefing");
  const segments = splitSpokenSegments(spoken);
  assert.ok(spoken.length <= 180);
  assert.ok(segments.length >= 1);
  assert.ok(segments[0].length <= 90);
});

test("concatenated official WAV remainder starts after the first segment", () => {
  const first = makeWav(1.2);
  const second = makeWav(1.5);
  const full = concatOfficialWavs([first, second]);
  const remainder = remainderOfficialWav(full, first);
  assert.ok(remainder);
  assert.equal(full.length, 44 + (first.length - 44) + (second.length - 44));
  assert.equal(remainder?.length, second.length);
});
