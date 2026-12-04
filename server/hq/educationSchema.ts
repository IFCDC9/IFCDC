/**
 * Additive SQLite schema for Education & Workforce. Isolated from intake medical tables.
 * Synthetic students only. No production classification.
 */
import crypto from "crypto";
import type { Database } from "sqlite";
import { getDb } from "../db";
import { isEducationCenterEnabled } from "./educationFlag";
import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";
import { BOARD_COSMO_REGULATOR, EDUCATION_SCHOOLS, EDUCATION_WATERMARK, TECHNOLOGY_REGULATOR } from "./educationRegulatory";
import { isProductionHq } from "./grantProductionPolicy";

export function educationId() {
  return crypto.randomUUID();
}

export function maySeedEducationReviewData(): boolean {
  if (isProductionHq() || process.env.NODE_ENV === "production") return false;
  return isEducationCenterEnabled();
}

export async function ensureEducationTables(dbHandle?: Database): Promise<void> {
  const db = dbHandle ?? (await getDb());
  await db.exec(`
    CREATE TABLE IF NOT EXISTS hq_edu_schools (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      regulator_key TEXT NOT NULL,
      status TEXT NOT NULL,
      watermark TEXT NOT NULL,
      legal_name TEXT NOT NULL,
      nj_entity_id TEXT NOT NULL,
      ein TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_campuses (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT,
      sqft_unknown INTEGER DEFAULT 1,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_programs (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      clock_hours_required INTEGER,
      clock_hours_note TEXT,
      cip TEXT,
      status TEXT NOT NULL,
      UNIQUE(school_id, code)
    );

    CREATE TABLE IF NOT EXISTS hq_edu_program_approvals (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      campus_id TEXT NOT NULL,
      program_id TEXT NOT NULL,
      regulator_key TEXT NOT NULL,
      official_evidence TEXT NOT NULL DEFAULT '',
      issuing_authority TEXT NOT NULL DEFAULT '',
      license_or_certificate_id TEXT NOT NULL DEFAULT '',
      verification_date TEXT,
      expiration_date TEXT,
      founder_authorized INTEGER NOT NULL DEFAULT 0,
      founder_authorized_at TEXT,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(school_id, campus_id, program_id)
    );

    CREATE TABLE IF NOT EXISTS hq_edu_activation_flags (
      flag_key TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      founder_only INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_students (
      id TEXT PRIMARY KEY,
      synthetic INTEGER NOT NULL DEFAULT 1,
      student_code TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      school_id TEXT NOT NULL,
      program_id TEXT,
      status TEXT NOT NULL,
      public_visible INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_applications (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      program_id TEXT NOT NULL,
      status TEXT NOT NULL,
      public_enrollment INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_enrollments (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      program_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_sis_notes (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_lms_courses (
      id TEXT PRIMARY KEY,
      program_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_lms_progress (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      course_id TEXT NOT NULL,
      progress_pct INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_curriculum_units (
      id TEXT PRIMARY KEY,
      program_id TEXT NOT NULL,
      title TEXT NOT NULL,
      theory_hours INTEGER,
      practical_hours INTEGER,
      source_citation TEXT
    );

    CREATE TABLE IF NOT EXISTS hq_edu_schedules (
      id TEXT PRIMARY KEY,
      program_id TEXT NOT NULL,
      day_label TEXT NOT NULL,
      hours_label TEXT NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_attendance (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      program_id TEXT NOT NULL,
      session_date TEXT NOT NULL,
      clock_hours REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_exams (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      program_id TEXT NOT NULL,
      title TEXT NOT NULL,
      score INTEGER,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_faculty (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      credential_note TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_transcripts (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      official INTEGER NOT NULL DEFAULT 0,
      blocked_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_compliance_items (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      citation TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hq_edu_accreditation (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hq_edu_tuition_ledger (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      collected_live INTEGER NOT NULL DEFAULT 0,
      blocked_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_scholarships (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      amount_cents INTEGER,
      status TEXT NOT NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hq_edu_budget_lines (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      category TEXT NOT NULL,
      amount_cents INTEGER,
      amount_unknown INTEGER NOT NULL DEFAULT 0,
      citation TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hq_edu_inventory (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL,
      item TEXT NOT NULL,
      qty INTEGER DEFAULT 0,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_placements (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      employer_note TEXT,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_audit (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      actor_role TEXT,
      detail TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_admin_plans (
      id TEXT PRIMARY KEY,
      school_slug TEXT UNIQUE NOT NULL,
      school_id TEXT,
      body_json TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_by_role TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hq_edu_pcs_exports (
      id TEXT PRIMARY KEY,
      school_slug TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      pdf_path TEXT NOT NULL,
      docx_path TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_role TEXT,
      watermark TEXT NOT NULL,
      submitted INTEGER NOT NULL DEFAULT 0,
      approved INTEGER NOT NULL DEFAULT 0
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_edu_pcs_exports_version
      ON hq_edu_pcs_exports(school_slug, version_number);

    CREATE TABLE IF NOT EXISTS hq_edu_school_package_exports (
      id TEXT PRIMARY KEY,
      school_slug TEXT NOT NULL,
      pathway TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      pdf_path TEXT NOT NULL,
      docx_path TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_role TEXT,
      watermark TEXT NOT NULL,
      submitted INTEGER NOT NULL DEFAULT 0,
      approved INTEGER NOT NULL DEFAULT 0
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_edu_school_pkg_exports_version
      ON hq_edu_school_package_exports(school_slug, pathway, version_number);

    CREATE INDEX IF NOT EXISTS idx_edu_students_school ON hq_edu_students(school_id);
    CREATE INDEX IF NOT EXISTS idx_edu_enroll_student ON hq_edu_enrollments(student_id);
    CREATE INDEX IF NOT EXISTS idx_edu_attend_student ON hq_edu_attendance(student_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_edu_attend_unique ON hq_edu_attendance(student_id, program_id, session_date);
  `);

  const approvalCols = (await db.all("PRAGMA table_info(hq_edu_program_approvals)")) as Array<{ name: string }>;
  const approvalNames = new Set(approvalCols.map((c) => c.name));
  if (!approvalNames.has("issuing_authority")) {
    await db.exec("ALTER TABLE hq_edu_program_approvals ADD COLUMN issuing_authority TEXT NOT NULL DEFAULT ''");
  }
  if (!approvalNames.has("license_or_certificate_id")) {
    await db.exec(
      "ALTER TABLE hq_edu_program_approvals ADD COLUMN license_or_certificate_id TEXT NOT NULL DEFAULT ''",
    );
  }

  if (!dbHandle) await seedEducationIfNeeded();
}

const FLAG_KEYS = [
  "public_enrollment",
  "live_tuition_collection",
  "official_transcripts",
  "issue_credentials",
  "state_approved_copy",
  "regulatory_verified",
  "founder_approved",
] as const;

async function seedEducationIfNeeded(): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();

  for (const key of FLAG_KEYS) {
    await db.run(
      `INSERT OR IGNORE INTO hq_edu_activation_flags (flag_key, enabled, founder_only, notes, updated_at)
       VALUES (?, 0, 1, 'Default off. Founder + regulatory verification required.', ?)`,
      key,
      now,
    );
  }

  if (!maySeedEducationReviewData()) return;
  const count = (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM hq_edu_schools"))?.c ?? 0;
  if (count > 0) return;

  const schoolIds: Record<string, string> = {};
  for (const school of EDUCATION_SCHOOLS) {
    const id = educationId();
    schoolIds[school.slug] = id;
    await db.run(
      `INSERT INTO hq_edu_schools (id, slug, name, regulator_key, status, watermark, legal_name, nj_entity_id, ein, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      school.slug,
      school.name,
      school.regulator,
      EDUCATION_WATERMARK,
      EDUCATION_WATERMARK,
      EDUCATION_LEGAL_IDENTITY.legalName,
      EDUCATION_LEGAL_IDENTITY.njEntityId,
      EDUCATION_LEGAL_IDENTITY.ein,
      now,
    );
    const campusId = educationId();
    await db.run(
      `INSERT INTO hq_edu_campuses (id, school_id, name, address, sqft_unknown, status, created_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      campusId,
      id,
      "Proposed Asbury Park campus",
      EDUCATION_LEGAL_IDENTITY.mailingAddress + " (mailing; facility lease Unknown)",
      EDUCATION_WATERMARK,
      now,
    );
    for (const program of school.programs) {
      const hours = Number.parseInt(String(program.clockHours).replace(/[^0-9].*/, ""), 10);
      const pid = educationId();
      await db.run(
        `INSERT INTO hq_edu_programs (id, school_id, code, title, clock_hours_required, clock_hours_note, cip, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        pid,
        id,
        program.code,
        program.title,
        Number.isFinite(hours) ? hours : null,
        program.clockHours,
        "cip" in program ? program.cip : null,
        EDUCATION_WATERMARK,
      );
      await db.run(
        `INSERT INTO hq_edu_program_approvals (
          id, school_id, campus_id, program_id, regulator_key, official_evidence,
          issuing_authority, license_or_certificate_id,
          verification_date, expiration_date, founder_authorized, founder_authorized_at, status, updated_at
        ) VALUES (?, ?, ?, ?, ?, '', '', '', NULL, NULL, 0, NULL, ?, ?)`,
        educationId(),
        id,
        campusId,
        pid,
        school.regulator,
        EDUCATION_WATERMARK,
        now,
      );
      await db.run(
        `INSERT INTO hq_edu_lms_courses (id, program_id, title, status) VALUES (?, ?, ?, ?)`,
        educationId(),
        pid,
        `${program.title} — LMS-lite outline`,
        EDUCATION_WATERMARK,
      );
      await db.run(
        `INSERT INTO hq_edu_schedules (id, program_id, day_label, hours_label, status) VALUES (?, ?, ?, ?, ?)`,
        educationId(),
        pid,
        "Proposed weekday",
        "Unknown — Founder sets after approval",
        EDUCATION_WATERMARK,
      );
    }
  }

  const techId = schoolIds.technology;
  const barbId = schoolIds.barbering;
  const cosmoId = schoolIds.cosmetology;

  await db.run(
    `INSERT INTO hq_edu_faculty (id, school_id, display_name, credential_note, verified, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`,
    educationId(),
    techId,
    "SYN-FACULTY-TECH",
    "Named instructors Unknown. N.J.A.C. 6A:19-7.5(c)5ii C&I course proof Unknown.",
    now,
  );
  await db.run(
    `INSERT INTO hq_edu_faculty (id, school_id, display_name, credential_note, verified, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`,
    educationId(),
    barbId,
    "SYN-FACULTY-BARBER",
    "Board-licensed teacher requirement: supervising teacher employment contract ≥1 year (13:28-6.2). Named instructor Unknown.",
    now,
  );

  const techProgram = await db.get<{ id: string }>("SELECT id FROM hq_edu_programs WHERE code = 'tech-it'");
  const barbProgram = await db.get<{ id: string }>("SELECT id FROM hq_edu_programs WHERE code = 'barb-900'");
  const cosmoProgram = await db.get<{ id: string }>("SELECT id FROM hq_edu_programs WHERE code = 'cosmo-1200'");

  const syn = [
    { code: "SYN-001", name: "Synthetic Student One", school: techId, program: techProgram?.id },
    { code: "SYN-002", name: "Synthetic Student Two", school: barbId, program: barbProgram?.id },
    { code: "SYN-003", name: "Synthetic Student Three", school: cosmoId, program: cosmoProgram?.id },
  ];
  for (const s of syn) {
    const sid = educationId();
    await db.run(
      `INSERT INTO hq_edu_students (id, synthetic, student_code, display_name, school_id, program_id, status, public_visible, created_at)
       VALUES (?, 1, ?, ?, ?, ?, 'internal_draft', 0, ?)`,
      sid,
      s.code,
      s.name,
      s.school,
      s.program ?? null,
      now,
    );
    if (s.program) {
      await db.run(
        `INSERT INTO hq_edu_enrollments (id, student_id, program_id, status, created_at) VALUES (?, ?, ?, 'internal_draft', ?)`,
        educationId(),
        sid,
        s.program,
        now,
      );
    }
  }

  if (barbProgram) {
    await db.run(
      `INSERT INTO hq_edu_curriculum_units (id, program_id, title, theory_hours, practical_hours, source_citation)
       VALUES (?, ?, 'Barber course — official hour totals', 243, 657, ?)`,
      educationId(),
      barbProgram.id,
      BOARD_COSMO_REGULATOR.clockHours.barberingCitation,
    );
  }
  if (cosmoProgram) {
    await db.run(
      `INSERT INTO hq_edu_curriculum_units (id, program_id, title, theory_hours, practical_hours, source_citation)
       VALUES (?, ?, 'Cosmetology and hairstyling — official hour totals', 351, 849, ?)`,
      educationId(),
      cosmoProgram.id,
      BOARD_COSMO_REGULATOR.clockHours.cosmetologyCitation,
    );
  }

  const compliance = [
    [techId, "PCS application fee $1,150/site", "not_paid", TECHNOLOGY_REGULATOR.applicationFeeCitation],
    [techId, "PCS tuition performance bond $20,000 face", "not_purchased", TECHNOLOGY_REGULATOR.tuitionBondCitation],
    [techId, "ETPL listing", "false", TECHNOLOGY_REGULATOR.etplNote],
    [barbId, "Board school license application fee $250", "not_paid", BOARD_COSMO_REGULATOR.feeCitation],
    [barbId, "Board school bond (enrollment-tiered)", "not_purchased", BOARD_COSMO_REGULATOR.bondCitation],
    [barbId, "Minimum 2,750 sq ft school", "unknown_facility", BOARD_COSMO_REGULATOR.facilityCitation],
    [cosmoId, "PCS does not cover this school", "separate_regulator", "N.J.A.C. 13:28 is a different pathway from N.J.A.C. 12:41 PCS."],
    [cosmoId, "Board school license + 1,200-hour curriculum", "not_submitted", BOARD_COSMO_REGULATOR.clockHours.cosmetologyCitation],
  ] as const;
  for (const [schoolId, title, status, citation] of compliance) {
    await db.run(
      `INSERT INTO hq_edu_compliance_items (id, school_id, title, status, citation, notes) VALUES (?, ?, ?, ?, ?, ?)`,
      educationId(),
      schoolId,
      title,
      status,
      citation,
      EDUCATION_WATERMARK,
    );
  }

  for (const schoolId of [techId, barbId, cosmoId]) {
    await db.run(
      `INSERT INTO hq_edu_accreditation (id, school_id, body, status, notes) VALUES (?, ?, ?, 'not_pursued', ?)`,
      educationId(),
      schoolId,
      "No national accreditor claimed",
      "Accreditation readiness tracking only. Not accredited.",
    );
  }

  const budget: Array<[string, string, number | null, string]> = [
    [techId, "pcs_application_fee", 115000, TECHNOLOGY_REGULATOR.applicationFeeCitation],
    [techId, "pcs_tuition_bond_face", 2000000, "Face amount — not cash premium"],
    [techId, "pcs_bond_premium", null, "Unknown"],
    [techId, "facility_lease", null, "Unknown — no lease on file"],
    [techId, "instructional_equipment", null, "Unknown"],
    [techId, "instructor_wages", null, "Unknown — restricted awards ≠ payroll"],
    [barbId, "board_school_application_fee", 25000, BOARD_COSMO_REGULATOR.feeCitation],
    [barbId, "board_initial_license_fee_year1", 30000, BOARD_COSMO_REGULATOR.feeCitation],
    [barbId, "board_bond_1_to_20_students_face", 2000000, BOARD_COSMO_REGULATOR.bondCitation],
    [barbId, "facility_2750_sqft", null, BOARD_COSMO_REGULATOR.facilityCitation],
    [cosmoId, "board_school_application_fee", 25000, BOARD_COSMO_REGULATOR.feeCitation],
    [cosmoId, "board_bond_1_to_20_students_face", 2000000, BOARD_COSMO_REGULATOR.bondCitation],
    [cosmoId, "equipment_clinic", null, "N.J.A.C. 13:28-6.20 minimum equipment — inventory Unknown"],
  ];
  for (const [schoolId, category, cents, citation] of budget) {
    await db.run(
      `INSERT INTO hq_edu_budget_lines (id, school_id, category, amount_cents, amount_unknown, citation, notes)
       VALUES (?, ?, ?, ?, ?, ?, 'PROPOSED — NOT APPROVED. Do not spend from this row.')`,
      educationId(),
      schoolId,
      category,
      cents,
      cents == null ? 1 : 0,
      citation,
    );
  }

  await db.run(
    `INSERT INTO hq_edu_inventory (id, school_id, item, qty, status) VALUES (?, ?, 'Proposed lab stations', 0, 'unknown')`,
    educationId(),
    techId,
  );
  await db.run(
    `INSERT INTO hq_edu_inventory (id, school_id, item, qty, status) VALUES (?, ?, 'Board minimum equipment (13:28-6.20)', 0, 'unknown')`,
    educationId(),
    barbId,
  );

  await db.run(
    `INSERT INTO hq_edu_scholarships (id, title, amount_cents, status, notes)
     VALUES (?, 'Proposed IFCDC education scholarship (unfunded)', NULL, 'unfunded', 'Not an award. Cannot collect tuition against this.')`,
    educationId(),
  );
  await db.run(
    `INSERT INTO hq_edu_audit (id, action, actor_role, detail, created_at)
     VALUES (?, 'seed_synthetic_review', 'system', 'Synthetic catalog and students for isolated review only.', ?)`,
    educationId(),
    now,
  );
}
