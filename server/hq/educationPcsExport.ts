/**
 * Technology PCS complete-package export.
 * Reads hq_edu_admin_plans only (no markdown fixture overwrite). Writes versioned artifacts.
 * Not a regulatory submission.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDataDir } from "../config/dataPaths";
import { getDb } from "../db";
import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";
import { educationId, ensureEducationTables } from "./educationSchema";
import { EDUCATION_WATERMARK } from "./educationRegulatory";
import { getStoredPcsPackage } from "./educationAdminPlans";
import { PCS_PACKAGE_SCHOOL, PCS_PACKAGE_SECTIONS, type PcsPackageSectionId } from "./educationPcsPackage";
import { renderPcsPackageDocx, renderPcsPackagePdf } from "./educationPcsDocuments";
import { readGrantCenterEducationRows } from "./educationGrantFramework";

export const PCS_EXPORT_SCHOOL = PCS_PACKAGE_SCHOOL;

export const PCS_GRANT_RESEARCH_CATEGORIES = [
  {
    id: "gos",
    label: "General operating support (GOS)",
    priority: 1,
    note: "501(c)(3) operations research input. Not a school award. Amounts Unknown unless Grant Center stores them.",
  },
  {
    id: "hr_payroll",
    label: "HR / payroll",
    priority: 2,
    note: "Restricted award funds ≠ payroll. Research input only. No invented amounts. No auto-apply.",
  },
  {
    id: "community_programs",
    label: "Community programs",
    priority: 3,
    note: "IFCDC community programming research input. Not tuition. Not ETPL.",
  },
  {
    id: "workforce",
    label: "Workforce / curriculum",
    priority: 4,
    note: "Proposed Technology programs only. Not Board of Cosmetology. Not an award.",
  },
  {
    id: "equipment",
    label: "Equipment / LMS",
    priority: 5,
    note: "Unknown until purchased. Grant Center listings are stored rows, not eligibility.",
  },
] as const;

export type PcsExportFormat = "pdf" | "docx";

export type PcsExportSnapshot = {
  watermark: typeof EDUCATION_WATERMARK;
  submitted: false;
  approved: false;
  schoolKey: typeof PCS_EXPORT_SCHOOL;
  versionNumber: number;
  exportedAt: string;
  identity: typeof EDUCATION_LEGAL_IDENTITY;
  tableOfContents: Array<{ number: string; title: string }>;
  sections: Array<{ id: PcsPackageSectionId; number: number; label: string; body: string }>;
  packageJson: Record<PcsPackageSectionId, string>;
  supportingDocuments: Array<{ item: string; status: string; complete: boolean }>;
  outstandingRequirements: Array<{ group: string; text: string; complete: boolean }>;
  planGaps: Array<{ id: PcsPackageSectionId; number: number; label: string; reason: string }>;
  grantResearchInput: {
    mode: "GRANT RESEARCH INPUT";
    autoApply: false;
    inventedAwardsForbidden: true;
    categories: Array<{ id: string; label: string; priority: number; note: string }>;
    grantCenterListingsAsStored: Array<{ id: string; title: string; awarded: boolean; received: boolean }>;
  };
  auraReadiness: {
    readable: true;
    autoSubmit: false;
    auraExecutiveTasksEnabled: false;
    completeCount: number;
    incompleteCount: number;
    items: Array<{ group: string; text: string; complete: boolean }>;
  };
};

function outstandingFile(): string {
  return path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../Documents/products/ifcdc-school/pcs-online/11-outstanding-requirements.md",
  );
}

export function pcsExportDir(): string {
  const dir = path.join(getDataDir(), "education-pcs-exports");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export function parseOutstandingRequirementsMarkdown(raw: string): Array<{ group: string; text: string; complete: boolean }> {
  const items: Array<{ group: string; text: string; complete: boolean }> = [];
  let group = "General";
  for (const line of raw.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+)/);
    if (heading) {
      group = heading[1].replace(/\s+$/, "");
      continue;
    }
    const box = line.match(/^- \[( |x|X)\]\s+(.+)/);
    if (box) {
      items.push({
        group,
        text: box[2].replace(/\s+$/, ""),
        complete: box[1].toLowerCase() === "x",
      });
    }
  }
  return items;
}

export function detectPlanGaps(pkg: Record<PcsPackageSectionId, string>) {
  const gaps: PcsExportSnapshot["planGaps"] = [];
  for (const section of PCS_PACKAGE_SECTIONS) {
    const body = pkg[section.id] ?? "";
    const empty = !body.trim();
    const unknown = /\bUnknown\b/i.test(body) || /\bUNVERIFIED\b/.test(body);
    if (empty || unknown) {
      gaps.push({
        id: section.id,
        number: section.number,
        label: section.label,
        reason: empty ? "Empty in HQ database" : "Contains Unknown or UNVERIFIED",
      });
    }
  }
  return gaps;
}

export function buildSupportingDocumentChecklist(
  pkg: Record<PcsPackageSectionId, string>,
  outstanding: Array<{ group: string; text: string; complete: boolean }>,
) {
  const sectionRows = PCS_PACKAGE_SECTIONS.map((section) => {
    const saved = Boolean((pkg[section.id] ?? "").trim());
    return {
      item: `Section ${section.number} — ${section.label}`,
      status: saved ? "Present in HQ database (proposed text)" : "Missing from HQ database",
      complete: saved,
    };
  });
  const regulatory = outstanding.map((row) => ({
    item: `${row.group}: ${row.text}`,
    status: row.complete ? "Marked complete in outstanding list" : "Outstanding",
    complete: row.complete,
  }));
  return [
    {
      item: "Cover page + table of contents + PROPOSED watermark",
      status: "Generated with this export",
      complete: true,
    },
    ...sectionRows,
    ...regulatory,
  ];
}

export async function buildTechnologyPcsGrantResearchInput() {
  const grantCenter = await readGrantCenterEducationRows();
  return {
    mode: "GRANT RESEARCH INPUT" as const,
    autoApply: false as const,
    inventedAwardsForbidden: true as const,
    neverAutoSubmit: true,
    watermark: EDUCATION_WATERMARK,
    categories: PCS_GRANT_RESEARCH_CATEGORIES.map((c) => ({ ...c })),
    grantCenterListingsAsStored: grantCenter.rows.slice(0, 20).map((row) => ({
      id: row.id,
      title: row.title,
      awarded: row.awarded,
      received: row.received,
      moneyStatus: row.moneyStatus,
      officialUrl: row.officialUrl,
    })),
    liveReadFailed: grantCenter.liveReadFailed,
    liveReadError: grantCenter.liveReadError,
    note: "Budget categories are research input for existing Grant Center only. No invented award amounts. No auto-apply.",
  };
}

export function buildAuraPcsReadiness(outstanding: Array<{ group: string; text: string; complete: boolean }>, planGaps: PcsExportSnapshot["planGaps"]) {
  const items = [
    ...outstanding,
    ...planGaps.map((gap) => ({
      group: "Saved plan fields",
      text: `${gap.label}: ${gap.reason}`,
      complete: false,
    })),
  ];
  return {
    readable: true as const,
    autoSubmit: false as const,
    auraExecutiveTasksEnabled: false as const,
    watermark: EDUCATION_WATERMARK,
    submitted: false as const,
    approved: false as const,
    completeCount: items.filter((i) => i.complete).length,
    incompleteCount: items.filter((i) => !i.complete).length,
    items,
    note: "AURA grant/education desk may READ this checklist. AURA must not auto-submit PCS, ETPL, or Board filings.",
  };
}

async function nextVersionNumber(schoolSlug: string): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ n: number | null }>(
    "SELECT MAX(version_number) as n FROM hq_edu_pcs_exports WHERE school_slug = ?",
    schoolSlug,
  );
  return Number(row?.n ?? 0) + 1;
}

export async function readAuraPcsReadinessFromHq() {
  await ensureEducationTables();
  const pkg = (await getStoredPcsPackage(PCS_EXPORT_SCHOOL)) as Record<PcsPackageSectionId, string>;
  const md = existsSync(outstandingFile()) ? readFileSync(outstandingFile(), "utf8") : "";
  const outstanding = parseOutstandingRequirementsMarkdown(md);
  const planGaps = detectPlanGaps(pkg);
  return buildAuraPcsReadiness(outstanding, planGaps);
}

export async function buildPcsExportSnapshot(opts: { versionNumber: number; exportedAt?: string }): Promise<PcsExportSnapshot> {
  const pkg = (await getStoredPcsPackage(PCS_EXPORT_SCHOOL)) as Record<PcsPackageSectionId, string>;
  const md = existsSync(outstandingFile()) ? readFileSync(outstandingFile(), "utf8") : "";
  const outstanding = parseOutstandingRequirementsMarkdown(md);
  const planGaps = detectPlanGaps(pkg);
  const grantResearchInput = await buildTechnologyPcsGrantResearchInput();
  const auraReadiness = buildAuraPcsReadiness(outstanding, planGaps);
  const sections = PCS_PACKAGE_SECTIONS.map((section) => ({
    id: section.id,
    number: section.number,
    label: section.label,
    body: pkg[section.id] ?? "",
  }));
  const toc = [
    { number: "C", title: "Cover page" },
    { number: "T", title: "Table of contents" },
    { number: "S", title: "Supporting-document checklist" },
    { number: "R", title: "Outstanding regulatory requirements" },
    ...PCS_PACKAGE_SECTIONS.map((s) => ({ number: String(s.number), title: s.label })),
  ];
  return {
    watermark: EDUCATION_WATERMARK,
    submitted: false,
    approved: false,
    schoolKey: PCS_EXPORT_SCHOOL,
    versionNumber: opts.versionNumber,
    exportedAt: opts.exportedAt ?? new Date().toISOString(),
    identity: EDUCATION_LEGAL_IDENTITY,
    tableOfContents: toc,
    sections,
    packageJson: pkg,
    supportingDocuments: buildSupportingDocumentChecklist(pkg, outstanding),
    outstandingRequirements: outstanding,
    planGaps,
    grantResearchInput: {
      mode: "GRANT RESEARCH INPUT",
      autoApply: false,
      inventedAwardsForbidden: true,
      categories: grantResearchInput.categories,
      grantCenterListingsAsStored: grantResearchInput.grantCenterListingsAsStored.map((row) => ({
        id: row.id,
        title: row.title,
        awarded: row.awarded,
        received: row.received,
      })),
    },
    auraReadiness: {
      readable: true,
      autoSubmit: false,
      auraExecutiveTasksEnabled: false,
      completeCount: auraReadiness.completeCount,
      incompleteCount: auraReadiness.incompleteCount,
      items: auraReadiness.items,
    },
  };
}

export async function exportCompletePcsPackage(role: string) {
  await ensureEducationTables();
  const versionNumber = await nextVersionNumber(PCS_EXPORT_SCHOOL);
  const snapshot = await buildPcsExportSnapshot({ versionNumber });
  const versionId = educationId();
  const dest = path.join(pcsExportDir(), versionId);
  mkdirSync(dest, { recursive: true });
  const pdfPath = path.join(dest, "package.pdf");
  const docxPath = path.join(dest, "package.docx");
  const jsonPath = path.join(dest, "snapshot.json");
  const pdf = await renderPcsPackagePdf(snapshot);
  const docx = await renderPcsPackageDocx(snapshot);
  writeFileSync(pdfPath, pdf);
  writeFileSync(docxPath, docx);
  writeFileSync(jsonPath, JSON.stringify(snapshot, null, 2));
  const db = await getDb();
  await db.run(
    `INSERT INTO hq_edu_pcs_exports
      (id, school_slug, version_number, snapshot_json, pdf_path, docx_path, created_at, created_by_role, watermark, submitted, approved)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
    versionId,
    PCS_EXPORT_SCHOOL,
    versionNumber,
    JSON.stringify(snapshot),
    pdfPath,
    docxPath,
    snapshot.exportedAt,
    role,
    EDUCATION_WATERMARK,
  );
  await db.run(
    `INSERT INTO hq_edu_audit (id, action, actor_role, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
    educationId(),
    "export_pcs_package",
    role,
    JSON.stringify({
      versionId,
      versionNumber,
      watermark: EDUCATION_WATERMARK,
      submitted: false,
      planOverwrite: false,
    }),
    snapshot.exportedAt,
  );
  return {
    ok: true,
    watermark: EDUCATION_WATERMARK,
    submitted: false,
    approved: false,
    versionId,
    versionNumber,
    exportedAt: snapshot.exportedAt,
    downloads: {
      pdf: `/api/hq/education/schools/technology/pcs-package/exports/${versionId}/pdf`,
      docx: `/api/hq/education/schools/technology/pcs-package/exports/${versionId}/docx`,
    },
    sectionsPresent: snapshot.sections.filter((s) => s.body.trim()).map((s) => s.id),
    planGaps: snapshot.planGaps,
    auraAutoSubmit: false,
    grantAutoApply: false,
  };
}

export async function listPcsPackageExports() {
  await ensureEducationTables();
  const db = await getDb();
  const rows = await db.all<{
    id: string;
    version_number: number;
    created_at: string;
    created_by_role: string | null;
    watermark: string;
    submitted: number;
    approved: number;
  }[]>(
    `SELECT id, version_number, created_at, created_by_role, watermark, submitted, approved
     FROM hq_edu_pcs_exports WHERE school_slug = ? ORDER BY version_number DESC`,
    PCS_EXPORT_SCHOOL,
  );
  return {
    watermark: EDUCATION_WATERMARK,
    submitted: false,
    approved: false,
    schoolKey: PCS_EXPORT_SCHOOL,
    neverDeletesPriorVersions: true,
    versions: rows.map((row) => ({
      versionId: row.id,
      versionNumber: row.version_number,
      createdAt: row.created_at,
      createdByRole: row.created_by_role,
      watermark: row.watermark,
      submitted: false,
      approved: false,
      downloads: {
        pdf: `/api/hq/education/schools/technology/pcs-package/exports/${row.id}/pdf`,
        docx: `/api/hq/education/schools/technology/pcs-package/exports/${row.id}/docx`,
      },
    })),
  };
}

export async function readPcsExportFile(versionId: string, format: PcsExportFormat) {
  await ensureEducationTables();
  const db = await getDb();
  const row = await db.get<{
    id: string;
    version_number: number;
    pdf_path: string;
    docx_path: string;
  }>(
    "SELECT id, version_number, pdf_path, docx_path FROM hq_edu_pcs_exports WHERE id = ? AND school_slug = ?",
    versionId,
    PCS_EXPORT_SCHOOL,
  );
  if (!row) return null;
  const filePath = format === "pdf" ? row.pdf_path : row.docx_path;
  if (!filePath || !existsSync(filePath)) return null;
  const filename = `IFCDC-Technology-PCS-Package-v${row.version_number}-PROPOSED-NOT-APPROVED.${format === "pdf" ? "pdf" : "docx"}`;
  return {
    filename,
    mime:
      format === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    body: readFileSync(filePath),
    versionNumber: row.version_number,
  };
}
