/**
 * TradingView origin authentication (official docs only).
 *
 * Retrieved 2026-12-13 from TradingView Help Center. Do not invent IPs.
 *
 * HMAC / request signature for alerts: NONE in official docs.
 * Published source IPs: yes (webhook configuration article).
 * Client TLS certificate fields: documented for HTTPS recipients that can
 * inspect the client cert. Cloudflare Workers terminate TLS at the edge and
 * do not expose TradingView's client certificate on workers.dev — that
 * control is Unavailable on this ingress (not implemented; not invented).
 */

export const TRADINGVIEW_WEBHOOK_IP_DOC =
  "https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/";

export const TRADINGVIEW_WEBHOOK_AUTH_DOC =
  "https://www.tradingview.com/support/solutions/43000680459-webhook-authentication/";

export const TRADINGVIEW_WEBHOOK_CREDENTIALS_DOC =
  "https://www.tradingview.com/support/solutions/43000722015-using-credentials-for-webhooks/";

/** Official: TradingView does not publish HMAC or a signature header for alert webhooks. */
export const TRADINGVIEW_OFFICIAL_ALERT_HMAC: "none" = "none";

/**
 * Official published webhook source IPs (IPv4). TradingView states IPv6 is not
 * currently supported for webhooks. Empty list must fail closed.
 */
export const TRADINGVIEW_PUBLISHED_WEBHOOK_IPS: readonly string[] = [
  "52.89.214.238",
  "34.212.75.30",
  "54.218.53.128",
  "52.32.178.7",
];

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/;

export type TvOriginResult =
  | { ok: true; ip: string }
  | { ok: false; error: "origin_ip_unverified" | "origin_not_tradingview" };

export function connectingIp(request: Request): string | null {
  const raw = String(request.headers.get("CF-Connecting-IP") || "").trim();
  return raw || null;
}

export function isOfficialTradingViewWebhookIp(
  ip: string,
  allowlist: readonly string[] = TRADINGVIEW_PUBLISHED_WEBHOOK_IPS,
): boolean {
  if (!allowlist.length) return false;
  if (!IPV4.test(ip)) return false;
  return allowlist.includes(ip);
}

/**
 * Fail-closed: missing connecting IP, non-IPv4, or IP not on the official list.
 * Do not fall back to X-Forwarded-For (spoofable). Do not use URL secrecy.
 */
export function assertTradingViewOrigin(
  request: Request,
  allowlist: readonly string[] = TRADINGVIEW_PUBLISHED_WEBHOOK_IPS,
): TvOriginResult {
  if (!allowlist.length) {
    return { ok: false, error: "origin_ip_unverified" };
  }
  const ip = connectingIp(request);
  if (!ip) {
    return { ok: false, error: "origin_ip_unverified" };
  }
  if (!isOfficialTradingViewWebhookIp(ip, allowlist)) {
    return { ok: false, error: "origin_not_tradingview" };
  }
  return { ok: true, ip };
}
