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

const { isEducationCenterEnabled, educationCenterStatusPayload } = await import("../server/hq/educationFlag");
const { hasPermission, canAccessModule, canAccessRoute } = await import("../server/hq/enterpriseRoles");
const { ensureEducationTables } = await import("../server/hq/educationSchema");
const { getDb } = await import("../server/db");
const {
  attemptCollectTuition,
  attemptIssueCredential,
  attemptOfficialTranscript,
  attemptPublicEnrollment,
  attemptStateApprovedCopy,
  educationDashboard,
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

test("feature flag defaults false and is not production-ready", () => {
  assert.equal(isEducationCenterEnabled(), false);
  const status = educationCenterStatusPayload();
  assert.equal(status.productionReady, false);
  assert.equal(status.enabled, false);
  assert.equal(status.secondCorporation, false);
  assert.equal(status.ein, "47-3125994");
  assert.equal(status.njEntityId, "0400724318");
});

test("legal identity is one Center, one EIN, formed 2015-02-13", () => {
  assert.equal(EDUCATION_LEGAL_IDENTITY.legalName, "Imperial Foundation Community Development Center");
  assert.equal(EDUCATION_LEGAL_IDENTITY.formed, "2015-02-13");
  assert.equal(EDUCATION_LEGAL_IDENTITY.secondCorporationForbidden, true);
});

test("RBAC: barber/public cannot read SIS; staff cannot Founder-approve", async () => {
  await ensureEducationTables();
  assert.equal(hasPermission("barber", "hq.education"), false);
  assert.equal(canAccessModule("barber", "education"), false);
  assert.equal(canAccessRoute("barber", "/hq/education"), false);
  assert.equal(canAccessRoute("client", "/hq/education"), false);
  assert.equal(hasPermission("executive", "hq.education"), true);
  assert.equal(hasPermission("executive", "hq.education.approve"), false);
  assert.equal(staffMayFounderApprove("executive"), false);
  assert.equal(staffMayFounderApprove("founder"), true);
  const leaked = await listStudentsForRole("barber");
  assert.equal(leaked.students.length, 0);
  const staff = await listStudentsForRole("administrator");
  assert.ok(staff.students.length >= 3);
  assert.ok(staff.students.every((s: { public_visible?: number }) => s.public_visible !== 1));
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

test("functional SIS clock hours and dashboard modules", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "true";
  await ensureEducationTables();
  const db = await getDb();
  const student = await db.get<{ id: string; program_id: string }>(
    "SELECT id, program_id FROM hq_edu_students WHERE student_code = 'SYN-002'",
  );
  assert.ok(student?.id);
  await recordAttendance({
    student_id: student!.id,
    program_id: student!.program_id,
    session_date: "2026-12-02",
    clock_hours: 4,
  });
  const dash = await educationDashboard();
  assert.equal(dash.productionReady, false);
  assert.equal(dash.schools.length, 3);
  assert.ok(dash.modules.includes("sis"));
  assert.ok(dash.modules.includes("aura_education_intelligence"));
  const hours = (dash.attendance as Array<{ student_id: string; hours: number }>).find((r) => r.student_id === student!.id);
  assert.equal(Number(hours?.hours), 4);
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
});

test("Grant Center read + packet rows: no fake awards, restricted ≠ payroll", async () => {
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
      amount_max REAL
    );
  `);
  await db.run(
    `INSERT OR REPLACE INTO grant_opportunities (id, title, funder, description, deadline, url, status, funding_status)
     VALUES ('gc-edu-test', 'Workforce CBO services', 'Example Funder', 'Personnel only if awarded NOFO allows', NULL, 'https://www.grants.gov', 'open', 'identified')`,
  );
  const framework = await buildEducationFundingFramework();
  assert.equal(framework.productionReady, false);
  assert.match(restrictedIsNotPayroll(), /Restricted/);
  assert.ok(framework.opportunities.some((o) => o.id === "packet-wioa-etpl"));
  assert.ok(framework.opportunities.every((o) => o.received === false));
  const gc = framework.opportunities.find((o) => o.title === "Workforce CBO services");
  assert.ok(gc);
  assert.equal(gc!.awarded, false);
  assert.equal(gc!.source, "grant_center");
  assert.equal(gc!.officialUrl, "https://www.grants.gov");
  assert.ok(framework.assessments.every((a) => a.preAwardSpendAllowed === false));
  assert.ok(framework.assessments.every((a) => a.payrollForcedIntoRestricted === false));
});

test("isolated backup restore round-trip", async () => {
  await ensureEducationTables();
  const snap = await isolatedBackup();
  assert.equal(existsSync(snap.file), true);
  assert.ok(snap.file.includes("education-isolated-backups"));
  const db = await getDb();
  await db.exec("DELETE FROM hq_edu_students");
  const empty = await db.get<{ c: number }>("SELECT COUNT(*) as c FROM hq_edu_students");
  assert.equal(empty?.c, 0);
  const restored = await isolatedRestore(snap.file);
  assert.ok(restored.restored > 0);
  const again = await db.get<{ c: number }>("SELECT COUNT(*) as c FROM hq_edu_students");
  assert.equal(again?.c, 3);
});

test("mobile-ready layout uses wrapping tabs; Barbers booking files untouched", () => {
  const page = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/EducationWorkforcePage.tsx", import.meta.url)), "utf8");
  assert.match(page, /flexWrap/);
  const bookings = readFileSync(fileURLToPath(new URL("../server/routes/monolith/bookings.routes.ts", import.meta.url)), "utf8");
  assert.equal(bookings.includes("hq_edu_"), false);
  const renderYaml = readFileSync(fileURLToPath(new URL("../render.yaml", import.meta.url)), "utf8");
  assert.equal(renderYaml.includes("IFCDC_EDUCATION_CENTER_ENABLED"), false);
});
