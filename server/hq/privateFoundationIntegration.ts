/**
 * Reusable Private Foundation Integration inside existing Grant Center.
 * First adapter: Community Foundation of New Jersey (Foundant GLM portal).
 * Architecture freeze: no new @ifcdc packages, microservices, or top-level folders.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { getDb } from "../db";
import { grantId, logGrantActivity, ensureGrantTables } from "./grantsSchema";
import { enqueueNotification } from "./notificationQueue";
import { getSuperAdminEmail } from "../config/credentials";
import {
  connectionStatusList,
  emptyConnectionFlags,
} from "../../shared/privateFoundationConnection";
import {
  CFNJ_FIND_GRANTS_URL,
  CFNJ_FUNDER_NAME,
  CFNJ_PORTAL_URL,
  isQualifiedActionable,
  parseCfnjFindGrantsHtml,
  publicDiscoverySucceeded,
  type CfnjPublicOpportunity,
} from "./cfnjFindGrantsParser";
import {
  applicantAuthSyncFromFoundantInvestigation,
  foundantApplicantApiStatus,
  foundantGlmCredentialsPresent,
  probeFoundantGlmDataSetApi,
} from "./foundantOfficialApi";

export const CFNJ_FOUNDATION_ID = "cfnj";
export const CFNJ_SOURCE_TYPE = "private_foundation_cfnj";
export const DEFAULT_CFNJ_FETCH_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_NOTIFY_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

const SEED_TRACKING = [
  {
    slug: "rose-anthony-howard-and-elizabeth-v-brinley-next-generation-grant",
    title: "Rose Anthony Howard and Elizabeth V. Brinley Next Generation Grant",
    notes: "Public Find Grants listing (Upcoming). Award amount Unknown unless printed.",
    packetRel: "Documents/products/funding-applications/cfnj-brinley-next-generation/PACKET.md",
  },
  {
    slug: "monmouth-county-community-grant",
    title: "Monmouth County Community Grant",
    notes: "Public Find Grants: Available January 8, 2027. Award amount Unknown.",
    packetRel: "Documents/products/funding-applications/CLOSED-AND-WATCH.md",
  },
  {
    slug: "empower-new-jersey-grant",
    title: "Empower New Jersey Grant",
    notes: "Opening date unverified on public Find Grants (no printed year/date on current fetch).",
    packetRel: null,
  },
] as const;

export function isCfnjPublicSyncEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.GRANT_CENTER_CFNJ_SYNC_ENABLED ?? "false").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export function cfnjMinFetchIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.GRANT_CENTER_CFNJ_MIN_FETCH_INTERVAL_MS);
  if (Number.isFinite(n) && n >= 60 * 60 * 1000) return n;
  return DEFAULT_CFNJ_FETCH_INTERVAL_MS;
}

export async function ensurePrivateFoundationTables(): Promise<void> {
  await ensureGrantTables();
  const db = await getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS private_foundation_connections (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      discovery_url TEXT NOT NULL,
      portal_url TEXT NOT NULL,
      portal_vendor TEXT,
      account_registered INTEGER NOT NULL DEFAULT 0,
      account_registered_at TEXT,
      account_registered_by TEXT,
      public_discovery_connected INTEGER NOT NULL DEFAULT 0,
      last_public_http_status INTEGER,
      last_public_fetch_at TEXT,
      last_public_error TEXT,
      authenticated_sync_verified INTEGER NOT NULL DEFAULT 0,
      official_applicant_api_http_status INTEGER,
      last_auth_probe_at TEXT,
      last_auth_probe_error TEXT,
      notify_cooldown_json TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS private_foundation_seed_tracking (
      id TEXT PRIMARY KEY,
      foundation_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      public_facts TEXT,
      packet_path TEXT,
      amount_as_published TEXT DEFAULT 'Unknown',
      opening_as_published TEXT DEFAULT 'Unknown',
      UNIQUE (foundation_id, slug)
    );
  `);
  const addCol = async (table: string, col: string, type: string) => {
    try { await db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); } catch { /* exists */ }
  };
  await addCol("grant_opportunities", "private_foundation_id", "TEXT");
  await addCol("grant_opportunities", "listing_bucket", "TEXT");
  await addCol("grant_opportunities", "access_code_public", "TEXT");
  await addCol("grant_opportunities", "opening_date", "TEXT");
  await addCol("grant_opportunities", "ranking_labels_json", "TEXT");
  await addCol("grant_opportunities", "tax_class_as_published", "TEXT");
  await seedCfnjConnection();
}

async function seedCfnjConnection(): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  const existing = await db.get<{ id: string }>("SELECT id FROM private_foundation_connections WHERE id = ?", CFNJ_FOUNDATION_ID);
  if (!existing) {
    await db.run(
      `INSERT INTO private_foundation_connections (
        id, display_name, discovery_url, portal_url, portal_vendor,
        account_registered, public_discovery_connected, authenticated_sync_verified,
        notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'foundant_glm', 0, 0, 0, ?, ?, ?)`,
      CFNJ_FOUNDATION_ID,
      CFNJ_FUNDER_NAME,
      CFNJ_FIND_GRANTS_URL,
      CFNJ_PORTAL_URL,
      "Founder-attested portal registration is Account Registered only. Public HTML fetch is Public Discovery Connected. Authenticated Synchronization Verified requires official applicant API HTTP 200.",
      now,
      now,
    );
  }
  for (const seed of SEED_TRACKING) {
    const packet = resolvePacketPath(seed.packetRel);
    await db.run(
      `INSERT INTO private_foundation_seed_tracking (id, foundation_id, slug, title, public_facts, packet_path, amount_as_published, opening_as_published)
       VALUES (?, ?, ?, ?, ?, ?, 'Unknown', ?)
       ON CONFLICT(foundation_id, slug) DO UPDATE SET
         title = excluded.title,
         public_facts = excluded.public_facts,
         packet_path = excluded.packet_path`,
      `seed-${seed.slug}`,
      CFNJ_FOUNDATION_ID,
      seed.slug,
      seed.title,
      seed.notes,
      packet,
      seed.slug.includes("monmouth") ? "January 8, 2027" : seed.slug.includes("empower") ? "unverified" : "Unknown",
    );
  }
}

function resolvePacketPath(rel: string | null): string | null {
  if (!rel) return null;
  const abs = path.join(process.cwd(), rel);
  return existsSync(abs) ? rel : null;
}

export async function markFoundationAccountRegistered(opts: {
  foundationId: string;
  founder: boolean;
  actorEmail?: string;
  registered: boolean;
}): Promise<{ ok: boolean; status: number; error?: string; connection?: Awaited<ReturnType<typeof getFoundationConnection>> }> {
  if (!opts.founder) {
    return { ok: false, status: 403, error: "Founder Mode required to mark Account Registered" };
  }
  await ensurePrivateFoundationTables();
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run(
    `UPDATE private_foundation_connections
     SET account_registered = ?, account_registered_at = ?, account_registered_by = ?, updated_at = ?
     WHERE id = ?`,
    opts.registered ? 1 : 0,
    opts.registered ? now : null,
    opts.registered ? (opts.actorEmail ?? "founder") : null,
    now,
    opts.foundationId,
  );
  await logGrantActivity(
    "foundation",
    opts.foundationId,
    "account_registered_attestation",
    opts.registered ? "Founder attested Account Registered (not Authenticated Synchronization Verified)" : "Founder cleared Account Registered",
    opts.actorEmail,
  );
  return { ok: true, status: 200, connection: await getFoundationConnection(opts.foundationId) };
}

export async function getFoundationConnection(id: string) {
  await ensurePrivateFoundationTables();
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>("SELECT * FROM private_foundation_connections WHERE id = ?", id);
  if (!row) return null;
  const flags = {
    accountRegistered: Number(row.account_registered) === 1,
    publicDiscoveryConnected: Number(row.public_discovery_connected) === 1,
    authenticatedSynchronizationVerified: Number(row.authenticated_sync_verified) === 1,
  };
  return {
    id: String(row.id),
    displayName: String(row.display_name),
    discoveryUrl: String(row.discovery_url),
    portalUrl: String(row.portal_url),
    portalVendor: String(row.portal_vendor ?? "foundant_glm"),
    statuses: connectionStatusList(flags),
    flags,
    lastPublicHttpStatus: row.last_public_http_status == null ? null : Number(row.last_public_http_status),
    lastPublicFetchAt: row.last_public_fetch_at ? String(row.last_public_fetch_at) : null,
    lastPublicError: row.last_public_error ? String(row.last_public_error) : null,
    officialApplicantApiHttpStatus: row.official_applicant_api_http_status == null ? null : Number(row.official_applicant_api_http_status),
    foundant: foundantApplicantApiStatus(),
    glmKeyEnvNames: ["FOUNDANT_GLM_API_KEY", "FOUNDANT_GLM_API_SECRET"] as const,
    glmKeysConfigured: foundantGlmCredentialsPresent(),
    syncFlagEnabled: isCfnjPublicSyncEnabled(),
    notes: String(row.notes ?? ""),
  };
}

export async function listHqSupportCategories(): Promise<{
  financeBudgetCategories: string[];
  hrRoleCategories: string[];
  programLabels: string[];
  documentTypes: string[];
  note: string;
}> {
  await ensureGrantTables();
  const db = await getDb();
  const finance = ((await db.all("SELECT DISTINCT category FROM finance_budgets WHERE category IS NOT NULL AND category != ''").catch(() => [])) as { category: string }[])
    .map((r) => r.category);
  const hr = ((await db.all("SELECT DISTINCT COALESCE(title, role) as cat FROM people WHERE COALESCE(title, role) IS NOT NULL AND COALESCE(title, role) != '' LIMIT 80").catch(() => [])) as { cat: string }[])
    .map((r) => r.cat);
  const docs = ((await db.all("SELECT DISTINCT doc_type FROM grant_documents WHERE doc_type IS NOT NULL AND doc_type != ''").catch(() => [])) as { doc_type: string }[])
    .map((r) => r.doc_type);
  let programs: string[] = [];
  try {
    const { IFCDC_PROGRAM_CATALOG } = await import("./grantIntelligenceEngine");
    programs = IFCDC_PROGRAM_CATALOG.map((p: { label: string }) => p.label);
  } catch {
    programs = [];
  }
  return {
    financeBudgetCategories: finance,
    hrRoleCategories: hr,
    programLabels: programs,
    documentTypes: docs,
    note: "Categories only — live payroll numbers and invented award amounts are not attached.",
  };
}

async function upsertCfnjOpportunity(opp: CfnjPublicOpportunity): Promise<"inserted" | "updated"> {
  const db = await getDb();
  const now = new Date().toISOString();
  const externalId = `cfnj:${opp.slug}`;
  const existing = await db.get<{ id: string }>(
    "SELECT id FROM grant_opportunities WHERE source_type = ? AND external_id = ?",
    CFNJ_SOURCE_TYPE,
    externalId,
  );
  const eligibility = opp.eligibilityAsPublished;
  const requirements = [
    opp.accessCodeAsPublished !== "Unknown" ? `Access code (public): ${opp.accessCodeAsPublished}` : "Access code: Unknown",
    `Opening: ${opp.openingDateAsPublished}`,
    `Deadline: ${opp.deadlineAsPublished}`,
    `Funding limit: ${opp.fundingLimitAsPublished}`,
  ].join(" | ");
  const status = opp.listingStatus === "open" ? "open" : opp.listingStatus === "closed" ? "closed" : "researching";
  if (existing) {
    await db.run(
      `UPDATE grant_opportunities SET title = ?, funder = ?, description = ?, amount_min = ?, amount_max = ?,
       status = ?, deadline = ?, url = ?, eligibility = ?, requirements = ?, geography = 'New Jersey',
       funder_type = 'foundation', last_verified_at = ?, updated_at = ?, private_foundation_id = ?,
       listing_bucket = ?, access_code_public = ?, opening_date = ?, ranking_labels_json = ?,
       tax_class_as_published = ?, is_live = ?, source_type = ?, import_status = 'public_html'
       WHERE id = ?`,
      opp.title,
      opp.funder,
      opp.summary,
      opp.amountMin,
      opp.amountMax,
      status,
      opp.deadlineIso,
      opp.sourceUrl,
      eligibility,
      requirements,
      now,
      now,
      CFNJ_FOUNDATION_ID,
      opp.bucket,
      opp.accessCodeAsPublished,
      opp.openingDateIso,
      JSON.stringify(opp.rankingLabels),
      opp.taxClassAsPublished,
      opp.listingStatus === "open" ? 1 : 0,
      CFNJ_SOURCE_TYPE,
      existing.id,
    );
    return "updated";
  }
  await db.run(
    `INSERT INTO grant_opportunities (
      id, title, funder, description, amount_min, amount_max, status, deadline, url, requirements,
      source_type, external_id, import_status, funder_type, geography, eligibility, is_live, is_national,
      fingerprint, private_foundation_id, listing_bucket, access_code_public, opening_date,
      ranking_labels_json, tax_class_as_published, last_verified_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'public_html', 'foundation', 'New Jersey', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    grantId(),
    opp.title,
    opp.funder,
    opp.summary,
    opp.amountMin,
    opp.amountMax,
    status,
    opp.deadlineIso,
    opp.sourceUrl,
    requirements,
    CFNJ_SOURCE_TYPE,
    externalId,
    eligibility,
    opp.listingStatus === "open" ? 1 : 0,
    `cfnj:${opp.slug}`,
    CFNJ_FOUNDATION_ID,
    opp.bucket,
    opp.accessCodeAsPublished,
    opp.openingDateIso,
    JSON.stringify(opp.rankingLabels),
    opp.taxClassAsPublished,
    now,
    now,
    now,
  );
  return "inserted";
}

async function maybeNotifyQualified(opps: CfnjPublicOpportunity[], nowMs: number): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ notify_cooldown_json: string | null }>(
    "SELECT notify_cooldown_json FROM private_foundation_connections WHERE id = ?",
    CFNJ_FOUNDATION_ID,
  );
  let cooldown: Record<string, number> = {};
  try {
    cooldown = row?.notify_cooldown_json ? JSON.parse(row.notify_cooldown_json) as Record<string, number> : {};
  } catch {
    cooldown = {};
  }
  let sent = 0;
  const founder = getSuperAdminEmail();
  for (const opp of opps) {
    if (!isQualifiedActionable(opp)) continue;
    const last = cooldown[opp.slug] ?? 0;
    if (nowMs - last < DEFAULT_NOTIFY_COOLDOWN_MS) continue;
    await enqueueNotification({
      type: "grant_cfnj_actionable",
      title: `CFNJ public listing actionable: ${opp.title}`,
      message: `Open listing with a published deadline and 501(c)(3) class as printed. Eligibility is only as published. HQ will not submit. Portal: ${CFNJ_PORTAL_URL}`,
      priority: "high",
      channel: "in_app",
      targetEmail: founder || undefined,
      path: "/hq/grants?tab=discover",
      payload: { foundationId: CFNJ_FOUNDATION_ID, slug: opp.slug, sourceUrl: opp.sourceUrl },
    });
    cooldown[opp.slug] = nowMs;
    sent += 1;
  }
  await db.run(
    "UPDATE private_foundation_connections SET notify_cooldown_json = ?, updated_at = ? WHERE id = ?",
    JSON.stringify(cooldown),
    new Date(nowMs).toISOString(),
    CFNJ_FOUNDATION_ID,
  );
  return sent;
}

export async function syncCfnjPublicDiscovery(opts?: {
  fetchImpl?: typeof fetch;
  html?: string;
  force?: boolean;
  nowMs?: number;
}): Promise<{
  skipped: boolean;
  reason?: string;
  publicDiscoveryConnected: boolean;
  httpStatus: number | null;
  imported: number;
  updated: number;
  parsed: number;
  notified: number;
  connection: Awaited<ReturnType<typeof getFoundationConnection>>;
}> {
  await ensurePrivateFoundationTables();
  const nowMs = opts?.nowMs ?? Date.now();
  const db = await getDb();
  if (!isCfnjPublicSyncEnabled() && !opts?.html) {
    return {
      skipped: true,
      reason: "GRANT_CENTER_CFNJ_SYNC_ENABLED is false — no public fetch",
      publicDiscoveryConnected: false,
      httpStatus: null,
      imported: 0,
      updated: 0,
      parsed: 0,
      notified: 0,
      connection: await getFoundationConnection(CFNJ_FOUNDATION_ID),
    };
  }

  const prior = await db.get<{ last_public_fetch_at: string | null }>(
    "SELECT last_public_fetch_at FROM private_foundation_connections WHERE id = ?",
    CFNJ_FOUNDATION_ID,
  );
  if (!opts?.force && !opts?.html && prior?.last_public_fetch_at) {
    const last = Date.parse(prior.last_public_fetch_at);
    if (Number.isFinite(last) && nowMs - last < cfnjMinFetchIntervalMs()) {
      return {
        skipped: true,
        reason: "Rate-limited (SAM lesson: no aggressive poll). Wait for GRANT_CENTER_CFNJ_MIN_FETCH_INTERVAL_MS.",
        publicDiscoveryConnected: Number((await db.get<{ public_discovery_connected: number }>("SELECT public_discovery_connected FROM private_foundation_connections WHERE id = ?", CFNJ_FOUNDATION_ID))?.public_discovery_connected) === 1,
        httpStatus: null,
        imported: 0,
        updated: 0,
        parsed: 0,
        notified: 0,
        connection: await getFoundationConnection(CFNJ_FOUNDATION_ID),
      };
    }
  }

  let httpStatus: number | null = null;
  let contentType = "text/html";
  let html = opts?.html ?? "";
  if (!html) {
    const fetchImpl = opts?.fetchImpl ?? fetch;
    try {
      const res = await fetchImpl(CFNJ_FIND_GRANTS_URL, {
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: "text/html", "User-Agent": "IFCDC-GrantCenter-PublicDiscovery/1.0" },
      });
      httpStatus = res.status;
      contentType = res.headers.get("content-type") || "text/html";
      html = await res.text();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "CFNJ public fetch failed";
      await db.run(
        `UPDATE private_foundation_connections SET public_discovery_connected = 0, last_public_error = ?, last_public_fetch_at = ?, updated_at = ? WHERE id = ?`,
        msg,
        new Date(nowMs).toISOString(),
        new Date(nowMs).toISOString(),
        CFNJ_FOUNDATION_ID,
      );
      return {
        skipped: false,
        publicDiscoveryConnected: false,
        httpStatus: null,
        imported: 0,
        updated: 0,
        parsed: 0,
        notified: 0,
        connection: await getFoundationConnection(CFNJ_FOUNDATION_ID),
      };
    }
  } else {
    httpStatus = 200;
  }

  const parsed = parseCfnjFindGrantsHtml(html, CFNJ_FIND_GRANTS_URL);
  const connected = publicDiscoverySucceeded({ httpStatus: httpStatus ?? 0, contentType, parsedCount: parsed.length });
  let imported = 0;
  let updated = 0;
  if (connected) {
    for (const opp of parsed) {
      const result = await upsertCfnjOpportunity(opp);
      if (result === "inserted") imported += 1;
      else updated += 1;
    }
  }
  const notified = connected ? await maybeNotifyQualified(parsed, nowMs) : 0;
  await db.run(
    `UPDATE private_foundation_connections
     SET public_discovery_connected = ?, last_public_http_status = ?, last_public_fetch_at = ?,
         last_public_error = ?, updated_at = ?
     WHERE id = ?`,
    connected ? 1 : 0,
    httpStatus,
    new Date(nowMs).toISOString(),
    connected ? null : `Public discovery not connected (HTTP ${httpStatus ?? "none"}; parsed ${parsed.length}). 404 HTML ≠ connected.`,
    new Date(nowMs).toISOString(),
    CFNJ_FOUNDATION_ID,
  );
  return {
    skipped: false,
    publicDiscoveryConnected: connected,
    httpStatus,
    imported,
    updated,
    parsed: parsed.length,
    notified,
    connection: await getFoundationConnection(CFNJ_FOUNDATION_ID),
  };
}

export async function recordApplicantAuthProbe(httpStatus: number | null): Promise<void> {
  await ensurePrivateFoundationTables();
  const verified = applicantAuthSyncFromFoundantInvestigation({
    officialApplicantApiHttpStatus: httpStatus,
    usedOfficialApplicantAuth: httpStatus === 200,
  });
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run(
    `UPDATE private_foundation_connections
     SET authenticated_sync_verified = ?, official_applicant_api_http_status = ?, last_auth_probe_at = ?,
         last_auth_probe_error = ?, updated_at = ?
     WHERE id = ?`,
    verified ? 1 : 0,
    httpStatus,
    now,
    verified ? null : "No public Foundant applicant API — Authenticated Synchronization Verified remains unset",
    now,
    CFNJ_FOUNDATION_ID,
  );
}

export async function buildCfnjGrantCenterPanel() {
  await ensurePrivateFoundationTables();
  const db = await getDb();
  const connection = await getFoundationConnection(CFNJ_FOUNDATION_ID);
  const opps = (await db.all(
    `SELECT id, title, status, deadline, opening_date, access_code_public, eligibility, amount_min, amount_max,
            ranking_labels_json, tax_class_as_published, listing_bucket, url, requirements
     FROM grant_opportunities WHERE source_type = ? ORDER BY title ASC`,
    CFNJ_SOURCE_TYPE,
  ).catch(() => [])) as Record<string, unknown>[];
  const seeds = (await db.all(
    "SELECT slug, title, public_facts, packet_path, amount_as_published, opening_as_published FROM private_foundation_seed_tracking WHERE foundation_id = ?",
    CFNJ_FOUNDATION_ID,
  ).catch(() => [])) as Record<string, unknown>[];
  const support = await listHqSupportCategories();
  const glmProbe = foundantGlmCredentialsPresent()
    ? await probeFoundantGlmDataSetApi({})
    : { attempted: false, httpStatus: null, ok: false, audience: "grantmaker_dataset" as const, applicantApi: "UNVERIFIED" as const };
  return {
    notProductionReady: true,
    neverAutoSubmit: true,
    storesPortalPassword: false,
    foundation: connection,
    portal: { url: CFNJ_PORTAL_URL, embedPassword: false, openOfficialUrlOnly: true },
    discovery: { url: CFNJ_FIND_GRANTS_URL, method: "public_html", loginRequired: false },
    foundantApplicantApi: foundantApplicantApiStatus(),
    grantmakerDataSetProbe: {
      ...glmProbe,
      doesNotVerifyApplicantSync: true,
    },
    seedTracking: seeds,
    opportunities: opps.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      deadline: row.deadline ?? "Unknown",
      openingDate: row.opening_date ?? "Unknown",
      accessCodePublic: row.access_code_public ?? "Unknown",
      eligibilityAsPublished: row.eligibility ?? "Unknown",
      amountMin: row.amount_min,
      amountMax: row.amount_max,
      rankingLabels: (() => {
        try { return JSON.parse(String(row.ranking_labels_json || "[]")); } catch { return []; }
      })(),
      taxClassAsPublished: row.tax_class_as_published ?? "Unknown",
      listingBucket: row.listing_bucket,
      sourceUrl: row.url,
      requirements: row.requirements,
    })),
    supportCategories: support,
  };
}

export function scheduleCfnjPublicDiscovery(setTimeoutFn: typeof setTimeout = setTimeout): void {
  const tick = () => {
    if (!isCfnjPublicSyncEnabled()) return;
    void syncCfnjPublicDiscovery({ force: false }).catch((err) => {
      console.warn("[cfnj] public discovery skipped:", err instanceof Error ? err.message : err);
    });
  };
  setTimeoutFn(tick, cfnjMinFetchIntervalMs());
  setTimeoutFn(function loop() {
    tick();
    setTimeoutFn(loop, cfnjMinFetchIntervalMs());
  }, cfnjMinFetchIntervalMs());
}

export { emptyConnectionFlags };
