import { Router } from "express";
import type { Request, Response } from "express";
import { hqAuthRequired, requireHQModule } from "../middleware/hqAuth";
import {
  buildPhase9OperatingSystemPackageSafe,
  emptyPhase9OperatingSystemPackage,
  buildPhase9CommandCenter,
  buildPredictiveDashboard,
  buildCrossDivisionDataLayer,
  buildWorkflowAutomationStatus,
  buildExecutiveReportingHub,
  buildUniversalSearchIndex,
  buildGrantProbabilityScores,
} from "../hq/phase9OperatingSystem";
import {
  buildNotificationPriorityQueue,
  markQueueNotificationRead,
  ensureNotificationQueueTables,
} from "../hq/notificationQueue";
import { deliverExecutiveDocument } from "../hq/executiveDocumentDelivery";
import { enterpriseGlobalSearch } from "../hq/enterpriseHub";
import { createPackageCache } from "../hq/packageCache";
import { engineeringApprovalAllowed } from "../hq/auraEngineeringWorkflow";

const router = Router();
router.use(hqAuthRequired);

const phase9PackageCache = createPackageCache<Awaited<ReturnType<typeof buildPhase9OperatingSystemPackageSafe>>>(30_000);

router.get("/package", requireHQModule("executive"), async (_req, res) => {
  try {
    const payload = await phase9PackageCache.get("phase9", () => buildPhase9OperatingSystemPackageSafe());
    res.json(payload);
  } catch (err) {
    console.error("[phase9] /package route error:", err);
    res.json(emptyPhase9OperatingSystemPackage());
  }
});

router.get("/command-center", requireHQModule("executive"), async (_req, res) => {
  res.json(await buildPhase9CommandCenter());
});

router.get("/login-briefing", requireHQModule("executive"), async (_req, res) => {
  const center = await buildPhase9CommandCenter();
  res.json({
    greeting: center.briefing.greeting,
    organizationHealth: center.organizationHealth,
    highlights: center.briefing.highlights,
    priorities: center.briefing.priorities,
    riskCount: center.riskAlerts.length,
    complianceOverdue: center.complianceAlerts.overdue,
    recommendations: center.recommendations.slice(0, 3),
    generatedAt: center.generatedAt,
  });
});

router.get("/predictive", requireHQModule("analytics"), async (_req, res) => {
  try {
    const payload = await buildPredictiveDashboard();
    res.json(payload);
  } catch (err) {
    console.error("[phase9] /predictive route error:", err);
    res.json({ models: [], generatedAt: new Date().toISOString(), degraded: true });
  }
});

router.get("/grant-probability", requireHQModule("grants"), async (_req, res) => {
  res.json({ scores: await buildGrantProbabilityScores(), generatedAt: new Date().toISOString() });
});

router.get("/divisions", requireHQModule("executive"), async (_req, res) => {
  res.json(await buildCrossDivisionDataLayer());
});

router.get("/workflows", requireHQModule("executive"), async (_req, res) => {
  res.json(await buildWorkflowAutomationStatus());
});

router.get("/reporting", requireHQModule("executive"), async (_req, res) => {
  res.json(await buildExecutiveReportingHub());
});

router.post("/reporting/:type", requireHQModule("executive"), async (req: Request, res: Response) => {
  const type = req.params.type;
  if (type !== "briefing" && type !== "board-report") {
    return res.status(400).json({ error: "type must be briefing or board-report" });
  }
  try {
    const docType = type === "board-report" ? "board_report" : "briefing";
    const result = await deliverExecutiveDocument(docType, {
      to: req.body?.to,
      sendEmail: req.body?.sendEmail === true,
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Report delivery failed";
    res.status(500).json({ error: message });
  }
});

router.get("/search", async (req, res) => {
  const q = String(req.query.q ?? "");
  if (!q.trim()) return res.json({ query: q, results: [], count: 0 });
  res.json(await buildUniversalSearchIndex(q));
});

router.get("/search/quick", async (req, res) => {
  const q = String(req.query.q ?? "");
  res.json({ results: await enterpriseGlobalSearch(q) });
});

router.get("/notifications", async (req, res) => {
  await ensureNotificationQueueTables();
  const user = req.hqUser;
  res.json(await buildNotificationPriorityQueue(50, {
    email: user?.email,
    isFounder: Boolean(user && engineeringApprovalAllowed(user)),
  }));
});

router.patch("/notifications/:id/read", async (req, res) => {
  await markQueueNotificationRead(req.params.id);
  res.json({ ok: true });
});

export default router;
