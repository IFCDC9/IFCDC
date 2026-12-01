import { Router, type Request, type Response } from "express";
import { hqAuthRequired } from "../middleware/hqAuth";
import { engineeringApprovalAllowed } from "../hq/auraEngineeringWorkflow";
import {
  getNotificationTestCenter,
  listNotificationTestHistory,
  listNotificationTestInbox,
  refreshNotificationTestDelivery,
  runNotificationChannelTest,
  runNotificationTestAll,
  type NotificationTestChannel,
} from "../hq/notificationTestCenterEngine";

const router = Router();
const CHANNELS = new Set<NotificationTestChannel>(["email", "sms", "in_app", "push"]);

function founderRequired(req: Request, res: Response): boolean {
  const user = req.hqUser;
  if (!user || !engineeringApprovalAllowed(user)) {
    res.status(403).json({ error: "Notification Test Center is Founder-exclusive." });
    return false;
  }
  return true;
}

router.get("/notifications/test-center", hqAuthRequired, async (req, res) => {
  if (!founderRequired(req, res)) return;
  res.json(await getNotificationTestCenter());
});

router.get("/notifications/test-history", hqAuthRequired, async (req, res) => {
  if (!founderRequired(req, res)) return;
  res.json(await listNotificationTestHistory());
});

router.get("/notifications/test-inbox", hqAuthRequired, async (req, res) => {
  if (!founderRequired(req, res)) return;
  res.json(await listNotificationTestInbox());
});

router.post("/notifications/test", hqAuthRequired, async (req, res) => {
  if (!founderRequired(req, res)) return;
  const channel = String(req.body?.channel || "").trim() as NotificationTestChannel;
  if (!CHANNELS.has(channel)) {
    return res.status(400).json({ error: "channel must be email, sms, in_app, or push." });
  }
  const result = await runNotificationChannelTest({
    actorEmail: req.hqUser?.email || "unknown",
    channel,
    confirm: req.body?.confirm === true,
    idempotencyKey: typeof req.body?.idempotencyKey === "string" ? req.body.idempotencyKey : null,
  });
  res.json(result);
});

router.post("/notifications/test-all", hqAuthRequired, async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await runNotificationTestAll({
    actorEmail: req.hqUser?.email || "unknown",
    confirm: req.body?.confirm === true,
    idempotencyKey: typeof req.body?.idempotencyKey === "string" ? req.body.idempotencyKey : null,
  });
  res.status(result.rejected ? 400 : 200).json(result);
});

async function refreshStatus(req: Request, res: Response): Promise<void> {
  if (!founderRequired(req, res)) return;
  const result = await refreshNotificationTestDelivery({
    actorEmail: req.hqUser?.email || "unknown",
    deliveryId: String(req.params.id || "").trim(),
  });
  res.status(result.delivery ? 200 : 404).json(result);
}

router.get("/notifications/test/:id/refresh-status", hqAuthRequired, refreshStatus);
router.post("/notifications/test/:id/refresh-status", hqAuthRequired, refreshStatus);

export default router;
