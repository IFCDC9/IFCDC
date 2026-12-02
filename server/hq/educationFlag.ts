/**
 * IFCDC Education & Workforce Development Division — process flag.
 * Default false. Never treat presence of the module as production-ready.
 */
export const EDUCATION_CENTER_FLAG = "IFCDC_EDUCATION_CENTER_ENABLED";

export function isEducationCenterEnabled(): boolean {
  const v = (process.env.IFCDC_EDUCATION_CENTER_ENABLED || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** HQ Founder / owner session — internal preview only. Not a school approval. */
export function isEducationFounderPreviewActor(role?: string | null): boolean {
  const r = String(role ?? "").toLowerCase();
  return r === "founder" || r === "owner";
}

export function educationCenterStatusPayload() {
  const enabled = isEducationCenterEnabled();
  return {
    module: "education_workforce",
    flag: EDUCATION_CENTER_FLAG,
    enabled,
    founderPreview: !enabled,
    publicEnrollment: false,
    liveTuition: false,
    officialTranscripts: false,
    credentials: false,
    realStudentRecords: false,
    productionReady: false,
    watermark: "PROPOSED — NOT APPROVED",
    legalName: "Imperial Foundation Community Development Center",
    njEntityId: "0400724318",
    formed: "2015-02-13",
    ein: "47-3125994",
    secondCorporation: false,
    secondEin: false,
    njAnnualReport2027Filed: true,
    njAnnualReport2027FilingDate: "2026-12-02",
    brc: "UNVERIFIED",
    corporateStanding: "UNVERIFIED",
    sam: "UNVERIFIED",
  };
}
