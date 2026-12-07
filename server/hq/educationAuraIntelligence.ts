import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";
import { BARBERS_APP_EDUCATIONAL_LABEL, EDUCATION_WATERMARK, pcsDoesNotCoverBarberCosmo } from "./educationRegulatory";
import { buildEducationFundingFramework } from "./educationGrantFramework";
import { evaluateActivationGates } from "./educationGates";
import {
  canReadEducationCompliance,
  canReadEducationFinance,
  canReadStudentRecords,
} from "./educationSisSecurity";
import { getDb } from "../db";
import { readAuraPcsReadinessFromHq } from "./educationPcsExport";
import { readAuraBoardReadinessFromHq } from "./educationSchoolPackageExport";

const SIS_LEAK_RE = /\bSYN-\d{3}\b|student_code|hq_edu_students|synthetic student/i;

export async function buildEducationAuraIntelligence(query = "education workforce", viewer?: { role?: string }) {
  const role = viewer?.role ?? "";
  const maySis = canReadStudentRecords(role);
  const mayGrants = canReadEducationFinance(role);
  const mayCompliance = canReadEducationCompliance(role);
  const gates = await evaluateActivationGates();

  let memoryFacts: Array<{ statement: string; verified: boolean; source: string; sis?: boolean; grants?: boolean }> = [
    {
      statement: `${EDUCATION_LEGAL_IDENTITY.legalName}, NJ ${EDUCATION_LEGAL_IDENTITY.njEntityId}, formed ${EDUCATION_LEGAL_IDENTITY.formed}, EIN ${EDUCATION_LEGAL_IDENTITY.ein}. No second corporation or EIN.`,
      verified: true,
      source: "educationIdentity / grant-readiness packet",
    },
    {
      statement: "Founder-verified New Jersey annual report for 2027 filed December 2, 2026. BRC, certified corporate standing, and SAM remain UNVERIFIED and are not implied by the annual report.",
      verified: true,
      source: "Founder-verified filing fact; BRC/SAM/standing separately unverified",
    },
    {
      statement: "All schools and programs are PROPOSED — NOT APPROVED. No PCS, ETPL, or Board school license is claimed.",
      verified: true,
      source: "educationRegulatory",
    },
    {
      statement: "NJ PCS / ETPL does not cover Barbering or Cosmetology. Those schools follow N.J.A.C. 13:28 Board of Cosmetology and Hairstyling.",
      verified: pcsDoesNotCoverBarberCosmo(),
      source: "N.J.A.C. 13:28 vs 12:41",
    },
    {
      statement: BARBERS_APP_EDUCATIONAL_LABEL.label,
      verified: true,
      source: "read-only Barbers product label",
    },
  ];

  if (maySis) {
    try {
      const db = await getDb();
      const codes = (await db.all(
        "SELECT student_code FROM hq_edu_students WHERE synthetic = 1 ORDER BY student_code",
      )) as Array<{ student_code: string }>;
      if (codes.length) {
        memoryFacts.push({
          statement: `Authorized SIS review codes: ${codes.map((c) => c.student_code).join(", ")}. Synthetic only.`,
          verified: true,
          source: "hq_edu_students",
          sis: true,
        });
      }
    } catch {
      /* tables optional */
    }
  }

  if (mayCompliance && !maySis) {
    memoryFacts.push({
      statement: "Compliance view is limited to licensing readiness. Student information system records are not included.",
      verified: true,
      source: "education RBAC",
    });
  }

  try {
    const { retrieveOrganizationalMemory } = await import("./auraOrganizationalMemory");
    const mem = await retrieveOrganizationalMemory(query);
    for (const fact of mem.facts.slice(0, 8)) {
      const sisLike = SIS_LEAK_RE.test(fact.statement);
      const grantLike = /grant|award|NOFO|funder/i.test(fact.statement);
      if (sisLike && !maySis) continue;
      if (grantLike && !mayGrants) continue;
      memoryFacts.push({
        statement: fact.statement,
        verified: fact.citation.verified,
        source: fact.citation.source,
        sis: sisLike,
        grants: grantLike,
      });
    }
  } catch {
    memoryFacts.push({
      statement: "Organizational memory module not queried this pass (table or engine unavailable).",
      verified: false,
      source: "gap",
    });
  }

  const funding = mayGrants
    ? await buildEducationFundingFramework()
    : {
        opportunities: [] as Array<{ awarded?: boolean; received?: boolean; source?: string }>,
        requestedVsAwardedVsReceivedVsUnfunded: [] as unknown[],
        redacted: true as const,
      };
  const fakeAwards = funding.opportunities.filter((o) => o.awarded || o.received);
  const publicQuery = maySis || !SIS_LEAK_RE.test(query) ? query : "education workforce";
  const pcsReadiness = await readAuraPcsReadinessFromHq();
  const boardReadiness = await readAuraBoardReadinessFromHq("barbering");
  return {
    watermark: EDUCATION_WATERMARK,
    productionReady: false,
    query: publicQuery,
    role,
    sisAuthorized: maySis,
    grantsAuthorized: mayGrants,
    complianceAuthorized: mayCompliance,
    facts: memoryFacts,
    grantCenterRead: mayGrants ? funding.opportunities.filter((o) => o.source === "grant_center").length : 0,
    packetRows: mayGrants ? funding.opportunities.filter((o) => o.source === "school_packet").length : 0,
    opportunities: mayGrants ? funding.requestedVsAwardedVsReceivedVsUnfunded : [],
    noFakeAwards: fakeAwards.length === 0 || fakeAwards.every((o) => o.source === "grant_center"),
    inventedAwardsForbidden: true,
    pcsReadiness: {
      ...pcsReadiness,
      autoSubmit: false,
      auraExecutiveTasksEnabled: false,
    },
    boardReadiness: {
      ...boardReadiness,
      autoSubmit: false,
      auraExecutiveTasksEnabled: false,
      pathway: "board_cosmetology",
    },
    gates: {
      officialTranscripts: gates.officialTranscripts,
      liveTuition: gates.liveTuition,
      stateApprovedCopy: gates.stateApprovedCopy,
      globalSoftwareFlagsNeverApprove: gates.globalSoftwareFlagsNeverApprove,
    },
    speechSummary: mayGrants
      ? `${EDUCATION_WATERMARK}. Three proposed schools. PCS does not cover barber or cosmetology. Grant rows are requested/unfunded/past unless Grant Center stores an award. Restricted funds are not payroll.`
      : `${EDUCATION_WATERMARK}. Three proposed schools. Grant details are redacted for this education role.`,
  };
}
