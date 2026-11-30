/**
 * USPTO Open Data Portal — Trademark Decisions and Proceedings (read-only).
 * Separate credential and host from TSDR. Never TEAS, payments, or record mutation.
 */
import {
  USPTO_ODP_API_ORIGIN,
  USPTO_ODP_AUTH_PROBE_PATH,
  USPTO_ODP_MONITOR_MAX_PAGES,
  USPTO_ODP_MONITOR_PAGE_SIZE,
  USPTO_ODP_SERIAL_PROBE_PATH,
  classifyOdpHttpResponse,
  fingerprintOdpDecisions,
  odpClassificationIsLive,
  odpDecisionBag,
  odpSerialSearchPath,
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
  startedAt: string;
  finishedAt: string;
  generation: number;
  stale: boolean;
  payload: unknown | null;
  fingerprint: string | null;
  requestIdentifier: string | null;
  errorDetails: unknown;
  contentType: string | null;
  bodyKind: OdpClassificationResult["bodyKind"];
};

const odpProbeGeneration: Record<OdpProbeKind, number> = { auth: 0, serial: 0 };

export function resetOdpProbeGenerations(): void {
  odpProbeGeneration.auth = 0;
  odpProbeGeneration.serial = 0;
}

export function currentOdpProbeGeneration(kind: OdpProbeKind): number {
  return odpProbeGeneration[kind];
}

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
  startedAt: string,
  finishedAt: string,
  generation: number,
  classified: OdpClassificationResult,
  httpStatus: number | null,
  contentType: string | null,
  path = probePath(kind),
): OdpReadResult {
  const rec =
    classified.parsedJson && typeof classified.parsedJson === "object"
      ? (classified.parsedJson as Record<string, unknown>)
      : null;
  const bagCount = classified.parsedJson ? odpDecisionBag(classified.parsedJson).length : 0;
  const count = rec && typeof rec.count === "number" ? rec.count : bagCount || null;
  const live = odpClassificationIsLive(classified.classification);
  const fingerprint = classified.parsedJson && live ? fingerprintOdpDecisions(classified.parsedJson).slice(0, 8000) : null;
  const stale = generation !== odpProbeGeneration[kind];
  return {
    ok: live,
    kind,
    path,
    classification: classified.classification,
    connectivity: classified.connectivity,
    httpStatus,
    error: live ? null : classified.message,
    count: live ? count ?? bagCount : count,
    fetchedAt: startedAt,
    startedAt,
    finishedAt,
    generation,
    stale,
    payload: classified.parsedJson,
    fingerprint,
    requestIdentifier: classified.requestIdentifier,
    errorDetails: classified.errorDetails,
    contentType,
    bodyKind: classified.bodyKind,
  };
}

async function fetchOdpSearchPage(path: string, kind: OdpProbeKind, startedAt: string, generation: number): Promise<OdpReadResult> {
  const key = odpKey();
  if (!key) {
    return classifiedResult(
      kind,
      startedAt,
      new Date().toISOString(),
      generation,
      classifyOdpHttpResponse({ httpStatus: null, contentType: null, bodyText: "", missingKey: true }),
      null,
      null,
      path,
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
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
    return classifiedResult(kind, startedAt, new Date().toISOString(), generation, classified, response.status, contentType, path);
  } catch (error) {
    const timeout = error instanceof Error && error.name === "AbortError";
    return classifiedResult(
      kind,
      startedAt,
      new Date().toISOString(),
      generation,
      classifyOdpHttpResponse({
        httpStatus: null,
        contentType: null,
        bodyText: "",
        timeout,
      }),
      null,
      null,
      path,
    );
  } finally {
    clearTimeout(timer);
  }
}

function mergeSerialPages(pages: OdpReadResult[], startedAt: string, generation: number): OdpReadResult {
  const last = pages[pages.length - 1];
  const bag: Array<Record<string, unknown>> = [];
  for (const page of pages) {
    if (page.payload) bag.push(...odpDecisionBag(page.payload));
  }
  const countField = pages
    .map((page) => {
      const rec = page.payload && typeof page.payload === "object" && !Array.isArray(page.payload)
        ? (page.payload as Record<string, unknown>)
        : null;
      return rec && typeof rec.count === "number" ? rec.count : null;
    })
    .find((value) => value != null);
  const payload = { count: countField ?? bag.length, trademarkDecisionsDataBag: bag };
  const found = bag.length > 0 || (countField ?? 0) > 0;
  const live = pages.every((page) => odpClassificationIsLive(page.classification));
  const classification: OdpProbeClassification = !live
    ? last.classification
    : found
      ? "connected_records_found"
      : "connected_no_matching_records";
  const finishedAt = last.finishedAt;
  const stale = generation !== odpProbeGeneration.serial;
  return {
    ...last,
    classification,
    connectivity: odpClassificationIsLive(classification) ? "live_read" : "unverified",
    ok: odpClassificationIsLive(classification),
    error: odpClassificationIsLive(classification) ? null : last.error,
    count: countField ?? bag.length,
    payload,
    fingerprint: odpClassificationIsLive(classification) ? fingerprintOdpDecisions(payload).slice(0, 8000) : null,
    fetchedAt: startedAt,
    startedAt,
    finishedAt,
    generation,
    stale,
    path: USPTO_ODP_SERIAL_PROBE_PATH,
  };
}

export async function fetchOdpTrademarkDecisions(
  kind: OdpProbeKind = "serial",
): Promise<OdpReadResult> {
  const startedAt = new Date().toISOString();
  const generation = ++odpProbeGeneration[kind];
  if (kind === "auth") {
    return fetchOdpSearchPage(USPTO_ODP_AUTH_PROBE_PATH, kind, startedAt, generation);
  }

  const pages: OdpReadResult[] = [];
  for (let pageIndex = 0; pageIndex < USPTO_ODP_MONITOR_MAX_PAGES; pageIndex += 1) {
    if (generation !== odpProbeGeneration.serial) {
      const last = pages[0];
      return last
        ? { ...last, stale: true, finishedAt: new Date().toISOString() }
        : classifiedResult(
            kind,
            startedAt,
            new Date().toISOString(),
            generation,
            classifyOdpHttpResponse({ httpStatus: null, contentType: null, bodyText: "" }),
            null,
            null,
          );
    }
    const offset = pageIndex * USPTO_ODP_MONITOR_PAGE_SIZE;
    const path = odpSerialSearchPath(offset, USPTO_ODP_MONITOR_PAGE_SIZE);
    const page = await fetchOdpSearchPage(path, kind, startedAt, generation);
    pages.push(page);
    if (page.stale || generation !== odpProbeGeneration.serial) {
      return { ...page, stale: true };
    }
    if (!odpClassificationIsLive(page.classification)) {
      return page;
    }
    const bag = page.payload ? odpDecisionBag(page.payload) : [];
    if (page.classification === "connected_no_matching_records" && bag.length === 0 && pageIndex === 0) {
      return page;
    }
    if (bag.length < USPTO_ODP_MONITOR_PAGE_SIZE) {
      break;
    }
  }
  if (pages.length === 1) return { ...pages[0], path: USPTO_ODP_SERIAL_PROBE_PATH };
  return mergeSerialPages(pages, startedAt, generation);
}
