import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { formatHmacSignatureHeader, formatIngressProofHeader, hmacSha256Hex } from "../src/hmac";
import { handleRequest, HMAC_HEADER_NAME, HQ_WEBHOOK_PATH, INGRESS_PROOF_HEADER_NAME, type Env } from "../src/index";
import { resetLimitStateForTests } from "../src/limits";
import {
  TRADINGVIEW_OFFICIAL_ALERT_HMAC,
  TRADINGVIEW_PUBLISHED_WEBHOOK_IPS,
  assertTradingViewOrigin,
} from "../src/tvOrigin";
import { CAPITAL_STRATEGY, CAPITAL_WEBHOOK_MAX_BYTES } from "../src/validate";

const MOCK_SECRET = "ifcdc-capital-dev-secret-do-not-use-live-32";
const TV_IP = TRADINGVIEW_PUBLISHED_WEBHOOK_IPS[0];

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
    market_position: "long",
    contracts: 1,
    order_price: 500,
    "strategy.order.price": 500,
    close: 499,
    time: new Date().toISOString(),
    order_id: "tv-order-1",
    "strategy.order.id": "tv-order-1",
    idempotency_key: `d-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    ...extra,
  };
}

function post(raw: string, headers?: HeadersInit): Request {
  return new Request("https://aura-capital-webhook.813786b.workers.dev/", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Connecting-IP": TV_IP, ...headers },
    body: raw,
  });
}

afterEach(() => {
  resetLimitStateForTests();
});

describe("TradingView official origin controls", () => {
  it("records no official alert HMAC and fail-closes empty or missing IP lists", () => {
    expect(TRADINGVIEW_OFFICIAL_ALERT_HMAC).toBe("none");
    expect(TRADINGVIEW_PUBLISHED_WEBHOOK_IPS).toEqual([
      "52.89.214.238",
      "34.212.75.30",
      "54.218.53.128",
      "52.32.178.7",
    ]);
    const missing = assertTradingViewOrigin(post("{}"));
    expect(missing.ok).toBe(true);
    const noHeader = assertTradingViewOrigin(
      new Request("https://example.test/", { method: "POST", headers: { "x-forwarded-for": TV_IP } }),
    );
    expect(noHeader).toEqual({ ok: false, error: "origin_ip_unverified" });
    const emptyList = assertTradingViewOrigin(post("{}"), []);
    expect(emptyList).toEqual({ ok: false, error: "origin_ip_unverified" });
  });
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
  it("positive auth: official TV IP forwards original body and attaches HQ HMAC", async () => {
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

  it("negative auth: non-TV IP and spoofed X-Forwarded-For never HMAC-forward", async () => {
    let hqCalled = 0;
    const mockFetch: typeof fetch = async () => {
      hqCalled += 1;
      return new Response("signed-junk", { status: 202 });
    };
    const raw = JSON.stringify(validPayload());
    const badIp = await handleRequest(post(raw, { "CF-Connecting-IP": "1.2.3.4" }), env, { fetch: mockFetch });
    expect(badIp.status).toBe(403);
    expect((await badIp.json() as { error: string }).error).toBe("origin_not_tradingview");

    const spoof = await handleRequest(
      new Request("https://aura-capital-webhook.813786b.workers.dev/", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": TV_IP },
        body: raw,
      }),
      env,
      { fetch: mockFetch },
    );
    expect(spoof.status).toBe(403);
    expect((await spoof.json() as { error: string }).error).toBe("origin_ip_unverified");
    expect(hqCalled).toBe(0);
  });

  it("fail-closed recovery: empty published IP list never HMAC-forwards", async () => {
    let hqCalled = 0;
    const res = await handleRequest(post(JSON.stringify(validPayload())), env, {
      tradingViewAllowlist: [],
      fetch: async () => {
        hqCalled += 1;
        return new Response("no", { status: 202 });
      },
    });
    expect(res.status).toBe(403);
    expect((await res.json() as { error: string }).error).toBe("origin_ip_unverified");
    expect(hqCalled).toBe(0);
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

  it("malformed / template gaps / long-only never call HQ", async () => {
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

    const noOrder = await handleRequest(
      post(JSON.stringify(validPayload({ order_id: "", "strategy.order.id": "" }))),
      env,
      { fetch: mockFetch },
    );
    expect(noOrder.status).toBe(400);
    expect((await noOrder.json() as { error: string }).error).toBe("order_id_required");

    const noPos = await handleRequest(post(JSON.stringify(validPayload({ market_position: "" }))), env, {
      fetch: mockFetch,
    });
    expect(noPos.status).toBe(400);
    expect((await noPos.json() as { error: string }).error).toBe("market_position_required");

    const shortPos = await handleRequest(
      post(JSON.stringify(validPayload({ market_position: "short", action: "buy" }))),
      env,
      { fetch: mockFetch },
    );
    expect(shortPos.status).toBe(400);
    expect((await shortPos.json() as { error: string }).error).toBe("long_only_pilot");

    const oversize = "x".repeat(CAPITAL_WEBHOOK_MAX_BYTES + 1);
    const big = await handleRequest(
      new Request("https://aura-capital-webhook.813786b.workers.dev/", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "CF-Connecting-IP": TV_IP,
          "content-length": String(oversize.length),
        },
        body: oversize,
      }),
      env,
      { fetch: mockFetch },
    );
    expect(big.status).toBe(413);
    expect((await big.json() as { error: string }).error).toBe("payload_too_large");
    expect(hqCalled).toBe(0);
  });

  it("does not consume Worker replay until HQ 2xx; HQ 5xx/timeout remain retryable", async () => {
    const dupKey = "delivery-once";
    const raw = JSON.stringify(validPayload({ idempotency_key: dupKey }));
    let hqCalled = 0;

    const fiveXx = await handleRequest(post(raw), env, {
      fetch: async () => {
        hqCalled += 1;
        return new Response("upstream", { status: 503 });
      },
    });
    expect(fiveXx.status).toBe(503);

    const timeout = await handleRequest(post(raw), env, {
      fetch: async (_input, init) => {
        hqCalled += 1;
        const err = new Error("aborted");
        err.name = "AbortError";
        if (init?.signal?.aborted) throw err;
        throw err;
      },
    });
    expect(timeout.status).toBe(504);
    expect((await timeout.json() as { error: string }).error).toBe("hq_timeout");

    const ok = await handleRequest(post(raw), env, {
      fetch: async () => {
        hqCalled += 1;
        return new Response("{}", { status: 202 });
      },
    });
    expect(ok.status).toBe(202);

    const replay = await handleRequest(post(JSON.stringify(validPayload({ idempotency_key: dupKey }))), env, {
      fetch: async () => {
        hqCalled += 1;
        return new Response("no", { status: 202 });
      },
    });
    expect(replay.status).toBe(409);
    expect((await replay.json() as { error: string }).error).toBe("replay_duplicate");
    expect(hqCalled).toBe(3);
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
