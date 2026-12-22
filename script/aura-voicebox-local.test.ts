import assert from "node:assert/strict";
import test from "node:test";
import {
  AURA_VOICEBOX_PRIMARY_PROFILE,
  getVoiceboxHealth,
  resolveAuraVoiceProfile,
  speakWithAuraVoice,
  spokenTextForKind,
} from "../server/hq/auraVoiceboxLocal.ts";

test("AURA 2.0 is the designated primary profile name", () => {
  assert.equal(AURA_VOICEBOX_PRIMARY_PROFILE, "AURA 2.0");
});

test("spoken text is shortened for conversation latency", () => {
  const long = `${"Priority item. ".repeat(40)}`;
  const spoken = spokenTextForKind(long, "conversation");
  assert.ok(spoken.length <= 280);
  assert.ok(spoken.length > 40);
});

test("non-loopback Voicebox URLs are refused", async () => {
  const previous = process.env.AURA_VOICEBOX_URL;
  process.env.AURA_VOICEBOX_URL = "http://0.0.0.0:17493";
  const health = await getVoiceboxHealth();
  assert.equal(health.ok, false);
  assert.match(String(health.error || ""), /voicebox_must_remain_loopback/);
  if (previous == null) delete process.env.AURA_VOICEBOX_URL;
  else process.env.AURA_VOICEBOX_URL = previous;
});

test("local Voicebox health, AURA 2.0 profile, and speech generation", async (t) => {
  const health = await getVoiceboxHealth();
  if (!health.ok) {
    t.skip("Voicebox is not healthy on loopback");
    return;
  }
  assert.equal(health.publicExposure, false);
  const profile = await resolveAuraVoiceProfile();
  assert.equal(profile.name, "AURA 2.0");
  const spoken = await speakWithAuraVoice("AURA local voice integration check.", "conversation");
  assert.equal(spoken.profile, "AURA 2.0");
  assert.equal(spoken.publicExposure, false);
  assert.ok(spoken.audio.length > 1000);
  const cached = await speakWithAuraVoice("AURA local voice integration check.", "conversation");
  assert.equal(cached.cached, true);
});
