import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".edu-barbering-export-testdb");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
process.env.NODE_ENV = "test";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
process.env.JWT_SECRET = "edu-barbering-export-test-secret";
process.env.MASTER_OWNER_EMAIL = "service@ifcdc.org";
process.env.AURA_EXECUTIVE_TASKS_ENABLED = "";

const { EDUCATION_WATERMARK } = await import("../server/hq/educationRegulatory");
const { ensureEducationTables } = await import("../server/hq/educationSchema");
const { saveProposedAdminPlan, getProposedAdminPlan, getStoredPcsPackage } = await import(
  "../server/hq/educationAdminPlans"
);
const { exportCompletePcsPackage } = await import("../server/hq/educationPcsExport");
const {
  exportSchoolPackage,
  listSchoolPackageExports,
  readSchoolPackageExportFile,
  buildAuraBoardReadiness,
  detectAdminPlanGaps,
  readAuraBoardReadinessFromHq,
} = await import("../server/hq/educationSchoolPackageExport");
const {
  ADMIN_PACKAGE_SECTION_IDS,
  BARBERING_PROPOSED_HR_PAYROLL,
  BARBERING_PROPOSED_PLANNING_TOTAL,
  OFFICIAL_NJ_BARBER_COURSE_HOURS,
  OFFICIAL_NJ_BARBER_COURSE_SUBJECTS,
  RESTRICTED_GRANT_PAYROLL_SENTENCE,
  SCHOOL_PACKAGE_PATHWAY,
  validateBarberingHours,
} = await import("../server/hq/educationSchoolPackage");
const { grantCenterAwardedReceivedBlob } = await import("../server/hq/educationPcsExport");
const { proposedPlanningLeakedIntoAwards } = await import("../server/hq/educationPcsText");
const { buildEducationAuraIntelligence } = await import("../server/hq/educationAuraIntelligence");
const { buildEducationFundingFramework } = await import("../server/hq/educationGrantFramework");
const { getDb } = await import("../server/db");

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

async function httpBinary(pathName: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${pathName}`, { headers });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf, headers: res.headers };
}

function founderSeventeenSubjectCurriculum(stamp: string): string {
  const rows = OFFICIAL_NJ_BARBER_COURSE_SUBJECTS.map(
    (subject) => `| ${subject.name} | ${subject.theory} | ${subject.practical} | ${subject.total} |`,
  );
  return [
    `FOUNDER-SAVED-${stamp}-curriculum 900-hour barber course proposed. N.J.A.C. 13:28-6.29B.`,
    "| Hours of Class and Subject Related Instruction | Hours of Practical Instruction | Total |",
    ...rows,
    "| TOTAL HOURS | 243 | 657 | 900 |",
    "1. Clinic sequencing",
    "2. Instructor notes",
  ].join("\n");
}

function founderNineSections(stamp: string): Record<string, string> {
  return {
    curriculum: founderSeventeenSubjectCurriculum(stamp),
    programs: `FOUNDER-SAVED-${stamp}-programs 900 hour Barber course. PROPOSED — NOT APPROVED.\n1. Admissions sequence\n2. Clinic rotation`,
    staffing: `FOUNDER-SAVED-${stamp}-staffing Supervising teacher Unknown.`,
    facilities: `FOUNDER-SAVED-${stamp}-facilities Lease Unknown. 2750 sq ft UNVERIFIED.`,
    equipment: `FOUNDER-SAVED-${stamp}-equipment Inventory Unknown until purchased.`,
    licensing: `FOUNDER-SAVED-${stamp}-licensing Not submitted. Not Board-licensed.`,
    budgets: [
      `FOUNDER-SAVED-${stamp}-budgets`,
      "| Line | Amount | Note |",
      "|---|---|---|",
      "| HR / payroll | $211,200 | proposed |",
      "| Clinic equipment | $40,000 | proposed |",
      "| **Total proposed planning** | **$441,750** | NOT an award |",
    ].join("\n"),
    grants: `FOUNDER-SAVED-${stamp}-grants Research input $441,750 and $211,200 HR/payroll. awarded:false received:false.`,
    administrativePlanning: `FOUNDER-SAVED-${stamp}-administrativePlanning Independent Barbering records only.`,
  };
}

function inflatePdfStreams(buf: Buffer): string {
  const raw = buf.toString("latin1");
  const inflated: string[] = [];
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      inflated.push(inflateSync(Buffer.from(match[1], "binary")).toString("latin1"));
    } catch {
      /* skip */
    }
  }
  return inflated.join("\n");
}

function utf16BeString(hex: string): string {
  const dest = Buffer.from(hex, "hex");
  if (dest.length < 2 || dest.length % 2) return "";
  let out = "";
  for (let i = 0; i < dest.length; i += 2) out += String.fromCharCode(dest.readUInt16BE(i));
  return out;
}

function extractPdfReadableText(buf: Buffer): string {
  const pdfText = inflatePdfStreams(buf);
  const cmap = new Map<string, string>();
  for (const block of pdfText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      cmap.set(pair[1].toLowerCase(), utf16BeString(pair[2]));
    }
  }
  const cidLen = [...cmap.keys()][0]?.length ?? 4;
  const out: string[] = [];
  for (const hex of pdfText.matchAll(/<([0-9A-Fa-f]+)>/g)) {
    const payload = hex[1];
    if (payload.length <= cidLen) continue;
    for (let i = 0; i + cidLen <= payload.length; i += cidLen) {
      const mapped = cmap.get(payload.slice(i, i + cidLen).toLowerCase());
      if (mapped) out.push(mapped);
    }
  }
  return out.join("");
}

test("unauth barbering export and download are 401", async () => {
  const post = await http("/schools/barbering/package/export", { method: "POST" });
  assert.equal(post.status, 401);
  const list = await http("/schools/barbering/package/exports");
  assert.equal(list.status, 401);
  const dl = await http("/schools/barbering/package/exports/nope/pdf");
  assert.equal(dl.status, 401);
});

test("Founder export reads nine barbering sections from HQ database and does not overwrite plans", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  await ensureEducationTables();
  const stamp = `BARB-${Date.now()}`;
  const saved = founderNineSections(stamp);
  await saveProposedAdminPlan({ schoolKey: "barbering", domains: saved, role: "owner" });
  await saveProposedAdminPlan({
    schoolKey: "technology",
    pcsPackage: { operationalPlan: `TECH-KEEP-${stamp}` },
    domains: { curriculum: `TECH-PLAN-${stamp}` },
    role: "owner",
  });
  const beforeBarb = await getProposedAdminPlan("barbering");
  const beforeTech = await getStoredPcsPackage("technology");
  const beforeTechPlan = await getProposedAdminPlan("technology");

  const exported = await exportSchoolPackage("barbering", "owner");
  assert.equal(exported.ok, true);
  assert.equal(exported.submitted, false);
  assert.equal(exported.approved, false);
  assert.equal("schoolKey" in exported ? exported.schoolKey : "barbering", "barbering");
  assert.equal(exported.watermark, EDUCATION_WATERMARK);
  assert.equal(exported.sectionsPresent.length, 9);

  const afterBarb = await getProposedAdminPlan("barbering");
  assert.deepEqual(afterBarb.domains, beforeBarb.domains);
  for (const id of ADMIN_PACKAGE_SECTION_IDS) {
    assert.equal(afterBarb.domains[id], saved[id]);
    assert.equal(afterBarb.domains[id].includes("FOUNDER-SAVED"), true);
  }
  const afterTech = await getStoredPcsPackage("technology");
  assert.deepEqual(afterTech, beforeTech);
  const afterTechPlan = await getProposedAdminPlan("technology");
  assert.equal(afterTechPlan.domains.curriculum, beforeTechPlan.domains.curriculum);

  const db = await getDb();
  const row = await db.get<{ snapshot_json: string; pathway: string }>(
    "SELECT snapshot_json, pathway FROM hq_edu_school_package_exports WHERE id = ?",
    exported.versionId,
  );
  assert.equal(row?.pathway, "board_cosmetology");
  const snap = JSON.parse(row?.snapshot_json ?? "{}") as {
    packageJson: Record<string, string>;
    sections: Array<{ id: string; body: string }>;
  };
  assert.equal(snap.sections.length, 9);
  assert.ok(snap.sections.every((s) => s.body.includes("FOUNDER-SAVED")));

  const pcsCount = await db.get<{ c: number }>("SELECT COUNT(*) as c FROM hq_edu_pcs_exports");
  assert.equal(Number(pcsCount?.c ?? 0), 0);
});

test("independent version namespaces: Barbering does not mix with Technology PCS", async () => {
  const tech = await exportCompletePcsPackage("owner");
  const barb1 = await exportSchoolPackage("barbering", "owner");
  const barb2 = await exportSchoolPackage("barbering", "owner");
  assert.equal(tech.versionNumber, 1);
  assert.equal(barb2.versionNumber, barb1.versionNumber + 1);
  const listed = await listSchoolPackageExports("barbering");
  assert.equal(listed.independentOfPcsExports, true);
  assert.ok(listed.versions.every((v) => v.versionId !== tech.versionId));
  const db = await getDb();
  const pcs = await db.get<{ c: number }>("SELECT COUNT(*) as c FROM hq_edu_pcs_exports WHERE school_slug = 'technology'");
  const board = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM hq_edu_school_package_exports WHERE school_slug = 'barbering'",
  );
  assert.ok(Number(pcs?.c) >= 1);
  assert.ok(Number(board?.c) >= 2);
  const stillTech = await (await import("../server/hq/educationPcsExport")).readPcsExportFile(tech.versionId, "pdf");
  assert.ok(stillTech && stillTech.body.length > 100);
});

test("engine accepts cosmetology schoolKey without using Technology PCS table", async () => {
  const exported = await exportSchoolPackage("cosmetology", "owner");
  assert.equal(exported.ok, true);
  assert.equal(exported.schoolKey, "cosmetology");
  assert.equal(exported.pathway, "board_cosmetology");
  const db = await getDb();
  const mixed = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM hq_edu_pcs_exports WHERE school_slug = 'cosmetology'",
  );
  assert.equal(Number(mixed?.c ?? 0), 0);
});

test("Founder HTTP barbering export 200 while flag off; watermark; Technology PCS still works", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  const founderExport = await http("/schools/barbering/package/export", { method: "POST", token: founder });
  assert.equal(founderExport.status, 200);
  assert.equal(founderExport.json.watermark, EDUCATION_WATERMARK);
  assert.equal(founderExport.json.submitted, false);
  const versionId = String(founderExport.json.versionId);
  const pdf = await httpBinary(`/schools/barbering/package/exports/${versionId}/pdf`, founder);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get("content-disposition") ?? "", /attachment/);
  assert.equal(pdf.buf.slice(0, 4).toString(), "%PDF");
  const { PDFDocument } = await import("pdf-lib");
  const loaded = await PDFDocument.load(pdf.buf);
  assert.match(loaded.getSubject() ?? "", /PROPOSED/);
  assert.match(loaded.getSubject() ?? "", /NOT APPROVED/);
  const decoded = extractPdfReadableText(pdf.buf);
  assert.match(decoded, /PROPOSED - NOT APPROVED/);
  assert.match(decoded, /School of Barbering/);
  for (const id of ADMIN_PACKAGE_SECTION_IDS) {
    assert.ok(founderExport.json.sectionsPresent.includes(id) || decoded.toLowerCase().includes(id.toLowerCase().slice(0, 6)));
  }

  const docx = await httpBinary(`/schools/barbering/package/exports/${versionId}/docx`, founder);
  assert.equal(docx.status, 200);
  assert.ok(docx.buf.slice(0, 2).toString() === "PK");

  const tech = await http("/schools/technology/pcs-package/export", { method: "POST", token: founder });
  assert.equal(tech.status, 200);
  const techPdf = await httpBinary(`/schools/technology/pcs-package/exports/${String(tech.json.versionId)}/pdf`, founder);
  assert.equal(techPdf.status, 200);

  const holdPcs = await http("/schools/barbering/pcs-package/export", { method: "POST", token: founder });
  assert.equal(holdPcs.status, 403);
  const holdCosmo = await http("/schools/cosmetology/package/export", { method: "POST", token: founder });
  assert.equal(holdCosmo.status, 403);
});

test("AURA Board pathway incompleteCount > 0; 900-hour validation cites official URL", async () => {
  const filled = founderNineSections("HOURS");
  const hours = validateBarberingHours(filled);
  assert.equal(hours.officialHours, 900);
  assert.equal(hours.officialTheoryHours, 243);
  assert.equal(hours.officialPracticalHours, 657);
  assert.equal(hours.parsedSubjectCount, 17);
  assert.equal(hours.founderProposedHours, 900);
  assert.notEqual(hours.founderProposedHours, 10);
  assert.equal(hours.founderTheoryHours, 243);
  assert.equal(hours.founderPracticalHours, 657);
  assert.equal(hours.structuredMatch, true);
  assert.equal(hours.match, true);
  assert.equal(hours.founderHoursUnchanged, true);
  assert.equal(hours.officialUrl, OFFICIAL_NJ_BARBER_COURSE_HOURS.officialUrls.njacCurriculum);
  assert.match(hours.officialUrl, /N-J-A-C-13-28-6-29B/);
  assert.equal(filled.curriculum.includes("FOUNDER-SAVED-HOURS-curriculum"), true);

  const mismatch = validateBarberingHours({ ...filled, curriculum: "600-hour proposed course", programs: "600 hour course" });
  assert.equal(mismatch.founderProposedHours, 600);
  assert.equal(mismatch.mismatch, true);
  assert.equal(mismatch.founderHoursUnchanged, true);

  const outstanding = (await import("../server/hq/educationSchoolPackage")).loadBoardOutstandingRequirements("barbering");
  const supportingDupes = [
    ...outstanding.map((row) => ({ item: `${row.group}: ${row.text}`, complete: false, status: "missing" })),
    ...outstanding.map((row) => ({ item: `${row.group}: ${row.text}`, complete: false, status: "missing" })),
  ];
  const aura = buildAuraBoardReadiness(outstanding, detectAdminPlanGaps(filled), supportingDupes, "barbering");
  assert.ok(aura.incompleteCount > 0);
  assert.ok(aura.incompleteCount < 42);
  assert.equal(aura.items.length, aura.incompleteCount + aura.completeCount);
  const uniqueTexts = new Set(aura.items.map((item) => `${item.group}|${item.text}`));
  assert.equal(uniqueTexts.size, aura.items.length);
  assert.equal(aura.pathway, "board_cosmetology");
  assert.equal(aura.autoSubmit, false);
  assert.ok(aura.items.some((item) => /bond/i.test(item.text) && item.complete === false));
  assert.ok(aura.items.some((item) => /SAM/i.test(`${item.group} ${item.text}`) && item.complete === false));
  assert.ok(aura.items.some((item) => /school license|Board-licensed/i.test(item.text) && item.complete === false));

  const fromHq = await readAuraBoardReadinessFromHq("barbering");
  assert.ok(fromHq.incompleteCount > 0);
  assert.ok(fromHq.incompleteCount < 42);
  const auraHttp = await http("/aura/board-readiness?school=barbering", { token: founder });
  assert.equal(auraHttp.status, 200);
  assert.ok(Number(auraHttp.json.incompleteCount) > 0);
  assert.ok(Number(auraHttp.json.incompleteCount) < 42);
  assert.equal(auraHttp.json.autoSubmit, false);

  const intel = await buildEducationAuraIntelligence("board readiness", { role: "owner" });
  assert.ok(intel.boardReadiness.incompleteCount > 0);
  assert.equal(intel.boardReadiness.pathway, "board_cosmetology");
});

test("Grant Center treats $441,750 and $211,200 as research input not awards", async () => {
  await ensureEducationTables();
  const saved = founderNineSections(`GRANT-${Date.now()}`);
  await saveProposedAdminPlan({ schoolKey: "barbering", domains: saved, role: "owner" });
  const grants = await buildEducationFundingFramework();
  assert.equal(grants.barberingGrantResearchInput?.autoApply, false);
  assert.equal(grants.barberingGrantResearchInput?.mode, "GRANT RESEARCH INPUT");
  assert.equal(grants.barberingGrantResearchInput?.proposedPlanningBudget.awarded, false);
  assert.equal(grants.barberingGrantResearchInput?.proposedPlanningBudget.received, false);
  assert.equal(grants.barberingGrantResearchInput?.proposedPlanningBudget.proposedPlanningTotal, BARBERING_PROPOSED_PLANNING_TOTAL);
  assert.equal(grants.barberingGrantResearchInput?.proposedPlanningBudget.hrPayrollAllocation, BARBERING_PROPOSED_HR_PAYROLL);
  assert.equal(grants.barberingGrantResearchInput?.categories[0].id, "gos");
  assert.equal(grants.barberingGrantResearchInput?.categories[1].id, "hr_payroll");
  const blob = grantCenterAwardedReceivedBlob(grants);
  assert.equal(blob.includes("441750"), false);
  assert.equal(blob.includes("441,750"), false);
  assert.equal(blob.includes("211200"), false);
  assert.equal(
    proposedPlanningLeakedIntoAwards({
      proposedAmounts: [BARBERING_PROPOSED_PLANNING_TOTAL, BARBERING_PROPOSED_HR_PAYROLL],
      awardedOrReceivedBlob: blob,
    }),
    false,
  );
});

test("PDF TOC has page numbers; pathway enum; Barbers App files untouched", async () => {
  const exported = await exportSchoolPackage("barbering", "owner");
  const pdf = await readSchoolPackageExportFile("barbering", exported.versionId, "pdf");
  const docx = await readSchoolPackageExportFile("barbering", exported.versionId, "docx");
  assert.ok(pdf && docx);
  const extracted = extractPdfReadableText(pdf.body);
  assert.match(extracted, /Table of contents/i);
  assert.match(extracted, /[0-9]/);
  assert.match(extracted, /PROPOSED - NOT APPROVED/);
  assert.match(extracted, new RegExp(RESTRICTED_GRANT_PAYROLL_SENTENCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(extracted.includes("\u2264") || extracted.includes("\u2265") || extracted.includes("\u2260"), false);
  const hoursToc = extracted.match(/Clock-hour validation \(PROPOSED\)\s*\.{4,}\s*(\d+)/);
  assert.ok(hoursToc);
  const { PDFDocument } = await import("pdf-lib");
  const loaded = await PDFDocument.load(pdf.body);
  const hoursPage = Number(hoursToc[1]);
  assert.ok(hoursPage >= 2 && hoursPage <= loaded.getPageCount());
  const tmp = path.join(os.tmpdir(), `barb-docx-${exported.versionId}.docx`);
  writeFileSync(tmp, docx.body);
  const xml = execFileSync("unzip", ["-p", tmp, "word/document.xml"], { encoding: "utf8" });
  const numbering = execFileSync("unzip", ["-p", tmp, "word/numbering.xml"], { encoding: "utf8" });
  assert.match(xml, /\.{4,}\s*[0-9]+/);
  assert.match(xml, new RegExp(RESTRICTED_GRANT_PAYROLL_SENTENCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.ok((numbering.match(/w:numFmt w:val="decimal"/g) ?? []).length >= 9);
  const usedNumIds = [...xml.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]);
  assert.ok(new Set(usedNumIds).size >= 2, "each independent section must use its own Word numbering instance");
  assert.ok((numbering.match(/w:startOverride w:val="1"/g) ?? []).length >= 2);
  assert.equal(xml.includes("\u2264") || xml.includes("\u2265"), false);
  assert.equal(SCHOOL_PACKAGE_PATHWAY.technology, "pcs");
  assert.equal(SCHOOL_PACKAGE_PATHWAY.barbering, "board_cosmetology");
  assert.equal(SCHOOL_PACKAGE_PATHWAY.cosmetology, "board_cosmetology");

  const bookings = readFileSync(fileURLToPath(new URL("../server/routes/monolith/bookings.routes.ts", import.meta.url)), "utf8");
  assert.equal(bookings.includes("hq_edu_school_package_exports"), false);
  const barbersApp = readFileSync(fileURLToPath(new URL("../client/src/apps/BarbershopApp.tsx", import.meta.url)), "utf8");
  assert.equal(barbersApp.includes("Export Complete Barbering"), false);
  const page = readFileSync(fileURLToPath(new URL("../client/src/pages/hq/EducationSchoolAdminPage.tsx", import.meta.url)), "utf8");
  assert.match(page, /Export Complete Barbering School Package \(PDF \+ Word\)/);
  assert.match(page, /Open IFCDC Barbers App/);
});

test("Version 1 barbering export and Technology PCS rows are preserved", async () => {
  const db = await getDb();
  const firstBarb = await db.get<{ id: string; snapshot_json: string }>(
    "SELECT id, snapshot_json FROM hq_edu_school_package_exports WHERE school_slug = 'barbering' ORDER BY version_number ASC LIMIT 1",
  );
  assert.ok(firstBarb);
  const beforeJson = firstBarb.snapshot_json;
  const later = await exportSchoolPackage("barbering", "owner");
  const afterFirst = await db.get<{ id: string; snapshot_json: string }>(
    "SELECT id, snapshot_json FROM hq_edu_school_package_exports WHERE id = ?",
    firstBarb.id,
  );
  assert.equal(afterFirst?.id, firstBarb.id);
  assert.equal(afterFirst?.snapshot_json, beforeJson);
  assert.notEqual(later.versionId, firstBarb.id);
  const listed = await listSchoolPackageExports("barbering");
  assert.equal(listed.neverDeletesPriorVersions, true);
  const pcs = await db.get<{ c: number }>("SELECT COUNT(*) as c FROM hq_edu_pcs_exports WHERE school_slug = 'technology'");
  assert.ok(Number(pcs?.c) >= 1);
  const techList = await listSchoolPackageExports("technology");
  assert.ok(techList.versions.length >= 1);
});

test.after(() => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  server.close();
});
