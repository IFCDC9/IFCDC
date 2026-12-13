/** HMAC over original raw body bytes. Must match HQ Node crypto.createHmac("sha256", secret).update(raw, "utf8"). */

const HMAC_SCHEME = "sha256";

export async function hmacSha256Hex(secret: string, data: BufferSource): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, data);
  const bytes = new Uint8Array(sig);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export async function formatHmacSignatureHeader(secret: string, body: BufferSource): Promise<string> {
  return `${HMAC_SCHEME}=${await hmacSha256Hex(secret, body)}`;
}

/** Optional HQ ingress proof: HMAC(secret, "ingress|" + raw_body) as UTF-8 concatenation. */
export async function formatIngressProofHeader(secret: string, bodyBytes: Uint8Array): Promise<string> {
  const prefix = new TextEncoder().encode("ingress|");
  const joined = new Uint8Array(prefix.length + bodyBytes.length);
  joined.set(prefix, 0);
  joined.set(bodyBytes, prefix.length);
  return `${HMAC_SCHEME}=${await hmacSha256Hex(secret, joined)}`;
}
