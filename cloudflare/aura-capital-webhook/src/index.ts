/**
 * TradingView ingress Worker for AURA Capital Engine (HQ commit 22ff38d).
 *
 * Native TradingView cannot set HMAC headers. URL secrecy on workers.dev is
 * NOT strong auth. This Worker authenticates as honestly as native TV allows:
 * 32 KiB bound, JSON parse for validation only, strategy/ticker/interval
 * matching HQ, freshness on `time`, rate limit, in-isolate replay of delivery_id.
 *
 * HMAC is generated on UNCHANGED original raw body, then forwarded to HQ.
 * Do not put a passphrase in the JSON (HQ 401s passphrase-only). Do not
 * weaken HQ HMAC verification. Do not wrangler deploy without Founder approval.
 * Capital flags stay FALSE. Live trading stays disabled.
 */

import { formatHmacSignatureHeader, formatIngressProofHeader } from "./hmac";
import { allowRateLimit, isReplayDelivery, rememberDelivery } from "./limits";
import { CAPITAL_WEBHOOK_MAX_BYTES, DEFAULT_MAX_SIGNAL_AGE_MS, parseAndValidateSignal } from "./validate";

export const HMAC_HEADER_NAME = "X-IFCDC-Capital-Signature";
export const INGRESS_PROOF_HEADER_NAME = "X-IFCDC-Capital-Ingress";
export const HQ_WEBHOOK_PATH = "/api/hq/webhooks/tradingview/capital-engine";
export const TV_WEBHOOK_PATH = "/";
export const HQ_FORWARD_TIMEOUT_MS = 2500;

export interface Env {
  AURA_CAPITAL_WEBHOOK_SECRET: string;
  PUBLIC_BASE_URL?: string;
  HQ_FORWARD_TIMEOUT_MS?: string;
}

export interface WorkerDeps {
  fetch?: typeof fetch;
  now?: () => number;
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function getSecret(env: Env): string | null {
  const s = String(env.AURA_CAPITAL_WEBHOOK_SECRET || "").trim();
  if (s.length < 32) return null;
  return s;
}

function hqUrl(env: Env): string {
  const base = String(env.PUBLIC_BASE_URL || "https://ifcdc.org").replace(/\/+$/, "");
  return `${base}${HQ_WEBHOOK_PATH}`;
}

function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") || request.headers.get("x-forwarded-for") || "unknown";
}

export async function handleRequest(request: Request, env: Env, deps: WorkerDeps = {}): Promise<Response> {
  const now = deps.now ? deps.now() : Date.now();
  const doFetch = deps.fetch || fetch;

  if (request.method !== "POST") {
    return jsonResponse(405, {
      ok: false,
      error: "method_not_allowed",
      webhookPath: TV_WEBHOOK_PATH,
      note: "TradingView must POST JSON to /. Do not paste this URL until Founder HMAC+flag enablement.",
    });
  }

  const url = new URL(request.url);
  if (url.pathname !== "/" && url.pathname !== "") {
    return jsonResponse(404, { ok: false, error: "not_found", webhookPath: TV_WEBHOOK_PATH });
  }

  const secret = getSecret(env);
  if (!secret) {
    return jsonResponse(503, { ok: false, error: "webhook_secret_not_configured" });
  }

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > CAPITAL_WEBHOOK_MAX_BYTES) {
    return jsonResponse(413, { ok: false, error: "payload_too_large" });
  }

  const bodyBuf = await request.arrayBuffer();
  if (bodyBuf.byteLength > CAPITAL_WEBHOOK_MAX_BYTES) {
    return jsonResponse(413, { ok: false, error: "payload_too_large" });
  }

  const ip = clientIp(request);
  if (!allowRateLimit(ip, now)) {
    return jsonResponse(429, { ok: false, error: "rate_limited" });
  }

  const bodyBytes = new Uint8Array(bodyBuf);
  let payload: Record<string, unknown>;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
    const parsed = JSON.parse(text) as unknown;
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse(400, { ok: false, error: "invalid_json" });
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse(400, { ok: false, error: "invalid_json" });
  }

  const validated = parseAndValidateSignal(payload, now, DEFAULT_MAX_SIGNAL_AGE_MS);
  if (!validated.ok) {
    return jsonResponse(400, { ok: false, error: validated.error });
  }

  if (validated.deliveryKey && isReplayDelivery(validated.deliveryKey, now)) {
    return jsonResponse(409, { ok: false, error: "replay_duplicate", duplicateKind: "delivery" });
  }

  const signatureHeader = await formatHmacSignatureHeader(secret, bodyBytes);
  const ingressProofHeader = await formatIngressProofHeader(secret, bodyBytes);

  if (validated.deliveryKey) {
    rememberDelivery(validated.deliveryKey, now);
  }

  const timeoutMs = Number(env.HQ_FORWARD_TIMEOUT_MS || HQ_FORWARD_TIMEOUT_MS);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : HQ_FORWARD_TIMEOUT_MS);

  try {
    const hqRes = await doFetch(hqUrl(env), {
      method: "POST",
      headers: {
        "content-type": request.headers.get("content-type") || "application/json",
        [HMAC_HEADER_NAME]: signatureHeader,
        [INGRESS_PROOF_HEADER_NAME]: ingressProofHeader,
      },
      body: bodyBuf,
      signal: ac.signal,
    });
    const hqText = await hqRes.text();
    const headers = new Headers();
    const ct = hqRes.headers.get("content-type");
    headers.set("content-type", ct || "application/json; charset=utf-8");
    return new Response(hqText, { status: hqRes.status, headers });
  } catch (error) {
    const aborted = error instanceof Error && (error.name === "AbortError" || /abort/i.test(error.message));
    return jsonResponse(aborted ? 504 : 502, {
      ok: false,
      error: aborted ? "hq_timeout" : "hq_unreachable",
      note: "Worker did not hang past TradingView ~3s. HQ flags remain Founder-controlled.",
    });
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
