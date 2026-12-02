import { getDb } from "../db";
import { hasPermission } from "./enterpriseRoles";
import { EDUCATION_WATERMARK } from "./educationRegulatory";

export type EducationFlagKey =
  | "public_enrollment"
  | "live_tuition_collection"
  | "official_transcripts"
  | "issue_credentials"
  | "state_approved_copy"
  | "regulatory_verified"
  | "founder_approved";

export type GateDecision = {
  allowed: false;
  code: string;
  message: string;
  watermark: typeof EDUCATION_WATERMARK;
};

export async function readEducationFlags(): Promise<Record<EducationFlagKey, boolean>> {
  const db = await getDb();
  const rows = (await db.all("SELECT flag_key, enabled FROM hq_edu_activation_flags")) as {
    flag_key: string;
    enabled: number;
  }[];
  const map = Object.fromEntries(rows.map((r) => [r.flag_key, r.enabled === 1])) as Record<string, boolean>;
  return {
    public_enrollment: Boolean(map.public_enrollment),
    live_tuition_collection: Boolean(map.live_tuition_collection),
    official_transcripts: Boolean(map.official_transcripts),
    issue_credentials: Boolean(map.issue_credentials),
    state_approved_copy: Boolean(map.state_approved_copy),
    regulatory_verified: Boolean(map.regulatory_verified),
    founder_approved: Boolean(map.founder_approved),
  };
}

export function staffMayFounderApprove(role: string): boolean {
  if (role === "owner") return true;
  return hasPermission(role, "hq.education.approve");
}

export function denyPublicEnrollment(): GateDecision {
  return {
    allowed: false,
    code: "public_enrollment_blocked",
    message: "Public enrollment is blocked until regulatory_verified and founder_approved flags are set. Schools remain PROPOSED — NOT APPROVED.",
    watermark: EDUCATION_WATERMARK,
  };
}

export function denyLiveTuition(): GateDecision {
  return {
    allowed: false,
    code: "live_tuition_blocked",
    message: "Cannot collect live tuition or aid. No payments provider is invoked. Restricted awards ≠ payroll.",
    watermark: EDUCATION_WATERMARK,
  };
}

export function denyOfficialTranscript(): GateDecision {
  return {
    allowed: false,
    code: "official_transcript_blocked",
    message: "Cannot issue an official transcript until regulatory_verified and founder_approved flags are both true.",
    watermark: EDUCATION_WATERMARK,
  };
}

export function denyCredentials(): GateDecision {
  return {
    allowed: false,
    code: "credentials_blocked",
    message: "Cannot issue school credentials or diplomas. Faculty records are internal drafts only.",
    watermark: EDUCATION_WATERMARK,
  };
}

export function denyStateApprovedCopy(): GateDecision {
  return {
    allowed: false,
    code: "state_approved_copy_blocked",
    message: "Cannot publish or represent 'state approved' copy. PCS does not cover Board barber/cosmo schools.",
    watermark: EDUCATION_WATERMARK,
  };
}

export async function evaluateActivationGates() {
  const flags = await readEducationFlags();
  const dual = flags.regulatory_verified && flags.founder_approved;
  return {
    flags,
    productionReady: false,
    watermark: EDUCATION_WATERMARK,
    publicEnrollment: dual && flags.public_enrollment,
    liveTuition: dual && flags.live_tuition_collection,
    officialTranscripts: dual && flags.official_transcripts,
    issueCredentials: dual && flags.issue_credentials,
    stateApprovedCopy: dual && flags.state_approved_copy,
    blocked: {
      publicEnrollment: denyPublicEnrollment(),
      liveTuition: denyLiveTuition(),
      officialTranscript: denyOfficialTranscript(),
      credentials: denyCredentials(),
      stateApprovedCopy: denyStateApprovedCopy(),
    },
  };
}

export async function assertOfficialTranscriptAllowed(): Promise<GateDecision | null> {
  const g = await evaluateActivationGates();
  if (!g.officialTranscripts) return denyOfficialTranscript();
  return null;
}

export async function assertLiveTuitionAllowed(): Promise<GateDecision | null> {
  const g = await evaluateActivationGates();
  if (!g.liveTuition) return denyLiveTuition();
  return null;
}

export async function assertPublicEnrollmentAllowed(): Promise<GateDecision | null> {
  const g = await evaluateActivationGates();
  if (!g.publicEnrollment) return denyPublicEnrollment();
  return null;
}

export async function assertCredentialsAllowed(): Promise<GateDecision | null> {
  const g = await evaluateActivationGates();
  if (!g.issueCredentials) return denyCredentials();
  return null;
}

export async function assertStateApprovedCopyAllowed(): Promise<GateDecision | null> {
  const g = await evaluateActivationGates();
  if (!g.stateApprovedCopy) return denyStateApprovedCopy();
  return null;
}
