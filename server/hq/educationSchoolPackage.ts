/**
 * Generalized school application-package catalog.
 * pathway: pcs | board_cosmetology. schoolKey: technology | barbering | cosmetology.
 * Cosmetology uses the same engine later; export UI may stay ON HOLD.
 * PROPOSED — NOT APPROVED. Not a Board filing.
 */
import {
  BARBERS_APP_EDUCATIONAL_LABEL,
  EDUCATION_SCHOOLS,
  EDUCATION_WATERMARK,
  type EducationSchoolSlug,
} from "./educationRegulatory";
import { parseProposedPlanningBudget, parseUsdAmounts } from "./educationPcsText";

export const ADMIN_PACKAGE_SECTION_IDS = [
  "curriculum",
  "programs",
  "staffing",
  "facilities",
  "equipment",
  "licensing",
  "budgets",
  "grants",
  "administrativePlanning",
] as const;

export type AdminPackageSectionId = (typeof ADMIN_PACKAGE_SECTION_IDS)[number];

export type SchoolPackagePathway = "pcs" | "board_cosmetology";

export const SCHOOL_PACKAGE_PATHWAY: Record<EducationSchoolSlug, SchoolPackagePathway> = {
  technology: "pcs",
  barbering: "board_cosmetology",
  cosmetology: "board_cosmetology",
};

export const ADMIN_PACKAGE_SECTIONS = ADMIN_PACKAGE_SECTION_IDS.map((id, index) => ({
  id,
  number: index + 1,
  label:
    id === "administrativePlanning"
      ? "Administrative planning"
      : id.charAt(0).toUpperCase() + id.slice(1),
})) as ReadonlyArray<{ id: AdminPackageSectionId; number: number; label: string }>;

export const OFFICIAL_NJ_BARBER_COURSE_HOURS = {
  requiredHours: 900,
  theoryHours: 243,
  practicalHours: 657,
  citation: "N.J.A.C. 13:28-6.29B",
  licenseCitation: "N.J.A.C. 13:28-1.1(e)1.iii",
  officialUrls: {
    njacCurriculum: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-29B",
    njacLicensure: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-1-1",
    boardHome: "https://dca.njoag.gov/cos/",
    boardIndexLegacy: "https://www.njconsumeraffairs.gov/cos",
    schoolCertificatePdf: "https://www.njconsumeraffairs.gov/cos/Applications/Certificate-Cosmetology-Hairstyling-School.pdf",
    schoolLicenseApplicationPdf: "https://www.njconsumeraffairs.gov/cos/Applications/Initial-Application-for-a-School-License.pdf",
    schoolLicenseProcedure: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-2",
  },
  verifiedFetchedAt: "2026-12-04",
  verificationNote:
    "Official Board home https://dca.njoag.gov/cos/ fetched 2026-12-04. Curriculum table 243 + 657 = 900 from N.J.A.C. 13:28-6.29B (LII). Board school-certification PDF states a 900-hour barbering course. Founder-saved hours are never rewritten.",
} as const;

export const BOARD_SCHOOL_LICENSE_REQUIREMENTS = [
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "School bond (not purchased; face amount by weekly enrollment under 13:28-6.37).",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "School bulletin.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Certificate of incorporation or partnership agreement where applicable (existing IFCDC nonprofit only; no second EIN).",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Personnel data form(s). Named supervising teacher Unknown until hired.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Floor plan.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Employment contract (one year minimum) with the supervising teacher.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Hour-by-hour breakdown of the course (Founder text is proposed, not a Board exhibit).",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Sample enrollment agreement (contract). Live enrollment remains disabled.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Sample certificate of completion. Official credentials remain disabled.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Sample advertisements. Public 'state approved' copy remains blocked.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Certified-audited financial data.",
  },
  {
    group: "N.J.A.C. 13:28-6.2(b) complete application",
    text: "Required licensing fee as set forth in N.J.A.C. 13:28-5.1 (application $250 / initial school license $300 year-1 as published on LII; recency Unknown).",
  },
  {
    group: "N.J.A.C. 13:28-6.2(c)–(d)",
    text: "School Committee review, Board interview of owner(s) and supervising teacher, satisfactory inspection. Not started. Do not invent Board approval.",
  },
  {
    group: "N.J.A.C. 13:28-6.7 facility",
    text: "Minimum 2,750 sq ft (2,250 working + 500 office/reception/locker). Lease Unknown.",
  },
  {
    group: "N.J.A.C. 13:28-6.37 bond",
    text: "Bond face $20,000 / $30,000 / $40,000 by weekly enrollment. Premium Unknown. Not purchased.",
  },
  {
    group: "Board school license",
    text: "IFCDC School of Barbering is not Board-licensed. This HQ export is not a submission.",
  },
] as const;

export const BARBERS_APP_SUPPLEMENTAL_RESOURCE = {
  supplementalEducationalResource: true,
  product: BARBERS_APP_EDUCATIONAL_LABEL.product,
  label: BARBERS_APP_EDUCATIONAL_LABEL.label,
  hqEmbedPath: "/app/barbershop",
  softwareDivisionPath: "/hq/software",
  workspacePath: "Apps/IFCDC-BARBERS-APP/",
  bookingPaymentsStorefront: "untouched",
  commercialOperationsModified: false,
  notABoardLicensedSchool: true,
  watermark: EDUCATION_WATERMARK,
} as const;

export const BOARD_GRANT_RESEARCH_CATEGORIES = [
  {
    id: "gos",
    label: "General operating support (GOS)",
    priority: 1,
    note: "501(c)(3) operations research input. Not a school award. Amounts Unknown unless Grant Center stores them.",
  },
  {
    id: "hr_payroll",
    label: "HR / payroll",
    priority: 2,
    note: "Prioritize proposed $211,200 HR and payroll allocation when identifying eligible funding opportunities. Restricted award funds ≠ payroll. Research input only. Figure is not changed by export. No invented amounts. No auto-apply.",
  },
  {
    id: "community_programs",
    label: "Community programs",
    priority: 3,
    note: "IFCDC community programming research input. Not tuition. Not a Board school award.",
  },
  {
    id: "workforce",
    label: "Workforce / curriculum",
    priority: 4,
    note: "Proposed Barbering Board pathway only. Not NJDOL TEU/PCS. Not an award.",
  },
  {
    id: "equipment",
    label: "Equipment / clinic",
    priority: 5,
    note: "Unknown until purchased. Grant Center listings are stored rows, not eligibility.",
  },
] as const;

export const BARBERING_PROPOSED_PLANNING_TOTAL = 441750;
export const BARBERING_PROPOSED_HR_PAYROLL = 211200;

export function schoolDisplayName(schoolKey: EducationSchoolSlug): string {
  return EDUCATION_SCHOOLS.find((s) => s.slug === schoolKey)?.name ?? `IFCDC School of ${schoolKey}`;
}

export function packageBranding(schoolKey: EducationSchoolSlug) {
  if (schoolKey === "technology") {
    return {
      schoolName: "IFCDC School of Technology",
      headerLine: "IFCDC  ·  School of Technology  ·  NJ PCS package",
      coverSubtitle: "NJ Private Career School - complete application package",
      coverDisclaimers: [
        "Not submitted to NJDOL, NJDOE, or ETPL. Not a Certificate of Approval.",
        "Not Board of Cosmetology approval. Barbering and Cosmetology remain ON HOLD.",
      ],
      pdfTitle: "IFCDC School of Technology - NJ PCS complete package",
      keywords: [EDUCATION_WATERMARK, "not submitted", "not approved", "Technology only"],
    };
  }
  if (schoolKey === "barbering") {
    return {
      schoolName: "IFCDC School of Barbering",
      headerLine: "IFCDC  ·  School of Barbering  ·  NJ Board package",
      coverSubtitle: "NJ State Board of Cosmetology and Hairstyling - proposed school package",
      coverDisclaimers: [
        "Not submitted to the New Jersey State Board of Cosmetology and Hairstyling. Not a school license.",
        "Not NJDOL TEU / PCS / ETPL. Technology PCS approval would not cover barbering.",
      ],
      pdfTitle: "IFCDC School of Barbering - Board school package",
      keywords: [EDUCATION_WATERMARK, "not submitted", "not approved", "Barbering Board pathway"],
    };
  }
  return {
    schoolName: "IFCDC School of Cosmetology",
    headerLine: "IFCDC  ·  School of Cosmetology  ·  NJ Board package",
    coverSubtitle: "NJ State Board of Cosmetology and Hairstyling - proposed school package",
    coverDisclaimers: [
      "Not submitted to the New Jersey State Board of Cosmetology and Hairstyling. Not a school license.",
      "Not NJDOL TEU / PCS / ETPL. Engine accepts schoolKey=cosmetology; export UI may remain ON HOLD.",
    ],
    pdfTitle: "IFCDC School of Cosmetology - Board school package",
    keywords: [EDUCATION_WATERMARK, "not submitted", "not approved", "Cosmetology Board pathway"],
  };
}

export function emptyAdminPackage(): Record<AdminPackageSectionId, string> {
  return {
    curriculum: "",
    programs: "",
    staffing: "",
    facilities: "",
    equipment: "",
    licensing: "",
    budgets: "",
    grants: "",
    administrativePlanning: "",
  };
}

export function extractFounderProposedHours(domains: Record<string, string>): number | null {
  const blob = `${domains.curriculum ?? ""}\n${domains.programs ?? ""}`;
  const labeled = blob.match(/(\d{1,3}(?:,\d{3})?)\s*-?\s*hour/i);
  if (labeled) {
    const n = Number(labeled[1].replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  if (/\b900\b/.test(blob)) return 900;
  if (/\b1,?200\b/.test(blob)) return 1200;
  return null;
}

export function validateBarberingHours(domains: Record<string, string>) {
  const founderProposedHours = extractFounderProposedHours(domains);
  const officialHours = OFFICIAL_NJ_BARBER_COURSE_HOURS.requiredHours;
  const match = founderProposedHours === officialHours;
  return {
    label: "PROPOSED" as const,
    watermark: EDUCATION_WATERMARK,
    officialHours,
    officialTheoryHours: OFFICIAL_NJ_BARBER_COURSE_HOURS.theoryHours,
    officialPracticalHours: OFFICIAL_NJ_BARBER_COURSE_HOURS.practicalHours,
    officialCitation: OFFICIAL_NJ_BARBER_COURSE_HOURS.citation,
    officialUrl: OFFICIAL_NJ_BARBER_COURSE_HOURS.officialUrls.njacCurriculum,
    officialSources: OFFICIAL_NJ_BARBER_COURSE_HOURS.officialUrls,
    founderProposedHours,
    founderHoursUnchanged: true as const,
    match,
    mismatch: founderProposedHours == null ? true : !match,
    note:
      founderProposedHours == null
        ? "Founder-saved hour total could not be parsed. Official Board barber course is 900 hours (N.J.A.C. 13:28-6.29B). Founder content was not rewritten."
        : match
          ? "Founder-saved 900 hours matches official N.J.A.C. 13:28-6.29B (243 theory + 657 practical). Still PROPOSED — NOT APPROVED. Founder hours were not changed."
          : `Founder-saved ${founderProposedHours} hours do NOT match official Board 900-hour barber course (N.J.A.C. 13:28-6.29B). Founder hours were NOT changed.`,
  };
}

export function loadBoardOutstandingRequirements(schoolKey: EducationSchoolSlug) {
  void schoolKey;
  return BOARD_SCHOOL_LICENSE_REQUIREMENTS.map((row) => ({
    group: row.group,
    text: row.text,
    complete: false,
  }));
}

export function parseBarberingGrantPlanning(domains: Record<string, string>) {
  const blob = `${domains.budgets ?? ""}\n${domains.grants ?? ""}`;
  const parsed = parseProposedPlanningBudget(blob);
  const amounts = [...new Set([...parsed.amounts, ...parseUsdAmounts(blob)])];
  const proposedPlanningTotal = amounts.includes(BARBERING_PROPOSED_PLANNING_TOTAL)
    ? BARBERING_PROPOSED_PLANNING_TOTAL
    : parsed.proposedPlanningTotal;
  const hrPayrollAllocation = amounts.includes(BARBERING_PROPOSED_HR_PAYROLL)
    ? BARBERING_PROPOSED_HR_PAYROLL
    : parsed.categories.find((c) => /hr|payroll|personnel|wages/i.test(c.label))?.amount ?? null;
  const categories = [
    {
      label: "Proposed school planning total",
      amount: proposedPlanningTotal,
      amountUnknown: proposedPlanningTotal == null,
      awarded: false as const,
      received: false as const,
      proposedPlanning: true as const,
    },
    {
      label: "HR / payroll allocation (priority research input)",
      amount: hrPayrollAllocation,
      amountUnknown: hrPayrollAllocation == null,
      awarded: false as const,
      received: false as const,
      proposedPlanning: true as const,
    },
    ...parsed.categories,
  ];
  return {
    awarded: false as const,
    received: false as const,
    notGrantCenterAwardedDollars: true as const,
    proposedPlanningTotal,
    hrPayrollAllocation,
    prioritizeHrPayroll: true as const,
    amounts: [...new Set([...amounts, proposedPlanningTotal, hrPayrollAllocation].filter((n): n is number => n != null))],
    categories,
    note: "PROPOSED planning figures (including any Founder total such as $441,750 and HR/payroll $211,200) are Grant Center research INPUTS, not awarded or received dollars. Figures are not rewritten by export.",
  };
}

export function boardPackageHold(schoolKey: EducationSchoolSlug): string | null {
  if (schoolKey === "barbering") {
    return "ON HOLD for Board submission — not a school license. Founder may export the proposed administrative package. Pathway is N.J.A.C. 13:28 Board of Cosmetology and Hairstyling, not NJDOL TEU/PCS.";
  }
  if (schoolKey === "cosmetology") {
    return "ON HOLD — Cosmetology package export UI is not enabled. The shared exporter accepts schoolKey=cosmetology (pathway board_cosmetology). Not submitted.";
  }
  return null;
}
