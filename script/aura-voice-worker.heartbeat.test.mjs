import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { runWorkerCycle } from "./aura-voice-worker.mjs";

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

function makeWav(seconds) {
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

test("worker keeps heartbeats alive during speech synthesis", async () => {
  let heartbeats = 0;
  const wav = makeWav(2.4);
  const hq = await listen((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/hq/aura/voicebox/worker/heartbeat") {
        heartbeats += 1;
        res.end(JSON.stringify({ ok: true, worker: { online: true }, voiceboxPublic: false }));
        return;
      }
      if (req.url === "/api/hq/aura/voicebox/worker/lease") {
        res.end(JSON.stringify({
          job: { id: "job-1", kind: "conversation", text: "AURA voice bridge check.", profile: "AURA 2.0" },
          leaseId: "lease-1",
          voiceboxPublic: false,
        }));
        return;
      }
      if (req.url === "/api/hq/aura/voicebox/worker/complete") {
        res.end(JSON.stringify({ ok: true, jobId: "job-1", voiceboxPublic: false }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not_found" }));
    });
  });
  const voicebox = await listen((req, res) => {
    if (req.url === "/health") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ status: "healthy", model_loaded: true }));
      return;
    }
    if (req.url === "/profiles") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify([{ id: "9e87ec7a-a5c7-43c8-9b6c-af57a55899ec", name: "AURA 2.0" }]));
      return;
    }
    if (req.url === "/v1/audio/speech") {
      req.on("data", () => undefined);
      req.on("end", () => {
        setTimeout(() => {
          res.setHeader("Content-Type", "audio/wav");
          res.end(wav);
        }, 6500);
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  process.env.AURA_VOICE_WORKER_TOKEN = "heartbeat-test-token";
  process.env.AURA_VOICE_HQ_URL = hq.url;
  process.env.AURA_VOICEBOX_URL = voicebox.url;
  process.env.AURA_VOICE_PREFER_XPU = "false";

  try {
    const result = await runWorkerCycle({ once: true });
    assert.equal(result.idle, false);
    assert.ok(heartbeats >= 3, `expected heartbeats during synthesis, got ${heartbeats}`);
  } finally {
    hq.server.close();
    voicebox.server.close();
  }
});
