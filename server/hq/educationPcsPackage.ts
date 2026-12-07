/**
 * Founder-only NJ PCS application package for IFCDC School of Technology.
 * Proposed 100% online. Not approval, not submission, not enrollment, not tuition.
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EDUCATION_WATERMARK } from "./educationRegulatory";

export const PCS_PACKAGE_SCHOOL = "technology" as const;

export const PCS_PACKAGE_SECTIONS = [
  { id: "operationalPlan", number: 1, label: "Online operational plan", file: "01-online-operational-plan.md" },
  { id: "curriculum", number: 2, label: "Curriculum and course outlines", file: "02-curriculum-and-outlines.md" },
  { id: "hoursTuition", number: 3, label: "Hours and tuition (proposed)", file: "03-hours-and-tuition.md" },
  { id: "staffing", number: 4, label: "Instructor qualifications", file: "04-instructor-qualifications.md" },
  { id: "lms", number: 5, label: "Online LMS requirements", file: "05-online-lms-requirements.md" },
  { id: "catalogAgreements", number: 6, label: "Catalog, agreement, refund", file: "06-catalog-enrollment-refund.md" },
  { id: "attendanceRecords", number: 7, label: "Attendance, exams, records", file: "07-attendance-exams-records.md" },
  { id: "bondInsurance", number: 8, label: "Bond and insurance", file: "08-bond-and-insurance.md" },
  { id: "startupBudget", number: 9, label: "Startup operating budget", file: "09-startup-budget.md" },
  { id: "agencyDocuments", number: 10, label: "NJDOE, NJDOL, ETPL", file: "10-njdoe-njdol-etpl.md" },
] as const;

export type PcsPackageSectionId = (typeof PCS_PACKAGE_SECTIONS)[number]["id"];

const SECTION_MAX = 80_000;

export const PCS_LEGAL_CITATIONS = [
  {
    title: "N.J.A.C. 12:41-2.3 Pre-approval facilities inspection",
    url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-12-41-2-3",
    note: "Site-visit exception for schools offering instruction solely through correspondence, Internet, or other distance learning. Does not waive 12:41-2.2 application exhibits.",
  },
  {
    title: "N.J.A.C. 12:41-2.2 Application for initial approval",
    url: "https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-12-41-2-2",
    note: "TEU document list including physical address on bond, BRC, occupancy as appropriate, lease, floor plan.",
  },
  {
    title: "NJDOL Private Career School regulations PDF",
    url: "https://nj.gov/labor/forms_pdfs/coei/SAU/teu/PrivateCareerSchoolRegulations.pdf",
    note: "Official reprint of N.J.A.C. 12:41 including 12:41-2.3.",
  },
  {
    title: "PCS Initial Application Packet (R-10-2020)",
    url: "https://www.nj.gov/labor/forms_pdfs/coei/SAU/teu/PVS_Initial%20Application%20Packet.pdf",
    note: "DOL and DOE checklists, samples, fee $1,150, bond $20,000.",
  },
  {
    title: "NJDOE PCS initial application page",
    url: "https://www.nj.gov/education/cte/postsec/ppcs/initial.shtml",
    note: "Joint DOE/LWD process. Cosmetology/barber not a PCS program.",
  },
  {
    title: "N.J.A.C. 6A:19 Career and Technical Education",
    url: "https://www.nj.gov/education/code/current/title6a/chap19.pdf",
    note: "Subchapter 7 PCS instructional standards; 6A:19-7.4 facility verification has no distance exception in text.",
  },
  {
    title: "NJDOL Training Providers / IGX / ETPL",
    url: "https://nj.gov/labor/research-info/ori/coei/providers.shtml",
    note: "Initial PCS includes ETPL. Fire certificate for in-person instruction locations only (FAQ).",
  },
] as const;

function pcsOnlineDir(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "../../Documents/products/ifcdc-school/pcs-online");
}

function emptyPackage(): Record<PcsPackageSectionId, string> {
  return {
    operationalPlan: "",
    curriculum: "",
    hoursTuition: "",
    staffing: "",
    lms: "",
    catalogAgreements: "",
    attendanceRecords: "",
    bondInsurance: "",
    startupBudget: "",
    agencyDocuments: "",
  };
}

export function defaultPcsPackageSections(): Record<PcsPackageSectionId, string> {
  const out = emptyPackage();
  const dir = pcsOnlineDir();
  for (const section of PCS_PACKAGE_SECTIONS) {
    const filePath = path.join(dir, section.file);
    if (!existsSync(filePath)) continue;
    try {
      out[section.id] = readFileSync(filePath, "utf8").slice(0, SECTION_MAX);
    } catch {
      out[section.id] = "";
    }
  }
  return out;
}

export function sanitizePcsPackage(input: unknown): Record<PcsPackageSectionId, string> {
  const base = emptyPackage();
  if (!input || typeof input !== "object") return base;
  const rec = input as Record<string, unknown>;
  for (const section of PCS_PACKAGE_SECTIONS) {
    const value = rec[section.id];
    if (typeof value === "string") {
      base[section.id] = value.slice(0, SECTION_MAX);
    }
  }
  return base;
}

export function mergePcsPackage(
  saved: unknown,
  incoming: unknown | undefined,
): Record<PcsPackageSectionId, string> {
  const defaults = defaultPcsPackageSections();
  const fromDb = sanitizePcsPackage(saved);
  const merged = { ...defaults };
  for (const section of PCS_PACKAGE_SECTIONS) {
    if (fromDb[section.id].trim()) merged[section.id] = fromDb[section.id];
  }
  if (incoming !== undefined) {
    const next = sanitizePcsPackage(incoming);
    for (const section of PCS_PACKAGE_SECTIONS) {
      merged[section.id] = next[section.id];
    }
  }
  return merged;
}

export function pcsWorkspacePayload(schoolKey: string, savedPackage: unknown) {
  const enabled = schoolKey === PCS_PACKAGE_SCHOOL;
  return {
    enabled,
    schoolKey,
    watermark: EDUCATION_WATERMARK,
    submitted: false,
    approved: false,
    publicEnrollment: false,
    liveTuition: false,
    instructionalModel: enabled ? "100_percent_online_proposed" : null,
    hold:
      schoolKey === "barbering"
        ? "ON HOLD for Board submission — not a school license. Founder may export the proposed administrative package. Pathway is N.J.A.C. 13:28 Board of Cosmetology and Hairstyling, not NJDOL TEU/PCS."
        : schoolKey === "cosmetology"
          ? "ON HOLD — Cosmetology package export UI is not enabled. The shared exporter accepts schoolKey=cosmetology (pathway board_cosmetology). Not submitted."
        : null,
    sections: enabled ? PCS_PACKAGE_SECTIONS.map((s) => ({ id: s.id, number: s.number, label: s.label })) : [],
    package: enabled ? mergePcsPackage(savedPackage, undefined) : emptyPackage(),
    citations: enabled ? PCS_LEGAL_CITATIONS : [],
    identityRule: "Existing IFCDC nonprofit only. No second corporation. No second EIN. BRC/SAM UNVERIFIED.",
  };
}
