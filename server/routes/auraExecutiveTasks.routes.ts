/**
 * AURA Executive Task Command Center API. Founder mutations. Flag default-off.
 */
import { Router, type Request, type Response } from "express";
import { hqAuthRequired, requireHQModule } from "../middleware/hqAuth";
import { isAuthenticatedFounder, isAuraExecutiveHourlyEnabled, isAuraExecutiveTasksEnabled, isExecMailbox } from "../hq/auraExecutiveTaskPolicy";
import { ensureAuraExecutiveTaskTables } from "../hq/auraExecutiveTaskSchema";
import {
  cancelTask,
  commandCenterSnapshot,
  createExecutiveAssignment,
  founderReprioritize,
  inspectTask,
  requestPause,
  resumeTask,
} from "../hq/auraExecutiveTaskEngine";
import { decideApproval, listPendingApprovals } from "../hq/auraExecutiveTaskApprovals";
import { budgetSnapshot } from "../hq/auraExecutiveTaskBudget";
import { recoverExecutiveTasks } from "../hq/auraExecutiveTaskRecovery";
import { lastSchedulerTick } from "../hq/auraExecutiveTaskScheduler";
import { workerStatus } from "../hq/auraExecutiveTaskStore";
import { listOutbox } from "../hq/auraExecutiveTaskNotifications";
import { discoverGrantCenterForCommandCenter } from "../hq/auraExecutiveTaskGrants";
import { runWorkerTick } from "../hq/auraExecutiveTaskWorker";
import { repairInsufficientCompletedEvidence } from "../hq/auraExecutiveTaskEvidenceRepair";
import type { TaskPriority } from "../hq/auraExecutiveTaskTypes";

const router = Router();

router.use(hqAuthRequired, requireHQModule("aura"));

function founder(req: Request): { id: string; email: string; role?: string } | null {
  const u = req.hqUser;
  if (!u) return null;
  if (isExecMailbox(u.email)) return null;
  if (!isAuthenticatedFounder(u)) return null;
  return { id: u.id, email: u.email, role: u.role };
}

router.get("/status", async (_req, res) => {
  await ensureAuraExecutiveTaskTables();
  const [workers, budget, recovery] = await Promise.all([
    workerStatus(),
    budgetSnapshot(),
    Promise.resolve({ lastTick: lastSchedulerTick() }),
  ]);
  res.json({
    enabled: isAuraExecutiveTasksEnabled(),
    hourlyEnabled: isAuraExecutiveHourlyEnabled(),
    productionReady: false,
    workers,
    budget,
    recovery,
    push: "Unsupported",
  });
});

router.post("/approvals/:id/decide", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  const decision = String(req.body?.decision || "");
  if (decision !== "approved" && decision !== "rejected" && decision !== "revoked") {
    return res.status(400).json({ error: "decision must be approved, rejected, or revoked" });
  }
  res.json(await decideApproval({ approvalId: String(req.params.id), decision, founder: actor, payload: req.body?.payload }));
});

router.post("/recover", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  res.json(await recoverExecutiveTasks());
});

router.post("/repair-evidence", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  res.json(await repairInsufficientCompletedEvidence({ actor }));
});

router.post("/tick", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  if (!isAuraExecutiveTasksEnabled() && process.env.IFCDC_GRANTS_QA !== "1") {
    return res.status(409).json({ error: "AURA_EXECUTIVE_TASKS_ENABLED is disabled" });
  }
  res.json(await runWorkerTick());
});

router.get("/", async (_req, res) => {
  await ensureAuraExecutiveTaskTables();
  const snapshot = await commandCenterSnapshot();
  const [approvals, budget, grantCenter, outbox] = await Promise.all([
    listPendingApprovals(),
    budgetSnapshot(),
    discoverGrantCenterForCommandCenter(),
    listOutbox(20),
  ]);
  res.json({
    enabled: isAuraExecutiveTasksEnabled(),
    hourlyEnabled: isAuraExecutiveHourlyEnabled(),
    productionReady: false,
    ...snapshot,
    approvals,
    budget,
    grantAssessments: grantCenter.assessments,
    grantCenter: {
      source: grantCenter.source,
      database: grantCenter.database,
      tablePresent: grantCenter.tablePresent,
      columnsUsed: grantCenter.columnsUsed,
      queryError: grantCenter.queryError,
      rowCount: grantCenter.assessments.length,
      briefingPipeline:
        "not verified as Grant Center opportunity rows — briefing uses grant_applications.amount_requested SUM and may include Brain v1 fixtures; never treat as verified available funding (including $1.5M figures)",
      labels: {
        liveOpportunities: "grant_opportunities live rows (dev_seed / Brain fixtures excluded)",
        applicationAmounts: "grant_applications.amount_requested — not available funding",
        submitted: "submitted/under_review applications",
        awarded: "grant_awards — awarded, not open listings",
        developmentFixtures: "dev_seed / Brain v1 / QA fixtures — not live opportunities",
      },
    },
    outbox,
    workers: await workerStatus(),
    lastTick: lastSchedulerTick(),
  });
});

router.get("/:id", async (req, res) => {
  const detail = await inspectTask(String(req.params.id));
  if (!detail) return res.status(404).json({ error: "Task not found" });
  res.json(detail);
});

router.post("/", async (req: Request, res: Response) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  const body = req.body || {};
  if (!String(body.objective || "").trim()) return res.status(400).json({ error: "objective is required" });
  const task = await createExecutiveAssignment({
    idempotencyKey: String(body.idempotencyKey || `manual:${Date.now()}:${body.objective || ""}`).slice(0, 200),
    creator: actor,
    department: String(body.department || "executive"),
    objective: String(body.objective || "").trim(),
    priority: Number(body.priority ?? 2) as TaskPriority,
    deadline: body.deadline || null,
    kind: body.kind || "generic",
    grantQualified: Boolean(body.grantQualified),
    steps: body.steps,
    dependencyIds: body.dependencyIds,
  });
  res.status(201).json(task);
});

router.post("/:id/pause", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  res.json(await requestPause(String(req.params.id), actor, { reason: "founder" }));
});

router.post("/:id/resume", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  res.json(await resumeTask(String(req.params.id), actor));
});

router.post("/:id/cancel", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  res.json(await cancelTask(String(req.params.id), actor));
});

router.post("/:id/reprioritize", async (req, res) => {
  const actor = founder(req);
  if (!actor) return res.status(403).json({ error: "Founder authentication required" });
  const version = Number(req.body?.version);
  const priority = Number(req.body?.priority) as TaskPriority;
  res.json(await founderReprioritize(String(req.params.id), priority, version, actor));
});

export default router;
