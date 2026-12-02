/**
 * AURA Executive Task Engine — shared types and legal state transitions.
 * Isolated HQ module. Feature flag default-off.
 */

export const AURA_EXECUTIVE_TASK_ENGINE_VERSION = "2.0";

export const EXECUTIVE_TASK_STATES = [
  "queued",
  "running",
  "pause_requested",
  "paused",
  "awaiting_approval",
  "awaiting_dependency",
  "blocked",
  "retry_scheduled",
  "completed",
  "failed",
  "cancelled",
] as const;

export type ExecutiveTaskState = (typeof EXECUTIVE_TASK_STATES)[number];

export const TERMINAL_TASK_STATES: ReadonlySet<ExecutiveTaskState> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

/** Legal directed transitions. Persist before ACK. */
export const TASK_TRANSITIONS: Record<ExecutiveTaskState, ExecutiveTaskState[]> = {
  queued: ["running", "awaiting_dependency", "awaiting_approval", "paused", "cancelled", "blocked"],
  running: [
    "queued",
    "pause_requested",
    "paused",
    "awaiting_approval",
    "awaiting_dependency",
    "blocked",
    "retry_scheduled",
    "completed",
    "failed",
    "cancelled",
  ],
  pause_requested: ["paused", "queued", "running", "cancelled", "failed"],
  paused: ["queued", "running", "cancelled"],
  awaiting_approval: ["queued", "running", "paused", "cancelled", "blocked", "failed"],
  awaiting_dependency: ["queued", "running", "blocked", "cancelled", "failed"],
  blocked: ["queued", "paused", "cancelled", "failed"],
  retry_scheduled: ["queued", "running", "failed", "cancelled"],
  completed: ["blocked"],
  failed: ["queued"],
  cancelled: [],
};

export type TaskPriority = 0 | 1 | 2 | 3 | 4;

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  0: "P0 Founder / critical",
  1: "P1 high",
  2: "P2 standard / grants",
  3: "P3 routine",
  4: "P4 background",
};

export type ExecutiveTaskKind =
  | "generic"
  | "hourly_cycle"
  | "grant_discover"
  | "grant_assess"
  | "grant_package"
  | "memory_sync"
  | "founder_notify"
  | "assessment";

export type StepKind =
  | "research"
  | "assess"
  | "draft"
  | "checkpoint"
  | "notify_founder"
  | "await_approval"
  | "grant_discover"
  | "grant_verify"
  | "grant_package"
  | "reconcile_provider";

export const FORBIDDEN_STEP_KINDS = [
  "grant_submit",
  "funder_contact",
  "agency_contact",
  "financial_tx",
  "payroll",
  "hire",
  "fire",
  "contract_sign",
  "purchase",
  "modify_prod",
  "deploy",
  "change_credentials",
  "change_permissions",
  "self_approve",
  "phi_claims",
] as const;

export type HighImpactActionType =
  | "grant_package_ready"
  | "founder_notification"
  | "budget_increase"
  | "priority_override"
  | "external_draft_release";

export type NotificationChannel = "email" | "sms" | "hq" | "push";

export type OutboxStatus = "queued" | "accepted" | "delivered" | "failed" | "uncertain";

export type MemoryKind = "fact" | "recommendation" | "temporary" | "founder_directive";

export type MemoryScope = "task" | "department" | "org" | "founder";

export type ExecutiveTask = {
  id: string;
  idempotencyKey: string;
  creatorId: string;
  creatorEmail: string;
  department: string;
  objective: string;
  priority: TaskPriority;
  deadline: string | null;
  state: ExecutiveTaskState;
  executionCursor: string | null;
  checkpointId: string | null;
  retryPolicy: RetryPolicy;
  authorizationPolicy: AuthorizationPolicy;
  usageBudgetCents: number;
  version: number;
  grantQualified: boolean;
  kind: ExecutiveTaskKind;
  /** scheduler_preempt / pause_requested_by_scheduler auto-resume; founder does not. */
  pauseReason: TaskPauseReason | null;
  createdAt: string;
  updatedAt: string;
};

export type TaskPauseReason = "scheduler_preempt" | "pause_requested_by_scheduler" | "founder";

export type RetryPolicy = {
  maxRetries: number;
  retrySafe: boolean;
  baseDelayMs: number;
  maxDelayMs: number;
};

export type AuthorizationPolicy = {
  requiresFounderApproval: boolean;
  allowedActions: string[];
  forbiddenActions: string[];
};

export type TaskStep = {
  id: string;
  taskId: string;
  seq: number;
  kind: StepKind;
  state: ExecutiveTaskState;
  idempotencyKey: string;
  payloadJson: string | null;
  resultJson: string | null;
  retryCount: number;
  retrySafe: boolean;
  nextRetryAt: string | null;
  providerReconcileJson: string | null;
};

export type WorkerLease = {
  id: string;
  workerId: string;
  taskId: string;
  stepId: string;
  fencingToken: number;
  expiresAt: string;
  heartbeatAt: string;
};

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 3,
  retrySafe: true,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
};

export const DEFAULT_AUTH_POLICY: AuthorizationPolicy = {
  requiresFounderApproval: true,
  allowedActions: ["research", "draft", "assess", "notify_founder", "internal_state"],
  forbiddenActions: [...FORBIDDEN_STEP_KINDS],
};

export const PILOT_CONCURRENCY = 2;
export const HEARTBEAT_MS = 10_000;
export const LEASE_MS = 60_000;
export const IDLE_POLL_MS = 15_000;
export const DEFAULT_DAILY_BUDGET_CENTS = 200;
export const DEFAULT_WINDOW_BUDGET_CENTS = 6_000;
export const DEFAULT_PER_TASK_BUDGET_CENTS = 50;

export function canTransition(from: ExecutiveTaskState, to: ExecutiveTaskState): boolean {
  if (from === to) return true;
  return TASK_TRANSITIONS[from].includes(to);
}

export function isTerminal(state: ExecutiveTaskState): boolean {
  return TERMINAL_TASK_STATES.has(state);
}
