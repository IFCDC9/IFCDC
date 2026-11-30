/**
 * Integrations Hub — enterprise connector registry with env readiness and health probes.
 */
import { getDb } from "../db";
import { pollAllApps } from "./appRegistry";
import { getGrantFeedIntegrationStatus } from "./grantFeedConnectors";
import { ensureIntegrationTables, INTEGRATION_CATALOG } from "./integrationConnectors";
import { openAiConfigStatus, verifyOpenAiConnection } from "../lib/openaiConfig";

export type IntegrationHubStatus =
  | "connected"
  | "configured"
  | "not_configured"
  | "degraded"
  | "coming_soon";

export type IntegrationHubAction = {
  id: string;
  label: string;
  kind: "primary" | "secondary" | "disabled";
  action?: "test" | "configure" | "oauth" | "link" | "sync";
  href?: string;
  reason?: string;
};

export type IntegrationHubDetail = {
  label: string;
  value: string;
  status?: "success" | "warning" | "muted" | "danger";
};

export type IntegrationHubCard = {
  id: string;
  name: string;
  category: string;
  description: string;
  status: IntegrationHubStatus;
  lastChecked: string;
  environmentReadiness: {
    ready: boolean;
    missing: string[];
    configured: string[];
  };
  requiredCredentials: { key: string; label: string; configured: boolean }[];
  health: { healthy: boolean; latencyMs?: number; message: string; lastError?: string | null };
  details?: IntegrationHubDetail[];
  actions: IntegrationHubAction[];
};

const HUB_PROBE_TIMEOUT_MS = 12_000;
const HUB_AGGREGATE_TIMEOUT_MS = 16_000;

function envSet(key: string): boolean {
  return Boolean((process.env[key] || "").trim());
}

function credential(key: string, label: string) {
  return { key, label, configured: envSet(key) };
}

/** Deep link to Render env vars when running on Render (RENDER_SERVICE_ID is auto-injected). */
function renderEnvDashboardUrl(): string {
  const serviceId = process.env.RENDER_SERVICE_ID?.trim();
  return serviceId ? `https://dashboard.render.com/web/${serviceId}/env` : "https://dashboard.render.com";
}

async function probe<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  const started = Date.now();
  try {
    const result = await Promise.race([
      fn(),
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), HUB_PROBE_TIMEOUT_MS)),
    ]);
    const latencyMs = Date.now() - started;
    console.info(`[integrations-hub] ${label} ok (${latencyMs}ms)`);
    void import("./integrationHealthDashboard")
      .then((m) =>
        m.recordIntegrationProbe({
          provider: label,
          ok: true,
          latencyMs,
          message: "ok",
        })
      )
      .catch(() => undefined);
    return result;
  } catch (err) {
    const latencyMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[integrations-hub] ${label} failed (${latencyMs}ms):`, message);
    void import("./integrationHealthDashboard")
      .then((m) =>
        m.recordIntegrationProbe({
          provider: label,
          ok: false,
          latencyMs,
          message,
        })
      )
      .catch(() => undefined);
    return fallback;
  }
}

function statusFromEnv(required: string[], optional: string[] = []): IntegrationHubStatus {
  const missingRequired = required.filter((k) => !envSet(k));
  if (missingRequired.length === 0) return optional.some((k) => envSet(k)) || required.length > 0 ? "connected" : "not_configured";
  if (required.some((k) => envSet(k))) return "degraded";
  return "not_configured";
}

/** Enterprise hub states: Connected · Degraded · Not Configured */
function normalizeHubStatus(status: IntegrationHubStatus, healthy: boolean): IntegrationHubStatus {
  if (status === "coming_soon") return "not_configured";
  if (status === "configured") return healthy ? "connected" : "degraded";
  return status;
}

async function buildGrantsGovCard(feed: Awaited<ReturnType<typeof getGrantFeedIntegrationStatus>>): Promise<IntegrationHubCard> {
  const {
    probeGrantsGovApi,
    buildGrantsGovDetails,
    resolveGrantsGovHubStatus,
  } = await import("./grantsGovIntegrationEngine");

  const feedStatus = feed.grantsGov;
  const now = new Date().toISOString();

  const ggProbe = await probe("grants_gov", () => probeGrantsGovApi(), {
    healthy: false,
    apiReachable: false,
    recordCount: 0,
    latencyMs: 0,
    message: "Grants.gov probe timed out",
    source: "none" as const,
  });

  const rawStatus = resolveGrantsGovHubStatus(ggProbe, feedStatus?.status === "connected");
  const status = normalizeHubStatus(rawStatus, ggProbe.healthy);
  const details = await buildGrantsGovDetails(ggProbe, feedStatus);

  return {
    id: "grants_gov",
    name: "Grants.gov",
    category: "Federal Grants",
    description: "Live federal opportunities via public Applicant API (search2) — no API key required",
    status,
    lastChecked: feedStatus?.lastSync ?? now,
    environmentReadiness: {
      ready: ggProbe.apiReachable,
      missing: [],
      configured: ggProbe.apiReachable ? ["Public Search2 API"] : [],
    },
    requiredCredentials: [
      {
        key: "PUBLIC_SEARCH2",
        label: "Public Applicant API (no key required)",
        configured: true,
      },
    ],
    health: {
      healthy: status === "connected",
      latencyMs: ggProbe.latencyMs,
      message: ggProbe.message,
    },
    details,
    actions: [
      { id: "open-grants", label: "Open Grant Center", kind: "primary", action: "link", href: "/hq/grants" },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      {
        id: "docs",
        label: "API Guide",
        kind: "secondary",
        action: "link",
        href: "https://grants.gov/api/api-guide",
      },
      {
        id: "sync",
        label: "Sync Feed",
        kind: "secondary",
        action: "link",
        href: "/hq/grants",
        reason: "Grant Center → Overview → Sync feeds",
      },
    ],
  };
}

async function buildSamGovCard(feed: Awaited<ReturnType<typeof getGrantFeedIntegrationStatus>>): Promise<IntegrationHubCard> {
  const required = ["SAM_GOV_API_KEY", "SAM_GOV_UEI"];
  const feedStatus = feed.samGov;
  const now = new Date().toISOString();
  const { probeSamGovEntityLive } = await import("./grantFeedConnectors");

  const missing = required.filter((k) => !envSet(k));
  let live: Awaited<ReturnType<typeof probeSamGovEntityLive>> | null = null;
  if (!missing.length) {
    // Never live-call GSA on hub GET / startup cache warm — Test Connection only.
    const { getLastSamProbe, skippedSamProbeResult } = await import("./samGovProbePolicy");
    live = skippedSamProbeResult(getLastSamProbe());
  }

  const liveOk = Boolean(live?.ok);
  const { hubSamCacheFields, samHubStatusFromLive } = await import("./samGovProbePolicy");
  const mapped = samHubStatusFromLive(live, required.every((k) => envSet(k)));
  const status = mapped === "not_configured" ? statusFromEnv(required) : mapped;
  const cache = hubSamCacheFields(live);
  const healthMessage = missing.length
    ? `Missing: ${missing.join(", ")}`
    : live?.message || feedStatus?.note || "SAM.gov";

  return {
    id: "sam_gov",
    name: "SAM.gov",
    category: "Federal Grants",
    description: "System for Award Management entity verification and federal compliance",
    status,
    lastChecked: now,
    environmentReadiness: {
      ready: required.every((k) => envSet(k)),
      missing: required.filter((k) => !envSet(k)),
      configured: required.filter((k) => envSet(k)),
    },
    requiredCredentials: required.map((k) => credential(k, k.replace(/_/g, " "))),
    health: {
      healthy: liveOk,
      latencyMs: live?.latencyMs,
      message: healthMessage,
      lastError: cache.lastError,
    },
    details: [
      { label: "UEI", value: process.env.SAM_GOV_UEI || process.env.IFCDC_SAM_UEI || "Not set" },
      { label: "API key", value: envSet("SAM_GOV_API_KEY") ? "Set" : "Missing" },
      { label: "Last feed sync", value: feedStatus?.lastSync || feedStatus?.note || "—" },
      { label: "Connected", value: cache.connected ? "yes" : "no" },
      ...(cache.lastError ? [{ label: "Last error", value: cache.lastError }] : []),
      ...(live?.legalBusinessName ? [{ label: "Legal name", value: live.legalBusinessName }] : []),
      ...(live?.httpStatus ? [{ label: "HTTP", value: String(live.httpStatus) }] : []),
    ],
    actions: [
      { id: "open-grants", label: "Open Grant Center", kind: "primary", action: "link", href: "/hq/grants" },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      {
        id: "configure",
        label: required.every((k) => envSet(k)) ? "Configured on Render" : "Not configured",
        kind: required.every((k) => envSet(k)) ? "secondary" : "disabled",
        action: "configure",
        reason: "Set SAM_GOV_API_KEY and SAM_GOV_UEI on Render",
      },
    ],
  };
}

async function buildUsptoOdpCard(): Promise<IntegrationHubCard> {
  const { usptoOdpHubCardStatus, getIntellectualPropertyDashboard } = await import("./intellectualPropertyEngine");
  type OdpClass = import("../../shared/ifcdcIntellectualProperty").OdpProbeClassification;
  let classification: OdpClass | null = null;
  let authLabel = "unverified";
  let serialLabel = "unverified";
  let requestIdentifier: string | null = null;
  let httpStatus: number | null = null;
  try {
    const dash = await getIntellectualPropertyDashboard();
    const raw = dash.odp?.classification;
    classification = raw ? (raw as OdpClass) : null;
    authLabel = dash.odp?.authProbe?.label || "unverified";
    serialLabel = dash.odp?.serialProbe?.label || "unverified";
    requestIdentifier = dash.odp?.authProbe?.requestIdentifier ?? dash.odp?.serialProbe?.requestIdentifier ?? null;
    httpStatus = dash.odp?.authProbe?.httpStatus ?? dash.odp?.serialProbe?.httpStatus ?? null;
  } catch {
    classification = null;
  }
  const hub = usptoOdpHubCardStatus(classification);
  const now = new Date().toISOString();
  return {
    id: "uspto_odp",
    name: "USPTO ODP Trademark Decisions",
    category: "Intellectual Property",
    description:
      "Read-only Open Data Portal Trademark Decisions and Proceedings (api.uspto.gov, X-API-KEY). Separate from TSDR. Hub GET does not auto-probe. Test runs a documented 1-record auth search, not an IFCDC serial query.",
    status: hub.status,
    lastChecked: now,
    environmentReadiness: {
      ready: envSet("USPTO_ODP_API_KEY"),
      missing: envSet("USPTO_ODP_API_KEY") ? [] : ["USPTO_ODP_API_KEY"],
      configured: envSet("USPTO_ODP_API_KEY") ? ["USPTO_ODP_API_KEY"] : [],
    },
    requiredCredentials: [credential("USPTO_ODP_API_KEY", "USPTO ODP API key")],
    health: {
      healthy: hub.healthy,
      message: hub.message,
    },
    details: [
      { label: "Auth probe", value: authLabel },
      { label: "Serial 99748115", value: serialLabel },
      { label: "Last HTTP", value: httpStatus != null ? String(httpStatus) : "none" },
      { label: "requestIdentifier", value: requestIdentifier || "none (sanitized last probe)" },
      { label: "Host", value: "api.uspto.gov (not tsdrapi.uspto.gov)" },
    ],
    actions: [
      { id: "open-ip", label: "Open IP Center", kind: "primary", action: "link", href: "/hq/intellectual-property" },
      { id: "test", label: "Test ODP auth", kind: "secondary", action: "test" },
    ],
  };
}

async function buildUsptoTsdrCard(): Promise<IntegrationHubCard> {
  const { usptoHubCardStatus, getIntellectualPropertyDashboard } = await import("./intellectualPropertyEngine");
  const hub = usptoHubCardStatus();
  let lastLive: string | null = null;
  let connectivity = "unverified";
  try {
    const dash = await getIntellectualPropertyDashboard();
    lastLive = dash.tsdr.lastLiveReadAt;
    connectivity = dash.tsdr.connectivity;
  } catch {
    connectivity = "unverified";
  }
  const now = new Date().toISOString();
  return {
    id: "uspto_tsdr",
    name: "USPTO TSDR",
    category: "Intellectual Property",
    description: "Read-only Trademark Status and Document Retrieval (casestatus). Never Connected without a live GET. Failures stay unverified.",
    status: hub.status,
    lastChecked: now,
    environmentReadiness: {
      ready: envSet("USPTO_TSDR_API_KEY"),
      missing: envSet("USPTO_TSDR_API_KEY") ? [] : ["USPTO_TSDR_API_KEY"],
      configured: envSet("USPTO_TSDR_API_KEY") ? ["USPTO_TSDR_API_KEY"] : [],
    },
    requiredCredentials: [credential("USPTO_TSDR_API_KEY", "USPTO TSDR API key")],
    health: {
      healthy: false,
      message: connectivity === "live_read"
        ? `Last TSDR probe was a live read at ${lastLive}. Hub does not auto-probe. Cached payloads are not Connected.`
        : hub.message,
    },
    details: [
      { label: "Connectivity", value: connectivity },
      { label: "Serial", value: "99748115 (application serial, not a registration number)" },
      { label: "Class", value: "041" },
      { label: "Last live read", value: lastLive || "never" },
      { label: "Connected", value: "no" },
    ],
    actions: [
      { id: "open-ip", label: "Open IP Center", kind: "primary", action: "link", href: "/hq/intellectual-property" },
      {
        id: "test",
        label: "Test Connection",
        kind: "secondary",
        action: "test",
        reason: "Hub Test does not call TSDR (throttling). Founder refresh is on the IP Center.",
      },
    ],
  };
}

async function buildPayPalCard(): Promise<IntegrationHubCard> {
  const {
    probePayPalApi,
    buildPayPalDetails,
    resolvePayPalHubStatus,
    getPayPalEnvStatus,
    countPayPalFundingEvents,
  } = await import("./paypalIntegrationEngine");

  const envStatus = getPayPalEnvStatus();
  const now = new Date().toISOString();

  const ppProbe = await probe("paypal", () => probePayPalApi(), {
    healthy: false,
    authenticated: false,
    orderCreationOk: false,
    latencyMs: 0,
    message: "PayPal probe timed out",
    environment: "sandbox" as const,
    webhookEndpoint: "",
  });

  const paypalEvents = await countPayPalFundingEvents().catch(() => 0);
  const rawStatus = resolvePayPalHubStatus(ppProbe, envStatus.ready);
  const status = normalizeHubStatus(rawStatus, ppProbe.healthy);
  const details = buildPayPalDetails(ppProbe, envStatus, paypalEvents);

  return {
    id: "paypal",
    name: "PayPal",
    category: "Payments",
    description: "Donations and payment processing via PayPal REST API",
    status,
    lastChecked: now,
    environmentReadiness: {
      ready: envStatus.ready,
      missing: [
        !envStatus.clientIdConfigured ? "PAYPAL_CLIENT_ID" : null,
        !envStatus.clientSecretConfigured ? "PAYPAL_CLIENT_SECRET" : null,
      ].filter(Boolean) as string[],
      configured: [
        ...(envStatus.clientIdConfigured ? ["PAYPAL_CLIENT_ID"] : []),
        ...(envStatus.clientSecretConfigured ? ["PAYPAL_CLIENT_SECRET"] : []),
        ...(envStatus.envConfigured ? ["PAYPAL_ENV"] : []),
      ],
    },
    requiredCredentials: [
      credential("PAYPAL_CLIENT_ID", "PayPal Client ID"),
      credential("PAYPAL_CLIENT_SECRET", "PayPal Client Secret"),
      {
        key: "PAYPAL_ENV",
        label: `PAYPAL_ENV (${envStatus.environment})`,
        configured: envStatus.envConfigured,
      },
    ],
    health: {
      healthy: status === "connected",
      latencyMs: ppProbe.latencyMs,
      message: ppProbe.message,
    },
    details,
    actions: [
      { id: "test", label: "Test Connection", kind: "primary", action: "test" },
      {
        id: "payments",
        label: "Payments dashboard",
        kind: "secondary",
        action: "link",
        href: "/hq/finance?tab=payments",
      },
      {
        id: "configure",
        label: envStatus.ready ? "Configured" : "Configure",
        kind: "secondary",
        action: "configure",
        reason: envStatus.ready ? "PayPal credentials detected on Render" : "Set PayPal credentials on Render",
      },
      {
        id: "render-env",
        label: "Open Render Environment",
        kind: "secondary",
        action: "link",
        href: renderEnvDashboardUrl(),
      },
    ],
  };
}

async function buildResendCard(): Promise<IntegrationHubCard> {
  const required = ["RESEND_API_KEY"];
  const optional = ["RESEND_FROM_EMAIL", "EMAIL_FROM", "SMTP_FROM"];
  const now = new Date().toISOString();
  const apiKeySet =
    envSet("RESEND_API_KEY") || envSet("EMAIL_API_KEY") || envSet("SMTP_API_KEY");
  const fromSet =
    envSet("RESEND_FROM_EMAIL") || envSet("EMAIL_FROM") || envSet("SMTP_FROM");
  const from =
    process.env.RESEND_FROM_EMAIL
    || process.env.EMAIL_FROM
    || process.env.SMTP_FROM
    || "IFCDC Headquarters <service@ifcdc.org>";

  let domainSetup: Awaited<ReturnType<typeof import("./resendDomainEngine").getResendDomainSetupState>> | null = null;
  if (apiKeySet) {
    try {
      const { getResendDomainSetupState } = await import("./resendDomainEngine");
      domainSetup = await getResendDomainSetupState("ifcdc.org");
    } catch {
      domainSetup = null;
    }
  }

  const health = await probe("resend", async () => {
    if (!apiKeySet) return { healthy: false, message: "RESEND_API_KEY not set", latencyMs: 0 };
    const started = Date.now();
    const { probeResendSender } = await import("../lib/notifications");
    const live = await probeResendSender();
    const verified = Boolean(domainSetup?.verified);
    const noFallback = Boolean(domainSetup && !domainSetup.usedFallback);
    const fullyConnected = live.ok && verified && noFallback;
    return {
      healthy: fullyConnected,
      latencyMs: Date.now() - started,
      message: fullyConnected
        ? `Connected · sender domain verified · ${live.from}`
        : domainSetup?.verified && domainSetup.usedFallback
          ? `Domain verified but fallback still active — confirm RESEND_FROM_EMAIL=service@ifcdc.org`
          : domainSetup && !domainSetup.verified
            ? `ifcdc.org registered but DNS pending (${domainSetup.status || "unverified"}) — publish SPF/DKIM at GoDaddy`
            : live.error || "Resend sender domain not verified",
    };
  }, { healthy: false, message: "Health probe timed out", latencyMs: 0 });

  const rawStatus = health.healthy
    ? "connected"
    : apiKeySet
      ? "degraded"
      : statusFromEnv(required, optional);
  const status = normalizeHubStatus(rawStatus, health.healthy);
  const envComplete = apiKeySet && fromSet && Boolean(domainSetup?.verified) && !domainSetup?.usedFallback;

  return {
    id: "resend",
    name: "Email (Resend)",
    category: "Communications",
    description: "Transactional email for AURA Founder OTP, Communications Center, and HQ notifications",
    status,
    lastChecked: now,
    environmentReadiness: {
      ready: envComplete,
      missing: [
        ...required.filter((k) => !envSet(k)),
        ...(!fromSet ? ["RESEND_FROM_EMAIL"] : []),
        ...(!domainSetup?.verified ? ["RESEND_DOMAIN_DNS"] : []),
      ],
      configured: [
        ...[...required, ...optional].filter((k) => envSet(k)),
        ...(domainSetup?.verified ? ["RESEND_DOMAIN_VERIFIED"] : []),
      ],
    },
    requiredCredentials: [
      credential("RESEND_API_KEY", "Resend API key"),
      credential("RESEND_FROM_EMAIL", "From email address (or EMAIL_FROM / SMTP_FROM)"),
    ],
    health: {
      healthy: status === "connected",
      latencyMs: health.latencyMs,
      message: health.message,
    },
    details: [
      { label: "From (configured)", value: domainSetup?.fromConfigured || from, status: fromSet ? "success" : "warning" },
      { label: "From (effective)", value: domainSetup?.fromEffective || from, status: domainSetup?.usedFallback ? "warning" : "success" },
      { label: "API key", value: apiKeySet ? "Configured" : "Missing", status: apiKeySet ? "success" : "danger" },
      {
        label: "Sender domain",
        value: domainSetup
          ? `${domainSetup.targetDomain} · ${domainSetup.verified ? "verified" : domainSetup.status || "pending"}`
          : "Unknown",
        status: domainSetup?.verified ? "success" : "warning",
      },
      {
        label: "SPF / DKIM",
        value: domainSetup?.verified ? "Validated in Resend" : "Awaiting GoDaddy DNS + Resend verify",
        status: domainSetup?.verified ? "success" : "warning",
      },
      {
        label: "Fallback",
        value: domainSetup?.usedFallback ? "Active (barbers domain)" : "Off",
        status: domainSetup?.usedFallback ? "warning" : "success",
      },
      {
        label: "Environment",
        value: envComplete ? "Complete" : "Incomplete",
        status: envComplete ? "success" : "warning",
      },
    ],
    actions: [
      { id: "comms", label: "Open Communications", kind: "primary", action: "link", href: "/hq/communications" },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      {
        id: "configure",
        label: domainSetup?.verified ? "Domain verified" : "DNS / Configure",
        kind: "secondary",
        action: "configure",
        reason: domainSetup?.guidance?.[0] || "Verify ifcdc.org in Resend and set RESEND_FROM_EMAIL",
      },
    ],
  };
}

async function buildOpenAiCard(): Promise<IntegrationHubCard> {
  const keys = ["AURA_OPENAI_API_KEY", "OPENAI_API_KEY", "AI_INTEGRATIONS_OPENAI_API_KEY"];
  const status = openAiConfigStatus();
  const configured = keys.filter((k) => envSet(k));
  const now = new Date().toISOString();
  const health = await probe("openai_aura", async () => {
    if (!status.configured) {
      return { healthy: false, message: "No valid OpenAI API key — set AURA_OPENAI_API_KEY on Render" };
    }
    const live = await verifyOpenAiConnection();
    return {
      healthy: live.ok,
      message: live.message,
    };
  }, { healthy: false, message: "Health probe timed out" });

  return {
    id: "openai_aura",
    name: "OpenAI / AURA",
    category: "AI Intelligence",
    description: `Grant Writer, Executive Chat, Voice — ${status.source} (${status.keyPrefix}, ${status.keyLength} chars${status.keyIntegrityOk ? "" : ", ⚠ possible truncation"})`,
    status: normalizeHubStatus(
      health.healthy ? "connected" : status.configured ? "degraded" : "not_configured",
      health.healthy
    ),
    lastChecked: now,
    environmentReadiness: {
      ready: status.configured,
      missing: status.configured ? [] : ["AURA_OPENAI_API_KEY"],
      configured: [
        ...configured,
        ...(status.integrationsBaseSet ? ["AI_INTEGRATIONS_OPENAI_BASE_URL"] : []),
      ],
    },
    requiredCredentials: [
      ...keys.map((k) => credential(k, k.replace(/_/g, " "))),
      {
        key: "AI_INTEGRATIONS_OPENAI_BASE_URL",
        label: "Integrations base URL (legacy — remove if using production OPENAI_API_KEY)",
        configured: status.integrationsBaseSet,
      },
    ],
    health,
    actions: [
      { id: "aura", label: "Open AURA", kind: "primary", action: "link", href: "/hq/aura" },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      {
        id: "configure",
        label: status.configured ? `Active: ${status.source}` : "Not configured",
        kind: status.configured ? "secondary" : "disabled",
        action: "configure",
        reason: "Set AURA_OPENAI_API_KEY on Render — remove stale AI_INTEGRATIONS_OPENAI_BASE_URL if 401 persists",
      },
    ],
  };
}

async function buildRenderCard(): Promise<IntegrationHubCard> {
  const keys = ["RENDER_GIT_COMMIT", "PUBLIC_BASE_URL"];
  const onRender = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID);
  const commit = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null;
  const now = new Date().toISOString();
  const health = await probe("render", async () => {
    if (onRender && commit) {
      return { healthy: true, message: `Deployed on Render · commit ${commit}` };
    }
    if (envSet("PUBLIC_BASE_URL")) {
      return { healthy: true, message: `Public URL ${process.env.PUBLIC_BASE_URL}` };
    }
    return { healthy: false, message: "Render deployment metadata not detected" };
  }, { healthy: false, message: "Health probe timed out" });

  return {
    id: "render",
    name: "Render",
    category: "Infrastructure",
    description: "IFCDC HQ production hosting and deploy pipeline",
    status: health.healthy ? "connected" : onRender ? "degraded" : "not_configured",
    lastChecked: now,
    environmentReadiness: {
      ready: onRender || envSet("PUBLIC_BASE_URL"),
      missing: onRender ? [] : keys.filter((k) => !envSet(k)),
      configured: [...keys.filter((k) => envSet(k)), ...(onRender ? ["RENDER"] : [])],
    },
    requiredCredentials: [
      { key: "RENDER", label: "Render runtime", configured: onRender },
      { key: "RENDER_GIT_COMMIT", label: "Deploy commit", configured: Boolean(commit) },
      credential("PUBLIC_BASE_URL", "Public base URL"),
    ],
    health,
    actions: [
      {
        id: "health",
        label: "View /api/health",
        kind: "primary",
        action: "link",
        href: "/api/health",
      },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      {
        id: "deploy",
        label: "Deploy via GitHub",
        kind: "secondary",
        action: "link",
        href: "https://dashboard.render.com",
      },
    ],
  };
}

async function buildGitHubCard(): Promise<IntegrationHubCard> {
  const {
    fetchGitHubIntegrationSnapshot,
    buildGitHubDetails,
    resolveGitHubHubStatus,
  } = await import("./githubIntegrationEngine");

  const required = ["GITHUB_TOKEN"];
  const now = new Date().toISOString();
  const tokenConfigured = envSet("GITHUB_TOKEN");

  const snapshot = await probe(
    "github",
    () => fetchGitHubIntegrationSnapshot(),
    {
      repository: "IFCDC9/IFCDC",
      branch: "main",
      latestCommit: null,
      latestCommitFull: null,
      latestCommitAt: null,
      lastPushAt: null,
      repositoryHealth: "unavailable" as const,
      deploymentStatus: "unknown" as const,
      liveCommit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null,
      defaultBranch: null,
      archived: false,
      apiReachable: false,
      message: "GitHub probe timed out",
    }
  );

  const status = resolveGitHubHubStatus(snapshot, tokenConfigured);
  const healthy =
    status === "connected" &&
    snapshot.repositoryHealth === "healthy" &&
    snapshot.apiReachable;

  return {
    id: "github",
    name: "GitHub",
    category: "Infrastructure",
    description: "Source control and CI/CD for IFCDC Headquarters (IFCDC9/IFCDC)",
    status,
    lastChecked: now,
    environmentReadiness: {
      ready: tokenConfigured,
      missing: required.filter((k) => !envSet(k)),
      configured: required.filter((k) => envSet(k)),
    },
    requiredCredentials: required.map((k) => credential(k, "GitHub personal access token")),
    health: {
      healthy,
      latencyMs: snapshot.latencyMs,
      message: snapshot.message,
    },
    details: buildGitHubDetails(snapshot),
    actions: [
      {
        id: "repo",
        label: "Open Repository",
        kind: "primary",
        action: "link",
        href: `https://github.com/${snapshot.repository}`,
      },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      {
        id: "verify",
        label: "Verify Deploy",
        kind: "secondary",
        action: "link",
        href: "/api/health",
        reason: "Compare live Render commit with GitHub main",
      },
      {
        id: "configure",
        label: tokenConfigured ? "Configured" : "Configure",
        kind: tokenConfigured ? "secondary" : "secondary",
        action: "configure",
        reason: tokenConfigured ? "GITHUB_TOKEN detected on Render" : "Add GITHUB_TOKEN in Render → Environment",
      },
      {
        id: "render-env",
        label: "Open Render Environment",
        kind: "secondary",
        action: "link",
        href: renderEnvDashboardUrl(),
      },
    ],
  };
}

async function buildPostgresCard(): Promise<IntegrationHubCard> {
  const keys = ["DATABASE_URL"];
  const now = new Date().toISOString();
  const health = await probe("postgres", async () => {
    if (!envSet("DATABASE_URL")) {
      return { healthy: false, message: "DATABASE_URL not set — HQ using SQLite fallback" };
    }
    const started = Date.now();
    const db = await getDb();
    await db.get("SELECT 1 as ok");
    const url = process.env.DATABASE_URL ?? "";
    const isSupabase = /supabase/i.test(url);
    return {
      healthy: true,
      latencyMs: Date.now() - started,
      message: isSupabase ? "Supabase/Postgres connected" : "Postgres DATABASE_URL connected",
    };
  }, { healthy: false, message: "Database probe timed out" });

  return {
    id: "postgres",
    name: "Supabase / Postgres",
    category: "Database",
    description: "Primary relational store (Postgres/Supabase) with SQLite runtime fallback",
    status: health.healthy ? "connected" : envSet("DATABASE_URL") ? "degraded" : "not_configured",
    lastChecked: now,
    environmentReadiness: {
      ready: health.healthy,
      missing: keys.filter((k) => !envSet(k)),
      configured: keys.filter((k) => envSet(k)),
    },
    requiredCredentials: [credential("DATABASE_URL", "Postgres connection string")],
    health,
    actions: [
      { id: "test", label: "Test Connection", kind: "primary", action: "test" },
      {
        id: "configure",
        label: envSet("DATABASE_URL") ? "Configured on Render" : "SQLite fallback active",
        kind: "secondary",
        action: "configure",
        reason: envSet("DATABASE_URL") ? undefined : "Set DATABASE_URL for Postgres/Supabase",
      },
    ],
  };
}

async function buildTwilioCard(): Promise<IntegrationHubCard> {
  const {
    probeTwilioApi,
    buildTwilioDetails,
    resolveTwilioHubStatus,
    getTwilioEnvStatus,
    countTwilioCommunicationEvents,
    getLastTwilioEventAt,
    getLastTwilioSuccessfulTestAt,
    IFCDC_HQ_PHONE_E164,
  } = await import("./twilioIntegrationEngine");

  const envStatus = getTwilioEnvStatus();
  const now = new Date().toISOString();

  const twProbe = await probe("twilio", () => probeTwilioApi(), {
    healthy: false,
    accountStatus: null,
    accountFriendlyName: null,
    phone: {
      found: false,
      phoneNumber: IFCDC_HQ_PHONE_E164,
      friendlyName: null,
      voiceCapable: false,
      smsCapable: false,
      status: null,
      voiceWebhook: null,
      smsWebhook: null,
    },
    auraReady: envStatus.auraConfigured,
    latencyMs: 0,
    message: "Twilio probe timed out",
    webhookUrls: { incomingVoice: "", voiceRespond: "", voiceStatus: "", incomingSms: "", smsStatus: "", legacyVoice: "", legacySms: "", reminderVoice: "", reminderStatus: "" },
  });

  const eventCount = await countTwilioCommunicationEvents().catch(() => 0);
  const lastEventAt = await getLastTwilioEventAt().catch(() => null);
  const lastTestAt = getLastTwilioSuccessfulTestAt();
  const rawStatus = resolveTwilioHubStatus(twProbe, envStatus.ready);
  const status = normalizeHubStatus(rawStatus, twProbe.healthy);
  const details = buildTwilioDetails(twProbe, envStatus, eventCount, lastEventAt, lastTestAt);

  const requiredKeys = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "AURA_OPENAI_API_KEY"];
  const optionalKeys = [
    "TWILIO_PHONE_NUMBER",
    "HQ_PHONE_NUMBER",
    "TWILIO_SMS_FROM",
    "TWILIO_VOICE_FROM",
    "TWILIO_FROM_NUMBER",
    "TWILIO_MESSAGING_SERVICE_SID",
    "PUBLIC_IFCDC_PHONE",
    "FOUNDER_TRUSTED_PHONES",
    "FOUNDER_PHONE",
    "AURA_FOUNDER_PHONES",
  ];

  return {
    id: "twilio",
    name: "Twilio (AURA Voice + SMS)",
    category: "Communications",
    description: "IFCDC HQ phone line +1 (331) 316-8167 — AURA voice assistant and SMS",
    status,
    lastChecked: now,
    environmentReadiness: {
      ready: envStatus.ready,
      missing: [
        !envStatus.accountSidConfigured ? "TWILIO_ACCOUNT_SID" : null,
        !envStatus.authTokenConfigured ? "TWILIO_AUTH_TOKEN" : null,
        !envStatus.phoneNumberConfigured ? "TWILIO_PHONE_NUMBER" : null,
        !envStatus.auraConfigured ? "AURA_OPENAI_API_KEY" : null,
      ].filter(Boolean) as string[],
      configured: [
        ...(envStatus.accountSidConfigured ? ["TWILIO_ACCOUNT_SID"] : []),
        ...(envStatus.authTokenConfigured ? ["TWILIO_AUTH_TOKEN"] : []),
        ...(envStatus.phoneNumberConfigured ? ["TWILIO_PHONE_NUMBER"] : []),
        ...(envStatus.messagingServiceConfigured ? ["TWILIO_MESSAGING_SERVICE_SID"] : []),
        ...(envStatus.auraConfigured ? ["AURA_OPENAI_API_KEY"] : []),
      ],
    },
    requiredCredentials: [
      credential("TWILIO_ACCOUNT_SID", "Twilio Account SID"),
      credential("TWILIO_AUTH_TOKEN", "Twilio Auth Token"),
      {
        key: "TWILIO_PHONE_NUMBER",
        label: `HQ line (${envStatus.phoneNumber ?? IFCDC_HQ_PHONE_E164})`,
        configured: envStatus.phoneNumberConfigured,
      },
      {
        key: "AURA_OPENAI_API_KEY",
        label: "OpenAI (AURA voice AI)",
        configured: envStatus.auraConfigured,
      },
      credential("TWILIO_MESSAGING_SERVICE_SID", "Messaging Service SID (optional)"),
    ],
    health: {
      healthy: status === "connected",
      latencyMs: twProbe.latencyMs,
      message: twProbe.message,
    },
    details,
    actions: [
      { id: "test", label: "Test Connection", kind: "primary", action: "test" },
      {
        id: "aura",
        label: "Open AURA",
        kind: "secondary",
        action: "link",
        href: "/hq/aura",
      },
      {
        id: "outreach",
        label: "Outreach tasks",
        kind: "secondary",
        action: "link",
        href: "/api/outreach-tasks?status=OPEN",
      },
      {
        id: "configure",
        label: envStatus.ready ? "Configured" : "Configure",
        kind: "secondary",
        action: "configure",
        reason: envStatus.ready
          ? "Twilio + AURA credentials detected on Render"
          : "Set Twilio credentials and AURA_OPENAI_API_KEY on Render",
      },
      {
        id: "render-env",
        label: "Open Render Environment",
        kind: "secondary",
        action: "link",
        href: renderEnvDashboardUrl(),
      },
    ],
  };
}

async function buildWebsiteAppsCard(): Promise<IntegrationHubCard> {
  const now = new Date().toISOString();
  const health = await probe("website_apps", async () => {
    const started = Date.now();
    const apps = await pollAllApps();
    const healthy = apps.filter((a) => a.healthy).length;
    const total = apps.length;
    return {
      healthy: healthy > 0,
      latencyMs: Date.now() - started,
      message: `${healthy}/${total} division apps responding to health polls`,
    };
  }, { healthy: false, latencyMs: 0, message: "App health poll timed out" });

  const appEnvKeys = [
    "HQ_BARBERS_HEALTH_URL",
    "HQ_MUSIC_HEALTH_URL",
    "HQ_TAPIS_HEALTH_URL",
    "HQ_INCLUSIVE_HEALTH_URL",
  ];

  return {
    id: "website_apps",
    name: "Website & App Services",
    category: "Software Division",
    description: "Production health monitoring for IFCDC division apps",
    status: health.healthy ? "connected" : "degraded",
    lastChecked: now,
    environmentReadiness: {
      ready: appEnvKeys.some((k) => envSet(k)),
      missing: appEnvKeys.filter((k) => !envSet(k)),
      configured: appEnvKeys.filter((k) => envSet(k)),
    },
    requiredCredentials: appEnvKeys.map((k) => credential(k, k.replace(/^HQ_/, "").replace(/_/g, " "))),
    health,
    actions: [
      { id: "software", label: "Open Software Division", kind: "primary", action: "link", href: "/hq/software" },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      {
        id: "configure",
        label: "Configure health URLs",
        kind: "secondary",
        action: "configure",
        reason: "Set HQ_*_HEALTH_URL variables on Render for each deployed app",
      },
    ],
  };
}

async function buildQuickBooksCard(): Promise<IntegrationHubCard> {
  const { getQuickBooksSyncSummary, isQuickBooksConfigured } = await import("./quickbooksOAuth");
  const summary = await getQuickBooksSyncSummary().catch(() => ({
    connection: { connected: false, lastSyncAt: null as string | null },
  }));
  const now = new Date().toISOString();
  const oauthReady = isQuickBooksConfigured();
  const connected = summary.connection.connected;

  return {
    id: "quickbooks",
    name: "QuickBooks",
    category: "Accounting",
    description: "OAuth sync for expenses, invoices, and Financial Center",
    status: connected ? "connected" : oauthReady ? "configured" : "not_configured",
    lastChecked: summary.connection.lastSyncAt ?? now,
    environmentReadiness: {
      ready: oauthReady,
      missing: ["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET"].filter((k) => !envSet(k)),
      configured: ["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET"].filter((k) => envSet(k)),
    },
    requiredCredentials: [
      credential("QUICKBOOKS_CLIENT_ID", "QuickBooks Client ID"),
      credential("QUICKBOOKS_CLIENT_SECRET", "QuickBooks Client Secret"),
    ],
    health: {
      healthy: connected,
      message: connected
        ? "QuickBooks company connected"
        : oauthReady
          ? "OAuth ready — connect your company"
          : "Set QuickBooks OAuth credentials on Render",
    },
    actions: [
      { id: "oauth", label: connected ? "Reconnect OAuth" : "Connect OAuth", kind: "primary", action: "oauth" },
      { id: "test", label: "Test Connection", kind: "secondary", action: "test" },
      { id: "finance", label: "Financial Center", kind: "secondary", action: "link", href: "/hq/finance?tab=quickbooks" },
    ],
  };
}

function hubTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch((err) => {
      console.error("[integrations-hub] aggregate error:", err);
      return fallback;
    }),
    new Promise<T>((resolve) => setTimeout(() => {
      console.warn(`[integrations-hub] aggregate timed out after ${HUB_AGGREGATE_TIMEOUT_MS}ms`);
      resolve(fallback);
    }, HUB_AGGREGATE_TIMEOUT_MS)),
  ]);
}

export function emptyIntegrationsHub() {
  return {
    integrations: [] as IntegrationHubCard[],
    catalog: INTEGRATION_CATALOG.filter((c) => c.status !== "coming_soon"),
    connections: [] as unknown[],
    connectedCount: 0,
    summary: {
      total: 0,
      connected: 0,
      warning: 0,
      offline: 0,
      configured: 0,
      notConfigured: 0,
      categories: 0,
      healthScore: 0,
      avgLatencyMs: null as number | null,
      lastSuccessfulSync: null as string | null,
      failedProbeCount: 0,
      uptimeSeconds: Math.floor(process.uptime()),
    },
    degraded: true,
    warning: "Integrations Hub returned safe defaults — live probes were slow or unavailable.",
    timestamp: new Date().toISOString(),
  };
}

async function buildIntegrationsHubUncached() {
  console.info("[integrations-hub] build start");
  await ensureIntegrationTables();
  const db = await getDb();
  const connections = await db.all("SELECT * FROM hq_integration_connections ORDER BY name");
  const feed = await getGrantFeedIntegrationStatus().catch(() => ({
    grantsGov: { status: "pending", label: "Grants.gov", note: "" },
    samGov: { status: "pending", label: "SAM.gov", note: "" },
    foundationDirectory: { status: "pending", label: "", note: "" },
    corporateGrants: { status: "pending", label: "", note: "" },
  }));

  // Isolate each connector — one failure never rejects the whole hub.
  const settled = await Promise.allSettled([
    buildGrantsGovCard(feed),
    buildSamGovCard(feed),
    buildPayPalCard(),
    buildResendCard(),
    buildOpenAiCard(),
    buildRenderCard(),
    buildGitHubCard(),
    buildPostgresCard(),
    buildTwilioCard(),
    buildWebsiteAppsCard(),
    buildQuickBooksCard(),
    buildUsptoTsdrCard(),
    buildUsptoOdpCard(),
  ]);

  const integrations: IntegrationHubCard[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") {
      integrations.push(result.value);
    } else {
      console.error("[integrations-hub] card builder crashed (isolated):", result.reason);
    }
  }

  const { buildHealthSummaryFromCards } = await import("./integrationHealthDashboard");
  const health = buildHealthSummaryFromCards(integrations);
  const connectedCount = health.connected;

  const payload = {
    integrations,
    // Roadmap stubs stay in catalog file but are not treated as live connectors.
    catalog: INTEGRATION_CATALOG.filter((c) => c.status !== "coming_soon"),
    connections,
    connectedCount,
    summary: {
      total: integrations.length,
      connected: health.connected,
      warning: health.warning,
      offline: health.offline,
      configured: health.connected + health.warning,
      notConfigured: health.offline,
      categories: new Set(integrations.map((i) => i.category)).size,
      healthScore: health.healthScore,
      avgLatencyMs: health.avgLatencyMs,
      lastSuccessfulSync: health.lastSuccessfulSync,
      failedProbeCount: health.failedProbeCount,
      uptimeSeconds: Math.floor(process.uptime()),
    },
    degraded: false,
    warning: null as string | null,
    timestamp: new Date().toISOString(),
  };
  console.info(
    `[integrations-hub] build finished (${integrations.length} integrations, score ${health.healthScore}/100, ${connectedCount} connected)`
  );
  return payload;
}

let hubCache: { at: number; data: Awaited<ReturnType<typeof buildIntegrationsHubUncached>> } | null = null;
const HUB_CACHE_TTL = 30_000;

export async function buildIntegrationsHubSafe() {
  const now = Date.now();
  if (hubCache && now - hubCache.at < HUB_CACHE_TTL) return hubCache.data;
  type HubPayload = Awaited<ReturnType<typeof buildIntegrationsHubUncached>>;
  const data = await hubTimeout(buildIntegrationsHubUncached(), emptyIntegrationsHub() as unknown as HubPayload);
  // Never cache empty/timeout payloads — they poison the hub and executive health scores.
  if (Array.isArray(data.integrations) && data.integrations.length > 0 && !data.degraded) {
    hubCache = { at: now, data };
  }
  return data;
}

export function invalidateIntegrationsHubCache(): void {
  hubCache = null;
  void import("./executiveCommandHealth")
    .then((m) => m.invalidateExecutiveCommandHealthCache())
    .catch(() => undefined);
  void import("./executiveOverviewEngine")
    .then((m) => m.invalidateExecutiveOverviewCache())
    .catch(() => undefined);
}

export async function testIntegrationHubProvider(provider: string) {
  if (provider === "github") {
    const { testGitHubIntegrationLive } = await import("./githubIntegrationEngine");
    return testGitHubIntegrationLive();
  }
  if (provider === "grants_gov") {
    const { testGrantsGovIntegrationLive } = await import("./grantsGovIntegrationEngine");
    return testGrantsGovIntegrationLive();
  }
  if (provider === "paypal") {
    const { testPayPalIntegrationLive } = await import("./paypalIntegrationEngine");
    return testPayPalIntegrationLive();
  }
  if (provider === "twilio") {
    const { testTwilioIntegrationLive } = await import("./twilioIntegrationEngine");
    return testTwilioIntegrationLive();
  }
  if (provider === "openai_aura") {
    const live = await verifyOpenAiConnection();
    invalidateIntegrationsHubCache();
    return {
      success: live.ok,
      message: live.message,
      provider,
      testedAt: new Date().toISOString(),
      details: [{ label: "Key source", value: live.source }, { label: "Key prefix", value: live.keyPrefix }],
    };
  }
  if (provider === "resend") {
    const { probeResendSender } = await import("../lib/notifications");
    const { getResendDomainSetupState } = await import("./resendDomainEngine");
    const [live, domain] = await Promise.all([
      probeResendSender(),
      getResendDomainSetupState().catch(() => null),
    ]);
    invalidateIntegrationsHubCache();
    const success = Boolean(domain?.verified && !domain.usedFallback && live.ok);
    return {
      success,
      message: domain
        ? domain.verified
          ? domain.usedFallback
            ? `Resend OK but fallback still active — set RESEND_FROM_EMAIL to service@${domain.targetDomain}`
            : `Test email path ready · ${domain.targetDomain} verified · sender ${live.from}`
          : `Resend API OK · ${domain.targetDomain} pending DNS (${domain.status || "unverified"})`
        : live.ok
          ? `Resend API OK · sender ${live.from}`
          : live.error || "Resend probe failed",
      provider,
      testedAt: new Date().toISOString(),
      details: [
        { label: "API key", value: live.apiKeySet ? "Set" : "Missing" },
        { label: "Configured From", value: domain?.fromConfigured || live.from },
        { label: "Effective From", value: domain?.fromEffective || live.from },
        { label: "Target domain", value: domain?.targetDomain || "—" },
        { label: "Domain status", value: domain?.status || "—" },
        { label: "Fallback", value: domain?.usedFallback ? "Yes" : "No" },
        ...(live.domains || []).slice(0, 5).map((d) => ({ label: "Domain", value: `${d.name} (${d.status})` })),
      ],
    };
  }
  if (provider === "uspto_tsdr") {
    return {
      success: false,
      message:
        "USPTO TSDR remains unverified on hub Test. Hub never auto-probes tsdrapi.uspto.gov. Founder-only live casestatus read is in Intellectual Property Center. Status is never Connected.",
      provider,
      testedAt: new Date().toISOString(),
      details: [{ label: "Connected", value: "no" }, { label: "Status", value: "unverified" }],
    };
  }
  if (provider === "uspto_odp") {
    const { probeOdpConnection } = await import("./intellectualPropertyEngine");
    const result = await probeOdpConnection({
      actorEmail: null,
      source: "connection_test",
      enforceGuards: true,
      scope: "auth",
    });
    invalidateIntegrationsHubCache();
    return {
      success: result.connectivity === "live_read",
      message: result.message,
      provider,
      testedAt: new Date().toISOString(),
      details: [
        { label: "Auth classification", value: result.auth?.label || result.classification },
        { label: "HTTP", value: result.auth?.httpStatus != null ? String(result.auth.httpStatus) : "none" },
        { label: "requestIdentifier", value: result.auth?.requestIdentifier || "none" },
        { label: "Serial probe", value: "not run from Integrations Center (auth-only). Use IP Center Test ODP for serial 99748115." },
        { label: "TSDR key required", value: "no" },
      ],
    };
  }
  if (provider === "sam_gov") {
    const { probeSamGovEntityLive } = await import("./grantFeedConnectors");
    const live = await probeSamGovEntityLive(undefined, { force: true });
    invalidateIntegrationsHubCache();
    return {
      success: live.ok,
      message: live.message,
      provider,
      testedAt: new Date().toISOString(),
      details: [
        { label: "UEI", value: live.uei || "Not set" },
        { label: "API key", value: live.apiKeySet ? "Set" : "Missing" },
        { label: "Latency", value: `${live.latencyMs}ms` },
        ...(live.legalBusinessName ? [{ label: "Legal name", value: live.legalBusinessName }] : []),
        ...(live.httpStatus ? [{ label: "HTTP", value: String(live.httpStatus) }] : []),
      ],
    };
  }
  if (provider === "postgres") {
    const card = await buildPostgresCard();
    invalidateIntegrationsHubCache();
    return {
      success: card.health.healthy,
      message: card.health.message,
      provider,
      status: card.status,
      testedAt: new Date().toISOString(),
      details: card.details,
    };
  }
  // Bust cache so Test never reports stale "configured" as healthy.
  invalidateIntegrationsHubCache();
  const hub = await buildIntegrationsHubSafe();
  const card = hub.integrations.find((i) => i.id === provider);
  if (!card) return { success: false, message: "Unknown integration", provider, testedAt: new Date().toISOString() };
  return {
    success: Boolean(card.health.healthy),
    message: card.health.message,
    provider,
    status: card.status,
    testedAt: new Date().toISOString(),
    details: card.details,
  };
}
