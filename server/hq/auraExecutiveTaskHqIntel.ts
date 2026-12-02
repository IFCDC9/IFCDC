/**
 * HQ reads for executive-task executors. Reuses Grant Center, Detroit workspace,
 * Grant Writer, org memory, and executive briefings. Does not invent amounts,
 * deadlines, awards, or treat briefing SUM / Brain v1 fixtures as verified funding.
 */
import { getDb } from "../db";
import { retrieveOrganizationalMemory } from "./auraOrganizationalMemory";
import { IFCDC_ORG_PROFILE } from "./grantWriterEngine";
import { isQaOpportunityRecord } from "./grantQaFixtureQuarantine";
import { GRANT_CENTER_ASSESS_COLUMNS, assessGrantRow, type GrantAssessment } from "./auraExecutiveTaskGrants";

export const MIN_DRAFT_BODY_CHARS = 280;
export const REQUIRED_RESEARCH_SECTIONS = [
  "findings",
  "source_refs",
  "verification_timestamp",
  "evidence",
  "milestones",
  "blockers",
  "next_actions",
] as const;

export type GrantRecordClass =
  | "live_opportunity"
  | "application_amount"
  | "submitted_application"
  | "awarded"
  | "development_fixture"
  | "unknown";

export type SourceRef = {
  table: string;
  id: string | null;
  column?: string;
  label: string;
  verified: boolean;
};

export type InspectableResult = {
  kind: string;
  findings: string[];
  source_refs: SourceRef[];
  verification_timestamp: string;
  evidence: Record<string, unknown>;
  milestones: string[];
  blockers: string[];
  next_actions: string[];
  empty_evidence: boolean;
  grant_record_class?: GrantRecordClass;
  briefing_label?: string;
  costCents: number | null;
  unmetered?: boolean;
  no_ai_call?: boolean;
  blocked_reason?: string;
  body?: string;
  sections?: Record<string, string>;
};

export function payloadObject(stepPayloadJson: string | null | undefined): Record<string, unknown> {
  if (!stepPayloadJson) return {};
  try {
    const parsed = JSON.parse(stepPayloadJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const ALLOWED_PRAGMA_TABLES = new Set([
  "grant_opportunities",
  "grant_applications",
  "grant_awards",
  "grant_writer_sections",
  "detroit_workspace_records",
]);

export async function tableColumnSet(table: string): Promise<Set<string>> {
  if (!ALLOWED_PRAGMA_TABLES.has(table)) return new Set();
  const db = await getDb();
  try {
    const info = (await db.all(`SELECT name FROM pragma_table_info('${table}')`)) as { name?: string }[];
    return new Set(info.map((row) => String(row.name ?? "")).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function isFabricatedOpportunityId(id: string): boolean {
  const text = id.trim();
  if (!text || text === "Unknown") return true;
  return /^(fake|fabricated|invented|demo-|fixture-|brain[-_]?v1)/i.test(text);
}

export function isDevelopmentFixtureRow(row: Record<string, unknown>): boolean {
  if (isQaOpportunityRecord(row)) return true;
  const source = String(row.source_type ?? "").toLowerCase();
  const importStatus = String(row.import_status ?? "").toLowerCase();
  const blob = `${row.title || ""} ${row.funder || ""} ${row.id || ""}`.toLowerCase();
  if (source === "dev_seed" || source === "brain_v1" || source === "fixture") return true;
  if (importStatus === "seed" || importStatus === "static") return true;
  if (/brain v1|dev_seed|qa foundation/.test(blob)) return true;
  return false;
}

export function classifyGrantOpportunityRow(row: Record<string, unknown>): GrantRecordClass {
  if (isDevelopmentFixtureRow(row)) return "development_fixture";
  const status = String(row.status ?? "").toLowerCase();
  if (status === "awarded") return "awarded";
  if (status === "submitted" || status === "under_review") return "submitted_application";
  const source = String(row.source_type ?? "");
  const isLive = Number(row.is_live ?? 0) === 1 || source === "grants_gov" || source === "manual" || !source;
  if (isLive && (status === "open" || status === "" || status === "active")) return "live_opportunity";
  return "unknown";
}

export async function loadGrantOpportunityRow(opportunityId: string): Promise<{
  found: boolean;
  row: Record<string, unknown> | null;
  columnsUsed: string[];
  recordClass: GrantRecordClass;
  assessment: GrantAssessment | null;
  blockedReason: string | null;
}> {
  const id = opportunityId.trim();
  if (!id || isFabricatedOpportunityId(id)) {
    return {
      found: false,
      row: null,
      columnsUsed: [],
      recordClass: "unknown",
      assessment: null,
      blockedReason: "fabricated_or_missing_opportunity_id",
    };
  }
  const db = await getDb();
  const names = await tableColumnSet("grant_opportunities");
  if (!names.has("id")) {
    return {
      found: false,
      row: null,
      columnsUsed: [],
      recordClass: "unknown",
      assessment: null,
      blockedReason: "grant_opportunities_table_missing",
    };
  }
  const columns: string[] = GRANT_CENTER_ASSESS_COLUMNS.filter((column) => names.has(column));
  for (const extra of ["status", "source_type", "import_status", "is_live", "url"] as const) {
    if (names.has(extra) && !columns.includes(extra)) columns.push(extra);
  }
  const sql = `SELECT ${columns.join(", ")} FROM grant_opportunities WHERE id = ? LIMIT 1`;
  const row = (await db.get(sql, id)) as Record<string, unknown> | undefined;
  if (!row) {
    return {
      found: false,
      row: null,
      columnsUsed: columns,
      recordClass: "unknown",
      assessment: null,
      blockedReason: "opportunity_id_not_found",
    };
  }
  const recordClass = classifyGrantOpportunityRow(row);
  if (recordClass === "development_fixture") {
    return {
      found: true,
      row,
      columnsUsed: columns,
      recordClass,
      assessment: assessGrantRow(row),
      blockedReason: "development_fixture_not_live_opportunity",
    };
  }
  return {
    found: true,
    row,
    columnsUsed: columns,
    recordClass,
    assessment: assessGrantRow(row),
    blockedReason: null,
  };
}

export async function loadGrantCenterInventory(): Promise<{
  liveOpportunities: GrantAssessment[];
  applicationAmounts: { count: number; sumRequested: number; label: string };
  submitted: { count: number; label: string };
  awarded: { count: number; sumAwarded: number; label: string };
  developmentFixtures: number;
  columnsUsed: string[];
  tablePresent: boolean;
}> {
  const db = await getDb();
  const names = await tableColumnSet("grant_opportunities");
  const appNames = await tableColumnSet("grant_applications");
  const awardNames = await tableColumnSet("grant_awards");
  const emptyLabel = "not verified available funding";
  if (!names.has("id")) {
    return {
      liveOpportunities: [],
      applicationAmounts: { count: 0, sumRequested: 0, label: emptyLabel },
      submitted: { count: 0, label: "submitted applications — not Grant Center live rows" },
      awarded: { count: 0, sumAwarded: 0, label: "awarded amounts from grant_awards — not opportunity listings" },
      developmentFixtures: 0,
      columnsUsed: [],
      tablePresent: false,
    };
  }
  const columns: string[] = GRANT_CENTER_ASSESS_COLUMNS.filter((column) => names.has(column));
  for (const extra of ["status", "source_type", "import_status", "is_live", "url"] as const) {
    if (names.has(extra) && !columns.includes(extra)) columns.push(extra);
  }
  const rows = ((await db.all(`SELECT ${columns.join(", ")} FROM grant_opportunities LIMIT 100`)) ||
    []) as Record<string, unknown>[];
  const liveOpportunities: GrantAssessment[] = [];
  let developmentFixtures = 0;
  for (const row of rows) {
    const klass = classifyGrantOpportunityRow(row);
    if (klass === "development_fixture") {
      developmentFixtures += 1;
      continue;
    }
    if (klass === "live_opportunity") liveOpportunities.push(assessGrantRow(row));
  }

  let applicationAmounts = { count: 0, sumRequested: 0, label: "grant_applications.amount_requested SUM — not verified Grant Center available funding" };
  let submitted = { count: 0, label: "submitted/under_review applications — not live opportunity rows" };
  if (appNames.has("id") && appNames.has("amount_requested")) {
    const sumRow = await db.get<{ c: number; s: number }>(
      `SELECT COUNT(*) as c, COALESCE(SUM(amount_requested), 0) as s FROM grant_applications WHERE status IN ('draft','submitted','under_review')`
    );
    applicationAmounts = {
      count: Number(sumRow?.c ?? 0),
      sumRequested: Number(sumRow?.s ?? 0),
      label: "grant_applications.amount_requested SUM — not verified Grant Center available funding; never treat as $1.5M verified",
    };
    const sub = await db.get<{ c: number }>(
      `SELECT COUNT(*) as c FROM grant_applications WHERE status IN ('submitted','under_review')`
    );
    submitted = { count: Number(sub?.c ?? 0), label: submitted.label };
  }

  let awarded = { count: 0, sumAwarded: 0, label: "grant_awards amounts — awarded, not open opportunity listings" };
  if (awardNames.has("id") && awardNames.has("amount")) {
    const aw = await db.get<{ c: number; s: number }>(
      `SELECT COUNT(*) as c, COALESCE(SUM(amount), 0) as s FROM grant_awards WHERE status = 'active'`
    );
    awarded = { count: Number(aw?.c ?? 0), sumAwarded: Number(aw?.s ?? 0), label: awarded.label };
  }

  return {
    liveOpportunities,
    applicationAmounts,
    submitted,
    awarded,
    developmentFixtures,
    columnsUsed: columns,
    tablePresent: true,
  };
}

export async function loadDetroitWorkspaceSnapshot(): Promise<{
  tablePresent: boolean;
  count: number;
  records: Array<{ id: string; type: string; title: string; status: string; verificationStatus: string }>;
  empty: boolean;
  gaps: string[];
}> {
  const names = await tableColumnSet("detroit_workspace_records");
  if (!names.has("id")) {
    return {
      tablePresent: false,
      count: 0,
      records: [],
      empty: true,
      gaps: ["detroit_workspace_records table is not present in this HQ database"],
    };
  }
  const db = await getDb();
  const cols = ["id", "record_type", "title", "status", "verification_status", "source_url", "updated_at"].filter((c) =>
    names.has(c)
  );
  const rows = ((await db.all(
    `SELECT ${cols.join(", ")} FROM detroit_workspace_records ORDER BY updated_at DESC LIMIT 50`
  )) || []) as Record<string, unknown>[];
  const records = rows.map((row) => ({
    id: String(row.id),
    type: String(row.record_type ?? "Unknown"),
    title: String(row.title ?? "Unknown"),
    status: String(row.status ?? "Unknown"),
    verificationStatus: String(row.verification_status ?? "Unknown"),
  }));
  const gaps: string[] = [];
  if (records.length === 0) gaps.push("Detroit workspace tables/records are empty — no site evidence to report");
  if (records.every((r) => r.verificationStatus === "Unknown" || r.verificationStatus === "Unverified")) {
    gaps.push("Detroit verification_status is Unknown/Unverified for listed records");
  }
  return { tablePresent: true, count: records.length, records, empty: records.length === 0, gaps };
}

export async function loadGrantWriterDrafts(applicationId?: string): Promise<{
  tablePresent: boolean;
  sections: Array<{ key: string; label: string; content: string; wordCount: number }>;
  bodyChars: number;
}> {
  const names = await tableColumnSet("grant_writer_sections");
  if (!names.has("id")) {
    return { tablePresent: false, sections: [], bodyChars: 0 };
  }
  const db = await getDb();
  if (!applicationId) {
    return { tablePresent: true, sections: [], bodyChars: 0 };
  }
  const rows = ((await db.all(
    `SELECT section_key, section_label, content, word_count FROM grant_writer_sections WHERE application_id = ? ORDER BY section_key`,
    applicationId
  )) as Record<string, unknown>[]);
  const sections = (rows || []).map((row) => ({
    key: String(row.section_key ?? ""),
    label: String(row.section_label ?? row.section_key ?? ""),
    content: String(row.content ?? ""),
    wordCount: Number(row.word_count ?? 0),
  }));
  const bodyChars = sections.reduce((n, s) => n + s.content.trim().length, 0);
  return { tablePresent: true, sections, bodyChars };
}

export async function loadOrgMemoryFacts(query: string): Promise<{
  facts: string[];
  gaps: string[];
  source: string;
}> {
  try {
    const memory = await retrieveOrganizationalMemory(query, { topK: 6, includeTechHealth: false });
    return {
      facts: memory.facts.map((f) => f.statement).filter(Boolean).slice(0, 8),
      gaps: memory.gaps,
      source: "auraOrganizationalMemory",
    };
  } catch {
    return {
      facts: [
        IFCDC_ORG_PROFILE.legalName,
        `Mission: ${IFCDC_ORG_PROFILE.mission}`,
        `Location: ${IFCDC_ORG_PROFILE.location}`,
      ],
      gaps: ["Knowledge Base retrieve failed or is empty — using Grant Writer org profile only"],
      source: "grantWriterEngine.IFCDC_ORG_PROFILE",
    };
  }
}

export const BRIEFING_PIPELINE_LABEL =
  "grant_applications.amount_requested SUM for draft/submitted/under_review — not grant_opportunities; not verified available funding; never treat $1.5M briefing/Brain v1 fixtures as live awards";

export async function loadLabeledBriefing(): Promise<{
  title: string;
  pipelineValue: number;
  pipelineLabel: string;
  generatedAt: string;
}> {
  const pipelineLabel = BRIEFING_PIPELINE_LABEL;
  try {
    const db = await getDb();
    const names = await tableColumnSet("grant_applications");
    let pipelineValue = 0;
    if (names.has("amount_requested")) {
      const sumRow = await db.get<{ t: number }>(
        `SELECT COALESCE(SUM(amount_requested), 0) as t FROM grant_applications WHERE status IN ('draft','submitted','under_review')`
      );
      pipelineValue = Number(sumRow?.t ?? 0);
    }
    const briefingNames = new Set(
      ((await db.all(`SELECT name FROM pragma_table_info('hq_executive_briefings')`)) as { name?: string }[]).map((r) =>
        String(r.name ?? "")
      )
    );
    let title = "Executive briefing (pipeline labeled, not Grant Center verified funding)";
    let generatedAt = new Date().toISOString();
    if (briefingNames.has("id")) {
      const row = await db.get<{ title: string; generated_at: string }>(
        "SELECT title, generated_at FROM hq_executive_briefings WHERE briefing_type = 'daily' ORDER BY generated_at DESC LIMIT 1"
      );
      if (row) {
        title = String(row.title);
        generatedAt = String(row.generated_at);
      }
    }
    return { title, pipelineValue, pipelineLabel, generatedAt };
  } catch {
    return {
      title: "Briefing unavailable",
      pipelineValue: 0,
      pipelineLabel,
      generatedAt: new Date().toISOString(),
    };
  }
}

const PERSONNEL_KEYWORD_RE = /payroll|personnel|salary|fringe|\bhr\b|human resources/;
const GOS_INDIRECT_RE = /\bgos\b|general operating|unrestricted operating|indirect/;

/** Keyword hits anywhere (title included). Not the same as verified allowable expenses. */
export function keywordHrPayrollRelevance(row: Record<string, unknown>, assessment?: GrantAssessment): boolean {
  const blob = `${row.title || ""} ${row.funder || ""} ${row.description || ""} ${row.allowable_costs || ""} ${row.eligibility || ""} ${assessment?.gosPersonnelIndirect || ""}`.toLowerCase();
  return PERSONNEL_KEYWORD_RE.test(blob) || GOS_INDIRECT_RE.test(blob);
}

/**
 * Verified only when cost/eligibility fields actually state personnel, GOS, or indirect.
 * Title-only "HR" keywords stay Unknown.
 */
export function verifiedAllowablePersonnelExpenses(
  row: Record<string, unknown>,
  assessment?: GrantAssessment
): { status: "verified" | "Unknown"; basis: string | null } {
  const costFields = `${row.allowable_costs || ""} ${row.budget_notes || ""} ${row.gos_notes || ""} ${row.indirect_rate || ""} ${assessment?.gosPersonnelIndirect || ""}`.trim();
  const eligibility = String(row.eligibility || "");
  const evidence = `${costFields} ${eligibility}`.toLowerCase();
  if (!costFields && !eligibility) {
    return { status: "Unknown", basis: null };
  }
  if (PERSONNEL_KEYWORD_RE.test(evidence) || GOS_INDIRECT_RE.test(evidence)) {
    return { status: "verified", basis: costFields || eligibility };
  }
  return { status: "Unknown", basis: null };
}

export function scoreHrPayrollGosSupport(
  row: Record<string, unknown>,
  assessment: GrantAssessment
): {
  score: number | null;
  band: string;
  unknown: boolean;
  keywords: string[];
  keywordHrPayrollRelevance: boolean;
  verifiedAllowablePersonnel: "verified" | "Unknown";
} {
  const keyword = keywordHrPayrollRelevance(row, assessment);
  const verified = verifiedAllowablePersonnelExpenses(row, assessment);
  const blob = `${row.allowable_costs || ""} ${row.description || ""} ${row.title || ""} ${row.eligibility || ""} ${assessment.gosPersonnelIndirect} ${assessment.restrictedPayroll}`.toLowerCase();
  const keywords: string[] = [];
  let score = 0;
  if (PERSONNEL_KEYWORD_RE.test(blob)) {
    keywords.push("hr_payroll");
    score += 3;
  }
  if (GOS_INDIRECT_RE.test(blob)) {
    keywords.push("gos");
    score += 3;
  }
  if (/program cost|allowable program|program support/.test(blob)) {
    keywords.push("programs");
    score += 2;
  }
  if (!keywords.length) {
    return {
      score: null,
      band: "Unknown",
      unknown: true,
      keywords,
      keywordHrPayrollRelevance: keyword,
      verifiedAllowablePersonnel: verified.status,
    };
  }
  return {
    score,
    band: score >= 6 ? "high" : score >= 3 ? "medium" : "low",
    unknown: verified.status !== "verified",
    keywords,
    keywordHrPayrollRelevance: keyword,
    verifiedAllowablePersonnel: verified.status,
  };
}

export async function loadGrantApplicationRow(applicationId: string): Promise<{
  found: boolean;
  row: Record<string, unknown> | null;
  blockedReason: string | null;
}> {
  const id = applicationId.trim();
  if (!id) return { found: false, row: null, blockedReason: "application_id_missing" };
  const names = await tableColumnSet("grant_applications");
  if (!names.has("id")) {
    return { found: false, row: null, blockedReason: "grant_applications_table_missing" };
  }
  const db = await getDb();
  const columns = ["id", "opportunity_id", "title", "status", "amount_requested"].filter((c) => names.has(c));
  const row = (await db.get(
    `SELECT ${columns.join(", ")} FROM grant_applications WHERE id = ? LIMIT 1`,
    id
  )) as Record<string, unknown> | undefined;
  if (!row) return { found: false, row: null, blockedReason: "application_id_not_found" };
  return { found: true, row, blockedReason: null };
}

export function isGenericDraftPlaceholder(body: string): boolean {
  const text = body.toLowerCase();
  return (
    /unspecified opportunity/.test(text) ||
    /activities remain unknown until program staff/.test(text) ||
    /lorem ipsum/.test(text) ||
    /generic placeholder/.test(text)
  );
}

export function hrPayrollGosPriorityNotes(row: Record<string, unknown>, assessment: GrantAssessment): string[] {
  const keyword = keywordHrPayrollRelevance(row, assessment);
  const verified = verifiedAllowablePersonnelExpenses(row, assessment);
  const notes: string[] = [];
  notes.push(
    keyword
      ? "Keyword HR/payroll relevance: yes (title or text keywords — not a cost verification)"
      : "Keyword HR/payroll relevance: no"
  );
  notes.push(
    verified.status === "verified"
      ? `Verified allowable personnel/GOS/indirect: verified (${verified.basis})`
      : "Verified allowable personnel expenses: Unknown — opportunity cost fields do not state personnel/GOS/indirect"
  );
  if (verified.status === "verified") {
    notes.push(`Payroll/HR cost treatment: ${assessment.restrictedPayroll} (Unknown if evidence is insufficient)`);
  } else {
    notes.push("Payroll/HR cost treatment: Unknown — opportunity text does not evidence allowable personnel costs");
  }
  if (verified.status === "verified" && GOS_INDIRECT_RE.test(`${row.allowable_costs || ""} ${assessment.gosPersonnelIndirect}`.toLowerCase())) {
    notes.push(`GOS / indirect: ${assessment.gosPersonnelIndirect}`);
  } else {
    notes.push("GOS / indirect: Unknown — not evidenced on this row");
  }
  const programBlob = `${row.allowable_costs || ""} ${row.description || ""} ${row.title || ""}`.toLowerCase();
  if (/program cost|allowable/.test(programBlob)) {
    notes.push(`Allowable program costs: ${assessment.costMatch}`);
  } else {
    notes.push("Allowable program costs: Unknown until funder guidance is on the Grant Center row");
  }
  return notes;
}

export function inspectableSkeleton(kind: string, extras: Partial<InspectableResult> = {}): InspectableResult {
  const now = new Date().toISOString();
  return {
    kind,
    findings: extras.findings ?? [],
    source_refs: extras.source_refs ?? [],
    verification_timestamp: extras.verification_timestamp ?? now,
    evidence: extras.evidence ?? {},
    milestones: extras.milestones ?? [],
    blockers: extras.blockers ?? [],
    next_actions: extras.next_actions ?? [],
    empty_evidence: extras.empty_evidence ?? false,
    grant_record_class: extras.grant_record_class,
    briefing_label: extras.briefing_label,
    costCents: extras.costCents !== undefined ? extras.costCents : 0,
    unmetered: extras.unmetered ?? true,
    no_ai_call: extras.no_ai_call ?? true,
    blocked_reason: extras.blocked_reason,
    body: extras.body,
    sections: extras.sections,
  };
}

export function stepResultLacksEvidence(kind: string, result: unknown): boolean {
  if (kind === "checkpoint" || kind === "notify_founder" || kind === "await_approval" || kind === "reconcile_provider") {
    return false;
  }
  if (!result || typeof result !== "object") return true;
  const row = result as { empty_evidence?: boolean; blocked?: boolean; blocked_reason?: string };
  if (row.empty_evidence === true || row.blocked === true || row.blocked_reason) return true;
  if (kind === "research" || kind === "assess" || kind === "grant_discover" || kind === "grant_verify") {
    return resultLacksRequiredResearchFields(result);
  }
  if (kind === "draft" || kind === "grant_package") {
    const body = String((row as { body?: string }).body || "");
    return draftBodyTooShort(body);
  }
  return false;
}

export function resultLacksRequiredResearchFields(result: unknown): boolean {
  if (!result || typeof result !== "object") return true;
  const row = result as Record<string, unknown>;
  for (const key of REQUIRED_RESEARCH_SECTIONS) {
    if (!(key in row)) return true;
  }
  const findings = Array.isArray(row.findings) ? row.findings : [];
  const refs = Array.isArray(row.source_refs) ? row.source_refs : [];
  if (findings.length === 0) return true;
  if (refs.length === 0) return true;
  if (row.empty_evidence === true) return true;
  return false;
}

export function draftBodyTooShort(body: string): boolean {
  return body.trim().length < MIN_DRAFT_BODY_CHARS;
}

export const WRITER_SECTION_KEYS = [
  "executive_summary",
  "need_statement",
  "project_description",
  "budget_narrative",
] as const;
