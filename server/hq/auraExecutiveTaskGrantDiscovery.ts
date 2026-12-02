/**
 * Approved external grant discovery for the executive engine.
 * Reuses Grant Center Grants.gov feed sync only. No SAM.gov auto-probe.
 * Throttles against grant_feed_sync.last_sync_at. Unwired sources stay UNVERIFIED.
 */
import { getDb } from "../db";
import {
  ensureGrantFeedSyncTables,
  syncGrantFeeds,
  type FeedSyncResult,
  type GrantFeedProvider,
} from "./grantFeedConnectors";
import { scoreHrPayrollGosSupport } from "./auraExecutiveTaskHqIntel";
import { assessGrantRow } from "./auraExecutiveTaskGrants";

export const APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS: GrantFeedProvider[] = ["grants_gov"];

export const UNVERIFIED_DISCOVERY_GAPS = [
  "SAM.gov opportunity search — not approved for autonomous probe (entity status only, Founder Test Connection)",
  "Sources not already wired in Grant Center — not added in this freeze",
] as const;

/** Minimum interval between Grants.gov Search2 syncs (HQ throttle). */
export const GRANTS_GOV_DISCOVERY_THROTTLE_MS = 15 * 60_000;

type SyncFn = (opts?: { providers?: GrantFeedProvider[] }) => Promise<FeedSyncResult[]>;

let syncOverride: SyncFn | null = null;

export function setExecutiveGrantFeedSyncForTests(fn: SyncFn | null): void {
  syncOverride = fn;
}

export async function lastGrantsGovSyncAt(): Promise<string | null> {
  await ensureGrantFeedSyncTables();
  const db = await getDb();
  const row = await db.get<{ last_sync_at: string | null }>(
    "SELECT last_sync_at FROM grant_feed_sync WHERE provider = 'grants_gov'"
  );
  return row?.last_sync_at ?? null;
}

export async function runApprovedGrantDiscovery(opts?: {
  now?: Date;
  force?: boolean;
}): Promise<{
  attempted: boolean;
  throttled: boolean;
  samAutoProbe: false;
  providers: GrantFeedProvider[];
  unverifiedGaps: readonly string[];
  results: FeedSyncResult[];
  lastSyncAt: string | null;
  provenance: { table: string; source_type: string; import_status: string };
}> {
  const now = opts?.now ?? new Date();
  if (process.env.NODE_ENV === "test" && !syncOverride && !opts?.force) {
    return {
      attempted: false,
      throttled: false,
      samAutoProbe: false,
      providers: APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS,
      unverifiedGaps: UNVERIFIED_DISCOVERY_GAPS,
      results: [],
      lastSyncAt: await lastGrantsGovSyncAt(),
      provenance: { table: "grant_opportunities", source_type: "grants_gov", import_status: "test_local_only" },
    };
  }
  const last = await lastGrantsGovSyncAt();
  const ageMs = last ? now.getTime() - new Date(last).getTime() : Number.POSITIVE_INFINITY;
  if (!opts?.force && Number.isFinite(ageMs) && ageMs >= 0 && ageMs < GRANTS_GOV_DISCOVERY_THROTTLE_MS) {
    return {
      attempted: false,
      throttled: true,
      samAutoProbe: false,
      providers: APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS,
      unverifiedGaps: UNVERIFIED_DISCOVERY_GAPS,
      results: [],
      lastSyncAt: last,
      provenance: { table: "grant_opportunities", source_type: "grants_gov", import_status: "throttled" },
    };
  }
  const sync = syncOverride || syncGrantFeeds;
  const results = await sync({ providers: [...APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS] });
  return {
    attempted: true,
    throttled: false,
    samAutoProbe: false,
    providers: APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS,
    unverifiedGaps: UNVERIFIED_DISCOVERY_GAPS,
    results,
    lastSyncAt: (await lastGrantsGovSyncAt()) || now.toISOString(),
    provenance: { table: "grant_opportunities", source_type: "grants_gov", import_status: "imported" },
  };
}

export async function prioritizeDiscoveredOpportunities(limit = 25): Promise<
  Array<{
    opportunityId: string;
    title: string;
    score: number | null;
    band: string;
    unknown: boolean;
    source_type: string | null;
  }>
> {
  const db = await getDb();
  let rows: Record<string, unknown>[] = [];
  try {
    rows = (await db.all(
      `SELECT id, title, funder, description, allowable_costs, eligibility, source_type, deadline, amount_max, status
       FROM grant_opportunities
       ORDER BY updated_at DESC
       LIMIT 80`
    )) as Record<string, unknown>[];
  } catch {
    return [];
  }
  return rows
    .map((row) => {
      const assessment = assessGrantRow(row);
      const scored = scoreHrPayrollGosSupport(row, assessment);
      return {
        opportunityId: String(row.id),
        title: String(row.title || "Unknown"),
        score: scored.score,
        band: scored.band,
        unknown: scored.unknown,
        source_type: row.source_type ? String(row.source_type) : null,
      };
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .slice(0, limit);
}
