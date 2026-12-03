/**
 * Founder-only proposed school administration plans.
 * Persistent HQ SQLite. Not NJ approval, ETPL, enrollment, tuition, or credentials.
 */
import { getDb } from "../db";
import { educationCenterStatusPayload } from "./educationFlag";
import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";
import {
  BOARD_COSMO_REGULATOR,
  EDUCATION_SCHOOLS,
  EDUCATION_WATERMARK,
  TECHNOLOGY_REGULATOR,
  type EducationSchoolSlug,
} from "./educationRegulatory";
import { educationId, ensureEducationTables } from "./educationSchema";

export const EDUCATION_SCHOOL_KEYS = ["technology", "barbering", "cosmetology"] as const;

export const ADMIN_PLAN_DOMAINS = [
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

export type AdminPlanDomain = (typeof ADMIN_PLAN_DOMAINS)[number];

const DOMAIN_MAX = 20_000;

export type ProposedAdminPlan = {
  schoolKey: EducationSchoolSlug;
  schoolName: string;
  watermark: typeof EDUCATION_WATERMARK;
  approved: false;
  publicEnrollment: false;
  liveTuition: false;
  officialTranscripts: false;
  credentials: false;
  realStudentRecords: false;
  domains: Record<AdminPlanDomain, string>;
  updatedAt: string | null;
  updatedByRole: string | null;
};

export function resolveEducationSchoolKey(input: string | undefined | null): EducationSchoolSlug | null {
  const k = String(input ?? "").toLowerCase().trim();
  if ((EDUCATION_SCHOOL_KEYS as readonly string[]).includes(k)) return k as EducationSchoolSlug;
  return null;
}

function emptyDomains(): Record<AdminPlanDomain, string> {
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

function schoolCatalog(schoolKey: EducationSchoolSlug) {
  return EDUCATION_SCHOOLS.find((s) => s.slug === schoolKey)!;
}

function emptyPlan(schoolKey: EducationSchoolSlug): ProposedAdminPlan {
  const school = schoolCatalog(schoolKey);
  return {
    schoolKey,
    schoolName: school.name,
    watermark: EDUCATION_WATERMARK,
    approved: false,
    publicEnrollment: false,
    liveTuition: false,
    officialTranscripts: false,
    credentials: false,
    realStudentRecords: false,
    domains: emptyDomains(),
    updatedAt: null,
    updatedByRole: null,
  };
}

function parseDomains(raw: unknown): Record<AdminPlanDomain, string> {
  const domains = emptyDomains();
  if (!raw || typeof raw !== "object") return domains;
  const rec = raw as Record<string, unknown>;
  for (const key of ADMIN_PLAN_DOMAINS) {
    const value = rec[key];
    if (typeof value === "string") {
      domains[key] = value.slice(0, DOMAIN_MAX);
    }
  }
  return domains;
}

export function sanitizePlanDomains(input: unknown): Record<AdminPlanDomain, string> {
  return parseDomains(input);
}

export async function getProposedAdminPlan(schoolKey: EducationSchoolSlug): Promise<ProposedAdminPlan> {
  await ensureEducationTables();
  const db = await getDb();
  const row = await db.get<{ body_json: string; updated_at: string; updated_by_role: string | null }>(
    "SELECT body_json, updated_at, updated_by_role FROM hq_edu_admin_plans WHERE school_slug = ?",
    schoolKey,
  );
  const base = emptyPlan(schoolKey);
  if (!row) return base;
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(row.body_json);
  } catch {
    parsed = {};
  }
  const domainsSource =
    parsed && typeof parsed === "object" && "domains" in (parsed as object)
      ? (parsed as { domains: unknown }).domains
      : parsed;
  return {
    ...base,
    domains: parseDomains(domainsSource),
    updatedAt: row.updated_at,
    updatedByRole: row.updated_by_role,
  };
}

export async function saveProposedAdminPlan(opts: {
  schoolKey: EducationSchoolSlug;
  domains: unknown;
  role: string;
}): Promise<ProposedAdminPlan> {
  await ensureEducationTables();
  const db = await getDb();
  const now = new Date().toISOString();
  const domains = sanitizePlanDomains(opts.domains);
  const schoolRow = await db.get<{ id: string }>("SELECT id FROM hq_edu_schools WHERE slug = ?", opts.schoolKey);
  const body = JSON.stringify({
    watermark: EDUCATION_WATERMARK,
    approved: false,
    domains,
  });
  const existing = await db.get<{ id: string }>("SELECT id FROM hq_edu_admin_plans WHERE school_slug = ?", opts.schoolKey);
  if (existing) {
    await db.run(
      `UPDATE hq_edu_admin_plans
       SET body_json = ?, status = ?, updated_by_role = ?, updated_at = ?, school_id = COALESCE(?, school_id)
       WHERE school_slug = ?`,
      body,
      EDUCATION_WATERMARK,
      opts.role,
      now,
      schoolRow?.id ?? null,
      opts.schoolKey,
    );
  } else {
    await db.run(
      `INSERT INTO hq_edu_admin_plans
        (id, school_slug, school_id, body_json, status, updated_by_role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      educationId(),
      opts.schoolKey,
      schoolRow?.id ?? null,
      body,
      EDUCATION_WATERMARK,
      opts.role,
      now,
      now,
    );
  }
  await db.run(
    `INSERT INTO hq_edu_audit (id, action, actor_role, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
    educationId(),
    "save_proposed_admin_plan",
    opts.role,
    JSON.stringify({ schoolKey: opts.schoolKey, watermark: EDUCATION_WATERMARK }),
    now,
  );
  return getProposedAdminPlan(opts.schoolKey);
}

export async function getSchoolAdminPortal(schoolKey: EducationSchoolSlug, role = "founder") {
  const school = schoolCatalog(schoolKey);
  const plan = await getProposedAdminPlan(schoolKey);
  const db = await getDb();
  const schoolRow = await db.get("SELECT * FROM hq_edu_schools WHERE slug = ?", schoolKey);
  const schoolId = (schoolRow as { id?: string } | undefined)?.id;
  const campuses = schoolId
    ? await db.all("SELECT * FROM hq_edu_campuses WHERE school_id = ?", schoolId)
    : [];
  const programs = schoolId
    ? await db.all("SELECT * FROM hq_edu_programs WHERE school_id = ?", schoolId)
    : school.programs;
  const faculty = schoolId ? await db.all("SELECT * FROM hq_edu_faculty WHERE school_id = ?", schoolId) : [];
  const inventory = schoolId ? await db.all("SELECT * FROM hq_edu_inventory WHERE school_id = ?", schoolId) : [];
  const budgetLines = schoolId ? await db.all("SELECT * FROM hq_edu_budget_lines WHERE school_id = ?", schoolId) : [];
  const compliance = schoolId
    ? await db.all("SELECT * FROM hq_edu_compliance_items WHERE school_id = ?", schoolId)
    : [];
  void role;
  return {
    ...educationCenterStatusPayload(),
    identity: EDUCATION_LEGAL_IDENTITY,
    schoolKey,
    schoolName: school.name,
    regulatorKey: school.regulator,
    regulator:
      school.regulator === TECHNOLOGY_REGULATOR.key ? TECHNOLOGY_REGULATOR.label : BOARD_COSMO_REGULATOR.label,
    watermark: EDUCATION_WATERMARK,
    approved: false,
    independent: true,
    catalogPrograms: school.programs,
    schoolRow: schoolRow ?? null,
    campuses,
    programs,
    faculty,
    inventory,
    budgetLines,
    compliance,
    plan,
    liveOps: {
      publicEnrollment: false,
      liveTuition: false,
      officialTranscripts: false,
      credentials: false,
      realStudentRecords: false,
    },
  };
}
