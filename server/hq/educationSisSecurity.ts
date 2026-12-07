/**
 * Granular Education SIS permissions and record validation.
 * Synthetic students only. Duplicate attendance and fabricated hours are rejected.
 */
import { hasPermission, type Permission } from "./enterpriseRoles";
import { getDb } from "../db";
import { EDUCATION_WATERMARK } from "./educationRegulatory";

export const EDUCATION_SIS_PERMISSIONS = {
  admin: "hq.education.admin",
  faculty: "hq.education.faculty",
  admissions: "hq.education.admissions",
  finance: "hq.education.finance",
  compliance: "hq.education.compliance",
  studentRecords: "hq.education.student_records",
  approve: "hq.education.approve",
} as const satisfies Record<string, Permission>;

export class EducationValidationError extends Error {
  status = 400;
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function canReadStudentRecords(role: string): boolean {
  return hasPermission(role, EDUCATION_SIS_PERMISSIONS.studentRecords);
}

export function canWriteFacultyRecords(role: string): boolean {
  return hasPermission(role, EDUCATION_SIS_PERMISSIONS.faculty) || hasPermission(role, EDUCATION_SIS_PERMISSIONS.admin);
}

export function canReadEducationFinance(role: string): boolean {
  return hasPermission(role, EDUCATION_SIS_PERMISSIONS.finance) || hasPermission(role, EDUCATION_SIS_PERMISSIONS.admin);
}

export function canReadEducationCompliance(role: string): boolean {
  return hasPermission(role, EDUCATION_SIS_PERMISSIONS.compliance) || hasPermission(role, EDUCATION_SIS_PERMISSIONS.admin);
}

export function canExportStudentRecords(role: string): boolean {
  return canReadStudentRecords(role);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CLOCK_HOURS = 12;

export async function assertValidSisWrite(input: {
  student_id: string;
  program_id: string;
  session_date?: string;
  clock_hours?: number;
  score?: number;
  progress_pct?: number;
  kind: "attendance" | "exam" | "progress" | "note" | "placement";
}) {
  const db = await getDb();
  const studentId = String(input.student_id ?? "").trim();
  const programId = String(input.program_id ?? "").trim();
  if (!studentId || studentId === "undefined") {
    throw new EducationValidationError("invalid_student_id", "Student id is required and must match a synthetic SIS record.");
  }
  const student = await db.get<{
    id: string;
    synthetic: number;
    program_id: string | null;
  }>("SELECT id, synthetic, program_id FROM hq_edu_students WHERE id = ?", studentId);
  if (!student) {
    throw new EducationValidationError("invalid_student_id", "Unknown student id.");
  }
  if (Number(student.synthetic) !== 1) {
    throw new EducationValidationError("synthetic_only", "Only synthetic students may be written in this review module.");
  }
  if (input.kind !== "note" && input.kind !== "placement") {
    if (!programId) {
      throw new EducationValidationError("invalid_program", "Program id is required.");
    }
    const program = await db.get<{ id: string; school_id: string }>(
      "SELECT id, school_id FROM hq_edu_programs WHERE id = ?",
      programId,
    );
    if (!program) {
      throw new EducationValidationError("invalid_program", "Unknown program id.");
    }
    const enrolled = await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM hq_edu_enrollments WHERE student_id = ? AND program_id = ?",
      studentId,
      programId,
    );
    if (student.program_id !== programId && !enrolled?.c) {
      throw new EducationValidationError(
        "program_relationship",
        "Student is not related to that program. Cross-school hour fabrication is blocked.",
      );
    }
  }
  if (input.kind === "attendance") {
    const session = String(input.session_date ?? "");
    if (!DATE_RE.test(session)) {
      throw new EducationValidationError("invalid_attendance_date", "session_date must be YYYY-MM-DD.");
    }
    const parsed = new Date(`${session}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) {
      throw new EducationValidationError("invalid_attendance_date", "session_date is not a real calendar date.");
    }
    const today = new Date();
    const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    if (parsed.getTime() > todayUtc + 86400000) {
      throw new EducationValidationError("invalid_attendance_date", "Attendance cannot be posted more than one day in the future.");
    }
    if (session < "2015-02-13") {
      throw new EducationValidationError("invalid_attendance_date", "Attendance cannot predate IFCDC formation.");
    }
    const hours = Number(input.clock_hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_CLOCK_HOURS) {
      throw new EducationValidationError(
        "invalid_clock_hours",
        `Clock hours must be greater than 0 and at most ${MAX_CLOCK_HOURS} per session.`,
      );
    }
    const dup = await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM hq_edu_attendance WHERE student_id = ? AND program_id = ? AND session_date = ?",
      studentId,
      programId,
      session,
    );
    if ((dup?.c ?? 0) > 0) {
      throw new EducationValidationError("duplicate_attendance", "Duplicate attendance for that student, program, and date is blocked.");
    }
  }
  if (input.kind === "exam") {
    const score = Number(input.score);
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      throw new EducationValidationError("invalid_exam", "Exam score must be 0–100.");
    }
  }
  if (input.kind === "progress") {
    const pct = Number(input.progress_pct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new EducationValidationError("invalid_progress", "Progress percent must be 0–100.");
    }
  }
  return { watermark: EDUCATION_WATERMARK, studentId, programId };
}
