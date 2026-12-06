/**
 * Digital Marketing & SEO Command Center — process flags.
 * Defaults false. Presence of the module is not production-ready and is not a Google ranking claim.
 */
export const MARKETING_SEO_FLAG = "HQ_MARKETING_SEO_ENABLED";
export const MARKETING_SEO_MONITORING_FLAG = "HQ_MARKETING_SEO_MONITORING_ENABLED";
export const MARKETING_SEO_INDEXING_SUBMIT_FLAG = "HQ_MARKETING_SEO_INDEXING_SUBMIT_ENABLED";

function truthy(envName: string): boolean {
  const v = (process.env[envName] || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export function isMarketingSeoEnabled(): boolean {
  return truthy(MARKETING_SEO_FLAG);
}

export function isMarketingSeoMonitoringEnabled(): boolean {
  return truthy(MARKETING_SEO_MONITORING_FLAG);
}

export function isMarketingSeoIndexingSubmitEnabled(): boolean {
  return truthy(MARKETING_SEO_INDEXING_SUBMIT_FLAG);
}

export function isMarketingSeoFounderActor(role?: string | null): boolean {
  const r = String(role ?? "").toLowerCase();
  return r === "founder" || r === "owner";
}

export function marketingSeoStatusPayload() {
  const enabled = isMarketingSeoEnabled();
  return {
    module: "marketing_seo",
    flag: MARKETING_SEO_FLAG,
    enabled,
    founderPreview: !enabled,
    monitoringEnabled: isMarketingSeoMonitoringEnabled(),
    indexingSubmitEnabled: isMarketingSeoIndexingSubmitEnabled(),
    autoPublish: false,
    productionReady: false,
    paidSeoSaas: false,
    googleCloudBillingCreated: false,
    watermark: "PHASE 2 — READ-ONLY GOOGLE AUTH; NOT PRODUCTION-READY",
    primaryObjective: "Position IFCDC Barbers as #1 organic Google result for brand name; increase national visibility",
  };
}
