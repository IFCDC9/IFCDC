import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".edu-isolated-testdb");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
process.env.NODE_ENV = "test";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
process.env.JWT_SECRET = "edu-center-test-secret";
process.env.MASTER_OWNER_EMAIL = "service@ifcdc.org";

const { isEducationCenterEnabled, educationCenterStatusPayload } = await import("../server/hq/educationFlag");
const { hasPermission, canAccessModule, canAccessRoute } = await import("../server/hq/enterpriseRoles");
const { ensureEducationTables, maySeedEducationReviewData } = await import("../server/hq/educationSchema");
const { getDb } = await import("../server/db");
const {
  attemptCollectTuition,
  attemptIssueCredential,
  attemptOfficialTranscript,
  attemptPublicEnrollment,
  attemptStateApprovedCopy,
  educationDashboard,
  exportStudentsForRole,
  isolatedBackup,
  isolatedRestore,
  listStudentsForRole,
  recordAttendance,
  setEducationFlag,
} = await import("../server/hq/educationCenterEngine");
const { pcsDoesNotCoverBarberCosmo, BOARD_COSMO_REGULATOR, TECHNOLOGY_REGULATOR } = await import(
  "../server/hq/educationRegulatory"
);
const { buildEducationFundingFramework, restrictedIsNotPayroll } = await import("../server/hq/educationGrantFramework");
const { staffMayFounderApprove } = await import("../server/hq/educationGates");
const { EDUCATION_LEGAL_IDENTITY } = await import("../server/hq/educationIdentity");
const { authorizeProgramApproval, authenticRegulatoryEvidence, isProgramApproved, programActionIndicators } = await import(
  "../server/hq/educationApprovals"
);
const { buildEducationAuraIntelligence } = await import("../server/hq/educationAuraIntelligence");
const { EDUCATION_BACKUP_TABLES } = await import("../server/hq/educationBackupIsolation");
const { canReadEducationCompliance, canReadStudentRecords, EducationValidationError } = await import(
  "../server/hq/educationSisSecurity"
);
const { searchEducationForViewer } = await import("../server/hq/auraModuleSearch");
const { getDbPath } = await import("../server/config/dataPaths");
const { evaluateActivationGates } = await import("../server/hq/educationGates");

const express = (await import("express")).default;
const jwt = (await import("jsonwebtoken")).default;
const { JWT_SECRET } = await import("../server/config/auth");
const { default: educationRouter } = await import("../server/routes/education.routes");

const app = express();
app.use(express.json());
app.use("/api/hq/education", educationRouter);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const port = (server.address() as import("node:net").AddressInfo).port;
const base = `http://127.0.0.1:${port}/api/hq/education`;
const founder = jwt.sign({ id: "owner", role: "owner", email: "service@ifcdc.org" }, JWT_SECRET);
const finance = jwt.sign({ id: "fin", role: "finance", email: "finance@example.test" }, JWT_SECRET);
const faculty = jwt.sign({ id: "fac", role: "hr", email: "faculty@example.test" }, JWT_SECRET);
const compliance = jwt.sign({ id: "cmp", role: "manager", email: "compliance@example.test" }, JWT_SECRET);
const barber = jwt.sign({ id: "barb", role: "barber", email: "barber@example.test" }, JWT_SECRET);

async function http(pathName: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${base}${pathName}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function enableAndSeed() {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "true";
  await ensureEducationTables();
}

test("feature flag defaults false and is not production-ready", () => {
  assert.equal(isEducationCenterEnabled(), false);
  const status = educationCenterStatusPayload();
  assert.equal(status.productionReady, false);
  assert.equal(status.enabled, false);
  assert.equal(status.founderPreview, true);
  assert.equal(status.publicEnrollment, false);
  assert.equal(status.liveTuition, false);
  assert.equal(status.officialTranscripts, false);
  assert.equal(status.credentials, false);
  assert.equal(status.realStudentRecords, false);
  assert.equal(status.secondCorporation, false);
  assert.equal(status.ein, "47-3125994");
  assert.equal(status.njEntityId, "0400724318");
  assert.equal(status.njAnnualReport2027Filed, true);
  assert.equal(status.njAnnualReport2027FilingDate, "2026-12-02");
  assert.equal(status.brc, "UNVERIFIED");
  assert.equal(status.corporateStanding, "UNVERIFIED");
  assert.equal(status.sam, "UNVERIFIED");
  assert.equal(maySeedEducationReviewData(), false);
});

test("legal identity is one Center, one EIN, formed 2015-02-13", () => {
  assert.equal(EDUCATION_LEGAL_IDENTITY.legalName, "Imperial Foundation Community Development Center");
  assert.equal(EDUCATION_LEGAL_IDENTITY.formed, "2015-02-13");
  assert.equal(EDUCATION_LEGAL_IDENTITY.secondCorporationForbidden, true);
  assert.equal(EDUCATION_LEGAL_IDENTITY.njAnnualReport2027.filed, true);
  assert.equal(EDUCATION_LEGAL_IDENTITY.njAnnualReport2027.filingDate, "2026-12-02");
  assert.equal(EDUCATION_LEGAL_IDENTITY.brc, "UNVERIFIED");
  assert.equal(EDUCATION_LEGAL_IDENTITY.sam, "UNVERIFIED");
  assert.equal(EDUCATION_LEGAL_IDENTITY.corporateStandingCertificate, "UNVERIFIED");
});

test("disabled flag: no synthetic student seed", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  await ensureEducationTables();
  const db = await getDb();
  const students = await db.get<{ c: number }>("SELECT COUNT(*) as c FROM hq_edu_students");
  assert.equal(students?.c, 0);
});

test("RBAC: barber/public cannot read SIS; finance cannot read student records; staff cannot Founder-approve", async () => {
  await enableAndSeed();
  assert.equal(hasPermission("barber", "hq.education"), false);
  assert.equal(canAccessModule("barber", "education"), false);
  assert.equal(canAccessRoute("barber", "/hq/education"), false);
  assert.equal(canAccessRoute("client", "/hq/education"), false);
  assert.equal(hasPermission("executive", "hq.education"), true);
  assert.equal(hasPermission("executive", "hq.education.approve"), false);
  assert.equal(hasPermission("finance", "hq.education.finance"), true);
  assert.equal(hasPermission("finance", "hq.education.student_records"), false);
  assert.equal(staffMayFounderApprove("executive"), false);
  assert.equal(staffMayFounderApprove("founder"), true);
  const leaked = await listStudentsForRole("barber");
  assert.equal(leaked.students.length, 0);
  const financeList = await listStudentsForRole("finance");
  assert.equal(financeList.students.length, 0);
  const exportDenied = await exportStudentsForRole("finance");
  assert.equal(exportDenied.ok, false);
  const staff = await listStudentsForRole("administrator");
  assert.ok(staff.students.length >= 3);
  assert.ok(staff.students.every((s: { public_visible?: number }) => s.public_visible !== 1));
  const dbSearch = await getDb();
  const auraDenied = await searchEducationForViewer(dbSearch, "%SYN-001%", { role: "finance" });
  assert.equal(auraDenied.some((r) => r.module === "education_sis"), false);
  const auraAdmin = await searchEducationForViewer(dbSearch, "%SYN-001%", { role: "administrator" });
  assert.ok(auraAdmin.some((r) => r.module === "education_sis"));
});

test("AURA education intelligence respects faculty/finance/compliance SIS RBAC", async () => {
  await enableAndSeed();
  assert.equal(canReadStudentRecords("hr"), false);
  assert.equal(canReadStudentRecords("finance"), false);
  assert.equal(canReadEducationCompliance("finance"), false);
  assert.equal(canReadStudentRecords("manager"), false);
  const facultyAura = await buildEducationAuraIntelligence("SYN-001 student records", { role: "hr" });
  assert.equal(facultyAura.sisAuthorized, false);
  assert.equal(facultyAura.grantsAuthorized, false);
  assert.equal(facultyAura.facts.some((f) => /SYN-00/.test(f.statement)), false);
  const financeAura = await buildEducationAuraIntelligence("SYN-001 grants", { role: "finance" });
  assert.equal(financeAura.sisAuthorized, false);
  assert.equal(financeAura.grantsAuthorized, true);
  assert.equal(financeAura.facts.some((f) => /SYN-00/.test(f.statement)), false);
  const complianceAura = await buildEducationAuraIntelligence("SYN-001 compliance", { role: "manager" });
  assert.equal(complianceAura.sisAuthorized, false);
  assert.equal(complianceAura.facts.some((f) => /SYN-00/.test(f.statement)), false);
  const adminAura = await buildEducationAuraIntelligence("SYN-001", { role: "administrator" });
  assert.equal(adminAura.sisAuthorized, true);
  assert.ok(adminAura.facts.some((f) => /SYN-00/.test(f.statement)));
  const facultyDash = await educationDashboard("hr");
  assert.equal((facultyDash.students as unknown[]).length, 0);
  assert.equal((facultyDash.aura as { sisAuthorized: boolean }).sisAuthorized, false);
  const facultyHttp = await http("/aura?q=SYN-001", { token: faculty });
  assert.equal(facultyHttp.status, 200);
  assert.equal(facultyHttp.json.sisAuthorized, false);
  assert.equal(JSON.stringify(facultyHttp.json).includes("SYN-001"), false);
  const financeHttp = await http("/aura?q=SYN-001", { token: finance });
  assert.equal(financeHttp.status, 200);
  assert.equal(financeHttp.json.sisAuthorized, false);
  assert.equal(JSON.stringify(financeHttp.json).includes("SYN-001"), false);
  const complianceHttp = await http("/dashboard", { token: compliance });
  assert.equal(complianceHttp.status, 403);
});

test("activation gates block enrollment, tuition, transcripts, credentials, state-approved copy", async () => {
  await ensureEducationTables();
  const enroll = await attemptPublicEnrollment();
  assert.equal(enroll.ok, false);
  const tuition = await attemptCollectTuition("syn", 999);
  assert.equal(tuition.ok, false);
  assert.equal(tuition.collectedLive, false);
  assert.equal(tuition.paymentsInvoked, false);
  const transcript = await attemptOfficialTranscript("syn");
  assert.equal(transcript.ok, false);
  assert.equal(transcript.official, false);
  const cred = await attemptIssueCredential();
  assert.equal(cred.ok, false);
  const copy = await attemptStateApprovedCopy();
  assert.equal(copy.ok, false);
  const staffFlag = await setEducationFlag({ flag: "official_transcripts", enabled: true, role: "executive" });
  assert.equal(staffFlag.ok, false);
});

test("PCS technology pathway does not cover Board barber/cosmo hours and bond", () => {
  assert.equal(pcsDoesNotCoverBarberCosmo(), true);
  assert.equal(TECHNOLOGY_REGULATOR.coversBarberCosmo, false);
  assert.equal(BOARD_COSMO_REGULATOR.clockHours.barbering, 900);
  assert.equal(BOARD_COSMO_REGULATOR.clockHours.cosmetologyHairstyling, 1200);
  assert.equal(BOARD_COSMO_REGULATOR.bondByWeeklyEnrollmentUsd[0].faceUsd, 20000);
  assert.equal(BOARD_COSMO_REGULATOR.minFloorSqFt, 2750);
  assert.notEqual(TECHNOLOGY_REGULATOR.applicationFeeUsd, BOARD_COSMO_REGULATOR.schoolLicenseApplicationFeeUsd);
});

test("school-specific approval isolation: tech approval does not activate barber or cosmo", async () => {
  await enableAndSeed();
  const db = await getDb();
  const tech = await db.get<{ id: string }>("SELECT id FROM hq_edu_schools WHERE slug = 'technology'");
  const barb = await db.get<{ id: string }>("SELECT id FROM hq_edu_schools WHERE slug = 'barbering'");
  const campus = await db.get<{ id: string }>("SELECT id FROM hq_edu_campuses WHERE school_id = ?", tech!.id);
  const program = await db.get<{ id: string }>("SELECT id FROM hq_edu_programs WHERE school_id = ? AND code = 'tech-it'", tech!.id);
  const barbCampus = await db.get<{ id: string }>("SELECT id FROM hq_edu_campuses WHERE school_id = ?", barb!.id);
  const barbProgram = await db.get<{ id: string }>("SELECT id FROM hq_edu_programs WHERE code = 'barb-900'");
  const denied = await authorizeProgramApproval({
    school_id: tech!.id,
    campus_id: campus!.id,
    program_id: program!.id,
    official_evidence: "Draft PCS packet — not a Certificate of Approval",
    issuing_authority: "New Jersey Department of Labor and Workforce Development, Training Evaluation Unit",
    license_or_certificate_id: "PCS-COA-REVIEW-0001",
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
    role: "executive",
  });
  assert.equal(denied.ok, false);
  const placeholder = await authorizeProgramApproval({
    school_id: tech!.id,
    campus_id: campus!.id,
    program_id: program!.id,
    official_evidence: "approved",
    issuing_authority: "approved",
    license_or_certificate_id: "approved",
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
    role: "founder",
  });
  assert.equal(placeholder.ok, false);
  const ok = await authorizeProgramApproval({
    school_id: tech!.id,
    campus_id: campus!.id,
    program_id: program!.id,
    official_evidence: "NJDOL TEU Certificate of Approval instrument copy for isolated review binding only",
    issuing_authority: "New Jersey Department of Labor and Workforce Development, Training Evaluation Unit",
    license_or_certificate_id: "PCS-COA-REVIEW-0001",
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
    role: "founder",
  });
  assert.equal(ok.ok, true);
  assert.equal(await isProgramApproved(tech!.id, campus!.id, program!.id), true);
  assert.equal(await isProgramApproved(barb!.id, barbCampus!.id, barbProgram!.id), false);
  const techIndicator = await programActionIndicators({
    school_id: tech!.id,
    campus_id: campus!.id,
    program_id: program!.id,
  });
  const barbIndicator = await programActionIndicators({
    school_id: barb!.id,
    campus_id: barbCampus!.id,
    program_id: barbProgram!.id,
  });
  assert.equal(techIndicator.publicEnrollment, true);
  assert.equal(barbIndicator.publicEnrollment, false);
  const global = await setEducationFlag({ flag: "regulatory_verified", enabled: true, role: "founder" });
  assert.equal(global.doesNotApproveSchools, true);
  assert.equal(await isProgramApproved(barb!.id, barbCampus!.id, barbProgram!.id), false);
});

test("nonempty placeholder text is not authentic regulatory evidence", () => {
  assert.equal(authenticRegulatoryEvidence({
    official_evidence: "approved",
    issuing_authority: "approved",
    license_or_certificate_id: "approved",
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
  }).ok, false);
  assert.equal(authenticRegulatoryEvidence({
    official_evidence: "   ",
    issuing_authority: "NJ",
    license_or_certificate_id: "x",
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
  }).ok, false);
  assert.equal(authenticRegulatoryEvidence({
    official_evidence: "Certificate of Approval file for IFCDC School of Technology site",
    issuing_authority: "New Jersey Department of Labor and Workforce Development, Training Evaluation Unit",
    license_or_certificate_id: "PCS-COA-REVIEW-0001",
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
  }).ok, true);
});

test("global software flags never imply school+campus+program regulatory approval", async () => {
  await enableAndSeed();
  await setEducationFlag({ flag: "regulatory_verified", enabled: true, role: "founder" });
  await setEducationFlag({ flag: "founder_approved", enabled: true, role: "founder" });
  await setEducationFlag({ flag: "public_enrollment", enabled: true, role: "founder" });
  await setEducationFlag({ flag: "live_tuition_collection", enabled: true, role: "founder" });
  await setEducationFlag({ flag: "official_transcripts", enabled: true, role: "founder" });
  await setEducationFlag({ flag: "issue_credentials", enabled: true, role: "founder" });
  await setEducationFlag({ flag: "state_approved_copy", enabled: true, role: "founder" });
  const gates = await evaluateActivationGates();
  assert.equal(gates.globalSoftwareFlagsNeverApprove, true);
  assert.equal(gates.publicEnrollment, false);
  assert.equal(gates.liveTuition, false);
  assert.equal(gates.officialTranscripts, false);
  assert.equal(gates.issueCredentials, false);
  assert.equal(gates.stateApprovedCopy, false);
  const enroll = await attemptPublicEnrollment();
  assert.equal(enroll.ok, false);
  assert.equal(enroll.gate.code, "school_campus_program_unauthorized");
  const db = await getDb();
  const barb = await db.get<{ id: string }>("SELECT id FROM hq_edu_schools WHERE slug = 'barbering'");
  const barbCampus = await db.get<{ id: string }>("SELECT id FROM hq_edu_campuses WHERE school_id = ?", barb!.id);
  const barbProgram = await db.get<{ id: string }>("SELECT id FROM hq_edu_programs WHERE code = 'barb-900'");
  const barbAttempt = await attemptPublicEnrollment({
    school_id: barb!.id,
    campus_id: barbCampus!.id,
    program_id: barbProgram!.id,
  });
  assert.equal(barbAttempt.ok, false);
  assert.equal(barbAttempt.programAuthorized, false);
  const tuition = await attemptCollectTuition("syn", 1, {
    school_id: barb!.id,
    campus_id: barbCampus!.id,
    program_id: barbProgram!.id,
  });
  assert.equal(tuition.paymentsInvoked, false);
  assert.equal(tuition.ok, false);
  const copy = await attemptStateApprovedCopy({
    school_id: barb!.id,
    campus_id: barbCampus!.id,
    program_id: barbProgram!.id,
  });
  assert.equal(copy.ok, false);
  const dash = await educationDashboard("administrator");
  assert.equal((dash.indicators as { globalSoftwareFlagsNeverApprove: boolean }).globalSoftwareFlagsNeverApprove, true);
  const barbRow = ((dash.indicators as { programs: Array<{ program_id: string; authorized: boolean }> }).programs).find(
    (p) => p.program_id === barbProgram!.id,
  );
  assert.equal(barbRow?.authorized, false);
});

test("functional SIS clock hours and dashboard modules", async () => {
  await enableAndSeed();
  const db = await getDb();
  const student = await db.get<{ id: string; program_id: string }>(
    "SELECT id, program_id FROM hq_edu_students WHERE student_code = 'SYN-002'",
  );
  assert.ok(student?.id);
  await recordAttendance({
    student_id: student!.id,
    program_id: student!.program_id,
    session_date: "2026-12-01",
    clock_hours: 4,
  });
  const dash = await educationDashboard("administrator");
  assert.equal(dash.productionReady, false);
  assert.equal(dash.schools.length, 3);
  assert.ok(dash.modules.includes("sis"));
  assert.ok(dash.modules.includes("aura_education_intelligence"));
  assert.equal((dash.indicators as { globalSoftwareFlagsNeverApprove: boolean }).globalSoftwareFlagsNeverApprove, true);
  const hours = (dash.attendance as Array<{ student_id: string; hours: number }>).find((r) => r.student_id === student!.id);
  assert.equal(Number(hours?.hours), 4);
});

test("invalid student records, duplicate attendance, and fabricated hours are rejected", async () => {
  await enableAndSeed();
  const db = await getDb();
  const student = await db.get<{ id: string; program_id: string }>(
    "SELECT id, program_id FROM hq_edu_students WHERE student_code = 'SYN-001'",
  );
  const other = await db.get<{ id: string }>("SELECT id FROM hq_edu_programs WHERE code = 'barb-900'");
  await assert.rejects(
    () => recordAttendance({ student_id: "nope", program_id: student!.program_id, session_date: "2026-12-01", clock_hours: 1 }),
    EducationValidationError,
  );
  await assert.rejects(
    () => recordAttendance({ student_id: student!.id, program_id: other!.id, session_date: "2026-12-01", clock_hours: 1 }),
    EducationValidationError,
  );
  await assert.rejects(
    () => recordAttendance({ student_id: student!.id, program_id: student!.program_id, session_date: "not-a-date", clock_hours: 1 }),
    EducationValidationError,
  );
  await assert.rejects(
    () => recordAttendance({ student_id: student!.id, program_id: student!.program_id, session_date: "2026-12-01", clock_hours: 40 }),
    EducationValidationError,
  );
  await recordAttendance({
    student_id: student!.id,
    program_id: student!.program_id,
    session_date: "2026-11-30",
    clock_hours: 3,
  });
  await assert.rejects(
    () => recordAttendance({ student_id: student!.id, program_id: student!.program_id, session_date: "2026-11-30", clock_hours: 3 }),
    EducationValidationError,
  );
});

test("Grant Center read + packet rows: query failure surfaces; fixtures excluded; restricted ≠ payroll", async () => {
  await enableAndSeed();
  const before = await buildEducationFundingFramework();
  if (before.liveReadFailed) {
    assert.ok(before.liveReadError);
  }
  const db = await getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS grant_opportunities (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      funder TEXT NOT NULL,
      description TEXT,
      deadline TEXT,
      url TEXT,
      status TEXT,
      funding_status TEXT,
      amount_min REAL,
      amount_max REAL,
      source_type TEXT,
      import_status TEXT
    );
  `);
  await db.run(
    `INSERT OR REPLACE INTO grant_opportunities (id, title, funder, description, deadline, url, status, funding_status, source_type, import_status)
     VALUES ('gc-edu-test', 'Workforce CBO services', 'Example Funder', 'Personnel only if awarded NOFO allows', NULL, 'https://www.grants.gov', 'open', 'identified', 'grants_gov', 'live')`,
  );
  await db.run(
    `INSERT OR REPLACE INTO grant_opportunities (id, title, funder, description, deadline, url, status, funding_status, source_type, import_status)
     VALUES ('gc-edu-seed', 'Fixture seed', 'QA Foundation', 'seed', NULL, NULL, 'open', 'identified', 'dev_seed', 'seed')`,
  );
  const framework = await buildEducationFundingFramework();
  assert.equal(framework.productionReady, false);
  assert.equal(framework.liveReadFailed, false);
  assert.match(restrictedIsNotPayroll(), /Restricted/);
  assert.ok(framework.opportunities.some((o) => o.id === "packet-wioa-etpl"));
  assert.equal(framework.opportunities.some((o) => o.id === "gc-gc-edu-seed" || o.title === "Fixture seed"), false);
  const gc = framework.opportunities.find((o) => o.title === "Workforce CBO services");
  assert.ok(gc);
  assert.equal(gc!.awarded, false);
  assert.equal(gc!.received, false);
  assert.equal(gc!.moneyStatus, "potential");
  assert.equal(gc!.source, "grant_center");
  assert.equal(gc!.officialUrl, "https://www.grants.gov");
  assert.ok(framework.assessments.every((a) => a.preAwardSpendAllowed === false));
  assert.ok(framework.independentBudgetsBySchool.technology);
  assert.ok(framework.independentBudgetsBySchool.barbering);
  assert.notEqual(
    JSON.stringify(framework.independentBudgetsBySchool.technology),
    JSON.stringify(framework.independentBudgetsBySchool.barbering),
  );
  assert.deepEqual(framework.fundingPriorities, [
    "existing_ifcdc_operations",
    "hr_payroll",
    "workforce",
    "curriculum",
    "equipment",
  ]);
});

test("isolated backup restore writes only recovery DB and verifies exact records", async () => {
  await enableAndSeed();
  const snap = await isolatedBackup();
  assert.equal(existsSync(snap.file), true);
  assert.ok(snap.file.includes("education-isolated-backups"));
  const db = await getDb();
  const beforeStudents = (await db.all(
    "SELECT id, student_code, program_id FROM hq_edu_students ORDER BY id",
  )) as Array<{ id: string; student_code: string; program_id: string | null }>;
  const beforeEnroll = (await db.all(
    "SELECT id, student_id, program_id FROM hq_edu_enrollments ORDER BY id",
  )) as Array<{ id: string; student_id: string; program_id: string }>;
  const beforeAudit = (await db.all(
    "SELECT id, action, detail FROM hq_edu_audit ORDER BY id",
  )) as Array<{ id: string; action: string; detail: string }>;
  const beforeIds: Record<string, string[]> = {};
  for (const table of EDUCATION_BACKUP_TABLES) {
    const info = (await db.all(`PRAGMA table_info(${table})`)) as Array<{ name: string; pk: number }>;
    const key = info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk)[0]?.name ?? "id";
    const rows = (await db.all(`SELECT ${key} as id FROM ${table} ORDER BY ${key}`)) as Array<{ id: string }>;
    beforeIds[table] = rows.map((r) => String(r.id));
  }
  const restored = await isolatedRestore(snap.file);
  assert.equal(restored.productionDbUntouched, true);
  assert.ok(restored.sha256);
  assert.notEqual(path.resolve(restored.recoveryDb), path.resolve(getDbPath()));
  assert.deepEqual(restored.exact.students, beforeStudents);
  assert.deepEqual(restored.exact.enrollments, beforeEnroll);
  assert.deepEqual(restored.exact.audit, beforeAudit);
  assert.deepEqual(restored.exact.idsByTable, beforeIds);
  const after = await db.all("SELECT id, student_code FROM hq_edu_students ORDER BY id");
  assert.deepEqual(after, beforeStudents.map((s) => ({ id: s.id, student_code: s.student_code })));
  await assert.rejects(() => isolatedRestore("../etc/passwd"), /Invalid education backup filename/);
  await assert.rejects(() => isolatedRestore(getDbPath()), /Invalid education backup filename/);
  const incomplete = path.join(path.dirname(snap.file), "edu-2026-12-02T00-00-00-000Z.json");
  writeFileSync(
    incomplete,
    JSON.stringify({ sha256: "deadbeef", dump: { hq_edu_students: [] } }),
  );
  await assert.rejects(() => isolatedRestore(incomplete), /missing table/);
  const parsed = JSON.parse(readFileSync(snap.file, "utf8")) as { dump: Record<string, unknown[]>; sha256: string };
  parsed.dump.hq_edu_students = [];
  const badChecksum = path.join(path.dirname(snap.file), "edu-2026-12-02T00-00-01-000Z.json");
  writeFileSync(badChecksum, JSON.stringify(parsed));
  await assert.rejects(() => isolatedRestore(badChecksum), /checksum/);
});

test("authenticated HTTP: unauthorized, disabled flag, and SIS isolation", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  const unauth = await http("/status");
  assert.equal(unauth.status, 401);
  const status = await http("/status", { token: founder });
  assert.equal(status.status, 200);
  assert.equal(status.json.enabled, false);
  assert.equal(status.json.founderPreview, true);
  const dashOff = await http("/dashboard", { token: founder });
  assert.equal(dashOff.status, 200);
  assert.equal(dashOff.json.enabled, false);
  assert.equal(dashOff.json.founderPreview, true);
  assert.equal(dashOff.json.publicEnrollment, false);
  assert.equal(Array.isArray(dashOff.json.schools) && dashOff.json.schools.length, 3);
  assert.ok((dashOff.json.schools as Array<{ name: string; status: string }>).every((s) => /PROPOSED/.test(s.status) && /IFCDC School of/.test(s.name)));
  assert.equal((dashOff.json.students as unknown[] | undefined)?.length ?? 0, 0);
  const financeDashOff = await http("/dashboard", { token: finance });
  assert.equal(financeDashOff.status, 404);
  const studentsOff = await http("/students", { token: founder });
  assert.equal(studentsOff.status, 404);
  const grantsOff = await http("/grants", { token: founder });
  assert.equal(grantsOff.status, 200);
  const attendOff = await http("/attendance", { method: "POST", token: founder, body: { student_id: "x", program_id: "y", session_date: "2026-12-01" } });
  assert.equal(attendOff.status, 404);

  await enableAndSeed();
  const barberDash = await http("/dashboard", { token: barber });
  assert.equal(barberDash.status, 403);
  const financeStudents = await http("/students", { token: finance });
  assert.equal(financeStudents.status, 403);
  const financeExport = await http("/export/students", { token: finance });
  assert.equal(financeExport.status, 403);
  const founderStudents = await http("/students", { token: founder });
  assert.equal(founderStudents.status, 200);
  assert.ok(Array.isArray(founderStudents.json.students));
  assert.ok(founderStudents.json.students.length >= 3);
});

test("school admin portals: clickable routes, Founder save/reload, 401/403, flag-off preview", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  assert.equal(canAccessRoute("barber", "/hq/education/schools/technology"), false);
  assert.equal(canAccessRoute("client", "/hq/education/schools/barbering"), false);
  const unauthSchool = await http("/schools/technology");
  assert.equal(unauthSchool.status, 401);
  const unauthPut = await http("/schools/technology/plan", { method: "PUT", body: { domains: { curriculum: "x" } } });
  assert.equal(unauthPut.status, 401);

  const financeOff = await http("/schools/technology", { token: finance });
  assert.equal(financeOff.status, 404);
  const founderTech = await http("/schools/technology", { token: founder });
  assert.equal(founderTech.status, 200);
  assert.equal(founderTech.json.schoolKey, "technology");
  assert.equal(founderTech.json.schoolName, "IFCDC School of Technology");
  assert.equal(founderTech.json.approved, false);
  assert.match(String(founderTech.json.watermark), /PROPOSED/);
  assert.equal(founderTech.json.liveOps?.publicEnrollment, false);
  const founderBarb = await http("/schools/barbering", { token: founder });
  const founderCosmo = await http("/schools/cosmetology", { token: founder });
  assert.equal(founderBarb.status, 200);
  assert.equal(founderCosmo.status, 200);
  assert.equal(founderBarb.json.schoolName, "IFCDC School of Barbering");
  assert.equal(founderCosmo.json.schoolName, "IFCDC School of Cosmetology");
  assert.notEqual(founderTech.json.schoolName, founderBarb.json.schoolName);

  const marker = `TECH-PLAN-${Date.now()}`;
  const saveTech = await http("/schools/technology/plan", {
    method: "PUT",
    token: founder,
    body: { domains: { curriculum: marker, administrativePlanning: "proposed only" } },
  });
  assert.equal(saveTech.status, 200);
  assert.equal(saveTech.json.approved, false);
  assert.equal(saveTech.json.domains.curriculum, marker);
  const reloadTech = await http("/schools/technology/plan", { token: founder });
  assert.equal(reloadTech.status, 200);
  assert.equal(reloadTech.json.domains.curriculum, marker);
  const barbUnchanged = await http("/schools/barbering/plan", { token: founder });
  assert.equal(barbUnchanged.json.domains.curriculum ?? "", "");
  const sisOff = await http("/students", { token: founder });
  assert.equal(sisOff.status, 404);
  const enrollOff = await http("/public-enrollment", { method: "POST", token: founder, body: {} });
  assert.equal(enrollOff.status, 404);

  await enableAndSeed();
  const financePut = await http("/schools/technology/plan", {
    method: "PUT",
    token: finance,
    body: { domains: { curriculum: "should-not-write" } },
  });
  assert.equal(financePut.status, 403);
  const stillTech = await http("/schools/technology/plan", { token: founder });
  assert.equal(stillTech.json.domains.curriculum, marker);
  const enrollOn = await http("/public-enrollment", { method: "POST", token: founder, body: {} });
  assert.equal(enrollOn.status, 409);
  assert.equal(enrollOn.json.ok, false);

  const page = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/EducationWorkforcePage.tsx", import.meta.url)), "utf8");
  assert.match(page, /\/hq\/education\/schools\/\$\{/);
  assert.match(page, /Open portal/);
  const adminPage = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/EducationSchoolAdminPage.tsx", import.meta.url)), "utf8");
  assert.match(adminPage, /Save proposed plan/);
  assert.match(adminPage, /administrativePlanning/);
  assert.match(adminPage, /PCS Application Package/);
  assert.match(adminPage, /Save PCS package/);
  assert.match(adminPage, /Export Complete PCS Package \(PDF \+ DOCX\)/);
  assert.match(adminPage, /Export Complete Barbering School Package \(PDF \+ Word\)/);
  assert.match(adminPage, /ON HOLD/);
  const app = readFileSync(fileURLToPath(new URL("../client/src/App.tsx", import.meta.url)), "utf8");
  assert.match(app, /\/hq\/education\/schools\/:schoolKey/);
  const schema = readFileSync(fileURLToPath(new URL("../server/hq/educationSchema.ts", import.meta.url)), "utf8");
  assert.match(schema, /hq_edu_admin_plans/);
  const renderYaml = readFileSync(fileURLToPath(new URL("../render.yaml", import.meta.url)), "utf8");
  assert.equal(renderYaml.includes("IFCDC_EDUCATION_CENTER_ENABLED"), false);
});

test("Technology PCS package: ten sections, citations, Founder save; Barbering hold", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  const founderTech = await http("/schools/technology", { token: founder });
  assert.equal(founderTech.status, 200);
  assert.equal(founderTech.json.pcsWorkspace?.enabled, true);
  assert.equal(founderTech.json.pcsWorkspace?.submitted, false);
  assert.equal(founderTech.json.pcsWorkspace?.approved, false);
  assert.equal(founderTech.json.pcsWorkspace?.liveTuition, false);
  assert.equal(founderTech.json.pcsWorkspace?.instructionalModel, "100_percent_online_proposed");
  const sections = founderTech.json.pcsWorkspace?.sections as Array<{ id: string }>;
  assert.equal(sections.length, 10);
  assert.deepEqual(
    sections.map((s) => s.id),
    [
      "operationalPlan",
      "curriculum",
      "hoursTuition",
      "staffing",
      "lms",
      "catalogAgreements",
      "attendanceRecords",
      "bondInsurance",
      "startupBudget",
      "agencyDocuments",
    ],
  );
  assert.match(String(founderTech.json.pcsWorkspace?.package?.operationalPlan ?? ""), /PROPOSED/);
  const cites = founderTech.json.pcsWorkspace?.citations as Array<{ url: string; title: string }>;
  assert.ok(cites.some((c) => c.url.includes("N-J-A-C-12-41-2-3")));
  assert.ok(cites.some((c) => /PVS_Initial/.test(c.url) || /Initial%20Application/.test(c.url)));

  const founderBarb = await http("/schools/barbering", { token: founder });
  const founderCosmo = await http("/schools/cosmetology", { token: founder });
  assert.equal(founderBarb.json.pcsWorkspace?.enabled, false);
  assert.match(String(founderBarb.json.pcsWorkspace?.hold ?? ""), /ON HOLD/);
  assert.equal(founderCosmo.json.pcsWorkspace?.enabled, false);
  assert.match(String(founderCosmo.json.pcsWorkspace?.hold ?? ""), /ON HOLD/);

  const marker = `PCS-ONLINE-${Date.now()}`;
  const savePcs = await http("/schools/technology/plan", {
    method: "PUT",
    token: founder,
    body: { pcsPackage: { operationalPlan: marker } },
  });
  assert.equal(savePcs.status, 200);
  const reload = await http("/schools/technology", { token: founder });
  assert.equal(reload.json.pcsWorkspace?.package?.operationalPlan, marker);
  assert.match(String(reload.json.plan?.domains?.curriculum ?? ""), /TECH-PLAN|PCS-ONLINE|^$/);

  const financePcs = await http("/schools/technology/plan", {
    method: "PUT",
    token: finance,
    body: { pcsPackage: { operationalPlan: "should-not-write" } },
  });
  assert.equal(financePcs.status, 404);
  const still = await http("/schools/technology", { token: founder });
  assert.equal(still.json.pcsWorkspace?.package?.operationalPlan, marker);

  const citationsDoc = readFileSync(
    fileURLToPath(new URL("../Documents/products/ifcdc-school/pcs-online/00-legal-citations.md", import.meta.url)),
    "utf8",
  );
  assert.match(citationsDoc, /solely through correspondence, Internet, or other distance learning/);
  assert.match(citationsDoc, /UNVERIFIED/);
  const se = readFileSync(
    fileURLToPath(new URL("../Documents/products/ifcdc-school/pcs-online/PROGRAM-SOFTWARE-ENGINEERING.md", import.meta.url)),
    "utf8",
  );
  assert.match(se, /480/);
  assert.match(se, /PROPOSED/);
});

test("mobile-ready layout uses wrapping tabs; Barbers booking files untouched", () => {
  const page = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/EducationWorkforcePage.tsx", import.meta.url)), "utf8");
  assert.match(page, /flexWrap/);
  assert.match(page, /UNVERIFIED/);
  assert.match(page, /Founder-only internal preview/);
  const bookings = readFileSync(fileURLToPath(new URL("../server/routes/monolith/bookings.routes.ts", import.meta.url)), "utf8");
  assert.equal(bookings.includes("hq_edu_"), false);
  const renderYaml = readFileSync(fileURLToPath(new URL("../render.yaml", import.meta.url)), "utf8");
  assert.equal(renderYaml.includes("IFCDC_EDUCATION_CENTER_ENABLED"), false);
  const schoolReadme = readFileSync(fileURLToPath(new URL("../Documents/products/ifcdc-school/README.md", import.meta.url)), "utf8");
  assert.match(schoolReadme, /2027/);
});

test.after(() => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  server.close();
});
