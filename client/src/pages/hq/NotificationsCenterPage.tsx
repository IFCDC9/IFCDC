import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, Shield, FileText, Monitor, AlertTriangle, Users, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import HQLayout from "../../layouts/HQLayout";
import { enterpriseApi, type EnterpriseNotification } from "../../api/enterpriseApi";
import { hqApi } from "../../api/hqApi";
import { AuraSpeechPlayControl } from "../../components/hq/aura/AuraSpeechPlayControl";
import { getActiveAuraSpeechJobId, isAuraSpeechNeedsGesture, playAuraVoiceJob, playPendingAuraSpeech, stopAuraSpeech } from "../../lib/auraSpeech";
import { phase9Api } from "../../api/phase9Api";
import { HqPanel } from "../../components/hq/HqPanel";
import { StatusBadge } from "../../components/hq/StatusBadge";
import { HqLoading } from "../../components/hq/HqLoading";
import { ActivityFeed } from "../../components/hq/ActivityFeed";
import { analyticsApi } from "../../api/analyticsApi";
import { formatDateTime } from "../../utils/safeFormat";
import { useAuth } from "../../auth/AuthContext";
import { isFounderRole } from "../../auth/founderSession";
import { HqApiError } from "../../api/hqApiFetch";

const TYPE_ICONS: Record<string, React.ElementType> = {
  compliance: Shield,
  grant: FileText,
  software: Monitor,
  alert: AlertTriangle,
  hr: Users,
  finance: Wallet,
  system: Bell,
};

function formatTime(ts: string): string {
  return formatDateTime(ts);
}

type TestChannel = "email" | "sms" | "in_app" | "push";

type TestCenter = {
  label: string;
  publicMark: string;
  serial: string;
  runnerIndependent: boolean;
  destinations: { email: string; sms: string | null; inApp: string; push: null };
  channels: Array<{ channel: TestChannel; supported: boolean; configured: boolean; configurationLabel?: string; provider: string; honestLabel: string }>;
  trademarkDeadline: {
    publicMark: string;
    serial: string;
    confirmedNoaDate: string;
    calculatedDue: string;
    storedDueAt: string | null;
    storedDueAtAuthority: string;
    noaVerificationMethod: string;
    noaVerificationLabel: string;
    dueMatchesCalculatedApril2027: boolean;
    alertWindows: number[];
    daysUntilDue: number | null;
    windowStatus: Array<{ windowDays: number; entered: boolean; label: string }>;
    note: string;
  };
  recent: Array<{
    id: string;
    channel: TestChannel;
    status: string;
    provider: string | null;
    providerMessageId: string | null;
    providerStatus: string | null;
    error: string | null;
    skippedReason: string | null;
    requestedAt: string;
    completedAt: string | null;
  }>;
};

type TestResult = { message: string; rejected?: boolean; center: TestCenter; deliveries: TestCenter["recent"] };

async function testCenterApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/hq/notifications${path}`, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new HqApiError(
      (data as { error?: string; message?: string }).error
        || (data as { message?: string }).message
        || "Notification test failed",
      response.status,
    );
  }
  return data as T;
}

const FounderNotificationTestCenter: React.FC = () => {
  const qc = useQueryClient();
  const [confirmAll, setConfirmAll] = useState(false);
  const [message, setMessage] = useState("");
  const query = useQuery({
    queryKey: ["hq-notification-test-center"],
    queryFn: () => testCenterApi<TestCenter>("/test-center"),
    retry: false,
  });

  const runChannel = useMutation({
    mutationFn: (channel: TestChannel) =>
      testCenterApi<TestResult>("/test", { method: "POST", body: JSON.stringify({ channel }) }),
    onSuccess: (data) => {
      setMessage(data.message);
      qc.setQueryData(["hq-notification-test-center"], data.center);
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Channel test failed"),
  });

  const refreshStatus = useMutation({
    mutationFn: (id: string) =>
      testCenterApi<TestResult>(`/test/${id}/refresh-status`, { method: "POST", body: JSON.stringify({}) }),
    onSuccess: (data) => {
      setMessage(data.message);
      qc.setQueryData(["hq-notification-test-center"], data.center);
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Status refresh failed"),
  });

  const runAll = useMutation({
    mutationFn: () =>
      testCenterApi<TestResult>("/test-all", {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      }),
    onSuccess: (data) => {
      setMessage(data.message);
      setConfirmAll(false);
      qc.setQueryData(["hq-notification-test-center"], data.center);
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Test all failed"),
  });

  if (query.error instanceof HqApiError && query.error.status === 403) {
    return (
      <HqPanel title="Founder Notification Test Center" subtitle="Founder-only" className="hq-mb-md">
        <p className="hq-muted-text">Staff cannot run notification tests.</p>
      </HqPanel>
    );
  }

  const d = query.data;
  const busy = runChannel.isPending || runAll.isPending || refreshStatus.isPending;

  return (
    <HqPanel
      title="Founder Notification Test Center"
      subtitle="TEST — IFCDC HQ · Postmark email, Twilio SMS, HQ in-app · independent of the engineering runner and TSDR"
      className="hq-mb-md"
    >
      {query.isLoading && <HqLoading message="Loading test center…" />}
      {d && (
        <>
          <p>
            {d.publicMark} serial {d.serial}. AURA tools <code>hq_notification_test</code> / <code>hq_notification_test_all</code> execute these HQ endpoints and return real statuses — not runner capability text.
          </p>
          <p className="hq-muted-text">{d.trademarkDeadline.note}</p>
          <ul>
            <li>Confirmed NOA (read-only): {d.trademarkDeadline.confirmedNoaDate} — {d.trademarkDeadline.noaVerificationLabel}</li>
            <li>Calculated due: {d.trademarkDeadline.calculatedDue} vs stored {d.trademarkDeadline.storedDueAt || "unverified"} ({d.trademarkDeadline.storedDueAtAuthority})</li>
            <li>April 13, 2027 match: {d.trademarkDeadline.dueMatchesCalculatedApril2027 ? "yes (calculated)" : "no / unverified"}</li>
            <li>Windows: {d.trademarkDeadline.windowStatus.map((w) => w.label).join("; ")}</li>
            <li>Days until calculated due: {d.trademarkDeadline.daysUntilDue ?? "unverified"}</li>
            <li>Founder destinations (masked): email {d.destinations.email}; SMS {d.destinations.sms || "unconfigured"}</li>
          </ul>
          <div className="hq-kpi-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
            {d.channels.map((ch) => (
              <div key={ch.channel} className="hq-kpi-card">
                <div className="hq-kpi-label">{ch.channel}</div>
                <StatusBadge
                  label={ch.configurationLabel || (ch.supported ? (ch.configured ? "Configured" : "Not Configured") : "Unsupported")}
                  variant={ch.supported ? (ch.configured ? "success" : "warning") : "muted"}
                />
                <p className="hq-muted-text">{ch.honestLabel}</p>
                <button
                  type="button"
                  className="hq-btn hq-btn-sm hq-btn-secondary"
                  disabled={busy}
                  onClick={() => runChannel.mutate(ch.channel)}
                >
                  Test {ch.channel}
                </button>
              </div>
            ))}
          </div>
          <label className="hq-muted-text" style={{ display: "flex", gap: 8, alignItems: "center", margin: "12px 0" }}>
            <input type="checkbox" checked={confirmAll} onChange={(e) => setConfirmAll(e.target.checked)} />
            I confirm Test All Notifications (Founder). Sends TEST — IFCDC HQ on every supported channel, subject to cooldown.
          </label>
          <button
            type="button"
            className="hq-btn hq-btn-primary"
            disabled={busy || !confirmAll}
            onClick={() => runAll.mutate()}
          >
            Test All Notifications
          </button>
          {message && <p className="hq-muted-text">{message}</p>}
          <h3 className="hq-section-title">Recent test results</h3>
          <ul className="hq-activity-list">
            {d.recent.map((row) => (
              <li key={row.id} className="hq-activity-item">
                <div className="hq-activity-content">
                  <div className="hq-activity-title">{row.channel} — {row.status}</div>
                  <div className="hq-activity-detail">
                    {row.provider || "none"}
                    {row.providerMessageId ? ` · id ${row.providerMessageId}` : ""}
                    {row.providerStatus ? ` · provider ${row.providerStatus}` : ""}
                    {row.skippedReason ? ` · skipped ${row.skippedReason}` : ""}
                    {row.error ? ` · ${row.error}` : ""}
                    {" · "}
                    {formatTime(row.requestedAt)}
                    {" · "}
                    <button
                      type="button"
                      className="hq-btn hq-btn-sm hq-btn-secondary"
                      disabled={busy}
                      onClick={() => refreshStatus.mutate(row.id)}
                    >
                      Refresh status
                    </button>
                  </div>
                </div>
              </li>
            ))}
            {!d.recent.length && <li className="hq-muted-text">No notification tests recorded yet.</li>}
          </ul>
        </>
      )}
    </HqPanel>
  );
};

const NotificationsCenterPage: React.FC = () => {
  const { user } = useAuth();
  const founder = isFounderRole(user?.role) || user?.enterpriseRole === "founder";
  const [filter, setFilter] = useState<"all" | "unread" | "high">("all");
  const [speechNeedsPlay, setSpeechNeedsPlay] = useState(false);
  const [speechBusy, setSpeechBusy] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const qc = useQueryClient();

  const notifs = useQuery({ queryKey: ["enterprise-notifications"], queryFn: enterpriseApi.notifications, refetchInterval: 30_000 });
  const voiceStatus = useQuery({
    queryKey: ["hq-aura-voicebox-status"],
    queryFn: hqApi.auraVoiceboxStatus,
    enabled: founder,
    retry: false,
  });
  const voicePilotEnabled = Boolean(founder && voiceStatus.data?.enabled);
  const priorityQueue = useQuery({ queryKey: ["phase9-notifications"], queryFn: phase9Api.notifications, refetchInterval: 30_000 });
  const activity = useQuery({ queryKey: ["analytics-activity-notif"], queryFn: () => analyticsApi.activity(12) });

  const markRead = useMutation({
    mutationFn: (id: string) => phase9Api.markRead(id).catch(() => enterpriseApi.markRead(id)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["enterprise-notifications"] });
      qc.invalidateQueries({ queryKey: ["phase9-notifications"] });
    },
  });

  const legacyItems = notifs.data?.notifications ?? [];
  const queueItems = priorityQueue.data?.notifications ?? [];
  const items = queueItems.length > 0 ? queueItems : legacyItems;
  const executiveQueue = priorityQueue.data?.executiveQueue ?? [];
  const filtered = items.filter((n) => {
    if (filter === "unread") return !n.read;
    if (filter === "high") return n.priority === "high";
    return true;
  });

  return (
    <HQLayout
      title="Enterprise Notifications"
      subtitle="Organization-wide alerts, compliance reminders, and system events"
    >
      <div className="hq-kpi-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
        <div className="hq-kpi-card">
          <div className="hq-kpi-label">Unread</div>
          <div className="hq-kpi-value warning">{notifs.data?.unreadCount ?? 0}</div>
        </div>
        <div className="hq-kpi-card">
          <div className="hq-kpi-label">Total Alerts</div>
          <div className="hq-kpi-value">{items.length}</div>
        </div>
        <div className="hq-kpi-card">
          <div className="hq-kpi-label">High Priority</div>
          <div className="hq-kpi-value">{priorityQueue.data?.highPriorityCount ?? items.filter((n) => n.priority === "high").length}</div>
        </div>
      </div>

      {founder && <FounderNotificationTestCenter />}

      {executiveQueue.length > 0 && (
        <HqPanel title="Executive Priority Queue" subtitle="Alerts requiring founder or executive attention" className="hq-mb-md">
          <ul className="hq-activity-list">
            {(executiveQueue as { title: string; message: string; priority: string }[]).slice(0, 5).map((e, i) => (
              <li key={i} className="hq-activity-item">
                <AlertTriangle size={14} style={{ color: "var(--hq-gold)" }} />
                <div className="hq-activity-content">
                  <div className="hq-activity-title">{e.title}</div>
                  <div className="hq-activity-detail">{e.message}</div>
                </div>
                <StatusBadge label={e.priority} variant="danger" />
              </li>
            ))}
          </ul>
        </HqPanel>
      )}

      <div className="hq-tabs">
        {(["all", "unread", "high"] as const).map((f) => (
          <button key={f} type="button" className={`hq-tab ${filter === f ? "active" : ""}`} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : f === "unread" ? "Unread" : "High Priority"}
          </button>
        ))}
        <AuraSpeechPlayControl
          visible={speechNeedsPlay}
          onPlay={() => {
            void playPendingAuraSpeech()
              .then(() => {
                setSpeechNeedsPlay(false);
                setSpeechError(null);
              })
              .catch((err) => setSpeechError(err instanceof Error ? err.message : "Voice playback failed"));
          }}
          stopVisible={speechBusy}
          onStop={() => {
            const jobId = getActiveAuraSpeechJobId();
            stopAuraSpeech();
            setSpeechNeedsPlay(false);
            setSpeechBusy(false);
            if (jobId) void hqApi.auraVoiceboxCancel(jobId).catch(() => undefined);
          }}
        />
      </div>
      {speechError && <p style={{ color: "var(--hq-danger)", fontSize: "0.82rem" }}>{speechError}</p>}

      <div className="hq-grid-main-side">
        <div>
          {notifs.isLoading && <HqLoading message="Loading notifications…" />}
          {!notifs.isLoading && filtered.length === 0 && (
            <div className="hq-empty">No notifications in this view. Organization alerts will appear here in real time.</div>
          )}
          <ul className="hq-notif-list">
            {filtered.map((n: EnterpriseNotification) => {
              const Icon = TYPE_ICONS[n.type] ?? Bell;
              return (
                <li key={n.id} className={`hq-notif-item ${n.read ? "read" : "unread"} ${n.priority === "high" ? "priority-high" : ""}`}>
                  <div className="hq-notif-icon"><Icon size={18} /></div>
                  <div className="hq-notif-content">
                    <div className="hq-notif-title-row">
                      <span className="hq-notif-title">{n.title}</span>
                      {!n.read && <StatusBadge label="New" variant="gold" />}
                      {n.priority === "high" && <StatusBadge label="High" variant="danger" />}
                    </div>
                    <p className="hq-notif-message">{n.message}</p>
                    <div className="hq-notif-meta">
                      <span>{formatTime(n.timestamp)}</span>
                      {n.path && <Link to={n.path} className="hq-entity-link">View in module →</Link>}
                      {!n.read && (
                        <button type="button" className="hq-btn hq-btn-sm hq-btn-secondary" onClick={() => markRead.mutate(n.id)}>
                          Mark read
                        </button>
                      )}
                      {voicePilotEnabled && (
                        <button
                          type="button"
                          className="hq-btn hq-btn-sm hq-btn-ghost"
                          disabled={speechBusy}
                          onClick={() => {
                            if (speechBusy) return;
                            setSpeechBusy(true);
                            setSpeechError(null);
                            void hqApi.auraVoiceboxNotificationPlayback(n.title, n.message)
                              .then((playback) => playAuraVoiceJob(playback))
                              .then(() => setSpeechNeedsPlay(false))
                              .catch((err) => {
                                if (isAuraSpeechNeedsGesture(err)) {
                                  setSpeechNeedsPlay(true);
                                  setSpeechError("AURA speech is ready. Press Play to hear it.");
                                  return;
                                }
                                setSpeechError(err instanceof Error ? err.message : "Voice playback failed");
                              })
                              .finally(() => setSpeechBusy(false));
                          }}
                        >
                          Speak
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div>
          <HqPanel title="Live Activity Feed" subtitle="Cross-module organization events" action={{ label: "Analytics", to: "/hq/analytics" }}>
            <ActivityFeed items={activity.data?.activity ?? []} linkable />
          </HqPanel>
        </div>
      </div>
    </HQLayout>
  );
};

export default NotificationsCenterPage;
