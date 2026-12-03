import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".edu-pcs-export-testdb");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
process.env.NODE_ENV = "test";
process.env.IFCDC_DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.IFCDC_GRANTS_QA = "1";
process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
process.env.JWT_SECRET = "edu-pcs-export-test-secret";
process.env.MASTER_OWNER_EMAIL = "service@ifcdc.org";
process.env.AURA_EXECUTIVE_TASKS_ENABLED = "";

const { EDUCATION_WATERMARK } = await import("../server/hq/educationRegulatory");
const { ensureEducationTables } = await import("../server/hq/educationSchema");
const { saveProposedAdminPlan, getStoredPcsPackage } = await import("../server/hq/educationAdminPlans");
const { PCS_PACKAGE_SECTIONS, defaultPcsPackageSections } = await import("../server/hq/educationPcsPackage");
const {
  exportCompletePcsPackage,
  listPcsPackageExports,
  readPcsExportFile,
  parseOutstandingRequirementsMarkdown,
} = await import("../server/hq/educationPcsExport");
const { buildEducationAuraIntelligence } = await import("../server/hq/educationAuraIntelligence");
const { buildEducationFundingFramework } = await import("../server/hq/educationGrantFramework");
const { getDb } = await import("../server/db");
const { isAuraExecutiveTasksEnabled } = await import("../server/hq/auraExecutiveTaskPolicy");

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

async function http(pathName: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${base}${pathName}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, headers: res.headers };
}

async function httpBinary(pathName: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${pathName}`, { headers });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf, headers: res.headers };
}

const TEN_IDS = [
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
] as const;

function founderTenSections(stamp: string): Record<string, string> {
  return Object.fromEntries(TEN_IDS.map((id, i) => [id, `FOUNDER-SAVED-${stamp}-${id}-section-${i + 1}`]));
}

test("AURA_EXECUTIVE_TASKS remains default false", () => {
  assert.equal(isAuraExecutiveTasksEnabled(), false);
});

test("outstanding markdown parser reads unchecked Founder checklist", () => {
  const md = readFileSync(
    fileURLToPath(new URL("../Documents/products/ifcdc-school/pcs-online/11-outstanding-requirements.md", import.meta.url)),
    "utf8",
  );
  const items = parseOutstandingRequirementsMarkdown(md);
  assert.ok(items.length >= 20);
  assert.ok(items.every((i) => i.complete === false));
  assert.ok(items.some((i) => /BRC/.test(i.text)));
  assert.ok(items.some((i) => /authorization to file/.test(i.text)));
});

test("unauth export and download are 401", async () => {
  const post = await http("/schools/technology/pcs-package/export", { method: "POST" });
  assert.equal(post.status, 401);
  const list = await http("/schools/technology/pcs-package/exports");
  assert.equal(list.status, 401);
  const dl = await http("/schools/technology/pcs-package/exports/nope/pdf");
  assert.equal(dl.status, 401);
});

test("Founder export reads HQ database not markdown fixtures and does not overwrite plan", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  await ensureEducationTables();
  const stamp = `DB-${Date.now()}`;
  const saved = founderTenSections(stamp);
  await saveProposedAdminPlan({ schoolKey: "technology", pcsPackage: saved, role: "owner" });
  const before = await getStoredPcsPackage("technology");
  const defaults = defaultPcsPackageSections();
  assert.notEqual(before.operationalPlan, defaults.operationalPlan);

  const exported = await exportCompletePcsPackage("owner");
  assert.equal(exported.ok, true);
  assert.equal(exported.submitted, false);
  assert.equal(exported.approved, false);
  assert.equal(exported.versionNumber, 1);
  assert.equal(exported.watermark, EDUCATION_WATERMARK);
  assert.equal(exported.sectionsPresent.length, 10);

  const after = await getStoredPcsPackage("technology");
  assert.deepEqual(after, before);
  for (const id of TEN_IDS) {
    assert.equal(after[id], saved[id]);
    assert.equal(after[id].includes("FOUNDER-SAVED"), true);
  }

  const db = await getDb();
  const row = await db.get<{ snapshot_json: string }>("SELECT snapshot_json FROM hq_edu_pcs_exports WHERE id = ?", exported.versionId);
  const snap = JSON.parse(row?.snapshot_json ?? "{}") as { packageJson: Record<string, string>; sections: Array<{ id: string; body: string }> };
  for (const id of TEN_IDS) {
    assert.equal(snap.packageJson[id], saved[id]);
    assert.equal(snap.packageJson[id] === defaults[id as keyof typeof defaults], false);
  }
  assert.equal(snap.sections.length, 10);
  assert.ok(snap.sections.every((s) => s.body.includes("FOUNDER-SAVED")));
});

test("version numbers increment and prior copies are kept", async () => {
  const first = await exportCompletePcsPackage("owner");
  const second = await exportCompletePcsPackage("owner");
  assert.equal(second.versionNumber, first.versionNumber + 1);
  const listed = await listPcsPackageExports();
  assert.ok(listed.versions.length >= 2);
  assert.equal(listed.neverDeletesPriorVersions, true);
  const ids = listed.versions.map((v) => v.versionId);
  assert.ok(ids.includes(first.versionId));
  assert.ok(ids.includes(second.versionId));
  const stillFirst = await readPcsExportFile(first.versionId, "pdf");
  assert.ok(stillFirst);
  assert.ok(stillFirst.body.length > 100);
});

test("Founder HTTP export 200 while flag off; finance 404/403; barbering blocked", async () => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  const founderExport = await http("/schools/technology/pcs-package/export", { method: "POST", token: founder });
  assert.equal(founderExport.status, 200);
  assert.equal(founderExport.json.watermark, EDUCATION_WATERMARK);
  assert.equal(founderExport.json.submitted, false);
  const versionId = String(founderExport.json.versionId);
  const list = await http("/schools/technology/pcs-package/exports", { token: founder });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.json.versions));

  const pdf = await httpBinary(`/schools/technology/pcs-package/exports/${versionId}/pdf`, founder);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get("content-disposition") ?? "", /attachment/);
  assert.match(pdf.headers.get("content-type") ?? "", /pdf/);
  assert.equal(pdf.buf.slice(0, 4).toString(), "%PDF");
  const { PDFDocument } = await import("pdf-lib");
  const loaded = await PDFDocument.load(pdf.buf);
  assert.match(loaded.getSubject() ?? "", /PROPOSED/);
  assert.match(loaded.getSubject() ?? "", /NOT APPROVED/);
  const inflated: string[] = [];
  const raw = pdf.buf.toString("latin1");
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      inflated.push(inflateSync(Buffer.from(match[1], "binary")).toString("latin1"));
    } catch {
      /* skip non-flate */
    }
  }
  const pdfText = inflated.join("\n");
  const decoded = [...pdfText.matchAll(/<([0-9A-Fa-f]+)>/g)]
    .map((m) => Buffer.from(m[1], "hex").toString("latin1"))
    .join("\n");
  assert.match(decoded, /PROPOSED - NOT APPROVED/);
  for (const section of PCS_PACKAGE_SECTIONS) {
    assert.match(decoded, new RegExp(section.label.replace(/[()]/g, ".")));
  }

  const docx = await httpBinary(`/schools/technology/pcs-package/exports/${versionId}/docx`, founder);
  assert.equal(docx.status, 200);
  assert.match(docx.headers.get("content-disposition") ?? "", /attachment/);
  assert.match(docx.headers.get("content-disposition") ?? "", /\.docx/);
  assert.ok(docx.buf.slice(0, 2).toString() === "PK");

  const financeOff = await http("/schools/technology/pcs-package/export", { method: "POST", token: finance });
  assert.equal(financeOff.status, 404);

  const hold = await http("/schools/barbering/pcs-package/export", { method: "POST", token: founder });
  assert.equal(hold.status, 403);

  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "true";
  await ensureEducationTables();
  const financeOn = await http("/schools/technology/pcs-package/export", { method: "POST", token: finance });
  assert.equal(financeOn.status, 403);
  const financeDl = await http(`/schools/technology/pcs-package/exports/${versionId}/pdf`, { token: finance });
  assert.equal(financeDl.status, 403);
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
});

test("AURA and Grant Center read hooks do not submit or apply", async () => {
  const aura = await buildEducationAuraIntelligence("pcs readiness", { role: "owner" });
  assert.equal(aura.pcsReadiness.autoSubmit, false);
  assert.equal(aura.pcsReadiness.auraExecutiveTasksEnabled, false);
  assert.equal(aura.pcsReadiness.readable, true);
  assert.ok(aura.pcsReadiness.incompleteCount >= 1);
  const auraHttp = await http("/aura/pcs-readiness", { token: founder });
  assert.equal(auraHttp.status, 200);
  assert.equal(auraHttp.json.autoSubmit, false);
  const grants = await buildEducationFundingFramework();
  assert.equal(grants.pcsGrantResearchInput?.autoApply, false);
  assert.equal(grants.pcsGrantResearchInput?.mode, "GRANT RESEARCH INPUT");
  assert.ok(grants.pcsGrantResearchInput?.categories.some((c) => c.id === "gos"));
  assert.ok(grants.pcsGrantResearchInput?.categories.some((c) => c.id === "hr_payroll"));
  assert.ok(grants.pcsGrantResearchInput?.categories.some((c) => c.id === "community_programs"));
  const grantsHttp = await http("/grants", { token: founder });
  assert.equal(grantsHttp.status, 200);
  assert.equal(grantsHttp.json.pcsGrantResearchInput.autoApply, false);
  assert.equal(grantsHttp.json.neverAutoSubmit, true);
});

test("UI exposes Export Complete PCS Package on Technology PCS tab", () => {
  const page = readFileSync(
    fileURLToPath(new URL("../client/src/pages/hq/EducationSchoolAdminPage.tsx", import.meta.url)),
    "utf8",
  );
  assert.match(page, /Export Complete PCS Package \(PDF \+ DOCX\)/);
  const renderYaml = readFileSync(fileURLToPath(new URL("../render.yaml", import.meta.url)), "utf8");
  assert.equal(renderYaml.includes("IFCDC_EDUCATION_CENTER_ENABLED"), false);
  assert.match(renderYaml, /AURA_EXECUTIVE_TASKS_ENABLED/);
});

test.after(() => {
  process.env.IFCDC_EDUCATION_CENTER_ENABLED = "";
  server.close();
});
