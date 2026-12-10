/**
 * Real HQ-backed step executors. Persist inspectable result_json.
 * Default path is deterministic SQLite (unmetered / no_ai_call).
 * Optional metered AURA via @ifcdc/aura-ai only when AURA_EXECUTIVE_TASK_AI=1, with token cap.
 */
import type { TaskStep } from "./auraExecutiveTaskTypes";

type StepExecutor = (step: TaskStep) => Promise<{
  result: unknown;
  costCents?: number | null;
  milestone?: string;
}>;
import { createAuraAI } from "@ifcdc/aura-ai";
import { resolveOpenAiCredentials, openAiClientOptions } from "../lib/openaiConfig";
import { IFCDC_ORG_PROFILE } from "./grantWriterEngine";
import {
  MIN_DRAFT_BODY_CHARS,
  WRITER_SECTION_KEYS,
  draftBodyTooShort,
  hrPayrollGosPriorityNotes,
  inspectableSkeleton,
  isGenericDraftPlaceholder,
  loadDetroitWorkspaceSnapshot,
  loadGrantApplicationRow,
  loadGrantCenterInventory,
  loadGrantOpportunityRow,
  loadGrantWriterDrafts,
  loadLabeledBriefing,
  loadOrgMemoryFacts,
  payloadObject,
  resultLacksRequiredResearchFields,
  scoreHrPayrollGosSupport,
  verifiedAllowablePersonnelExpenses,
  type InspectableResult,
} from "./auraExecutiveTaskHqIntel";
import { costCentsFromProviderUsage, haltMeteredAi, haltMeteredAiDurable, isMeteredAiHalted } from "./auraExecutiveTaskAiMeter";
import {
  prioritizeDiscoveredOpportunities,
  refreshGrantCenterInventoryAfterDiscovery,
  runApprovedGrantDiscovery,
} from "./auraExecutiveTaskGrantDiscovery";
import { HQ_PROVIDER_PRICE_TABLE } from "./auraExecutiveTaskAiMeter";

export const EXECUTIVE_AI_MAX_TOKENS = 400;
export const EXECUTIVE_AI_RESERVE_CENTS = 5;

let meteredAiRequestAttempts = 0;

export function meteredAiRequestAttemptCount(): number {
  return meteredAiRequestAttempts;
}

export function resetMeteredAiRequestAttemptCountForTests(): void {
  meteredAiRequestAttempts = 0;
}

export function isExecutiveTaskAiEnabled(): boolean {
  const v = (process.env.AURA_EXECUTIVE_TASK_AI || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function opportunityIdFrom(step: TaskStep): string {
  const payload = payloadObject(step.payloadJson);
  return String(payload.opportunityId || payload.id || "").trim();
}

function wantsDetroit(step: TaskStep): boolean {
  const payload = payloadObject(step.payloadJson);
  const blob = `${payload.objective || ""} ${payload.scope || ""} ${step.payloadJson || ""}`.toLowerCase();
  return /\bdetroit\b/.test(blob);
}

async function optionalMeteredSummary(prompt: string): Promise<{
  text: string | null;
  costCents: number | null;
  unmetered: boolean;
  no_ai_call: boolean;
  unverified_cost?: boolean;
  usage?: unknown;
  error?: string;
}> {
  if (!isExecutiveTaskAiEnabled() || isMeteredAiHalted()) {
    return { text: null, costCents: 0, unmetered: true, no_ai_call: true };
  }
  if (HQ_PROVIDER_PRICE_TABLE == null) {
    await haltMeteredAiDurable("hq_price_table_absent_UNVERIFIED");
    return {
      text: null,
      costCents: 0,
      unmetered: true,
      no_ai_call: true,
      error: "hq_price_table_absent_UNVERIFIED",
    };
  }
  const creds = resolveOpenAiCredentials();
  if (!creds) {
    haltMeteredAi("aura_credentials_absent");
    return {
      text: null,
      costCents: null,
      unmetered: false,
      no_ai_call: true,
      unverified_cost: true,
      error: "aura_credentials_absent",
    };
  }
  try {
    meteredAiRequestAttempts += 1;
    const opts = openAiClientOptions(creds);
    const model = process.env.AURA_MODEL || "gpt-4o-mini";
    const systemPrompt =
      "You are IFCDC AURA. Summarize only the provided HQ evidence. Never invent amounts, deadlines, awards, or eligibility. Unknown stays Unknown. Never present briefing pipeline SUM as verified available funding.";
    const aura = createAuraAI({
      apiKey: opts.apiKey,
      baseURL: opts.baseURL,
      organization: opts.organization,
      project: opts.project,
      model,
      systemPrompt,
    });
    const response = await aura.client.chat.completions.create({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt.slice(0, 4000) },
      ],
      temperature: 0.2,
      max_tokens: EXECUTIVE_AI_MAX_TOKENS,
    });
    const text = (response.choices[0]?.message?.content ?? "").trim() || null;
    const metered = costCentsFromProviderUsage(response, model);
    if (metered.unverified) {
      haltMeteredAi(metered.reason);
      return {
        text,
        costCents: null,
        unmetered: false,
        no_ai_call: false,
        unverified_cost: true,
        usage: metered.usage,
        error: metered.reason,
      };
    }
    return {
      text,
      costCents: metered.costCents,
      unmetered: false,
      no_ai_call: false,
      usage: metered.usage,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    haltMeteredAi(message);
    return { text: null, costCents: null, unmetered: false, no_ai_call: true, unverified_cost: true, error: message };
  }
}

function blockedResult(kind: string, reason: string, extras: Partial<InspectableResult> = {}): InspectableResult {
  return inspectableSkeleton(kind, {
    findings: extras.findings ?? [`Blocked: ${reason}`],
    source_refs: extras.source_refs ?? [{ table: "none", id: null, label: reason, verified: false }],
    evidence: extras.evidence ?? { blocked_reason: reason },
    milestones: [],
    blockers: [reason, ...(extras.blockers ?? [])],
    next_actions: extras.next_actions ?? ["Founder: supply a live Grant Center or Detroit source, or inspect HQ records"],
    empty_evidence: true,
    blocked_reason: reason,
    costCents: extras.costCents !== undefined ? extras.costCents : 0,
    unmetered: extras.unmetered ?? true,
    no_ai_call: extras.no_ai_call ?? true,
    grant_record_class: extras.grant_record_class,
    briefing_label: extras.briefing_label,
  });
}

async function executeGrantOrResearch(step: TaskStep, kind: string): Promise<{
  result: InspectableResult;
  costCents: number | null;
  blocked: boolean;
  milestone: string;
}> {
  const payload = payloadObject(step.payloadJson);
  const opportunityId = opportunityIdFrom(step);
  const detroitWanted = wantsDetroit(step);
  const detroit = detroitWanted ? await loadDetroitWorkspaceSnapshot() : null;
  const briefing = await loadLabeledBriefing();
  const memory = await loadOrgMemoryFacts(String(payload.objective || kind));
  let inventory = await loadGrantCenterInventory();

  if (opportunityId) {
    const loaded = await loadGrantOpportunityRow(opportunityId);
    if (!loaded.found || loaded.blockedReason) {
      const reason = loaded.blockedReason || "opportunity_id_not_found";
      return {
        result: blockedResult(kind, reason, {
          evidence: { opportunityId, loaded },
          grant_record_class: loaded.recordClass,
          briefing_label: briefing.pipelineLabel,
          source_refs: [{ table: "grant_opportunities", id: opportunityId, label: reason, verified: false }],
        }),
        costCents: 0,
        blocked: true,
        milestone: "evidence_insufficient",
      };
    }
    const row = loaded.row!;
    const assessment = loaded.assessment!;
    const priorityNotes = hrPayrollGosPriorityNotes(row, assessment);
    const eligibilityUnknown = assessment.eligibility === "Unknown";
    if (kind === "grant_verify") {
      const personnel = verifiedAllowablePersonnelExpenses(row, assessment);
      const missing: string[] = [];
      if (!assessment.sourceUrl || assessment.sourceUrl === "Unknown") missing.push("source_evidence");
      if (!assessment.eligibility || assessment.eligibility === "Unknown") missing.push("eligibility");
      if (!assessment.deadline || assessment.deadline === "Unknown") missing.push("deadline");
      if (personnel.status === "Unknown") missing.push("allowable_personnel_expenses");
      if (missing.length) {
        return {
          result: blockedResult(kind, "grant_verify_evidence_incomplete", {
            findings: [`grant_verify requires source evidence, eligibility, deadline, and allowable personnel expenses. Missing: ${missing.join(", ")}.`],
            evidence: { opportunityId, assessment, personnel, missing, submission: "not_authorized" },
            briefing_label: briefing.pipelineLabel,
            source_refs: [
              {
                table: "grant_opportunities",
                id: opportunityId,
                label: assessment.title,
                verified: Boolean(assessment.sourceUrl && assessment.sourceUrl !== "Unknown"),
              },
            ],
            blockers: missing,
          }),
          costCents: 0,
          blocked: true,
          milestone: "evidence_insufficient",
        };
      }
    }
    const findings = [
      `Grant Center row ${opportunityId} loaded from grant_opportunities (${loaded.recordClass}).`,
      `Title: ${assessment.title}. Funder: ${row.funder || "Unknown"}. Deadline: ${assessment.deadline}. Amount on row: ${assessment.amount}.`,
      `Eligibility: ${assessment.eligibility}${eligibilityUnknown ? " — evidence insufficient, not invented" : ""}.`,
      ...priorityNotes,
      `Briefing pipelineValue $${briefing.pipelineValue} is ${briefing.pipelineLabel}. Not verified available funding.`,
      detroit
        ? detroit.empty
          ? "Detroit workspace: empty — Unknown, not a completed site summary."
          : `Detroit workspace: ${detroit.count} record(s) present.`
        : "Detroit workspace not in scope for this step.",
    ];
    const ai = await optionalMeteredSummary(findings.join("\n"));
    if (ai.unverified_cost) {
      return {
        result: blockedResult(kind, "unverified_cost", {
          findings: [...findings, "Metered AURA usage could not be reconciled to HQ cents (no invented charge)."],
          evidence: { usage: ai.usage, error: ai.error, samAutoProbe: false },
          briefing_label: briefing.pipelineLabel,
          costCents: null,
          unmetered: false,
          no_ai_call: ai.no_ai_call,
        }),
        costCents: null,
        blocked: true,
        milestone: "unverified_cost",
      };
    }
    const result = inspectableSkeleton(kind, {
      findings: ai.text ? [...findings, `AURA summary (capped ${EXECUTIVE_AI_MAX_TOKENS} tokens): ${ai.text.slice(0, 800)}`] : findings,
      source_refs: [
        { table: "grant_opportunities", id: opportunityId, label: assessment.title, verified: loaded.recordClass === "live_opportunity" },
        { table: "hq_executive_briefings", id: null, label: briefing.pipelineLabel, verified: false },
        { table: "aura_org_memory", id: null, label: memory.source, verified: memory.facts.length > 0 },
      ],
      evidence: {
        opportunityRow: row,
        assessment,
        columnsUsed: loaded.columnsUsed,
        grant_record_class: loaded.recordClass,
        briefing,
        orgMemoryFacts: memory.facts,
        detroit: detroit
          ? { count: detroit.count, empty: detroit.empty, gaps: detroit.gaps, sample: detroit.records.slice(0, 8) }
          : null,
        submission: "not_authorized",
        funderContact: "not_authorized",
        samAutoProbe: false,
      },
      milestones: [`${kind}_from_grant_center_row`],
      blockers: eligibilityUnknown ? ["eligibility_unknown"] : [],
      next_actions: [
        "Founder review in Command Center — no submit, no funder contact, no SAM auto-probe",
        eligibilityUnknown ? "Collect eligibility evidence before treating this as a live fit" : "Package for Founder approval if still a fit",
      ],
      empty_evidence: false,
      grant_record_class: loaded.recordClass,
      briefing_label: briefing.pipelineLabel,
      costCents: ai.costCents,
      unmetered: ai.unmetered,
      no_ai_call: ai.no_ai_call,
    });
    return {
      result,
      costCents: ai.costCents,
      blocked: resultLacksRequiredResearchFields(result),
      milestone: "research_complete",
    };
  }

  if (detroitWanted) {
    if (!detroit || detroit.empty) {
      return {
        result: blockedResult(kind, "detroit_workspace_empty", {
          evidence: { detroit },
          briefing_label: briefing.pipelineLabel,
          source_refs: [{ table: "detroit_workspace_records", id: null, label: "empty", verified: false }],
          findings: [
            "Detroit assignment has no workspace records in HQ.",
            `Briefing pipelineValue is ${briefing.pipelineLabel} — not verified available funding.`,
          ],
        }),
        costCents: 0,
        blocked: true,
        milestone: "evidence_insufficient",
      };
    }
    const detroitGrants = inventory.liveOpportunities.filter((g) => g.classification === "detroit" || g.classification === "shared");
    const findings = [
      `Detroit workspace: ${detroit.count} record(s) read from detroit_workspace_records.`,
      ...detroit.records.slice(0, 5).map((r) => `${r.type}: ${r.title} (${r.verificationStatus})`),
      detroitGrants.length
        ? `Grant Center live Detroit/shared opportunities present: ${detroitGrants.map((g) => g.title).join("; ")}`
        : "No live Detroit-classified Grant Center opportunities in this isolated/HQ snapshot.",
      `Application SUM is ${inventory.applicationAmounts.label} ($${inventory.applicationAmounts.sumRequested}) — not verified available funding.`,
      ...detroit.gaps,
      ...memory.facts.slice(0, 2),
    ];
    const result = inspectableSkeleton(kind, {
      findings,
      source_refs: detroit.records.slice(0, 8).map((r) => ({
        table: "detroit_workspace_records",
        id: r.id,
        label: r.title,
        verified: r.verificationStatus === "Official source checked" || r.verificationStatus === "Confirmed by source",
      })),
      evidence: {
        detroit,
        grantCenterLiveIfPresent: detroitGrants,
        inventoryLabels: {
          applications: inventory.applicationAmounts.label,
          submitted: inventory.submitted.label,
          awarded: inventory.awarded.label,
          fixturesExcluded: inventory.developmentFixtures,
        },
        briefing,
      },
      milestones: ["detroit_workspace_read"],
      blockers: detroit.gaps,
      next_actions: ["Internal report only — Founder inspects Detroit live after authorizing deploy"],
      empty_evidence: false,
      briefing_label: briefing.pipelineLabel,
      costCents: 0,
      unmetered: true,
      no_ai_call: true,
    });
    return { result, costCents: 0, blocked: false, milestone: "detroit_report" };
  }

  if (kind === "grant_discover") {
    const discovery = await runApprovedGrantDiscovery();
    if (discovery.inventoryRefreshed || discovery.attempted) {
      inventory = await refreshGrantCenterInventoryAfterDiscovery();
    }
    const ranked = await prioritizeDiscoveredOpportunities(12);
    const live = inventory.liveOpportunities.filter((g) => g.classification === "nj" || g.classification === "detroit" || g.classification === "shared");
    if (live.length === 0 && ranked.length === 0 && !discovery.attempted && !discovery.throttled) {
      return {
        result: blockedResult(kind, "empty_evidence", {
          briefing_label: briefing.pipelineLabel,
          findings: ["No Grant Center rows and discovery returned nothing."],
          evidence: { inventory, briefing, discovery },
        }),
        costCents: 0,
        blocked: true,
        milestone: "evidence_insufficient",
      };
    }
    const scoredLive = live.map((g) => {
      const hit = ranked.find((r) => r.opportunityId === g.opportunityId);
      return { ...g, hrPayrollGos: hit || scoreHrPayrollGosSupport({ title: g.title }, g) };
    });
    scoredLive.sort((a, b) => {
      const as = "score" in a.hrPayrollGos ? a.hrPayrollGos.score : null;
      const bs = "score" in b.hrPayrollGos ? b.hrPayrollGos.score : null;
      return (bs ?? -1) - (as ?? -1);
    });
    const findings = [
      discovery.throttled
        ? `Grants.gov discovery throttled (last sync ${discovery.lastSyncAt}).`
        : `Approved discovery providers: ${discovery.providers.join(", ")} (SAM auto-probe forbidden).`,
      discovery.inventoryRefreshed
        ? "Grant Center inventory refreshed immediately after Grants.gov sync for this assignment report."
        : "Grant Center inventory used without a new feed import this tick.",
      `Qualified funding rankings exclude dev_seed/Brain fixtures, expired deadlines, and unsupported classifications (${ranked.length} ranked).`,
      `Grant Center live opportunities (not fixtures): ${live.length}.`,
      ...scoredLive.slice(0, 5).map((g) => {
        const s = g.hrPayrollGos as {
          score: number | null;
          band: string;
          unknown: boolean;
          keywordHrPayrollRelevance?: boolean;
          verifiedAllowablePersonnel?: string;
        };
        const rankedHit = ranked.find((r) => r.opportunityId === g.opportunityId);
        return `${g.title} deadline=${g.deadline} amount=${g.amount} eligibility=${g.eligibility} keyword_hr_payroll=${s.keywordHrPayrollRelevance ?? rankedHit?.keywordHrPayrollRelevance ?? false} verified_personnel=${s.verifiedAllowablePersonnel ?? rankedHit?.verifiedAllowablePersonnel ?? "Unknown"} url=${rankedHit?.source_url || g.sourceUrl || "Unknown"}`;
      }),
      ...ranked
        .filter((r) => r.source_type === "grants_gov")
        .slice(0, 8)
        .map((r) => `Discovered ${r.title} provenance=${r.provenance.table} source_type=${r.source_type} url=${r.source_url || "Unknown"}`),
      `Application amounts: ${inventory.applicationAmounts.label} (count ${inventory.applicationAmounts.count}, sum $${inventory.applicationAmounts.sumRequested}).`,
      `UNVERIFIED gaps: ${discovery.unverifiedGaps.join("; ")}`,
      `Briefing: ${briefing.pipelineLabel}.`,
    ];
    const result = inspectableSkeleton(kind, {
      findings,
      source_refs: [
        ...ranked.slice(0, 8).map((g) => ({
          table: "grant_opportunities",
          id: g.opportunityId,
          label: g.title,
          verified: Boolean(g.source_url),
          column: "url",
        })),
        ...live.slice(0, 8).map((g) => ({
          table: "grant_opportunities",
          id: g.opportunityId,
          label: g.title,
          verified: true,
        })),
        { table: "grant_feed_sync", id: "grants_gov", label: discovery.provenance.import_status, verified: discovery.attempted },
      ],
      evidence: {
        inventory,
        briefing,
        discovery,
        ranked,
        newlyDiscovered: ranked.filter((r) => r.source_type === "grants_gov"),
        personnelScoring: {
          keywordVsVerified:
            "keyword_hr_payroll_relevance is text match only; verified_allowable_personnel requires cost/eligibility fields stating personnel, GOS, or indirect",
        },
        samAutoProbe: false,
        submission: "not_authorized",
      },
      milestones: ["grant_center_inventory", "approved_external_discovery"],
      blockers: live.every((g) => g.eligibility === "Unknown") ? ["eligibility_unknown_for_listed_rows"] : [],
      next_actions: ["Prioritize HR/payroll/GOS/allowable program costs; Founder approval before any package release"],
      empty_evidence: live.length === 0 && ranked.length === 0,
      grant_record_class: live.length ? "live_opportunity" : "unknown",
      briefing_label: briefing.pipelineLabel,
      costCents: 0,
      unmetered: true,
      no_ai_call: true,
    });
    return {
      result,
      costCents: 0,
      blocked: Boolean(result.empty_evidence),
      milestone: "grants_discovered",
    };
  }

  return {
    result: blockedResult(kind, "empty_evidence", {
      briefing_label: briefing.pipelineLabel,
      findings: [
        "No Grant Center opportunityId and no live opportunity rows to research.",
        `Briefing pipeline is ${briefing.pipelineLabel}.`,
      ],
      evidence: { inventory, briefing, detroit },
    }),
    costCents: 0,
    blocked: true,
    milestone: "evidence_insufficient",
  };
}

async function executeDraft(step: TaskStep): Promise<{
  result: InspectableResult;
  costCents: number | null;
  blocked: boolean;
  milestone: string;
}> {
  const payload = payloadObject(step.payloadJson);
  const opportunityId = opportunityIdFrom(step);
  const applicationId = String(payload.applicationId || "").trim();
  const supplied = String(payload.draftBody || payload.body || "").trim();
  if (!opportunityId && !applicationId) {
    return {
      result: blockedResult("draft", "unbound_draft", {
        findings: ["Grant drafts must bind to a specific grant_applications or grant_opportunities row."],
        evidence: { opportunityId, applicationId },
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  const application = applicationId ? await loadGrantApplicationRow(applicationId) : null;
  if (applicationId && (!application?.found || application.blockedReason)) {
    return {
      result: blockedResult("draft", application?.blockedReason || "application_id_not_found", {
        evidence: { application },
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  const boundOpportunityId = opportunityId || String(application?.row?.opportunity_id || "").trim();
  if (applicationId && opportunityId && application?.row?.opportunity_id && String(application.row.opportunity_id) !== opportunityId) {
    return {
      result: blockedResult("draft", "application_opportunity_mismatch", {
        findings: ["grant_applications.opportunity_id does not match the bound opportunityId."],
        evidence: { application, opportunityId },
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  const writer = await loadGrantWriterDrafts(applicationId || undefined);
  if (!applicationId && writer.sections.length > 0) {
    return {
      result: blockedResult("draft", "unrelated_grant_writer_sections", {
        findings: ["Unrelated Grant Writer sections without a specific application_id are blocked, not completed."],
        evidence: { writerPresent: writer.tablePresent, sectionCount: writer.sections.length },
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  const composedFromWriter = writer.sections.map((s) => `## ${s.label}\n${s.content}`).join("\n\n");
  const loaded = boundOpportunityId ? await loadGrantOpportunityRow(boundOpportunityId) : null;
  if (boundOpportunityId && loaded && (!loaded.found || loaded.blockedReason)) {
    return {
      result: blockedResult("draft", loaded.blockedReason || "opportunity_id_not_found", {
        evidence: { loaded },
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  if (!loaded?.found && !application?.found) {
    return {
      result: blockedResult("draft", "unbound_draft", {
        findings: ["No matching grant_applications or grant_opportunities row."],
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  const org = IFCDC_ORG_PROFILE;
  const generated = [
    `## Executive Summary`,
    `Internal Founder draft for ${loaded?.assessment?.title || String(application?.row?.title || "")} at ${org.legalName}.`,
    `Location: ${org.location}. Mission (org profile): ${org.mission}`,
    `Bound application: ${applicationId || "none"}. Bound opportunity: ${boundOpportunityId || "none"}.`,
    `This package is not a submission. Eligibility: ${loaded?.assessment?.eligibility || "Unknown"}. Amount on Grant Center row: ${loaded?.assessment?.amount || "Unknown"}. Deadline: ${loaded?.assessment?.deadline || "Unknown"}.`,
    `## Statement of Need`,
    `Need statement uses only HQ-persisted facts. Missing community statistics remain Unknown.`,
    `## Project Description`,
    `Scope is taken only from the bound Grant Center / application row. No funder contact is authorized.`,
    `## Budget Narrative`,
    `HR/payroll/GOS: ${loaded?.assessment?.restrictedPayroll || "Unknown"}. Do not invent line items. Application SUM is not verified available funding.`,
    supplied ? `## Operator-supplied draft\n${supplied}` : "",
    composedFromWriter ? `## Grant Writer Studio sections (application ${applicationId})\n${composedFromWriter}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const body = generated;
  if (isGenericDraftPlaceholder(body) && !applicationId && !supplied) {
    return {
      result: blockedResult("draft", "generic_placeholder_blocked", {
        evidence: { bodyChars: body.length },
        findings: ["Generic placeholder draft is blocked, not completed."],
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  if (draftBodyTooShort(body) || (!supplied && writer.bodyChars === 0 && !loaded?.found)) {
    return {
      result: blockedResult("draft", "empty_or_short_draft", {
        evidence: { bodyChars: body.length, min: MIN_DRAFT_BODY_CHARS, writer, loaded },
        findings: ["Draft body below required length or missing Grant Center/Writer source"],
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  const sections: Record<string, string> = {};
  for (const key of WRITER_SECTION_KEYS) {
    const hit = writer.sections.find((s) => s.key === key);
    sections[key] = hit?.content || body.slice(0, 400);
  }
  const result = inspectableSkeleton("draft", {
    findings: [`Draft assembled from HQ sources (${body.length} chars). Founder approval required. Not submitted.`],
    source_refs: [
      ...(loaded?.found
        ? [{ table: "grant_opportunities", id: boundOpportunityId, label: loaded.assessment?.title || boundOpportunityId, verified: true }]
        : []),
      { table: "grant_writer_sections", id: applicationId || null, label: "Grant Writer Studio", verified: writer.bodyChars > 0 },
    ],
    evidence: { founderApprovalRequired: true, submitted: false, bodyChars: body.length, loaded, writerPresent: writer.tablePresent },
    milestones: ["draft_complete"],
    blockers: loaded?.assessment?.eligibility === "Unknown" ? ["eligibility_unknown"] : [],
    next_actions: ["Hold for Founder approval — no submit, no funder contact"],
    empty_evidence: false,
    body,
    sections,
    grant_record_class: loaded?.recordClass,
    costCents: 0,
    unmetered: true,
    no_ai_call: true,
  });
  return { result, costCents: 0, blocked: false, milestone: "draft_complete" };
}

async function executeGrantPackage(step: TaskStep): Promise<{
  result: InspectableResult;
  costCents: number | null;
  blocked: boolean;
  milestone: string;
}> {
  const draft = await executeDraft(step);
  if (draft.blocked) {
    return { ...draft, result: { ...draft.result, kind: "grant_package" } };
  }
  const body = String(draft.result.body || "");
  const missing = WRITER_SECTION_KEYS.filter((key) => !String(draft.result.sections?.[key] || "").trim());
  if (draftBodyTooShort(body) || missing.length) {
    return {
      result: blockedResult("grant_package", "grant_package_sections_incomplete", {
        evidence: { missing, bodyChars: body.length },
      }),
      costCents: 0,
      blocked: true,
      milestone: "evidence_insufficient",
    };
  }
  const result = inspectableSkeleton("grant_package", {
    findings: draft.result.findings.concat(["Internal grant package ready for Founder — not submitted."]),
    source_refs: draft.result.source_refs,
    evidence: {
      ...draft.result.evidence,
      submitted: false,
      samAutoProbe: false,
      funderContact: "not_authorized",
    },
    milestones: ["package_ready"],
    blockers: draft.result.blockers,
    next_actions: ["await_approval — Founder Command Center only"],
    empty_evidence: false,
    body,
    sections: draft.result.sections,
    grant_record_class: draft.result.grant_record_class,
    costCents: 0,
    unmetered: true,
    no_ai_call: true,
  });
  return { result, costCents: 0, blocked: false, milestone: "package_ready" };
}

function wrap(
  run: (step: TaskStep) => Promise<{ result: InspectableResult; costCents: number | null; blocked: boolean; milestone: string }>
): StepExecutor {
  return async (step) => {
    try {
      const output = await run(step);
      return {
        result: { ...output.result, blocked: output.blocked },
        costCents: output.costCents,
        milestone: output.milestone,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const result = blockedResult(step.kind, "executor_error", {
        findings: [`Executor error (not completed): ${message}`],
        evidence: { error: message },
      });
      return { result: { ...result, blocked: true }, costCents: 0, milestone: "evidence_insufficient" };
    }
  };
}

export const hqStepExecutors: Record<string, StepExecutor> = {
  research: wrap((step) => executeGrantOrResearch(step, "research")),
  assess: wrap((step) => executeGrantOrResearch(step, "assess")),
  grant_discover: wrap((step) => executeGrantOrResearch(step, "grant_discover")),
  grant_verify: wrap((step) => executeGrantOrResearch(step, "grant_verify")),
  draft: wrap(executeDraft),
  grant_package: wrap(executeGrantPackage),
  checkpoint: async () => ({
    result: inspectableSkeleton("checkpoint", {
      findings: ["Checkpoint boundary persisted"],
      source_refs: [{ table: "aura_task_checkpoints", id: null, label: "checkpoint", verified: true }],
      evidence: { kind: "checkpoint" },
      milestones: ["checkpoint"],
      empty_evidence: false,
    }),
    costCents: 0,
    milestone: "checkpoint",
  }),
  notify_founder: async (step) => ({
    result: inspectableSkeleton("notify_founder", {
      findings: ["Founder notification queued through existing HQ outbox"],
      source_refs: [{ table: "aura_notification_outbox", id: null, label: "notify_founder", verified: true }],
      evidence: payloadObject(step.payloadJson),
      milestones: ["founder_notified"],
      empty_evidence: false,
    }),
    costCents: 0,
    milestone: "founder_notified",
  }),
  await_approval: async (step) => ({
    result: inspectableSkeleton("await_approval", {
      findings: ["Waiting for authenticated Founder approval"],
      source_refs: [{ table: "aura_task_approvals", id: null, label: "await_approval", verified: true }],
      evidence: payloadObject(step.payloadJson),
      milestones: ["awaiting_founder"],
      empty_evidence: false,
    }),
    costCents: 0,
    milestone: "awaiting_founder",
  }),
  reconcile_provider: async (step) => ({
    result: inspectableSkeleton("reconcile_provider", {
      findings: ["Provider reconcile recorded; never assume exactly-once"],
      source_refs: [{ table: "aura_task_steps", id: step.id, label: "provider_reconcile", verified: true }],
      evidence: payloadObject(step.payloadJson),
      milestones: ["provider_reconciled"],
      empty_evidence: false,
    }),
    costCents: 0,
    milestone: "provider_reconciled",
  }),
};

export { executeGrantOrResearch, executeDraft, executeGrantPackage };
