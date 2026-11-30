import { Router, type Request, type Response } from "express";
import { hqAuthRequired } from "../middleware/hqAuth";
import { engineeringApprovalAllowed } from "../hq/auraEngineeringWorkflow";
import {
  approveRegisteredSymbol,
  captureWebsiteEvidence,
  confirmFounderVerifiedNoa,
  getIntellectualPropertyDashboard,
  importFounderOfficialDocument,
  probeOdpConnection,
  probeTsdrConnection,
  publishEvidence,
  recordStatusOverride,
  refreshTsdr,
  revokeRegisteredSymbol,
  upsertDeadline,
} from "../hq/intellectualPropertyEngine";
import { IFCDC_WEBSITE } from "../../shared/ifcdcIntellectualProperty";

const router = Router();

function founderRequired(req: Request, res: Response): boolean {
  const user = req.hqUser;
  if (!user || !engineeringApprovalAllowed(user)) {
    res.status(403).json({ error: "Intellectual Property Center is Founder-exclusive." });
    return false;
  }
  return true;
}

router.use(hqAuthRequired);

router.get("/dashboard", async (req, res) => {
  if (!founderRequired(req, res)) return;
  res.json(await getIntellectualPropertyDashboard());
});

router.post("/tsdr/refresh", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await refreshTsdr({ actorEmail: req.hqUser?.email || null, source: "manual" });
  res.status(connectionTestBlocked(result.message) ? 429 : 200).json({
    ...result,
    dashboard: await getIntellectualPropertyDashboard(),
  });
});

function connectionTestBlocked(message: string): boolean {
  return /in flight|cooldown/i.test(message);
}

router.post("/tsdr/test", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await probeTsdrConnection({ actorEmail: req.hqUser?.email || null, enforceGuards: true });
  res.status(connectionTestBlocked(result.message) ? 429 : 200).json({
    ...result,
    dashboard: await getIntellectualPropertyDashboard(),
  });
});

router.post("/odp/test", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await probeOdpConnection({
    actorEmail: req.hqUser?.email || null,
    source: "connection_test",
    enforceGuards: true,
  });
  res.status(connectionTestBlocked(result.message) ? 429 : 200).json({
    ...result,
    dashboard: await getIntellectualPropertyDashboard(),
  });
});

router.post("/documents/import", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await importFounderOfficialDocument({
    actorEmail: req.hqUser!.email,
    fileName: String(req.body?.fileName ?? ""),
    base64: String(req.body?.base64 ?? ""),
  });
  res.status(result.ok ? 201 : 400).json({ ...result, dashboard: await getIntellectualPropertyDashboard() });
});

router.post("/documents/:id/confirm-noa", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await confirmFounderVerifiedNoa({
    actorEmail: req.hqUser!.email,
    documentId: String(req.params.id || ""),
    confirm: req.body?.confirm === true,
  });
  res.status(result.ok ? 200 : 400).json({ ...result, dashboard: await getIntellectualPropertyDashboard() });
});

router.post("/symbol/approve-registered", async (req, res) => {
  if (!founderRequired(req, res)) return;
  if (req.body?.confirm !== true) {
    return res.status(400).json({ error: "Founder confirmation is required. Serial 99748115 is not a registration number." });
  }
  const result = await approveRegisteredSymbol(req.hqUser!.email);
  res.status(result.ok ? 200 : 400).json({ ...result, dashboard: await getIntellectualPropertyDashboard() });
});

router.post("/symbol/revoke-registered", async (req, res) => {
  if (!founderRequired(req, res)) return;
  await revokeRegisteredSymbol(req.hqUser!.email);
  res.json({ ok: true, dashboard: await getIntellectualPropertyDashboard() });
});

router.post("/status-override", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await recordStatusOverride(req.hqUser!.email, String(req.body?.note ?? ""));
  res.status(result.ok ? 200 : 400).json({ ...result, dashboard: await getIntellectualPropertyDashboard() });
});

router.post("/evidence", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const url = String(req.body?.url ?? "").trim() || IFCDC_WEBSITE;
  const result = await captureWebsiteEvidence({ url, actorEmail: req.hqUser!.email });
  res.status(result.ok ? 201 : 400).json({ ...result, dashboard: await getIntellectualPropertyDashboard() });
});

router.post("/evidence/:id/publish", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await publishEvidence(req.params.id, req.hqUser!.email, req.body?.published !== false);
  res.status(result.ok ? 200 : 400).json({ ...result, dashboard: await getIntellectualPropertyDashboard() });
});

router.post("/deadlines", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const label = String(req.body?.label ?? "").trim();
  if (!label) return res.status(400).json({ error: "Deadline label is required." });
  await upsertDeadline({
    label,
    dueAt: typeof req.body?.dueAt === "string" && req.body.dueAt.trim() ? req.body.dueAt.trim() : null,
    notes: String(req.body?.notes ?? ""),
    actorEmail: req.hqUser!.email,
  });
  res.status(201).json({ ok: true, dashboard: await getIntellectualPropertyDashboard() });
});

export default router;
