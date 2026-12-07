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

export const RESTRICTED_GRANT_PAYROLL_SENTENCE =
  "Restricted grant funds may only pay authorized and allowable payroll expenses.";

/** Official N.J.A.C. 13:28-6.29B 17-subject table (LII). Founder-saved hours are compared, never rewritten. */
export const OFFICIAL_NJ_BARBER_COURSE_SUBJECTS = [
  { id: "state-laws", name: "State Laws, Rules, and Regulations for Cosmetology and Hairstyling and Administrative Shop Operations", match: /state\s+laws/i, theory: 10, practical: 0, total: 10 },
  { id: "history", name: "History of Hair and Barbering", match: /history of hair/i, theory: 4, practical: 0, total: 4 },
  { id: "professional-image", name: "Professional Image, Hygiene, and Related Practices", match: /professional image/i, theory: 2, practical: 0, total: 2 },
  { id: "decontamination", name: "Decontamination and Infection Control", match: /decontamination|infection control/i, theory: 15, practical: 5, total: 20 },
  { id: "shampooing", name: "Shampooing and Temporary Rinses", match: /shampooing/i, theory: 5, practical: 15, total: 20 },
  { id: "honing", name: "Honing and Stropping", match: /honing/i, theory: 2, practical: 2, total: 4 },
  { id: "shaving", name: "Shaving", match: /\bshaving\b/i, theory: 20, practical: 105, total: 125 },
  { id: "mens-cut", name: "Men's Hair Cutting and Styling", match: /men'?s hair cutting/i, theory: 25, practical: 200, total: 225 },
  { id: "beard", name: "Beard and Mustache Trimming", match: /beard/i, theory: 5, practical: 10, total: 15 },
  { id: "womens-cut", name: "Women's Hair Cutting and Styling", match: /women'?s hair cutting/i, theory: 15, practical: 55, total: 70 },
  { id: "facials", name: "Facials and Facial Massage", match: /facials/i, theory: 5, practical: 10, total: 15 },
  { id: "anatomy", name: "Anatomy of Head, Neck, and Face", match: /anatomy of head/i, theory: 5, practical: 0, total: 5 },
  { id: "disorders", name: "Common Disorders and Care of the Skin, Scalp, and Hair", match: /common disorders/i, theory: 5, practical: 0, total: 5 },
  { id: "electricity", name: "Electricity", match: /\belectricity\b/i, theory: 5, practical: 0, total: 5 },
  { id: "hairpiece", name: "Men's Hairpiece Services", match: /hairpiece/i, theory: 15, practical: 40, total: 55 },
  { id: "chemistry", name: "Chemistry and Chemical-Related Services — Straightening/Permanent Waving", match: /chemistry|permanent wav/i, theory: 75, practical: 135, total: 210 },
  { id: "color", name: "Hair Color and Lightening", match: /hair color/i, theory: 30, practical: 80, total: 110 },
] as const;

export const OFFICIAL_NJ_BARBER_COURSE_HOURS = {
  requiredHours: 900,
  theoryHours: 243,
  practicalHours: 657,
  subjectCount: 17,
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
  {
    group: "Identity evidence",
    text: "Business Registration Certificate (BRC) — UNVERIFIED. Annual report is not a BRC.",
  },
  {
    group: "Identity evidence",
    text: "SAM.gov / UEI — UNVERIFIED. No independently verified SAM artifact in HQ.",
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
    note: `Prioritize proposed $211,200 HR and payroll allocation when identifying eligible funding opportunities. ${RESTRICTED_GRANT_PAYROLL_SENTENCE} Research input only. Figure is not changed by export. No invented amounts. No auto-apply.`,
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

function parseThreeHourCells(raw: string): { theory: number; practical: number; total: number } | null {
  const cells = raw
    .split("|")
    .map((cell) => cell.replace(/\*/g, "").trim())
    .filter((cell) => cell.length > 0);
  const nums = cells.filter((cell) => /^\d{1,3}$/.test(cell)).map((cell) => Number(cell));
  if (nums.length >= 3) {
    const theory = nums[0];
    const practical = nums[1];
    const total = nums[2];
    if (theory + practical === total || total === theory || total === practical) {
      return { theory, practical, total };
    }
    return { theory, practical, total };
  }
  const labeled = raw.match(
    /(\d{1,3})\s*(?:hours?\s*)?(?:theory|class)[^\d]{0,24}(\d{1,3})\s*(?:hours?\s*)?(?:practical|clinic)[^\d]{0,24}(\d{1,3})/i,
  );
  if (labeled) {
    return { theory: Number(labeled[1]), practical: Number(labeled[2]), total: Number(labeled[3]) };
  }
  const trailing = raw.match(/(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*$/);
  if (trailing) {
    return { theory: Number(trailing[1]), practical: Number(trailing[2]), total: Number(trailing[3]) };
  }
  const hoursWord = [...raw.matchAll(/(\d{1,3})\s*-?\s*hours?\b/gi)].map((m) => Number(m[1]));
  if (hoursWord.length === 1) {
    return { theory: hoursWord[0], practical: 0, total: hoursWord[0] };
  }
  return null;
}

function mergeWrappedTableRows(blob: string): string[] {
  const lines = blob.replace(/\r\n/g, "\n").split("\n");
  const merged: string[] = [];
  for (const line of lines) {
    const hasHours = /\|\s*\d{1,3}\s*\|/.test(line) || /\b\d{1,3}\s+\d{1,3}\s+\d{1,3}\s*$/.test(line);
    const continuation = /\|/.test(line) && !hasHours && merged.length > 0;
    if (continuation && /\|/.test(merged[merged.length - 1])) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${line}`;
      continue;
    }
    merged.push(line);
  }
  return merged;
}

export type ParsedBarberingSubjectHours = {
  id: string;
  name: string;
  founderTheoryHours: number | null;
  founderPracticalHours: number | null;
  founderTotalHours: number | null;
  officialTheoryHours: number;
  officialPracticalHours: number;
  officialTotalHours: number;
  match: boolean;
};

export function parseFounderBarberingCurriculum(domains: Record<string, string>) {
  const blob = `${domains.curriculum ?? ""}\n${domains.programs ?? ""}`;
  const lines = mergeWrappedTableRows(blob);
  const subjects: ParsedBarberingSubjectHours[] = OFFICIAL_NJ_BARBER_COURSE_SUBJECTS.map((official) => {
    const line = lines.find((row) => official.match.test(row) && !/total\s+hours/i.test(row));
    const parsed = line ? parseThreeHourCells(line) : null;
    const founderTotalHours = parsed?.total ?? null;
    const founderTheoryHours = parsed?.theory ?? null;
    const founderPracticalHours = parsed?.practical ?? null;
    const match =
      founderTheoryHours === official.theory &&
      founderPracticalHours === official.practical &&
      founderTotalHours === official.total;
    return {
      id: official.id,
      name: official.name,
      founderTheoryHours,
      founderPracticalHours,
      founderTotalHours,
      officialTheoryHours: official.theory,
      officialPracticalHours: official.practical,
      officialTotalHours: official.total,
      match,
    };
  });
  const parsedSubjects = subjects.filter((row) => row.founderTotalHours != null);
  const founderTheoryHours = parsedSubjects.length
    ? parsedSubjects.reduce((sum, row) => sum + (row.founderTheoryHours ?? 0), 0)
    : null;
  const founderPracticalHours = parsedSubjects.length
    ? parsedSubjects.reduce((sum, row) => sum + (row.founderPracticalHours ?? 0), 0)
    : null;
  const summedTotals = parsedSubjects.length
    ? parsedSubjects.reduce((sum, row) => sum + (row.founderTotalHours ?? 0), 0)
    : null;
  return {
    subjects,
    parsedSubjectCount: parsedSubjects.length,
    founderTheoryHours,
    founderPracticalHours,
    founderSummedHours: summedTotals,
    firstSubjectTotalHours: parsedSubjects[0]?.founderTotalHours ?? null,
  };
}

export function extractFounderProposedHours(domains: Record<string, string>): number | null {
  const parsed = parseFounderBarberingCurriculum(domains);
  if (parsed.parsedSubjectCount >= 2 && parsed.founderSummedHours != null) {
    return parsed.founderSummedHours;
  }
  const blob = `${domains.curriculum ?? ""}\n${domains.programs ?? ""}`;
  const labeled = blob.match(/(\d{1,3}(?:,\d{3})?)\s*-?\s*hours?\b/i);
  if (labeled) {
    const n = Number(labeled[1].replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  if (/\b900\b/.test(blob)) return 900;
  if (/\b1,?200\b/.test(blob)) return 1200;
  return parsed.founderSummedHours;
}

export function validateBarberingHours(domains: Record<string, string>) {
  const parsed = parseFounderBarberingCurriculum(domains);
  const founderProposedHours = extractFounderProposedHours(domains);
  const officialHours = OFFICIAL_NJ_BARBER_COURSE_HOURS.requiredHours;
  const officialTheoryHours = OFFICIAL_NJ_BARBER_COURSE_HOURS.theoryHours;
  const officialPracticalHours = OFFICIAL_NJ_BARBER_COURSE_HOURS.practicalHours;
  const totalMatch = founderProposedHours === officialHours;
  const theoryMatch = parsed.founderTheoryHours === officialTheoryHours;
  const practicalMatch = parsed.founderPracticalHours === officialPracticalHours;
  const structuredMatch =
    parsed.parsedSubjectCount === OFFICIAL_NJ_BARBER_COURSE_SUBJECTS.length &&
    parsed.subjects.every((row) => row.match) &&
    theoryMatch &&
    practicalMatch &&
    totalMatch;
  const match = totalMatch && (parsed.parsedSubjectCount < 2 || (theoryMatch && practicalMatch));
  const structuredNote =
    parsed.parsedSubjectCount >= 2
      ? ` Parsed ${parsed.parsedSubjectCount} subject hour rows and summed them (${parsed.founderTheoryHours ?? "Unknown"} theory + ${parsed.founderPracticalHours ?? "Unknown"} practical = ${parsed.founderSummedHours}). First-row-only would have been ${parsed.firstSubjectTotalHours} hours and was not used.`
      : "";
  const comparisonNote = structuredMatch
    ? " Founder-saved subject theory/practical hours match the official 17-subject N.J.A.C. 13:28-6.29B table (243 + 657 = 900)."
    : parsed.parsedSubjectCount
      ? " Founder-saved subject hours were compared to the official 17-subject breakdown; mismatch is reported only — Founder hours were not rewritten."
      : " Official 17-subject breakdown is 243 theory + 657 practical = 900; Founder text did not expose a full subject table.";
  return {
    label: "PROPOSED" as const,
    watermark: EDUCATION_WATERMARK,
    officialHours,
    officialTheoryHours,
    officialPracticalHours,
    officialSubjectCount: OFFICIAL_NJ_BARBER_COURSE_SUBJECTS.length,
    officialCitation: OFFICIAL_NJ_BARBER_COURSE_HOURS.citation,
    officialUrl: OFFICIAL_NJ_BARBER_COURSE_HOURS.officialUrls.njacCurriculum,
    officialSources: OFFICIAL_NJ_BARBER_COURSE_HOURS.officialUrls,
    founderProposedHours,
    founderTheoryHours: parsed.founderTheoryHours,
    founderPracticalHours: parsed.founderPracticalHours,
    parsedSubjectCount: parsed.parsedSubjectCount,
    subjects: parsed.subjects,
    structuredMatch,
    theoryMatch,
    practicalMatch,
    founderHoursUnchanged: true as const,
    match,
    mismatch: founderProposedHours == null ? true : !match,
    note:
      (founderProposedHours == null
        ? "Founder-saved hour total could not be parsed. Official Board barber course is 900 hours (N.J.A.C. 13:28-6.29B). Founder content was not rewritten."
        : match
          ? "Founder-saved 900 hours matches official N.J.A.C. 13:28-6.29B (243 theory + 657 practical). Still PROPOSED — NOT APPROVED. Founder hours were not changed."
          : `Founder-saved ${founderProposedHours} hours do NOT match official Board 900-hour barber course (N.J.A.C. 13:28-6.29B). Founder hours were NOT changed.`) +
      structuredNote +
      comparisonNote,
  };
}

export function normalizeRequirementKey(group: string, text: string): string {
  return `${group} ${text}`
    .toLowerCase()
    .replace(/section\s+\d+\s+-\s+/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function uniqueActionableRequirements(
  items: Array<{ group: string; text: string; complete: boolean }>,
): Array<{ group: string; text: string; complete: boolean }> {
  const seen = new Set<string>();
  const unique: Array<{ group: string; text: string; complete: boolean }> = [];
  for (const item of items) {
    const full = normalizeRequirementKey(item.group, item.text);
    const textOnly = normalizeRequirementKey("", item.text.replace(/^[^:]+:\s*/, ""));
    if (seen.has(full) || seen.has(textOnly)) continue;
    seen.add(full);
    seen.add(textOnly);
    unique.push({ group: item.group, text: item.text, complete: item.complete });
  }
  return unique;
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
