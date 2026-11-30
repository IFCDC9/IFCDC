/**
 * Authorized USPTO TSDR read-only client.
 * GET casestatus / casedocs only. Never TEAS, payments, or record mutation.
 */
import {
  USPTO_TSDR_API_ORIGIN,
  USPTO_TSDR_DOCS_PDF_PATH,
  USPTO_TSDR_DOCS_XML_PATH,
  USPTO_TSDR_STATUS_JSON_PATH,
  classifyTsdrHttpFailure,
} from "../../shared/ifcdcIntellectualProperty";

export type TsdrReadResult = {
  ok: boolean;
  connectivity: "unverified" | "live_read";
  httpStatus: number | null;
  latencyMs: number;
  error: string | null;
  payload: unknown | null;
  fetchedAt: string;
};

const TSDR_TIMEOUT_MS = 12_000;

function apiKey(): string {
  // TSDR key only. ODP X-API-KEY credentials are not interchangeable.
  return (process.env.USPTO_TSDR_API_KEY || "").trim();
}

export function tsdrKeyConfigured(): boolean {
  return Boolean(apiKey());
}

async function tsdrGet(path: string, accept: string): Promise<TsdrReadResult> {
  const fetchedAt = new Date().toISOString();
  const key = apiKey();
  if (!key) {
    return {
      ok: false,
      connectivity: "unverified",
      httpStatus: null,
      latencyMs: 0,
      error: "USPTO_TSDR_API_KEY is not configured — status unverified.",
      payload: null,
      fetchedAt,
    };
  }

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TSDR_TIMEOUT_MS);
  try {
    const response = await fetch(`${USPTO_TSDR_API_ORIGIN}${path}`, {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: accept,
        "USPTO-API-KEY": key,
      },
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        ok: false,
        connectivity: "unverified",
        httpStatus: response.status,
        latencyMs,
        error: classifyTsdrHttpFailure(response.status, false),
        payload: null,
        fetchedAt,
      };
    }
    const text = await response.text();
    let payload: unknown = text;
    if (accept.includes("json")) {
      try {
        payload = JSON.parse(text);
      } catch {
        return {
          ok: false,
          connectivity: "unverified",
          httpStatus: response.status,
          latencyMs,
          error: "TSDR JSON could not be parsed — status unverified.",
          payload: null,
          fetchedAt,
        };
      }
    }
    return {
      ok: true,
      connectivity: "live_read",
      httpStatus: response.status,
      latencyMs,
      error: null,
      payload,
      fetchedAt,
    };
  } catch (error) {
    const timeout = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      connectivity: "unverified",
      httpStatus: null,
      latencyMs: Date.now() - started,
      error: classifyTsdrHttpFailure(null, timeout),
      payload: null,
      fetchedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTsdrCaseStatus(): Promise<TsdrReadResult> {
  return tsdrGet(USPTO_TSDR_STATUS_JSON_PATH, "application/json");
}

export async function fetchTsdrDocumentIndex(): Promise<TsdrReadResult> {
  return tsdrGet(USPTO_TSDR_DOCS_XML_PATH, "application/xml, text/xml");
}

export async function fetchTsdrDocumentBundlePdf(): Promise<TsdrReadResult & { bytes: Buffer | null; contentType: string | null }> {
  const fetchedAt = new Date().toISOString();
  const key = apiKey();
  if (!key) {
    return {
      ok: false,
      connectivity: "unverified",
      httpStatus: null,
      latencyMs: 0,
      error: "USPTO_TSDR_API_KEY is not configured — document retrieval unverified.",
      payload: null,
      fetchedAt,
      bytes: null,
      contentType: null,
    };
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TSDR_TIMEOUT_MS);
  try {
    const response = await fetch(`${USPTO_TSDR_API_ORIGIN}${USPTO_TSDR_DOCS_PDF_PATH}`, {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/pdf",
        "USPTO-API-KEY": key,
      },
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        ok: false,
        connectivity: "unverified",
        httpStatus: response.status,
        latencyMs,
        error: classifyTsdrHttpFailure(response.status, false),
        payload: null,
        fetchedAt,
        bytes: null,
        contentType: response.headers.get("content-type"),
      };
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") || "";
    const looksPdf = contentType.includes("pdf") || buffer.subarray(0, 5).toString("utf8") === "%PDF-";
    if (!looksPdf) {
      return {
        ok: false,
        connectivity: "unverified",
        httpStatus: response.status,
        latencyMs,
        error: "TSDR document bundle was not a PDF — status unverified.",
        payload: null,
        fetchedAt,
        bytes: null,
        contentType,
      };
    }
    return {
      ok: true,
      connectivity: "live_read",
      httpStatus: response.status,
      latencyMs,
      error: null,
      payload: null,
      fetchedAt,
      bytes: buffer,
      contentType,
    };
  } catch (error) {
    const timeout = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      connectivity: "unverified",
      httpStatus: null,
      latencyMs: Date.now() - started,
      error: classifyTsdrHttpFailure(null, timeout),
      payload: null,
      fetchedAt,
      bytes: null,
      contentType: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function parseDocumentIndexXml(xml: string): Array<{ title: string; date: string | null; code: string | null }> {
  const docs: Array<{ title: string; date: string | null; code: string | null }> = [];
  const blocks = xml.match(/<(?:ns2:)?document\b[\s\S]*?<\/(?:ns2:)?document>/gi) || [];
  for (const block of blocks.slice(0, 80)) {
    const title =
      block.match(/<(?:ns2:)?documentName[^>]*>([^<]+)</i)?.[1]?.trim() ||
      block.match(/<(?:ns2:)?descriptionText[^>]*>([^<]+)</i)?.[1]?.trim() ||
      "USPTO document";
    const date =
      block.match(/<(?:ns2:)?mailRoomDate[^>]*>([^<]+)</i)?.[1]?.trim() ||
      block.match(/<(?:ns2:)?officialDate[^>]*>([^<]+)</i)?.[1]?.trim() ||
      null;
    const code = block.match(/<(?:ns2:)?documentCode[^>]*>([^<]+)</i)?.[1]?.trim() || null;
    docs.push({ title, date, code });
  }
  return docs;
}
