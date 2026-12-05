import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { hqAuthRequired, requireHQModule } from "../middleware/hqAuth";
import {
  isMarketingSeoEnabled,
  isMarketingSeoFounderActor,
  marketingSeoStatusPayload,
} from "../hq/marketingSeoFlag";
import {
  attemptAuthenticatedSync,
  founderSubmitSitemap,
  getMarketingSeoDashboard,
  markAccountRegistered,
  monitoringTick,
  probePublicDiscovery,
  resolveProductKey,
} from "../hq/marketingSeoEngine";
import type { MarketingProvider } from "../../shared/marketingSeoConnection";

const router = Router();

const FOUNDER_PREVIEW_GET = new Set(["/status", "/dashboard"]);

function isFounderPreviewAllowed(req: Request): boolean {
  if (!isMarketingSeoFounderActor(req.hqUser?.role)) return false;
  return req.method === "GET" && FOUNDER_PREVIEW_GET.has(req.path);
}

function requireMarketingEnabled(req: Request, res: Response, next: NextFunction) {
  if (isMarketingSeoEnabled()) return next();
  if (isFounderPreviewAllowed(req)) return next();
  if (isMarketingSeoFounderActor(req.hqUser?.role) && req.method !== "GET") {
    return next();
  }
  return res.status(404).json({
    error: "Not found",
    code: "marketing_seo_disabled",
    flag: "HQ_MARKETING_SEO_ENABLED",
  });
}

function founderRequired(req: Request, res: Response): boolean {
  if (isMarketingSeoFounderActor(req.hqUser?.role)) return true;
  res.status(403).json({ error: "Marketing SEO connect/sync is Founder-exclusive." });
  return false;
}

function providerFromBody(raw: unknown): MarketingProvider | null {
  const v = String(raw || "");
  if (v === "gsc" || v === "ga4" || v === "apple_app_store" || v === "google_play") return v;
  return null;
}

router.get("/status", hqAuthRequired, async (_req, res) => {
  res.json(marketingSeoStatusPayload());
});

router.use(hqAuthRequired, requireHQModule("marketing"), requireMarketingEnabled);

router.get("/dashboard", async (req, res) => {
  const dashboard = await getMarketingSeoDashboard({
    productKey: String(req.query.productKey || "barbers"),
    role: req.hqUser?.role,
  });
  res.json(dashboard);
});

router.post("/connections/register", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const provider = providerFromBody(req.body?.provider);
  if (!provider) return res.status(400).json({ error: "provider must be gsc, ga4, apple_app_store, or google_play" });
  const result = await markAccountRegistered({
    productKey: resolveProductKey(req.body?.productKey),
    provider,
    registered: req.body?.registered !== false,
    actor: req.hqUser?.email || "founder",
  });
  res.status(result.ok ? 200 : 400).json({
    ...result,
    dashboard: await getMarketingSeoDashboard({ productKey: req.body?.productKey, role: req.hqUser?.role }),
  });
});

router.post("/connections/public-discovery", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const provider = providerFromBody(req.body?.provider) ?? "gsc";
  const result = await probePublicDiscovery({
    productKey: resolveProductKey(req.body?.productKey),
    provider,
  });
  res.json({
    ...result,
    dashboard: await getMarketingSeoDashboard({ productKey: req.body?.productKey, role: req.hqUser?.role }),
  });
});

router.post("/connections/sync", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const provider = providerFromBody(req.body?.provider);
  if (provider !== "gsc" && provider !== "ga4") {
    return res.status(400).json({ error: "Authenticated sync is only scaffolded for gsc and ga4" });
  }
  const result = await attemptAuthenticatedSync({
    productKey: resolveProductKey(req.body?.productKey),
    provider,
  });
  res.json({
    ...result,
    dashboard: await getMarketingSeoDashboard({ productKey: req.body?.productKey, role: req.hqUser?.role }),
  });
});

router.post("/sitemaps/submit", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = await founderSubmitSitemap({
    productKey: resolveProductKey(req.body?.productKey),
    loc: String(req.body?.loc || ""),
    actor: req.hqUser?.email || "founder",
    confirm: req.body?.confirm === true,
  });
  res.status(result.ok ? 200 : 400).json({
    ...result,
    dashboard: await getMarketingSeoDashboard({ productKey: req.body?.productKey, role: req.hqUser?.role }),
  });
});

router.post("/monitoring/tick", async (req, res) => {
  if (!founderRequired(req, res)) return;
  const result = monitoringTick(async () => undefined);
  res.json(result);
});

export default router;
