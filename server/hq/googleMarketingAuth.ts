/**
 * Read-only Google access tokens for HQ Marketing SEO (GSC + GA4).
 * Prefer Render OIDC → GCP Workload Identity Federation (no private key).
 * Fallback: Founder-authorized SA JSON (path or JSON in env, never git) or OAuth refresh.
 * Lives in HQ Express. Never logs or returns token values.
 */
import { existsSync, readFileSync } from "node:fs";
import jwt from "jsonwebtoken";
import {
  AURA_MARKETING_SERVICE_ACCOUNT_EMAIL,
  assertReadonlyMarketingScopesOnly,
  auraMarketingImpersonationUrl,
  GOOGLE_MARKETING_ENV_NAMES,
  GOOGLE_OAUTH_TOKEN_URL,
  GOOGLE_READONLY_SCOPES,
  GOOGLE_STS_TOKEN_URL,
  impersonationUrlTargetsAuraMarketingSa,
  isOfficialGoogleIamCredentialsHttpsUrl,
  isOfficialGoogleOAuthTokenHttpsUrl,
  isOfficialGoogleStsHttpsUrl,
  wifProviderMatchesAuraMarketing,
} from "../../shared/marketingSeoConnection";

export { GOOGLE_OAUTH_TOKEN_URL, GOOGLE_STS_TOKEN_URL };
const SKEW_MS = 90_000;

type TokenSource = "wif" | "service_account" | "oauth";
type Provider = "gsc" | "ga4";

type CachedToken = {
  token: string;
  expiresAt: number;
  source: TokenSource;
};

const tokenCache = new Map<string, CachedToken>();

function envValue(...names: string[]): string {
  for (const name of names) {
    const v = process.env[name];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function cacheKey(provider: Provider, source: TokenSource): string {
  return `${provider}:${source}`;
}

export function resetGoogleMarketingTokenCache(): void {
  tokenCache.clear();
}

export function seedGoogleMarketingTokenCache(opts: {
  provider: Provider;
  source: TokenSource;
  token: string;
  expiresAt: number;
}): void {
  tokenCache.set(cacheKey(opts.provider, opts.source), {
    token: opts.token,
    expiresAt: opts.expiresAt,
    source: opts.source,
  });
}

function freshCached(key: string): CachedToken | null {
  const row = tokenCache.get(key);
  if (!row) return null;
  if (row.expiresAt - SKEW_MS <= Date.now()) return null;
  return row;
}

function parseJsonSafe(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function loadServiceAccountJson(): { clientEmail: string; privateKey: string } | null {
  const raw = envValue(GOOGLE_MARKETING_ENV_NAMES.gscServiceAccountJson);
  if (!raw) return null;
  let jsonText = raw;
  if ((raw.startsWith("/") || raw.endsWith(".json")) && existsSync(raw)) {
    jsonText = readFileSync(raw, "utf8");
  }
  const parsed = parseJsonSafe(jsonText);
  const clientEmail = String(parsed.client_email || "").trim();
  const privateKey = String(parsed.private_key || "")
    .trim()
    .replace(/\\n/g, "\n");
  if (!clientEmail || !privateKey) return null;
  return { clientEmail, privateKey };
}

type ExternalAccountConfig = {
  audience: string;
  tokenUrl: string;
  subjectTokenType: string;
  credentialSourceFile: string;
  impersonationUrl: string;
};

function loadExternalAccountConfig(): ExternalAccountConfig | null {
  const credPath = envValue(GOOGLE_MARKETING_ENV_NAMES.googleApplicationCredentials);
  const provider = envValue(GOOGLE_MARKETING_ENV_NAMES.gcpWorkloadIdentityProvider);
  if (credPath && existsSync(credPath)) {
    const parsed = parseJsonSafe(readFileSync(credPath, "utf8"));
    if (String(parsed.type || "") === "external_account") {
      const source = (parsed.credential_source || {}) as Record<string, unknown>;
      const file = String(source.file || "").trim();
      const audience = String(parsed.audience || "").trim();
      const tokenUrl = String(parsed.token_url || GOOGLE_STS_TOKEN_URL).trim();
      const subjectTokenType = String(
        parsed.subject_token_type || "urn:ietf:params:oauth:token-type:jwt",
      ).trim();
      const impersonationUrl =
        String(parsed.service_account_impersonation_url || "").trim() ||
        auraMarketingImpersonationUrl();
      if (file && audience) {
        return {
          audience,
          tokenUrl,
          subjectTokenType,
          credentialSourceFile: file,
          impersonationUrl,
        };
      }
    }
  }
  if (!provider) return null;
  const audience = provider.startsWith("https://")
    ? provider.replace("https://iam.googleapis.com/", "//iam.googleapis.com/")
    : provider.startsWith("//")
      ? provider
      : `//iam.googleapis.com/${provider.replace(/^\/+/, "")}`;
  const saEmail =
    envValue(GOOGLE_MARKETING_ENV_NAMES.gcpServiceAccountEmail) || AURA_MARKETING_SERVICE_ACCOUNT_EMAIL;
  return {
    audience,
    tokenUrl: GOOGLE_STS_TOKEN_URL,
    subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
    credentialSourceFile: "",
    impersonationUrl: auraMarketingImpersonationUrl(saEmail),
  };
}

export function wifMaterialPresent(): boolean {
  return loadExternalAccountConfig() !== null;
}

export function gscOAuthMaterialPresent(): boolean {
  return Boolean(
    envValue(GOOGLE_MARKETING_ENV_NAMES.gscClientId, GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientId) &&
      envValue(
        GOOGLE_MARKETING_ENV_NAMES.gscClientSecret,
        GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientSecret,
      ) &&
      envValue(GOOGLE_MARKETING_ENV_NAMES.gscRefreshToken),
  );
}

export function ga4OAuthMaterialPresent(): boolean {
  return Boolean(
    envValue(GOOGLE_MARKETING_ENV_NAMES.ga4ClientId, GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientId) &&
      envValue(
        GOOGLE_MARKETING_ENV_NAMES.ga4ClientSecret,
        GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientSecret,
      ) &&
      envValue(GOOGLE_MARKETING_ENV_NAMES.ga4RefreshToken, GOOGLE_MARKETING_ENV_NAMES.gscRefreshToken),
  );
}

export function hasGscAuthMaterial(): boolean {
  return wifMaterialPresent() || loadServiceAccountJson() !== null || gscOAuthMaterialPresent();
}

export function hasGa4AuthMaterial(): boolean {
  return wifMaterialPresent() || loadServiceAccountJson() !== null || ga4OAuthMaterialPresent();
}

export function googleMarketingJwtScope(provider: Provider): string {
  const scope = provider === "gsc" ? GOOGLE_READONLY_SCOPES.gsc : GOOGLE_READONLY_SCOPES.ga4;
  assertReadonlyMarketingScopesOnly(scope);
  return scope;
}

type InternalTokenResult =
  | { ok: true; source: TokenSource; refreshed: boolean; token: string; expiresIn: number }
  | { ok: false; reason: string; httpStatus: number | null };

function isCredentialExchangeRedirectError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message || "";
  return /credential_exchange_redirect_rejected/i.test(msg) || /redirect/i.test(msg);
}

/** Token/STS/IAM credential exchange must not follow 3xx. */
async function fetchCredentialExchange(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const res = await fetchImpl(url, { ...init, redirect: "error" });
  if (res.redirected || (res.status >= 300 && res.status < 400)) {
    throw new Error("credential_exchange_redirect_rejected");
  }
  return res;
}

async function exchangeRefreshToken(
  fetchImpl: typeof fetch,
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<InternalTokenResult> {
  if (!isOfficialGoogleOAuthTokenHttpsUrl(GOOGLE_OAUTH_TOKEN_URL)) {
    return { ok: false, reason: "oauth_unofficial_token_endpoint", httpStatus: null };
  }
  try {
    const res = await fetchCredentialExchange(fetchImpl, GOOGLE_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      }).toString(),
    });
    const body = parseJsonSafe(await res.text());
    const accessToken = String(body.access_token || "");
    const expiresIn = Number(body.expires_in || 3600);
    if (!res.ok || !accessToken) {
      return {
        ok: false,
        reason: res.status === 401 || res.status === 403 ? "oauth_denied" : "oauth_failed",
        httpStatus: res.status,
      };
    }
    return {
      ok: true,
      source: "oauth",
      refreshed: true,
      token: accessToken,
      expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
    };
  } catch (error) {
    if (isCredentialExchangeRedirectError(error)) {
      return { ok: false, reason: "oauth_redirect_rejected", httpStatus: null };
    }
    return { ok: false, reason: "oauth_network_error", httpStatus: null };
  }
}

async function exchangeServiceAccount(
  fetchImpl: typeof fetch,
  sa: { clientEmail: string; privateKey: string },
  scope: string,
): Promise<InternalTokenResult> {
  let allowedScope: string;
  try {
    allowedScope = assertReadonlyMarketingScopesOnly(scope).join(" ");
  } catch {
    return { ok: false, reason: "disallowed_oauth_scope", httpStatus: null };
  }
  const now = Math.floor(Date.now() / 1000);
  let assertion: string;
  try {
    assertion = jwt.sign(
      {
        iss: sa.clientEmail,
        scope: allowedScope,
        aud: GOOGLE_OAUTH_TOKEN_URL,
        iat: now,
        exp: now + 3600,
      },
      sa.privateKey,
      { algorithm: "RS256" },
    );
  } catch {
    return { ok: false, reason: "service_account_jwt_sign_failed", httpStatus: null };
  }
  if (!isOfficialGoogleOAuthTokenHttpsUrl(GOOGLE_OAUTH_TOKEN_URL)) {
    return { ok: false, reason: "oauth_unofficial_token_endpoint", httpStatus: null };
  }
  try {
    const res = await fetchCredentialExchange(fetchImpl, GOOGLE_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
    const body = parseJsonSafe(await res.text());
    const accessToken = String(body.access_token || "");
    const expiresIn = Number(body.expires_in || 3600);
    if (!res.ok || !accessToken) {
      return {
        ok: false,
        reason: res.status === 401 || res.status === 403 ? "service_account_denied" : "service_account_failed",
        httpStatus: res.status,
      };
    }
    return {
      ok: true,
      source: "service_account",
      refreshed: true,
      token: accessToken,
      expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
    };
  } catch (error) {
    if (isCredentialExchangeRedirectError(error)) {
      return { ok: false, reason: "service_account_redirect_rejected", httpStatus: null };
    }
    return { ok: false, reason: "service_account_network_error", httpStatus: null };
  }
}

async function exchangeWorkloadIdentity(
  fetchImpl: typeof fetch,
  cfg: ExternalAccountConfig,
  scope: string,
): Promise<InternalTokenResult> {
  let allowedScope: string;
  try {
    allowedScope = assertReadonlyMarketingScopesOnly(scope).join(" ");
  } catch {
    return { ok: false, reason: "disallowed_oauth_scope", httpStatus: null };
  }
  let subjectToken = "";
  if (cfg.credentialSourceFile && existsSync(cfg.credentialSourceFile)) {
    subjectToken = readFileSync(cfg.credentialSourceFile, "utf8").trim();
  }
  if (!subjectToken) {
    return { ok: false, reason: "wif_oidc_token_missing", httpStatus: null };
  }
  if (cfg.audience && !wifProviderMatchesAuraMarketing(cfg.audience)) {
    return { ok: false, reason: "wif_provider_mismatch", httpStatus: null };
  }
  const stsUrl = cfg.tokenUrl || GOOGLE_STS_TOKEN_URL;
  if (!isOfficialGoogleStsHttpsUrl(stsUrl)) {
    return { ok: false, reason: "wif_unofficial_sts_endpoint", httpStatus: null };
  }
  const impersonationUrl = cfg.impersonationUrl || auraMarketingImpersonationUrl();
  if (!isOfficialGoogleIamCredentialsHttpsUrl(impersonationUrl)) {
    return { ok: false, reason: "wif_unofficial_iam_endpoint", httpStatus: null };
  }
  if (!impersonationUrlTargetsAuraMarketingSa(impersonationUrl)) {
    return { ok: false, reason: "wif_wrong_service_identity", httpStatus: null };
  }
  try {
    const stsRes = await fetchCredentialExchange(fetchImpl, stsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
        audience: cfg.audience,
        scope: "https://www.googleapis.com/auth/iam",
        requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
        subjectToken,
        subjectTokenType: cfg.subjectTokenType,
      }),
    });
    const stsBody = parseJsonSafe(await stsRes.text());
    const federated = String(stsBody.access_token || "");
    if (!stsRes.ok || !federated) {
      return {
        ok: false,
        reason: stsRes.status === 401 || stsRes.status === 403 ? "wif_denied" : "wif_failed",
        httpStatus: stsRes.status,
      };
    }
    const impRes = await fetchCredentialExchange(fetchImpl, impersonationUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${federated}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ scope: [allowedScope] }),
    });
    const impBody = parseJsonSafe(await impRes.text());
    const accessToken = String(impBody.accessToken || impBody.access_token || "");
    if (!impRes.ok || !accessToken) {
      return {
        ok: false,
        reason: impRes.status === 401 || impRes.status === 403 ? "wif_denied" : "wif_failed",
        httpStatus: impRes.status,
      };
    }
    let expiresIn = 3600;
    const expireTime = String(impBody.expireTime || "");
    if (expireTime) {
      const t = Date.parse(expireTime);
      if (Number.isFinite(t)) expiresIn = Math.max(60, Math.floor((t - Date.now()) / 1000));
    }
    return { ok: true, source: "wif", refreshed: true, token: accessToken, expiresIn };
  } catch (error) {
    if (isCredentialExchangeRedirectError(error)) {
      return { ok: false, reason: "wif_redirect_rejected", httpStatus: null };
    }
    return { ok: false, reason: "wif_network_error", httpStatus: null };
  }
}

function cacheFromAccessToken(provider: Provider, result: Extract<InternalTokenResult, { ok: true }>) {
  tokenCache.set(cacheKey(provider, result.source), {
    token: result.token,
    expiresAt: Date.now() + Math.max(60, result.expiresIn) * 1000,
    source: result.source,
  });
}

function cachedForProvider(provider: Provider): CachedToken | null {
  return (
    freshCached(cacheKey(provider, "wif")) ||
    freshCached(cacheKey(provider, "service_account")) ||
    freshCached(cacheKey(provider, "oauth"))
  );
}

/**
 * Re-check STS/IAM host+path and WIF identity on every request.
 * A prior HTTP 200 token must not survive a spoofed or unofficial endpoint.
 */
function wifEndpointValidationFailure(cfg: ExternalAccountConfig): InternalTokenResult | null {
  if (cfg.audience && !wifProviderMatchesAuraMarketing(cfg.audience)) {
    return { ok: false, reason: "wif_provider_mismatch", httpStatus: null };
  }
  const stsUrl = cfg.tokenUrl || GOOGLE_STS_TOKEN_URL;
  if (!isOfficialGoogleStsHttpsUrl(stsUrl)) {
    return { ok: false, reason: "wif_unofficial_sts_endpoint", httpStatus: null };
  }
  const impersonationUrl = cfg.impersonationUrl || auraMarketingImpersonationUrl();
  if (!isOfficialGoogleIamCredentialsHttpsUrl(impersonationUrl)) {
    return { ok: false, reason: "wif_unofficial_iam_endpoint", httpStatus: null };
  }
  if (!impersonationUrlTargetsAuraMarketingSa(impersonationUrl)) {
    return { ok: false, reason: "wif_wrong_service_identity", httpStatus: null };
  }
  return null;
}

/**
 * Returns an access token for official Google APIs. Callers must not put `token` on API payloads.
 * Preference: WIF (keyless) → SA JWT → OAuth refresh.
 */
export async function getGoogleMarketingAccessToken(opts: {
  provider: Provider;
  fetchImpl?: typeof fetch;
}): Promise<InternalTokenResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const wif = loadExternalAccountConfig();
  if (wif) {
    const endpointFail = wifEndpointValidationFailure(wif);
    if (endpointFail) {
      resetGoogleMarketingTokenCache();
      return endpointFail;
    }
  }
  const cached = cachedForProvider(opts.provider);
  if (cached) {
    return { ok: true, source: cached.source, refreshed: false, token: cached.token, expiresIn: 0 };
  }

  const scope = googleMarketingJwtScope(opts.provider);
  if (wif) {
    const exchanged = await exchangeWorkloadIdentity(fetchImpl, wif, scope);
    if (exchanged.ok) cacheFromAccessToken(opts.provider, exchanged);
    return exchanged;
  }

  const sa = loadServiceAccountJson();
  if (sa) {
    const exchanged = await exchangeServiceAccount(fetchImpl, sa, scope);
    if (exchanged.ok) cacheFromAccessToken(opts.provider, exchanged);
    return exchanged;
  }

  const oauthOk = opts.provider === "gsc" ? gscOAuthMaterialPresent() : ga4OAuthMaterialPresent();
  if (!oauthOk) {
    return { ok: false, reason: "missing_credentials", httpStatus: null };
  }
  const exchanged = await exchangeRefreshToken(
    fetchImpl,
    envValue(
      opts.provider === "gsc" ? GOOGLE_MARKETING_ENV_NAMES.gscClientId : GOOGLE_MARKETING_ENV_NAMES.ga4ClientId,
      GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientId,
    ),
    envValue(
      opts.provider === "gsc"
        ? GOOGLE_MARKETING_ENV_NAMES.gscClientSecret
        : GOOGLE_MARKETING_ENV_NAMES.ga4ClientSecret,
      GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientSecret,
    ),
    envValue(
      opts.provider === "gsc"
        ? GOOGLE_MARKETING_ENV_NAMES.gscRefreshToken
        : GOOGLE_MARKETING_ENV_NAMES.ga4RefreshToken,
      GOOGLE_MARKETING_ENV_NAMES.gscRefreshToken,
    ),
  );
  if (exchanged.ok) cacheFromAccessToken(opts.provider, exchanged);
  return exchanged;
}
