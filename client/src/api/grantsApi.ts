import type { GrantFact, GrantEligibilityAssessment } from "../../../shared/grantEligibility";
const GRANT_AI_TIMEOUT_MS = 120_000;

async function apiFetch<T>(path: string, options?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const { timeoutMs = 30_000, ...fetchOptions } = options ?? {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`/api/hq/grants${path}`, {
      credentials: "include",
      ...fetchOptions,
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      const message = typeof err?.error === "string" && err.error.trim() ? err.error.trim() : "Request failed";
      const error = new Error(message) as Error & { status: number };
      error.name = "GrantsRequestError";
      error.status = res.status;
      throw error;
    }
    return res.json();
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") {
      throw new Error("Request timed out — headquarters took too long to respond.");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function pollDraftJob(jobId: string, onProgress?: (job: Record<string, unknown>) => void): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const { job } = await apiFetch<{ job: Record<string, unknown> }>(`/draft-jobs/${jobId}`, { timeoutMs: 15_000 });
    onProgress?.(job);
    const status = String(job.status ?? "");
    if (status !== "running") return job;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Proposal generation is still running. Refresh the page to check progress.");
}

export interface GrantOverview {
  openOpportunities: number;
  pendingApplications: number;
  upcomingDeadlines: number;
  totalAwarded: number;
  complianceDue: number;
  pipelineValue?: number;
  activeAwards?: number;
  totalBudgetAllocated?: number;
  totalBudgetSpent?: number;
  totalLaborCost?: number;
  totalExpenditures?: number;
  winRate?: number;
  fundingPipeline?: { stage: string; count: number; value: number }[];
  recentNotifications?: { id: string; title: string; due_date: string; notification_type: string }[];
}

export interface GrantOpportunity {
  id: string;
  title: string;
  funder: string;
  description: string;
  amount_min: number | null;
  amount_max: number | null;
  status: string;
  deadline: string | null;
  url: string;
  requirements: string;
  division_slugs?: string[];
  program_areas?: string[];
  eligibility?: string;
  geography?: string;
  funder_type?: string;
  source_type?: string;
}

export interface GrantApplication {
  id: string;
  opportunity_id: string | null;
  title: string;
  status: string;
  amount_requested: number | null;
  amount_awarded: number | null;
  submitted_at: string | null;
  assigned_to: string;
  notes: string;
  opportunity_title?: string;
  funder?: string;
}

export interface GrantDeadline {
  id: string;
  title: string;
  due_date: string;
  deadline_type: string;
  completed: number;
  opportunity_title?: string;
}

export interface GrantAward {
  id: string;
  amount: number;
  award_date: string;
  status: string;
  opportunity_title?: string;
  funder?: string;
  application_title?: string;
  finance_budget_id?: string;
}

export type GrantFoundationDashboard = {
  totalActiveGrants: number;
  grantsAwarded: number;
  pendingApplications: number;
  totalFundingRequested: number;
  totalFundingAwarded: number;
  upcomingDeadlines: number;
  submissionStatus: {
    drafting: number;
    internalReview: number;
    submitted: number;
    underEvaluation: number;
  };
  successRate: number;
  complianceStatus: {
    dueSoon: number;
    overdue: number;
    status: "healthy" | "watch" | "critical";
  };
  openOpportunities: number;
  pipelineByProductStage: { id: string; label: string; count: number; value: number }[];
  funderTypeBreakdown: { type: string; label: string; count: number }[];
  fundingForecast: { month: string; requested: number; awarded: number }[];
  monitoredAt: string;
  source: "live";
};

export const grantsApi = {
  applicationEligibility: (id: string) => apiFetch<GrantEligibilityAssessment>(`/applications/${id}/eligibility-review`),
  saveVerifiedProfile: (facts: GrantFact[]) => apiFetch("/verified-profile", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facts }) }),
  saveEligibilityReview: (id: string, data: unknown) => apiFetch(`/opportunities/${id}/eligibility-review`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  overview: () => apiFetch<GrantOverview>("/overview"),
  dashboard: () => apiFetch<GrantOverview>("/dashboard"),
  foundationDashboard: () => apiFetch<GrantFoundationDashboard>("/foundation/dashboard"),
  fundingIntelligenceDashboard: () =>
    apiFetch<{
      generatedAt: string;
      phase: string;
      metrics: {
        totalOpportunitiesDiscovered: number;
        potentiallyEligibleCount?: number;
        fullyQualifiedCount?: number;
        totalPotentialFundingDiscovered: number;
        qualifiedIfcdcFunding: number;
        verifiedQualifiedPipelineValue?: number;
        totalQualifiedProgramFunding?: number;
        ifcdcAddressableFunding?: number;
        highPriorityAddressablePipeline?: number;
        applicationReadyFunding?: number;
        unknownAddressableCount?: number;
        unknownValueQualifiedCount?: number;
        priorityPipelineValue: number;
        applicationsInPreparation: number;
        submittedApplicationValue: number;
        awardedValue: number;
        availableForAllocationValue: number;
        qualifiedCount: number;
        priorityCount: number;
        readyNowCount?: number;
        nearlyReadyCount?: number;
        needsDocumentsCount?: number;
        needsProgramDevelopmentCount?: number;
        needsMatchingFundsCount?: number;
        reviewRequiredCount?: number;
        opportunitiesWithHardBlockers?: number;
        nearlyReadyFunding?: number;
        upcomingDeadlines: number;
        needingFounderReview: number;
        dataConfidence: string;
        pipelineSummary?: string;
        addressableSummary?: string;
      };
      priorityOpportunities: Record<string, unknown>[];
      upcomingDeadlines: Record<string, unknown>[];
      applicationReadyOpportunities?: Record<string, unknown>[];
      sources: Record<string, unknown>[];
      programProfiles?: Record<string, unknown>[];
      pilotRecommendation?: {
        top3: Record<string, unknown>[];
        recommendedPilot: Record<string, unknown> | null;
        rationale: string;
      };
      evidenceVault?: Record<string, unknown> | null;
      evidencePopulation?: {
        completionPercent?: number;
        completion?: Record<string, unknown>;
        founderQueue?: Record<string, unknown>[];
        topBlockingDocuments?: Record<string, unknown>[];
        nextPilots?: {
          top5?: Record<string, unknown>[];
          recommendedPilot?: Record<string, unknown> | null;
          rejectedPriorPilot?: Record<string, unknown> | null;
        };
        programReadiness?: Record<string, unknown>[];
        orgProfileSummary?: Record<string, unknown>;
      } | null;
    }>("/funding-intelligence/dashboard"),
  fundingIntelligenceScan: (body?: { providers?: string[]; limitQualify?: number }) =>
    apiFetch<Record<string, unknown>>("/funding-intelligence/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || { providers: ["grants_gov"] }),
      timeoutMs: 180_000,
    }),
  fundingIntelligenceEnrich: (body?: { limit?: number; onlyUnenriched?: boolean }) =>
    apiFetch<Record<string, unknown>>("/funding-intelligence/enrich", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || { limit: 40, onlyUnenriched: true }),
      timeoutMs: 300_000,
    }),
  fundingIntelligenceAwardability: (body?: { limit?: number; onlyQualified?: boolean }) =>
    apiFetch<Record<string, unknown>>("/funding-intelligence/awardability", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || { limit: 40, onlyQualified: true }),
      timeoutMs: 300_000,
    }),
  fundingIntelligenceDocumentReadiness: (body?: { limit?: number; onlyQualified?: boolean }) =>
    apiFetch<Record<string, unknown>>("/funding-intelligence/document-readiness", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || { limit: 40, onlyQualified: true }),
      timeoutMs: 300_000,
    }),
  fundingIntelligenceEvidencePopulation: (body?: { limit?: number }) =>
    apiFetch<Record<string, unknown>>("/funding-intelligence/evidence-population", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || { limit: 40 }),
      timeoutMs: 360_000,
    }),
  fundingIntelligenceFounderQueue: () =>
    apiFetch<{ queue: Record<string, unknown>[] }>("/funding-intelligence/founder-evidence-queue"),
  fundingIntelligenceProgramReadiness: () =>
    apiFetch<{ programs: Record<string, unknown>[] }>("/funding-intelligence/program-readiness"),
  fundingIntelligenceAsk: (question: string) =>
    apiFetch<{ reply: string; records: Record<string, unknown>[]; metrics: Record<string, unknown> }>(
      "/funding-intelligence/ask",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      },
    ),
  foundationPipeline: () =>
    apiFetch<{
      stages: { id: string; label: string; cards: Record<string, unknown>[] }[];
      labels: Record<string, string>;
      monitoredAt: string;
    }>("/foundation/pipeline"),
  foundationWorkspace: (applicationId: string) =>
    apiFetch<Record<string, unknown>>(`/foundation/workspace/${applicationId}`),
  foundationCalendar: (days = 90) =>
    apiFetch<{
      days: number;
      events: Record<string, unknown>[];
      counts: { submission: number; reporting: number; renewal: number; internal: number; total: number };
      monitoredAt: string;
    }>(`/foundation/calendar?days=${days}`),
  foundationReport: () =>
    apiFetch<{
      title: string;
      generatedAt: string;
      dashboard: GrantFoundationDashboard;
      activeOpportunities: number;
      upcomingDeadlines: Record<string, unknown>[];
      awardPipeline: { id: string; label: string; count: number; value: number }[];
      fundingByProgram: Record<string, unknown>[];
      fundingByDepartment: Record<string, unknown>[];
      performance: Record<string, unknown>;
      forecast: { month: string; requested: number; awarded: number }[];
    }>("/foundation/report"),
  foundationTaxonomy: () =>
    apiFetch<{
      funderTypes: { id: string; label: string }[];
      productStages: { id: string; label: string }[];
    }>("/foundation/taxonomy"),
  foundationOpportunities: (params?: { funder_type?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.funder_type) qs.set("funder_type", params.funder_type);
    if (params?.q) qs.set("q", params.q);
    const q = qs.toString();
    return apiFetch<{ opportunities: GrantOpportunity[]; funderType: string | null }>(
      `/foundation/opportunities${q ? `?${q}` : ""}`
    );
  },
  foundationLinkDocument: (data: {
    entityType: "opportunity" | "application" | "award";
    entityId: string;
    linkType: string;
    linkId: string;
    linkLabel?: string;
  }) =>
    apiFetch("/foundation/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  analytics: () => apiFetch<{ byFunder: { funder: string; awards: number; total: number }[]; byProgram: { program: string; awards: number; total: number }[]; monthlyAwards: { month: string; count: number; total: number }[] }>("/analytics"),
  pipeline: () => apiFetch<{ pipeline: { stage: string; count: number; value: number }[]; pipelineValue: number; winRate: number }>("/pipeline"),

  opportunities: () => apiFetch<{ opportunities: GrantOpportunity[] }>("/opportunities"),
  founderFundingView: () => apiFetch<Record<string, unknown>>("/founder-funding-view"),
  createOpportunity: (data: Partial<GrantOpportunity>) =>
    apiFetch("/opportunities", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),

  applications: () => apiFetch<{ applications: GrantApplication[] }>("/applications"),
  createApplication: (data: Partial<GrantApplication>) =>
    apiFetch("/applications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  updateApplication: (id: string, data: Partial<GrantApplication>) =>
    apiFetch(`/applications/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),

  deadlines: (upcoming?: boolean) => apiFetch<{ deadlines: GrantDeadline[] }>(`/deadlines${upcoming ? "?upcoming=true" : ""}`),
  completeDeadline: (id: string) =>
    apiFetch(`/deadlines/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ completed: true }) }),

  awards: () => apiFetch<{ awards: GrantAward[] }>("/awards"),
  compliance: () => apiFetch<{ compliance: Record<string, unknown>[] }>("/compliance"),
  createCompliance: (data: { award_id: string; report_type: string; due_date: string; notes?: string }) =>
    apiFetch("/compliance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  updateCompliance: (id: string, data: { status?: string; notes?: string }) =>
    apiFetch(`/compliance/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),

  calendar: (month?: string) => apiFetch<{ deadlines: GrantDeadline[]; compliance: Record<string, unknown>[] }>(`/calendar${month ? `?month=${month}` : ""}`),

  documents: (params?: { opportunity_id?: string; application_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.opportunity_id) qs.set("opportunity_id", params.opportunity_id);
    if (params?.application_id) qs.set("application_id", params.application_id);
    const q = qs.toString();
    return apiFetch<{ documents: Record<string, unknown>[] }>(`/documents${q ? `?${q}` : ""}`);
  },
  uploadDocument: (data: { name: string; opportunity_id?: string; application_id?: string; file_url?: string; doc_type?: string; notes?: string }) =>
    apiFetch("/documents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  uploadDocumentFile: (data: { fileName: string; base64: string; mimeType?: string; name: string; opportunity_id?: string; application_id?: string; doc_type?: string; doc_category?: string; notes?: string }) =>
    apiFetch("/documents/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  funderReports: () => apiFetch<{
    reports: { awardId: string; grantTitle: string; funder: string; awardAmount: number; spent: number; burnRate: number; compliancePending: number; reportReady: boolean }[];
    upcomingCompliance: Record<string, unknown>[];
    generatedAt: string;
  }>("/funder-reports"),
  approveDocument: (id: string, status: "approved" | "rejected") =>
    apiFetch(`/documents/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }),

  budgets: () => apiFetch<{ budgetLines: Record<string, unknown>[]; financeBudgets: Record<string, unknown>[] }>("/budgets"),
  createBudgetLines: (data: { award_id: string; lines: { category: string; line_name: string; allocated: number }[] }) =>
    apiFetch("/budgets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),

  financial: (awardId: string) => apiFetch<Record<string, unknown>>(`/financial/${awardId}`),
  labor: (awardId?: string) => apiFetch<{ labor: Record<string, unknown>[]; totalCost: number }>(`/labor${awardId ? `?award_id=${awardId}` : ""}`),
  syncLabor: (award_id: string) =>
    apiFetch("/labor/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ award_id }) }),

  expenditures: (awardId?: string) => apiFetch<{ expenditures: Record<string, unknown>[]; financeExpenses: Record<string, unknown>[] }>(`/expenditures${awardId ? `?award_id=${awardId}` : ""}`),

  notifications: () => apiFetch<{ notifications: Record<string, unknown>[] }>("/notifications"),
  generateNotifications: () => apiFetch<{ created: number }>("/notifications/generate", { method: "POST" }),
  markNotificationRead: (id: string) => apiFetch(`/notifications/${id}/read`, { method: "PATCH" }),

  renewals: () => apiFetch<{ renewals: Record<string, unknown>[] }>("/renewals"),
  createRenewal: (data: { original_award_id: string; renewal_date: string; notes?: string }) =>
    apiFetch("/renewals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),

  history: () => apiFetch<{ activity: Record<string, unknown>[]; awards: Record<string, unknown>[] }>("/history"),

  aiFind: (criteria: { keywords?: string; minAmount?: number; maxAmount?: number; status?: string; division?: string }) =>
    apiFetch<{ opportunities: Record<string, unknown>[] }>("/ai/find", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(criteria),
    }),
  aiMatch: (applicationId: string) =>
    apiFetch<{ applicationId: string; score: number; factors: { factor: string; match: boolean; detail: string }[]; recommendation: string }>("/ai/match", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId }),
    }),
  aiWrite: (data: { prompt: string; applicationId?: string; opportunityId?: string; section?: string }) =>
    apiFetch<{ narrative: string; generatedAt: string }>("/ai/write", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    }),
  aiOutcome: (awardId: string) =>
    apiFetch<{ report: string; generatedAt: string }>(`/ai/outcome/${awardId}`, { method: "POST" }),

  funders: (params?: { stage?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.stage) qs.set("stage", params.stage);
    if (params?.q) qs.set("q", params.q);
    const q = qs.toString();
    return apiFetch<{ funders: GrantFunder[] }>(`/funders${q ? `?${q}` : ""}`);
  },
  funderDashboard: () => apiFetch<{
    totalFunders: number;
    activePartners: number;
    totalAwarded: number;
    byStage: { stage: string; count: number }[];
    funders: GrantFunder[];
  }>("/funders/dashboard"),
  getFunder: (id: string) => apiFetch<{
    funder: GrantFunder;
    opportunities: Record<string, unknown>[];
    awards: Record<string, unknown>[];
    interactions: Record<string, unknown>[];
    complianceDue: Record<string, unknown>[];
  }>(`/funders/${id}`),
  createFunder: (data: Partial<GrantFunder>) =>
    apiFetch("/funders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  updateFunder: (id: string, data: Partial<GrantFunder>) =>
    apiFetch(`/funders/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  logFunderInteraction: (id: string, data: { subject: string; notes?: string; interaction_type?: string; interaction_date?: string }) =>
    apiFetch(`/funders/${id}/interactions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),

  // Phase 2 — IFCDC Funding Engine
  fundingEngineOverview: () =>
    apiFetch<{
      summary: Record<string, number>;
      pipeline: { stage: string; count: number; value: number }[];
      divisionFunding: { division: string; opportunities: number; pipeline_value: number }[];
      budgetIntegration: { linkedBudgets: number; allocated: number; spent: number; grantBudgetSpent: number; laborCost: number };
      topEligibilityScores: Record<string, unknown>[];
      divisions: { slug: string; label: string; readOnly?: boolean }[];
      generatedAt: string;
    }>("/funding-engine/overview"),
  fundingDivisions: () => apiFetch<{ divisions: { slug: string; label: string; readOnly?: boolean }[] }>("/funding-engine/divisions"),
  fundingOutcomes: (limit = 25) => apiFetch<{ outcomes: Record<string, unknown>[] }>(`/funding-engine/outcomes?limit=${limit}`),
  fundingAura: (question?: string) =>
    apiFetch<{ insight: string; dashboard: Record<string, unknown>; pipeline: unknown[]; generatedAt: string }>("/funding-engine/aura", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }),
  searchOpportunities: (params: {
    q?: string;
    status?: string;
    minAmount?: number;
    maxAmount?: number;
    division?: string;
    programArea?: string;
    geography?: string;
    deadlineWithinDays?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v != null && v !== "") qs.set(k, String(v));
    });
    return apiFetch<{ opportunities: GrantOpportunity[] }>(`/opportunities/search?${qs}`);
  },
  scoreOpportunity: (id: string, divisionSlug?: string) =>
    apiFetch<{
      opportunityId: string;
      eligibilityScore?: number;
      eligibilityGrade?: string;
      strategicFitScore?: number;
      strategicFitGrade?: string;
      score?: number;
      grade?: string;
      factors: { factor: string; score: number; max: number; detail: string }[];
      fundingStatus?: string;
    }>(
      `/opportunities/${id}/score`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ divisionSlug, dual: true }) }
    ),
  updateFundingStatus: (id: string, fundingStatus: string) =>
    apiFetch<{ ok: boolean; fundingStatus: string }>(`/opportunities/${id}/funding-status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fundingStatus }),
    }),
  applicationWorkflow: (applicationId: string) =>
    apiFetch<{ applicationId: string; status: string; workflowStage: string; steps: Record<string, unknown>[] }>(
      `/applications/${applicationId}/workflow`
    ),
  advanceWorkflow: (
    applicationId: string,
    payload: { action: "submit" | "review" | "award" | "deny"; reason?: string; amountAwarded?: number }
  ) =>
    apiFetch<{ ok: boolean; status?: string; error?: string }>(`/applications/${applicationId}/workflow`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  // Grant Center v2
  v2Pipeline: () =>
    apiFetch<{ stages: { stage: string; count: number; value: number; statusKey: string }[]; totalValue: number; generatedAt: string }>(
      "/funding-engine/v2/pipeline"
    ),
  v2Dashboard: () =>
    apiFetch<{
      totals: {
        totalOpportunities: number;
        totalRequested: number;
        totalAwarded: number;
        totalPending: number;
        upcomingDeadlines: number;
      };
      pipeline: { stages: { stage: string; count: number; value: number; statusKey: string }[]; totalValue: number };
      profiles: {
        slug: string;
        label: string;
        readOnly: boolean;
        fundingGoal: number;
        awardedTotal: number;
        fundingGap: number;
      }[];
      finance: {
        linkedBudgets: number;
        totalAllocated: number;
        totalSpent: number;
        totalRemaining: number;
        complianceDue: number;
        spendingAlerts: number;
        budgetRestrictions: { awardId: string; title: string; allocated: number; spent: number; remaining: number }[];
      };
      auraRecommendations: {
        priorityGrants: {
          id: string;
          title: string;
          funder: string;
          amount: number;
          deadline: string;
          eligibilityScore: number;
          strategicFitScore: number;
          fundingStatus: string;
        }[];
        actions: string[];
        capacityEstimate: number;
        programProfiles: number;
      };
      projectedRevenue: number;
      winRate: number;
      generatedAt: string;
    }>("/funding-engine/v2/dashboard"),
  v2Finance: () =>
    apiFetch<{
      linkedBudgets: number;
      totalAllocated: number;
      totalSpent: number;
      totalRemaining: number;
      complianceDue: number;
      spendingAlerts: number;
      budgetRestrictions: { awardId: string; title: string; allocated: number; spent: number; remaining: number }[];
    }>("/funding-engine/v2/finance"),
  v2Analytics: () =>
    apiFetch<{
      totalOpportunities: number;
      totalRequested: number;
      totalAwarded: number;
      totalPending: number;
      projectedRevenue: number;
      identifiedValue: number;
      winRate: number;
      upcomingDeadlines: number;
      complianceDue: number;
      fundingGaps: { division: string; label: string; gap: number; fundingGoal: number; awardedTotal: number; pipelineValue: number }[];
      totalFundingGap: number;
      generatedAt: string;
    }>("/funding-engine/v2/analytics"),
  v2DivisionProfiles: () =>
    apiFetch<{
      profiles: {
        slug: string;
        label: string;
        readOnly: boolean;
        fundingGoal: number;
        budgetAllocated: number;
        budgetSpent: number;
        pipelineValue: number;
        awardedTotal: number;
        openOpportunities: number;
        activeApplications: number;
        fundingGap: number;
        programAreas: string[];
      }[];
      generatedAt: string;
    }>("/funding-engine/v2/divisions/profiles"),
  v2DivisionProfile: (slug: string) =>
    apiFetch<{ profile: Record<string, unknown> }>(`/funding-engine/v2/divisions/${slug}/profile`),
  v2MatchDivision: (divisionSlug: string) =>
    apiFetch<{ divisionSlug: string; divisionLabel: string; matches: Record<string, unknown>[]; generatedAt: string }>(
      "/funding-engine/v2/match",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ divisionSlug }) }
    ),
  v2FundingAura: (question?: string) =>
    apiFetch<{
      insight: string;
      offline?: boolean;
      analytics: Record<string, unknown>;
      pipeline: { stage: string; count: number; value: number }[];
      priorityGrants: Record<string, unknown>[];
      fundingGaps: Record<string, unknown>[];
      capacityEstimate: number;
      generatedAt: string;
    }>("/funding-engine/v2/aura", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }),
  liveOpportunities: (limit = 50, fundingStatus?: string) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (fundingStatus) qs.set("fundingStatus", fundingStatus);
    return apiFetch<{ opportunities: GrantOpportunity[]; generatedAt: string }>(`/opportunities/live?${qs}`);
  },
  documentChecklist: (applicationId?: string) => {
    const qs = applicationId ? `?application_id=${applicationId}` : "";
    return apiFetch<{
      byCategory: { category: string; documents: Record<string, unknown>[]; uploaded: number; total: number }[];
      totalDocuments: number;
      approvedCount: number;
      pendingCount: number;
    }>(`/documents/checklist${qs}`);
  },

  // Grant Center v3 — Intelligent Funding Engine
  v3Platform: () => apiFetch<Record<string, unknown>>("/funding-engine/v3/platform"),
  v3Dashboard: () =>
    apiFetch<{
      executive: {
        totalOpportunities: number;
        totalFundingRequested: number;
        totalFundingAwarded: number;
        pendingApplications: number;
        totalPendingValue: number;
        upcomingDeadlines: number;
        estimatedAnnualPipeline: number;
        winRate: number;
        complianceDue: number;
        fundingGapByProgram: { slug: string; label: string; fundingGoal: number; gap: number; requestedFunding: number; awardedFunding: number }[];
        renewalCalendar: { events: { type: string; date: string; title: string; amount: number; status: string }[]; upcoming90Days: number };
      };
      discovery: { ranked: Record<string, unknown>[]; topRecommendations: Record<string, unknown>[] };
      profiles: Record<string, unknown>[];
      topRecommendations: Record<string, unknown>[];
      documents: { totalDocuments: number; narratives: number; budgets: number; boardApprovals: number; linkedGrants: number };
      generatedAt: string;
    }>("/funding-engine/v3/dashboard"),
  v3Discovery: (divisionSlug?: string, limit = 20) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (divisionSlug) qs.set("divisionSlug", divisionSlug);
    return apiFetch<{ ranked: Record<string, unknown>[]; topRecommendations: Record<string, unknown>[]; totalScored: number }>(
      `/funding-engine/v3/discovery?${qs}`
    );
  },
  v3RunDiscovery: (divisionSlug?: string, limit = 20) =>
    apiFetch<{ ranked: Record<string, unknown>[]; topRecommendations: Record<string, unknown>[] }>(
      "/funding-engine/v3/discovery",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ divisionSlug, limit }) }
    ),
  v3Profiles: () =>
    apiFetch<{ profiles: Record<string, unknown>[]; generatedAt: string }>("/funding-engine/v3/profiles"),
  v3Renewals: () =>
    apiFetch<{ events: { type: string; date: string; title: string; amount: number; status: string }[]; upcoming90Days: number }>(
      "/funding-engine/v3/renewals"
    ),
  v3DocumentCenter: (opts?: { applicationId?: string; opportunityId?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.applicationId) qs.set("application_id", opts.applicationId);
    if (opts?.opportunityId) qs.set("opportunity_id", opts.opportunityId);
    const q = qs.toString();
    return apiFetch<{
      byCategory: { category: string; label: string; documents: Record<string, unknown>[] }[];
      linkedGrants: { grantKey: string; title: string; funder: string; applicationId: string | null; opportunityId: string | null; documentCount: number }[];
      totalDocuments: number;
      narratives: number;
      budgets: number;
      boardApprovals: number;
    }>(`/funding-engine/v3/documents${q ? `?${q}` : ""}`);
  },
  v3AuraQuestions: () => apiFetch<{ questions: string[] }>("/funding-engine/v3/aura/questions"),
  v3AuraExecutive: (question?: string) =>
    apiFetch<{
      insight: string;
      offline?: boolean;
      question: string;
      suggestedQuestions: string[];
      topRecommendations: Record<string, unknown>[];
      staffingAffordability: { estimatedAnnualPipeline: number; capacityAfterPending: number };
      fundingRisks: { complianceDue: number; spendingAlerts: number; overduePrograms: string[] };
      generatedAt: string;
    }>("/funding-engine/v3/aura", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }),

  // Grant Center v4 — Intelligent Funding Operations
  v4Platform: () => apiFetch<Record<string, unknown>>("/funding-engine/v4/platform"),
  v4Dashboard: () =>
    apiFetch<{
      executive: {
        totalPipelineValue: number;
        totalAwarded: number;
        totalPending: number;
        pendingApplications: number;
        upcomingDeadlines: number;
        complianceStatus: { dueWithin14Days: number; spendingAlerts: number; overall: string };
        organizationFundingForecast: { total12MonthProjection: number; months: { month: string; projected: number }[] };
      };
      lifecycle: { stages: { stage: string; stageKey: string; count: number; value: number }[]; totalValue: number };
      fundingByProgram: { slug: string; label: string; awarded: number; requested: number; gap: number }[];
      fundingBySource: { byFunder: { source: string; total_awarded: number; total_requested: number }[] };
      calendar: { events: { id: string; type: string; title: string; grantTitle: string; dueDate: string }[]; summary: Record<string, number> };
      topPriorities: Record<string, unknown>[];
      generatedAt: string;
    }>("/funding-engine/v4/dashboard"),
  v4Lifecycle: () =>
    apiFetch<{ stages: { stage: string; stageKey: string; count: number; value: number }[]; totalValue: number }>(
      "/funding-engine/v4/lifecycle"
    ),
  v4UpdateLifecycle: (entityType: "opportunity" | "application" | "award", id: string, lifecycleStage: string) =>
    apiFetch<{ ok: boolean; lifecycleStage: string }>(`/lifecycle/${entityType}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lifecycleStage }),
    }),
  v4Calendar: (days = 90) =>
    apiFetch<{ events: { id: string; type: string; title: string; grantTitle: string; dueDate: string; status: string }[]; summary: Record<string, number> }>(
      `/funding-engine/v4/calendar?days=${days}`
    ),
  v4Programs: () => apiFetch<{ programs: Record<string, unknown>[]; generatedAt: string }>("/funding-engine/v4/programs"),
  v4Forecast: () =>
    apiFetch<{ total12MonthProjection: number; months: { month: string; projected: number; awarded: number; pending: number }[] }>(
      "/funding-engine/v4/forecast"
    ),
  v4AuraQuestions: () => apiFetch<{ questions: string[] }>("/funding-engine/v4/aura/questions"),
  v4AuraAdvisor: (question?: string) =>
    apiFetch<{
      insight: string;
      offline?: boolean;
      question: string;
      suggestedQuestions: string[];
      topPriorities: Record<string, unknown>[];
      forecast: { total12MonthProjection: number };
      calendar: Record<string, number>;
      generatedAt: string;
    }>("/funding-engine/v4/aura", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }),

  // Grant Center v5 — Funding Intelligence Engine (canonical pipeline surface)
  v5Platform: () => apiFetch<Record<string, unknown>>("/funding-engine/v5/platform"),
  v5Lifecycle: () =>
    apiFetch<{ stages: { stage: string; stageKey: string; count: number; value: number }[]; totalValue: number; generatedAt: string }>(
      "/funding-engine/v5/lifecycle",
    ),
  v5Pipeline: () =>
    apiFetch<{ stages: { stage: string; count: number; value: number; statusKey: string }[]; totalValue: number; generatedAt: string }>(
      "/funding-engine/v5/pipeline",
    ),
  v5PipelineBoard: () =>
    apiFetch<{
      columns: {
        stageKey: string;
        label: string;
        count: number;
        value: number;
        items: {
          id: string;
          entityType: "opportunity" | "application" | "award";
          title: string;
          amount: number;
          status: string;
          lifecycleStage: string;
          deadline: string | null;
          updatedAt: string | null;
        }[];
      }[];
      summary: Record<string, unknown>;
      generatedAt: string;
    }>("/funding-engine/v5/pipeline/board"),
  v5PipelineTransition: (body: {
    entityType: "opportunity" | "application" | "award";
    entityId: string;
    toStage: string;
    note?: string;
  }) =>
    apiFetch<{ ok: boolean; fromStage?: string; toStage?: string; error?: string }>(
      "/funding-engine/v5/pipeline/transition",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    ),
  v5PipelineAutomationRules: () =>
    apiFetch<{
      rules: {
        id: string;
        trigger: string;
        stage?: string;
        action: string;
        priority: string;
        titleTemplate: string;
        enabled: boolean;
      }[];
      generatedAt: string;
    }>("/funding-engine/v5/pipeline/automation/rules"),
  v5PipelineAutomationLog: (limit = 30) =>
    apiFetch<{ log: Record<string, unknown>[]; generatedAt: string }>(
      `/funding-engine/v5/pipeline/automation/log?limit=${limit}`,
    ),
  v5EconomicDevelopmentWorkforce: () =>
    apiFetch<{
      id: string;
      name: string;
      metrics: Record<string, number | string>;
      summary: string;
      lastSync: string;
      status?: string;
    }>("/funding-engine/v5/workforce/economic-development"),
  v5Connectors: () =>
    apiFetch<{
      softwareDivision: {
        id: string;
        name: string;
        status: string;
        independentlyDeployable: boolean;
        inheritedServices: string[];
        integrationEndpoints: Record<string, string>;
        reportingPath: string;
        description: string;
      }[];
      economicDevelopment: {
        id: string;
        name: string;
        status: string;
        independentlyDeployable: boolean;
        inheritedServices: string[];
        integrationEndpoints: Record<string, string>;
        reportingPath: string;
        description: string;
      };
      caseManagement: {
        id: string;
        name: string;
        status: string;
        independentlyDeployable: boolean;
        inheritedServices: string[];
        integrationEndpoints: Record<string, string>;
        reportingPath: string;
        description: string;
      };
      headquartersRole: string;
      timestamp: string;
    }>("/funding-engine/v5/connectors"),
  v5Calendar: (days = 90) =>
    apiFetch<{ events: Record<string, unknown>[]; generatedAt: string }>(`/funding-engine/v5/calendar?days=${days}`),
  v5Profiles: () =>
    apiFetch<{ profiles: Record<string, unknown>[]; generatedAt: string }>("/funding-engine/v5/profiles"),
  v5Programs: () =>
    apiFetch<{ programs: Record<string, unknown>[]; generatedAt: string }>("/funding-engine/v5/programs"),
  v5Analytics: () =>
    apiFetch<{
      totalOpportunities: number;
      totalRequested: number;
      totalAwarded: number;
      totalPending: number;
      upcomingDeadlines: number;
      winRate: number;
      projectedRevenue: number;
      generatedAt: string;
    }>("/funding-engine/v5/analytics"),
  v5DocumentCenter: (params?: { applicationId?: string; opportunityId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.applicationId) qs.set("applicationId", params.applicationId);
    if (params?.opportunityId) qs.set("opportunityId", params.opportunityId);
    const q = qs.toString();
    return apiFetch<{ documents: Record<string, unknown>[]; checklist: Record<string, unknown>[]; generatedAt: string }>(
      `/funding-engine/v5/documents${q ? `?${q}` : ""}`,
    );
  },
  v5NationalDatabase: (limit = 50) =>
    apiFetch<{ opportunities: Record<string, unknown>[]; generatedAt: string }>(`/funding-engine/v5/national?limit=${limit}`),
  v5MatchAllDivisions: (limit = 5) =>
    apiFetch<{ divisions: Record<string, unknown>[]; totalMatches: number }>(`/funding-engine/v5/match-all?limit=${limit}`),
  v5ScoreOpportunity: (id: string, divisionSlug?: string) =>
    apiFetch<{ opportunityId: string; scores: Record<string, number>; grade: string }>(
      `/opportunities/${id}/score-v5`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ divisionSlug }) }
    ),
  v5ApplicationWorkspace: (applicationId: string) =>
    apiFetch<{ application: Record<string, unknown>; documentChecklist: Record<string, unknown>; proposalBudget: Record<string, unknown>; completionPct: number }>(
      `/applications/${applicationId}/workspace`
    ),
  v5AiAssist: (applicationId: string, section: string, prompt?: string) =>
    apiFetch<{ section: string; content: string }>(`/applications/${applicationId}/ai-assist`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section, prompt }),
    }),
  v5ProposalBudget: (applicationId: string) =>
    apiFetch<{ budget: Record<string, unknown> }>(`/applications/${applicationId}/proposal-budget`),
  v5ExecutiveIntelligence: () =>
    apiFetch<{
      monthlyFundingForecast: { month: string; projected: number }[];
      fundingGapAnalysis: { label: string; gap: number; gapPct: number }[];
      cashFlowProjections: { month: string; inflow: number; outflow: number; net: number }[];
      awardProbabilityScore: number;
      organizationSustainabilityIndex: number;
      multiYearProjections: { fiveYearTotal: number; years: { year: number; projectedFunding: number }[] };
      complianceSummary: { status: string; healthScore: number };
    }>("/funding-engine/v5/intelligence"),
  v5Compliance: () =>
    apiFetch<{ summary: { pending: number; overdue: number; status: string; healthScore: number }; upcoming: Record<string, unknown>[] }>(
      "/funding-engine/v5/compliance"
    ),
  v5RenewalReporting: () =>
    apiFetch<{ renewals: Record<string, unknown>[]; reporting: Record<string, unknown>[]; pendingRenewals: number; pendingReports: number }>(
      "/funding-engine/v5/renewal-reporting"
    ),
  v5Projections: (years = 5) =>
    apiFetch<{ fiveYearTotal: number; years: { year: number; projectedFunding: number; conservative: number; optimistic: number }[] }>(
      `/funding-engine/v5/projections?years=${years}`
    ),
  v5Performance: () => apiFetch<Record<string, unknown>>("/funding-engine/v5/performance"),
  v5AuraAdvisor: (question?: string) =>
    apiFetch<{ insight: string; offline?: boolean; executiveIntelligence: Record<string, unknown> }>(
      "/funding-engine/v5/aura",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) }
    ),

  // Grant Center Enterprise Platform
  grantCenterPlatform: () =>
    apiFetch<{ version: string; modules: { id: string; label: string; tab: string; status: string }[]; integrations: Record<string, { status: string; label: string; note: string }>; externalFeedCount?: number; counts: Record<string, number> }>(
      "/center/platform"
    ),
  feedsSync: () =>
    apiFetch<{ results: { provider: string; status: string; imported: number }[]; integrations: Record<string, unknown> }>(
      "/feeds/sync",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }
    ),
  feedStatus: () => apiFetch<{ integrations: Record<string, unknown> }>("/feeds/status"),
  grantExecutiveSummary: () =>
    apiFetch<{ dashboard: GrantOverview; kpis: Record<string, unknown>; compliance: Record<string, unknown> | null; crm: { totalFunders: number; activePartners: number } }>(
      "/center/executive-summary"
    ),
  opportunityFinder: (params?: { category?: string; geography?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set("category", params.category);
    if (params?.geography) qs.set("geography", params.geography);
    if (params?.q) qs.set("q", params.q);
    const q = qs.toString();
    return apiFetch<{ opportunities: GrantOpportunity[]; categorized?: Record<string, GrantOpportunity[]>; ranked?: Record<string, unknown>[]; integrations?: string }>(
      `/center/opportunity-finder${q ? `?${q}` : ""}`
    );
  },
  fundingAnalytics: () =>
    apiFetch<{ analytics: { byFunder: { funder: string; awards: number; total: number }[]; byProgram: { program: string; awards: number; total: number }[] }; intelligence: Record<string, unknown> | null; calendarPreview: Record<string, unknown>[] }>(
      "/center/analytics"
    ),
  grantLibrary: (category?: string) =>
    apiFetch<{ templates: Record<string, unknown>[]; categories: string[] }>(`/library/templates${category ? `?category=${category}` : ""}`),
  grantTemplate: (id: string) => apiFetch<{ template: Record<string, unknown> }>(`/library/templates/${id}`),
  createGrantTemplate: (data: { title: string; category: string; funder_type?: string; description?: string; content?: string }) =>
    apiFetch("/library/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  writerStudio: (applicationId: string, templateId?: string) =>
    apiFetch<{ writerSections: { sections: Record<string, unknown>[]; completionPct: number }; application: GrantApplication; templates: Record<string, unknown>[] }>(
      `/writer-studio/${applicationId}${templateId ? `?templateId=${templateId}` : ""}`
    ),
  saveWriterSection: (applicationId: string, sectionKey: string, content: string) =>
    apiFetch(`/writer-studio/${applicationId}/sections/${sectionKey}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }),
    }),
  writerAiAssist: (applicationId: string, sectionKey: string, prompt?: string) =>
    apiFetch<{ content?: string; narrative?: string; durationMs?: number; humanReviewRequired?: boolean }>(
      `/writer-studio/${applicationId}/sections/${sectionKey}/ai-assist`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        timeoutMs: GRANT_AI_TIMEOUT_MS,
      }
    ),
  writerSectionVersions: (applicationId: string, sectionKey: string) =>
    apiFetch<{ versions: { id: string; source: string; word_count: number; created_by: string; created_at: string }[] }>(
      `/writer-studio/${applicationId}/sections/${sectionKey}/versions`
    ),
  restoreWriterSectionVersion: (applicationId: string, sectionKey: string, versionId: string) =>
    apiFetch(`/writer-studio/${applicationId}/sections/${sectionKey}/restore/${versionId}`, { method: "POST" }),
  draftJob: (jobId: string) =>
    apiFetch<{ job: Record<string, unknown> }>(`/draft-jobs/${jobId}`),
  activeDraftJob: (applicationId: string) =>
    apiFetch<{ job: Record<string, unknown> | null }>(`/applications/${applicationId}/draft-job`),

  // Grant Intelligence Engine
  intelligenceDashboard: () =>
    apiFetch<{
      summary: {
        newOpportunities: number;
        grantsBeingWritten: number;
        drafts: number;
        submitted: number;
        awards: number;
        rejections: number;
        totalPipelineValue: number;
        totalFundingSecured: number;
        openOpportunities: number;
        upcomingDeadlines: number;
      };
      liveFeed: Record<string, unknown>[];
      programs: { slug: string; label: string }[];
      lastSync: string | null;
    }>("/intelligence/dashboard"),
  intelligenceFeed: (params?: { sinceHours?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.sinceHours) qs.set("sinceHours", String(params.sinceHours));
    if (params?.limit) qs.set("limit", String(params.limit));
    const q = qs.toString();
    return apiFetch<{ opportunities: Record<string, unknown>[]; lastGrantsGovSync: string | null }>(
      `/intelligence/feed${q ? `?${q}` : ""}`
    );
  },
  intelligenceSync: () =>
    apiFetch<{ feedResults: { provider: string; status: string; imported: number }[]; enriched: number }>(
      "/intelligence/sync",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }
    ),
  scoreOpportunityIntelligence: (opportunityId: string, divisionSlug?: string) =>
    apiFetch<{ intelligence: Record<string, unknown> }>(`/opportunities/${opportunityId}/score-intelligence`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ divisionSlug }),
    }),
  startGrantApplication: (opportunityId: string, generateDrafts = false) =>
    apiFetch<{ ok: boolean; applicationId: string; existing: boolean; humanReviewRequired: boolean; message: string }>(
      `/opportunities/${opportunityId}/start-application`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ generateDrafts }),
      }
    ),
  generateFullProposalDraft: async (
    applicationId: string,
    sections?: string[],
    onProgress?: (job: Record<string, unknown>) => void
  ) => {
    const started = await apiFetch<{ jobId: string; status: string; total: number; humanReviewRequired: boolean }>(
      `/applications/${applicationId}/generate-full-draft`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sections }),
        timeoutMs: 30_000,
      }
    );
    const job = await pollDraftJob(started.jobId, onProgress);
    return {
      applicationId,
      jobId: started.jobId,
      status: String(job.status),
      completed: Number(job.completed ?? 0),
      total: Number(job.total ?? started.total),
      sections: (job.sections as { section: string; status: string; error?: string }[]) ?? [],
      humanReviewRequired: true,
      founderApprovalRequired: true,
      error: job.error ? String(job.error) : undefined,
    };
  },
  askGrantAura: (question: string) =>
    apiFetch<{
      answer: string;
      offline?: boolean;
      commandType?: string;
      matches?: Record<string, unknown>[];
      humanReviewRequired?: boolean;
      dashboard: Record<string, unknown> | null;
      actions?: string[];
    }>(
      "/intelligence/aura/ask",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) }
    ),
  orgWideGrantMatches: (params?: {
    programSlug?: string;
    sort?: "fit" | "funding" | "deadline";
    limit?: number;
    minScore?: number;
    syncFeeds?: boolean;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.programSlug) qs.set("programSlug", params.programSlug);
    if (params?.sort) qs.set("sort", params.sort);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.minScore) qs.set("minScore", String(params.minScore));
    if (params?.syncFeeds) qs.set("syncFeeds", "true");
    if (params?.q) qs.set("q", params.q);
    const q = qs.toString();
    return apiFetch<{
      matches: {
        opportunityId: string;
        title: string;
        funder: string;
        bestProgram: { slug: string; label: string; score: number };
        eligibility: { score: number; grade: string };
        fundingAmount: { min: number | null; max: number | null };
        deadline: string | null;
        daysUntilDeadline: number | null;
        matchScore: number;
        priority: string;
        estimatedEffort: string;
        recommendedNextStep: string;
      }[];
      programs: { slug: string; label: string }[];
      sort: string;
      programFilter: string | null;
      totalScored: number;
      generatedAt: string;
    }>(`/intelligence/match${q ? `?${q}` : ""}`, { timeoutMs: 60_000 });
  },
  programGrantQueues: (params?: { programSlug?: string; limitPerStage?: number }) => {
    const qs = new URLSearchParams();
    if (params?.programSlug) qs.set("programSlug", params.programSlug);
    if (params?.limitPerStage) qs.set("limitPerStage", String(params.limitPerStage));
    const q = qs.toString();
    return apiFetch<{
      programs: {
        programSlug: string;
        programLabel: string;
        queues: Record<string, Record<string, unknown>[]>;
        totals: Record<string, number>;
      }[];
      stages: { key: string; label: string }[];
      generatedAt: string;
    }>(`/intelligence/program-queues${q ? `?${q}` : ""}`, { timeoutMs: 45_000 });
  },
  programGrantMatches: (programSlug: string) =>
    apiFetch<{ programSlug: string; programLabel: string; matches: Record<string, unknown>[] }>(
      `/intelligence/programs/${programSlug}/matches`
    ),
  enrichedOpportunities: (params?: { filter?: string; programSlug?: string; q?: string; limit?: number; initiative?: string }) => {
    const qs = new URLSearchParams();
    if (params?.filter) qs.set("filter", params.filter);
    if (params?.programSlug) qs.set("programSlug", params.programSlug);
    if (params?.q) qs.set("q", params.q);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.initiative) qs.set("initiative", params.initiative);
    const q = qs.toString();
    return apiFetch<{ opportunities: Record<string, unknown>[] }>(`/intelligence/opportunities${q ? `?${q}` : ""}`);
  },
  discoveryPreview: (initiative?: string) =>
    apiFetch<{
      checkedAt: string;
      feeds: { id: string; label: string; liveSearch: boolean; note: string; missingCredentialNames: string[]; officialManualPath?: { url: string; exportWhat: string } }[];
      queries: { keyword: string; initiative: string; source: string; error?: string; count: number }[];
      opportunities: Record<string, unknown>[];
      writesGrantCenter: false;
      submitsGrant: false;
    }>(`/discovery/preview${initiative ? `?initiative=${encodeURIComponent(initiative)}` : ""}`, { timeoutMs: 60_000 }),
  hrStaffPipeline: () => apiFetch<Record<string, unknown>>("/hr-staff-pipeline"),
  fundingWalkthrough: () => apiFetch<Record<string, unknown>>("/initiatives/walkthrough"),
  executiveDeskSnapshot: (initiative?: string) =>
    apiFetch<Record<string, unknown>>(
      `/executive-desk${initiative ? `?initiative=${encodeURIComponent(initiative)}` : ""}`,
    ),
  runExecutiveDesk: (body?: { initiative?: string; persistToGrantCenter?: boolean; prepareBudgets?: boolean; prepareDrafts?: boolean }) =>
    apiFetch<Record<string, unknown>>("/executive-desk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      timeoutMs: 90_000,
    }),
  cfnjFoundationPanel: () =>
    apiFetch<{
      foundation?: { flags?: { accountRegistered?: boolean; publicDiscoveryConnected?: boolean; authenticatedSynchronizationVerified?: boolean }; statuses?: string[]; syncFlagEnabled?: boolean };
      portal?: { url: string };
      discovery?: { url: string };
      foundantApplicantApi?: { publicApplicantApi?: string };
      seedTracking?: Record<string, unknown>[];
      opportunities?: Record<string, unknown>[];
      supportCategories?: { financeBudgetCategories?: string[]; hrRoleCategories?: string[] };
    }>("/private-foundations/cfnj"),
  syncCfnjPublicDiscovery: () =>
    apiFetch<Record<string, unknown>>("/private-foundations/cfnj/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  markCfnjAccountRegistered: (registered: boolean) =>
    apiFetch<Record<string, unknown>>("/private-foundations/cfnj/account-registered", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registered }),
    }),
  enrichedApplications: (status?: string) =>
    apiFetch<{ applications: Record<string, unknown>[] }>(
      `/applications/enriched${status ? `?status=${status}` : ""}`
    ),
  fullApplicationWorkspace: (applicationId: string) =>
    apiFetch<Record<string, unknown>>(`/applications/${applicationId}/full-workspace`),
  founderApproval: (applicationId: string, action: "approve" | "request_changes" | "mark_ready" | "reject" | "save_draft", note?: string) =>
    apiFetch<{ ok: boolean; workspace?: Record<string, unknown>; founderMode?: boolean }>(
      `/applications/${applicationId}/founder-approval`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, note }) }
    ),
  applicationReadiness: (applicationId: string) =>
    apiFetch<{
      applicationId: string;
      readinessScore: number;
      readyForFounderReview: boolean;
      readyForSubmissionPrep: boolean;
      completenessPct: number;
      missingSections: string[];
      items: { id: string; label: string; ok: boolean; severity: string; detail: string }[];
      founderApprovalStatus: string | null;
      generatedAt: string;
    }>(`/applications/${applicationId}/readiness`),
  founderReviewPackage: (applicationId: string) =>
    apiFetch<Record<string, unknown>>(`/applications/${applicationId}/founder-review`),
  submissionPackage: (applicationId: string) =>
    apiFetch<Record<string, unknown>>(`/applications/${applicationId}/submission-package`),
  confirmPortalSubmission: (
    applicationId: string,
    payload: { portalConfirmationId: string; portalUrl?: string; notes?: string }
  ) =>
    apiFetch<{ ok: boolean }>(`/applications/${applicationId}/confirm-portal-submission`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        portal_confirmation_id: payload.portalConfirmationId,
        portal_url: payload.portalUrl,
        notes: payload.notes,
      }),
    }),
  runProductionLifecycle: (opts?: {
    opportunityId?: string;
    applicationId?: string;
    autoDraft?: boolean;
    syncFeeds?: boolean;
  }) =>
    apiFetch<{
      version: string;
      ok: boolean;
      applicationId: string | null;
      opportunityId: string | null;
      stages: { id: string; label: string; status: string; detail: string }[];
      readiness: Record<string, unknown> | null;
      speechSummary: string;
      generatedAt: string;
    }>("/production-lifecycle/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts ?? {}),
      timeoutMs: 180_000,
    }),
  liveExecutiveWorkflow: (opts?: {
    program?: string;
    query?: string;
    opportunityId?: string;
    syncFeeds?: boolean;
    autoDraft?: boolean;
  }) =>
    apiFetch<Record<string, unknown>>("/executive/live-workflow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts ?? {}),
      timeoutMs: 180_000,
    }),
  workflowStages: () => apiFetch<{ stages: { key: string; label: string }[] }>("/intelligence/workflow-stages"),

  // Enterprise Funding Pipeline
  pipelineBoard: (limit = 20) =>
    apiFetch<{ columns: { stageKey: string; label: string; count: number; value: number; items: Record<string, unknown>[] }[] }>(
      `/pipeline/enterprise/board?limit=${limit}`,
      { timeoutMs: 25_000 }
    ),
  pipelineMetrics: () =>
    apiFetch<{
      metrics: Record<string, number>;
      byProgram: { label: string; count: number; value: number }[];
      byAgency: { agency: string; count: number; value: number }[];
      byStatus: { label: string; count: number }[];
      upcomingDeadlines: Record<string, unknown>[];
      programs: { slug: string; label: string }[];
      feedSync?: { provider: string; last_sync_at: string; last_status: string; records_imported: number }[];
      generatedAt?: string;
    }>("/pipeline/enterprise/metrics", { timeoutMs: 25_000 }),
  pipelineSync: () =>
    apiFetch<{ stagesSynced: number; notifications: number; syncedAt: string }>(
      "/pipeline/enterprise/sync",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}), timeoutMs: 120_000 }
    ),
  enterpriseFundingScan: (opts?: { syncFeeds?: boolean; prepareDrafts?: boolean; populatePipeline?: boolean; minScore?: number }) =>
    apiFetch<{
      jobId: string;
      status: string;
      message: string;
      pollUrl?: string;
      humanReviewRequired: boolean;
      founderApprovalRequired: boolean;
    }>("/intelligence/enterprise/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts ?? {}),
      timeoutMs: 45_000,
    }),
  enterpriseFundingJob: (jobId: string) =>
    apiFetch<{
      job: {
        jobId: string;
        status: string;
        phase: string;
        progress: number;
        message: string;
        steps: { phase: string; label: string; status: string }[];
        report: Record<string, unknown> | null;
        draftResults: { opportunityId: string; title: string; applicationId?: string; ok: boolean }[];
        pipelineUpdated: number;
        error: string | null;
      };
      narrative: string;
    }>(`/intelligence/enterprise/jobs/${jobId}`, { timeoutMs: 30_000 }),
  executiveFundingReport: () =>
    apiFetch<{ report: Record<string, unknown> }>("/intelligence/enterprise/report", { timeoutMs: 60_000 }),
  pipelineIntelligence: (opportunityId: string) =>
    apiFetch<Record<string, unknown>>(`/pipeline/enterprise/intelligence/${opportunityId}`, { timeoutMs: 45_000 }),
  founderCommandCenter: (params?: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    if (params) Object.entries(params).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const q = qs.toString();
    return apiFetch<{ applications: Record<string, unknown>[]; pendingApprovalCount: number }>(
      `/pipeline/enterprise/founder${q ? `?${q}` : ""}`,
      { timeoutMs: 25_000 }
    );
  },
  founderPipelineDecision: (applicationId: string, decision: "approve" | "reject", note?: string) =>
    apiFetch(`/pipeline/enterprise/founder/${applicationId}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, note }),
    }),
  setPipelinePriority: (applicationId: string, priority: "high" | "medium" | "low") =>
    apiFetch(`/pipeline/enterprise/applications/${applicationId}/priority`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priority }),
    }),
  pipelineTransition: (entityType: string, entityId: string, toStage: string) =>
    apiFetch("/pipeline/enterprise/transition", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entityType, entityId, toStage }),
    }),
  founderGrantsBriefing: () => apiFetch<{
    mode: "read_only";
    sendsMail: false;
    liveConnected: boolean;
    liveReadFailed: boolean;
    liveReadError: string | null;
    rows: Array<{
      id: string;
      fundingSource: string;
      estimatedAmount: string;
      eligibilityEvidence: string;
      deadline: string;
      restrictions: string;
      allowableExpenses: string;
      renewal: string;
      fundingStatus: string;
      score: string;
      recommendedNextAction: string;
      source: "fixture" | "live" | "incomplete";
      fixtureLabel: string | null;
      eligible: boolean;
      notGuaranteedMoney: true;
    }>;
  }>("/intelligence/founder-briefing"),
};

export interface GrantFunder {
  id: string;
  name: string;
  contact_name?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  relationship_stage?: string;
  website?: string | null;
  address?: string | null;
  notes?: string | null;
  activeAwards?: number;
  totalAwarded?: number;
  openOpportunities?: number;
  interactionCount?: number;
}
