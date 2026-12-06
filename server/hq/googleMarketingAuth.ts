/**
 * Read-only Google OAuth / service-account access tokens for HQ Marketing SEO.
 * Lives in HQ Express. Never logs or returns token values.
 */
import { existsSync, readFileSync } from "node:fs";
import jwt from "jsonwebtoken";
import {
  assertReadonlyMarketingScopesOnly,
  GOOGLE_MARKETING_ENV_NAMES,
  GOOGLE_READONLY_SCOPES,
} from "../../shared/marketingSeoConnection";

export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const SKEW_MS = 90_000;

type TokenSource = "oauth" | "service_account";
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

function loadGscServiceAccount(): { clientEmail: string; privateKey: string } | null {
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
  return gscOAuthMaterialPresent() || loadGscServiceAccount() !== null;
}

export function hasGa4AuthMaterial(): boolean {
  return ga4OAuthMaterialPresent();
}

export function googleMarketingJwtScope(provider: Provider): string {
  const scope = provider === "gsc" ? GOOGLE_READONLY_SCOPES.gsc : GOOGLE_READONLY_SCOPES.ga4;
  assertReadonlyMarketingScopesOnly(scope);
  return scope;
}

type InternalTokenResult =
  | { ok: true; source: TokenSource; refreshed: boolean; token: string; expiresIn: number }
  | { ok: false; reason: string; httpStatus: number | null };

async function exchangeRefreshToken(
  fetchImpl: typeof fetch,
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<InternalTokenResult> {
  try {
    const res = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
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
  } catch {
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
  try {
    const res = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
    const body = parseJsonSafe(await res.text());
    const accessToken = String(body.access_token || "");
    if (!res.ok || !accessToken) {
      return {
        ok: false,
        reason: res.status === 401 || res.status === 403 ? "service_account_denied" : "service_account_failed",
        httpStatus: res.status,
      };
    }
    return { ok: true, source: "service_account", refreshed: true, token: accessToken, expiresIn: 3600 };
  } catch {
    return { ok: false, reason: "service_account_network_error", httpStatus: null };
  }
}

function cacheFromAccessToken(provider: Provider, result: Extract<InternalTokenResult, { ok: true }>) {
  tokenCache.set(cacheKey(provider, result.source), {
    token: result.token,
    expiresAt: Date.now() + Math.max(60, result.expiresIn) * 1000,
    source: result.source,
  });
}

/**
 * Returns an access token for official Google APIs. Callers must not put `token` on API payloads.
 */
export async function getGoogleMarketingAccessToken(opts: {
  provider: Provider;
  fetchImpl?: typeof fetch;
}): Promise<InternalTokenResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  if (opts.provider === "gsc") {
    const saCached = freshCached(cacheKey("gsc", "service_account"));
    const oauthCached = freshCached(cacheKey("gsc", "oauth"));
    const cached = saCached || oauthCached;
    if (cached) {
      return { ok: true, source: cached.source, refreshed: false, token: cached.token, expiresIn: 0 };
    }
    const sa = loadGscServiceAccount();
    if (sa) {
      const exchanged = await exchangeServiceAccount(fetchImpl, sa, googleMarketingJwtScope("gsc"));
      if (exchanged.ok) cacheFromAccessToken("gsc", exchanged);
      return exchanged;
    }
    if (!gscOAuthMaterialPresent()) {
      return { ok: false, reason: "missing_credentials", httpStatus: null };
    }
    const exchanged = await exchangeRefreshToken(
      fetchImpl,
      envValue(GOOGLE_MARKETING_ENV_NAMES.gscClientId, GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientId),
      envValue(
        GOOGLE_MARKETING_ENV_NAMES.gscClientSecret,
        GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientSecret,
      ),
      envValue(GOOGLE_MARKETING_ENV_NAMES.gscRefreshToken),
    );
    if (exchanged.ok) cacheFromAccessToken("gsc", exchanged);
    return exchanged;
  }

  const cached = freshCached(cacheKey("ga4", "oauth"));
  if (cached) {
    return { ok: true, source: cached.source, refreshed: false, token: cached.token, expiresIn: 0 };
  }
  if (!ga4OAuthMaterialPresent()) {
    return { ok: false, reason: "missing_credentials", httpStatus: null };
  }
  const exchanged = await exchangeRefreshToken(
    fetchImpl,
    envValue(GOOGLE_MARKETING_ENV_NAMES.ga4ClientId, GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientId),
    envValue(GOOGLE_MARKETING_ENV_NAMES.ga4ClientSecret, GOOGLE_MARKETING_ENV_NAMES.existingGoogleClientSecret),
    envValue(GOOGLE_MARKETING_ENV_NAMES.ga4RefreshToken, GOOGLE_MARKETING_ENV_NAMES.gscRefreshToken),
  );
  if (exchanged.ok) cacheFromAccessToken("ga4", exchanged);
  return exchanged;
}

