import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  Shield,
  Sparkles,
  Wallet,
  XCircle,
} from "lucide-react";
import HQLayout from "../../layouts/HQLayout";
import { HqPanel } from "../../components/hq/HqPanel";
import { KpiCard } from "../../components/hq/KpiCard";
import { StatusBadge } from "../../components/hq/StatusBadge";
import { HqLoading } from "../../components/hq/HqLoading";
import { hqApiFetch, HqApiError } from "../../api/hqApiFetch";

type TaskRow = {
  id: string;
  objective: string;
  state: string;
  priority: number;
  department: string;
  grantQualified: boolean;
  version: number;
  kind: string;
  executionCursor: string | null;
  updatedAt: string;
};

type Snapshot = {
  enabled: boolean;
  productionReady: boolean;
  tasks: TaskRow[];
  approvals: Array<{ id: string; taskId: string; actionType: string; destination: string; payloadHash: string }>;
  budget: { policy: { dailyBudgetCents: number }; dailyUsedCents: number; windowUsedCents: number };
  grantAssessments: Array<{ title: string; deadline: string; eligibility: string; classification: string }>;
  grantCenter?: {
    source: string;
    database: string;
    tablePresent: boolean;
    queryError: string | null;
    rowCount: number;
    briefingPipeline: string;
  };
  workers: { leases: Array<{ workerId: string; heartbeatAt: string; expiresAt: string }>; running: number; queued: number };
  lastTick: { at: string; claimed: number } | null;
};

function errMsg(err: unknown): string {
  if (err instanceof HqApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Request failed.";
}

const AuraExecutiveTasksPage: React.FC = () => {
  const qc = useQueryClient();
  const [objective, setObjective] = useState("");
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const board = useQuery({
    queryKey: ["aura-executive-tasks"],
    queryFn: () => hqApiFetch<Snapshot>("/api/hq/aura/executive-tasks"),
    refetchInterval: 8_000,
  });
  const inspect = useQuery({
    queryKey: ["aura-executive-task", inspectId],
    queryFn: () => hqApiFetch<{ task: TaskRow; steps: unknown[]; events: unknown[] }>(
      `/api/hq/aura/executive-tasks/${inspectId}`
    ),
    enabled: Boolean(inspectId),
  });

  const mutate = useMutation({
    mutationFn: async (opts: { path: string; body?: unknown; method?: string }) =>
      hqApiFetch(`/api/hq/aura/executive-tasks${opts.path}`, {
        method: opts.method || "POST",
        headers: { "Content-Type": "application/json" },
        body: opts.body ? JSON.stringify(opts.body) : "{}",
      }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ["aura-executive-tasks"] });
    },
    onError: (e) => setError(errMsg(e)),
  });

  const data = board.data;
  const tasks = data?.tasks || [];
  const groups = useMemo(() => ({
    running: tasks.filter((t) => t.state === "running"),
    queued: tasks.filter((t) => t.state === "queued" || t.state === "retry_scheduled"),
    paused: tasks.filter((t) => t.state === "paused" || t.state === "pause_requested"),
    blocked: tasks.filter((t) => t.state === "blocked" || t.state === "awaiting_approval" || t.state === "awaiting_dependency"),
    completed: tasks.filter((t) => t.state === "completed"),
    failed: tasks.filter((t) => t.state === "failed" || t.state === "cancelled"),
  }), [tasks]);

  return (
    <HQLayout
      title="AURA Executive Tasks"
      subtitle="Durable assignments survive voice, call, and app disconnect — Founder review only, not production-ready"
      auraModule="aura"
    >
      <div className="hq-stack" style={{ gap: "1rem" }}>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <StatusBadge label={data?.enabled ? "Flag enabled" : "Flag disabled (default)"} variant={data?.enabled ? "gold" : "muted"} />
          <StatusBadge label="Not production-ready" variant="warning" />
          <StatusBadge label="Push Unsupported" variant="muted" />
          <Link to="/hq/aura" className="hq-btn hq-btn-ghost hq-btn-sm">AURA Chat</Link>
        </div>
        {error && <p className="hq-muted-text" role="alert"><AlertTriangle size={14} /> {error}</p>}
        {board.isLoading && <HqLoading label="Loading executive task board…" />}
        <div className="hq-kpi-grid">
          <KpiCard label="Running" value={String(groups.running.length)} />
          <KpiCard label="Queued" value={String(groups.queued.length)} />
          <KpiCard label="Approvals" value={String(data?.approvals?.length ?? 0)} />
          <KpiCard label="Daily spend (¢)" value={String(data?.budget?.dailyUsedCents ?? 0)} />
        </div>
        <HqPanel title="Worker heartbeat" subtitle="Server work is not cancelled when the phone or browser closes">
          {(data?.workers?.leases || []).length === 0 ? (
            <p className="hq-muted-text">No active leases. Idle poll 15s when the flag is on.</p>
          ) : (
            <ul className="hq-list">
              {data!.workers.leases.map((lease) => (
                <li key={lease.workerId + lease.heartbeatAt}>
                  {lease.workerId} · heartbeat {lease.heartbeatAt} · lease until {lease.expiresAt}
                </li>
              ))}
            </ul>
          )}
          <p className="hq-muted-text">Last tick: {data?.lastTick?.at || "none"}</p>
        </HqPanel>
        <HqPanel title="Create assignment" subtitle="Authenticated Founder only">
          <form
            className="hq-stack"
            onSubmit={(e) => {
              e.preventDefault();
              mutate.mutate({
                path: "",
                body: {
                  objective,
                  department: "executive",
                  priority: 2,
                  idempotencyKey: `ui:${objective}:${Date.now()}`,
                },
              });
              setObjective("");
            }}
          >
            <input
              className="hq-input"
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="Objective"
              style={{ fontSize: 16, minHeight: 44 }}
              required
            />
            <button type="submit" className="hq-btn hq-btn-primary" style={{ minHeight: 44 }} disabled={mutate.isPending}>
              <Sparkles size={14} /> Create
            </button>
          </form>
        </HqPanel>
        {(
          [
            ["Running", groups.running],
            ["Queued", groups.queued],
            ["Paused", groups.paused],
            ["Blocked / approvals", groups.blocked],
            ["Completed reports", groups.completed],
            ["Failed / cancelled", groups.failed],
          ] as const
        ).map(([label, rows]) => (
          <HqPanel key={label} title={label}>
            {rows.length === 0 ? <p className="hq-muted-text">None</p> : (
              <div className="hq-table-scroll">
                <table className="hq-table">
                  <thead>
                    <tr>
                      <th>P</th>
                      <th>Objective</th>
                      <th>State</th>
                      <th>Cursor</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((task) => (
                      <tr key={task.id}>
                        <td>P{task.priority}{task.grantQualified ? " G" : ""}</td>
                        <td>{task.objective}</td>
                        <td>{task.state}</td>
                        <td>{task.executionCursor || "—"}</td>
                        <td style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                          <button type="button" className="hq-btn hq-btn-ghost hq-btn-sm" style={{ minHeight: 44 }} onClick={() => setInspectId(task.id)}>Inspect</button>
                          <button type="button" className="hq-btn hq-btn-ghost hq-btn-sm" style={{ minHeight: 44 }} onClick={() => mutate.mutate({ path: `/${task.id}/pause` })}><Pause size={12} /></button>
                          <button type="button" className="hq-btn hq-btn-ghost hq-btn-sm" style={{ minHeight: 44 }} onClick={() => mutate.mutate({ path: `/${task.id}/resume` })}><Play size={12} /></button>
                          <button type="button" className="hq-btn hq-btn-ghost hq-btn-sm" style={{ minHeight: 44 }} onClick={() => mutate.mutate({ path: `/${task.id}/reprioritize`, body: { priority: Math.max(0, task.priority - 1), version: task.version } })}>Up</button>
                          <button type="button" className="hq-btn hq-btn-ghost hq-btn-sm" style={{ minHeight: 44 }} onClick={() => mutate.mutate({ path: `/${task.id}/cancel` })}><XCircle size={12} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HqPanel>
        ))}
        <HqPanel title="Founder approvals" subtitle="Bound to task + action + destination + payload hash">
          {(data?.approvals || []).length === 0 ? <p className="hq-muted-text">No pending approvals</p> : (
            <ul className="hq-list">
              {data!.approvals.map((a) => (
                <li key={a.id} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <Shield size={14} /> {a.actionType} → {a.destination}
                  <button type="button" className="hq-btn hq-btn-primary hq-btn-sm" style={{ minHeight: 44 }} onClick={() => mutate.mutate({ path: `/approvals/${a.id}/decide`, body: { decision: "approved" } })}>Approve</button>
                  <button type="button" className="hq-btn hq-btn-secondary hq-btn-sm" style={{ minHeight: 44 }} onClick={() => mutate.mutate({ path: `/approvals/${a.id}/decide`, body: { decision: "rejected" } })}>Reject</button>
                </li>
              ))}
            </ul>
          )}
        </HqPanel>
        <HqPanel title="Grant pipeline (read-only assess)" subtitle="Unknown stays Unknown · no auto submit · no SAM auto probe · same ifcdc.db as Grant Center">
          <p className="hq-muted-text">{data?.grantCenter?.briefingPipeline || "Executive briefing pipeline amounts are not verified Grant Center opportunity rows."}</p>
          {(data?.grantAssessments || []).length === 0 ? (
            <p className="hq-muted-text">
              {data?.grantCenter?.queryError
                ? `Grant Center query failed: ${data.grantCenter.queryError}`
                : data?.grantCenter?.tablePresent === false
                  ? "grant_opportunities table is not in this database."
                  : "No Grant Center rows in this database."}
            </p>
          ) : (
            <ul className="hq-list">
              {data!.grantAssessments.slice(0, 12).map((g) => (
                <li key={g.title + g.deadline}>{g.classification}: {g.title} · deadline {g.deadline} · eligibility {g.eligibility}</li>
              ))}
            </ul>
          )}
        </HqPanel>
        <HqPanel title="Consumption" subtitle="Configurable policy pending Founder — $2/day · $60/30d">
          <p>
            <Wallet size={14} /> Daily {data?.budget?.dailyUsedCents ?? 0}¢ / {data?.budget?.policy.dailyBudgetCents ?? 200}¢
            · 30-day {data?.budget?.windowUsedCents ?? 0}¢
          </p>
          <p className="hq-muted-text">Default executors record 0¢ (no live AI). Production ledger UNVERIFIED without Founder sign-in.</p>
        </HqPanel>
        <HqPanel title="Evidence" subtitle={inspectId || "Select inspect"}>
          {inspect.isLoading && <HqLoading label="Loading evidence…" />}
          {inspect.data && (
            <pre className="hq-code-block">{JSON.stringify(inspect.data, null, 2)}</pre>
          )}
        </HqPanel>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="hq-btn hq-btn-secondary" style={{ minHeight: 44 }} onClick={() => mutate.mutate({ path: "/recover" })}>
            <RefreshCw size={14} /> Recover
          </button>
          <button type="button" className="hq-btn hq-btn-secondary" style={{ minHeight: 44 }} onClick={() => board.refetch()}>
            <CheckCircle2 size={14} /> Refresh
          </button>
        </div>
      </div>
    </HQLayout>
  );
};

export default AuraExecutiveTasksPage;
