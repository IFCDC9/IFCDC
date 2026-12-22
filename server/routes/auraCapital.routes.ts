/**
 * AURA Capital Intelligence routes.
 * Webhook requires HMAC (X-IFCDC-Capital-Signature sha256). JSON passphrase is not HMAC.
 * Command Center APIs are Founder-only.
 */
import { Router } from "express";
import type { Request, Response } from "express";
import { hqAuthRequired, requireHQModule } from "../middleware/hqAuth";
import { resolveIdentityFromHqUser } from "../hq/auraFounderTrustEngine";
import {
  getCommandCenterSnapshot,
  ingestTradingViewWebhook,
  isCapitalModuleEnabled,
  listCapitalAudit,
  listCapitalLedger,
  listCapitalSignals,
  setEmergencyShutdown,
  CAPITAL_WEBHOOK_PATH,
} from "../hq/auraCapitalIntelligence";
import { createResearchProposal, reviewResearchProposal } from "../hq/auraCapitalPaperIntelligence";
import { ingestExperimentalFounderNotice } from "../hq/auraCapitalWinExperimentalIntel";

const router = Router();

type RawReq = Request & { rawBody?: string | Buffer };

function rawBodyOf(req: RawReq): string | null {
  if (typeof req.rawBody === "string") return req.rawBody;
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody.toString("utf8");
  // Never HMAC-sign re-serialized JSON. Original raw body is required.
  return null;
}

function requireFounder(req: Request, res: Response): boolean {
  const identity = resolveIdentityFromHqUser({
    user: req.hqUser,
    channel: "hq_web",
    sessionKey: req.hqUser?.email || req.hqUser?.id || "hq",
  });
  if (!identity.founderMode && !identity.isFounder) {
    res.status(403).json({ error: "AURA Capital Intelligence requires Founder access." });
    return false;
  }
  return true;
}

/** TradingView / trusted-ingress webhook — HMAC required. ACK within TradingView timeout. */
router.post("/webhooks/tradingview/capital-engine", async (req: Request, res: Response) => {
  try {
    const rawBody = rawBodyOf(req as RawReq);
    if (rawBody == null) {
      res.status(400).json({
        ok: false,
        error: "missing_raw_body",
        liveTrading: { enabled: false, hardBlock: true },
      });
      return;
    }
    const result = await ingestTradingViewWebhook({
      rawBody,
      signatureHeader: req.header("X-IFCDC-Capital-Signature") || req.header("x-ifcdc-capital-signature"),
      tokenHeader: req.header("X-IFCDC-Capital-Token") || req.header("x-ifcdc-capital-token"),
      ingressProofHeader: req.header("X-IFCDC-Capital-Ingress") || req.header("x-ifcdc-capital-ingress"),
      ip: req.ip,
      processAsync: true,
    });
    res.status(result.status).json({
      ok: result.accepted,
      queued: Boolean(result.queued),
      duplicate: Boolean(result.duplicate),
      duplicateKind: result.duplicateKind || null,
      blocked: Boolean(result.blocked),
      error: result.error || null,
      signalId: result.signalId || null,
      paper: result.paper || null,
      liveTrading: result.liveTrading,
      webhook: CAPITAL_WEBHOOK_PATH,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "webhook_failed";
    console.error("AURA Capital webhook error:", message);
    res.status(500).json({ ok: false, error: "webhook_failed", liveTrading: { enabled: false, hardBlock: true } });
  }
});

/** Dell experimental paper notices — HMAC required. Records events only. Does not place orders. */
router.post("/webhooks/capital/experimental-paper", async (req: Request, res: Response) => {
  try {
    const rawBody = rawBodyOf(req as RawReq);
    if (rawBody == null) {
      res.status(400).json({
        ok: false,
        error: "missing_raw_body",
        createsOrders: false,
        liveTrading: { enabled: false, hardBlock: true },
      });
      return;
    }
    const result = await ingestExperimentalFounderNotice({
      rawBody,
      signatureHeader: req.header("X-IFCDC-Capital-Signature") || req.header("x-ifcdc-capital-signature"),
      tokenHeader: req.header("X-IFCDC-Capital-Token") || req.header("x-ifcdc-capital-token"),
      ingressProofHeader: req.header("X-IFCDC-Capital-Ingress") || req.header("x-ifcdc-capital-ingress"),
    });
    res.status(result.status).json({
      ok: result.ok,
      reason: result.reason,
      duplicate: "duplicate" in result ? Boolean(result.duplicate) : false,
      delivery: "delivery" in result ? result.delivery : null,
      createsOrders: false,
      liveTrading: { enabled: false, hardBlock: true },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "experimental_notice_failed";
    res.status(500).json({
      ok: false,
      error: message,
      createsOrders: false,
      liveTrading: { enabled: false, hardBlock: true },
    });
  }
});

router.get("/aura/capital/command-center", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  try {
    const publicBase = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get("host") || "ifcdc.org"}`;
    res.json(await getCommandCenterSnapshot(publicBase));
  } catch (error) {
    const message = error instanceof Error ? error.message : "unavailable";
    res.status(500).json({ error: "AURA Capital command center unavailable", detail: message });
  }
});

router.get("/aura/capital/signals", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  const limit = Number(req.query.limit || 50);
  res.json({ signals: await listCapitalSignals(limit), liveTrading: { enabled: false } });
});

router.get("/aura/capital/ledger", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  const limit = Number(req.query.limit || 50);
  res.json({ ledger: await listCapitalLedger(limit), liveTrading: { enabled: false } });
});

router.get("/aura/capital/audit", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  const limit = Number(req.query.limit || 50);
  res.json({ audit: await listCapitalAudit(limit), liveTrading: { enabled: false } });
});

router.get("/aura/capital/live-readiness", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  const snap = await getCommandCenterSnapshot();
  res.json({
    liveReadiness: (snap as { liveReadiness?: unknown }).liveReadiness || null,
    liveTrading: { enabled: false, hardBlock: true },
  });
});

router.post("/aura/capital/emergency-shutdown", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  if (!isCapitalModuleEnabled()) {
    res.status(503).json({ error: "module_disabled", dashboardReadOnly: true, liveTrading: { enabled: false, hardBlock: true } });
    return;
  }
  const reason = String(req.body?.reason || "Founder emergency shutdown").trim().slice(0, 500);
  const result = await setEmergencyShutdown({
    shutdown: true,
    reason,
    actorEmail: req.hqUser?.email,
  });
  res.json({ ok: true, ...result, liveTrading: { enabled: false, hardBlock: true } });
});

router.post("/aura/capital/resume-paper", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  if (!isCapitalModuleEnabled()) {
    res.status(503).json({ error: "module_disabled", dashboardReadOnly: true, liveTrading: { enabled: false, hardBlock: true } });
    return;
  }
  const reason = String(req.body?.reason || "Founder resumed paper engine").trim().slice(0, 500);
  const result = await setEmergencyShutdown({
    shutdown: false,
    reason,
    actorEmail: req.hqUser?.email,
  });
  res.json({
    ok: true,
    ...result,
    liveTrading: { enabled: false, hardBlock: true },
    note: "Paper engine resumed only. Live trading remains DISABLED.",
  });
});

router.post("/aura/capital/research-proposals", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  if (!isCapitalModuleEnabled()) {
    res.status(503).json({ error: "module_disabled", liveTrading: { enabled: false, hardBlock: true } });
    return;
  }
  const result = await createResearchProposal({
    title: String(req.body?.title || "research proposal"),
    proposal: String(req.body?.proposal || ""),
    actorEmail: req.hqUser?.email,
  });
  res.json({
    ok: true,
    ...result,
    liveTrading: { enabled: false, hardBlock: true },
    note: "Isolated research only. Does not change the active paper strategy.",
  });
});

router.post("/aura/capital/research-proposals/:id/review", hqAuthRequired, requireHQModule("executive"), async (req, res) => {
  if (!requireFounder(req, res)) return;
  if (!isCapitalModuleEnabled()) {
    res.status(503).json({ error: "module_disabled", liveTrading: { enabled: false, hardBlock: true } });
    return;
  }
  const decision = String(req.body?.decision || "").toLowerCase() === "approve" ? "approve" : "reject";
  const result = await reviewResearchProposal({
    id: String(req.params.id || ""),
    decision,
    actorEmail: req.hqUser?.email,
  });
  res.json({
    ...result,
    liveTrading: { enabled: false, hardBlock: true },
    note: "Founder review does not mutate CAPITAL_STRATEGY. Code change still required.",
  });
});

export default router;
