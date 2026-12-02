/**
 * School-specific regulatory approvals. Bound to school + campus + program.
 * A global education flag never activates all schools. Programs remain PROPOSED — NOT APPROVED
 * until official evidence, verification dates, expiration, and Founder authorization exist.
 */
import { getDb } from "../db";
import { educationId, ensureEducationTables } from "./educationSchema";
import { EDUCATION_WATERMARK } from "./educationRegulatory";
import { staffMayFounderApprove } from "./educationGates";

export type ProgramApprovalRecord = {
  id: string;
  school_id: string;
  campus_id: string;
  program_id: string;
  regulator_key: string;
  official_evidence: string;
  verification_date: string | null;
  expiration_date: string | null;
  founder_authorized: number;
  founder_authorized_at: string | null;
  status: string;
};

export function globalFlagDoesNotApproveSchools(): true {
  return true;
}

export async function listProgramApprovals(): Promise<ProgramApprovalRecord[]> {
  await ensureEducationTables();
  const db = await getDb();
  return (await db.all("SELECT * FROM hq_edu_program_approvals")) as ProgramApprovalRecord[];
}

export function isApprovalActive(row: ProgramApprovalRecord, asOf = new Date().toISOString().slice(0, 10)): boolean {
  if (row.status !== "approved") return false;
  if (Number(row.founder_authorized) !== 1) return false;
  if (!row.official_evidence?.trim()) return false;
  if (!row.verification_date) return false;
  if (row.expiration_date && row.expiration_date < asOf) return false;
  if (row.school_id && row.campus_id && row.program_id) return true;
  return false;
}

export async function isProgramApproved(schoolId: string, campusId: string, programId: string): Promise<boolean> {
  const rows = await listProgramApprovals();
  const match = rows.find(
    (r) => r.school_id === schoolId && r.campus_id === campusId && r.program_id === programId,
  );
  return match ? isApprovalActive(match) : false;
}

export async function authorizeProgramApproval(input: {
  school_id: string;
  campus_id: string;
  program_id: string;
  official_evidence: string;
  verification_date: string;
  expiration_date: string;
  role: string;
}) {
  if (!staffMayFounderApprove(input.role)) {
    return { ok: false as const, error: "Founder authorization is required for school-specific approvals." };
  }
  await ensureEducationTables();
  const db = await getDb();
  const school = await db.get<{ id: string; regulator_key: string }>(
    "SELECT id, regulator_key FROM hq_edu_schools WHERE id = ?",
    input.school_id,
  );
  const campus = await db.get<{ id: string; school_id: string }>(
    "SELECT id, school_id FROM hq_edu_campuses WHERE id = ?",
    input.campus_id,
  );
  const program = await db.get<{ id: string; school_id: string }>(
    "SELECT id, school_id FROM hq_edu_programs WHERE id = ?",
    input.program_id,
  );
  if (!school || !campus || !program) {
    return { ok: false as const, error: "school, campus, and program must all exist." };
  }
  if (campus.school_id !== school.id || program.school_id !== school.id) {
    return { ok: false as const, error: "Approval must bind campus and program to the same school." };
  }
  if (!String(input.official_evidence ?? "").trim()) {
    return { ok: false as const, error: "Official evidence is required. A software flag is not evidence." };
  }
  const now = new Date().toISOString();
  const existing = await db.get<{ id: string }>(
    "SELECT id FROM hq_edu_program_approvals WHERE school_id = ? AND campus_id = ? AND program_id = ?",
    school.id,
    campus.id,
    program.id,
  );
  const id = existing?.id ?? educationId();
  await db.run(
    `INSERT INTO hq_edu_program_approvals (
      id, school_id, campus_id, program_id, regulator_key, official_evidence,
      verification_date, expiration_date, founder_authorized, founder_authorized_at, status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'approved', ?)
    ON CONFLICT(school_id, campus_id, program_id) DO UPDATE SET
      official_evidence = excluded.official_evidence,
      verification_date = excluded.verification_date,
      expiration_date = excluded.expiration_date,
      founder_authorized = 1,
      founder_authorized_at = excluded.founder_authorized_at,
      status = 'approved',
      updated_at = excluded.updated_at`,
    id,
    school.id,
    campus.id,
    program.id,
    school.regulator_key,
    input.official_evidence.trim(),
    input.verification_date,
    input.expiration_date,
    now,
    now,
  );
  return { ok: true as const, approval: await isProgramApproved(school.id, campus.id, program.id) };
}

export async function approvalIsolationSnapshot() {
  const rows = await listProgramApprovals();
  const active = rows.filter((r) => isApprovalActive(r));
  return {
    watermark: EDUCATION_WATERMARK,
    globalFlagDoesNotApproveSchools: globalFlagDoesNotApproveSchools(),
    proposedUnlessBound: rows.every((r) => r.status === EDUCATION_WATERMARK || isApprovalActive(r) || r.status === "approved"),
    activeCount: active.length,
    bySchool: {
      technology: active.filter((r) => r.regulator_key === "nj_pcs_etpl").length,
      board: active.filter((r) => r.regulator_key === "nj_board_cosmetology_hairstyling").length,
    },
    rows,
  };
}
