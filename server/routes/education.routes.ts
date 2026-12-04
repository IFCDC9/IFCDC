import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { hqAuthRequired, requireHQModule, requireHQPermission } from "../middleware/hqAuth";
import {
  educationCenterStatusPayload,
  isEducationCenterEnabled,
  isEducationFounderPreviewActor,
} from "../hq/educationFlag";
import {
  addPlacement,
  addSisNote,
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
  lmsProgress,
  recordAttendance,
  recordExam,
  setEducationFlag,
} from "../hq/educationCenterEngine";
import { buildEducationFundingFramework } from "../hq/educationGrantFramework";
import { buildEducationAuraIntelligence } from "../hq/educationAuraIntelligence";
import { authorizeProgramApproval } from "../hq/educationApprovals";
import type { EducationFlagKey } from "../hq/educationGates";
import { EducationValidationError } from "../hq/educationSisSecurity";
import {
  getSchoolAdminPortal,
  resolveEducationSchoolKey,
  saveProposedAdminPlan,
} from "../hq/educationAdminPlans";
import {
  exportCompletePcsPackage,
  listPcsPackageExports,
  readPcsExportFile,
  type PcsExportFormat,
} from "../hq/educationPcsExport";
import { readAuraPcsReadinessFromHq } from "../hq/educationPcsExport";
import {
  exportBoardSchoolPackage,
  listSchoolPackageExports,
  readAuraBoardReadinessFromHq,
  readSchoolPackageExportFile,
} from "../hq/educationSchoolPackageExport";
import type { EducationSchoolSlug } from "../hq/educationRegulatory";

const router = Router();

const FOUNDER_PREVIEW_GET_PATHS = new Set([
  "/dashboard",
  "/grants",
  "/aura",
  "/aura/pcs-readiness",
  "/aura/board-readiness",
]);
const SCHOOL_PORTAL_PATH = /^\/schools\/(technology|barbering|cosmetology)(\/plan)?$/;
const PCS_EXPORT_GET = /^\/schools\/(technology|barbering|cosmetology)\/pcs-package\/exports(\/[^/]+\/(pdf|docx))?$/;
const SCHOOL_PACKAGE_GET =
  /^\/schools\/(technology|barbering|cosmetology)\/package\/exports(\/[^/]+\/(pdf|docx))?$/;
const AURA_BOARD_GET = /^\/aura\/board-readiness$/;

function isFounderPreviewAllowed(req: Request): boolean {
  if (!isEducationFounderPreviewActor(req.hqUser?.role)) return false;
  if (
    req.method === "GET" &&
    (FOUNDER_PREVIEW_GET_PATHS.has(req.path) ||
      SCHOOL_PORTAL_PATH.test(req.path) ||
      PCS_EXPORT_GET.test(req.path) ||
      SCHOOL_PACKAGE_GET.test(req.path) ||
      AURA_BOARD_GET.test(req.path))
  ) {
    return true;
  }
  if (req.method === "PUT" && /^\/schools\/(technology|barbering|cosmetology)\/plan$/.test(req.path)) {
    return true;
  }
  if (req.method === "POST" && /^\/schools\/(technology|barbering|cosmetology)\/pcs-package\/export$/.test(req.path)) {
    return true;
  }
  if (req.method === "POST" && /^\/schools\/(technology|barbering|cosmetology)\/package\/export$/.test(req.path)) {
    return true;
  }
  return false;
}

function requireEducationEnabled(req: Request, res: Response, next: NextFunction) {
  if (isEducationCenterEnabled()) return next();
  if (isFounderPreviewAllowed(req)) return next();
  return res.status(404).json({
    error: "Not found",
    code: "education_center_disabled",
    flag: "IFCDC_EDUCATION_CENTER_ENABLED",
  });
}

function requireFounderPlanMutation(req: Request, res: Response, next: NextFunction) {
  if (isEducationFounderPreviewActor(req.hqUser?.role)) return next();
  return res.status(403).json({
    error: "Founder only",
    code: "founder_only_education_plan",
    watermark: "PROPOSED — NOT APPROVED",
  });
}

function mapEducationError(res: Response, error: unknown) {
  if (error instanceof EducationValidationError) {
    return res.status(error.status).json({ error: error.message, code: error.code });
  }
  const message = error instanceof Error ? error.message : "Education request failed";
  if (/Invalid education backup|outside the approved|checksum|schema invalid|Unrestricted SQL|Restore refused/i.test(message)) {
    return res.status(400).json({ error: message });
  }
  console.error("education route", error);
  return res.status(500).json({ error: "Education request failed" });
}

router.get("/status", hqAuthRequired, async (_req, res) => {
  res.json(educationCenterStatusPayload());
});

router.use(hqAuthRequired, requireHQModule("education"), requireEducationEnabled);

router.get("/dashboard", async (req, res) => {
  try {
    res.json(await educationDashboard(req.hqUser?.role ?? "client"));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/schools/:schoolKey", async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (!schoolKey) {
      return res.status(404).json({ error: "Unknown proposed school", code: "unknown_school" });
    }
    res.json(await getSchoolAdminPortal(schoolKey, req.hqUser?.role ?? "client"));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/schools/:schoolKey/plan", async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (!schoolKey) {
      return res.status(404).json({ error: "Unknown proposed school", code: "unknown_school" });
    }
    const portal = await getSchoolAdminPortal(schoolKey, req.hqUser?.role ?? "client");
    res.json(portal.plan);
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/schools/:schoolKey/pcs-package/export", requireFounderPlanMutation, async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (!schoolKey) {
      return res.status(404).json({ error: "Unknown proposed school", code: "unknown_school" });
    }
    if (schoolKey !== "technology") {
      return res.status(403).json({
        error: "PCS package export is Technology-only. Barbering and Cosmetology remain ON HOLD.",
        code: "pcs_export_technology_only",
        watermark: "PROPOSED — NOT APPROVED",
      });
    }
    res.json(await exportCompletePcsPackage(req.hqUser?.role ?? "founder"));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/schools/:schoolKey/pcs-package/exports", requireFounderPlanMutation, async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (schoolKey !== "technology") {
      return res.status(403).json({
        error: "PCS package export is Technology-only. Barbering and Cosmetology remain ON HOLD.",
        code: "pcs_export_technology_only",
        watermark: "PROPOSED — NOT APPROVED",
      });
    }
    res.json(await listPcsPackageExports());
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/schools/:schoolKey/pcs-package/exports/:versionId/:format", requireFounderPlanMutation, async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (schoolKey !== "technology") {
      return res.status(403).json({
        error: "PCS package export is Technology-only. Barbering and Cosmetology remain ON HOLD.",
        code: "pcs_export_technology_only",
        watermark: "PROPOSED — NOT APPROVED",
      });
    }
    const format = String(req.params.format ?? "").toLowerCase();
    if (format !== "pdf" && format !== "docx") {
      return res.status(400).json({ error: "format must be pdf or docx" });
    }
    const file = await readPcsExportFile(String(req.params.versionId), format as PcsExportFormat);
    if (!file) return res.status(404).json({ error: "Export version not found", code: "pcs_export_missing" });
    res.setHeader("Content-Type", file.mime);
    res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(file.body);
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/schools/:schoolKey/package/export", requireFounderPlanMutation, async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (!schoolKey) {
      return res.status(404).json({ error: "Unknown proposed school", code: "unknown_school" });
    }
    if (schoolKey === "technology") {
      return res.status(403).json({
        error: "Technology uses PCS package export, not the Board package route.",
        code: "use_pcs_package_export",
        watermark: "PROPOSED — NOT APPROVED",
      });
    }
    if (schoolKey === "cosmetology") {
      return res.status(403).json({
        error: "Cosmetology package export UI remains ON HOLD. Engine accepts schoolKey=cosmetology.",
        code: "board_export_cosmetology_hold",
        watermark: "PROPOSED — NOT APPROVED",
        engineAcceptsSchoolKey: true,
        pathway: "board_cosmetology",
      });
    }
    res.json(await exportBoardSchoolPackage(schoolKey, req.hqUser?.role ?? "founder"));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/schools/:schoolKey/package/exports", requireFounderPlanMutation, async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (!schoolKey || schoolKey === "technology") {
      return res.status(schoolKey === "technology" ? 403 : 404).json({
        error: schoolKey === "technology" ? "Technology uses PCS package export." : "Unknown proposed school",
        code: schoolKey === "technology" ? "use_pcs_package_export" : "unknown_school",
        watermark: "PROPOSED — NOT APPROVED",
      });
    }
    if (schoolKey === "cosmetology") {
      return res.status(403).json({
        error: "Cosmetology package export UI remains ON HOLD.",
        code: "board_export_cosmetology_hold",
        watermark: "PROPOSED — NOT APPROVED",
      });
    }
    res.json(await listSchoolPackageExports(schoolKey));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/schools/:schoolKey/package/exports/:versionId/:format", requireFounderPlanMutation, async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (schoolKey !== "barbering") {
      return res.status(403).json({
        error: "Board package download is Barbering-only until Cosmetology export UI is enabled.",
        code: "board_export_barbering_only",
        watermark: "PROPOSED — NOT APPROVED",
      });
    }
    const format = String(req.params.format ?? "").toLowerCase();
    if (format !== "pdf" && format !== "docx") {
      return res.status(400).json({ error: "format must be pdf or docx" });
    }
    const file = await readSchoolPackageExportFile(schoolKey, String(req.params.versionId), format as "pdf" | "docx");
    if (!file) return res.status(404).json({ error: "Export version not found", code: "school_package_export_missing" });
    res.setHeader("Content-Type", file.mime);
    res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(file.body);
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/aura/pcs-readiness", async (_req, res) => {
  try {
    res.json(await readAuraPcsReadinessFromHq());
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/aura/board-readiness", async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(String(req.query.school ?? "barbering")) ?? "barbering";
    if (schoolKey === "technology") {
      return res.status(400).json({
        error: "Board readiness is not the PCS pathway. Use /aura/pcs-readiness.",
        code: "use_pcs_readiness",
      });
    }
    res.json(await readAuraBoardReadinessFromHq(schoolKey as EducationSchoolSlug));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.put("/schools/:schoolKey/plan", requireFounderPlanMutation, async (req, res) => {
  try {
    const schoolKey = resolveEducationSchoolKey(req.params.schoolKey);
    if (!schoolKey) {
      return res.status(404).json({ error: "Unknown proposed school", code: "unknown_school" });
    }
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const hasPcs = Object.prototype.hasOwnProperty.call(body, "pcsPackage");
    const hasDomains = Object.prototype.hasOwnProperty.call(body, "domains");
    const domains = hasDomains ? body.domains : hasPcs ? undefined : body;
    res.json(
      await saveProposedAdminPlan({
        schoolKey,
        domains,
        pcsPackage: hasPcs ? body.pcsPackage : undefined,
        role: req.hqUser?.role ?? "founder",
      }),
    );
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.get("/students", requireHQPermission("hq.education.student_records"), async (req, res) => {
  res.json(await listStudentsForRole(req.hqUser?.role ?? "client"));
});

router.get("/export/students", requireHQPermission("hq.education.student_records"), async (req, res) => {
  res.json(await exportStudentsForRole(req.hqUser?.role ?? "client"));
});

router.post("/attendance", requireHQPermission("hq.education.faculty", "hq.education.student_records"), async (req, res) => {
  try {
    const { student_id, program_id, session_date, clock_hours } = req.body ?? {};
    if (!student_id || !program_id || !session_date) {
      return res.status(400).json({ error: "student_id, program_id, session_date required" });
    }
    res.status(201).json(await recordAttendance({
      student_id: String(student_id),
      program_id: String(program_id),
      session_date: String(session_date),
      clock_hours: Number(clock_hours) || 0,
    }));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/exams", requireHQPermission("hq.education.faculty", "hq.education.student_records"), async (req, res) => {
  try {
    const { student_id, program_id, title, score } = req.body ?? {};
    if (!student_id || !program_id || !title) return res.status(400).json({ error: "student_id, program_id, title required" });
    res.status(201).json(await recordExam({
      student_id: String(student_id),
      program_id: String(program_id),
      title: String(title),
      score: Number(score) || 0,
    }));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/sis-notes", requireHQPermission("hq.education.student_records"), async (req, res) => {
  try {
    const studentId = String(req.body?.student_id ?? "");
    const note = String(req.body?.note ?? "").trim();
    if (!studentId || !note) return res.status(400).json({ error: "student_id and note required" });
    res.status(201).json(await addSisNote(studentId, note));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/lms-progress", requireHQPermission("hq.education.faculty"), async (req, res) => {
  try {
    res.json(await lmsProgress(String(req.body?.student_id), String(req.body?.course_id), Number(req.body?.progress_pct) || 0));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/placements", requireHQPermission("hq.education.admissions"), async (req, res) => {
  try {
    res.status(201).json(await addPlacement({
      student_id: String(req.body?.student_id),
      kind: String(req.body?.kind ?? "apprenticeship"),
      employer_note: String(req.body?.employer_note ?? "Unknown"),
    }));
  } catch (error) {
    mapEducationError(res, error);
  }
});

function programScopeFrom(body: Record<string, unknown> | undefined) {
  return {
    school_id: String(body?.school_id ?? ""),
    campus_id: String(body?.campus_id ?? ""),
    program_id: String(body?.program_id ?? ""),
  };
}

router.post("/public-enrollment", async (req, res) => {
  const result = await attemptPublicEnrollment(programScopeFrom(req.body));
  res.status(409).json(result);
});

router.post("/tuition/collect", requireHQPermission("hq.education.finance"), async (req, res) => {
  const result = await attemptCollectTuition(
    String(req.body?.student_id ?? "SYN-000"),
    Number(req.body?.amount_cents) || 0,
    programScopeFrom(req.body),
  );
  res.status(409).json(result);
});

router.post("/transcripts/official", requireHQPermission("hq.education.student_records"), async (req, res) => {
  const result = await attemptOfficialTranscript(String(req.body?.student_id ?? ""), programScopeFrom(req.body));
  res.status(409).json(result);
});

router.post("/credentials/issue", requireHQPermission("hq.education.admin"), async (req, res) => {
  res.status(409).json(await attemptIssueCredential(programScopeFrom(req.body)));
});

router.post("/copy/state-approved", requireHQPermission("hq.education.compliance"), async (req, res) => {
  res.status(409).json(await attemptStateApprovedCopy(programScopeFrom(req.body)));
});

router.get("/grants", requireHQPermission("hq.education.finance"), async (_req, res) => {
  res.json(await buildEducationFundingFramework());
});

router.get("/aura", async (req, res) => {
  res.json(await buildEducationAuraIntelligence(String(req.query.q ?? "education"), { role: req.hqUser?.role ?? "" }));
});

router.post("/approvals", requireHQPermission("hq.education.approve"), async (req, res) => {
  const result = await authorizeProgramApproval({
    school_id: String(req.body?.school_id ?? ""),
    campus_id: String(req.body?.campus_id ?? ""),
    program_id: String(req.body?.program_id ?? ""),
    official_evidence: String(req.body?.official_evidence ?? ""),
    issuing_authority: String(req.body?.issuing_authority ?? ""),
    license_or_certificate_id: String(req.body?.license_or_certificate_id ?? ""),
    verification_date: String(req.body?.verification_date ?? ""),
    expiration_date: String(req.body?.expiration_date ?? ""),
    role: req.hqUser?.role ?? "",
  });
  if (!result.ok) return res.status(403).json(result);
  res.json(result);
});

router.post("/backup", requireHQPermission("hq.education.approve"), async (_req, res) => {
  try {
    res.json(await isolatedBackup());
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/backup/restore", requireHQPermission("hq.education.approve"), async (req, res) => {
  try {
    res.json(await isolatedRestore(String(req.body?.file ?? req.body?.filename ?? "")));
  } catch (error) {
    mapEducationError(res, error);
  }
});

router.post("/flags/:key", requireHQPermission("hq.education.approve"), async (req, res) => {
  const result = await setEducationFlag({
    flag: String(req.params.key) as EducationFlagKey,
    enabled: Boolean(req.body?.enabled),
    role: req.hqUser?.role ?? "",
  });
  if (!result.ok) return res.status(403).json(result);
  res.json(result);
});

export default router;
