import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { formatHmacSignatureHeader, formatIngressProofHeader, hmacSha256Hex } from "../src/hmac";
import { handleRequest, HMAC_HEADER_NAME, HQ_WEBHOOK_PATH, INGRESS_PROOF_HEADER_NAME, type Env } from "../src/index";
import { resetLimitStateForTests } from "../src/limits";
import { CAPITAL_STRATEGY, CAPITAL_WEBHOOK_MAX_BYTES } from "../src/validate";

const MOCK_SECRET = "ifcdc-capital-dev-secret-do-not-use-live-32";

const env: Env = {
  AURA_CAPITAL_WEBHOOK_SECRET: MOCK_SECRET,
  PUBLIC_BASE_URL: "https://ifcdc.org",
};

function nodeHmacHex(secret: string, raw: string | Uint8Array): string {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

function validPayload(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    strategy: CAPITAL_STRATEGY,
    ticker: "SPY",
    exchange: "NYSE",
    interval: "60",
    action: "buy",
    contracts: 1,
    order_price: 500,
    "strategy.order.price": 500,
    close: 499,
    time: new Date().toISOString(),
    order_id: "tv-order-1",
    idempotency_key: `d-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    ...extra,
  };
}

function post(raw: string, headers?: HeadersInit): Request {
  return new Request("https://aura-capital-webhook.813786b.workers.dev/", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: raw,
  });
}

afterEach(() => {
  resetLimitStateForTests();
});

describe("HMAC vs Node crypto (unchanged raw bytes)", () => {
  it("matches Node createHmac sha256 hex of the same raw UTF-8 bytes", async () => {
    const raw = JSON.stringify(validPayload({ time: "2026-12-13T06:00:00.000Z" }));
    const bytes = new TextEncoder().encode(raw);
    const workerHex = await hmacSha256Hex(MOCK_SECRET, bytes);
    expect(workerHex).toBe(nodeHmacHex(MOCK_SECRET, raw));
    expect(workerHex).toBe(nodeHmacHex(MOCK_SECRET, bytes));
    const header = await formatHmacSignatureHeader(MOCK_SECRET, bytes);
    expect(header).toBe(`sha256=${workerHex}`);
  });

  it("ingress proof HMAC matches Node over ingress| + raw_body", async () => {
    const raw = '{"k":1}';
    const bytes = new TextEncoder().encode(raw);
    const proof = await formatIngressProofHeader(MOCK_SECRET, bytes);
    const expected = nodeHmacHex(MOCK_SECRET, `ingress|${raw}`);
    expect(proof).toBe(`sha256=${expected}`);
  });
});

describe("handleRequest isolated", () => {
  it("forwards original body bytes unchanged and attaches HQ HMAC headers", async () => {
    const raw = JSON.stringify(validPayload());
    const original = new TextEncoder().encode(raw);
    let hqCalled = 0;
    let forwarded: Uint8Array | null = null;
    let sig = "";
    let ingress = "";
    let dest = "";

    const res = await handleRequest(post(raw), env, {
      fetch: async (input, init) => {
        hqCalled += 1;
        dest = String(input);
        const body = init?.body;
        if (body instanceof ArrayBuffer) forwarded = new Uint8Array(body);
        else if (body instanceof Uint8Array) forwarded = new Uint8Array(body);
        else if (typeof body === "string") forwarded = new TextEncoder().encode(body);
        const headers = new Headers(init?.headers);
        sig = headers.get(HMAC_HEADER_NAME) || "";
        ingress = headers.get(INGRESS_PROOF_HEADER_NAME) || "";
        return new Response(JSON.stringify({ ok: true, queued: true }), { status: 202 });
      },
    });

    expect(hqCalled).toBe(1);
    expect(dest).toBe(`https://ifcdc.org${HQ_WEBHOOK_PATH}`);
    expect(res.status).toBe(202);
    expect(forwarded).not.toBeNull();
    expect(Buffer.from(forwarded!).equals(Buffer.from(original))).toBe(true);
    expect(sig).toBe(`sha256=${nodeHmacHex(MOCK_SECRET, raw)}`);
    expect(ingress).toBe(`sha256=${nodeHmacHex(MOCK_SECRET, `ingress|${raw}`)}`);
  });

  it("rejects stale time and does not call HQ", async () => {
    const raw = JSON.stringify(
      validPayload({ time: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString() }),
    );
    let hqCalled = 0;
    const res = await handleRequest(post(raw), env, {
      fetch: async () => {
        hqCalled += 1;
        return new Response("should-not-run", { status: 202 });
      },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: "time_skew" });
    expect(hqCalled).toBe(0);
  });

  it("does not call HQ on bad JSON, wrong strategy, interval 1, oversize, or replay", async () => {
    let hqCalled = 0;
    const mockFetch: typeof fetch = async () => {
      hqCalled += 1;
      return new Response("no", { status: 202 });
    };

    const badJson = await handleRequest(post("{"), env, { fetch: mockFetch });
    expect(badJson.status).toBe(400);
    expect((await badJson.json() as { error: string }).error).toBe("invalid_json");

    const badStrat = await handleRequest(post(JSON.stringify(validPayload({ strategy: "Other" }))), env, {
      fetch: mockFetch,
    });
    expect(badStrat.status).toBe(400);
    expect(String((await badStrat.json() as { error: string }).error)).toContain("strategy_mismatch");

    const oneMin = await handleRequest(post(JSON.stringify(validPayload({ interval: "1" }))), env, {
      fetch: mockFetch,
    });
    expect(oneMin.status).toBe(400);
    expect((await oneMin.json() as { error: string }).error).toBe("interval_1_is_one_minute_not_one_hour");

    const oversize = "x".repeat(CAPITAL_WEBHOOK_MAX_BYTES + 1);
    const big = await handleRequest(
      new Request("https://aura-capital-webhook.813786b.workers.dev/", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": String(oversize.length) },
        body: oversize,
      }),
      env,
      { fetch: mockFetch },
    );
    expect(big.status).toBe(413);
    expect((await big.json() as { error: string }).error).toBe("payload_too_large");

    const dupKey = "delivery-once";
    const firstRaw = JSON.stringify(validPayload({ idempotency_key: dupKey }));
    const first = await handleRequest(post(firstRaw), env, {
      fetch: async () => new Response("{}", { status: 202 }),
    });
    expect(first.status).toBe(202);
    const replay = await handleRequest(post(JSON.stringify(validPayload({ idempotency_key: dupKey }))), env, {
      fetch: mockFetch,
    });
    expect(replay.status).toBe(409);
    expect((await replay.json() as { error: string }).error).toBe("replay_duplicate");

    expect(hqCalled).toBe(0);
  });

  it("fail-closes without a ≥32-char secret and does not call HQ", async () => {
    let hqCalled = 0;
    const res = await handleRequest(post(JSON.stringify(validPayload())), { AURA_CAPITAL_WEBHOOK_SECRET: "short" }, {
      fetch: async () => {
        hqCalled += 1;
        return new Response("no", { status: 202 });
      },
    });
    expect(res.status).toBe(503);
    expect((await res.json() as { error: string }).error).toBe("webhook_secret_not_configured");
    expect(hqCalled).toBe(0);
  });
});
