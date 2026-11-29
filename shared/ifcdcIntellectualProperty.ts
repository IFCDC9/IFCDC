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

/** Authorized read-only TSDR API (casestatus). */
export const USPTO_TSDR_API_ORIGIN = "https://tsdrapi.uspto.gov";

export const USPTO_TSDR_STATUS_JSON_PATH = `/ts/cd/casestatus/sn${IFCDC_TRADEMARK_SERIAL}/info.json`;
export const USPTO_TSDR_DOCS_XML_PATH = `/ts/cd/casedocs/bundle.xml?sn=${IFCDC_TRADEMARK_SERIAL}`;

export const MIN_TSDR_MANUAL_REFRESH_MS = 60_000;
export const MIN_TSDR_SCHEDULED_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const ALLOWED_EVIDENCE_HOSTS = ["ifcdc.org", "www.ifcdc.org"] as const;

export type TsdrConnectivity = "unverified" | "live_read";
export type PublicMarkSymbol = "℠" | "®";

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
  };
}

export function fingerprintTsdrChange(parsed: ReturnType<typeof parseTsdrSnapshot>): string {
  return [
    parsed.statusText,
    parsed.statusCode,
    parsed.registrationNumber,
    parsed.registrationDate,
    parsed.serialNumber,
  ]
    .map((v) => String(v ?? "").trim())
    .join("|");
}
