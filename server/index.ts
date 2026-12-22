import "dotenv/config";
import express from "express";
import http from "http";
import { assertProductionEnv } from "./config/validateProductionEnv";
import { reportProductionEnvGaps } from "./config/productionEnvReport";
import { registerHealthRoutes } from "./routes/monolith/health.routes";
import { setApplicationReady } from "./bootstrap/applicationState";
import {
  getGrantsOperatorEmail,
  getGrantsOperatorPassword,
  getSuperAdminEmail,
  getSuperAdminPassword,
} from "./config/credentials";

assertProductionEnv();
reportProductionEnvGaps();

const app = express();
const PORT = parseInt(process.env.PORT || "5000", 10);
const isDev = process.env.NODE_ENV !== "production";

if (!isDev) {
  app.set("trust proxy", 1);
} else {
  console.log("DEV MODE ACTIVE");
}

const FOUNDER_EMAIL = getSuperAdminEmail();
// Founder password: FOUNDER_SEED_PASSWORD only. Never fall back to GRANTS_OPERATOR_PASSWORD.
const FOUNDER_SEED_PASSWORD =
  getSuperAdminPassword() || (isDev ? "IFCDC@2026Secure" : "");
const FOUNDER_NAME = process.env.FOUNDER_NAME || "IFCDC Super Admin";
const GRANTS_OPERATOR = {
  email: getGrantsOperatorEmail(),
  // Grants Operator password: GRANTS_OPERATOR_PASSWORD only. Never use FOUNDER_SEED_PASSWORD.
  seedPassword: getGrantsOperatorPassword(),
  name: process.env.GRANTS_OPERATOR_NAME || "IFCDC Grants Operator",
};

// Lightweight middleware + health only — bind PORT before heavy route imports (Render stability).
// Document Center and evidence ingest send base64 PDFs — default 100kb is too small.
app.use("/client-sites", express.json({ limit: "16kb" }));
app.use("/api/client", express.json({ limit: "16kb" }));
app.use("/api/hq/client-projects", express.json({ limit: "16kb" }));
app.use("/api/public/radio", express.json({ limit: "8kb" }));
app.use("/api/public/radio", (error: any, _req: express.Request, res: express.Response, next: express.NextFunction) => { if(error?.type === "entity.too.large") { res.status(413).json({error:"Listener request exceeds 8 KB."}); return; } next(error); });
app.use("/api/public/support", express.json({ limit: "100kb" }));
app.use("/api/public/website", express.json({ limit: "7mb" }));
app.use(
  "/api/hq/webhooks/tradingview/capital-engine",
  express.json({
    limit: "32kb",
    verify: (req, _res, buf) => {
      (req as { rawBody?: string }).rawBody = buf.toString("utf8");
    },
  }),
);
app.use(
  "/api/hq/webhooks/tradingview/capital-engine",
  (error: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (error?.type === "entity.too.large") {
      res.status(413).json({ error: "payload_too_large", liveTrading: { enabled: false, hardBlock: true } });
      return;
    }
    next(error);
  },
);
app.use(
  express.json({
    limit: process.env.JSON_BODY_LIMIT || "55mb",
    verify: (req, _res, buf) => {
      const url = String(req.url || "");
      if (url.includes("/webhooks/tradingview/") || url.includes("/webhooks/capital/experimental-paper")) {
        (req as { rawBody?: string }).rawBody = buf.toString("utf8");
      }
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: process.env.JSON_BODY_LIMIT || "55mb" }));
registerHealthRoutes(app);

declare global {
  namespace Express {
    interface User {
      id: string;
      name?: string;
      email?: string;
      role: string;
      claims?: {
        id: string;
        email?: string;
        first_name?: string;
        last_name?: string;
        profile_image_url?: string;
      };
      access_token?: string;
      refresh_token?: string;
      expires_at?: number;
    }
    interface Request {
      user?: User;
    }
  }
}

process.on("unhandledRejection", (reason) => {
  console.error("IFCDC unhandled rejection (process kept alive):", reason);
});

async function startServer() {
  const server = http.createServer(app);

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(`\nPort ${PORT} is already in use.`);
      console.error(`Stop the existing server: lsof -ti :${PORT} | xargs kill -9`);
      console.error(`Or use a different port: PORT=5002 npm run dev\n`);
      process.exit(1);
    }
    throw err;
  });

  await new Promise<void>((resolve, reject) => {
    server.listen(PORT, "0.0.0.0", () => {
      console.log(`IFCDC HQ bound to port ${PORT} (0.0.0.0) — loading application modules…`);
      resolve();
    });
    server.once("error", reject);
  });

  const { mountApplication, mountDevVite } = await import("./bootstrap/mountApplication");
  await mountApplication(app, { isDev });
  const {startProjectRevenueWorker}=await import("./hq/projectNotifications");
  startProjectRevenueWorker();
  if (isDev) {
    await mountDevVite(app, server);
  }
  setApplicationReady(true);
  console.log("IFCDC HQ application routes mounted");

  const { attachHqRealtimeHub } = await import("./hq/hqRealtimeHub");
  attachHqRealtimeHub(server);

  // Arm the due runner before module init. A hang or throw later in init must
  // not leave the timer unstarted, and a failed import must not be discarded.
  void import("./hq/warehouseScheduler")
    .then(({ startHqScheduler }) => startHqScheduler())
    .catch((err) => console.error("[HQ Scheduler] Failed to start:", err));

  const { initializeHqModules } = await import("./bootstrap/initializeHqModules");
  if (!FOUNDER_SEED_PASSWORD) {
    console.error(
      "FOUNDER_SEED_PASSWORD is required to seed/sync the Founder account (service@ifcdc.org). " +
        "Do not use GRANTS_OPERATOR_PASSWORD for Founder authentication.",
    );
  } else {
    console.log(
      `Credential seed map: Founder=${FOUNDER_EMAIL}←FOUNDER_SEED_PASSWORD; ` +
        `GrantsOperator=${GRANTS_OPERATOR.email}←${GRANTS_OPERATOR.seedPassword ? "GRANTS_OPERATOR_PASSWORD" : "unset"}`,
    );
    void initializeHqModules({
      email: FOUNDER_EMAIL,
      seedPassword: FOUNDER_SEED_PASSWORD,
      name: FOUNDER_NAME,
      grantsOperator: GRANTS_OPERATOR.seedPassword
        ? { email: GRANTS_OPERATOR.email, seedPassword: GRANTS_OPERATOR.seedPassword, name: GRANTS_OPERATOR.name }
        : undefined,
    })
      .then(async () => {
        const { scheduleGrantCenterProductionQa } = await import("./hq/grantCenterProductionQaRunner");
        scheduleGrantCenterProductionQa(PORT);
      })
      .catch((err) => {
        console.error("Failed to initialize IFCDC HQ (API remains up):", err);
      });
  }
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
