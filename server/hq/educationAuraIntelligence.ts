import { EDUCATION_LEGAL_IDENTITY } from "./educationIdentity";
import { BARBERS_APP_EDUCATIONAL_LABEL, EDUCATION_WATERMARK, pcsDoesNotCoverBarberCosmo } from "./educationRegulatory";
import { buildEducationFundingFramework } from "./educationGrantFramework";
import { evaluateActivationGates } from "./educationGates";

export async function buildEducationAuraIntelligence(query = "education workforce") {
  const [funding, gates] = await Promise.all([buildEducationFundingFramework(), evaluateActivationGates()]);
  let memoryFacts: Array<{ statement: string; verified: boolean; source: string }> = [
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

  try {
    const { retrieveOrganizationalMemory } = await import("./auraOrganizationalMemory");
    const mem = await retrieveOrganizationalMemory(query);
    for (const fact of mem.facts.slice(0, 8)) {
      memoryFacts.push({
        statement: fact.statement,
        verified: fact.citation.verified,
        source: fact.citation.source,
      });
    }
  } catch {
    memoryFacts.push({
      statement: "Organizational memory module not queried this pass (table or engine unavailable).",
      verified: false,
      source: "gap",
    });
  }

  const fakeAwards = funding.opportunities.filter((o) => o.awarded || o.received);
  return {
    watermark: EDUCATION_WATERMARK,
    productionReady: false,
    query,
    facts: memoryFacts,
    grantCenterRead: funding.opportunities.filter((o) => o.source === "grant_center").length,
    packetRows: funding.opportunities.filter((o) => o.source === "school_packet").length,
    opportunities: funding.requestedVsAwardedVsReceivedVsUnfunded,
    noFakeAwards: fakeAwards.length === 0 || fakeAwards.every((o) => o.source === "grant_center"),
    inventedAwardsForbidden: true,
    gates: {
      officialTranscripts: gates.officialTranscripts,
      liveTuition: gates.liveTuition,
      stateApprovedCopy: gates.stateApprovedCopy,
    },
    speechSummary: `${EDUCATION_WATERMARK}. Three proposed schools. PCS does not cover barber or cosmetology. Grant rows are requested/unfunded/past unless Grant Center stores an award. Restricted funds are not payroll.`,
  };
}
