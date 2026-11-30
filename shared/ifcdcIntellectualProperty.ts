/**
 * IFCDC trademark facts and ® / ℠ gating.
 * Official facts only — do not invent registration or partner status.
 */

export const IFCDC_WORD_MARK = "IFCDC";
export const IFCDC_WEBSITE = "https://ifcdc.org";
export const IFCDC_TRADEMARK_SERIAL = "99748115";
export const IFCDC_TRADEMARK_CLASS = "041";

/** Public TSDR case-status viewer (serial search). */
export const USPTO_TSDR_PUBLIC_URL =
  "https://tsdr.uspto.gov/#caseNumber=99748115&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch";

/** Public trademark assignment search by serial. */
export const USPTO_ASSIGNMENT_PUBLIC_URL =
  "https://assignment.uspto.gov/trademark/index.html#/trademark/search/resultFilter?searchInput=99748115&searchType=SERIAL_NUMBER";

/** Authorized read-only TSDR API (casestatus / casedocs). Separate from ODP. */
export const USPTO_TSDR_API_ORIGIN = "https://tsdrapi.uspto.gov";

export const USPTO_TSDR_STATUS_JSON_PATH = `/ts/cd/casestatus/sn${IFCDC_TRADEMARK_SERIAL}/info.json`;
export const USPTO_TSDR_DOCS_XML_PATH = `/ts/cd/casedocs/bundle.xml?sn=${IFCDC_TRADEMARK_SERIAL}`;
/** Official all-documents PDF (TSDR user guide). Rate-limited; Founder/manual + daily schedule only. */
export const USPTO_TSDR_DOCS_PDF_PATH = `/ts/cd/casedocs/bundle.pdf?sn=${IFCDC_TRADEMARK_SERIAL}`;

/**
 * Official ODP Trademark Decisions and Proceedings search (fetched 2026-11-30):
 * https://data.uspto.gov/apis/trademark-decisions/search
 * Endpoint: GET/POST https://api.uspto.gov/api/v1/trademark/decision-proceeding/search
 * Catalog: all parameters optional; empty requests return top 25 by Decision Action Date desc.
 * Pagination query `offset` / `limit` is documented in ODP simplified syntax (default limit 25).
 * Auth probe: documented empty search limited to 1 record — not IFCDC-specific, does not use TSDR.
 * Serial monitoring: serialNumber:99748115 with documented page size (not limit=1), paginate until complete or cap.
 * HTTP 404 is a documented search status. JSON 404 is authenticated empty search ONLY with explicit
 * empty-search evidence (errorDetails / “No matching records found” and/or documented empty-search fields,
 * plus requestIdentifier when present). JSON 404 without that evidence is unclassified. HTML/SPA 404 is
 * a gateway miss. HTTP 200 is Connected only after ODP search-envelope schema validation.
 */
export const USPTO_ODP_API_ORIGIN = "https://api.uspto.gov";
export const USPTO_ODP_TMD_SEARCH_PATH = "/api/v1/trademark/decision-proceeding/search";
/** Official catalog empty request + documented `limit` (not an IFCDC serial query). Auth test only. */
export const USPTO_ODP_AUTH_PROBE_PATH = `${USPTO_ODP_TMD_SEARCH_PATH}?limit=1`;
/** Documented default page size for Trademark Decisions search (catalog: empty request returns top 25). */
export const USPTO_ODP_MONITOR_PAGE_SIZE = 25;
/** Safety cap for serial monitoring pages (25 × 20 = 500 records). */
export const USPTO_ODP_MONITOR_MAX_PAGES = 20;

export function odpSerialSearchPath(offset = 0, limit = USPTO_ODP_MONITOR_PAGE_SIZE): string {
  const page = Math.max(1, Math.min(100, Math.floor(limit) || USPTO_ODP_MONITOR_PAGE_SIZE));
  const start = Math.max(0, Math.floor(offset) || 0);
  return `${USPTO_ODP_TMD_SEARCH_PATH}?q=serialNumber:${IFCDC_TRADEMARK_SERIAL}&offset=${start}&limit=${page}`;
}

/** First monitoring page — documented offset/limit, never limit=1. */
export const USPTO_ODP_SERIAL_PROBE_PATH = odpSerialSearchPath(0, USPTO_ODP_MONITOR_PAGE_SIZE);
export const USPTO_ODP_TMD_PUBLIC_URL = "https://data.uspto.gov/apis/trademark-decisions/search";
export const USPTO_ODP_MANAGE_KEY_URL = "https://data.uspto.gov/apis";

export type OdpProbeKind = "auth" | "serial";
export type OdpProbeClassification =
  | "connected_records_found"
  | "connected_no_matching_records"
  | "authentication_failed"
  | "endpoint_unavailable"
  | "rate_limited"
  | "unverified";

export type OdpClassificationResult = {
  classification: OdpProbeClassification;
  connectivity: "unverified" | "live_read";
  requestIdentifier: string | null;
  errorDetails: unknown;
  parsedJson: unknown | null;
  bodyKind: "json" | "html" | "empty" | "other";
  message: string;
};

export function odpClassificationLabel(classification: OdpProbeClassification): string {
  switch (classification) {
    case "connected_records_found":
      return "Connected — records found";
    case "connected_no_matching_records":
      return "Connected — no matching records";
    case "authentication_failed":
      return "Authentication failed";
    case "endpoint_unavailable":
      return "Endpoint unavailable";
    case "rate_limited":
      return "Rate limited";
    default:
      return "Unverified";
  }
}

export function odpClassificationIsLive(classification: OdpProbeClassification): boolean {
  return classification === "connected_records_found" || classification === "connected_no_matching_records";
}

function looksLikeHtmlBody(contentType: string | null, bodyText: string): boolean {
  if (/text\/html|application\/xhtml/i.test(contentType || "")) return true;
  const head = bodyText.trimStart().slice(0, 280).toLowerCase();
  return head.startsWith("<!doctype") || head.startsWith("<html") || /<title[\s>]/.test(head);
}

function looksLikeUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}

export function sanitizeOdpPublicSnippet(value: unknown, depth = 0): unknown {
  if (depth > 4) return null;
  if (value == null) return null;
  if (typeof value === "string") return value.slice(0, 500);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 8).map((item) => sanitizeOdpPublicSnippet(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (/key|secret|token|authorization|password/i.test(key)) continue;
      out[key] = sanitizeOdpPublicSnippet(nested, depth + 1);
    }
    return out;
  }
  return null;
}

function odpJsonErrorBlob(rec: Record<string, unknown>): string {
  const parts = [rec.message, rec.detailedMessage, rec.error, rec.errorDetails, rec.code]
    .map((part) => (typeof part === "string" ? part : part != null ? JSON.stringify(part) : ""))
    .join(" ");
  return parts.toLowerCase();
}

function extractOdpRequestIdentifier(rec: Record<string, unknown>): string | null {
  const raw = rec.requestIdentifier ?? rec.request_identifier ?? rec.requestId;
  const text = typeof raw === "string" ? raw.trim() : "";
  return text || null;
}

function extractOdpErrorDetails(rec: Record<string, unknown>): unknown {
  if (rec.errorDetails != null) return sanitizeOdpPublicSnippet(rec.errorDetails);
  if (rec.detailedMessage != null) return sanitizeOdpPublicSnippet(rec.detailedMessage);
  return null;
}

const ODP_EMPTY_SEARCH_PHRASE =
  /no matching records found|no records?( were)? found|no results found/i;

function odpEmptySearchEvidenceText(rec: Record<string, unknown>, blob: string): string {
  const details = rec.errorDetails;
  const detailsText =
    typeof details === "string"
      ? details
      : details != null
        ? JSON.stringify(details)
        : "";
  const detailed = typeof rec.detailedMessage === "string" ? rec.detailedMessage : "";
  return `${detailsText} ${detailed} ${blob}`;
}

/** Documented USPTO empty-search signals — not a generic HTTP 404 envelope. */
export function odpJson404HasEmptySearchEvidence(rec: Record<string, unknown>, blob = ""): boolean {
  if (/invalid (endpoint|url|path|host)|not implemented|unknown route|cannot (get|post)/i.test(blob)) {
    return false;
  }
  const evidence = odpEmptySearchEvidenceText(rec, blob);
  if (!ODP_EMPTY_SEARCH_PHRASE.test(evidence)) return false;
  const requestIdentifier = extractOdpRequestIdentifier(rec);
  if (requestIdentifier && !looksLikeUuid(requestIdentifier) && requestIdentifier.length < 8) return false;
  return rec.errorDetails != null || Boolean(rec.detailedMessage) || ODP_EMPTY_SEARCH_PHRASE.test(evidence);
}

function json404IsEmptySearch(rec: Record<string, unknown>, blob: string): boolean {
  return odpJson404HasEmptySearchEvidence(rec, blob);
}

/**
 * Official ODP Trademark Decisions search envelope (catalog / OpenAPI-style fields):
 * a proceedings array, or an object with trademarkDecisionsDataBag / results and/or numeric count.
 */
export function isOdpSearchEnvelope(parsed: unknown): boolean {
  if (Array.isArray(parsed)) {
    return parsed.every((item) => item != null && typeof item === "object");
  }
  const rec = asRecord(parsed);
  if (!rec) return false;
  if (odpResultsArray(rec) != null) return true;
  return typeof rec.count === "number" && Number.isFinite(rec.count);
}

function odpResultsArray(rec: Record<string, unknown>): unknown[] | null {
  for (const key of Object.keys(rec)) {
    const lower = key.toLowerCase();
    if (
      lower.includes("trademarkdecisionsdatabag") ||
      lower === "trademarkdecisionbag" ||
      lower === "results" ||
      lower === "decisionproceedings" ||
      lower === "proceedings"
    ) {
      const bag = rec[key];
      if (Array.isArray(bag)) return bag;
    }
  }
  return null;
}

export function classifyOdpHttpResponse(input: {
  httpStatus: number | null;
  contentType: string | null;
  bodyText: string;
  timeout?: boolean;
  missingKey?: boolean;
}): OdpClassificationResult {
  if (input.missingKey) {
    return {
      classification: "authentication_failed",
      connectivity: "unverified",
      requestIdentifier: null,
      errorDetails: null,
      parsedJson: null,
      bodyKind: "empty",
      message:
        "USPTO_ODP_API_KEY is not configured — Trademark Decisions and Proceedings unverified. ODP keys are not TSDR keys.",
    };
  }
  if (input.timeout) {
    return {
      classification: "endpoint_unavailable",
      connectivity: "unverified",
      requestIdentifier: null,
      errorDetails: null,
      parsedJson: null,
      bodyKind: "empty",
      message: "ODP request timed out — endpoint unavailable. Decisions unverified.",
    };
  }

  const bodyText = input.bodyText || "";
  const trimmed = bodyText.trim();
  let parsedJson: unknown | null = null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      parsedJson = JSON.parse(trimmed) as unknown;
    } catch {
      parsedJson = null;
    }
  }
  const html = looksLikeHtmlBody(input.contentType, bodyText);
  const bodyKind: OdpClassificationResult["bodyKind"] = html
    ? "html"
    : parsedJson != null
      ? "json"
      : trimmed
        ? "other"
        : "empty";
  const rec = parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)
    ? (parsedJson as Record<string, unknown>)
    : null;
  const requestIdentifier = rec ? extractOdpRequestIdentifier(rec) : null;
  const errorDetails = rec ? extractOdpErrorDetails(rec) : null;
  const blob = rec ? odpJsonErrorBlob(rec) : "";
  const status = input.httpStatus;

  const base = {
    requestIdentifier,
    errorDetails,
    parsedJson,
    bodyKind,
  };

  if (status === 401 || status === 403) {
    return {
      ...base,
      classification: "authentication_failed",
      connectivity: "unverified",
      message: `ODP authorization failed (HTTP ${status}) — decisions unverified. Do not send this key to tsdrapi.uspto.gov.`,
    };
  }
  if (status === 429) {
    return {
      ...base,
      classification: "rate_limited",
      connectivity: "unverified",
      message: "ODP rate limited (HTTP 429) — decisions unverified.",
    };
  }
  if (status != null && status >= 500) {
    return {
      ...base,
      classification: "endpoint_unavailable",
      connectivity: "unverified",
      message: `ODP server error (HTTP ${status}) — endpoint unavailable.`,
    };
  }
  if (html) {
    return {
      ...base,
      bodyKind: "html",
      classification: "endpoint_unavailable",
      connectivity: "unverified",
      message: `ODP HTTP ${status ?? "unknown"} returned HTML (gateway/SPA), not an ODP JSON search body — endpoint unavailable. HTTP 404 is not classified as empty search.`,
    };
  }

  if (status === 200) {
    if (bodyKind !== "json" || parsedJson == null || !isOdpSearchEnvelope(parsedJson)) {
      return {
        ...base,
        classification: bodyKind === "html" || bodyKind === "empty" ? "endpoint_unavailable" : "unverified",
        connectivity: "unverified",
        message:
          bodyKind !== "json"
            ? "ODP HTTP 200 was not an ODP JSON search body — not connected."
            : "ODP HTTP 200 JSON did not match the Trademark Decisions search envelope (proceedings array or documented count/results fields) — not connected.",
      };
    }
    const envelopeRec = rec;
    const bagLen = envelopeRec ? odpDecisionBag(envelopeRec).length : Array.isArray(parsedJson) ? parsedJson.length : 0;
    const count = envelopeRec && typeof envelopeRec.count === "number" ? envelopeRec.count : bagLen;
    const found = count > 0 || bagLen > 0;
    return {
      ...base,
      classification: found ? "connected_records_found" : "connected_no_matching_records",
      connectivity: "live_read",
      message: found
        ? `Connected — records found (HTTP 200 schema-valid search envelope, count ${count}).`
        : "Connected — no matching records (HTTP 200 schema-valid empty search after authentication).",
    };
  }

  if (status === 404) {
    if (bodyKind === "json" && rec && json404IsEmptySearch(rec, blob)) {
      return {
        ...base,
        classification: "connected_no_matching_records",
        connectivity: "live_read",
        message: `Connected — no matching records (ODP JSON HTTP 404 with documented empty-search evidence${requestIdentifier ? `, requestIdentifier ${requestIdentifier}` : ""}). Not an authentication failure.`,
      };
    }
    return {
      ...base,
      classification: bodyKind === "html" || bodyKind === "empty" || bodyKind === "other" ? "endpoint_unavailable" : "unverified",
      connectivity: "unverified",
      message:
        bodyKind === "json"
          ? "ODP HTTP 404 JSON is unclassified (missing documented empty-search evidence such as errorDetails “No matching records found”). Not connected-empty. Endpoint not treated as authenticated empty search."
          : "ODP HTTP 404 body is not ODP JSON — endpoint unavailable. Not classified as empty search.",
    };
  }

  return {
    ...base,
    classification: "unverified",
    connectivity: "unverified",
    message: status != null ? `ODP HTTP ${status} — decisions unverified.` : "ODP read failed — decisions unverified.",
  };
}
/** USPTO Intent-to-Use forms (TMEP 1108.01 note: six-month periods from original NOA issue date). */
export const USPTO_ITU_FORMS_URL = "https://www.uspto.gov/trademarks/apply/intent-use-itu-forms";

/**
 * Confirmed TSDR Notice of Allowance issue date for serial 99748115.
 * Authority: confirmed USPTO fact (TSDR Status + Documents).
 */
export const IFCDC_NOA_DATE_CONFIRMED = "2026-10-13";
/**
 * Initial SOU or extension window end: NOA + 6 months with zero granted extensions.
 * Authority: calculated_deadline from confirmed NOA (TMEP 1108.01 / 37 C.F.R. §2.89) — not USPTO-stated
 * filing-requirement text unless a live TSDR payload includes that due date.
 */
export const IFCDC_INITIAL_SOU_OR_EXTENSION_DUE_CALCULATED = "2027-04-13";
/** Statutory maximum SOU period: 36 months from original NOA (five six-month extensions). */
export const SOU_MAX_EXTENSIONS = 5;
export const CONNECTION_TEST_COOLDOWN_MS = 60_000;
export const FOUNDER_IMPORT_MAX_BYTES = 15 * 1024 * 1024;
/** Official TSDR key manager (still cited by live tsdrapi 401 body). MyUSPTO SPA; sign in first. */
export const USPTO_TSDR_API_MANAGER_URL = "https://account.uspto.gov/api-manager/";
export const USPTO_TSDR_FAQ_URL = "https://tsdr.uspto.gov/faqview";
export const USPTO_TSDR_BULK_DATA_URL =
  "https://www.uspto.gov/trademarks/apply/check-status-view-documents/trademark-bulk-data";
export const USPTO_TSDR_KEY_GUIDE_PDF_URL =
  "https://www.uspto.gov/sites/default/files/documents/tm-enterprise-api-user-guide-v2.pdf";
export const USPTO_TSDR_HELP_EMAIL = "APIhelp@uspto.gov";

export const SOU_OR_EXTENSION_DEADLINE_ID = "sou-or-extension-after-noa";
export const DEADLINE_ALERT_WINDOWS_DAYS = [30, 14, 7] as const;

export const GENUINE_EVIDENCE_URLS = [
  "https://ifcdc.org/",
  "https://ifcdc.org/programs",
] as const;

export const MIN_TSDR_MANUAL_REFRESH_MS = 60_000;
export const MIN_TSDR_SCHEDULED_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const ALLOWED_EVIDENCE_HOSTS = ["ifcdc.org", "www.ifcdc.org"] as const;

export type TsdrConnectivity = "unverified" | "live_read";
export type PublicMarkSymbol = "℠" | "®";
/** HQ/AURA labeling — never present calculated math as a USPTO-confirmed requirement. */
export type IpFactAuthority = "confirmed_uspto" | "calculated_deadline" | "recommendation" | "unverified";
/** How the NOA date was verified — imported PDFs/XML are never live TSDR API. */
export type IpNoaVerificationMethod = "live_tsdr_api" | "manual_founder_verification" | "unverified";

export type TrademarkSymbolGate = {
  serialNumber: string;
  /** From official TSDR payload only — never the application serial. */
  registrationNumber: string | null;
  registrationDate: string | null;
  founderApprovedRegisteredSymbol: boolean;
};

export function isRegistrationNumber(value: string | null | undefined, serial = IFCDC_TRADEMARK_SERIAL): boolean {
  const n = String(value ?? "").replace(/\D/g, "");
  if (!n) return false;
  if (n === String(serial).replace(/\D/g, "")) return false;
  return n.length >= 6 && n.length <= 8;
}

export function canEnableRegisteredSymbol(gate: TrademarkSymbolGate): { ok: boolean; reason: string } {
  if (!isRegistrationNumber(gate.registrationNumber, gate.serialNumber)) {
    return {
      ok: false,
      reason:
        "A USPTO registration number from a live TSDR read is required. Serial 99748115 is an application serial, not a registration number.",
    };
  }
  if (!String(gate.registrationDate ?? "").trim()) {
    return { ok: false, reason: "An official USPTO registration date from a live TSDR read is required before ®." };
  }
  if (!gate.founderApprovedRegisteredSymbol) {
    return { ok: false, reason: "Founder-exclusive approval is required before enabling ®." };
  }
  return { ok: true, reason: "Registered symbol may be displayed." };
}

export function publicMarkSymbol(gate: TrademarkSymbolGate): PublicMarkSymbol {
  return canEnableRegisteredSymbol(gate).ok ? "®" : "℠";
}

export function publicMarkDisplay(gate: TrademarkSymbolGate): string {
  return `${IFCDC_WORD_MARK}${publicMarkSymbol(gate)}`;
}

export function isAllowedEvidenceUrl(input: string): boolean {
  try {
    const url = new URL(input);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return (ALLOWED_EVIDENCE_HOSTS as readonly string[]).includes(host);
  } catch {
    return false;
  }
}

export function classifyTsdrHttpFailure(status: number | null, timeout: boolean): string {
  if (timeout) return "TSDR request timed out — status unverified.";
  if (status === 401 || status === 403) return "TSDR authorization failed — status unverified.";
  if (status === 429) return "TSDR rate limited — status unverified.";
  if (status != null && status >= 500) return "TSDR server error — status unverified.";
  if (status != null && status >= 400) return `TSDR HTTP ${status} — status unverified.`;
  return "TSDR read failed — status unverified.";
}

export function extractPlain(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const t = value.trim();
    return t || null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    for (const key of ["value", "$", "_", "text", "content"]) {
      const nested = extractPlain(rec[key]);
      if (nested) return nested;
    }
  }
  return null;
}

function walkFind(node: unknown, keys: string[]): string | null {
  if (node == null) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = walkFind(item, keys);
      if (found) return found;
    }
    return null;
  }
  if (typeof node !== "object") return null;
  const rec = node as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (keys.includes(key.toLowerCase())) {
      const plain = extractPlain(rec[key]);
      if (plain) return plain;
    }
  }
  for (const value of Object.values(rec)) {
    const found = walkFind(value, keys);
    if (found) return found;
  }
  return null;
}

export function parseTsdrSnapshot(payload: unknown): {
  markText: string | null;
  serialNumber: string | null;
  statusText: string | null;
  statusCode: string | null;
  registrationNumber: string | null;
  registrationDate: string | null;
  filingDate: string | null;
  classNumber: string | null;
  goodsServices: string | null;
  noticeOfAllowanceDate: string | null;
  publicationDate: string | null;
  statementOfUseDate: string | null;
  extensionGrantedDate: string | null;
  abandonmentDate: string | null;
  grantedExtensionCount: number;
} {
  const keys = (names: string[]) => walkFind(payload, names.map((n) => n.toLowerCase()));
  return {
    markText: keys(["markelement", "markelementtext", "wordmark", "markidentification"]),
    serialNumber: keys(["serialnumber", "applicationserialnumber"]),
    statusText: keys(["status", "statusdescription", "markcurrentstatusinternaldescriptiontext"]),
    statusCode: keys(["statuscode", "markcurrentstatusexternaldescriptiontext"]),
    registrationNumber: keys(["registrationnumber"]),
    registrationDate: keys(["registrationdate"]),
    filingDate: keys(["filingdate", "applicationdate"]),
    classNumber: keys(["internationalclass", "internationalclassnumber", "classnumber"]),
    goodsServices: keys(["goodsservicesdescriptiontext", "goodsandservices", "descriptionofgoodsandservices"]),
    noticeOfAllowanceDate: keys(["noticeofallowancedate", "noadate", "noticeofallowanceissuedate"]),
    publicationDate: keys(["publicationdate", "officialgazettedate"]),
    statementOfUseDate: keys([
      "statementofusedate",
      "soufileddate",
      "dateofstatementofuse",
      "statementofusefilingdate",
    ]),
    extensionGrantedDate: keys([
      "extensionoftimegranteddate",
      "extensiongranteddate",
      "extenddate",
    ]),
    abandonmentDate: keys(["abandonmentdate", "abandonmentdateof", "dateabandoned"]),
    grantedExtensionCount: countGrantedSouExtensions(payload),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function walkNumeric(node: unknown, keys: string[]): number | null {
  if (node == null) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = walkNumeric(item, keys);
      if (found != null) return found;
    }
    return null;
  }
  const rec = asRecord(node);
  if (!rec) return null;
  for (const key of Object.keys(rec)) {
    if (keys.includes(key.toLowerCase())) {
      const n = Number(extractPlain(rec[key]));
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  for (const value of Object.values(rec)) {
    const found = walkNumeric(value, keys);
    if (found != null) return found;
  }
  return null;
}

/**
 * Count granted SOU extensions from official TSDR events/fields.
 * Dates of filing or grant are identifiers only — they do not rebase the six-month clock.
 */
function eventLooksLikeGrantedSouExtension(blob: string): boolean {
  const text = blob.toLowerCase();
  if (!/extension of time/.test(text) && !/\bsou extension\b/.test(text)) return false;
  if (/\b(denied|abandoned|withdrawn|not granted)\b/.test(text)) return false;
  const granted = /\b(granted|grant)\b/.test(text);
  const filedOnly = /\b(filed|pending|submitted|requested|request for extension)\b/.test(text);
  if (filedOnly && !granted) return false;
  return granted;
}

export function countGrantedSouExtensions(payload: unknown): number {
  const explicit = walkNumeric(payload, [
    "grantedextensioncount",
    "numberofextensionsgranted",
    "extensionsgranted",
  ]);
  const grantIds = new Set<string>();
  const visit = (node: unknown): void => {
    if (node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const rec = asRecord(node);
    if (!rec) return;
    const blob = Object.values(rec)
      .map((v) => (typeof v === "string" || typeof v === "number" ? String(v) : ""))
      .join(" ")
      .toLowerCase();
    if (eventLooksLikeGrantedSouExtension(blob)) {
      const id =
        extractPlain(rec.documentidentifier) ||
        extractPlain(rec.id) ||
        extractPlain(rec.eventcode) ||
        extractPlain(rec.documentcode) ||
        `${extractPlain(rec.date) || extractPlain(rec.officialdate) || ""}|${blob.slice(0, 80)}`;
      grantIds.add(id);
    }
    for (const value of Object.values(rec)) visit(value);
  };
  visit(payload);
  const fromEvents = grantIds.size;
  const fromDate = walkFind(payload, [
    "extensionoftimegranteddate",
    "extensiongranteddate",
    "extenddate",
  ])
    ? 1
    : 0;
  const n = Math.max(explicit ?? 0, fromEvents, fromDate);
  return Math.max(0, Math.min(SOU_MAX_EXTENSIONS, Math.floor(n)));
}

/** Parse an official USPTO XML Notice of Allowance date. Never treats PDF bytes as live TSDR. */
export function extractNoticeOfAllowanceDateFromOfficialXml(xml: string): string | null {
  const text = String(xml ?? "");
  const tagged = text.match(/<[^>]*noticeofallowancedate[^>]*>([^<]+)</i);
  if (tagged?.[1]) return normalizeUsptoDate(tagged[1]);
  const labeled = text.match(/notice of allowance[^0-9]{0,48}((?:19|20)\d{2}[-/]?\d{1,2}[-/]?\d{1,2})/i);
  if (labeled?.[1]) return normalizeUsptoDate(labeled[1]);
  return null;
}

/** Normalize USPTO date strings (YYYYMMDD, YYYY-MM-DD, Mon. DD, YYYY) to YYYY-MM-DD. */
export function normalizeUsptoDate(value: string | null | undefined): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const compact = raw.replace(/\D/g, "");
  if (compact.length >= 8) {
    const y = Number(compact.slice(0, 4));
    const m = Number(compact.slice(4, 6));
    const d = Number(compact.slice(6, 8));
    if (y >= 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  const dt = new Date(parsed);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Calendar-month add in UTC (NOA Oct 13, 2026 + 6 months → Apr 13, 2027). */
export function addCalendarMonthsUtc(isoDate: string, months: number): string | null {
  const normalized = normalizeUsptoDate(isoDate);
  if (!normalized) return null;
  const [y, m, d] = normalized.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCMonth(date.getUTCMonth() + months);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/**
 * TMEP §1108.01 / 37 C.F.R. §2.89: successive six-month periods measured from the original
 * Notice of Allowance issue date, not from the date an extension is filed or granted.
 * due = NOA + 6 months × (1 + granted_extension_count). Zero extensions → initial statutory window.
 * Official: https://www.uspto.gov/trademarks/apply/intent-use-itu-forms
 */
export function statementOfUseOrExtensionDue(
  noticeOfAllowanceDate: string | null | undefined,
  grantedExtensionCount = 0,
): string | null {
  const count = Math.max(0, Math.min(SOU_MAX_EXTENSIONS, Math.floor(Number(grantedExtensionCount) || 0)));
  return addCalendarMonthsUtc(String(noticeOfAllowanceDate ?? ""), 6 * (1 + count));
}

export function odpDecisionBag(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.map((item) => asRecord(item) || {}).filter((row) => Object.keys(row).length);
  }
  const rec = asRecord(payload);
  if (!rec) return [];
  const bag = odpResultsArray(rec);
  if (!bag) return [];
  return bag.map((item) => asRecord(item) || {}).filter((row) => Object.keys(row).length);
}

/**
 * Meaningful ODP change detection: record identifiers, event dates, document types, and
 * content fingerprints — not record counts alone.
 */
function fieldCI(row: Record<string, unknown>, names: string[]): string | null {
  const want = new Set(names.map((n) => n.toLowerCase()));
  for (const [key, value] of Object.entries(row)) {
    if (want.has(key.toLowerCase())) {
      const plain = extractPlain(value);
      if (plain) return plain;
    }
  }
  return null;
}

export function fingerprintOdpDecisions(payload: unknown): string {
  const events = odpDecisionBag(payload).map((row) => {
    const id =
      fieldCI(row, ["documentIdentifier", "petitionNumber", "investigationNumber"]) || "";
    const date = fieldCI(row, ["decisionActionDate", "lastModifiedDateTime"]) || "";
    const type =
      fieldCI(row, [
        "documentTypeDescriptionText",
        "proceedingTypeCategory",
        "decisionProceedingCategory",
      ]) || "";
    const serial = fieldCI(row, ["serialNumber"]) || "";
    const content = [
      fieldCI(row, ["fileName"]),
      fieldCI(row, ["fileSize"]),
      fieldCI(row, ["ocrSearchText"])?.slice(0, 240),
      fieldCI(row, ["markLiteralText"]),
      fieldCI(row, ["fileDownloadURI"]),
    ]
      .map((v) => String(v ?? "").trim())
      .join("~");
    return [id, serial, date, type, content].join("|");
  });
  events.sort();
  return events.join("\n");
}

export function fingerprintTsdrChange(
  parsed: ReturnType<typeof parseTsdrSnapshot>,
  extras?: { documentFingerprint?: string | null; odpFingerprint?: string | null },
): string {
  return [
    parsed.statusText,
    parsed.statusCode,
    parsed.registrationNumber,
    parsed.registrationDate,
    parsed.noticeOfAllowanceDate,
    parsed.statementOfUseDate,
    parsed.extensionGrantedDate,
    String(parsed.grantedExtensionCount ?? 0),
    parsed.abandonmentDate,
    parsed.serialNumber,
    extras?.documentFingerprint ?? "",
    extras?.odpFingerprint ?? "",
  ]
    .map((v) => String(v ?? "").trim())
    .join("|");
}

export function fingerprintDocumentList(
  docs: Array<{ title: string; date: string | null; code: string | null }>,
): string {
  return docs
    .map((d) => `${d.code || ""}|${d.date || ""}|${d.title}`)
    .sort()
    .join("\n");
}

function statusLooksAbandoned(parsed: ReturnType<typeof parseTsdrSnapshot>): boolean {
  const blob = `${parsed.statusText || ""} ${parsed.statusCode || ""}`.toLowerCase();
  return Boolean(parsed.abandonmentDate) || /\babandon/.test(blob);
}

function statusLooksRegistered(parsed: ReturnType<typeof parseTsdrSnapshot>, serial = IFCDC_TRADEMARK_SERIAL): boolean {
  return Boolean(isRegistrationNumber(parsed.registrationNumber, serial) && parsed.registrationDate);
}

/** Recompute SOU/extension due date from last successful official payload. */
export function reconcileSouOrExtensionDeadline(
  parsed: ReturnType<typeof parseTsdrSnapshot>,
  serial = IFCDC_TRADEMARK_SERIAL,
  opts?: { verification?: IpNoaVerificationMethod },
): {
  active: boolean;
  dueAt: string | null;
  source: string;
  reason: string;
  grantedExtensionCount: number;
  noticeOfAllowanceDate: string | null;
  noticeOfAllowanceAuthority: IpFactAuthority;
  noaVerificationMethod: IpNoaVerificationMethod;
  dueAtAuthority: IpFactAuthority;
  recommendation: string;
  recommendationAuthority: IpFactAuthority;
  formula: string;
} {
  const formula =
    "TMEP 1108.01: due = original NOA date + 6 months × (1 + granted_extension_count). Periods are not rebased from extension filing or grant dates.";
  const recommendation =
    "Recommendation: file a Statement of Use or a request for extension of time before the calculated window expires. This HQ desk does not file or pay USPTO fees.";
  const noa = normalizeUsptoDate(parsed.noticeOfAllowanceDate);
  const verification: IpNoaVerificationMethod = opts?.verification ?? "live_tsdr_api";
  const noaAuthority: IpFactAuthority = noa ? "confirmed_uspto" : "unverified";
  const count = Math.max(0, Math.min(SOU_MAX_EXTENSIONS, Math.floor(parsed.grantedExtensionCount || 0)));
  const founderSource = count > 0 ? "founder_verified_extension" : "founder_verified_noa";
  const tsdrSource = count > 0 ? "tsdr_extension" : "tsdr_noa";
  const base = {
    grantedExtensionCount: count,
    noticeOfAllowanceDate: noa,
    noticeOfAllowanceAuthority: noaAuthority,
    noaVerificationMethod: noa ? verification : ("unverified" as const),
    recommendation,
    recommendationAuthority: "recommendation" as const,
    formula,
  };
  if (statusLooksRegistered(parsed, serial)) {
    return {
      active: false,
      dueAt: null,
      source: "tsdr_registered",
      reason: "Official TSDR payload includes a registration number and date. SOU/extension alerts are cancelled.",
      dueAtAuthority: "confirmed_uspto",
      ...base,
    };
  }
  if (statusLooksAbandoned(parsed)) {
    return {
      active: false,
      dueAt: null,
      source: "tsdr_abandoned",
      reason: "Official TSDR payload indicates abandonment. SOU/extension alerts are cancelled.",
      dueAtAuthority: "confirmed_uspto",
      ...base,
    };
  }
  if (normalizeUsptoDate(parsed.statementOfUseDate)) {
    return {
      active: false,
      dueAt: null,
      source: "tsdr_sou_filed",
      reason: "Official TSDR payload includes a Statement of Use date. SOU/extension clock alerts are cancelled.",
      dueAtAuthority: "confirmed_uspto",
      ...base,
    };
  }
  const due = statementOfUseOrExtensionDue(noa, count);
  if (noa && due) {
    return {
      active: true,
      dueAt: due,
      source: verification === "manual_founder_verification" ? founderSource : tsdrSource,
      reason: `Calculated deadline ${due} from confirmed NOA ${noa} with ${count} granted extension(s). Not USPTO-stated requirement text unless the TSDR payload includes that due date.`,
      dueAtAuthority: "calculated_deadline",
      ...base,
    };
  }
  return {
    active: false,
    dueAt: null,
    source: "unverified",
    reason: "No official NOA date on the last successful TSDR payload. Deadline remains unverified.",
    dueAtAuthority: "unverified",
    ...base,
  };
}

export function sanitizeFounderImportFileName(originalFileName: string): string {
  const base = originalFileName.replace(/\\/g, "/").split("/").pop() || "uspto-document";
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 180);
  return cleaned || "uspto-document";
}

export function validateFounderUsptoImport(
  bytes: Uint8Array,
  originalFileName: string,
): { ok: true; kind: "pdf" | "xml"; safeName: string } | { ok: false; error: string } {
  const safeName = sanitizeFounderImportFileName(originalFileName);
  const ext = safeName.includes(".") ? safeName.slice(safeName.lastIndexOf(".")).toLowerCase() : "";
  if (bytes.length <= 0) return { ok: false, error: "Empty file." };
  if (bytes.length > FOUNDER_IMPORT_MAX_BYTES) {
    return { ok: false, error: "File exceeds 15 MB limit." };
  }
  const head = Array.from(bytes.subarray(0, 5), (b) => String.fromCharCode(b)).join("");
  const textStart = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 64)).trimStart();
  const isPdf = head.startsWith("%PDF") && (ext === ".pdf" || ext === "");
  const isXml =
    (ext === ".xml" || ext === ".txt") &&
    (textStart.startsWith("<?xml") || textStart.startsWith("<"));
  if (isPdf) return { ok: true, kind: "pdf", safeName: safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf` };
  if (isXml) return { ok: true, kind: "xml", safeName: safeName.endsWith(".xml") ? safeName : `${safeName}.xml` };
  return { ok: false, error: "Only official USPTO PDF or XML documents are accepted (magic-byte and type checks)." };
}
