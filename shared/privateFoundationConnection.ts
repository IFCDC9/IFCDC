/**
 * Reusable Private Foundation Integration statuses.
 * These three states must never collapse into a single "connected" flag.
 */
export const PRIVATE_FOUNDATION_CONNECTION_STATUSES = [
  "Account Registered",
  "Public Discovery Connected",
  "Authenticated Synchronization Verified",
] as const;

export type PrivateFoundationConnectionStatus =
  (typeof PRIVATE_FOUNDATION_CONNECTION_STATUSES)[number];

export const FOUNDANT_APPLICANT_API_INVESTIGATION = {
  publicApplicantApi: "UNVERIFIED",
  grantmakerDataSetApi: {
    documented: true,
    audience: "GLM/SLM site administrators (grantmakers), Advanced license",
    officialArticle: "https://support.foundant.com/hc/en-us/articles/4404296012951-API-Data-Sets",
    endpoint: "https://www.grantinterface.com/API/DataSet/GetData",
    notAnApplicantApi: true,
  },
  applicantPortal: "https://www.grantinterface.com/Home/Logon",
  note:
    "Foundant GLM documents a grantmaker read-only CSV Data Set API (HMAC). No public applicant REST API was found. Applicant work stays human portal entry.",
} as const;

export function emptyConnectionFlags() {
  return {
    accountRegistered: false,
    publicDiscoveryConnected: false,
    authenticatedSynchronizationVerified: false,
  };
}

export function connectionStatusList(flags: {
  accountRegistered: boolean;
  publicDiscoveryConnected: boolean;
  authenticatedSynchronizationVerified: boolean;
}): PrivateFoundationConnectionStatus[] {
  const list: PrivateFoundationConnectionStatus[] = [];
  if (flags.accountRegistered) list.push("Account Registered");
  if (flags.publicDiscoveryConnected) list.push("Public Discovery Connected");
  if (flags.authenticatedSynchronizationVerified) list.push("Authenticated Synchronization Verified");
  return list;
}

export function isAuthenticatedSynchronizationVerified(input: {
  officialApplicantApiHttpStatus: number | null;
  usedOfficialAuth: boolean;
}): boolean {
  return input.usedOfficialAuth && input.officialApplicantApiHttpStatus === 200;
}
