/** Isolate-local maps (FREE plan: no KV / Durable Objects / paid add-on). Not global across colos. */

const RATE_MAX = 30;
const RATE_WINDOW_MS = 60_000;
const REPLAY_TTL_MS = 6 * 60 * 60 * 1000;

const rateWindows = new Map<string, { start: number; count: number }>();
const deliverySeen = new Map<string, number>();

export function resetLimitStateForTests(): void {
  rateWindows.clear();
  deliverySeen.clear();
}

export function allowRateLimit(ip: string, nowMs: number): boolean {
  const bucket = `ip:${ip.slice(0, 80) || "unknown"}`;
  const row = rateWindows.get(bucket);
  if (!row || nowMs - row.start >= RATE_WINDOW_MS) {
    rateWindows.set(bucket, { start: nowMs, count: 1 });
    return true;
  }
  if (row.count >= RATE_MAX) return false;
  row.count += 1;
  return true;
}

export function isReplayDelivery(deliveryKey: string, nowMs: number): boolean {
  const exp = deliverySeen.get(deliveryKey);
  if (exp != null && exp > nowMs) return true;
  if (exp != null) deliverySeen.delete(deliveryKey);
  return false;
}

export function rememberDelivery(deliveryKey: string, nowMs: number): void {
  deliverySeen.set(deliveryKey, nowMs + REPLAY_TTL_MS);
  if (deliverySeen.size > 4000) {
    for (const [key, until] of deliverySeen) {
      if (until <= nowMs) deliverySeen.delete(key);
    }
  }
}
