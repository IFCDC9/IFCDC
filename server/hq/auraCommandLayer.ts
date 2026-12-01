/**
 * AURA Command Layer — the native command dispatcher for IFCDC HQ.
 *
 * Accepts a free-form command from anywhere in HQ and routes it to a real
 * action via a hybrid strategy:
 *   1. Deterministic keyword fast-paths (navigation + Founder executive ops).
 *   2. LLM function-calling over the AURA action registry for everything else.
 *
 * Founder Mode unlocks execute actions (email, SMS, calls, calendar, documents).
 * High-impact irreversible actions (grant submit, payments, production delete)
 * still stage for Founder confirmation.
 */

import { buildAuraExecutiveContext } from "./auraExecutiveContext";
import { parseNavigationIntent } from "./auraNlNavigation";
import {
  AURA_ACTIONS,
  auraToolDefinitions,
  getAuraAction,
  detectBlockedIntent,
  type AuraActionContext,
  type AuraActionResult,
} from "./auraActionRegistry";
import { buildAuraMemoryContext, recordAuraTurn } from "./auraMemory";
import { answerWithToolEvidence, isMacEngineeringCapabilityQuestion, MAC_ENGINEERING_CAPABILITY_REPLY } from "./auraCommandReplies";
import { isReadinessAssessmentQuestion, explainReadinessAssessment } from "./auraReadinessAssessment";
import { withOpenAiCredentialFallback, formatOpenAiAuthError, resolveOpenAiCredentials } from "../lib/openaiConfig";
import {
  buildAuraIdentitySystemBlock,
  identityAllowsModule,
  logAuraIdentityAction,
  redactConfidentialForIdentity,
  resolveIdentityFromHqUser,
  type AuraTrustedIdentity,
} from "./auraFounderTrustEngine";
import {
  auraStageOneRecommendationText,
  founderApprovalAllowed,
  isAuraConsequentialAction,
  isAuraStageOneRecommendation,
  recordAuraRecommendation,
  recordFounderApproval,
} from "./auraActorIdentity";

export interface AuraCommandInput {
  command: string;
  module?: string;
  contextRef?: Record<string, unknown>;
  actorEmail: string;
  /** Optional pre-resolved identity; otherwise derived from actor fields. */
  identity?: AuraTrustedIdentity;
  actorUser?: {
    id?: string;
    email?: string;
    role?: string;
    name?: string;
    mfaVerified?: boolean;
  };
}

function resolveAuditChannel(contextRef?: Record<string, unknown>): string {
  const ch = contextRef?.channel;
  return typeof ch === "string" && ch.trim() ? ch.trim() : "hq_web";
}

export interface AuraExecutedAction {
  id: string;
  label: string;
  status: AuraActionResult["status"];
  summary: string;
  data?: unknown;
  navigation?: { path: string; label: string };
  approval?: { path: string; label: string };
}

export interface AuraCommandResponse {
  reply: string;
  actions: AuraExecutedAction[];
  navigation?: { path: string; label: string };
  approvalsCreated: Array<{ path: string; label: string }>;
  poweredBy: string;
  /** Present when a long-running enterprise grant job was started. */
  enterpriseJobId?: string;
  identity?: ReturnType<typeof import("./auraFounderTrustEngine").publicIdentitySummary>;
}

const AURA_COMMAND_SYSTEM = `You are AURA, the executive operating system for IFCDC Headquarters.
You help authenticated users run the organization by turning commands into real actions.

RULES:
- Prefer EXECUTING a tool over describing what you would do. If a tool fits, call it.
- Compound requests (email AND SMS AND notify, or "Founder Operations Acceptance Test") must be decomposed into separate tool calls with STRICT args — never put the full user prompt into subject/body/message.
- send_email args: ONLY { to, subject, body }. send_sms args: ONLY { to, message }. send_notification args: ONLY { title, message, recipient? }.
- Founder Mode may use execute tools: send_email, send_sms, place_call, create_calendar_event, create_document, send_notification, hq_notification_test, hq_notification_test_all, generate_executive_report, enterprise_diagnostics, etc.
- Trademark / HQ notification tests MUST use hq_notification_test / hq_notification_test_all / hq_notification_test_status / hq_notification_test_refresh. Execute them through HQ APIs and report genuine provider results (ids, statuses, timestamps). Never answer those requests with engineering runner capability text or the channel=Configured status one-liner. Never route them through the Mac runner or se_run_tests. An imperative Test All with confirm: true (including after could you/can you) MUST call hq_notification_test_all — never hq_notification_test_status. Negative, hypothetical, or informational wording must not execute. USPTO ODP "test" MUST call ip_odp_test, not ip_odp_status.
- Software engineering (diagnose bugs, prepare fixes, run tests, prepare PRs, compare GitHub vs Render) must use se_* tools. Never invent test results. Never push/deploy without Founder approval.
- For high-impact irreversible work (submit grant, payments, production delete/deploy, org-wide blast), stage with prepare_for_approval or queue_grant_submission — do not claim it was submitted.
- For NJ programs, Detroit initiative, SAGE, SIGMA, DLBA, or "funding desk" work, call run_grant_center_executive_desk. Use the existing Grant Center store. Do not submit, contact funders, or scrape blocked portals.
- For "find the best live grant / prepare complete application", call run_live_grant_workflow. After Founder approval and portal submit, call confirm_grant_portal_submission with the confirmation ID. Use monitor_grant_application to track status.
- Casual Founder requests like "email service@ifcdc.org saying …", "text my phone saying …", "call me", "schedule a meeting" MUST call the matching execute tool immediately with only the intended content fields.
- Be concise and executive. Never invent data.
- When Founder Mode is active, recognize Fahreal Allah as Founder / Super Admin without re-asking identity.`;

const MODEL = process.env.AURA_MODEL || "gpt-4o-mini";

function toExecuted(id: string, label: string, r: AuraActionResult): AuraExecutedAction {
  return {
    id,
    label,
    status: r.status,
    summary: r.summary,
    data: r.data,
    navigation: r.navigation,
    approval: r.approval,
  };
}

function resolveCommandIdentity(input: AuraCommandInput): AuraTrustedIdentity {
  if (input.identity) return input.identity;
  return resolveIdentityFromHqUser({
    user: input.actorUser ?? {
      email: input.actorEmail,
      role: /service@ifcdc\.org/i.test(input.actorEmail) ? "owner" : "employee",
      name: undefined,
    },
    channel: "hq_web",
    sessionKey: input.actorEmail || "anonymous",
  });
}

/** Directly run a single registered action (used by contextual UI buttons). */
export async function runAuraAction(
  actionId: string,
  args: Record<string, unknown>,
  ctx: AuraActionContext
): Promise<AuraCommandResponse> {
  const { publicIdentitySummary } = await import("./auraFounderTrustEngine");
  const identity = ctx.identity ?? resolveIdentityFromHqUser({
    user: { email: ctx.actorEmail, role: /service@ifcdc\.org/i.test(ctx.actorEmail) ? "owner" : "employee" },
    channel: "hq_web",
    sessionKey: ctx.actorEmail,
  });
  const enrichedCtx: AuraActionContext = { ...ctx, identity, actorEmail: identity.email || ctx.actorEmail };

  const action = getAuraAction(actionId);
  if (!action) {
    return {
      reply: `Unknown action: ${actionId}`,
      actions: [],
      approvalsCreated: [],
      poweredBy: "AURA",
      identity: publicIdentitySummary(identity),
    };
  }

  if (!identity.founderMode && action.module !== "global" && !identityAllowsModule(identity, action.module)) {
    const denied = `Your role (${identity.enterpriseRoleLabel}) is not authorized for ${action.module}. Founder Mode or an authorized executive session is required.`;
    await logAuraIdentityAction({
      identity,
      action: "aura_action_denied",
      detail: denied,
      metadata: { actionId },
    });
    return {
      reply: denied,
      actions: [],
      approvalsCreated: [],
      poweredBy: "AURA Trust Layer",
      identity: publicIdentitySummary(identity),
    };
  }

  if (
    action.kind === "execute"
    && isAuraConsequentialAction(action.id)
    && !founderApprovalAllowed({
      id: identity.userId,
      email: identity.email,
      role: identity.legacyRole,
      isFounder: identity.isFounder,
    })
  ) {
    const denied = `Aura cannot execute "${action.label}". Founder authorization is required.`;
    await logAuraIdentityAction({
      identity,
      action: "aura_action_denied",
      detail: denied,
      metadata: { actionId, auraCannotExecute: true },
    });
    return {
      reply: denied,
      actions: [],
      approvalsCreated: [],
      poweredBy: "AURA Trust Layer",
      identity: publicIdentitySummary(identity),
    };
  }

  if (action.kind === "execute" && !identity.founderMode && !identity.isFounder) {
    const denied = `Execute action "${action.label}" requires Founder Mode.`;
    void import("./auraUnifiedAudit").then(({ mirrorAuraUnifiedActionAsync }) =>
      mirrorAuraUnifiedActionAsync({
        source: "command_layer",
        channel: resolveAuditChannel(enrichedCtx.contextRef),
        kind: "deny",
        actionId: action.id,
        command: action.label,
        result: denied,
        ok: false,
        userId: identity.userId,
        userEmail: identity.email || enrichedCtx.actorEmail,
        metadata: { path: "runAuraAction" },
      })
    );
    return {
      reply: denied,
      actions: [],
      approvalsCreated: [],
      poweredBy: "AURA Trust Layer",
      identity: publicIdentitySummary(identity),
    };
  }

  let result: AuraActionResult;
  try {
    result = await action.run(args, enrichedCtx);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Action failed";
    result = { status: "error", summary: message };
  }

  const executed = toExecuted(action.id, action.label, {
    ...result,
    summary: redactConfidentialForIdentity(identity, result.summary),
  });
  const approvalsCreated = executed.approval ? [executed.approval] : [];

  await recordAuraTurn({ actorEmail: enrichedCtx.actorEmail, module: ctx.module ?? action.module, role: "user", content: `[button] ${action.label}` });
  await recordAuraTurn({ actorEmail: enrichedCtx.actorEmail, module: ctx.module ?? action.module, role: "assistant", content: executed.summary, action: executed });
  await logAuraIdentityAction({
    identity,
    action: `aura_action_${actionId}`,
    detail: executed.summary.slice(0, 400),
    metadata: { status: executed.status, kind: action.kind },
  });
  if (action.kind === "read" || action.kind === "prepare") {
    await recordAuraRecommendation({
      sessionUserId: identity.userId,
      sessionEmail: identity.email,
      summary: executed.summary,
      topic: action.id,
    });
  }
  if (approvalsCreated.length && founderApprovalAllowed({
    id: identity.userId,
    email: identity.email,
    role: identity.legacyRole,
    isFounder: identity.isFounder,
  }) && identity.userId && identity.email) {
    await recordFounderApproval({
      founderId: identity.userId,
      founderEmail: identity.email,
      founderRole: identity.legacyRole,
      summary: approvalsCreated.map((item) => item.label).join("; "),
    });
  }

  if (action.kind === "execute" || action.kind === "prepare") {
    void import("./auraUnifiedAudit").then(({ mirrorAuraUnifiedActionAsync }) =>
      mirrorAuraUnifiedActionAsync({
        source: "command_layer",
        channel: resolveAuditChannel(enrichedCtx.contextRef),
        kind: action.kind,
        actionId: action.id,
        command: action.label,
        result: executed.summary,
        ok: executed.status !== "error",
        userId: identity.userId,
        userEmail: identity.email || enrichedCtx.actorEmail,
        metadata: { path: "runAuraAction", status: executed.status },
      })
    );
  }

  return {
    reply: executed.summary,
    actions: [executed],
    navigation: executed.navigation,
    approvalsCreated,
    poweredBy: identity.founderMode ? "AURA Founder Mode" : "AURA Command Layer",
    enterpriseJobId:
      actionId === "enterprise_funding_scan" && result.data && typeof result.data === "object" && "jobId" in (result.data as object)
        ? String((result.data as { jobId: string }).jobId)
        : undefined,
    identity: publicIdentitySummary(identity),
  };
}

/** Run a free-form command through the hybrid dispatcher. */
export async function runAuraCommand(input: AuraCommandInput): Promise<AuraCommandResponse> {
  const { publicIdentitySummary } = await import("./auraFounderTrustEngine");
  const identity = resolveCommandIdentity(input);
  const command = input.command.trim();
  const ctx: AuraActionContext = {
    actorEmail: identity.email || input.actorEmail,
    module: input.module,
    contextRef: input.contextRef,
    identity,
  };

  if (!command) {
    return {
      reply: "What would you like me to do?",
      actions: [],
      approvalsCreated: [],
      poweredBy: "AURA",
      identity: publicIdentitySummary(identity),
    };
  }

  // A broad assessment is a report request, not authorization to diagnose code,
  // invoke operational integration tests, or prepare changes mentioned in its text.
  if (isReadinessAssessmentQuestion(command)) {
    if (!(identity.isFounder || identity.founderMode || identityAllowsModule(identity, "software_division"))) {
      return { reply: "HQ readiness evidence requires authorized Software Division access.", actions: [], approvalsCreated: [],
        poweredBy: "AURA Trust Layer", identity: publicIdentitySummary(identity) };
    }
    const { getLatestCertificationRun } = await import("./enterpriseReadinessCertificationEngine");
    let reply: string;
    try {
      reply = explainReadinessAssessment(await getLatestCertificationRun());
    } catch {
      reply = "The saved readiness checklist could not be read. Current readiness is UNVERIFIED. No operational probes or repairs were run. Open Enterprise Readiness to inspect the load error.";
    }
    return { reply, actions: [], approvalsCreated: [], poweredBy: "AURA Readiness Assessment",
      navigation: { path: "/hq/enterprise-readiness", label: "Open Enterprise Readiness" }, identity: publicIdentitySummary(identity) };
  }

  {
    const { dispatchFounderHqExecuteCommand } = await import("./auraHqExecuteDispatch");
    const dispatch = dispatchFounderHqExecuteCommand(command);
    if (dispatch) {
      const { logNotificationTestDispatch } = await import("./notificationTestCenterEngine");
      const logNotif = dispatch.family === "notification_test"
        ? (phase: "requested" | "authorized" | "executed" | "rejected" | "failed", detail?: string) =>
            logNotificationTestDispatch({
              phase,
              command,
              actorEmail: ctx.actorEmail,
              actionId: dispatch.actionId,
              detail,
            })
        : async () => undefined;
      await logNotif("requested");
      if (dispatch.outcome === "rejected") {
        const reply = dispatch.reply || "No send was executed.";
        await logNotif("rejected", reply);
        return {
          reply,
          actions: [{
            id: dispatch.actionId,
            label: dispatch.actionId.replace(/_/g, " "),
            status: "error",
            summary: reply,
          }],
          approvalsCreated: [],
          poweredBy: identity.founderMode ? "AURA Founder Mode" : "AURA Command Layer",
          identity: publicIdentitySummary(identity),
        };
      }
      if (dispatch.outcome === "execute" && (identity.founderMode || identity.isFounder)) {
        await logNotif("authorized");
      }
      const executed = await runAuraAction(dispatch.actionId, dispatch.args, ctx);
      if (dispatch.family === "notification_test") {
        const failed = executed.actions[0]?.status === "error";
        if (failed) {
          const phase = /Founder Mode required|confirm: true|not authorized/i.test(executed.reply)
            ? "rejected"
            : "failed";
          await logNotif(phase, executed.reply);
        } else if (dispatch.outcome === "execute") {
          await logNotif("executed", executed.reply);
        }
      }
      return executed;
    }
  }

  // Answer capability questions before keywords inside the question trigger an action.
  if (isMacEngineeringCapabilityQuestion(command)) {
    const reply = MAC_ENGINEERING_CAPABILITY_REPLY;
    await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "user", content: command });
    await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "assistant", content: reply });
    await logAuraIdentityAction({ identity, action: "aura_engineering_capabilities", detail: reply.slice(0, 240) });
    return { reply, actions: [], approvalsCreated: [], poweredBy: "AURA Engineering Capabilities", identity: publicIdentitySummary(identity) };
  }

  if (isAuraStageOneRecommendation(command)) {
    const reply = auraStageOneRecommendationText();
    await recordAuraRecommendation({
      sessionUserId: identity.userId,
      sessionEmail: identity.email,
      summary: reply,
      topic: "stage_one_priorities",
    });
    return {
      reply,
      actions: [],
      approvalsCreated: [],
      poweredBy: "AURA Recommendations",
      identity: publicIdentitySummary(identity),
    };
  }

  {
    const { isInboundMailQuestion, answerStoredInboundMailQuestion } = await import("./inboundBusinessMail");
    if (isInboundMailQuestion(command)) {
      const reply = await answerStoredInboundMailQuestion(command);
      return {
        reply,
        actions: [],
        approvalsCreated: [],
        poweredBy: "AURA Inbound Mail",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  {
    const { isOutboundDraftStatusQuestion, answerStoredOutboundDraftStatus } = await import("./inboundOutboundMail");
    if (isOutboundDraftStatusQuestion(command)) {
      const reply = await answerStoredOutboundDraftStatus();
      return {
        reply,
        actions: [],
        approvalsCreated: [],
        poweredBy: "AURA Outbound Draft Status",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  {
    const { isOriginalCompositionRequest, prepareStoredOriginalComposition } = await import("./outboundComposition");
    if (isOriginalCompositionRequest(command)) {
      const reply = await prepareStoredOriginalComposition(command);
      return {
        reply,
        actions: [],
        approvalsCreated: [],
        poweredBy: "AURA Original Email",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // Founder Executive Operations — plan compound requests, then execute (email/SMS/…).
  {
    const { tryRunExecutiveCommand } = await import("./auraExecutiveOperations");
    const exec = await tryRunExecutiveCommand(command, ctx);
    if (exec.handled) {
      const stepActions =
        exec.stepReports?.map((s) =>
          toExecuted(s.tool, s.tool.replace(/_/g, " "), {
            status: s.status === "PASS" ? "done" : s.status === "SKIP" ? "prepared" : "error",
            summary: `Step ${s.step} ${s.status}: ${s.summary}`,
            data: { ...((s.data as object) || {}), providerAccepted: s.providerAccepted, messageId: s.messageId },
          }),
        ) ?? [];
      const executed =
        stepActions.length > 0
          ? stepActions
          : [
              toExecuted(exec.op, String(exec.op).replace(/_/g, " "), {
                ...exec.result,
                summary: redactConfidentialForIdentity(identity, exec.result.summary),
              }),
            ];
      const approvalsCreated = executed.flatMap((a) => (a.approval ? [a.approval] : []));
      await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "user", content: command });
      await recordAuraTurn({
        actorEmail: ctx.actorEmail,
        module: ctx.module,
        role: "assistant",
        content: exec.result.summary,
        action: executed[executed.length - 1],
      });
      await logAuraIdentityAction({
        identity,
        action: `aura_exec_${exec.op}`,
        detail: exec.result.summary.slice(0, 400),
        metadata: {
          status: exec.result.status,
          steps: exec.stepReports?.length ?? 1,
          planIntent: exec.plan?.intent,
        },
      });
      return {
        reply: redactConfidentialForIdentity(identity, exec.result.summary),
        actions: executed,
        navigation: exec.result.navigation,
        approvalsCreated,
        poweredBy: "AURA Executive Operations",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // AURA Autonomous Operations — Chief of Staff loop (before readiness/EO5/SE).
  {
    const { wantsAutonomousOperations, runAutonomousOperationsCommand } = await import("./auraAutonomousOperations");
    if (wantsAutonomousOperations(command)) {
      const ao = await runAutonomousOperationsCommand({
        request: command,
        actorEmail: identity.email || input.actorEmail,
        founderMode: Boolean(identity.founderMode || identity.isFounder),
      });
      await logAuraIdentityAction({
        identity,
        action: "aura_autonomous_operations",
        detail: ao.speechSummary.slice(0, 240),
        metadata: { founderApprovalRequired: ao.founderApprovalRequired },
      });
      return {
        reply: ao.speechSummary,
        actions: [
          {
            id: "autonomous_operations",
            label: "AURA Autonomous Operations",
            status: ao.founderApprovalRequired ? "pending_approval" : "done",
            summary: ao.speechSummary,
            data: ao,
            navigation: { path: "/hq/founder-workspace", label: "Open Founder Workspace" },
            approval: ao.founderApprovalRequired
              ? { path: "/hq/founder-workspace", label: "Founder Mode required" }
              : undefined,
          },
        ],
        approvalsCreated: ao.founderApprovalRequired
          ? [{ path: "/hq/founder-workspace", label: "Founder Mode required" }]
          : [],
        poweredBy: "AURA Autonomous Operations",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // Enterprise Readiness Certification — live production validation (before SE/LLM).
  {
    const { wantsEnterpriseReadinessCertification, runEnterpriseReadinessCommand } = await import(
      "./enterpriseReadinessCertificationEngine"
    );
    if (wantsEnterpriseReadinessCertification(command)) {
      const erc = await runEnterpriseReadinessCommand({
        request: command,
        actorEmail: identity.email || input.actorEmail,
        founderMode: Boolean(identity.founderMode || identity.isFounder),
      });
      await logAuraIdentityAction({
        identity,
        action: "aura_enterprise_readiness",
        detail: erc.speechSummary.slice(0, 240),
        metadata: {
          certified: erc.run?.certified ?? erc.dashboard?.certified,
          overallReadiness: erc.run?.overallReadiness ?? erc.dashboard?.overallReadiness,
        },
      });
      return {
        reply: erc.speechSummary,
        actions: [
          {
            id: "enterprise_readiness_certification",
            label: "Enterprise Readiness Certification",
            status: erc.founderApprovalRequired ? "pending_approval" : "done",
            summary: erc.speechSummary,
            data: erc,
            navigation: { path: "/hq/enterprise-readiness", label: "Open Enterprise Readiness" },
            approval: erc.founderApprovalRequired
              ? { path: "/hq/enterprise-readiness", label: "Founder Mode required" }
              : undefined,
          },
        ],
        approvalsCreated: erc.founderApprovalRequired
          ? [{ path: "/hq/enterprise-readiness", label: "Founder Mode required" }]
          : [],
        poweredBy: "Enterprise Readiness Certification",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // AURA Enterprise Operations 5.0 — multi-department orchestration (before SE/LLM).
  {
    const { wantsEnterpriseOperations5, runEnterpriseOperations5 } = await import("./auraEnterpriseOs5");
    if (wantsEnterpriseOperations5(command)) {
      const eo = await runEnterpriseOperations5({
        request: command,
        actorEmail: identity.email || input.actorEmail,
        founderMode: Boolean(identity.founderMode || identity.isFounder),
        channel: "hq_web",
      });
      await logAuraIdentityAction({
        identity,
        action: "aura_enterprise_ops_5",
        detail: eo.speechSummary.slice(0, 240),
        metadata: { founderApprovalRequired: eo.founderApprovalRequired, eoVersion: eo.eoVersion },
      });
      return {
        reply: eo.speechSummary,
        actions: [
          {
            id: "enterprise_operations_5",
            label: "Enterprise Operations 5.0",
            status: eo.founderApprovalRequired ? "pending_approval" : "done",
            summary: eo.speechSummary,
            data: eo,
            navigation: { path: "/hq/enterprise-ops", label: "Open Enterprise Operations 5.0" },
            approval: eo.founderApprovalRequired
              ? { path: "/hq/enterprise-ops", label: "Founder approval required" }
              : undefined,
          },
        ],
        approvalsCreated: eo.founderApprovalRequired
          ? [{ path: "/hq/enterprise-ops", label: "Founder approval required" }]
          : [],
        poweredBy: "AURA Enterprise Operations 5.0",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // AURA Software Engineering Engine — diagnose/fix/test/PR (short-circuit before LLM).
  {
    const { wantsSoftwareEngineeringCommand, handleSoftwareEngineeringCommand } = await import(
      "./auraSoftwareEngineeringEngine"
    );
    if (wantsSoftwareEngineeringCommand(command)) {
      const se = await handleSoftwareEngineeringCommand({
        command,
        actorEmail: identity.email || input.actorEmail,
        founderMode: Boolean(identity.founderMode || identity.isFounder),
        isFounder: Boolean(identity.isFounder || identity.founderMode),
      });
      await logAuraIdentityAction({
        identity,
        action: "aura_software_engineering",
        detail: se.reply.slice(0, 240),
        metadata: { action: se.action, approvalRequired: se.approvalRequired },
      });
      return {
        reply: se.reply,
        actions: [
          {
            id: se.action,
            label: "Software Engineering",
            status: se.action === "blocked" || se.action === "denied" ? "error" : se.approvalRequired ? "pending_approval" : "done",
            summary: se.reply,
            data: se.data,
            navigation: { path: "/hq/software-engineering", label: "Open Software Engineering" },
            approval: se.approvalRequired
              ? { path: "/hq/software-engineering", label: "Founder approval required" }
              : undefined,
          },
        ],
        approvalsCreated: se.approvalRequired
          ? [{ path: "/hq/software-engineering", label: "Founder approval required" }]
          : [],
        poweredBy: "AURA Software Engineering",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // Founder Technical Command Mode — live ops intelligence (short-circuit before LLM).
  {
    const { wantsTechnicalCommand, handleTechnicalCommand } = await import("./auraTechnicalCommandEngine");
    if (wantsTechnicalCommand(command)) {
      const tech = await handleTechnicalCommand({
        command,
        channel: "hq_web",
        actorEmail: identity.email || input.actorEmail,
        founderMode: Boolean(identity.founderMode || identity.isFounder),
        founderApproved: Boolean(input.contextRef?.founderApproved),
      });
      await logAuraIdentityAction({
        identity,
        action: "aura_technical_command",
        detail: tech.reply.slice(0, 240),
        metadata: { action: tech.action, ticketId: tech.ticketId, blocked: tech.blocked },
      });
      return {
        reply: tech.reply,
        actions: [
          {
            id: tech.action,
            label: "Technical Command",
            status: tech.blocked ? "error" : tech.ticketId ? "prepared" : "done",
            summary: tech.reply,
            data: { briefing: tech.briefing, ticketId: tech.ticketId, findings: tech.findings },
          },
        ],
        approvalsCreated: tech.requiresFounderApproval
          ? [{ path: "/hq/aura", label: "Founder approval required" }]
          : [],
        poweredBy: "AURA Technical Command",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // AURA Enterprise Brain 2.0 — unified Founder operating intelligence (delegates to specialists).
  {
    const { wantsEnterpriseBrain, runEnterpriseBrain } = await import("./auraEnterpriseBrain");
    const { wantsMultiAgentOrchestration } = await import("./auraExecutiveAgentOrchestrator");
    if (wantsEnterpriseBrain(command) || wantsMultiAgentOrchestration(command)) {
      const brain = await runEnterpriseBrain({
        request: command,
        channel: "hq_web",
        actorEmail: identity.email || input.actorEmail,
        founderMode: Boolean(identity.founderMode || identity.isFounder),
      });
      await logAuraIdentityAction({
        identity,
        action: "aura_enterprise_brain",
        detail: brain.speechSummary.slice(0, 240),
        metadata: {
          intent: brain.intent,
          orchestrationId: brain.orchestrationId,
          agentsDelegated: brain.agentsDelegated,
        },
      });
      return {
        reply: brain.unifiedBriefing,
        actions: [
          {
            id: "enterprise_brain",
            label: "Enterprise Brain 2.0",
            status: "done",
            summary: brain.speechSummary,
            data: brain,
          },
        ],
        approvalsCreated: brain.founderApprovalRequired
          ? [{ path: "/hq/workflows", label: "Founder approval required for execution" }]
          : [],
        poweredBy: "AURA Enterprise Brain 2.0",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // Founder Decision Support / Organizational Memory — live cross-module intelligence.
  if (identity.founderMode || identity.isFounder) {
    const { wantsDecisionSupport, answerDecisionSupportQuestion } = await import("./auraDecisionSupport");
    if (wantsDecisionSupport(command)) {
      const decision = await answerDecisionSupportQuestion(command);
      await logAuraIdentityAction({
        identity,
        action: "aura_decision_support",
        detail: decision.recommendedAction.slice(0, 240),
      });
      return {
        reply: decision.speechSummary,
        actions: [
          {
            id: "decision_support_ask",
            label: "Decision Support",
            status: "done",
            summary: decision.speechSummary,
            data: decision,
          },
        ],
        approvalsCreated: decision.founderApprovalRequired
          ? [{ path: "/hq/workflows", label: "Founder approval required" }]
          : [],
        poweredBy: "AURA Decision Support",
        identity: publicIdentitySummary(identity),
      };
    }
    if (/\b(organizational memory|knowledge base|what do we know|mission and vision)\b/i.test(command)) {
      const { retrieveOrganizationalMemory } = await import("./auraOrganizationalMemory");
      const memory = await retrieveOrganizationalMemory(command);
      return {
        reply: memory.speechSummary,
        actions: [
          {
            id: "org_memory_lookup",
            label: "Organizational Memory",
            status: "done",
            summary: memory.speechSummary,
            data: memory,
          },
        ],
        approvalsCreated: [],
        poweredBy: "AURA Organizational Memory",
        identity: publicIdentitySummary(identity),
      };
    }
  }

  // Role gate: enterprise grant director & confidential workflows require Founder Mode or grants module.
  const isEnterpriseIntent =
    /enterprise mode|executive funding|scan all program|founder approval|populate.*pipeline|whole ifcdc.*grant/i.test(command);

  if (isEnterpriseIntent && !identity.founderMode && !identityAllowsModule(identity, "grants")) {
    const denied =
      "Enterprise funding commands require Founder Mode or Grant Manager access. Sign in with an authorized HQ account.";
    await logAuraIdentityAction({ identity, action: "aura_command_denied", detail: denied });
    return {
      reply: denied,
      actions: [],
      approvalsCreated: [],
      poweredBy: "AURA Trust Layer",
      identity: publicIdentitySummary(identity),
    };
  }

  // NJ / Detroit Grant Center desk — before org-wide enterprise scan so regional work stays on the shared store.
  try {
    const { isGrantCenterExecutiveDeskQuery, initiativeFromAuraContext, runGrantCenterExecutiveDesk, formatExecutiveDeskSummary } = await import(
      "./auraGrantCenterExecutiveEngine"
    );
    if (isGrantCenterExecutiveDeskQuery(command) && (identity.founderMode || identityAllowsModule(identity, "grants"))) {
      const blob = [command, ctx.module, JSON.stringify(ctx.contextRef ?? {})].join(" ");
      const prepareBudgets = /\bbudget\b/.test(command.toLowerCase());
      const prepareDrafts = /\b(draft|proposal)\b/.test(command.toLowerCase()) && !/\bsubmit\b/.test(command.toLowerCase());
      const desk = await runGrantCenterExecutiveDesk({
        initiative: initiativeFromAuraContext(blob),
        persistToGrantCenter: true,
        prepareBudgets,
        prepareDrafts,
        actorEmail: ctx.actorEmail,
        actor: { email: identity.email, role: identity.legacyRole, isFounder: identity.isFounder },
      });
      const reply = formatExecutiveDeskSummary(desk);
      const executed: AuraExecutedAction = {
        id: "run_grant_center_executive_desk",
        label: "Grant Center Funding Desk",
        status: "prepared",
        summary: reply,
        data: desk,
        navigation: { path: "/hq/grants?tab=discover", label: "Open Grant Center" },
        approval: { path: "/hq/workflows", label: "Review in Workflow Automation" },
      };
      await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "user", content: command });
      await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "assistant", content: reply, action: executed });
      await logAuraIdentityAction({
        identity,
        action: "aura_grant_center_executive_desk",
        detail: reply.slice(0, 400),
        metadata: { initiative: desk.initiative, persist: desk.persist },
      });
      return {
        reply,
        actions: [executed],
        navigation: executed.navigation,
        approvalsCreated: executed.approval ? [executed.approval] : [],
        poweredBy: identity.founderMode ? "AURA Founder Mode" : "AURA Grant Center Desk",
        identity: publicIdentitySummary(identity),
      };
    }
  } catch (err) {
    console.warn("[aura] grant center desk fast-path failed:", err instanceof Error ? err.message : err);
  }

  // Enterprise grants mode — acknowledge immediately and run as background job (no request timeout).
  try {
    const { isEnterpriseFundingQuery, startEnterpriseFundingScanJob, formatEnterpriseJobAck } = await import(
      "./grantEnterpriseDirectorEngine"
    );
    const q = command.toLowerCase();
    const enterpriseHits =
      isEnterpriseFundingQuery(command)
      || (/whole ifcdc|entire organization|all program|every program|org.?wide/.test(q)
        && /grant|funding|report|scan|evaluate|pipeline|draft/.test(q))
      || /draft.*grant|prepare.*application|populate.*pipeline/.test(q);

    if (enterpriseHits && (identity.founderMode || identityAllowsModule(identity, "grants"))) {
      const prepareDrafts =
        /draft|proposal|prepare|populate|enterprise|director|complete/.test(q);
      const started = await startEnterpriseFundingScanJob({
        actorEmail: ctx.actorEmail,
        syncFeeds: true,
        populatePipeline: true,
        prepareDrafts,
      });
      const reply = formatEnterpriseJobAck(started.jobId, prepareDrafts);
      const executed: AuraExecutedAction = {
        id: "enterprise_funding_scan",
        label: "Enterprise Funding Scan",
        status: "prepared",
        summary: reply,
        data: { jobId: started.jobId, status: started.status, prepareDrafts },
        navigation: {
          path: `/hq/grants?tab=pipeline&enterpriseJob=${started.jobId}`,
          label: "Track Enterprise Scan",
        },
        approval: { path: "/hq/workflows", label: "Review in Workflow Automation" },
      };
      await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "user", content: command });
      await recordAuraTurn({
        actorEmail: ctx.actorEmail,
        module: ctx.module,
        role: "assistant",
        content: reply,
        action: executed,
      });
      await logAuraIdentityAction({
        identity,
        action: "aura_enterprise_scan_started",
        detail: `job ${started.jobId}`,
        metadata: { prepareDrafts },
      });
      return {
        reply,
        actions: [executed],
        navigation: executed.navigation,
        approvalsCreated: executed.approval ? [executed.approval] : [],
        poweredBy: identity.founderMode ? "AURA Founder Mode" : "AURA Enterprise Grants Director",
        enterpriseJobId: started.jobId,
        identity: publicIdentitySummary(identity),
      };
    }
  } catch (err) {
    console.warn("[aura] enterprise fast-path failed:", err instanceof Error ? err.message : err);
  }

  // 1. Deterministic navigation fast-path (only explicit "open/go to X").
  const nav = parseNavigationIntent(command);
  if (nav && nav.confidence === "high") {
    const executed: AuraExecutedAction = {
      id: "navigate",
      label: "Navigate",
      status: "done",
      summary: `Opening ${nav.label}.`,
      navigation: { path: nav.path, label: nav.label },
    };
    await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "user", content: command });
    await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "assistant", content: executed.summary, action: executed });
    await logAuraIdentityAction({ identity, action: "aura_navigate", detail: nav.path });
    return {
      reply: executed.summary,
      actions: [executed],
      navigation: executed.navigation,
      approvalsCreated: [],
      poweredBy: identity.founderMode ? "AURA Founder Mode" : "AURA Command Layer",
      identity: publicIdentitySummary(identity),
    };
  }

  // 2. LLM function-calling over the action registry.
  const [orgContext, memoryContext] = await Promise.all([
    buildAuraExecutiveContext(),
    buildAuraMemoryContext(ctx.actorEmail),
  ]);

  const blockedVerb = detectBlockedIntent(command);
  const guidance = blockedVerb
    ? `\nNOTE: The command may ask to ${blockedVerb}. That is high-impact. Use prepare_for_approval or queue_grant_submission to stage it — do not claim it was finalized.`
    : identity.founderMode || identity.isFounder
      ? `\nFounder Mode is ACTIVE. Execute matching tools immediately for email, SMS, calls, calendar, documents, notifications, and diagnostics.`
      : "";
  const moduleHint = ctx.module
    ? `\nThe user is currently in the "${ctx.module}" module.`
    : "";
  const contextRefHint = ctx.contextRef && Object.keys(ctx.contextRef).length
    ? `\nContext references available: ${JSON.stringify(ctx.contextRef)}`
    : "";

  const { preferHqExecuteTools, rewriteHqExecuteToolCall } = await import("./auraHqExecuteDispatch");
  const tools = preferHqExecuteTools(auraToolDefinitions().filter((t) => {
    const action = getAuraAction(t.function.name);
    if (!action) return false;
    if (
      isAuraConsequentialAction(action.id)
      && !founderApprovalAllowed({
        id: identity.userId,
        email: identity.email,
        role: identity.legacyRole,
        isFounder: identity.isFounder,
      })
    ) return false;
    if (action.kind === "execute" && !identity.founderMode && !identity.isFounder) return false;
    return true;
  }), command);

  const systemContent = [
    AURA_COMMAND_SYSTEM,
    buildAuraIdentitySystemBlock(identity),
    guidance,
    moduleHint,
    contextRefHint,
    memoryContext ? `\n${memoryContext}` : "",
    `\n\nLive IFCDC context:\n${orgContext}`,
  ].join("");

  await recordAuraTurn({ actorEmail: ctx.actorEmail, module: ctx.module, role: "user", content: command });

  try {
    const { result } = await withOpenAiCredentialFallback(async (_creds, client) => {
      return client.chat.completions.create({
        model: MODEL,
        temperature: 0.4,
        max_tokens: 1500,
        messages: [
          { role: "system", content: systemContent },
          { role: "user", content: command },
        ],
        tools,
        tool_choice: "auto",
      });
    });

    const message = result.choices[0]?.message;
    const toolCalls = message?.tool_calls ?? [];
    const executed: AuraExecutedAction[] = [];
    const approvalsCreated: Array<{ path: string; label: string }> = [];
    let navigation: { path: string; label: string } | undefined;

    for (const call of toolCalls) {
      if (call.type !== "function") continue;
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }
      const rewritten = rewriteHqExecuteToolCall(command, call.function.name, parsedArgs);
      const action = getAuraAction(rewritten.actionId);
      if (!action) continue;
      if (!identity.founderMode && action.module !== "global" && !identityAllowsModule(identity, action.module)) {
        executed.push({
          id: action.id,
          label: action.label,
          status: "error",
          summary: `Denied: ${identity.enterpriseRoleLabel} cannot run ${action.label}.`,
        });
        continue;
      }
      if (
        action.kind === "execute"
        && isAuraConsequentialAction(action.id)
        && !founderApprovalAllowed({
          id: identity.userId,
          email: identity.email,
          role: identity.legacyRole,
          isFounder: identity.isFounder,
        })
      ) {
        executed.push({
          id: action.id,
          label: action.label,
          status: "error",
          summary: `Denied: Aura cannot execute ${action.label}. Founder authorization is required.`,
        });
        continue;
      }
      if (action.kind === "execute" && !identity.founderMode && !identity.isFounder) {
        executed.push({
          id: action.id,
          label: action.label,
          status: "error",
          summary: `Denied: ${action.label} requires Founder Mode.`,
        });
        void import("./auraUnifiedAudit").then(({ mirrorAuraUnifiedActionAsync }) =>
          mirrorAuraUnifiedActionAsync({
            source: "command_layer",
            channel: resolveAuditChannel(ctx.contextRef),
            kind: "deny",
            actionId: action.id,
            command: action.label,
            result: `Denied: ${action.label} requires Founder Mode.`,
            ok: false,
            userId: identity.userId,
            userEmail: identity.email || ctx.actorEmail,
            metadata: { path: "runAuraCommand.tools" },
          })
        );
        continue;
      }
      const args = rewritten.args;
      let r: AuraActionResult;
      try {
        r = await action.run(args, ctx);
      } catch (err) {
        r = { status: "error", summary: err instanceof Error ? err.message : "Action failed" };
      }
      const ex = toExecuted(action.id, action.label, {
        ...r,
        summary: redactConfidentialForIdentity(identity, r.summary),
      });
      executed.push(ex);
      if (ex.navigation && !navigation) navigation = ex.navigation;
      if (ex.approval) approvalsCreated.push(ex.approval);
      if (action.kind === "execute" || action.kind === "prepare") {
        void import("./auraUnifiedAudit").then(({ mirrorAuraUnifiedActionAsync }) =>
          mirrorAuraUnifiedActionAsync({
            source: "command_layer",
            channel: resolveAuditChannel(ctx.contextRef),
            kind: action.kind,
            actionId: action.id,
            command: action.label,
            result: ex.summary,
            ok: ex.status !== "error",
            userId: identity.userId,
            userEmail: identity.email || ctx.actorEmail,
            metadata: { path: "runAuraCommand.tools", status: ex.status },
          })
        );
      }
    }

    // The first model response precedes execution and has not seen the results.
    // Compose a final answer from evidence, without exposing tools a second time.
    let reply = executed.length
      ? await answerWithToolEvidence(command, executed, async (messages) => {
          const { result: finalResult } = await withOpenAiCredentialFallback(async (_creds, client) =>
            client.chat.completions.create({ model: MODEL, temperature: 0.2, max_tokens: 1000, messages })
          );
          return finalResult.choices[0]?.message?.content;
        })
      : message?.content?.trim() ?? "";
    if (!reply) {
      reply = executed.length
        ? executed.map((e) => e.summary).join("\n\n")
        : "I could not determine an action for that. Try rephrasing, or use a specific AURA button.";
    }
    reply = redactConfidentialForIdentity(identity, reply);

    await recordAuraTurn({
      actorEmail: ctx.actorEmail,
      module: ctx.module,
      role: "assistant",
      content: reply,
      action: executed.length ? executed : undefined,
    });
    await logAuraIdentityAction({
      identity,
      action: "aura_command",
      detail: command.slice(0, 240),
      metadata: { actions: executed.map((e) => e.id), founderMode: identity.founderMode },
    });

    return {
      reply,
      actions: executed,
      navigation,
      approvalsCreated,
      poweredBy: identity.founderMode ? "AURA Founder Mode" : "AURA Command Layer",
      identity: publicIdentitySummary(identity),
    };
  } catch (err) {
    const message = formatOpenAiAuthError(err, resolveOpenAiCredentials());
    console.error("[aura-command] failed:", message);
    throw new Error(message);
  }
}

/** Catalog of registered actions (for UI + diagnostics). */
export function listAuraActions() {
  return AURA_ACTIONS.map(({ id, label, module, kind, description }) => ({ id, label, module, kind, description }));
}
