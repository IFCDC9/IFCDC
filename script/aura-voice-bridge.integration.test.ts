import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import express from "express";
import auraVoiceboxRouter from "../server/routes/auraVoicebox.routes.ts";
import { resetAuraVoiceServiceForTests } from "../server/hq/auraVoiceService.ts";

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

test("worker routes reject missing credentials and Founder routes stay authenticated", async () => {
  resetAuraVoiceServiceForTests();
  process.env.AURA_VOICE_WORKER_TOKEN = "integration-test-token";
  process.env.AURA_VOICE_SERVICE_ENABLED = "true";
  process.env.AURA_VOICE_LISTENING_APPROVED = "true";
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/aura/voicebox", auraVoiceboxRouter);
  const { server, url } = await listen(app);
  try {
    const unauthWorker = await fetch(`${url}/aura/voicebox/worker/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true }),
    });
    assert.equal(unauthWorker.status, 401);

    const unauthSpeak = await fetch(`${url}/aura/voicebox/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello" }),
    });
    assert.equal(unauthSpeak.status, 401);

    const unauthSettings = await fetch(`${url}/aura/voicebox/settings`);
    assert.equal(unauthSettings.status, 401);

    const unauthJobAudio = await fetch(`${url}/aura/voicebox/jobs/missing/audio`);
    assert.equal(unauthJobAudio.status, 401);

    const unauthBriefing = await fetch(`${url}/aura/voicebox/briefing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ focus: "daily", async: true }),
    });
    assert.equal(unauthBriefing.status, 401);

    const heartbeat = await fetch(`${url}/aura/voicebox/worker/heartbeat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer integration-test-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ voiceboxOk: true, profile: "AURA 2.0", loopbackOnly: true }),
    });
    assert.equal(heartbeat.status, 200);
    const body = await heartbeat.json();
    assert.equal(body.voiceboxPublic, false);
    assert.equal(body.worker.online, true);
  } finally {
    server.close();
    resetAuraVoiceServiceForTests();
  }
});
