/**
 * Legal identity for the Education Division. One corporation. One EIN.
 * Source: HQ grant-readiness / school packet facts — not a new charter.
 */
export const EDUCATION_LEGAL_IDENTITY = {
  legalName: "Imperial Foundation Community Development Center",
  dba: "IFCDC",
  njEntityId: "0400724318",
  formed: "2015-02-13",
  ein: "47-3125994",
  mailingAddress: "1215 Springwood Ave, Suite 28, Asbury Park, NJ 07712-6764",
  letter947Date: "2025-11-06",
  letter947Effective: "2025-10-21",
  publicCharity: "501(c)(3) public charity 509(a)(2)",
  continuousExemptionSince2015Claimed: false,
  secondCorporationForbidden: true,
  secondEinForbidden: true,
  watermark: "PROPOSED — NOT APPROVED",
  njAnnualReport2027: {
    filed: true,
    filingDate: "2026-12-02",
    period: "2027",
    verification: "founder_verified" as const,
    note: "Founder-verified New Jersey annual report filing for 2027 on December 2, 2026. This is not a Business Registration Certificate, not a certified standing certificate, and not SAM.gov registration.",
  },
  brc: "UNVERIFIED" as const,
  corporateStandingCertificate: "UNVERIFIED" as const,
  sam: "UNVERIFIED" as const,
} as const;
