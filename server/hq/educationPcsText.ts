/**
 * Encoding-safe PCS export text plus regulatory checklist helpers.
 * Founder prose is preserved; punctuation is mapped so Helvetica/WinAnsi cannot emit "?".
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";

export type SupportingDocStatus =
  | "missing"
  | "uploaded-unverified"
  | "founder-attested"
  | "independently-verified";

export type OutstandingRequirement = {
  group: string;
  text: string;
  complete: boolean;
};

export type ComplianceEvidenceRow = {
  title: string;
  status: string;
  notes?: string | null;
};

export type ProposedPlanningLine = {
  label: string;
  amount: number | null;
  amountUnknown: boolean;
  role: "GRANT RESEARCH INPUT";
  awarded: false;
  received: false;
  proposedPlanning: true;
};

/** Hard-coded Founder checklist if the markdown file is missing from a compiled layout. */
export const FALLBACK_OUTSTANDING_REQUIREMENTS: OutstandingRequirement[] = [
  { group: "A. Identity (no new EIN)", text: "Founder decision D1: exact school name matching BRC", complete: false },
  { group: "A. Identity (no new EIN)", text: "Locate Business Registration Certificate (UNVERIFIED)", complete: false },
  { group: "A. Identity (no new EIN)", text: "Certified Good Standing if used instead of/in addition to formation copy (UNVERIFIED)", complete: false },
  { group: "A. Identity (no new EIN)", text: "SAM / UEI if IGX requires it (UNVERIFIED — later/IGX; not invented)", complete: false },
  { group: "B. Facilities / address (even 100% online)", text: "Confirm with TEU in writing that 12:41-2.3 site-visit exception applies to this model", complete: false },
  { group: "B. Facilities / address (even 100% online)", text: "Confirm whether 12:41-2.2 occupancy / fire / lease / floor plan still required for admin-only NJ location", complete: false },
  { group: "B. Facilities / address (even 100% online)", text: "Designate physical address for the $20,000 bond", complete: false },
  { group: "B. Facilities / address (even 100% online)", text: "Student-record storage location for floor plan 12:41-2.2(b)12iv", complete: false },
  { group: "B. Facilities / address (even 100% online)", text: "Lease ≥ 1 year or ownership proof if TEU still requires it", complete: false },
  { group: "C. Money (do not spend from this packet)", text: "Designated school bank account + voided check", complete: false },
  { group: "C. Money (do not spend from this packet)", text: "Financial exhibit acceptable to TEU (990-N $0 is not assumed sufficient)", complete: false },
  { group: "C. Money (do not spend from this packet)", text: "$1,150 fee when Founder authorizes filing", complete: false },
  { group: "C. Money (do not spend from this packet)", text: "Tuition performance bond when Founder authorizes", complete: false },
  { group: "C. Money (do not spend from this packet)", text: "Liability + workers' compensation certificates", complete: false },
  { group: "D. People", text: "School director meeting 6A:19-7.5(c)5i", complete: false },
  { group: "D. People", text: "Instructors meeting 6A:19-7.5(c)5ii including accredited C&I course", complete: false },
  { group: "D. People", text: "Staff Data Forms + three director/owner reference letters", complete: false },
  { group: "D. People", text: "Org chart", complete: false },
  { group: "E. Curriculum", text: "Lock CIP per program (one CIP per title)", complete: false },
  { group: "E. Curriculum", text: "Lock hours so catalog = contract = Section J", complete: false },
  { group: "E. Curriculum", text: "Lock tuition or leave unfiled", complete: false },
  { group: "E. Curriculum", text: "National standards or five advisory letters on letterhead", complete: false },
  { group: "E. Curriculum", text: "Lesson-level curriculum beyond this outline", complete: false },
  { group: "E. Curriculum", text: "Equipment/text editions", complete: false },
  { group: "E. Curriculum", text: "Assessment instruments attached", complete: false },
  { group: "F. Channel", text: "TEU confirmation: IGX vs email/mail for 2026 initial", complete: false },
  { group: "F. Channel", text: "Founder authorization to file (not granted in this work)", complete: false },
];

export function pdfSafeText(text: string, opts?: { unicodeFont?: boolean }): string {
  let value = String(text ?? "");
  value = value
    .replace(/\uFFFD/g, "")
    .replace(/[\u2014\u2013\u2015\u2212\u2010\u2011]/g, "-")
    .replace(/\u2265/g, ">=")
    .replace(/\u2264/g, "<=")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2022\u2023\u25E6\u2043\u2219\u00B7]/g, "*")
    .replace(/[\u00A0\u202F\u2007\u2009\u200A\u200B]/g, " ")
    .replace(/\u2026/g, "...")
    .replace(/\u00AE/g, "(R)")
    .replace(/\u2122/g, "TM")
    .replace(/\u00A9/g, "(c)");
  if (opts?.unicodeFont) return value;
  return value.replace(/[^\t\n\r\x20-\x7e]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code === 0x3f) return ch;
    return "";
  });
}

export function resolvePcsOnlineFile(name: string): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "../../Documents/products/ifcdc-school/pcs-online", name),
    path.join(process.cwd(), "Documents/products/ifcdc-school/pcs-online", name),
    path.join(here, "../../../Documents/products/ifcdc-school/pcs-online", name),
  ];
  return candidates.find((filePath) => existsSync(filePath)) ?? null;
}

export function parseOutstandingRequirementsMarkdown(raw: string): OutstandingRequirement[] {
  const items: OutstandingRequirement[] = [];
  let group = "General";
  for (const line of raw.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+)/);
    if (heading) {
      group = heading[1].replace(/\s+$/, "");
      continue;
    }
    const box = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)/);
    if (box) {
      items.push({ group, text: box[2].replace(/\s+$/, ""), complete: false });
      continue;
    }
    const unicodeBox = line.match(/^\s*[☐☑☒]\s+(.+)/);
    if (unicodeBox) {
      items.push({ group, text: unicodeBox[1].replace(/\s+$/, ""), complete: false });
      continue;
    }
  }
  return items;
}

export function loadOutstandingRequirements(): OutstandingRequirement[] {
  const filePath = resolvePcsOnlineFile("11-outstanding-requirements.md");
  if (filePath) {
    const parsed = parseOutstandingRequirementsMarkdown(readFileSync(filePath, "utf8"));
    if (parsed.length) return parsed.map((row) => ({ ...row, complete: false }));
  }
  return FALLBACK_OUTSTANDING_REQUIREMENTS.map((row) => ({ ...row, complete: false }));
}

export function textLooksIncomplete(text: string): boolean {
  const body = String(text ?? "");
  if (!body.trim()) return true;
  return (
    /\bUnknown\b/i.test(body) ||
    /\bUNVERIFIED\b/.test(body) ||
    /\bnot granted\b/i.test(body) ||
    /\bnot paid\b/i.test(body) ||
    /\bnot purchased\b/i.test(body)
  );
}

function normalizeStatus(status: string): SupportingDocStatus {
  const value = String(status ?? "").toLowerCase().replace(/[_\s]+/g, "-");
  if (value === "independently-verified" || value === "verified") return "independently-verified";
  if (value === "founder-attested" || value === "founder-verified") return "founder-attested";
  if (value === "uploaded-unverified" || value === "uploaded" || value === "on-file") return "uploaded-unverified";
  return "missing";
}

function sensitiveRequirement(text: string): "brc" | "sam" | "bond" | "etpl" | "board_license" | null {
  if (/\bBRC\b|Business Registration/i.test(text)) return "brc";
  if (/\bSAM\b|\bUEI\b/i.test(text)) return "sam";
  if (/\bbond\b/i.test(text)) return "bond";
  if (/\bETPL\b/i.test(text)) return "etpl";
  if (/board[- ]licensed|school license/i.test(text)) return "board_license";
  return null;
}

function findEvidence(text: string, rows: ComplianceEvidenceRow[]): ComplianceEvidenceRow | undefined {
  const needle = text.toLowerCase();
  return rows.find((row) => {
    const title = String(row.title ?? "").toLowerCase();
    if (!title) return false;
    return needle.includes(title) || title.includes(needle.slice(0, 24)) ||
      (/\bbond\b/.test(needle) && /\bbond\b/.test(title)) ||
      (/\betpl\b/.test(needle) && /\betpl\b/.test(title)) ||
      (/\bbrc\b/.test(needle) && /\bbrc\b/.test(title));
  });
}

export function classifySupportingDocument(opts: {
  text: string;
  evidence: ComplianceEvidenceRow[];
  identity?: typeof EDUCATION_LEGAL_IDENTITY;
  founderTextPresent?: boolean;
}): { status: SupportingDocStatus; complete: boolean; statusLabel: string } {
  const identity = opts.identity ?? EDUCATION_LEGAL_IDENTITY;
  const kind = sensitiveRequirement(opts.text);
  const match = findEvidence(opts.text, opts.evidence);
  let status = match ? normalizeStatus(match.status) : "missing";

  if (kind === "brc" && identity.brc === "UNVERIFIED") status = "missing";
  if (kind === "sam" && identity.sam === "UNVERIFIED") status = "missing";
  if (kind === "bond" && (!match || /not.purchased|unknown|false/i.test(match.status))) status = "missing";
  if (kind === "etpl" && (!match || /false|not_|unknown/i.test(match.status))) status = "missing";
  if (kind === "board_license" && (!match || normalizeStatus(match.status) !== "independently-verified")) status = "missing";

  if (status === "independently-verified" && kind) {
    const verifiedInDb = match && normalizeStatus(match.status) === "independently-verified";
    if (!verifiedInDb) status = "missing";
  }

  if (status === "missing" && opts.founderTextPresent && !kind) {
    status = "founder-attested";
  }

  const complete = status === "independently-verified";
  const labels: Record<SupportingDocStatus, string> = {
    missing: "missing (no independently verified HQ artifact)",
    "uploaded-unverified": "uploaded-unverified",
    "founder-attested": "founder-attested (not independently verified)",
    "independently-verified": "independently-verified",
  };
  return { status, complete, statusLabel: labels[status] };
}

export function parseUsdAmounts(text: string): number[] {
  const amounts: number[] = [];
  const re = /\$([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|\$?[0-9]+(?:,[0-9]{3})+)/g;
  const compact = /\$([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?)/g;
  let match: RegExpExecArray | null;
  const source = String(text ?? "");
  while ((match = compact.exec(source))) {
    const n = Number(match[1].replace(/,/g, ""));
    if (Number.isFinite(n)) amounts.push(n);
  }
  void re;
  return amounts;
}

export function parseProposedPlanningBudget(text: string): {
  categories: ProposedPlanningLine[];
  proposedPlanningTotal: number | null;
  amounts: number[];
} {
  const categories: ProposedPlanningLine[] = [];
  const lines = String(text ?? "").split(/\r?\n/);
  for (const line of lines) {
    const row = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/);
    if (!row) continue;
    const label = row[1].replace(/\*/g, "").trim();
    const amountCell = row[2];
    if (/^line$/i.test(label) || /^-+$/.test(label) || /^amount$/i.test(amountCell.trim())) continue;
    const unknown = /unknown/i.test(amountCell);
    const nums = parseUsdAmounts(amountCell);
    const amount = nums.length ? nums[nums.length - 1] : null;
    categories.push({
      label,
      amount,
      amountUnknown: unknown || amount == null,
      role: "GRANT RESEARCH INPUT",
      awarded: false,
      received: false,
      proposedPlanning: true,
    });
  }
  const totalLine = String(text ?? "").match(/total[^\n]*\$([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{2})?)/i);
  const proposedPlanningTotal = totalLine ? Number(totalLine[1].replace(/,/g, "")) : null;
  const amounts = [
    ...categories.map((c) => c.amount).filter((n): n is number => n != null),
    ...(proposedPlanningTotal != null ? [proposedPlanningTotal] : parseUsdAmounts(text).filter((n) => n >= 1000)),
  ];
  return { categories, proposedPlanningTotal, amounts: [...new Set(amounts)] };
}

export function proposedPlanningLeakedIntoAwards(opts: {
  proposedAmounts: number[];
  awardedOrReceivedBlob: string;
}): boolean {
  const blob = opts.awardedOrReceivedBlob;
  return opts.proposedAmounts.some((amount) => {
    if (!amount) return false;
    const plain = String(amount);
    const comma = amount.toLocaleString("en-US");
    return blob.includes(plain) || blob.includes(comma);
  });
}

export type DocxBlock = { type: "p" | "ul" | "ol"; text: string };

export function splitRichTextBlocks(text: string): DocxBlock[] {
  const out: DocxBlock[] = [];
  const para: string[] = [];
  const flush = () => {
    const joined = para.join(" ").trim();
    if (joined) out.push({ type: "p", text: joined });
    para.length = 0;
  };
  for (const raw of String(text ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const bullet = raw.match(/^\s*(?:[-*•]|[\u2022])\s+(.+)/);
    const numbered = raw.match(/^\s*(\d+)[.)]\s+(.+)/);
    if (bullet) {
      flush();
      out.push({ type: "ul", text: bullet[1].trim() });
      continue;
    }
    if (numbered) {
      flush();
      out.push({ type: "ol", text: numbered[2].trim() });
      continue;
    }
    if (!raw.trim()) {
      flush();
      continue;
    }
    para.push(raw.trim());
  }
  flush();
  return out.length ? out : [{ type: "p", text: "" }];
}
