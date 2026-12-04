/**
 * Generalized school-package export (schoolKey + pathway).
 * Technology PCS continues to write hq_edu_pcs_exports only.
 * Board pathway writes hq_edu_school_package_exports (independent version namespace).
 * Never overwrites hq_edu_admin_plans. Never deletes hq_edu_pcs_exports.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getDataDir } from "../config/dataPaths";
import { getDb } from "../db";
import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";
import { educationId, ensureEducationTables } from "./educationSchema";
import { EDUCATION_WATERMARK, type EducationSchoolSlug } from "./educationRegulatory";
import { getProposedAdminPlan, getStoredPcsPackage } from "./educationAdminPlans";
import { exportCompletePcsPackage, listPcsPackageExports, readPcsExportFile } from "./educationPcsExport";
import { renderPcsPackageDocx, renderPcsPackagePdf, type SchoolPackageRenderSnapshot } from "./educationPcsDocuments";
import { readGrantCenterEducationRows } from "./educationGrantFramework";
import {
  classifySupportingDocument,
  textLooksIncomplete,
  type ComplianceEvidenceRow,
} from "./educationPcsText";
import {
  ADMIN_PACKAGE_SECTIONS,
  BARBERS_APP_SUPPLEMENTAL_RESOURCE,
  BOARD_GRANT_RESEARCH_CATEGORIES,
  RESTRICTED_GRANT_PAYROLL_SENTENCE,
  SCHOOL_PACKAGE_PATHWAY,
  boardPackageHold,
  loadBoardOutstandingRequirements,
  packageBranding,
  parseBarberingGrantPlanning,
  schoolDisplayName,
  uniqueActionableRequirements,
  validateBarberingHours,
  type AdminPackageSectionId,
} from "./educationSchoolPackage";

export type SchoolPackageExportFormat = "pdf" | "docx";

export function schoolPackageExportDir(schoolKey: EducationSchoolSlug): string {
  const dir = path.join(getDataDir(), "education-school-package-exports", schoolKey);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

async function loadComplianceEvidence(): Promise<ComplianceEvidenceRow[]> {
  try {
    const db = await getDb();
    return (await db.all("SELECT title, status, notes FROM hq_edu_compliance_items")) as ComplianceEvidenceRow[];
  } catch {
    return [];
  }
}

export function detectAdminPlanGaps(pkg: Record<AdminPackageSectionId, string>) {
  const gaps: Array<{ id: AdminPackageSectionId; number: number; label: string; reason: string }> = [];
  for (const section of ADMIN_PACKAGE_SECTIONS) {
    const body = pkg[section.id] ?? "";
    const empty = !body.trim();
    if (empty || textLooksIncomplete(body)) {
      gaps.push({
        id: section.id,
        number: section.number,
        label: section.label,
        reason: empty
          ? "Empty in HQ database"
          : "Contains Unknown, UNVERIFIED, outstanding, or unpaid/unpurchased language — not a complete Board filing",
      });
    }
  }
  return gaps;
}

export function buildBoardSupportingChecklist(
  pkg: Record<AdminPackageSectionId, string>,
  outstanding: Array<{ group: string; text: string; complete: boolean }>,
  evidence: ComplianceEvidenceRow[] = [],
) {
  const sectionRows = ADMIN_PACKAGE_SECTIONS.map((section) => {
    const saved = Boolean((pkg[section.id] ?? "").trim());
    const classified = classifySupportingDocument({
      text: `${section.label} ${pkg[section.id] ?? ""}`,
      evidence,
      founderTextPresent: saved,
    });
    return {
      item: `Section ${section.number} - ${section.label}`,
      status: classified.status,
      statusLabel: saved
        ? `${classified.statusLabel}; Founder-saved proposed text is not a complete Board filing`
        : classified.statusLabel,
      complete: false,
    };
  });
  const regulatory = outstanding.map((row) => {
    const classified = classifySupportingDocument({
      text: `${row.group} ${row.text}`,
      evidence,
      founderTextPresent: false,
    });
    return {
      item: `${row.group}: ${row.text}`,
      status: classified.status,
      statusLabel: classified.statusLabel,
      complete: classified.complete,
    };
  });
  return [
    {
      item: "Cover page + table of contents + PROPOSED watermark",
      status: "founder-attested" as const,
      statusLabel: "Generated with this export (not a Board exhibit)",
      complete: false,
    },
    ...sectionRows,
    ...regulatory,
  ];
}

export function buildAuraBoardReadiness(
  outstanding: Array<{ group: string; text: string; complete: boolean }>,
  planGaps: ReturnType<typeof detectAdminPlanGaps>,
  supporting: Array<{ item: string; complete: boolean; status?: string }> = [],
  schoolKey: EducationSchoolSlug = "barbering",
) {
  const outstandingKeys = new Set(
    outstanding.map((row) => `${row.group}: ${row.text}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()),
  );
  const merged = [
    ...outstanding.map((row) => ({
      group: row.group,
      text: row.text,
      complete: false,
    })),
    ...planGaps.map((gap) => ({
      group: "Saved plan fields",
      text: `${gap.label}: ${gap.reason}`,
      complete: false,
    })),
    ...supporting
      .filter((row) => !row.complete)
      .filter((row) => {
        const key = row.item.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        return ![...outstandingKeys].some((outstandingKey) => key.includes(outstandingKey) || outstandingKey.includes(key));
      })
      .map((row) => ({
        group: "Supporting documents",
        text: `${row.item} (${row.status ?? "missing"})`,
        complete: false,
      })),
  ];
  const items = uniqueActionableRequirements(merged).map((item) => {
    const blob = `${item.group} ${item.text}`;
    const sensitive = /\bBRC\b|Business Registration|\bbond\b|\bSAM\b|\bUEI\b|school license|board[- ]licensed/i.test(blob);
    return sensitive ? { ...item, complete: false } : item;
  });
  if (!items.length) {
    items.push({
      group: "Regulatory",
      text: "Board school-license requirements could not be loaded; treat the package as incomplete. Founder-saved text is not Board approval.",
      complete: false,
    });
  }
  return {
    readable: true as const,
    autoSubmit: false as const,
    auraExecutiveTasksEnabled: false as const,
    pathway: SCHOOL_PACKAGE_PATHWAY[schoolKey],
    schoolKey,
    watermark: EDUCATION_WATERMARK,
    submitted: false as const,
    approved: false as const,
    completeCount: items.filter((i) => i.complete).length,
    incompleteCount: items.filter((i) => !i.complete).length,
    uniqueIncompleteStrategy: "dedupe-normalized-group-text-keep-sensitive-missing" as const,
    items,
    note: "AURA grant/education desk may READ this unique Board-pathway checklist. Duplicate supporting copies of the same N.J.A.C. 13:28-6.2 item are collapsed. BRC, bond, Board license, and SAM stay incomplete unless an independently verified HQ artifact exists. Do not invent Board approval. AURA must not auto-submit Board, PCS, or ETPL filings.",
  };
}

export async function buildBoardGrantResearchInput(schoolKey: EducationSchoolSlug, pkg: Record<AdminPackageSectionId, string>) {
  const grantCenter = await readGrantCenterEducationRows();
  const proposed = parseBarberingGrantPlanning(pkg);
  return {
    mode: "GRANT RESEARCH INPUT" as const,
    autoApply: false as const,
    inventedAwardsForbidden: true as const,
    neverAutoSubmit: true,
    schoolKey,
    pathway: SCHOOL_PACKAGE_PATHWAY[schoolKey],
    watermark: EDUCATION_WATERMARK,
    categories: BOARD_GRANT_RESEARCH_CATEGORIES.map((c) => ({ ...c })),
    proposedPlanningBudget: {
      source: "hq_edu_admin_plans.domains.budgets+grants",
      awarded: false as const,
      received: false as const,
      notGrantCenterAwardedDollars: true as const,
      proposedPlanningTotal: proposed.proposedPlanningTotal,
      hrPayrollAllocation: proposed.hrPayrollAllocation,
      prioritizeHrPayroll: true as const,
      amounts: proposed.amounts,
      categories: proposed.categories,
      note: proposed.note,
    },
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
    note: "Budget categories are research input for existing Grant Center only. GOS then HR/payroll first. No invented award amounts. No auto-apply. Proposed $441,750 / $211,200 must not be summed into awards.",
  };
}

async function nextBoardVersionNumber(schoolKey: EducationSchoolSlug): Promise<number> {
  const db = await getDb();
  const pathway = SCHOOL_PACKAGE_PATHWAY[schoolKey];
  const row = await db.get<{ n: number | null }>(
    "SELECT MAX(version_number) as n FROM hq_edu_school_package_exports WHERE school_slug = ? AND pathway = ?",
    schoolKey,
    pathway,
  );
  return Number(row?.n ?? 0) + 1;
}

export async function readAuraBoardReadinessFromHq(schoolKey: EducationSchoolSlug = "barbering") {
  await ensureEducationTables();
  const plan = await getProposedAdminPlan(schoolKey);
  const pkg = plan.domains;
  const outstanding = loadBoardOutstandingRequirements(schoolKey);
  const planGaps = detectAdminPlanGaps(pkg);
  const evidence = await loadComplianceEvidence();
  const supporting = buildBoardSupportingChecklist(pkg, outstanding, evidence);
  return buildAuraBoardReadiness(outstanding, planGaps, supporting, schoolKey);
}

export async function buildBoardExportSnapshot(opts: {
  schoolKey: EducationSchoolSlug;
  versionNumber: number;
  exportedAt?: string;
}): Promise<SchoolPackageRenderSnapshot & { packageJson: Record<AdminPackageSectionId, string> }> {
  const schoolKey = opts.schoolKey;
  const plan = await getProposedAdminPlan(schoolKey);
  const pkg = plan.domains;
  const outstanding = loadBoardOutstandingRequirements(schoolKey).map((row) => ({ ...row, complete: false }));
  const planGaps = detectAdminPlanGaps(pkg);
  const evidence = await loadComplianceEvidence();
  const supporting = buildBoardSupportingChecklist(pkg, outstanding, evidence);
  const grantResearchInput = await buildBoardGrantResearchInput(schoolKey, pkg);
  const auraReadiness = buildAuraBoardReadiness(outstanding, planGaps, supporting, schoolKey);
  const hoursValidation = schoolKey === "barbering" ? validateBarberingHours(pkg) : undefined;
  const sections = ADMIN_PACKAGE_SECTIONS.map((section) => ({
    id: section.id,
    number: section.number,
    label: section.label,
    body: pkg[section.id] ?? "",
  }));
  const toc = [
    { number: "C", title: "Cover page", destId: "cover" },
    { number: "T", title: "Table of contents", destId: "toc" },
    { number: "S", title: "Supporting-document checklist", destId: "supporting" },
    { number: "R", title: "Outstanding Board school-license requirements", destId: "outstanding" },
    { number: "H", title: "Clock-hour validation (PROPOSED)", destId: "hours" },
    { number: "G", title: "Plan field gaps", destId: "gaps" },
    { number: "F", title: "Grant research input", destId: "grants" },
    { number: "A", title: "AURA Board readiness", destId: "aura" },
    { number: "B", title: "Barbers App supplemental resource", destId: "barbers-app" },
    ...ADMIN_PACKAGE_SECTIONS.map((s) => ({ number: String(s.number), title: s.label, destId: `section-${s.id}` })),
  ];
  const branding = packageBranding(schoolKey);
  return {
    watermark: EDUCATION_WATERMARK,
    submitted: false,
    approved: false,
    schoolKey,
    pathway: SCHOOL_PACKAGE_PATHWAY[schoolKey],
    versionNumber: opts.versionNumber,
    exportedAt: opts.exportedAt ?? new Date().toISOString(),
    identity: EDUCATION_LEGAL_IDENTITY,
    branding,
    tableOfContents: toc,
    sections,
    packageJson: pkg,
    supportingDocuments: supporting,
    outstandingRequirements: outstanding,
    planGaps,
    hoursNote: hoursValidation
      ? `${hoursValidation.note} Official source: ${hoursValidation.officialUrl}. ${RESTRICTED_GRANT_PAYROLL_SENTENCE}`
      : "Clock-hour validation is Barbering-specific (N.J.A.C. 13:28-6.29B). Cosmetology uses 1,200 hours (13:28-6.29) when that export is enabled.",
    hoursValidation,
    barbersAppNote:
      schoolKey === "barbering"
        ? `${BARBERS_APP_SUPPLEMENTAL_RESOURCE.label} HQ link: ${BARBERS_APP_SUPPLEMENTAL_RESOURCE.hqEmbedPath}. Workspace: ${BARBERS_APP_SUPPLEMENTAL_RESOURCE.workspacePath}. Booking, payments, and storefront operations are untouched.`
        : "Barbers App supplemental resource is Barbering-only.",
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
      proposedPlanningBudget: {
        awarded: false,
        received: false,
        notGrantCenterAwardedDollars: true,
        proposedPlanningTotal: grantResearchInput.proposedPlanningBudget.proposedPlanningTotal,
        amounts: grantResearchInput.proposedPlanningBudget.amounts,
        categories: grantResearchInput.proposedPlanningBudget.categories,
      },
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

export async function exportBoardSchoolPackage(schoolKey: EducationSchoolSlug, role: string) {
  if (SCHOOL_PACKAGE_PATHWAY[schoolKey] !== "board_cosmetology") {
    throw new Error("exportBoardSchoolPackage is Board pathway only");
  }
  await ensureEducationTables();
  const versionNumber = await nextBoardVersionNumber(schoolKey);
  const snapshot = await buildBoardExportSnapshot({ schoolKey, versionNumber });
  const versionId = educationId();
  const dest = path.join(schoolPackageExportDir(schoolKey), versionId);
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
    `INSERT INTO hq_edu_school_package_exports
      (id, school_slug, pathway, version_number, snapshot_json, pdf_path, docx_path, created_at, created_by_role, watermark, submitted, approved)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
    versionId,
    schoolKey,
    SCHOOL_PACKAGE_PATHWAY[schoolKey],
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
    "export_school_package",
    role,
    JSON.stringify({
      schoolKey,
      pathway: SCHOOL_PACKAGE_PATHWAY[schoolKey],
      versionId,
      versionNumber,
      watermark: EDUCATION_WATERMARK,
      submitted: false,
      planOverwrite: false,
      pcsTableUntouched: true,
    }),
    snapshot.exportedAt,
  );
  return {
    ok: true,
    watermark: EDUCATION_WATERMARK,
    submitted: false,
    approved: false,
    schoolKey,
    pathway: SCHOOL_PACKAGE_PATHWAY[schoolKey],
    versionId,
    versionNumber,
    exportedAt: snapshot.exportedAt,
    downloads: {
      pdf: `/api/hq/education/schools/${schoolKey}/package/exports/${versionId}/pdf`,
      docx: `/api/hq/education/schools/${schoolKey}/package/exports/${versionId}/docx`,
    },
    sectionsPresent: snapshot.sections.filter((s) => s.body.trim()).map((s) => s.id),
    planGaps: snapshot.planGaps,
    auraAutoSubmit: false,
    grantAutoApply: false,
    hoursValidation: schoolKey === "barbering" ? validateBarberingHours(snapshot.packageJson) : null,
    barbersApp: schoolKey === "barbering" ? BARBERS_APP_SUPPLEMENTAL_RESOURCE : null,
  };
}

/** Engine entry: schoolKey selects pathway. Technology delegates to existing PCS exporter. */
export async function exportSchoolPackage(schoolKey: EducationSchoolSlug, role: string) {
  if (schoolKey === "technology") {
    return exportCompletePcsPackage(role);
  }
  return exportBoardSchoolPackage(schoolKey, role);
}

export async function listSchoolPackageExports(schoolKey: EducationSchoolSlug) {
  if (schoolKey === "technology") {
    return listPcsPackageExports();
  }
  await ensureEducationTables();
  const db = await getDb();
  const pathway = SCHOOL_PACKAGE_PATHWAY[schoolKey];
  const rows = (await db.all(
    `SELECT id, version_number, created_at, created_by_role, watermark, submitted, approved, pathway
     FROM hq_edu_school_package_exports WHERE school_slug = ? AND pathway = ? ORDER BY version_number DESC`,
    schoolKey,
    pathway,
  )) as Array<{
    id: string;
    version_number: number;
    created_at: string;
    created_by_role: string | null;
    watermark: string;
    submitted: number;
    approved: number;
    pathway: string;
  }>;
  return {
    watermark: EDUCATION_WATERMARK,
    submitted: false,
    approved: false,
    schoolKey,
    pathway,
    neverDeletesPriorVersions: true,
    independentOfPcsExports: true,
    hold: boardPackageHold(schoolKey),
    versions: rows.map((row) => ({
      versionId: row.id,
      versionNumber: row.version_number,
      createdAt: row.created_at,
      createdByRole: row.created_by_role,
      watermark: row.watermark,
      submitted: false,
      approved: false,
      downloads: {
        pdf: `/api/hq/education/schools/${schoolKey}/package/exports/${row.id}/pdf`,
        docx: `/api/hq/education/schools/${schoolKey}/package/exports/${row.id}/docx`,
      },
    })),
  };
}

export async function readSchoolPackageExportFile(
  schoolKey: EducationSchoolSlug,
  versionId: string,
  format: SchoolPackageExportFormat,
) {
  if (schoolKey === "technology") {
    return readPcsExportFile(versionId, format);
  }
  await ensureEducationTables();
  const db = await getDb();
  const row = await db.get<{
    id: string;
    version_number: number;
    pdf_path: string;
    docx_path: string;
  }>(
    "SELECT id, version_number, pdf_path, docx_path FROM hq_edu_school_package_exports WHERE id = ? AND school_slug = ? AND pathway = ?",
    versionId,
    schoolKey,
    SCHOOL_PACKAGE_PATHWAY[schoolKey],
  );
  if (!row) return null;
  const filePath = format === "pdf" ? row.pdf_path : row.docx_path;
  if (!filePath || !existsSync(filePath)) return null;
  const slug = schoolDisplayName(schoolKey).replace(/\s+/g, "-");
  const filename = `${slug}-Package-v${row.version_number}-PROPOSED-NOT-APPROVED.${format === "pdf" ? "pdf" : "docx"}`;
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

export { getStoredPcsPackage };
