/**
 * Grants-first producer. Uses Grant Center / Writer / Detroit / knowledge records.
 * Never invents eligibility, awards, deadlines, or amounts. Unknown stays Unknown.
 * No autonomous submissions or funder contact. SAM.gov: no auto probes.
 */
import { getDb } from "../db";
import { createExecutiveAssignment } from "./auraExecutiveTaskEngine";
import { requestFounderApproval } from "./auraExecutiveTaskApprovals";
import { isAuraExecutiveTasksEnabled } from "./auraExecutiveTaskPolicy";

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
}> {
  const key = `cycle:${cycleId}`;
  if (cycleDedupe.has(key)) return { created: 0, assessments: [], skippedDuplicate: true };
  cycleDedupe.add(key);

  const creator = { id: "aura-hourly-producer", email: "system-scheduler@ifcdc.org" };
  await createExecutiveAssignment({
    idempotencyKey: `hourly-cycle:${cycleId}`,
    creator,
    department: "executive",
    objective: `Hourly autonomous cycle ${cycleId} produced durable assignments (monitoring/briefing remain on the existing cycle).`,
    priority: 3,
    kind: "hourly_cycle",
    steps: [{ kind: "assess", payload: { cycleId } }, { kind: "checkpoint" }],
    requiresFounderApproval: false,
  });

  const assessments = await discoverGrantAssessments();
  let created = 1;
  for (const assessment of assessments.slice(0, 8)) {
    await createExecutiveAssignment({
      idempotencyKey: `grant-assess:${assessment.opportunityId}:${cycleId}`,
      creator,
      department: "grants",
      objective: `Assess grant ${assessment.title} — no submit, no funder contact.`,
      priority: 2,
      deadline: assessment.deadline === "Unknown" ? null : assessment.deadline,
      kind: "grant_assess",
      grantQualified: true,
      steps: [
        { kind: "grant_verify", payload: assessment },
        { kind: "grant_package", payload: { opportunityId: assessment.opportunityId, submit: false } },
        { kind: "await_approval", payload: { opportunityId: assessment.opportunityId } },
      ],
    });
    created += 1;
  }
  return { created, assessments, skippedDuplicate: false };
}

export async function discoverGrantAssessments(): Promise<GrantAssessment[]> {
  const db = await getDb();
  try {
    const rows = (await db.all(
      `SELECT id, title, funder, geography, description, deadline, amount_max, amount, award_ceiling,
              eligibility, eligibility_result, eligibility_evidence, match_requirement, cost_share,
              indirect_rate, gos_notes, matching, reimbursement, payment_type, allowable_costs, budget_notes
       FROM grant_opportunities
       WHERE COALESCE(source_type, '') != 'dev_seed'
       ORDER BY updated_at DESC LIMIT 25`
    )) as Record<string, unknown>[];
    return rows.map(assessGrantRow);
  } catch {
    return [];
  }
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
  return isAuraExecutiveTasksEnabled() || process.env.NODE_ENV === "test" || process.env.IFCDC_GRANTS_QA === "1";
}
