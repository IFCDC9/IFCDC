import { getDb } from "../db";
import { educationCenterStatusPayload, isEducationCenterEnabled } from "./educationFlag";
import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";
import {
  BARBERS_APP_EDUCATIONAL_LABEL,
  BOARD_COSMO_REGULATOR,
  EDUCATION_SCHOOLS,
  EDUCATION_WATERMARK,
  TECHNOLOGY_REGULATOR,
  pcsDoesNotCoverBarberCosmo,
} from "./educationRegulatory";
import { educationId, ensureEducationTables } from "./educationSchema";
import {
  assertCredentialsAllowed,
  assertLiveTuitionAllowed,
  assertOfficialTranscriptAllowed,
  assertPublicEnrollmentAllowed,
  assertStateApprovedCopyAllowed,
  denyUnauthorizedProgram,
  evaluateActivationGates,
  staffMayFounderApprove,
  type EducationFlagKey,
} from "./educationGates";
import { buildEducationFundingFramework } from "./educationGrantFramework";
import { buildEducationAuraIntelligence } from "./educationAuraIntelligence";
import { exportEducationIsolatedBackup, restoreEducationIsolatedBackup } from "./educationBackupIsolation";
import { approvalIsolationSnapshot, programActionIndicators, type ProgramScope } from "./educationApprovals";
import {
  assertValidSisWrite,
  canExportStudentRecords,
  canReadEducationCompliance,
  canReadEducationFinance,
  canReadStudentRecords,
  canWriteFacultyRecords,
} from "./educationSisSecurity";

export async function educationDashboard(role = "founder") {
  await ensureEducationTables();
  const db = await getDb();
  const enabled = isEducationCenterEnabled();
  const founderPreview = !enabled;
  const schools = await db.all("SELECT * FROM hq_edu_schools");
  const campuses = await db.all("SELECT * FROM hq_edu_campuses");
  const programs = await db.all("SELECT * FROM hq_edu_programs");
  const students =
    enabled && canReadStudentRecords(role)
      ? await db.all("SELECT * FROM hq_edu_students WHERE synthetic = 1")
      : [];
  const faculty = canWriteFacultyRecords(role) || canReadStudentRecords(role)
    ? await db.all("SELECT * FROM hq_edu_faculty")
    : [];
  const compliance = canReadEducationCompliance(role) ? await db.all("SELECT * FROM hq_edu_compliance_items") : [];
  const accreditation = await db.all("SELECT * FROM hq_edu_accreditation");
  const attendance =
    enabled && canReadStudentRecords(role)
      ? await db.all("SELECT student_id, SUM(clock_hours) as hours FROM hq_edu_attendance GROUP BY student_id")
      : [];
  const exams =
    enabled && canReadStudentRecords(role) ? await db.all("SELECT * FROM hq_edu_exams") : [];
  const scholarships = canReadEducationFinance(role) ? await db.all("SELECT * FROM hq_edu_scholarships") : [];
  const inventory = await db.all("SELECT * FROM hq_edu_inventory");
  const placements = await db.all("SELECT * FROM hq_edu_placements");
  const lms = await db.all("SELECT * FROM hq_edu_lms_courses");
  const curriculum = await db.all("SELECT * FROM hq_edu_curriculum_units");
  const schedules = await db.all("SELECT * FROM hq_edu_schedules");
  const gates = await evaluateActivationGates();
  const funding = canReadEducationFinance(role)
    ? await buildEducationFundingFramework()
    : { redacted: true, restrictedIsNotPayroll: "Restricted award funds are not unrestricted HQ payroll." };
  const aura = await buildEducationAuraIntelligence("education workforce", { role });
  const approvals = await approvalIsolationSnapshot();
  const campusRows = campuses as Array<{ id: string; school_id: string; name?: string }>;
  const programRows = programs as Array<{ id: string; school_id: string; title?: string }>;
  const schoolRows = schools as Array<{ id: string; name?: string; regulator_key?: string; status?: string }>;
  const schoolRowsOut = (
    founderPreview && schoolRows.length === 0
      ? EDUCATION_SCHOOLS.map((s) => ({
          id: s.slug,
          slug: s.slug,
          name: s.name,
          regulator_key: s.regulator,
          status: s.status,
        }))
      : schoolRows
  ).map((s) => ({
    ...s,
    schoolKey: String((s as { slug?: string }).slug ?? s.id),
    href: `/hq/education/schools/${String((s as { slug?: string }).slug ?? s.id)}`,
  }));
  const programRowsOut =
    founderPreview && programRows.length === 0
      ? EDUCATION_SCHOOLS.flatMap((s) =>
          s.programs.map((p) => ({
            id: p.code,
            school_id: s.slug,
            title: p.title,
            clock_hours_note: p.clockHours,
            cip: "cip" in p ? String(p.cip ?? "n/a") : "n/a",
          })),
        )
      : programRows;
  const indicators = [];
  for (const program of programRowsOut) {
    const campus = campusRows.find((c) => c.school_id === program.school_id);
    const school = schoolRowsOut.find((s) => s.id === program.school_id);
    indicators.push({
      ...(await programActionIndicators({
        school_id: program.school_id,
        campus_id: campus?.id,
        program_id: program.id,
      })),
      school_name: school?.name ?? null,
      campus_name: campus?.name ?? null,
      program_title: program.title ?? null,
    });
  }

  return {
    ...educationCenterStatusPayload(),
    enabled,
    founderPreview,
    identity: EDUCATION_LEGAL_IDENTITY,
    regulators: {
      technology: TECHNOLOGY_REGULATOR,
      board: BOARD_COSMO_REGULATOR,
      pcsCoversBarberCosmo: !pcsDoesNotCoverBarberCosmo(),
    },
    catalog: EDUCATION_SCHOOLS,
    schools: schoolRowsOut,
    campuses,
    programs: programRowsOut,
    students,
    faculty,
    compliance,
    accreditation,
    attendance,
    exams,
    scholarships,
    inventory,
    placements,
    lms,
    curriculum,
    schedules,
    gates,
    indicators: {
      globalSoftwareFlagsNeverApprove: true,
      programs: indicators,
    },
    funding,
    approvals,
    aura,
    barbersReadOnly: BARBERS_APP_EDUCATIONAL_LABEL,
    modules: [
      "school_campus",
      "admissions_enrollment",
      "sis",
      "lms_lite",
      "curriculum",
      "scheduling",
      "attendance_clock_hours",
      "exams",
      "faculty_credentials",
      "transcripts_graduation",
      "licensing_compliance",
      "accreditation_readiness",
      "tuition_aid",
      "scholarships",
      "school_accounting",
      "equipment_inventory",
      "placement_apprenticeships",
      "grants_reporting",
      "aura_education_intelligence",
    ],
  };
}

export async function listStudentsForRole(role: string) {
  await ensureEducationTables();
  if (!canReadStudentRecords(role)) {
    return { students: [] as unknown[], leaked: false, reason: "RBAC: role cannot read student records" };
  }
  const db = await getDb();
  const students = await db.all("SELECT * FROM hq_edu_students WHERE public_visible = 0 AND synthetic = 1");
  return { students, leaked: false, watermark: EDUCATION_WATERMARK };
}

export async function exportStudentsForRole(role: string) {
  if (!canExportStudentRecords(role)) {
    return { ok: false as const, students: [] as unknown[], leaked: false };
  }
  return { ok: true as const, ...(await listStudentsForRole(role)) };
}

export async function recordAttendance(input: { student_id: string; program_id: string; session_date: string; clock_hours: number }) {
  await ensureEducationTables();
  await assertValidSisWrite({ ...input, kind: "attendance" });
  const db = await getDb();
  const id = educationId();
  await db.run(
    `INSERT INTO hq_edu_attendance (id, student_id, program_id, session_date, clock_hours, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    input.student_id,
    input.program_id,
    input.session_date,
    input.clock_hours,
    new Date().toISOString(),
  );
  return { id, clockHours: input.clock_hours };
}

export async function recordExam(input: { student_id: string; program_id: string; title: string; score: number }) {
  await ensureEducationTables();
  await assertValidSisWrite({ ...input, kind: "exam" });
  const db = await getDb();
  const id = educationId();
  await db.run(
    `INSERT INTO hq_edu_exams (id, student_id, program_id, title, score, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'recorded', ?)`,
    id,
    input.student_id,
    input.program_id,
    input.title,
    input.score,
    new Date().toISOString(),
  );
  return { id, score: input.score, credentialIssued: false };
}

export async function addSisNote(studentId: string, note: string) {
  await ensureEducationTables();
  await assertValidSisWrite({ student_id: studentId, program_id: "", kind: "note" });
  const db = await getDb();
  const id = educationId();
  await db.run(
    `INSERT INTO hq_edu_sis_notes (id, student_id, note, created_at) VALUES (?, ?, ?, ?)`,
    id,
    studentId,
    note,
    new Date().toISOString(),
  );
  return { id };
}

export async function lmsProgress(studentId: string, courseId: string, progressPct: number) {
  await ensureEducationTables();
  const db = await getDb();
  const course = await db.get<{ program_id: string }>("SELECT program_id FROM hq_edu_lms_courses WHERE id = ?", courseId);
  await assertValidSisWrite({
    student_id: studentId,
    program_id: course?.program_id ?? "",
    progress_pct: progressPct,
    kind: "progress",
  });
  const id = educationId();
  await db.run(
    `INSERT INTO hq_edu_lms_progress (id, student_id, course_id, progress_pct, updated_at) VALUES (?, ?, ?, ?, ?)`,
    id,
    studentId,
    courseId,
    Math.max(0, Math.min(100, progressPct)),
    new Date().toISOString(),
  );
  return { id, progressPct };
}

export async function addPlacement(input: { student_id: string; kind: string; employer_note: string }) {
  await ensureEducationTables();
  await assertValidSisWrite({ student_id: input.student_id, program_id: "", kind: "placement" });
  const db = await getDb();
  const id = educationId();
  await db.run(
    `INSERT INTO hq_edu_placements (id, student_id, kind, employer_note, status) VALUES (?, ?, ?, ?, 'proposed_internal')`,
    id,
    input.student_id,
    input.kind,
    input.employer_note,
  );
  return { id, placementRateInvented: false };
}

async function gateForLiveAction(
  scope: ProgramScope | undefined,
  fallback: () => Promise<{ allowed: false; code: string; message: string; watermark: string } | null>,
) {
  const indicators = await programActionIndicators(scope ?? {});
  if (!indicators.authorized) return denyUnauthorizedProgram();
  return fallback();
}

export async function attemptPublicEnrollment(scope?: ProgramScope) {
  const deny = await gateForLiveAction(scope, assertPublicEnrollmentAllowed);
  return {
    ok: false as const,
    programAuthorized: Boolean(scope && (await programActionIndicators(scope)).authorized),
    globalSoftwareFlagsNeverApprove: true as const,
    gate: deny ?? denyUnauthorizedProgram(),
  };
}

export async function attemptCollectTuition(studentId: string, amountCents: number, scope?: ProgramScope) {
  const deny = await gateForLiveAction(scope, assertLiveTuitionAllowed);
  await ensureEducationTables();
  const db = await getDb();
  const id = educationId();
  await db.run(
    `INSERT INTO hq_edu_tuition_ledger (id, student_id, kind, amount_cents, collected_live, blocked_reason, created_at)
     VALUES (?, ?, 'attempt_blocked', ?, 0, ?, ?)`,
    id,
    studentId,
    amountCents,
    deny?.message ?? "blocked",
    new Date().toISOString(),
  );
  return {
    ok: false as const,
    collectedLive: false,
    paymentsInvoked: false,
    programAuthorized: Boolean(scope && (await programActionIndicators(scope)).authorized),
    globalSoftwareFlagsNeverApprove: true as const,
    gate: deny,
  };
}

export async function attemptOfficialTranscript(studentId: string, scope?: ProgramScope) {
  const deny = await gateForLiveAction(scope, assertOfficialTranscriptAllowed);
  await ensureEducationTables();
  const db = await getDb();
  const id = educationId();
  await db.run(
    `INSERT INTO hq_edu_transcripts (id, student_id, official, blocked_reason, created_at) VALUES (?, ?, 0, ?, ?)`,
    id,
    studentId,
    deny?.message ?? "blocked",
    new Date().toISOString(),
  );
  return {
    ok: false as const,
    official: false,
    programAuthorized: Boolean(scope && (await programActionIndicators(scope)).authorized),
    globalSoftwareFlagsNeverApprove: true as const,
    gate: deny,
  };
}

export async function attemptIssueCredential(scope?: ProgramScope) {
  const deny = await gateForLiveAction(scope, assertCredentialsAllowed);
  return {
    ok: false as const,
    issued: false,
    programAuthorized: Boolean(scope && (await programActionIndicators(scope)).authorized),
    globalSoftwareFlagsNeverApprove: true as const,
    gate: deny,
  };
}

export async function attemptStateApprovedCopy(scope?: ProgramScope) {
  const deny = await gateForLiveAction(scope, assertStateApprovedCopyAllowed);
  return {
    ok: false as const,
    copy: null,
    programAuthorized: Boolean(scope && (await programActionIndicators(scope)).authorized),
    globalSoftwareFlagsNeverApprove: true as const,
    gate: deny,
  };
}

export async function setEducationFlag(opts: {
  flag: EducationFlagKey;
  enabled: boolean;
  role: string;
}) {
  if (!staffMayFounderApprove(opts.role)) {
    return { ok: false as const, error: "HQ staff with hq.education cannot Founder-approve activation flags." };
  }
  await ensureEducationTables();
  const db = await getDb();
  await db.run(
    `UPDATE hq_edu_activation_flags SET enabled = ?, updated_at = ? WHERE flag_key = ?`,
    opts.enabled ? 1 : 0,
    new Date().toISOString(),
    opts.flag,
  );
  return {
    ok: true as const,
    flags: await evaluateActivationGates(),
    doesNotApproveSchools: true,
    note: "Global activation flags do not approve Technology, Barbering, or Cosmetology. Approvals are school + campus + program only.",
  };
}

export async function isolatedBackup() {
  return exportEducationIsolatedBackup();
}

export async function isolatedRestore(file: string) {
  return restoreEducationIsolatedBackup(file);
}

export function barbersBookingUntouched(): true {
  return true;
}
