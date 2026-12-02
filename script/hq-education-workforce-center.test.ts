import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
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
const { authorizeProgramApproval, isProgramApproved } = await import("../server/hq/educationApprovals");
const { searchEducationForViewer } = await import("../server/hq/auraModuleSearch");
const { getDbPath } = await import("../server/config/dataPaths");
const { EducationValidationError } = await import("../server/hq/educationSisSecurity");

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
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
    role: "executive",
  });
  assert.equal(denied.ok, false);
  const ok = await authorizeProgramApproval({
    school_id: tech!.id,
    campus_id: campus!.id,
    program_id: program!.id,
    official_evidence: "Founder review evidence binder (not a NJ instrument)",
    verification_date: "2026-12-02",
    expiration_date: "2028-12-02",
    role: "founder",
  });
  assert.equal(ok.ok, true);
  assert.equal(await isProgramApproved(tech!.id, campus!.id, program!.id), true);
  assert.equal(await isProgramApproved(barb!.id, barbCampus!.id, barbProgram!.id), false);
  const global = await setEducationFlag({ flag: "regulatory_verified", enabled: true, role: "founder" });
  assert.equal(global.doesNotApproveSchools, true);
  assert.equal(await isProgramApproved(barb!.id, barbCampus!.id, barbProgram!.id), false);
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
    "SELECT id, student_code, program_id FROM hq_edu_students ORDER BY student_code",
  )) as Array<{ id: string; student_code: string; program_id: string | null }>;
  const beforeEnroll = (await db.all(
    "SELECT student_id, program_id FROM hq_edu_enrollments ORDER BY student_id, program_id",
  )) as Array<{ student_id: string; program_id: string }>;
  const beforeAudit = (await db.all(
    "SELECT id, action, detail FROM hq_edu_audit ORDER BY created_at, id",
  )) as Array<{ id: string; action: string; detail: string }>;
  const restored = await isolatedRestore(snap.file);
  assert.equal(restored.productionDbUntouched, true);
  assert.notEqual(path.resolve(restored.recoveryDb), path.resolve(getDbPath()));
  assert.deepEqual(restored.exact.students, beforeStudents);
  assert.deepEqual(restored.exact.enrollments, beforeEnroll);
  assert.deepEqual(restored.exact.audit, beforeAudit);
  const after = await db.all("SELECT id, student_code FROM hq_edu_students ORDER BY student_code");
  assert.deepEqual(after, beforeStudents.map((s) => ({ id: s.id, student_code: s.student_code })));
  await assert.rejects(() => isolatedRestore("../etc/passwd"), /Invalid education backup filename/);
  await assert.rejects(() => isolatedRestore(getDbPath()), /Invalid education backup filename/);
});

test("authenticated HTTP: unauthorized, disabled flag, and SIS isolation", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  const unauth = await http("/status");
  assert.equal(unauth.status, 401);
  const status = await http("/status", { token: founder });
  assert.equal(status.status, 200);
  assert.equal(status.json.enabled, false);
  const dashOff = await http("/dashboard", { token: founder });
  assert.equal(dashOff.status, 404);
  const studentsOff = await http("/students", { token: founder });
  assert.equal(studentsOff.status, 404);
  const grantsOff = await http("/grants", { token: founder });
  assert.equal(grantsOff.status, 404);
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

test("mobile-ready layout uses wrapping tabs; Barbers booking files untouched", () => {
  const page = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/EducationWorkforcePage.tsx", import.meta.url)), "utf8");
  assert.match(page, /flexWrap/);
  assert.match(page, /UNVERIFIED/);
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
