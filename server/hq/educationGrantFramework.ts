/**
 * Per-school startup budget categories + Grant Center allowable-cost assessment.
 * Reads Grant Center when tables exist. Never invents awards or pre-award spend.
 */
import { getDb } from "../db";
import { evaluateGrantAllowableCostRecovery } from "./grantAllowableCostRecovery";
import { EDUCATION_WATERMARK } from "./educationRegulatory";
import { isQaOpportunityRecord } from "./grantQaFixtureQuarantine";
import { GRANT_CENTER_OPPORTUNITY_SQL } from "./grantRecurringFundingEngine";

export type MoneyStatus =
  | "potential"
  | "requested"
  | "awards"
  | "received"
  | "unfunded"
  | "deadline_past"
  | "no_go"
  | "draft_not_submitted";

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
    moneyStatus: "deadline_past" as MoneyStatus,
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
    moneyStatus: "no_go" as MoneyStatus,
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
    moneyStatus: "draft_not_submitted" as MoneyStatus,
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
    moneyStatus: "unfunded" as MoneyStatus,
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
    moneyStatus: "potential" as MoneyStatus,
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

function classifyGrantMoney(row: Record<string, unknown>): {
  requested: boolean;
  awarded: boolean;
  received: boolean;
  unfunded: boolean;
  moneyStatus: MoneyStatus;
} {
  const funding = String(row.funding_status ?? row.status ?? "").toLowerCase();
  const received = funding === "received" || funding === "received_revenue";
  const awarded = funding === "awarded";
  const requested = funding === "in_progress" || funding === "submitted" || funding === "eligible";
  const unfunded = funding === "declined" || funding === "closed";
  const moneyStatus: MoneyStatus = received
    ? "received"
    : awarded
      ? "awards"
      : requested
        ? "requested"
        : unfunded
          ? "unfunded"
          : "potential";
  return { requested, awarded, received, unfunded, moneyStatus };
}

function isFixtureGrantRow(row: Record<string, unknown>): boolean {
  const source = String(row.source_type ?? "");
  const importStatus = String(row.import_status ?? "");
  if (source === "dev_seed" || importStatus === "seed" || importStatus === "static" || importStatus === "rss_fallback") {
    return true;
  }
  return isQaOpportunityRecord(row);
}

function grantCenterWantedColumns(): string[] {
  const fromBriefing = GRANT_CENTER_OPPORTUNITY_SQL
    .replace(/^SELECT\s+/i, "")
    .replace(/\s+FROM\s+grant_opportunities\s*$/i, "")
    .split(",")
    .map((column) => column.trim());
  return [...new Set([...fromBriefing, "url", "import_status", "is_live"])];
}

export async function readGrantCenterEducationRows(): Promise<{
  rows: EducationGrantRow[];
  liveReadFailed: boolean;
  liveReadError: string | null;
}> {
  try {
    const db = await getDb();
    const info = await db.all("SELECT name FROM pragma_table_info('grant_opportunities')");
    const names = new Set(
      (info as Array<{ name?: unknown }>).map((row) => String(row.name ?? "")).filter(Boolean),
    );
    if (!names.has("id")) throw new Error("grant_opportunities is not available");
    const columns = grantCenterWantedColumns().filter((column) => names.has(column));
    const statement = `SELECT ${columns.join(", ")} FROM grant_opportunities`;
    if (!/^SELECT\b/i.test(statement) || /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER)\b/i.test(statement)) {
      throw new Error("Education Grant Center read is SELECT only");
    }
    const raw = (await db.all(statement)) as Record<string, unknown>[];
    const rows = raw
      .filter((row) => !isFixtureGrantRow(row))
      .slice(0, 50)
      .map((row) => {
        const money = classifyGrantMoney(row);
        return {
          id: `gc-${String(row.id)}`,
          title: String(row.title ?? "Untitled"),
          source: "grant_center" as const,
          officialUrl: row.url ? String(row.url) : null,
          deadline: row.deadline ? String(row.deadline) : row.close_date ? String(row.close_date) : null,
          eligibilityAsStated:
            [row.funder, row.description, row.eligibility].filter(Boolean).map(String).join(" — ").slice(0, 500) ||
            "As stored in Grant Center; keyword match is not a gate pass.",
          ...money,
          restrictedVsPayroll: restrictedIsNotPayroll(),
          notes: "Grant Center row as stored (schema-aware SELECT). Education module does not invent awards. Awarded ≠ school approval.",
        };
      });
    return { rows, liveReadFailed: false, liveReadError: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Grant Center records could not be read.";
    return { rows: [], liveReadFailed: true, liveReadError: message };
  }
}

export const FUNDING_PRIORITIES = [
  "existing_ifcdc_operations",
  "hr_payroll",
  "workforce",
  "curriculum",
  "equipment",
] as const;

export async function buildEducationFundingFramework() {
  const db = await getDb();
  let budgets: unknown[] = [];
  try {
    budgets = await db.all(
      `SELECT b.*, s.slug as school_slug, s.name as school_name
       FROM hq_edu_budget_lines b JOIN hq_edu_schools s ON s.id = b.school_id`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Education budget lines could not be read.";
    return {
      watermark: EDUCATION_WATERMARK,
      productionReady: false,
      liveReadFailed: true,
      liveReadError: message,
      requestedVsAwardedVsReceivedVsUnfunded: PACKET_ROWS.map((o) => ({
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
      opportunities: PACKET_ROWS,
      assessments: [],
      budgetLines: [],
      independentBudgetsBySchool: {},
      categories: STARTUP_BUDGET_CATEGORIES,
      fundingPriorities: FUNDING_PRIORITIES,
      restrictedIsNotPayroll: restrictedIsNotPayroll(),
      neverAutoSubmit: true,
      schemaAwareGrantSelect: GRANT_CENTER_OPPORTUNITY_SQL,
      pcsGrantResearchInput: await (async () => {
        try {
          const { buildTechnologyPcsGrantResearchInput } = await import("./educationPcsExport");
          return await buildTechnologyPcsGrantResearchInput();
        } catch {
          return null;
        }
      })(),
      barberingGrantResearchInput: await (async () => {
        try {
          const { getProposedAdminPlan } = await import("./educationAdminPlans");
          const { buildBoardGrantResearchInput } = await import("./educationSchoolPackageExport");
          const plan = await getProposedAdminPlan("barbering");
          return await buildBoardGrantResearchInput("barbering", plan.domains);
        } catch {
          return null;
        }
      })(),
      proposedPlanningIsNotAnAward: true,
    };
  }
  const grantCenter = await readGrantCenterEducationRows();
  const { buildTechnologyPcsGrantResearchInput } = await import("./educationPcsExport");
  const { getProposedAdminPlan } = await import("./educationAdminPlans");
  const { buildBoardGrantResearchInput } = await import("./educationSchoolPackageExport");
  const pcsGrantResearchInput = await buildTechnologyPcsGrantResearchInput();
  const barberingPlan = await getProposedAdminPlan("barbering");
  const barberingGrantResearchInput = await buildBoardGrantResearchInput("barbering", barberingPlan.domains);
  const opportunities = [...PACKET_ROWS, ...grantCenter.rows];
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

  const independentBudgetsBySchool: Record<string, unknown[]> = {};
  for (const line of budgets as Array<{ school_slug?: string }>) {
    const slug = String(line.school_slug ?? "unknown");
    independentBudgetsBySchool[slug] ??= [];
    independentBudgetsBySchool[slug].push(line);
  }

  return {
    watermark: EDUCATION_WATERMARK,
    productionReady: false,
    liveReadFailed: grantCenter.liveReadFailed,
    liveReadError: grantCenter.liveReadError,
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
    independentBudgetsBySchool,
    categories: STARTUP_BUDGET_CATEGORIES,
    fundingPriorities: FUNDING_PRIORITIES,
    restrictedIsNotPayroll: restrictedIsNotPayroll(),
    neverAutoSubmit: true,
    schemaAwareGrantSelect: GRANT_CENTER_OPPORTUNITY_SQL,
    pcsGrantResearchInput,
    barberingGrantResearchInput,
    proposedPlanningIsNotAnAward: true,
  };
}
