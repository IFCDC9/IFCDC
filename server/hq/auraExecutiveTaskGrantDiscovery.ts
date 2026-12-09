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
import {
  classifyGrantOpportunityRow,
  isDevelopmentFixtureRow,
  loadGrantCenterInventory,
  scoreHrPayrollGosSupport,
} from "./auraExecutiveTaskHqIntel";
import { assessGrantRow, type GrantClassification } from "./auraExecutiveTaskGrants";

export const APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS: GrantFeedProvider[] = ["grants_gov"];

export const UNVERIFIED_DISCOVERY_GAPS = [
  "SAM.gov opportunity search — not approved for autonomous probe (entity status only, Founder Test Connection)",
  "Sources not already wired in Grant Center — not added in this freeze",
] as const;

/** Minimum interval between Grants.gov Search2 syncs (HQ throttle). */
export const GRANTS_GOV_DISCOVERY_THROTTLE_MS = 15 * 60_000;

const SUPPORTED_FUNDING_CLASSIFICATIONS = new Set<GrantClassification>(["nj", "detroit", "shared"]);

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

export function isGrantDeadlineExpired(deadline: unknown, now = new Date()): boolean {
  const text = String(deadline ?? "").trim();
  if (!text || text === "Unknown") return false;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return false;
  const endOfDeadlineDay = new Date(parsed);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    endOfDeadlineDay.setUTCHours(23, 59, 59, 999);
  }
  return endOfDeadlineDay.getTime() < now.getTime();
}

export type QualifiedFundingRank = {
  opportunityId: string;
  title: string;
  score: number | null;
  band: string;
  unknown: boolean;
  source_type: string | null;
  source_url: string | null;
  classification: GrantClassification;
  keywordHrPayrollRelevance: boolean;
  verifiedAllowablePersonnel: "verified" | "Unknown";
  provenance: { table: string; source_type: string | null; url: string | null };
};

export function qualifiedFundingExclusionReason(
  row: Record<string, unknown>,
  now = new Date()
): string | null {
  if (isDevelopmentFixtureRow(row) || classifyGrantOpportunityRow(row) === "development_fixture") {
    return "dev_seed_or_brain_fixture";
  }
  if (isGrantDeadlineExpired(row.deadline, now)) return "expired_deadline";
  const assessment = assessGrantRow(row);
  if (!SUPPORTED_FUNDING_CLASSIFICATIONS.has(assessment.classification)) {
    return "unsupported_classification";
  }
  return null;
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
  inventoryRefreshed: boolean;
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
      inventoryRefreshed: false,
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
      inventoryRefreshed: false,
    };
  }
  const sync = syncOverride || syncGrantFeeds;
  const results = await sync({ providers: [...APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS] });
  const success = results.some((r) => r.status === "connected" || Number(r.imported ?? 0) > 0 || Number(r.updated ?? 0) > 0);
  return {
    attempted: true,
    throttled: false,
    samAutoProbe: false,
    providers: APPROVED_EXECUTIVE_DISCOVERY_PROVIDERS,
    unverifiedGaps: UNVERIFIED_DISCOVERY_GAPS,
    results,
    lastSyncAt: (await lastGrantsGovSyncAt()) || now.toISOString(),
    provenance: { table: "grant_opportunities", source_type: "grants_gov", import_status: "imported" },
    inventoryRefreshed: success,
  };
}

/** Refresh Grant Center inventory used by assignment reports immediately after a successful feed sync. */
export async function refreshGrantCenterInventoryAfterDiscovery(): Promise<Awaited<ReturnType<typeof loadGrantCenterInventory>>> {
  return loadGrantCenterInventory();
}

export async function prioritizeDiscoveredOpportunities(
  limit = 25,
  now = new Date()
): Promise<QualifiedFundingRank[]> {
  const db = await getDb();
  let rows: Record<string, unknown>[] = [];
  try {
    const info = (await db.all(`SELECT name FROM pragma_table_info('grant_opportunities')`)) as { name?: string }[];
    const names = new Set(info.map((row) => String(row.name ?? "")).filter(Boolean));
    if (!names.has("id")) return [];
    const wanted = [
      "id",
      "title",
      "funder",
      "description",
      "allowable_costs",
      "eligibility",
      "source_type",
      "import_status",
      "deadline",
      "amount_max",
      "status",
      "url",
      "geography",
      "updated_at",
    ];
    const columns = wanted.filter((column) => names.has(column));
    const order = names.has("updated_at") ? "ORDER BY updated_at DESC" : "";
    rows = (await db.all(`SELECT ${columns.join(", ")} FROM grant_opportunities ${order} LIMIT 80`)) as Record<
      string,
      unknown
    >[];
  } catch {
    return [];
  }
  return rows
    .filter((row) => qualifiedFundingExclusionReason(row, now) == null)
    .map((row) => {
      const assessment = assessGrantRow(row);
      const scored = scoreHrPayrollGosSupport(row, assessment);
      const sourceType = row.source_type ? String(row.source_type) : null;
      const sourceUrl = row.url ? String(row.url) : null;
      return {
        opportunityId: String(row.id),
        title: String(row.title || "Unknown"),
        score: scored.score,
        band: scored.band,
        unknown: scored.unknown,
        source_type: sourceType,
        source_url: sourceUrl,
        classification: assessment.classification,
        keywordHrPayrollRelevance: scored.keywordHrPayrollRelevance,
        verifiedAllowablePersonnel: scored.verifiedAllowablePersonnel,
        provenance: { table: "grant_opportunities", source_type: sourceType, url: sourceUrl },
      };
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .slice(0, limit);
}
