/**
 * AURA Action Registry — the catalog of real actions AURA can perform across HQ.
 *
 * Every action wraps an existing production engine (no duplicated logic) and is
 * classified by `kind`:
 *   - "read":     safe, non-mutating (queries, summaries, navigation)
 *   - "prepare":  creates drafts / staged items for review
 *   - "execute":  Founder Mode (or authorized role) runs real HQ operations
 *                 (email, SMS, calendar, documents, diagnostics). High-impact
 *                 irreversible ops still stage for Founder confirmation.
 */

import {
  buildOrgWideGrantMatches,
  matchOpportunitiesForProgram,
  runGrantIntelligenceSync,
  startGrantApplicationWorkflow,
  generateFullProposalDraft,
  resolveProgramSlugFromQuery,
} from "./grantIntelligenceEngine";
import {
  startEnterpriseFundingScanJob,
  formatEnterpriseJobAck,
} from "./grantEnterpriseDirectorEngine";
import { assistWriterSectionProduction } from "./grantWriterEngine";
import { executeCopilotAutomation } from "./auraExecutiveCopilot";
import { parseNavigationIntent } from "./auraNlNavigation";
import { createWorkflowInstance } from "./workflowEngine";
import { buildAuraExecutiveContext } from "./auraExecutiveContext";
import { auraExecutiveChat } from "../lib/ifcdc";
import {
  detectHighImpactBlockedIntent,
  executeSendEmail,
  executeSendSms,
  executePlaceCall,
  executeSendNotification,
  executeBroadcastAnnouncement,
  executeScheduleReminder,
  executeCreateCalendarEvent,
  executeCancelCalendarEvent,
  executeSaveReport,
  executeGenerateExecutiveReport,
  executeEnterpriseDiagnostics,
  executePreparePayrollSummary,
  executeComplianceReport,
  executeQueueGrantSubmission,
  executeNotifyWhenFinished,
  executeRunLiveGrantWorkflow,
  executeConfirmGrantPortalSubmission,
  executeMonitorGrantApplication,
  createInternalExecutiveFollowUp,
  type ExecutiveFollowUpResult,
} from "./auraExecutiveOperations";

export type AuraActionKind = "read" | "prepare" | "execute";

export type AuraModule =
  | "grants"
  | "finance"
  | "hr"
  | "communications"
  | "documents"
  | "executive"
  | "workflow"
  | "software"
  | "integrations"
  | "global";

import type { AuraTrustedIdentity } from "./auraFounderTrustEngine";

export interface AuraActionContext {
  actorEmail: string;
  module?: string;
  /** Page-supplied entity references, e.g. { applicationId, workflowInstanceId, reportType, programSlug }. */
  contextRef?: Record<string, unknown>;
  /** Resolved Founder Identity & Trust session for this turn. */
  identity?: AuraTrustedIdentity;
}

export interface AuraActionResult {
  status: "done" | "prepared" | "pending_approval" | "error";
  summary: string;
  data?: unknown;
  navigation?: { path: string; label: string };
  /** When an item was staged for the founder, a link to the approval queue. */
  approval?: { path: string; label: string };
}

export interface AuraAction {
  id: string;
  label: string;
  module: AuraModule;
  kind: AuraActionKind;
  description: string;
  /** JSON-schema "properties" object for LLM function-calling. */
  parameters: Record<string, unknown>;
  /** Required parameter names for OpenAI tool schema (strict tool contracts). */
  required?: string[];
  run(args: Record<string, unknown>, ctx: AuraActionContext): Promise<AuraActionResult>;
}

const FOUNDER_EMAIL = process.env.MASTER_OWNER_EMAIL || "service@ifcdc.org";
const APPROVAL_LINK = { path: "/hq/workflows", label: "Review in Workflow Automation" };

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function ctxRef(ctx: AuraActionContext, key: string): string | undefined {
  return str(ctx.contextRef?.[key]);
}

function followUpIdentity(ctx: AuraActionContext) {
  if (ctx.identity) {
    return {
      userId: ctx.identity.userId,
      email: ctx.identity.email,
      role: ctx.identity.legacyRole,
      isFounder: ctx.identity.isFounder,
    };
  }
  const email = ctx.actorEmail.toLowerCase();
  const founder = email === (process.env.MASTER_OWNER_EMAIL || "service@ifcdc.org").toLowerCase();
  return { email, role: founder ? "owner" : "employee", isFounder: founder };
}

function followUpActionResult(result: ExecutiveFollowUpResult): AuraActionResult {
  const failed = result.outcome === "failure" || result.outcome === "missing_access";
  return {
    status: failed ? "error" : result.code === "created" ? "prepared" : "done",
    summary: result.summary,
    data: result,
    navigation: result.code === "created" ? APPROVAL_LINK : undefined,
  };
}

/** High-impact irreversible verbs — stage for Founder confirmation (not casual email/SMS). */
export function detectBlockedIntent(command: string): string | null {
  return detectHighImpactBlockedIntent(command);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const findGrants: AuraAction = {
  id: "find_grants",
  label: "Find Funding",
  module: "grants",
  kind: "read",
  description:
    "Find and rank live grant opportunities from Grants.gov/SAM.gov for IFCDC. Optionally filter by program and sort by fit, funding size, or deadline.",
  parameters: {
    program: { type: "string", description: "Program slug or name (e.g. housing, youth, mental_health). Optional." },
    sort: { type: "string", enum: ["fit", "funding", "deadline"], description: "Ranking order. Default fit." },
    query: { type: "string", description: "Free-text focus for the search. Optional." },
    limit: { type: "number", description: "Max results (default 50 for org-wide, 25 for program)." },
  },
  async run(args, ctx) {
    const program =
      str(args.program) ?? ctxRef(ctx, "programSlug") ?? (str(args.query) ? resolveProgramSlugFromQuery(String(args.query)) : undefined);
    const sort = (str(args.sort) as "fit" | "funding" | "deadline") ?? "fit";
    const defaultLimit = program ? 25 : 50;
    const limit = typeof args.limit === "number" ? args.limit : defaultLimit;
    const result = (await buildOrgWideGrantMatches({
      programSlug: program,
      sort,
      limit,
      q: str(args.query),
      actorEmail: ctx.actorEmail,
    })) as { matches?: unknown[] };
    const matches = Array.isArray(result.matches) ? result.matches : [];
    const blob = [program, str(args.query), ctx.module, JSON.stringify(ctx.contextRef ?? {})].join(" ");
    const { isGrantCenterExecutiveDeskQuery, initiativeFromAuraContext, runGrantCenterExecutiveDesk, formatExecutiveDeskSummary } = await import("./auraGrantCenterExecutiveEngine");
    const runDesk = ctx.module === "executive" || ctx.module === "aura" || ctx.module === "programs" || ctx.module === "grants" || isGrantCenterExecutiveDeskQuery(blob);
    let desk: unknown;
    let deskSummary = "";
    if (runDesk) {
      const deskResult = await runGrantCenterExecutiveDesk({
        initiative: initiativeFromAuraContext(blob),
        persistToGrantCenter: true,
        prepareBudgets: false,
        prepareDrafts: false,
        actorEmail: ctx.actorEmail,
        actor: { email: ctx.actorEmail, role: ctx.identity?.legacyRole, isFounder: ctx.identity?.isFounder },
      });
      desk = deskResult;
      deskSummary = formatExecutiveDeskSummary(deskResult);
    }
    return {
      status: "done",
      summary: deskSummary
        ? `${deskSummary} Also ranked ${matches.length} stored Grant Center match(es) by ${sort} — not eligibility.`
        : `Found ${matches.length} live opportunit${matches.length === 1 ? "y" : "ies"}${program ? ` for ${program}` : " across IFCDC programs"}, ranked by ${sort}.`,
      data: { matches: matches.slice(0, limit), desk },
      navigation: { path: "/hq/grants?tab=discover", label: "Open Grant Center" },
    };
  },
};

const grantCenterExecutiveDesk: AuraAction = {
  id: "run_grant_center_executive_desk",
  label: "Grant Center Funding Desk",
  module: "grants",
  kind: "prepare",
  description:
    "Aura executive funding role: search official NJ/Detroit feeds, store research in the existing Grant Center, summarize evidence and deadlines, list missing documents, optionally seed budget/proposal drafts. Does not submit, contact funders, or Founder-approve.",
  parameters: {
    initiative: { type: "string", enum: ["all", "nj_programs", "detroit_initiative", "shared_org"], description: "Funding queue. Default all." },
    persistToGrantCenter: { type: "boolean", description: "Write research rows to Grant Center. Default true." },
    prepareBudgets: { type: "boolean", description: "Seed budget narrative with Unknown line items. Default false." },
    prepareDrafts: { type: "boolean", description: "Open Grant Center draft workspaces (not submit). Default false." },
    query: { type: "string", description: "Optional NJ/Detroit wording to pick the queue." },
  },
  async run(args, ctx) {
    const { initiativeFromAuraContext, runGrantCenterExecutiveDesk, formatExecutiveDeskSummary } = await import("./auraGrantCenterExecutiveEngine");
    const raw = str(args.initiative);
    const initiative = raw === "nj_programs" || raw === "detroit_initiative" || raw === "shared_org" || raw === "all"
      ? raw
      : initiativeFromAuraContext([str(args.query), ctx.module, JSON.stringify(ctx.contextRef ?? {})].join(" "));
    const desk = await runGrantCenterExecutiveDesk({
      initiative,
      persistToGrantCenter: args.persistToGrantCenter !== false,
      prepareBudgets: Boolean(args.prepareBudgets),
      prepareDrafts: Boolean(args.prepareDrafts),
      actorEmail: ctx.actorEmail,
      actor: { email: ctx.actorEmail, role: ctx.identity?.legacyRole, isFounder: ctx.identity?.isFounder },
    });
    return {
      status: "prepared",
      summary: formatExecutiveDeskSummary(desk),
      data: desk,
      navigation: { path: "/hq/grants?tab=discover", label: "Open Grant Center" },
      approval: APPROVAL_LINK,
    };
  },
};

const matchProgram: AuraAction = {
  id: "match_grants_to_program",
  label: "Match Grants to Program",
  module: "grants",
  kind: "read",
  description: "Match live grant opportunities to a specific IFCDC program or division.",
  parameters: {
    program: { type: "string", description: "Program slug or name (required)." },
    limit: { type: "number", description: "Max results (default 15)." },
  },
  async run(args, ctx) {
    const program = str(args.program) ?? ctxRef(ctx, "programSlug");
    if (!program) return { status: "error", summary: "Which program should I match grants to?" };
    const slug = resolveProgramSlugFromQuery(program) ?? program;
    const limit = typeof args.limit === "number" ? args.limit : 15;
    const result = (await matchOpportunitiesForProgram(slug, limit)) as { matches?: unknown[] };
    const matches = Array.isArray(result.matches) ? result.matches : [];
    return {
      status: "done",
      summary: `Matched ${matches.length} opportunit${matches.length === 1 ? "y" : "ies"} to ${slug}.`,
      data: { matches },
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const syncGrants: AuraAction = {
  id: "sync_grants",
  label: "Sync Grant Feeds",
  module: "grants",
  kind: "prepare",
  description: "Refresh live grant intelligence from Grants.gov and SAM.gov and enrich opportunities.",
  parameters: {},
  async run(_args, ctx) {
    const sync = (await runGrantIntelligenceSync({ actorEmail: ctx.actorEmail })) as {
      enriched?: number;
      deadlinesFilled?: number;
    };
    return {
      status: "done",
      summary: `Synced live grant feeds — enriched ${sync.enriched ?? 0} opportunities and filled ${sync.deadlinesFilled ?? 0} missing deadlines.`,
      data: sync,
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const fundingIntelligenceScan: AuraAction = {
  id: "funding_intelligence_scan",
  label: "Funding Intelligence Scan",
  module: "grants",
  kind: "prepare",
  description:
    "Phase 8A.2: ingest live official funding sources, enrich full opportunity records, evaluate IFCDC eligibility, match program profiles, score preliminary + enriched final, and dedupe. Missing award amounts stay UNKNOWN (never $0). Does not submit applications.",
  parameters: {
    providers: { type: "string", description: "Comma list: grants_gov (default). Optional." },
    limitQualify: { type: "number", description: "Max opportunities to qualify this run (default 80)." },
  },
  async run(args, ctx) {
    const { runFundingIntelligenceScan } = await import("./auraFundingIntelligenceEngine");
    const providersRaw = str(args.providers);
    const providers = providersRaw
      ? (providersRaw.split(/[,\s]+/).filter(Boolean) as Array<"grants_gov" | "foundation_directory">)
      : (["grants_gov"] as Array<"grants_gov">);
    const result = await runFundingIntelligenceScan({
      actorEmail: ctx.actorEmail,
      providers,
      limitQualify: typeof args.limitQualify === "number" ? args.limitQualify : 80,
    });
    return {
      status: "done",
      summary:
        `Funding Intelligence scan complete: ingested≈${result.ingested}, qualified ${result.qualified}, `
        + `duplicates ${result.duplicatesMerged}. ${result.metrics.pipelineSummary}. ${result.metrics.addressableSummary}.`,
      data: result,
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const fundingIntelligenceAsk: AuraAction = {
  id: "funding_intelligence_ask",
  label: "Ask Funding Intelligence",
  module: "grants",
  kind: "read",
  description:
    "Query Phase 8A.2 HQ funding opportunities (verified pipeline, unknown-value counts, program fit, score explanations, official source evidence).",
  parameters: {
    question: { type: "string", description: "Natural language funding question." },
  },
  async run(args, ctx) {
    const question = str(args.question) ?? str(args.query);
    if (!question) return { status: "error", summary: "What funding question should I answer?" };
    const { answerFundingIntelligenceQuery } = await import("./auraFundingIntelligenceEngine");
    const result = await answerFundingIntelligenceQuery({ question, actorEmail: ctx.actorEmail });
    return {
      status: "done",
      summary: result.reply,
      data: result,
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const fundingIntelligenceEnrich: AuraAction = {
  id: "funding_intelligence_enrich",
  label: "Enrich Grant Opportunities",
  module: "grants",
  kind: "prepare",
  description:
    "Phase 8A.2: fetch full official opportunity records, set funding confidence (verified/partial/unknown), match IFCDC program profiles, and rescore. Does not submit applications.",
  parameters: {
    limit: { type: "number", description: "Max opportunities to enrich (default 40)." },
    onlyUnenriched: { type: "boolean", description: "Only enrich pending/failed rows (default true)." },
  },
  async run(args, ctx) {
    const { getDb } = await import("../db");
    const { ensureGrantTables } = await import("./grantsSchema");
    const { enrichAndQualifyOpportunity, buildFundingIntelligenceMetrics } = await import(
      "./auraFundingIntelligenceEngine"
    );
    await ensureGrantTables();
    const db = await getDb();
    const limit = typeof args.limit === "number" ? args.limit : 40;
    const onlyUnenriched = args.onlyUnenriched !== false;
    const rows = await db.all<{ id: string }[]>(
      onlyUnenriched
        ? `SELECT id FROM grant_opportunities
           WHERE (duplicate_of_id IS NULL OR duplicate_of_id = '')
             AND (enrichment_status IS NULL OR enrichment_status IN ('pending', 'fetch_failed', 'partial_local'))
           ORDER BY datetime(updated_at) DESC LIMIT ?`
        : `SELECT id FROM grant_opportunities
           WHERE (duplicate_of_id IS NULL OR duplicate_of_id = '')
           ORDER BY datetime(updated_at) DESC LIMIT ?`,
      limit
    );
    let unknownFunding = 0;
    let verifiedFunding = 0;
    const results = [];
    for (const row of rows) {
      const r = await enrichAndQualifyOpportunity(row.id, {
        actorEmail: ctx.actorEmail,
        emitEvents: false,
      });
      if (r.fundingAmountStatus === "unknown") unknownFunding++;
      if (r.fundingAmountStatus === "verified" || r.fundingAmountStatus === "partial") verifiedFunding++;
      results.push(r);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    const metrics = await buildFundingIntelligenceMetrics();
    return {
      status: "done",
      summary:
        `Enriched ${results.length} opportunities (${verifiedFunding} with verified/partial amounts, `
        + `${unknownFunding} UNKNOWN). ${metrics.pipelineSummary}. ${metrics.addressableSummary}.`,
      data: { enriched: results.length, unknownFunding, verifiedFunding, results, metrics },
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const fundingIntelligenceAwardability: AuraAction = {
  id: "funding_intelligence_awardability",
  label: "Verify Awardability",
  module: "grants",
  kind: "prepare",
  description:
    "Phase 8A.3: calculate IFCDC addressable funding (not total program pots), application readiness scores/classes, document gaps, matching requirements, and recommend a first pilot. Does not submit.",
  parameters: {
    limit: { type: "number", description: "Max qualified opportunities to verify (default 40)." },
  },
  async run(args, ctx) {
    const { runAwardabilityVerificationBatch } = await import("./auraFundingAwardabilityEngine");
    const { buildFundingIntelligenceMetrics } = await import("./auraFundingIntelligenceEngine");
    const result = await runAwardabilityVerificationBatch({
      limit: typeof args.limit === "number" ? args.limit : 40,
      actorEmail: ctx.actorEmail,
      onlyQualified: true,
    });
    const metrics = await buildFundingIntelligenceMetrics();
    return {
      status: "done",
      summary:
        `Awardability verified for ${result.processed} opportunities. ${metrics.addressableSummary}. `
        + `READY NOW: ${result.readyNow}. ${result.pilot.rationale}`,
      data: { ...result, metrics },
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const fundingIntelligenceDocumentReadiness: AuraAction = {
  id: "funding_intelligence_document_readiness",
  label: "Grant Document Readiness",
  module: "grants",
  kind: "prepare",
  description:
    "Phase 8A.4: sync Evidence Vault, extract official requirements, match IFCDC evidence (no invented docs), recalculate readiness including NEARLY READY/READY NOW, and deep-audit the first pilot. Does not submit.",
  parameters: {
    limit: { type: "number", description: "Max qualified opportunities (default 40)." },
  },
  async run(args, ctx) {
    const { runDocumentReadinessBatch } = await import("./auraGrantEvidenceVaultEngine");
    const { buildFundingIntelligenceMetrics } = await import("./auraFundingIntelligenceEngine");
    const result = await runDocumentReadinessBatch({
      limit: typeof args.limit === "number" ? args.limit : 40,
      actorEmail: ctx.actorEmail || "aura",
      onlyQualified: true,
    });
    const metrics = await buildFundingIntelligenceMetrics();
    const audit = result.pilotAudit as { recommendation?: string; rationale?: string; title?: string } | undefined;
    return {
      status: "done",
      summary:
        `Document readiness for ${result.processed} opportunities. READY NOW ${result.readyNow}, NEARLY READY ${result.nearlyReady}, `
        + `needs docs ${result.needsDocuments}, hard blockers on ${result.withHardBlockers}. `
        + `App-ready $${metrics.applicationReadyFunding.toLocaleString()}. `
        + (audit?.rationale || ""),
      data: { ...result, metrics },
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const fundingIntelligenceEvidencePopulation: AuraAction = {
  id: "funding_intelligence_evidence_population",
  label: "Evidence Vault Population",
  module: "grants",
  kind: "prepare",
  description:
    "Phase 8A.5: audit HQ evidence, build Founder action queue, snapshot verified org grant profile, recalculate readiness, and select next Top-5 pilots (Lead-Safe excluded). Does not invent documents or submit.",
  parameters: {
    limit: { type: "number", description: "Max qualified opportunities to recalculate (default 40)." },
  },
  async run(args, ctx) {
    const { runPhase8A5PopulationCycle } = await import("./auraGrantEvidencePopulationEngine");
    const { buildFundingIntelligenceMetrics } = await import("./auraFundingIntelligenceEngine");
    const result = await runPhase8A5PopulationCycle({
      limit: typeof args.limit === "number" ? args.limit : 40,
      actorEmail: ctx.actorEmail || "aura",
    });
    const metrics = await buildFundingIntelligenceMetrics();
    const pilot = (result.pilots as { recommendedPilot?: { title?: string }; top5?: unknown[] })?.recommendedPilot;
    const queue = (result.founderQueue as unknown[]) || [];
    return {
      status: "done",
      summary:
        `Evidence population ${result.completionPercent}% complete. Founder queue ${queue.length}. `
        + `READY NOW ${metrics.readyNowCount}, NEARLY READY ${metrics.nearlyReadyCount}. `
        + `App-ready $${metrics.applicationReadyFunding.toLocaleString()}. `
        + `Next pilot: ${pilot?.title || "none"} (Lead-Safe excluded). No submit.`,
      data: { ...result, metrics },
      navigation: { path: "/hq/grants", label: "Open Grant Center" },
    };
  },
};

const enterpriseFundingScan: AuraAction = {
  id: "enterprise_funding_scan",
  label: "Enterprise Funding Scan",
  module: "grants",
  kind: "prepare",
  description:
    "Run IFCDC Enterprise Grants Mode: scan every program, department, and initiative; return a complete Executive Funding Report; populate the Enterprise Funding Pipeline; and prepare draft proposals for all qualified opportunities (founder approval required before submission).",
  parameters: {
    syncFeeds: { type: "boolean", description: "Refresh Grants.gov/SAM.gov feeds before scanning. Default true." },
    prepareDrafts: { type: "boolean", description: "Queue full proposal drafts for qualified matches (composite >= 60). Default true." },
    minScore: { type: "number", description: "Minimum match score to include (default 40)." },
  },
  async run(args, ctx) {
    const syncFeeds = args.syncFeeds !== false;
    const prepareDrafts = args.prepareDrafts !== false;
    const minScore = typeof args.minScore === "number" ? args.minScore : undefined;
    const started = await startEnterpriseFundingScanJob({
      actorEmail: ctx.actorEmail,
      syncFeeds,
      populatePipeline: true,
      prepareDrafts,
      minScore,
    });
    return {
      status: "prepared",
      summary: formatEnterpriseJobAck(started.jobId, prepareDrafts),
      data: {
        jobId: started.jobId,
        status: started.status,
        prepareDrafts,
        narrative: formatEnterpriseJobAck(started.jobId, prepareDrafts),
      },
      navigation: { path: `/hq/grants?tab=pipeline&enterpriseJob=${started.jobId}`, label: "Track Enterprise Scan" },
      approval: APPROVAL_LINK,
    };
  },
};

const startApplication: AuraAction = {
  id: "start_application",
  label: "Start Application Workspace",
  module: "grants",
  kind: "prepare",
  description:
    "Create a grant application workspace for an opportunity (seeds writer sections and deadlines). The draft lands in the founder approval queue; nothing is submitted.",
  parameters: {
    opportunityId: { type: "string", description: "Grant opportunity id (required)." },
  },
  async run(args, ctx) {
    const opportunityId = str(args.opportunityId) ?? ctxRef(ctx, "opportunityId");
    if (!opportunityId) return { status: "error", summary: "Which opportunity should I open a workspace for?" };
    const result = (await startGrantApplicationWorkflow(opportunityId, {
      actorEmail: ctx.actorEmail,
      generateDrafts: false,
    })) as { ok?: boolean; applicationId?: string; error?: string };
    if (!result.ok) return { status: "error", summary: result.error ?? "Could not start application." };
    return {
      status: "prepared",
      summary: "Application workspace created. It is staged for your review — human approval is required before any federal submission.",
      data: result,
      navigation: { path: `/hq/grants?application=${result.applicationId}`, label: "Open workspace" },
      approval: APPROVAL_LINK,
    };
  },
};

const draftProposal: AuraAction = {
  id: "draft_proposal",
  label: "Draft Full Proposal",
  module: "grants",
  kind: "prepare",
  description:
    "Generate a full grant proposal draft (all sections) for an application using live IFCDC data. Runs as a background job and resets founder approval to pending.",
  parameters: {
    applicationId: { type: "string", description: "Grant application id (required)." },
  },
  async run(args, ctx) {
    const applicationId = str(args.applicationId) ?? ctxRef(ctx, "applicationId");
    if (!applicationId) return { status: "error", summary: "Which application should I draft?" };
    const job = (await generateFullProposalDraft(applicationId, { actorEmail: ctx.actorEmail })) as {
      jobId?: string;
    };
    return {
      status: "prepared",
      summary: "AURA is drafting the full proposal from live IFCDC data. When it finishes it will be staged for your approval — it will not be submitted automatically.",
      data: job,
      navigation: { path: `/hq/grants?application=${applicationId}`, label: "Open Grant Writer Studio" },
      approval: APPROVAL_LINK,
    };
  },
};

const draftSection: AuraAction = {
  id: "draft_section",
  label: "Draft Section with AURA",
  module: "grants",
  kind: "prepare",
  description: "Draft or regenerate a single proposal section for an application using live IFCDC data.",
  parameters: {
    applicationId: { type: "string", description: "Grant application id (required)." },
    sectionKey: { type: "string", description: "Section key, e.g. executive_summary, need_statement, budget_narrative (required)." },
    instruction: { type: "string", description: "Optional extra guidance for the section." },
  },
  async run(args, ctx) {
    const applicationId = str(args.applicationId) ?? ctxRef(ctx, "applicationId");
    const sectionKey = str(args.sectionKey) ?? ctxRef(ctx, "sectionKey");
    if (!applicationId || !sectionKey) {
      return { status: "error", summary: "I need both an application and a section to draft." };
    }
    const result = await assistWriterSectionProduction(
      applicationId,
      sectionKey,
      str(args.instruction),
      ctx.actorEmail
    );
    return {
      status: "prepared",
      summary: `Drafted the ${sectionKey.replace(/_/g, " ")} section. Review and edit before it goes to your approval queue.`,
      data: result,
      navigation: { path: `/hq/grants?application=${applicationId}`, label: "Open Grant Writer Studio" },
      approval: APPROVAL_LINK,
    };
  },
};

const summarize: AuraAction = {
  id: "summarize",
  label: "Summarize with AURA",
  module: "global",
  kind: "read",
  description: "Summarize a report, module, or the current context into an executive brief with key findings and recommended actions.",
  parameters: {
    topic: { type: "string", description: "What to summarize (e.g. 'the board report', 'this month's finances')." },
  },
  async run(args, ctx) {
    const context = await buildAuraExecutiveContext();
    const topic = str(args.topic) ?? ctxRef(ctx, "topic") ?? (ctx.module ? `the ${ctx.module} module` : "the organization");
    const reply = await auraExecutiveChat(
      `Summarize ${topic} as a concise executive brief with key findings and 3 recommended actions.`,
      context
    );
    return { status: "done", summary: reply };
  },
};

const generateReport: AuraAction = {
  id: "generate_report",
  label: "Generate Report",
  module: "executive",
  kind: "read",
  description: "Generate an executive report (financial, grants, operations, or a full organization report).",
  parameters: {
    reportType: { type: "string", enum: ["financial", "grants", "operations", "full"], description: "Report type. Default full." },
  },
  async run(args, ctx) {
    const context = await buildAuraExecutiveContext();
    const reportType = str(args.reportType) ?? ctxRef(ctx, "reportType") ?? "full";
    const prompts: Record<string, string> = {
      financial: "Generate an executive financial report covering revenue, cash flow, donations, expenses, and budget health.",
      grants: "Generate an executive grant portfolio report covering active awards, pipeline, compliance, and win rate.",
      operations: "Generate an executive operations report covering programs, facilities, compliance risks, and calendar.",
      full: "Generate a comprehensive executive organization report covering all IFCDC Headquarters modules.",
    };
    const reply = await auraExecutiveChat(prompts[reportType] ?? prompts.full, context);
    return { status: "done", summary: reply, data: { reportType } };
  },
};

const navigate: AuraAction = {
  id: "navigate",
  label: "Navigate",
  module: "global",
  kind: "read",
  description: "Navigate to an HQ module or page.",
  parameters: {
    destination: { type: "string", description: "Where to go, e.g. 'finance', 'grant center', 'workflow automation'." },
  },
  async run(args) {
    const destination = str(args.destination);
    if (!destination) return { status: "error", summary: "Where would you like to go?" };
    const nav = parseNavigationIntent(destination);
    if (!nav) return { status: "error", summary: `I could not find a module matching "${destination}".` };
    return { status: "done", summary: `Opening ${nav.label}.`, navigation: { path: nav.path, label: nav.label } };
  },
};

const createTask: AuraAction = {
  id: "create_task",
  label: "Create Task",
  module: "workflow",
  kind: "prepare",
  description: "Create an executive task assigned to a team member. Appears in Workflow Automation.",
  parameters: {
    title: { type: "string", description: "Task title (required unless linking an operating-funding follow-up)." },
    assignedTo: { type: "string", description: "Assignee email. Optional (defaults to the signed-in actor)." },
    linkOperatingFunding: {
      type: "boolean",
      description: "When true, review the daily briefing operating-funding list and create a Founder-only internal follow-up. Does not send, submit, or spend.",
    },
  },
  async run(args, ctx) {
    if (args.linkOperatingFunding === true) {
      return followUpActionResult(await createInternalExecutiveFollowUp({
        identity: followUpIdentity(ctx),
        title: str(args.title),
        linkOperatingFunding: true,
      }));
    }
    const title = str(args.title);
    if (!title) return { status: "error", summary: "What should the task be?" };
    const result = await executeCopilotAutomation("task_assignment", {
      title,
      assignedTo: str(args.assignedTo) ?? ctx.actorEmail,
    });
    return {
      status: "prepared",
      summary: `Created task "${title}".`,
      data: result,
      navigation: APPROVAL_LINK,
    };
  },
};

const createInternalFollowUp: AuraAction = {
  id: "create_internal_follow_up",
  label: "Create Internal Follow-up",
  module: "executive",
  kind: "prepare",
  description:
    "Founder-only internal HQ follow-up assigned to the Founder. Reviews the same operating-funding list as the daily briefing when linking. Does not send mail, submit a grant, or spend.",
  parameters: {
    title: { type: "string", description: "Optional title. A linked follow-up names the opportunity without adding an amount." },
    linkOperatingFunding: {
      type: "boolean",
      description: "True reviews the operating-funding list and links the first qualifying opportunity. False creates an unlinked internal Founder task.",
    },
  },
  async run(args, ctx) {
    return followUpActionResult(await createInternalExecutiveFollowUp({
      identity: followUpIdentity(ctx),
      title: str(args.title),
      linkOperatingFunding: args.linkOperatingFunding !== false,
    }));
  },
};

const explain: AuraAction = {
  id: "explain",
  label: "Explain This",
  module: "global",
  kind: "read",
  description: "Explain the current page, metric, record, or workflow in plain language using live HQ context.",
  parameters: {
    subject: { type: "string", description: "What to explain." },
  },
  async run(args, ctx) {
    const context = await buildAuraExecutiveContext();
    const subject = str(args.subject) ?? ctxRef(ctx, "subject") ?? (ctx.module ? `the ${ctx.module} module` : "this page");
    const reply = await auraExecutiveChat(
      `Explain ${subject} to the founder in plain language: what it shows, why it matters, and what to watch. Be concise.`,
      context
    );
    return { status: "done", summary: reply };
  },
};

const prepareForApproval: AuraAction = {
  id: "prepare_for_approval",
  label: "Prepare for Approval",
  module: "workflow",
  kind: "prepare",
  description:
    "Stage an item for founder review in the approval queue. Used to route grant drafts, documents, or reports to the founder. Never approves or submits — only stages.",
  parameters: {
    title: { type: "string", description: "What is being sent for approval." },
    applicationId: { type: "string", description: "Grant application id, if applicable. Optional." },
  },
  async run(args, ctx) {
    const applicationId = str(args.applicationId) ?? ctxRef(ctx, "applicationId");
    const title = str(args.title) ?? (applicationId ? "Grant draft for founder review" : `${ctx.module ?? "Item"} for founder review`);
    const instance = await createWorkflowInstance({
      workflowKey: "board_approval",
      title,
      entityType: applicationId ? "grant_founder_approval" : "aura_review",
      entityId: applicationId,
      assignedTo: FOUNDER_EMAIL,
      priority: "high",
      payload: { stagedBy: "aura", module: ctx.module ?? "global", requestedBy: ctx.actorEmail },
    });
    return {
      status: "pending_approval",
      summary: `"${title}" is staged for your approval. Nothing will be submitted, sent, or finalized until you approve it.`,
      data: instance,
      approval: APPROVAL_LINK,
    };
  },
};

const knowledgeLookup: AuraAction = {
  id: "knowledge_lookup",
  label: "Look Up IFCDC Data",
  module: "global",
  kind: "read",
  description:
    "Retrieve verified IFCDC institutional data (budgets, program descriptions, financials, registration, mission/vision, prior approved narratives) from the organizational knowledge base and answer grounded in those sources.",
  parameters: {
    query: { type: "string", description: "What IFCDC information to retrieve (required)." },
  },
  async run(args, _ctx) {
    const query = str(args.query);
    if (!query) return { status: "error", summary: "What IFCDC information should I look up?" };
    const { retrieveKnowledge } = await import("./knowledgeBaseEngine");
    const results = await retrieveKnowledge(query, { topK: 6 });
    if (!results.length) {
      return {
        status: "done",
        summary:
          "The knowledge base has no indexed IFCDC records for that yet. Open the AURA Knowledge Base and run Reindex from HQ, or upload the source document.",
        navigation: { path: "/hq/knowledge", label: "Open AURA Knowledge Base" },
      };
    }
    const grounding = results
      .map((r, i) => `[Source ${i + 1}] ${r.title} (${r.sourceType})\n${r.content.slice(0, 1200)}`)
      .join("\n\n");
    const reply = await auraExecutiveChat(
      `Answer this using ONLY the IFCDC knowledge base sources below. Cite figures exactly; do not invent data.\n\nQuestion: ${query}\n\n${grounding}`,
      "You are AURA, IFCDC's institutional grant writer. Ground every answer in the provided IFCDC sources."
    );
    return {
      status: "done",
      summary: reply,
      data: { sources: results.map((r) => ({ title: r.title, sourceType: r.sourceType, score: r.score })) },
      navigation: { path: "/hq/knowledge", label: "Open AURA Knowledge Base" },
    };
  },
};

const fixWorkflow: AuraAction = {
  id: "fix_workflow",
  label: "Fix This Workflow",
  module: "workflow",
  kind: "prepare",
  description: "Analyze a workflow or scheduled job and recommend corrective steps. Recommends only — does not change or run anything without approval.",
  parameters: {
    workflowInstanceId: { type: "string", description: "Workflow instance or job id. Optional." },
    problem: { type: "string", description: "What seems wrong. Optional." },
  },
  async run(args, ctx) {
    const context = await buildAuraExecutiveContext();
    const ref = str(args.workflowInstanceId) ?? ctxRef(ctx, "workflowInstanceId") ?? "the selected workflow";
    const problem = str(args.problem) ?? ctxRef(ctx, "problem") ?? "review its status and recent failures";
    const reply = await auraExecutiveChat(
      `A workflow (${ref}) needs attention: ${problem}. Diagnose the likely cause and give the founder a short, numbered corrective plan. Recommend only — do not take action.`,
      context
    );
    return {
      status: "done",
      summary: reply,
      navigation: { path: "/hq/workflows", label: "Open Workflow Automation" },
    };
  },
};

const techBriefing: AuraAction = {
  id: "tech_system_briefing",
  label: "Technical System Briefing",
  module: "executive",
  kind: "read",
  description:
    "Founder-only live Technical Command briefing: health score, critical failures, degraded integrations, GitHub vs Render alignment, and fix-first priorities.",
  parameters: {
    focus: {
      type: "string",
      enum: ["full", "deploy", "integrations", "apis"],
      description: "Optional focus area.",
    },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode) {
      return { status: "error", summary: "Technical Command Mode requires Founder Mode." };
    }
    const { handleTechnicalCommand } = await import("./auraTechnicalCommandEngine");
    const focus = str(args.focus);
    const command =
      focus === "deploy"
        ? "Compare GitHub main to Render live"
        : focus === "integrations"
          ? "Check all integrations"
          : focus === "apis"
            ? "Show me failed APIs and run a safe smoke check"
            : "Check the entire system and give me a technical briefing";
    const result = await handleTechnicalCommand({
      command,
      channel: "hq_web",
      actorEmail: ctx.actorEmail,
      founderMode: true,
    });
    return {
      status: result.ok ? "done" : "error",
      summary: result.reply,
      data: result.briefing,
      navigation: { path: "/hq/aura", label: "Open AURA Command" },
    };
  },
};

const techOpenTicket: AuraAction = {
  id: "tech_open_repair_ticket",
  label: "Open Technical Repair Ticket",
  module: "executive",
  kind: "prepare",
  description:
    "Founder-only: open a repair ticket for Tessa from the live Technical Command diagnosis. Does not deploy or change production.",
  parameters: {
    title: { type: "string", description: "Optional ticket title." },
    notes: { type: "string", description: "Optional Founder notes." },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode) {
      return { status: "error", summary: "Technical Command Mode requires Founder Mode." };
    }
    const { handleTechnicalCommand } = await import("./auraTechnicalCommandEngine");
    const notes = str(args.notes) || str(args.title) || "Create a repair task for Tessa";
    const result = await handleTechnicalCommand({
      command: `Create a repair task for Tessa. ${notes}`,
      channel: "hq_web",
      actorEmail: ctx.actorEmail,
      founderMode: true,
    });
    return {
      status: result.ticketId ? "prepared" : result.ok ? "done" : "error",
      summary: result.reply,
      data: { ticketId: result.ticketId, briefing: result.briefing },
      approval: { path: "/hq/aura", label: "Review Technical Command tickets" },
    };
  },
};

const orgMemoryLookup: AuraAction = {
  id: "org_memory_lookup",
  label: "Organizational Memory Lookup",
  module: "executive",
  kind: "read",
  description:
    "Retrieve verified IFCDC organizational facts from the approved Knowledge Base. Separates facts from recommendations and lists gaps.",
  parameters: {
    query: { type: "string", description: "What organizational fact to retrieve." },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Organizational Memory requires Founder Mode for confidential domains." };
    }
    const { retrieveOrganizationalMemory } = await import("./auraOrganizationalMemory");
    const memory = await retrieveOrganizationalMemory(str(args.query) || "IFCDC mission and programs", { topK: 8 });
    return {
      status: "done",
      summary: memory.speechSummary,
      data: memory,
      navigation: { path: "/hq/knowledge", label: "Open Knowledge Base" },
    };
  },
};

const decisionSupportAsk: AuraAction = {
  id: "decision_support_ask",
  label: "Cross-Module Decision Support",
  module: "executive",
  kind: "read",
  description:
    "Cross-module Founder decision support with live facts, options, risks, citations, and whether Founder approval is required. Use for hire/affordability and multi-module tradeoffs.",
  parameters: {
    question: { type: "string", description: "Decision question." },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Decision Support requires Founder Mode." };
    }
    const { answerDecisionSupportQuestion } = await import("./auraDecisionSupport");
    const result = await answerDecisionSupportQuestion(str(args.question) || "What needs Founder attention?");
    return {
      status: "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/aura", label: "Open AURA Command" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/workflows", label: "Founder approval may be required" }
        : undefined,
    };
  },
};

const intelligenceMetrics: AuraAction = {
  id: "intelligence_metrics",
  label: "AURA Intelligence Metrics",
  module: "executive",
  kind: "read",
  description: "Show AURA Intelligence Dashboard metrics: commands, tool success, knowledge quality, gaps, and upgrade recommendations.",
  parameters: {},
  async run(_args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Intelligence metrics require Founder access." };
    }
    const { buildAuraIntelligenceMetrics } = await import("./auraIntelligenceMetrics");
    const metrics = await buildAuraIntelligenceMetrics();
    return {
      status: "done",
      summary: `AURA Intelligence: ${metrics.commands.total24h} HQ intelligence events in 24h; tech score ${metrics.technical.healthScore ?? "n/a"}; ${metrics.outstandingGaps.length} outstanding gaps.`,
      data: metrics,
      navigation: { path: "/hq/aura", label: "Open AURA Intelligence" },
    };
  },
};

const executiveAgentTeam: AuraAction = {
  id: "executive_agent_team",
  label: "Executive Agent Team",
  module: "executive",
  kind: "read",
  description:
    "Founder-only multi-agent orchestration. AURA delegates to CFO, Grants, CTO, HR, Operations, Compliance, Communications, Knowledge, and Analyst specialists, then returns one unified executive briefing. Use for board meeting prep or capital/funding strategy.",
  parameters: {
    request: { type: "string", description: "Executive request, e.g. prepare board meeting or raise $10 million strategy." },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Executive Agent Team requires Founder Mode." };
    }
    const { runEnterpriseBrain } = await import("./auraEnterpriseBrain");
    const result = await runEnterpriseBrain({
      request: str(args.request) || "Prepare an executive multi-agent briefing",
      channel: "hq_web",
      actorEmail: ctx.actorEmail,
      founderMode: true,
    });
    return {
      status: "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/aura", label: "Open AURA Command" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/workflows", label: "Founder approval required for execution" }
        : undefined,
    };
  },
};

const enterpriseBrain: AuraAction = {
  id: "enterprise_brain",
  label: "Enterprise Brain 2.0",
  module: "executive",
  kind: "read",
  description:
    "AURA Enterprise Brain 2.0 — daily briefing, digital org model, predictive risks, strategic goals proximity, and Founder focus list. Uses live HQ data only.",
  parameters: {
    request: {
      type: "string",
      description: "e.g. daily briefing, what should I work on today, biggest risks, strategic goals",
    },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Enterprise Brain requires Founder Mode." };
    }
    const { runEnterpriseBrain } = await import("./auraEnterpriseBrain");
    const result = await runEnterpriseBrain({
      request: str(args.request) || "What should I work on today?",
      channel: "hq_web",
      actorEmail: ctx.actorEmail,
      founderMode: true,
    });
    return {
      status: "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/aura", label: "Open AURA Command" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/workflows", label: "Founder approval required for execution" }
        : undefined,
    };
  },
};

const executiveDecisionIntelligence: AuraAction = {
  id: "executive_decision_intelligence",
  label: "Executive Decision Intelligence",
  module: "executive",
  kind: "read",
  description:
    "AURA Enterprise Brain 3.0 — Executive Decision Intelligence: apply/hire/expand/afford, multi-scenario what-if, scorecard, strategic goals, opportunities, weekly review. Live HQ evidence; Founder approval for major actions.",
  parameters: {
    request: {
      type: "string",
      description: "e.g. Should we hire five employees? What happens if we receive a $2 million grant?",
    },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Executive Decision Intelligence requires Founder Mode." };
    }
    const { runExecutiveDecisionIntelligence } = await import("./auraExecutiveDecisionIntelligence");
    const result = await runExecutiveDecisionIntelligence({
      request: str(args.request) || "Show the Enterprise Brain 3.0 Dashboard",
      channel: "hq_web",
      founderMode: true,
    });
    return {
      status: "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/executive-brain", label: "Open Enterprise Brain Dashboard" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/workflows", label: "Founder approval required for execution" }
        : undefined,
    };
  },
};

const enterpriseOs: AuraAction = {
  id: "enterprise_os",
  label: "Enterprise OS 4.0",
  module: "executive",
  kind: "read",
  description:
    "AURA Enterprise OS 4.0 — Mission Control, autonomous workflows, task orchestration, knowledge graph, enterprise search, scenario planning, executive automation. Founder approval for high-impact actions.",
  parameters: {
    request: {
      type: "string",
      description: "e.g. Show Mission Control, orchestrate grant opportunity, knowledge graph, monthly board packet",
    },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Enterprise OS requires Founder Mode." };
    }
    const { runEnterpriseOs } = await import("./auraEnterpriseOs4");
    const result = await runEnterpriseOs({
      request: str(args.request) || "Show Mission Control",
      channel: "hq_web",
      founderMode: true,
      actorEmail: ctx.actorEmail,
    });
    return {
      status: "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/enterprise-os", label: "Open Enterprise OS Mission Control" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/workflows", label: "Founder approval required for execution" }
        : undefined,
    };
  },
};

const enterpriseOperations5: AuraAction = {
  id: "enterprise_operations_5",
  label: "Enterprise Operations 5.0",
  module: "executive",
  kind: "execute",
  description:
    "AURA Enterprise Operations 5.0 — coordinate grants/finance/HR/software/compliance into ops runs, prepare board packets and recurring cadences, show Command Center. Founder approval for high-impact and external distribution.",
  parameters: {
    request: {
      type: "string",
      description: "e.g. Prepare next month's board meeting, Show Command Center, Prepare weekly executive report",
    },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Enterprise Operations 5.0 requires Founder Mode." };
    }
    const { runEnterpriseOperations5 } = await import("./auraEnterpriseOs5");
    const result = await runEnterpriseOperations5({
      request: str(args.request) || "Show Enterprise Operations Command Center",
      actorEmail: ctx.actorEmail,
      founderMode: true,
      channel: "hq_web",
    });
    return {
      status: result.founderApprovalRequired ? "pending_approval" : "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/enterprise-ops", label: "Open Enterprise Operations 5.0" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/enterprise-ops", label: "Founder approval required" }
        : undefined,
    };
  },
};

const enterpriseReadinessCertification: AuraAction = {
  id: "enterprise_readiness_certification",
  label: "Enterprise Readiness Certification",
  module: "executive",
  kind: "execute",
  description:
    "Run or show Enterprise Readiness Certification — live module/integration/security/quality validation toward 100% production certification. No demo data.",
  parameters: {
    request: {
      type: "string",
      description: "e.g. Run enterprise readiness certification, Show readiness dashboard, Run deep quality certification",
    },
  },
  async run(args, ctx) {
    const { runEnterpriseReadinessCommand } = await import("./enterpriseReadinessCertificationEngine");
    const result = await runEnterpriseReadinessCommand({
      request: str(args.request) || "Show readiness dashboard",
      actorEmail: ctx.actorEmail,
      founderMode: Boolean(ctx.identity?.founderMode || ctx.identity?.isFounder),
    });
    return {
      status: result.founderApprovalRequired ? "pending_approval" : "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/enterprise-readiness", label: "Open Enterprise Readiness Certification" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/enterprise-readiness", label: "Founder Mode required to run certification" }
        : undefined,
    };
  },
};

const autonomousOperations: AuraAction = {
  id: "autonomous_operations",
  label: "AURA Autonomous Operations",
  module: "executive",
  kind: "execute",
  description:
    "AURA as Executive Chief of Staff — Founder Workspace, daily briefing, autonomous prep cycle, proactive recommendations. High-impact actions stay Founder-gated.",
  parameters: {
    request: {
      type: "string",
      description: "e.g. Show Founder Workspace, Run autonomous cycle, Daily briefing, Today's priorities",
    },
  },
  async run(args, ctx) {
    const { runAutonomousOperationsCommand } = await import("./auraAutonomousOperations");
    const result = await runAutonomousOperationsCommand({
      request: str(args.request) || "Show Founder Workspace",
      actorEmail: ctx.actorEmail,
      founderMode: Boolean(ctx.identity?.founderMode || ctx.identity?.isFounder),
    });
    return {
      status: result.founderApprovalRequired ? "pending_approval" : "done",
      summary: result.speechSummary,
      data: result,
      navigation: { path: "/hq/founder-workspace", label: "Open Founder Workspace" },
      approval: result.founderApprovalRequired
        ? { path: "/hq/founder-workspace", label: "Founder Mode required" }
        : undefined,
    };
  },
};

// ---------------------------------------------------------------------------
// Executive Operations (Founder Mode execute)
// ---------------------------------------------------------------------------

const sendEmail: AuraAction = {
  id: "send_email",
  label: "Send Email",
  module: "communications",
  kind: "execute",
  description:
    "Founder Mode: send branded HTML email via Resend. Prefer { to, intent, context } and let AURA compose. "
    + "Or pass { to, subject, body }. Never paste multi-step instructions into body. Placeholders are replaced with AURA-generated content.",
  parameters: {
    to: { type: "string", description: "Recipient email, comma-separated list, or 'board'." },
    subject: { type: "string", description: "Optional subject hint." },
    body: { type: "string", description: "Optional plain-text body. Do not pass instruction dumps." },
    intent: { type: "string", description: "What the email should accomplish — AURA composes from this." },
    context: { type: "string", description: "Extra HQ context for personalization." },
    module: { type: "string", description: "HQ module hint (grants, executive, bookings, …)." },
    generate: { type: "boolean", description: "Force AURA composition even when body is provided." },
    recipientName: { type: "string", description: "Optional recipient display name." },
  },
  required: ["to"],
  async run(args, ctx) {
    return executeSendEmail(args, ctx);
  },
};

const sendSms: AuraAction = {
  id: "send_sms",
  label: "Send SMS",
  module: "communications",
  kind: "execute",
  description:
    "Founder Mode: send SMS via Twilio. ONLY pass { to, message }. Use to='founder' or E.164. Never paste the full prompt.",
  parameters: {
    to: { type: "string", description: "Phone E.164 or 'founder'." },
    message: { type: "string", description: "SMS message only (max ~320 chars)." },
  },
  required: ["to", "message"],
  async run(args, ctx) {
    return executeSendSms(args, ctx);
  },
};

const placeCall: AuraAction = {
  id: "place_call",
  label: "Place Phone Call",
  module: "communications",
  kind: "execute",
  description: "Founder Mode: place an outbound Twilio call (e.g. 'Call me').",
  parameters: {
    to: { type: "string", description: "Phone E.164 or 'founder'." },
    message: { type: "string", description: "Spoken message." },
  },
  required: ["to", "message"],
  async run(args, ctx) {
    return executePlaceCall(args, ctx);
  },
};

const sendNotification: AuraAction = {
  id: "send_notification",
  label: "Send HQ Notification",
  module: "communications",
  kind: "execute",
  description:
    "Founder Mode: post a Headquarters leadership notification. ONLY pass { title, message, recipient? or role? }.",
  parameters: {
    title: { type: "string", description: "Notification title only." },
    message: { type: "string", description: "Notification message only." },
    recipient: { type: "string", description: "Optional recipient email or 'founder'." },
    role: { type: "string", description: "Optional role target (e.g. founder, board)." },
  },
  required: ["title", "message"],
  async run(args, ctx) {
    return executeSendNotification(args, ctx);
  },
};

const broadcastAnnouncement: AuraAction = {
  id: "broadcast_announcement",
  label: "Broadcast Announcement",
  module: "communications",
  kind: "execute",
  description:
    "Founder Mode: publish an org announcement. High-impact — stages for confirmation unless confirmed=true.",
  parameters: {
    title: { type: "string" },
    body: { type: "string" },
    priority: { type: "string", enum: ["normal", "high"] },
    confirmed: { type: "boolean", description: "Set true only after Founder confirms publish." },
  },
  async run(args, ctx) {
    return executeBroadcastAnnouncement(args, ctx);
  },
};

const scheduleReminder: AuraAction = {
  id: "schedule_reminder",
  label: "Schedule Reminder",
  module: "workflow",
  kind: "execute",
  description: "Founder Mode: schedule a follow-up reminder in Workflows + HQ alert.",
  parameters: {
    title: { type: "string" },
    message: { type: "string" },
  },
  async run(args, ctx) {
    return executeScheduleReminder(args, ctx);
  },
};

const createCalendarEvent: AuraAction = {
  id: "create_calendar_event",
  label: "Create Calendar Event",
  module: "executive",
  kind: "execute",
  description: "Founder Mode: create a real HQ calendar meeting/event.",
  parameters: {
    title: { type: "string" },
    description: { type: "string" },
    startAt: { type: "string", description: "ISO start time. Optional — defaults to +1 hour." },
    endAt: { type: "string" },
    location: { type: "string" },
  },
  async run(args, ctx) {
    return executeCreateCalendarEvent(args, ctx);
  },
};

const cancelCalendarEvent: AuraAction = {
  id: "cancel_calendar_event",
  label: "Cancel Calendar Event",
  module: "executive",
  kind: "execute",
  description: "Founder Mode: cancel a matching HQ calendar event.",
  parameters: {
    query: { type: "string", description: "Title/keywords to match." },
    title: { type: "string" },
  },
  async run(args, ctx) {
    return executeCancelCalendarEvent(args, ctx);
  },
};

const createDocument: AuraAction = {
  id: "create_document",
  label: "Create / Save Document",
  module: "documents",
  kind: "execute",
  description: "Founder Mode: save a report/document into Document Center.",
  parameters: {
    title: { type: "string" },
    body: { type: "string" },
  },
  async run(args, ctx) {
    return executeSaveReport(args, ctx);
  },
};

const generateExecutiveReport: AuraAction = {
  id: "generate_executive_report",
  label: "Generate Executive Report",
  module: "executive",
  kind: "execute",
  description: "Founder Mode: generate today's executive report from live HQ data and save it.",
  parameters: {
    request: { type: "string" },
  },
  async run(args, ctx) {
    return executeGenerateExecutiveReport(args, ctx);
  },
};

const enterpriseDiagnostics: AuraAction = {
  id: "enterprise_diagnostics",
  label: "Enterprise Diagnostics",
  module: "executive",
  kind: "execute",
  description: "Founder Mode: run live Technical Command / enterprise diagnostics across HQ modules.",
  parameters: {
    request: { type: "string" },
  },
  async run(args, ctx) {
    return executeEnterpriseDiagnostics(args, ctx);
  },
};

const preparePayroll: AuraAction = {
  id: "prepare_payroll_summary",
  label: "Prepare Payroll",
  module: "hr",
  kind: "execute",
  description:
    "Founder Mode: prepare a payroll summary from live data. Does NOT run payroll or issue payments — stages for approval.",
  parameters: {},
  async run(args, ctx) {
    return executePreparePayrollSummary(args, ctx);
  },
};

/** Phase 4 — HR / Finance / Projects / Donations read + prepare tools */
const hrWorkforceSummaryAction: AuraAction = {
  id: "hr_workforce_summary",
  label: "HR Workforce Summary",
  module: "hr",
  kind: "read",
  description: "Summarize active workforce by person type, department, recent hires, and volunteer hours.",
  parameters: {},
  async run() {
    const { hrWorkforceSummary } = await import("./auraModuleToolsEngine");
    const result = await hrWorkforceSummary();
    return { status: "done", ...result };
  },
};

const listPeopleAction: AuraAction = {
  id: "list_people",
  label: "List People",
  module: "hr",
  kind: "read",
  description: "List people by type (employee, volunteer, board_member, contractor). Read-only.",
  parameters: {
    personType: {
      type: "string",
      enum: ["employee", "volunteer", "board_member", "contractor"],
      description: "Person type. Default employee.",
    },
    limit: { type: "number", description: "Max rows (default 25, max 100)." },
  },
  async run(args) {
    const { hrListPeople } = await import("./auraModuleToolsEngine");
    const result = await hrListPeople({
      personType: str(args.personType),
      limit: typeof args.limit === "number" ? args.limit : undefined,
    });
    return { status: "done", ...result };
  },
};

const listJobApplicantsAction: AuraAction = {
  id: "list_job_applicants",
  label: "List Job Applicants",
  module: "hr",
  kind: "read",
  description: "List job applicants, optionally filtered by status. Read-only.",
  parameters: {
    status: { type: "string", description: "Optional status filter (new, reviewing, interview, hired, rejected)." },
    limit: { type: "number", description: "Max rows (default 25)." },
  },
  async run(args) {
    const { hrListApplicants } = await import("./auraModuleToolsEngine");
    const result = await hrListApplicants({
      status: str(args.status),
      limit: typeof args.limit === "number" ? args.limit : undefined,
    });
    return { status: "done", ...result };
  },
};

const prepareApplicantReviewAction: AuraAction = {
  id: "prepare_applicant_review",
  label: "Prepare Applicant Review",
  module: "hr",
  kind: "prepare",
  description:
    "Stage an applicant review workflow for HR/Founder. Does not hire or change employment status.",
  parameters: {
    applicantId: { type: "string", description: "Applicant id. Optional — defaults to newest open applicant." },
    note: { type: "string", description: "Optional review note." },
  },
  async run(args, ctx) {
    const { hrPrepareApplicantReview } = await import("./auraModuleToolsEngine");
    return hrPrepareApplicantReview({
      applicantId: str(args.applicantId),
      note: str(args.note),
      actorEmail: ctx.actorEmail,
    });
  },
};

const financeOverviewAction: AuraAction = {
  id: "finance_overview",
  label: "Finance Overview",
  module: "finance",
  kind: "read",
  description: "Read live finance dashboard: donations, expenses, cash, health score, projected cash flow.",
  parameters: {},
  async run() {
    const { financeOverview } = await import("./auraModuleToolsEngine");
    const result = await financeOverview();
    return { status: "done", ...result };
  },
};

const listPendingExpensesAction: AuraAction = {
  id: "list_pending_expenses",
  label: "List Pending Expenses",
  module: "finance",
  kind: "read",
  description: "List finance expenses awaiting approval. Read-only — does not approve or pay.",
  parameters: {
    limit: { type: "number", description: "Max rows (default 25)." },
  },
  async run(args) {
    const { financeListPendingExpenses } = await import("./auraModuleToolsEngine");
    const result = await financeListPendingExpenses(typeof args.limit === "number" ? args.limit : 25);
    return { status: "done", ...result };
  },
};

const prepareFinanceBriefAction: AuraAction = {
  id: "prepare_finance_brief",
  label: "Prepare Finance Brief",
  module: "finance",
  kind: "prepare",
  description:
    "Prepare a finance brief (overview + pending expenses) and stage for workflow review. Does not issue payments.",
  parameters: {
    focus: { type: "string", description: "Optional focus area for the brief." },
  },
  async run(args, ctx) {
    const { financePrepareBrief } = await import("./auraModuleToolsEngine");
    return financePrepareBrief({ actorEmail: ctx.actorEmail, focus: str(args.focus) });
  },
};

const donationSummaryAction: AuraAction = {
  id: "donation_summary",
  label: "Donation Summary",
  module: "finance",
  kind: "read",
  description: "Summarize donation totals by source and recent monthly trend. Read-only.",
  parameters: {},
  async run() {
    const { donationSummary } = await import("./auraModuleToolsEngine");
    const result = await donationSummary();
    return { status: "done", ...result };
  },
};

const listRecentDonationsAction: AuraAction = {
  id: "list_recent_donations",
  label: "List Recent Donations",
  module: "finance",
  kind: "read",
  description: "List recent donation funding events. Read-only — does not charge cards or mutate Stripe/PayPal.",
  parameters: {
    limit: { type: "number", description: "Max rows (default 25)." },
  },
  async run(args) {
    const { listRecentDonations } = await import("./auraModuleToolsEngine");
    const result = await listRecentDonations(typeof args.limit === "number" ? args.limit : 25);
    return { status: "done", ...result };
  },
};

const listOpsProjectsAction: AuraAction = {
  id: "list_ops_projects",
  label: "List Ops Projects",
  module: "executive",
  kind: "read",
  description: "List operations projects with status, priority, tasks, and milestones. Read-only.",
  parameters: {
    status: { type: "string", description: "Optional status filter (planning, active, completed, on_hold)." },
    limit: { type: "number", description: "Max rows (default 25)." },
  },
  async run(args) {
    const { projectsList } = await import("./auraModuleToolsEngine");
    const result = await projectsList({
      status: str(args.status),
      limit: typeof args.limit === "number" ? args.limit : undefined,
    });
    return { status: "done", ...result };
  },
};

const prepareOpsProjectAction: AuraAction = {
  id: "prepare_ops_project",
  label: "Prepare Ops Project",
  module: "executive",
  kind: "prepare",
  description:
    "Create an ops project draft in planning status for review. Does not activate production workstreams.",
  parameters: {
    title: { type: "string", description: "Project title (required)." },
    description: { type: "string", description: "Optional description." },
    priority: { type: "string", enum: ["critical", "high", "normal", "low"], description: "Priority. Default normal." },
    dueDate: { type: "string", description: "Optional due date YYYY-MM-DD." },
  },
  required: ["title"],
  async run(args, ctx) {
    const { projectsPrepareDraft } = await import("./auraModuleToolsEngine");
    return projectsPrepareDraft({
      title: str(args.title) || "",
      description: str(args.description),
      priority: str(args.priority),
      dueDate: str(args.dueDate),
      actorEmail: ctx.actorEmail,
    });
  },
};

const listOperationalEventsAction: AuraAction = {
  id: "list_operational_events",
  label: "List Operational Events",
  module: "executive",
  kind: "read",
  description:
    "List recent AURA operational events (bookings, payments, SMS failures) from the Phase 5 event bus.",
  parameters: {
    type: {
      type: "string",
      description:
        "Optional filter: booking_created, booking_failed, payment_completed, sms_send_failed, sms_delivery_failed.",
    },
    limit: { type: "number", description: "Max rows (default 25)." },
  },
  async run(args) {
    const { listAuraOperationalEvents } = await import("./auraOperationalEvents");
    const entries = await listAuraOperationalEvents({
      type: str(args.type),
      limit: typeof args.limit === "number" ? args.limit : 25,
    });
    return {
      status: "done",
      summary: `Found ${entries.length} operational event${entries.length === 1 ? "" : "s"}${
        str(args.type) ? ` of type ${str(args.type)}` : ""
      }.`,
      data: { count: entries.length, entries },
      navigation: { path: "/hq/aura-brain", label: "Open AURA Brain" },
    };
  },
};

const complianceReport: AuraAction = {
  id: "generate_compliance_report",
  label: "Generate Compliance Report",
  module: "executive",
  kind: "execute",
  description: "Founder Mode: generate and save a compliance report from Mission Control.",
  parameters: {},
  async run(args, ctx) {
    return executeComplianceReport(args, ctx);
  },
};

const queueGrantSubmission: AuraAction = {
  id: "queue_grant_submission",
  label: "Queue Grant Submission",
  module: "grants",
  kind: "execute",
  description:
    "Founder Mode: queue a grant application for submission. NEVER submits externally — always waits for Founder approval.",
  parameters: {
    applicationId: { type: "string" },
    note: { type: "string" },
  },
  async run(args, ctx) {
    return executeQueueGrantSubmission(args, ctx);
  },
};

const runLiveGrantWorkflow: AuraAction = {
  id: "run_live_grant_workflow",
  label: "Run Live Grant Workflow",
  module: "grants",
  kind: "execute",
  description:
    "Founder Mode: find the best live grant for IFCDC, match programs, draft the full proposal from real org data, identify gaps, and stage for Founder approval. Does NOT submit to Grants.gov.",
  parameters: {
    program: { type: "string", description: "Optional program slug filter" },
    query: { type: "string", description: "Optional focus query" },
    opportunityId: { type: "string", description: "Optional specific opportunity id" },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return {
        status: "error",
        summary: "Founder Mode required to run the live grant executive workflow.",
      };
    }
    return executeRunLiveGrantWorkflow(args, {
      ...ctx,
      identity: { ...ctx.identity!, founderMode: true },
    });
  },
};

const confirmGrantPortalSubmission: AuraAction = {
  id: "confirm_grant_portal_submission",
  label: "Confirm Portal Submission",
  module: "grants",
  kind: "execute",
  description:
    "Founder Mode: after you submit in Grants.gov, record the portal confirmation ID so HQ can track and notify until award decision. Requires prior Founder approval.",
  parameters: {
    applicationId: { type: "string" },
    portalConfirmationId: { type: "string" },
    portalUrl: { type: "string" },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return {
        status: "error",
        summary: "Founder Mode required to confirm portal submission.",
      };
    }
    return executeConfirmGrantPortalSubmission(args, {
      ...ctx,
      identity: { ...ctx.identity!, founderMode: true },
    });
  },
};

const monitorGrantApplication: AuraAction = {
  id: "monitor_grant_application",
  label: "Monitor Grant Application",
  module: "grants",
  kind: "execute",
  description: "Founder Mode: status, aging, and next actions for a tracked grant application.",
  parameters: {
    applicationId: { type: "string" },
  },
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return {
        status: "error",
        summary: "Founder Mode required to monitor grant applications via AURA.",
      };
    }
    return executeMonitorGrantApplication(args, {
      ...ctx,
      identity: { ...ctx.identity!, founderMode: true },
    });
  },
};

const notifyWhenFinished: AuraAction = {
  id: "notify_when_finished",
  label: "Notify When Finished",
  module: "communications",
  kind: "execute",
  description: "Founder Mode: register a completion notification (HQ + SMS).",
  parameters: {
    message: { type: "string" },
  },
  async run(args, ctx) {
    return executeNotifyWhenFinished(args, ctx);
  },
};

function requireSeFounder(ctx: AuraActionContext): AuraActionResult | null {
  if (ctx.identity?.founderMode || ctx.identity?.isFounder) return null;
  return { status: "error", summary: "Founder Mode required for this software engineering action." };
}

const sePortfolioStatus: AuraAction = {
  id: "se_portfolio_status",
  label: "Software Portfolio Status",
  module: "software",
  kind: "read",
  description: "IFCDC Software Division portfolio: app health, GitHub vs Render alignment, open diagnoses, pending Founder approvals.",
  parameters: {},
  async run(_args, _ctx) {
    const { buildSoftwareEngineeringDashboard } = await import("./auraSoftwareEngineeringEngine");
    const data = await buildSoftwareEngineeringDashboard();
    return {
      status: "done",
      summary: (await import("./auraCommandReplies")).explainSoftwarePortfolio(data),
      data,
      navigation: { path: "/hq/software-engineering", label: "Open Software Engineering" },
    };
  },
};

const seDiagnose: AuraAction = {
  id: "se_diagnose",
  label: "Diagnose Software Issue",
  module: "software",
  kind: "prepare",
  description: "Diagnose a bug/crash/API failure with root cause, affected files, severity, risk, required tests, and Founder approval flag.",
  parameters: {
    symptom: { type: "string", description: "What is broken or the error observed." },
    repoId: { type: "string" },
  },
  async run(args, ctx) {
    const symptom = str(args.symptom) || str(args.query) || "Investigate reported software issue";
    const { diagnoseIssue } = await import("./auraSoftwareEngineeringEngine");
    const data = await diagnoseIssue({
      symptom,
      repoId: str(args.repoId),
      actorEmail: ctx.actorEmail,
      founderMode: Boolean(ctx.identity?.founderMode || ctx.identity?.isFounder),
    });
    return {
      status: "prepared",
      summary: `${data.severity}: ${data.rootCause}`,
      data,
      navigation: { path: "/hq/software-engineering", label: "Review diagnosis" },
      approval: { path: "/hq/software-engineering", label: "Founder gate before production change" },
    };
  },
};

const sePrepareFix: AuraAction = {
  id: "se_prepare_fix",
  label: "Prepare Fix Package",
  module: "software",
  kind: "execute",
  description: "Founder Mode: create an isolated aura/se-* change package (branch when workspace configured). Never edits production main directly.",
  parameters: {
    title: { type: "string" },
    diagnosisId: { type: "string" },
    repoId: { type: "string" },
  },
  async run(args, ctx) {
    const denied = requireSeFounder(ctx);
    if (denied) return denied;
    const title = str(args.title) || "AURA software fix";
    const { prepareFixPackage } = await import("./auraSoftwareEngineeringEngine");
    const data = await prepareFixPackage({
      title,
      diagnosisId: str(args.diagnosisId),
      repoId: str(args.repoId),
      actorEmail: ctx.actorEmail,
      founderMode: true,
    });
    return {
      status: "prepared",
      summary: `Change package ${data.id} on branch ${data.branch}. Tests and Founder approval required before push.`,
      data,
      navigation: { path: "/hq/software-engineering", label: "Open change package" },
      approval: { path: "/hq/software-engineering", label: "Request Founder approval" },
    };
  },
};

const seRunTests: AuraAction = {
  id: "se_run_tests",
  label: "Run Engineering Tests",
  module: "software",
  kind: "execute",
  description: "Founder Mode: run real npm check/build/test when AURA_SE_WORKSPACE_ROOT is set. Never fakes a pass.",
  parameters: {
    changePackageId: { type: "string" },
    relativeCwd: { type: "string" },
  },
  async run(args, ctx) {
    const denied = requireSeFounder(ctx);
    if (denied) return denied;
    const { runSoftwareEngineeringTests } = await import("./auraSoftwareTestRunner");
    const data = await runSoftwareEngineeringTests({
      changePackageId: str(args.changePackageId),
      relativeCwd: str(args.relativeCwd),
      actorEmail: ctx.actorEmail,
    });
    return {
      status: data.status === "passed" ? "done" : data.status === "blocked_no_workspace" ? "prepared" : "error",
      summary: data.message,
      data,
    };
  },
};

const sePreparePr: AuraAction = {
  id: "se_prepare_pr",
  label: "Prepare Pull Request",
  module: "software",
  kind: "execute",
  description: "Founder Mode: prepare PR instructions (gh pr create). Push/merge still need Founder approval.",
  parameters: {
    branch: { type: "string" },
    title: { type: "string" },
    body: { type: "string" },
  },
  async run(args, ctx) {
    const denied = requireSeFounder(ctx);
    if (denied) return denied;
    const { buildPrInstructions, getLocalGitStatus } = await import("./auraSoftwareGitEngine");
    const status = await getLocalGitStatus();
    const branch = str(args.branch) || (typeof status.branch === "string" ? status.branch : "aura/se-fix");
    const data = await buildPrInstructions({
      branch,
      title: str(args.title) || "AURA Software Engineering change",
      body: str(args.body) || "Founder-reviewed change package.",
    });
    return {
      status: "pending_approval",
      summary: "PR instructions ready. Do not merge to main without Founder approval.",
      data: { ...data, gitStatus: status },
      approval: { path: "/hq/software-engineering", label: "Approve push/PR" },
    };
  },
};

const seCompareDeploy: AuraAction = {
  id: "se_compare_deploy",
  label: "Compare GitHub vs Render",
  module: "software",
  kind: "read",
  description: "Compare GitHub main commit with RENDER_GIT_COMMIT / live deploy alignment.",
  parameters: {},
  async run(_args, _ctx) {
    const { compareDeployAlignment } = await import("./auraSoftwareEngineeringEngine");
    const data = await compareDeployAlignment();
    return {
      status: "done",
      summary: data.recommendation,
      data,
      navigation: { path: "/hq/software-engineering", label: "Open Software Engineering" },
    };
  },
};

const ipTsdrStatus: AuraAction = {
  id: "ip_tsdr_status",
  label: "USPTO TSDR status",
  module: "executive",
  kind: "read",
  description:
    "Read stored USPTO TSDR casestatus for IFCDC serial 99748115. Does not file, pay, or write USPTO records. Reports unverified unless a live read is stored. Never treats the serial as a registration number.",
  parameters: {},
  async run() {
    const { getIntellectualPropertyDashboard } = await import("./intellectualPropertyEngine");
    const data = await getIntellectualPropertyDashboard();
    const live = data.tsdr.connectivity === "live_read";
    return {
      status: "done",
      summary: live
        ? `Live TSDR read stored at ${data.tsdr.lastLiveReadAt}. Public mark is ${data.mark.publicDisplay}. Serial ${data.mark.serialNumber} is not a registration number.`
        : `USPTO TSDR status is unverified. Public mark remains ${data.mark.publicDisplay}. Serial ${data.mark.serialNumber} is an application serial, not a registration.`,
      data: {
        connectivity: data.tsdr.connectivity,
        publicDisplay: data.mark.publicDisplay,
        serialNumber: data.mark.serialNumber,
        registrationNumber: data.tsdr.parsed.registrationNumber,
        souDueAt: data.souDeadline?.dueAt ?? null,
        souDueAtAuthority: data.souDeadline?.dueAtAuthority ?? "unverified",
        souSource: data.souDeadline?.source ?? null,
        noticeOfAllowanceDate: data.souDeadline?.noticeOfAllowanceDate ?? null,
        noticeOfAllowanceAuthority: data.souDeadline?.noticeOfAllowanceAuthority ?? "unverified",
        recommendation: data.souDeadline?.recommendation ?? null,
        recommendationAuthority: data.souDeadline?.recommendationAuthority ?? "recommendation",
        odpConnectivity: data.odp?.connectivity ?? "unverified",
        odpClassification: data.odp?.classification ?? "unverified",
        odpClassificationLabel: data.odp?.classificationLabel ?? "Unverified",
        tsdrUrl: data.tsdr.publicTsdrUrl,
      },
      navigation: { path: "/hq/intellectual-property", label: "Intellectual Property Center" },
    };
  },
};

const ipOdpStatus: AuraAction = {
  id: "ip_odp_status",
  label: "USPTO ODP Trademark Decisions",
  module: "executive",
  kind: "read",
  description:
    "Read stored USPTO Open Data Portal Trademark Decisions classification (auth probe vs serial 99748115). Separate from TSDR. Does not file or write USPTO records. HTTP 404 is classified from JSON vs HTML, not treated as a failed connection by default.",
  parameters: {},
  async run() {
    const { getIntellectualPropertyDashboard } = await import("./intellectualPropertyEngine");
    const data = await getIntellectualPropertyDashboard();
    const odp = data.odp;
    return {
      status: "done",
      summary: odp
        ? `ODP ${odp.classificationLabel}. Auth: ${odp.authProbe?.label ?? "unverified"}. Serial 99748115: ${odp.serialProbe?.label ?? "unverified"}. Key ${odp.apiKeyConfigured ? "configured" : "missing"}. Independent of TSDR.`
        : "ODP Trademark Decisions status is unverified.",
      data: {
        apiKeyConfigured: odp?.apiKeyConfigured ?? false,
        classification: odp?.classification ?? "unverified",
        classificationLabel: odp?.classificationLabel ?? "Unverified",
        authProbe: odp?.authProbe ?? null,
        serialProbe: odp?.serialProbe ?? null,
        lastError: odp?.lastError ?? null,
        publicUrl: odp?.publicUrl ?? "https://data.uspto.gov/apis/trademark-decisions/search",
        tsdrKeyRequired: false,
      },
      navigation: { path: "/hq/intellectual-property", label: "Intellectual Property Center" },
    };
  },
};

const hqNotificationTestStatus: AuraAction = {
  id: "hq_notification_test_status",
  label: "HQ Notification Test Center status",
  module: "communications",
  kind: "read",
  description:
    "Founder-only read of HQ Notification Test Center: channel matrix (email/SMS/in-app/push), Postmark/Twilio configuration, recent TEST — IFCDC HQ results with provider ids, and read-only trademark deadline (April 13, 2027 calculated vs confirmed NOA, 30/14/7 windows). Does not call TSDR/ODP or the engineering runner.",
  parameters: {},
  async run(_args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Founder Mode required to read the Notification Test Center." };
    }
    const { getNotificationTestCenter } = await import("./notificationTestCenterEngine");
    const data = await getNotificationTestCenter();
    return {
      status: "done",
      summary: `Status only — no send was executed. Notification Test Center (runner-independent). Channels: ${data.channels.map((c) => `${c.channel}=${c.supported ? (c.configurationLabel || (c.configured ? "Configured" : "Not Configured")) : "Unsupported"}`).join(", ")}. Calculated due ${data.trademarkDeadline.calculatedDue}.`,
      data,
      navigation: { path: "/hq/notifications", label: "Notification Test Center" },
    };
  },
};

const hqNotificationTest: AuraAction = {
  id: "hq_notification_test",
  label: "Test HQ notification channel",
  module: "communications",
  kind: "execute",
  description:
    "Founder-authorized HQ notification test for one channel (email via Postmark, SMS via Twilio, in-app HQ queue, or push). Executes through HQ APIs — not the engineering runner. Returns actual provider results (ids, statuses). Missing credentials are Not Configured or Unverified, never Configured. In-app queued is not delivered. Does not write trademark alert markers. Does not call TSDR. Never uses se_run_tests.",
  parameters: {
    channel: { type: "string", enum: ["email", "sms", "in_app", "push"], description: "Channel to test." },
    idempotencyKey: { type: "string", description: "Optional idempotency key to prevent duplicate provider sends." },
  },
  required: ["channel"],
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Founder Mode required to run HQ notification tests." };
    }
    const channel = str(args.channel);
    if (!channel || !["email", "sms", "in_app", "push"].includes(channel)) {
      return { status: "error", summary: "channel must be email, sms, in_app, or push." };
    }
    const { runNotificationChannelTest } = await import("./notificationTestCenterEngine");
    const result = await runNotificationChannelTest({
      actorEmail: ctx.actorEmail,
      channel: channel as "email" | "sms" | "in_app" | "push",
      idempotencyKey: str(args.idempotencyKey) || null,
    });
    const delivery = result.deliveries[0];
    return {
      status: delivery?.status === "failed" ? "error" : "done",
      summary: result.message,
      data: result,
      navigation: { path: "/hq/notifications", label: "Notification Test Center" },
    };
  },
};

const hqNotificationTestAll: AuraAction = {
  id: "hq_notification_test_all",
  label: "Test all HQ notifications",
  module: "communications",
  kind: "execute",
  description:
    "Founder-authorized Test All Notifications (email, SMS, in-app, push). Requires confirm=true. If the user writes confirm: true — including after could you/can you — call this tool immediately. Never call hq_notification_test_status for Test All. Executes through HQ Postmark/Twilio/in-app — independently of the engineering runner. Returns real execution results (provider ids, timestamps, accepted vs delivered), not the channel=Configured capability line. Cooldown and idempotency apply. Does not blast USPTO. Does not mutate hq_ip_deadline_alerts.",
  parameters: {
    confirm: { type: "boolean", description: "Must be true after explicit Founder confirmation." },
    idempotencyKey: { type: "string" },
  },
  required: ["confirm"],
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Founder Mode required to run Test All Notifications." };
    }
    const { runNotificationTestAll } = await import("./notificationTestCenterEngine");
    const result = await runNotificationTestAll({
      actorEmail: ctx.actorEmail,
      confirm: args.confirm === true,
      idempotencyKey: str(args.idempotencyKey) || null,
    });
    return {
      status: result.rejected || !result.ok ? "error" : "done",
      summary: result.message,
      data: result,
      navigation: { path: "/hq/notifications", label: "Notification Test Center" },
    };
  },
};

const hqNotificationTestRefresh: AuraAction = {
  id: "hq_notification_test_refresh",
  label: "Refresh HQ notification test delivery status",
  module: "communications",
  kind: "read",
  description:
    "Founder-only read-only refresh of an existing TEST — IFCDC HQ delivery using stored Postmark/Twilio message ids. GET receipt only — never resends. Unsupported without a provider id. Independent of the engineering runner.",
  parameters: {
    deliveryId: { type: "string", description: "notification_test_deliveries id" },
  },
  required: ["deliveryId"],
  async run(args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Founder Mode required to refresh notification test delivery status." };
    }
    const deliveryId = str(args.deliveryId);
    if (!deliveryId) {
      return { status: "error", summary: "deliveryId is required. No resend was attempted." };
    }
    const { refreshNotificationTestDelivery } = await import("./notificationTestCenterEngine");
    const result = await refreshNotificationTestDelivery({
      actorEmail: ctx.actorEmail,
      deliveryId,
    });
    return {
      status: result.ok ? "done" : "error",
      summary: result.message,
      data: result,
      navigation: { path: "/hq/notifications", label: "Notification Test Center" },
    };
  },
};

const ipOdpTest: AuraAction = {
  id: "ip_odp_test",
  label: "Test USPTO ODP connection",
  module: "executive",
  kind: "execute",
  description:
    "Founder Test ODP: documented 1-record auth search on api.uspto.gov (limit=1), then serial 99748115 monitoring with official offset/limit pagination if auth succeeds. Uses USPTO_ODP_API_KEY + X-API-KEY only. Does not use TSDR. Does not write trademark records. Prefer this over ip_odp_status when the Founder asks to test ODP.",
  parameters: {},
  async run(_args, ctx) {
    if (!ctx.identity?.founderMode && !ctx.identity?.isFounder) {
      return { status: "error", summary: "Founder Mode required to test USPTO ODP." };
    }
    const { probeOdpConnection, getIntellectualPropertyDashboard } = await import("./intellectualPropertyEngine");
    const result = await probeOdpConnection({
      actorEmail: ctx.actorEmail ?? null,
      source: "connection_test",
      enforceGuards: true,
      scope: "auth_and_serial",
    });
    const data = await getIntellectualPropertyDashboard();
    return {
      status: result.connectivity === "live_read" ? "done" : "error",
      summary: result.message,
      data: {
        classification: result.classification,
        auth: result.auth ?? null,
        serial: result.serial ?? null,
        dashboardClassification: data.odp?.classificationLabel ?? null,
      },
      navigation: { path: "/hq/intellectual-property", label: "Intellectual Property Center" },
    };
  },
};

const seRequestFounderApproval: AuraAction = {
  id: "se_request_founder_approval",
  label: "Request SE Founder Approval",
  module: "software",
  kind: "execute",
  description:
    "Founder Mode: create an approval record with exact repository, branch, commit, service, action, and risk summary before push/deploy/migrate.",
  parameters: {
    changePackageId: { type: "string" },
    repository: { type: "string" },
    branch: { type: "string" },
    commitSha: { type: "string" },
    service: { type: "string" },
    action: {
      type: "string",
      enum: ["push", "push_and_pr", "merge_main", "deploy_production", "rollback_production", "migrate_production"],
    },
    riskSummary: { type: "string" },
  },
  async run(args, ctx) {
    const denied = requireSeFounder(ctx);
    if (denied) return denied;
    const repository = str(args.repository);
    const branch = str(args.branch);
    const service = str(args.service);
    const action = str(args.action);
    const riskSummary = str(args.riskSummary);
    if (!repository || !branch || !service || !action || !riskSummary) {
      return {
        status: "error",
        summary: "Need repository, branch, service, action, and riskSummary for a valid Founder approval record.",
      };
    }
    const { requestFounderApproval } = await import("./auraSoftwareEngineeringEngine");
    const data = await requestFounderApproval({
      changePackageId: str(args.changePackageId),
      repository,
      branch,
      commitSha: str(args.commitSha),
      service,
      action: action as "push" | "push_and_pr" | "merge_main" | "deploy_production" | "rollback_production" | "migrate_production",
      riskSummary,
      actorEmail: ctx.actorEmail,
    });
    return {
      status: "pending_approval",
      summary: data.message as string,
      data,
      approval: { path: "/hq/software-engineering", label: "Approve in Software Engineering" },
    };
  },
};

export const AURA_ACTIONS: AuraAction[] = [
  findGrants,
  grantCenterExecutiveDesk,
  fundingIntelligenceScan,
  fundingIntelligenceAsk,
  fundingIntelligenceEnrich,
  fundingIntelligenceAwardability,
  fundingIntelligenceDocumentReadiness,
  fundingIntelligenceEvidencePopulation,
  enterpriseFundingScan,
  matchProgram,
  syncGrants,
  startApplication,
  draftProposal,
  draftSection,
  summarize,
  generateReport,
  navigate,
  createTask,
  createInternalFollowUp,
  explain,
  prepareForApproval,
  fixWorkflow,
  knowledgeLookup,
  techBriefing,
  techOpenTicket,
  orgMemoryLookup,
  decisionSupportAsk,
  intelligenceMetrics,
  executiveAgentTeam,
  enterpriseBrain,
  executiveDecisionIntelligence,
  enterpriseOs,
  enterpriseOperations5,
  enterpriseReadinessCertification,
  autonomousOperations,
  sendEmail,
  sendSms,
  placeCall,
  sendNotification,
  broadcastAnnouncement,
  scheduleReminder,
  createCalendarEvent,
  cancelCalendarEvent,
  createDocument,
  generateExecutiveReport,
  enterpriseDiagnostics,
  preparePayroll,
  hrWorkforceSummaryAction,
  listPeopleAction,
  listJobApplicantsAction,
  prepareApplicantReviewAction,
  financeOverviewAction,
  listPendingExpensesAction,
  prepareFinanceBriefAction,
  donationSummaryAction,
  listRecentDonationsAction,
  listOpsProjectsAction,
  prepareOpsProjectAction,
  listOperationalEventsAction,
  complianceReport,
  queueGrantSubmission,
  runLiveGrantWorkflow,
  confirmGrantPortalSubmission,
  monitorGrantApplication,
  notifyWhenFinished,
  sePortfolioStatus,
  seDiagnose,
  sePrepareFix,
  seRunTests,
  sePreparePr,
  seCompareDeploy,
  seRequestFounderApproval,
  ipTsdrStatus,
  ipOdpTest,
  ipOdpStatus,
  hqNotificationTest,
  hqNotificationTestAll,
  hqNotificationTestRefresh,
  hqNotificationTestStatus,
];

const ACTION_MAP = new Map(AURA_ACTIONS.map((a) => [a.id, a]));

export function getAuraAction(id: string): AuraAction | undefined {
  return ACTION_MAP.get(id);
}

/** OpenAI function-calling tool definitions derived from the registry. */
export function auraToolDefinitions(): Array<{
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}> {
  return AURA_ACTIONS.map((a) => ({
    type: "function" as const,
    function: {
      name: a.id,
      description: `[${a.kind}] ${a.description}`,
      parameters: {
        type: "object",
        properties: a.parameters,
        required: a.required ?? [],
        additionalProperties: false,
      },
    },
  }));
}

/** Lightweight catalog for rendering AURA buttons in the UI. */
export function auraActionCatalog(): Array<{ id: string; label: string; module: AuraModule; kind: AuraActionKind; description: string }> {
  return AURA_ACTIONS.map(({ id, label, module, kind, description }) => ({ id, label, module, kind, description }));
}

const STAGE_ONE_READ_IDS = ["find_grants", "finance_overview", "donation_summary", "list_ops_projects", "se_portfolio_status", "ip_tsdr_status", "ip_odp_status"] as const;

/** Read-only tools Aura may cite. Send and other execute tools are excluded. */
export function auraStageOneReadSurface(): Array<{ id: string; module: AuraModule; kind: AuraActionKind }> {
  return STAGE_ONE_READ_IDS.flatMap((id) => {
    const action = getAuraAction(id);
    if (!action || action.kind !== "read") return [];
    return [{ id: action.id, module: action.module, kind: action.kind }];
  });
}
