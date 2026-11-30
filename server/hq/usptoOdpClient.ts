/**
 * USPTO Open Data Portal — Trademark Decisions and Proceedings (read-only).
 * Separate credential and host from TSDR. Never TEAS, payments, or record mutation.
 */
import { USPTO_ODP_API_ORIGIN, USPTO_ODP_TMD_SEARCH_PATH } from "../../shared/ifcdcIntellectualProperty";

export type OdpReadResult = {
  ok: boolean;
  connectivity: "unverified" | "live_read";
  httpStatus: number | null;
  error: string | null;
  count: number | null;
  fetchedAt: string;
  payload: unknown | null;
  fingerprint: string | null;
};

function odpKey(): string {
  return (process.env.USPTO_ODP_API_KEY || "").trim();
}

export function odpKeyConfigured(): boolean {
  return Boolean(odpKey());
}

export async function fetchOdpTrademarkDecisions(): Promise<OdpReadResult> {
  const fetchedAt = new Date().toISOString();
  const key = odpKey();
  if (!key) {
    return {
      ok: false,
      connectivity: "unverified",
      httpStatus: null,
      error: "USPTO_ODP_API_KEY is not configured — Trademark Decisions and Proceedings unverified. ODP keys are not TSDR keys.",
      count: null,
      fetchedAt,
      payload: null,
      fingerprint: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${USPTO_ODP_API_ORIGIN}${USPTO_ODP_TMD_SEARCH_PATH}`, {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "X-API-KEY": key,
      },
    });
    if (!response.ok) {
      const code = response.status;
      const hint =
        code === 401 || code === 403
          ? "ODP authorization failed — decisions unverified. Do not send this key to tsdrapi.uspto.gov."
          : code === 429
            ? "ODP rate limited — decisions unverified."
            : `ODP HTTP ${code} — decisions unverified.`;
      return {
        ok: false,
        connectivity: "unverified",
        httpStatus: code,
        error: hint,
        count: null,
        fetchedAt,
        payload: null,
        fingerprint: null,
      };
    }
    const json = (await response.json()) as { count?: number; patentFileWrapperDataBag?: unknown; trademarkDecisionBag?: unknown };
    const count = typeof json.count === "number" ? json.count : null;
    const fingerprint = JSON.stringify({
      count,
      keys: json && typeof json === "object" ? Object.keys(json).sort() : [],
    }).slice(0, 2000);
    return {
      ok: true,
      connectivity: "live_read",
      httpStatus: response.status,
      error: null,
      count,
      fetchedAt,
      payload: json,
      fingerprint,
    };
  } catch (error) {
    const timeout = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      connectivity: "unverified",
      httpStatus: null,
      error: timeout ? "ODP request timed out — decisions unverified." : "ODP read failed — decisions unverified.",
      count: null,
      fetchedAt,
      payload: null,
      fingerprint: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
