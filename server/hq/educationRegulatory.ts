/**
 * Regulatory catalog: Technology (NJ PCS + ETPL) is a separate pathway from
 * Barbering & Cosmetology (NJ State Board of Cosmetology and Hairstyling).
 * Official sources fetched 2026-12-02. Not legal advice. Unverified = Unknown.
 */

export type RegulatorKey = "nj_pcs_etpl" | "nj_board_cosmetology_hairstyling";

export type EducationSchoolSlug = "technology" | "barbering" | "cosmetology";

export const EDUCATION_WATERMARK = "PROPOSED — NOT APPROVED";

export const TECHNOLOGY_REGULATOR = {
  key: "nj_pcs_etpl" as const,
  label: "New Jersey Private Career School (NJDOL TEU) + NJDOE curriculum + ETPL",
  coversBarberCosmo: false,
  official: [
    {
      title: "N.J.A.C. 12:41-2.2 Initial approval",
      url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-12-41-2-2",
    },
    {
      title: "NJDOL training providers / IGX",
      url: "https://nj.gov/labor/research-info/ori/coei/providers.shtml",
    },
    {
      title: "NJDOE PCS initial packet",
      url: "https://www.nj.gov/education/cte/postsec/ppcs/initial.shtml",
    },
  ],
  applicationFeeUsd: 1150,
  applicationFeeCitation: "N.J.A.C. 12:41-2.2(f) — $1,150 per school site / two-year period (text as of 2024-09-03 amendment).",
  tuitionBondFaceUsd: 20000,
  tuitionBondCitation: "N.J.A.C. 12:41-2.2(b)5 initial tuition performance bond $20,000.",
  bondPremiumUsd: null as number | null,
  bondPremiumNote: "Unknown — surety quote; face is not premium.",
  etplNow: false,
  etplNote:
    "ETPL / WIOA ITA cannot be claimed until a qualified government-agency school approval. PCS initial includes ETPL. IFCDC is not ETPL-listed in HQ records.",
  submitted: false,
};

export const BOARD_COSMO_REGULATOR = {
  key: "nj_board_cosmetology_hairstyling" as const,
  label: "New Jersey State Board of Cosmetology and Hairstyling",
  statute: "N.J.S.A. 45:5B-1 et seq.",
  chapter: "N.J.A.C. 13:28 Subchapter 6 (Schools of Cosmetology and Hairstyling)",
  official: [
    {
      title: "N.J.A.C. Tit. 13 ch. 28 Board of Cosmetology and Hairstyling",
      url: "https://www.law.cornell.edu/regulations/new-jersey/title-13/chapter-28",
    },
    {
      title: "N.J.A.C. 13:28-6.2 Application procedure for school licenses",
      url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-2",
    },
    {
      title: "N.J.A.C. 13:28-6.7 Size of schools; number of students",
      url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-7",
    },
    {
      title: "N.J.A.C. 13:28-6.29 Curriculum for 1,200-hour cosmetology and hairstyling course",
      url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-29",
    },
    {
      title: "N.J.A.C. 13:28-6.29B Curriculum for 900 hour barber course",
      url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-29B",
    },
    {
      title: "N.J.A.C. 13:28-6.37 Bond for schools of cosmetology and hairstyling",
      url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-37",
    },
    {
      title: "N.J.A.C. 13:28-5.1 Fee schedule",
      url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-5-1",
    },
    {
      title: "Initial Application for a School License (DCA PDF)",
      url: "https://www.njconsumeraffairs.gov/cos/Applications/Initial-Application-for-a-School-License.pdf",
    },
  ],
  schoolLicenseApplicationFeeUsd: 250,
  schoolInitialLicenseFeeFirstYearUsd: 300,
  schoolBiennialRenewalUsd: 300,
  feeCitation: "N.J.A.C. 13:28-5.1 (a)10–12 as published on LII (amended 12/4/2017). Recency for 2026 Board packet: Unknown.",
  bondByWeeklyEnrollmentUsd: [
    { weeklyStudents: "1-20", faceUsd: 20000 },
    { weeklyStudents: "21-75", faceUsd: 30000 },
    { weeklyStudents: "over-75", faceUsd: 40000 },
  ],
  bondCitation: "N.J.A.C. 13:28-6.37 (LII; recodified 10/18/2021). Face amounts, not premiums.",
  minFloorSqFt: 2750,
  workingSpaceSqFt: 2250,
  officeReceptionLockerSqFt: 500,
  facilityCitation: "N.J.A.C. 13:28-6.7(a).",
  clockHours: {
    barbering: 900,
    barberingCitation: "N.J.A.C. 13:28-6.29B — 243 theory + 657 practical = 900.",
    cosmetologyHairstyling: 1200,
    cosmetologyCitation: "N.J.A.C. 13:28-6.29 — 351 theory + 849 practical = 1200.",
  },
  applicationIncludes:
    "School bond; bulletin; certificate of incorporation or partnership; personnel data; floor plan; one-year supervising teacher contract; hour-by-hour course breakdown; sample enrollment agreement; sample certificate of completion; sample advertisements; certified-audited financial data; licensing fee (13:28-6.2(b)).",
  njconsumeraffairsBoardIndex: "https://www.njconsumeraffairs.gov/cos",
  njconsumeraffairsNote:
    "Board home fetched 2026-12-04 at https://dca.njoag.gov/cos/ (njconsumeraffairs.gov/cos redirects). School-license procedure N.J.A.C. 13:28-6.2 and 900-hour curriculum N.J.A.C. 13:28-6.29B (LII). Not Board approval.",
  submitted: false,
  pcsDoesNotCover: true,
};

export const EDUCATION_SCHOOLS = [
  {
    slug: "technology" as const,
    name: "IFCDC School of Technology",
    regulator: TECHNOLOGY_REGULATOR.key,
    status: EDUCATION_WATERMARK,
    programs: [
      { code: "tech-ai", title: "Artificial Intelligence", clockHours: "300-600 proposed range", cip: "11.0102" },
      { code: "tech-se", title: "Software Engineering", clockHours: "400-720 proposed range", cip: "14.0903" },
      { code: "tech-web", title: "Website and Mobile Application Development", clockHours: "320-600 proposed range", cip: "11.0801" },
      { code: "tech-cyber", title: "Cybersecurity", clockHours: "300-600 proposed range", cip: "11.1003" },
      { code: "tech-it", title: "Information Technology", clockHours: "240-480 proposed range", cip: "11.0103" },
    ],
  },
  {
    slug: "barbering" as const,
    name: "IFCDC School of Barbering",
    regulator: BOARD_COSMO_REGULATOR.key,
    status: EDUCATION_WATERMARK,
    programs: [
      {
        code: "barb-900",
        title: "Barber course (900 hour)",
        clockHours: "900",
        citation: BOARD_COSMO_REGULATOR.clockHours.barberingCitation,
      },
    ],
  },
  {
    slug: "cosmetology" as const,
    name: "IFCDC School of Cosmetology",
    regulator: BOARD_COSMO_REGULATOR.key,
    status: EDUCATION_WATERMARK,
    programs: [
      {
        code: "cosmo-1200",
        title: "Cosmetology and hairstyling course (1,200 hour)",
        clockHours: "1200",
        citation: BOARD_COSMO_REGULATOR.clockHours.cosmetologyCitation,
      },
    ],
  },
];

export const BARBERS_APP_EDUCATIONAL_LABEL = {
  product: "IFCDC Barbers App",
  bookingPaymentsStorefront: "unchanged — read-only labeling only",
  label:
    "Shop operations product. Not a Board-licensed school. Proposed educational resource: IFCDC School of Barbering — PROPOSED — NOT APPROVED. NJ PCS technology approval would not cover barbering.",
};

export function pcsDoesNotCoverBarberCosmo(): true {
  return true;
}
