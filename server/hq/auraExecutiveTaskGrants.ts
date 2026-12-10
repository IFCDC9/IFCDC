/**
 * Grants-first producer. Uses Grant Center / Writer / Detroit / knowledge records.
 * Never invents eligibility, awards, deadlines, or amounts. Unknown stays Unknown.
 * No autonomous submissions or funder contact. SAM.gov: no auto probes.
 */
import { getDb } from "../db";
import { createExecutiveAssignment } from "./auraExecutiveTaskEngine";
import { requestFounderApproval } from "./auraExecutiveTaskApprovals";
import { isAuraExecutiveHourlyEnabled } from "./auraExecutiveTaskPolicy";

export type GrantClassification = "nj" | "detroit" | "shared" | "unknown";

export type GrantAssessment = {
  opportunityId: string;
  title: string;
  classification: GrantClassification;
  deadline: string;
  amount: string;
  eligibility: string;
  eligibilityReasons: string[];
  costMatch: string;
  gosPersonnelIndirect: string;
  matching: string;
  reimbursement: string;
  restrictedPayroll: "restricted" | "unrestricted" | "Unknown";
  sourceUrl: string;
  sourceType: string;
  invented: false;
  submission: "not_authorized";
  funderContact: "not_authorized";
  samAutoProbe: false;
};

function unknown(value: unknown): string {
  const text = String(value ?? "").trim();
  return text || "Unknown";
}

export function classifyGrantGeography(row: Record<string, unknown>): GrantClassification {
  const blob = `${row.title || ""} ${row.funder || ""} ${row.geography || ""} ${row.description || ""}`.toLowerCase();
  const nj = /\b(new jersey|nj\b|newark|camden|trenton)\b/.test(blob);
  const detroit = /\bdetroit|wayne county|michigan\b/.test(blob);
  if (nj && detroit) return "shared";
  if (nj) return "nj";
  if (detroit) return "detroit";
  return "unknown";
}

export function restrictedVsUnrestrictedPayroll(row: Record<string, unknown>): "restricted" | "unrestricted" | "Unknown" {
  const text = `${row.allowable_costs || ""} ${row.budget_notes || ""} ${row.eligibility || ""}`.toLowerCase();
  if (!text.trim()) return "Unknown";
  if (/unrestricted/.test(text) && /payroll|personnel|salary/.test(text)) return "unrestricted";
  if (/restricted/.test(text) && /payroll|personnel|salary/.test(text)) return "restricted";
  return "Unknown";
}

export function assessGrantRow(row: Record<string, unknown>): GrantAssessment {
  return {
    opportunityId: String(row.id || "Unknown"),
    title: unknown(row.title),
    classification: classifyGrantGeography(row),
    deadline: unknown(row.deadline),
    amount: unknown(row.amount_max ?? row.amount ?? row.award_ceiling),
    eligibility: unknown(row.eligibility ?? row.eligibility_result),
    eligibilityReasons: unknown(row.eligibility_evidence).split(";").map((s) => s.trim()).filter(Boolean).length
      ? unknown(row.eligibility_evidence).split(";").map((s) => s.trim()).filter(Boolean)
      : ["Unknown"],
    costMatch: unknown(row.match_requirement ?? row.cost_share),
    gosPersonnelIndirect: unknown(row.indirect_rate ?? row.gos_notes),
    matching: unknown(row.matching ?? row.match_requirement),
    reimbursement: unknown(row.reimbursement ?? row.payment_type),
    restrictedPayroll: restrictedVsUnrestrictedPayroll(row),
    sourceUrl: unknown(row.url),
    sourceType: unknown(row.source_type),
    invented: false,
    submission: "not_authorized",
    funderContact: "not_authorized",
    samAutoProbe: false,
  };
}

const cycleDedupe = new Set<string>();

export function resetGrantProducerDedupeForTests(): void {
  cycleDedupe.clear();
}

export async function produceHourlyCycleAssignments(cycleId: string): Promise<{
  created: number;
  assessments: GrantAssessment[];
  skippedDuplicate: boolean;
  skippedHourlyDisabled: boolean;
}> {
  if (!isAuraExecutiveHourlyEnabled()) {
    return { created: 0, assessments: [], skippedDuplicate: false, skippedHourlyDisabled: true };
  }
  const key = `cycle:${cycleId}`;
  if (cycleDedupe.has(key)) return { created: 0, assessments: [], skippedDuplicate: true, skippedHourlyDisabled: false };
  cycleDedupe.add(key);

  const creator = { id: "aura-hourly-producer", email: "system-scheduler@ifcdc.org" };
  await createExecutiveAssignment({
    idempotencyKey: `hourly-cycle:${cycleId}`,
    creator,
    department: "executive",
    objective: `Hourly cycle ${cycleId}: broad funding discovery (monitoring/briefing remain on the existing autonomous cycle).`,
    priority: 1,
    kind: "hourly_cycle",
    grantQualified: true,
    steps: [{ kind: "grant_discover", payload: { cycleId } }, { kind: "checkpoint" }],
    requiresFounderApproval: false,
  });

  const assessments = await discoverGrantAssessments();
  let created = 1;
  for (const assessment of assessments.slice(0, 8)) {
    await createExecutiveAssignment({
      idempotencyKey: `grant-assess:${assessment.opportunityId}:${cycleId}`,
      creator,
      department: "grants",
      objective: `Verify and package identified grant ${assessment.title} — no submit, no funder contact.`,
      priority: 1,
      deadline: assessment.deadline === "Unknown" ? null : assessment.deadline,
      kind: "grant_assess",
      grantQualified: true,
      steps: [
        { kind: "grant_verify", payload: assessment },
        { kind: "grant_package", payload: { opportunityId: assessment.opportunityId, submit: false } },
        { kind: "await_approval", payload: { opportunityId: assessment.opportunityId } },
      ],
      requiresFounderApproval: true,
    });
    created += 1;
  }
  return { created, assessments, skippedDuplicate: false, skippedHourlyDisabled: false };
}

/** Columns that exist on Grant Center `grant_opportunities` after HQ migrations. Never SELECT invented names. */
export const GRANT_CENTER_ASSESS_COLUMNS = [
  "id",
  "title",
  "funder",
  "geography",
  "description",
  "deadline",
  "amount_max",
  "amount_min",
  "award_ceiling",
  "estimated_funding",
  "eligibility",
  "eligibility_result",
  "eligibility_evidence",
  "match_requirements",
  "cost_share_required",
  "allowable_costs",
  "source_type",
  "import_status",
  "is_live",
  "status",
  "url",
  "updated_at",
] as const;

export type GrantCenterDiscoverMeta = {
  assessments: GrantAssessment[];
  tablePresent: boolean;
  columnsUsed: string[];
  queryError: string | null;
  source: "grant_opportunities";
  database: "IFCDC_DATA_DIR/ifcdc.db";
};

export async function discoverGrantCenterForCommandCenter(): Promise<GrantCenterDiscoverMeta> {
  const db = await getDb();
  try {
    const info = (await db.all("SELECT name FROM pragma_table_info('grant_opportunities')")) as { name?: string }[];
    const names = new Set(info.map((row) => String(row.name ?? "")).filter(Boolean));
    if (!names.has("id")) {
      return {
        assessments: [],
        tablePresent: false,
        columnsUsed: [],
        queryError: "grant_opportunities table is not available in this database",
        source: "grant_opportunities",
        database: "IFCDC_DATA_DIR/ifcdc.db",
      };
    }
    const columns = GRANT_CENTER_ASSESS_COLUMNS.filter((column) => names.has(column));
    const sourceFilter = names.has("source_type") ? "WHERE COALESCE(source_type, '') != 'dev_seed'" : "";
    const order = names.has("updated_at") ? "ORDER BY updated_at DESC" : "";
    const sql = `SELECT ${columns.join(", ")} FROM grant_opportunities ${sourceFilter} ${order} LIMIT 25`.replace(/\s+/g, " ").trim();
    const rows = (await db.all(sql)) as Record<string, unknown>[];
    return {
      assessments: rows.map(assessGrantRow),
      tablePresent: true,
      columnsUsed: columns,
      queryError: null,
      source: "grant_opportunities",
      database: "IFCDC_DATA_DIR/ifcdc.db",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[aura-exec] Grant Center read failed:", message);
    return {
      assessments: [],
      tablePresent: true,
      columnsUsed: [],
      queryError: message,
      source: "grant_opportunities",
      database: "IFCDC_DATA_DIR/ifcdc.db",
    };
  }
}

export async function discoverGrantAssessments(): Promise<GrantAssessment[]> {
  const discovered = await discoverGrantCenterForCommandCenter();
  return discovered.assessments;
}

export async function prepareFounderGrantPackage(opts: {
  opportunityId: string;
  assessment: GrantAssessment;
  creator: { id: string; email: string };
}) {
  if (opts.assessment.submission !== "not_authorized") {
    throw new Error("Autonomous grant submission is forbidden");
  }
  const task = await createExecutiveAssignment({
    idempotencyKey: `grant-package:${opts.opportunityId}`,
    creator: opts.creator,
    department: "grants",
    objective: `Founder package for ${opts.assessment.title}`,
    priority: 1,
    kind: "grant_package",
    grantQualified: true,
    steps: [
      { kind: "draft", payload: opts.assessment },
      { kind: "await_approval", payload: { opportunityId: opts.opportunityId, submit: false } },
    ],
  });
  const approval = await requestFounderApproval({
    taskId: task.id,
    actionType: "grant_package_ready",
    destination: "founder_command_center",
    payload: { opportunityId: opts.opportunityId, submit: false, contactFunder: false },
  });
  return { task, approval, samAutoProbe: false as const };
}

export function samAutoProbeForbidden(): true {
  return true;
}

export function neverInvent(value: string | null | undefined): string {
  return unknown(value);
}

export function producerEnabled(): boolean {
  return isAuraExecutiveHourlyEnabled();
}
