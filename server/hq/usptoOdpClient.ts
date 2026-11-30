/**
 * USPTO Open Data Portal — Trademark Decisions and Proceedings (read-only).
 * Separate credential and host from TSDR. Never TEAS, payments, or record mutation.
 */
import {
  USPTO_ODP_API_ORIGIN,
  USPTO_ODP_AUTH_PROBE_PATH,
  USPTO_ODP_SERIAL_PROBE_PATH,
  classifyOdpHttpResponse,
  fingerprintOdpDecisions,
  odpClassificationIsLive,
  odpDecisionBag,
  type OdpClassificationResult,
  type OdpProbeClassification,
  type OdpProbeKind,
} from "../../shared/ifcdcIntellectualProperty";

export type OdpReadResult = {
  ok: boolean;
  kind: OdpProbeKind;
  path: string;
  classification: OdpProbeClassification;
  connectivity: "unverified" | "live_read";
  httpStatus: number | null;
  error: string | null;
  count: number | null;
  fetchedAt: string;
  payload: unknown | null;
  fingerprint: string | null;
  requestIdentifier: string | null;
  errorDetails: unknown;
  contentType: string | null;
  bodyKind: OdpClassificationResult["bodyKind"];
};

function odpKey(): string {
  return (process.env.USPTO_ODP_API_KEY || "").trim();
}

export function odpKeyConfigured(): boolean {
  return Boolean(odpKey());
}

function probePath(kind: OdpProbeKind): string {
  return kind === "auth" ? USPTO_ODP_AUTH_PROBE_PATH : USPTO_ODP_SERIAL_PROBE_PATH;
}

function classifiedResult(
  kind: OdpProbeKind,
  fetchedAt: string,
  classified: OdpClassificationResult,
  httpStatus: number | null,
  contentType: string | null,
): OdpReadResult {
  const rec =
    classified.parsedJson && typeof classified.parsedJson === "object"
      ? (classified.parsedJson as Record<string, unknown>)
      : null;
  const bagCount = rec ? odpDecisionBag(rec).length : 0;
  const count = rec && typeof rec.count === "number" ? rec.count : bagCount || null;
  const live = odpClassificationIsLive(classified.classification);
  const fingerprint = rec && live ? fingerprintOdpDecisions(rec).slice(0, 8000) : null;
  return {
    ok: live,
    kind,
    path: probePath(kind),
    classification: classified.classification,
    connectivity: classified.connectivity,
    httpStatus,
    error: live ? null : classified.message,
    count: live ? count ?? bagCount : count,
    fetchedAt,
    payload: live ? classified.parsedJson : classified.parsedJson,
    fingerprint,
    requestIdentifier: classified.requestIdentifier,
    errorDetails: classified.errorDetails,
    contentType,
    bodyKind: classified.bodyKind,
  };
}

export async function fetchOdpTrademarkDecisions(
  kind: OdpProbeKind = "serial",
): Promise<OdpReadResult> {
  const fetchedAt = new Date().toISOString();
  const key = odpKey();
  if (!key) {
    return classifiedResult(
      kind,
      fetchedAt,
      classifyOdpHttpResponse({ httpStatus: null, contentType: null, bodyText: "", missingKey: true }),
      null,
      null,
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const path = probePath(kind);
  try {
    const response = await fetch(`${USPTO_ODP_API_ORIGIN}${path}`, {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "X-API-KEY": key,
      },
    });
    const contentType = response.headers?.get?.("content-type") ?? null;
    const bodyText = typeof response.text === "function" ? await response.text() : "";
    const classified = classifyOdpHttpResponse({
      httpStatus: response.status,
      contentType,
      bodyText,
    });
    return classifiedResult(kind, fetchedAt, classified, response.status, contentType);
  } catch (error) {
    const timeout = error instanceof Error && error.name === "AbortError";
    return classifiedResult(
      kind,
      fetchedAt,
      classifyOdpHttpResponse({
        httpStatus: null,
        contentType: null,
        bodyText: "",
        timeout,
      }),
      null,
      null,
    );
  } finally {
    clearTimeout(timer);
  }
}
