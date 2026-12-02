/**
 * Per-school startup budget categories + Grant Center allowable-cost assessment.
 * Reads Grant Center when tables exist. Never invents awards or pre-award spend.
 */
import { getDb } from "../db";
import { evaluateGrantAllowableCostRecovery } from "./grantAllowableCostRecovery";
import { EDUCATION_WATERMARK } from "./educationRegulatory";

export type MoneyStatus = "potential_funding" | "requested" | "unfunded" | "deadline_past" | "no_go" | "draft_not_submitted";

export type EducationGrantRow = {
  id: string;
  title: string;
  source: "school_packet" | "grant_center";
  officialUrl: string | null;
  deadline: string | null;
  eligibilityAsStated: string;
  requested: boolean;
  awarded: boolean;
  received: boolean;
  unfunded: boolean;
  moneyStatus: MoneyStatus;
  restrictedVsPayroll: string;
  notes: string;
};

const PACKET_ROWS: EducationGrantRow[] = [
  {
    id: "packet-epa-ow-owm-26-03",
    title: "EPA-OW-OWM-26-03 water workforce Area 3",
    source: "school_packet",
    officialUrl: "https://www.grants.gov/search-results-detail/360123",
    deadline: "2026-10-15",
    eligibilityAsStated: "HQ GRANT-FOUNDER-CONVERSION.md: Founder GO to build, not submit; ready_to_submit = 0; not submitted. Water workforce — not IT PCS.",
    requested: true,
    awarded: false,
    received: false,
    unfunded: false,
    moneyStatus: "deadline_past",
    restrictedVsPayroll: "Restricted award funds ≠ unrestricted HQ payroll. No award exists.",
    notes: "Deadline past as of 2026-12-02. Not school startup. Not an award.",
  },
  {
    id: "packet-monmouth-cc-13-2027",
    title: "Monmouth CC-13-2027 mentoring",
    source: "school_packet",
    officialUrl: null,
    deadline: "2026-10-27",
    eligibilityAsStated: "FUNDING-OPERATIONAL-DASHBOARD-2026-10-11.md: NO-GO. Not PCS.",
    requested: false,
    awarded: false,
    received: false,
    unfunded: true,
    moneyStatus: "no_go",
    restrictedVsPayroll: "Published category amounts are not a request and not guaranteed.",
    notes: "Not School of Technology funding.",
  },
  {
    id: "packet-mlk-2027",
    title: "MLK 2027 mini-grant drafts",
    source: "school_packet",
    officialUrl: null,
    deadline: null,
    eligibilityAsStated: "Civic/mentoring drafts / send-not-transmitted. Not PCS.",
    requested: false,
    awarded: false,
    received: false,
    unfunded: true,
    moneyStatus: "draft_not_submitted",
    restrictedVsPayroll: "Draft local request figures are not treated as submitted or awarded.",
    notes: "Not an award.",
  },
  {
    id: "packet-wioa-etpl",
    title: "WIOA ITA / ETPL tuition",
    source: "school_packet",
    officialUrl: "https://nj.gov/labor/research-info/ori/coei/providers.shtml",
    deadline: null,
    eligibilityAsStated:
      "Providers not on ETPL shall not receive federal or State job training funds (My Career NJ / C:34:15C-10.2 as cited in school packet). IFCDC not ETPL.",
    requested: false,
    awarded: false,
    received: false,
    unfunded: true,
    moneyStatus: "unfunded",
    restrictedVsPayroll: "Cannot pay school payroll or tuition from WIOA ITA now.",
    notes: "Blocked until PCS/ETPL. Do not pre-award spend.",
  },
  {
    id: "packet-gos-501c3",
    title: "General operating as 501(c)(3) (not as a school)",
    source: "school_packet",
    officialUrl: null,
    deadline: null,
    eligibilityAsStated:
      "IFCDC is a 501(c)(3) on Letter 947 2025-11-06. NICRA none located. Charitable registration / Short Form Standing not found. Which GOS funders are open today: Unknown unless Grant Center rows exist.",
    requested: false,
    awarded: false,
    received: false,
    unfunded: true,
    moneyStatus: "potential_funding",
    restrictedVsPayroll: "Unrestricted gifts only may support general payroll. Restricted ≠ payroll.",
    notes: "Not a school approval. Not a listed open NOFO unless Grant Center supplies one.",
  },
];

export const STARTUP_BUDGET_CATEGORIES = [
  "pcs_application_fee",
  "pcs_tuition_bond_face",
  "pcs_bond_premium",
  "board_school_application_fee",
  "board_initial_license_fee_year1",
  "board_bond_face",
  "facility_lease",
  "facility_2750_sqft",
  "instructional_equipment",
  "equipment_clinic",
  "instructor_wages",
  "curriculum_development",
  "insurance_liability",
  "workers_compensation",
] as const;

export function restrictedIsNotPayroll(): string {
  return "Restricted award funds are not unrestricted HQ payroll. Personnel is allowable only if the awarded NOFO allows personnel and time is allocable. No pre-award spend.";
}

export async function readGrantCenterEducationRows(): Promise<EducationGrantRow[]> {
  const db = await getDb();
  try {
    const exists = await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM sqlite_master WHERE type='table' AND name='grant_opportunities'",
    );
    if (!exists?.c) return [];
    const rows = (await db.all(
      `SELECT id, title, funder, description, deadline, url, status, funding_status, amount_min, amount_max
       FROM grant_opportunities
       LIMIT 50`,
    )) as Array<Record<string, unknown>>;
    return rows.map((row) => {
      const funding = String(row.funding_status ?? row.status ?? "").toLowerCase();
      const awarded = funding === "awarded";
      const received = funding === "received" || funding === "received_revenue";
      return {
        id: `gc-${String(row.id)}`,
        title: String(row.title ?? "Untitled"),
        source: "grant_center" as const,
        officialUrl: row.url ? String(row.url) : null,
        deadline: row.deadline ? String(row.deadline) : null,
        eligibilityAsStated: [row.funder, row.description].filter(Boolean).map(String).join(" — ").slice(0, 500) || "As stored in Grant Center; keyword match is not a gate pass.",
        requested: funding === "in_progress" || funding === "submitted" || funding === "eligible",
        awarded,
        received,
        unfunded: funding === "declined" || funding === "closed",
        moneyStatus: awarded
          ? ("requested" as MoneyStatus)
          : received
            ? ("requested" as MoneyStatus)
            : funding === "submitted"
              ? ("requested" as MoneyStatus)
              : ("potential_funding" as MoneyStatus),
        restrictedVsPayroll: restrictedIsNotPayroll(),
        notes: "Grant Center row as stored. Education module does not invent awards. Awarded ≠ school approval.",
      };
    });
  } catch {
    return [];
  }
}

export async function buildEducationFundingFramework() {
  const db = await getDb();
  const budgets = await db.all(
    `SELECT b.*, s.slug as school_slug, s.name as school_name
     FROM hq_edu_budget_lines b JOIN hq_edu_schools s ON s.id = b.school_id`,
  );
  const grantCenter = await readGrantCenterEducationRows();
  const opportunities = [...PACKET_ROWS, ...grantCenter];
  const assessments = opportunities.map((opp) => {
    const recovery = evaluateGrantAllowableCostRecovery({
      title: opp.title,
      description: opp.eligibilityAsStated,
      requirements: opp.notes,
    });
    const payrollForced = recovery.recommended.some((r) => r.category === "payroll") && opp.awarded === false;
    return {
      opportunityId: opp.id,
      title: opp.title,
      allowable: recovery,
      payrollForcedIntoRestricted: false,
      payrollNote: payrollForced
        ? "Do not treat recommended payroll as funded. No award. Restricted ≠ payroll."
        : restrictedIsNotPayroll(),
      preAwardSpendAllowed: false,
    };
  });

  return {
    watermark: EDUCATION_WATERMARK,
    productionReady: false,
    requestedVsAwardedVsReceivedVsUnfunded: opportunities.map((o) => ({
      id: o.id,
      title: o.title,
      requested: o.requested,
      awarded: o.awarded,
      received: o.received,
      unfunded: o.unfunded,
      moneyStatus: o.moneyStatus,
      officialUrl: o.officialUrl,
      deadline: o.deadline,
    })),
    opportunities,
    assessments,
    budgetLines: budgets,
    categories: STARTUP_BUDGET_CATEGORIES,
    restrictedIsNotPayroll: restrictedIsNotPayroll(),
    neverAutoSubmit: true,
  };
}
