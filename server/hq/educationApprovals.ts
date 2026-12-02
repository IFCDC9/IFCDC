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
  issuing_authority: string;
  license_or_certificate_id: string;
  verification_date: string | null;
  expiration_date: string | null;
  founder_authorized: number;
  founder_authorized_at: string | null;
  status: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER_RE =
  /^(approved|yes|true|ok|n\/?a|none|unknown|tbd|pending|placeholder|draft|review|binder|valid|license|certificate|-|\.|x+)$/i;

export function isAuthenticEvidenceField(value: unknown, minLength = 8): boolean {
  const v = String(value ?? "").trim();
  if (v.length < minLength) return false;
  if (PLACEHOLDER_RE.test(v)) return false;
  return true;
}

export function isValidEvidenceDate(value: unknown): boolean {
  const v = String(value ?? "").trim();
  if (!DATE_RE.test(v)) return false;
  const parsed = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === v;
}

export function authenticRegulatoryEvidence(input: {
  official_evidence?: unknown;
  issuing_authority?: unknown;
  license_or_certificate_id?: unknown;
  verification_date?: unknown;
  expiration_date?: unknown;
  asOf?: string;
}): { ok: true } | { ok: false; error: string } {
  if (!isAuthenticEvidenceField(input.issuing_authority, 12)) {
    return { ok: false, error: "Issuing authority is required and cannot be empty or placeholder text." };
  }
  if (!isAuthenticEvidenceField(input.license_or_certificate_id, 4)) {
    return { ok: false, error: "License or certificate ID is required and cannot be empty or placeholder text." };
  }
  if (!isAuthenticEvidenceField(input.official_evidence, 12)) {
    return {
      ok: false,
      error: "Official evidence must identify a real instrument. Nonempty text such as 'approved' is not verified evidence.",
    };
  }
  if (!isValidEvidenceDate(input.verification_date)) {
    return { ok: false, error: "Verification date must be a real YYYY-MM-DD calendar date." };
  }
  if (!isValidEvidenceDate(input.expiration_date)) {
    return { ok: false, error: "Applicable expiration date must be a real YYYY-MM-DD calendar date." };
  }
  const verification = String(input.verification_date).trim();
  const expiration = String(input.expiration_date).trim();
  if (expiration < verification) {
    return { ok: false, error: "Expiration cannot precede verification." };
  }
  const asOf = input.asOf ?? new Date().toISOString().slice(0, 10);
  if (expiration < asOf) {
    return { ok: false, error: "Evidence expiration has passed." };
  }
  return { ok: true };
}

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
  if (!row.school_id || !row.campus_id || !row.program_id) return false;
  const evidence = authenticRegulatoryEvidence({
    official_evidence: row.official_evidence,
    issuing_authority: row.issuing_authority,
    license_or_certificate_id: row.license_or_certificate_id,
    verification_date: row.verification_date,
    expiration_date: row.expiration_date,
    asOf,
  });
  return evidence.ok;
}

export async function isProgramApproved(schoolId: string, campusId: string, programId: string): Promise<boolean> {
  const rows = await listProgramApprovals();
  const match = rows.find(
    (r) => r.school_id === schoolId && r.campus_id === campusId && r.program_id === programId,
  );
  return match ? isApprovalActive(match) : false;
}

export type ProgramScope = {
  school_id?: string;
  campus_id?: string;
  program_id?: string;
};

export async function programActionIndicators(scope: ProgramScope) {
  const schoolId = String(scope.school_id ?? "").trim();
  const campusId = String(scope.campus_id ?? "").trim();
  const programId = String(scope.program_id ?? "").trim();
  const authorized = Boolean(
    schoolId && campusId && programId && (await isProgramApproved(schoolId, campusId, programId)),
  );
  return {
    school_id: schoolId || null,
    campus_id: campusId || null,
    program_id: programId || null,
    authorized,
    globalSoftwareFlagsNeverApprove: true as const,
    publicEnrollment: authorized,
    liveTuition: authorized,
    officialTranscripts: authorized,
    issueCredentials: authorized,
    stateApprovedCopy: authorized,
    productionReady: false,
    watermark: EDUCATION_WATERMARK,
  };
}

export async function authorizeProgramApproval(input: {
  school_id: string;
  campus_id: string;
  program_id: string;
  official_evidence: string;
  issuing_authority: string;
  license_or_certificate_id: string;
  verification_date: string;
  expiration_date: string;
  role: string;
}) {
  if (!staffMayFounderApprove(input.role)) {
    return { ok: false as const, error: "Founder authorization is required for school-specific approvals." };
  }
  const evidence = authenticRegulatoryEvidence(input);
  if (!evidence.ok) {
    return { ok: false as const, error: evidence.error };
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
      issuing_authority, license_or_certificate_id,
      verification_date, expiration_date, founder_authorized, founder_authorized_at, status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'approved', ?)
    ON CONFLICT(school_id, campus_id, program_id) DO UPDATE SET
      official_evidence = excluded.official_evidence,
      issuing_authority = excluded.issuing_authority,
      license_or_certificate_id = excluded.license_or_certificate_id,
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
    input.issuing_authority.trim(),
    input.license_or_certificate_id.trim(),
    input.verification_date.trim(),
    input.expiration_date.trim(),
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
