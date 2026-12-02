/**
 * Official Foundant GLM investigation helpers.
 * Grantmaker Data Set API is documented; a public applicant API is UNVERIFIED.
 * Never reverse-engineers login. Never stores portal passwords.
 */
import { createHmac } from "node:crypto";
import { FOUNDANT_APPLICANT_API_INVESTIGATION, isAuthenticatedSynchronizationVerified } from "../../shared/privateFoundationConnection";

export const FOUNDANT_GLM_DATASET_URL = "https://www.grantinterface.com/API/DataSet/GetData";

/** Named env keys only — values stay in the host environment, never SQL or git. */
export const FOUNDANT_GLM_API_KEY_ENV = "FOUNDANT_GLM_API_KEY";
export const FOUNDANT_GLM_API_SECRET_ENV = "FOUNDANT_GLM_API_SECRET";

export function foundantApplicantApiStatus() {
  return FOUNDANT_APPLICANT_API_INVESTIGATION;
}

export function foundantGlmCredentialsPresent(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(String(env[FOUNDANT_GLM_API_KEY_ENV] ?? "").trim() && String(env[FOUNDANT_GLM_API_SECRET_ENV] ?? "").trim());
}

export function buildFoundantGlmDataSetRequest(opts: {
  apiKey: string;
  apiSecretHex: string;
  timestampSeconds: number;
}): { url: string; method: "POST"; headers: Record<string, string>; body: string } {
  const body = `{"timestamp":${opts.timestampSeconds}}`;
  const secret = Buffer.from(opts.apiSecretHex, "hex");
  const signature = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  return {
    url: FOUNDANT_GLM_DATASET_URL,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "GLM-API-Key": opts.apiKey,
      "GLM-API-Signature": signature,
    },
    body,
  };
}

/**
 * Applicant Authenticated Synchronization Verified requires an official *applicant* API 200.
 * The grantmaker Data Set API does not qualify.
 */
export function applicantAuthSyncFromFoundantInvestigation(opts: {
  officialApplicantApiHttpStatus: number | null;
  usedOfficialApplicantAuth: boolean;
}): boolean {
  return isAuthenticatedSynchronizationVerified({
    officialApplicantApiHttpStatus: opts.officialApplicantApiHttpStatus,
    usedOfficialAuth: opts.usedOfficialApplicantAuth,
  });
}

export async function probeFoundantGlmDataSetApi(opts: {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}): Promise<{
  attempted: boolean;
  httpStatus: number | null;
  ok: boolean;
  audience: "grantmaker_dataset";
  applicantApi: "UNVERIFIED";
  error?: string;
}> {
  const env = opts.env ?? process.env;
  const key = String(env[FOUNDANT_GLM_API_KEY_ENV] ?? "").trim();
  const secret = String(env[FOUNDANT_GLM_API_SECRET_ENV] ?? "").trim();
  if (!key || !secret) {
    return {
      attempted: false,
      httpStatus: null,
      ok: false,
      audience: "grantmaker_dataset",
      applicantApi: "UNVERIFIED",
      error: "FOUNDANT_GLM_API_KEY / FOUNDANT_GLM_API_SECRET not set — grantmaker Data Set probe skipped",
    };
  }
  const req = buildFoundantGlmDataSetRequest({
    apiKey: key,
    apiSecretHex: secret,
    timestampSeconds: Math.floor(Date.now() / 1000),
  });
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: AbortSignal.timeout(15_000),
    });
    return {
      attempted: true,
      httpStatus: res.status,
      ok: res.status === 200,
      audience: "grantmaker_dataset",
      applicantApi: "UNVERIFIED",
      error: res.status === 200 ? undefined : `Grantmaker Data Set API HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      attempted: true,
      httpStatus: null,
      ok: false,
      audience: "grantmaker_dataset",
      applicantApi: "UNVERIFIED",
      error: err instanceof Error ? err.message : "Grantmaker Data Set probe failed",
    };
  }
}
