import { Router } from "express";
import { hqAuthRequired, requireHQModule, requireHQPermission } from "../middleware/hqAuth";
import { educationCenterStatusPayload, isEducationCenterEnabled } from "../hq/educationFlag";
import { ensureEducationTables } from "../hq/educationSchema";
import {
  addPlacement,
  addSisNote,
  attemptCollectTuition,
  attemptIssueCredential,
  attemptOfficialTranscript,
  attemptPublicEnrollment,
  attemptStateApprovedCopy,
  educationDashboard,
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
import type { EducationFlagKey } from "../hq/educationGates";

const router = Router();
router.use(hqAuthRequired, requireHQModule("education"));

router.get("/status", async (_req, res) => {
  await ensureEducationTables();
  res.json({ ...educationCenterStatusPayload(), enabled: isEducationCenterEnabled() });
});

router.get("/dashboard", async (req, res) => {
  try {
    if (!isEducationCenterEnabled() && process.env.IFCDC_GRANTS_QA !== "1") {
      return res.status(409).json({
        error: "IFCDC_EDUCATION_CENTER_ENABLED is disabled",
        ...educationCenterStatusPayload(),
      });
    }
    res.json(await educationDashboard());
  } catch (error) {
    console.error("GET /education/dashboard", error);
    res.status(500).json({ error: "Education dashboard unavailable" });
  }
});

router.get("/students", async (req, res) => {
  const role = req.hqUser?.role ?? "client";
  res.json(await listStudentsForRole(role));
});

router.post("/attendance", async (req, res) => {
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
});

router.post("/exams", async (req, res) => {
  const { student_id, program_id, title, score } = req.body ?? {};
  if (!student_id || !program_id || !title) return res.status(400).json({ error: "student_id, program_id, title required" });
  res.status(201).json(await recordExam({
    student_id: String(student_id),
    program_id: String(program_id),
    title: String(title),
    score: Number(score) || 0,
  }));
});

router.post("/sis-notes", async (req, res) => {
  const studentId = String(req.body?.student_id ?? "");
  const note = String(req.body?.note ?? "").trim();
  if (!studentId || !note) return res.status(400).json({ error: "student_id and note required" });
  res.status(201).json(await addSisNote(studentId, note));
});

router.post("/lms-progress", async (req, res) => {
  res.json(await lmsProgress(String(req.body?.student_id), String(req.body?.course_id), Number(req.body?.progress_pct) || 0));
});

router.post("/placements", async (req, res) => {
  res.status(201).json(await addPlacement({
    student_id: String(req.body?.student_id),
    kind: String(req.body?.kind ?? "apprenticeship"),
    employer_note: String(req.body?.employer_note ?? "Unknown"),
  }));
});

router.post("/public-enrollment", async (_req, res) => {
  const result = await attemptPublicEnrollment();
  res.status(409).json(result);
});

router.post("/tuition/collect", async (req, res) => {
  const result = await attemptCollectTuition(String(req.body?.student_id ?? "SYN-000"), Number(req.body?.amount_cents) || 0);
  res.status(409).json(result);
});

router.post("/transcripts/official", async (req, res) => {
  const result = await attemptOfficialTranscript(String(req.body?.student_id ?? ""));
  res.status(409).json(result);
});

router.post("/credentials/issue", async (_req, res) => {
  res.status(409).json(await attemptIssueCredential());
});

router.post("/copy/state-approved", async (_req, res) => {
  res.status(409).json(await attemptStateApprovedCopy());
});

router.get("/grants", async (_req, res) => {
  res.json(await buildEducationFundingFramework());
});

router.get("/aura", async (req, res) => {
  res.json(await buildEducationAuraIntelligence(String(req.query.q ?? "education")));
});

router.post("/backup", requireHQPermission("hq.education.approve"), async (_req, res) => {
  res.json(await isolatedBackup());
});

router.post("/backup/restore", requireHQPermission("hq.education.approve"), async (req, res) => {
  res.json(await isolatedRestore(String(req.body?.file ?? "")));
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
