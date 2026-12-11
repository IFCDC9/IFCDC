/**
 * AURA Capital Intelligence — Trading Command Center (paper only).
 * Black-and-gold IFCDC HQ branding via HQLayout. Live trading is never enabled here.
 */
import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  CandlestickChart,
  Lock,
  Shield,
  Siren,
  TrendingUp,
} from "lucide-react";
import HQLayout from "../../layouts/HQLayout";
import { hqApi, type AuraCapitalCommandCenter } from "../../api/hqApi";
import { StatusBadge } from "../../components/hq/StatusBadge";
import { HqPanel } from "../../components/hq/HqPanel";
import { KpiCard } from "../../components/hq/KpiCard";
import { HqQueryBoundary } from "../../components/hq/HqQueryBoundary";
import { formatCurrency } from "../../utils/safeFormat";

function fmt(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return formatCurrency(n);
}

const AuraCapitalCommandCenterPage: React.FC = () => {
  const qc = useQueryClient();
  const [shutdownReason, setShutdownReason] = useState("Founder emergency shutdown — paper only");
  const [copied, setCopied] = useState(false);

  const center = useQuery({
    queryKey: ["hq-aura-capital-command-center"],
    queryFn: hqApi.auraCapitalCommandCenter,
    refetchInterval: 15_000,
  });
  const signals = useQuery({
    queryKey: ["hq-aura-capital-signals"],
    queryFn: () => hqApi.auraCapitalSignals(40),
    refetchInterval: 15_000,
  });
  const ledger = useQuery({
    queryKey: ["hq-aura-capital-ledger"],
    queryFn: () => hqApi.auraCapitalLedger(30),
    refetchInterval: 15_000,
  });
  const audit = useQuery({
    queryKey: ["hq-aura-capital-audit"],
    queryFn: () => hqApi.auraCapitalAudit(30),
    refetchInterval: 20_000,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["hq-aura-capital-command-center"] });
    void qc.invalidateQueries({ queryKey: ["hq-aura-capital-signals"] });
    void qc.invalidateQueries({ queryKey: ["hq-aura-capital-ledger"] });
    void qc.invalidateQueries({ queryKey: ["hq-aura-capital-audit"] });
  };

  const shutdown = useMutation({
    mutationFn: () => hqApi.auraCapitalEmergencyShutdown(shutdownReason),
    onSuccess: invalidate,
  });
  const resume = useMutation({
    mutationFn: () => hqApi.auraCapitalResumePaper("Founder resumed paper engine"),
    onSuccess: invalidate,
  });

  const data: AuraCapitalCommandCenter | undefined = center.data;

  return (
    <HQLayout
      title="AURA Capital Intelligence"
      subtitle="Trading Command Center — simulated paper engine only. Live brokerage DISABLED. Segregated from nonprofit funds."
      auraModule="aura"
      auraActions={["ask", "explain"]}
    >
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1rem", alignItems: "center" }}>
        <StatusBadge label="LIVE TRADING OFF" variant="danger" />
        <StatusBadge label="PAPER ONLY" variant="gold" pulse />
        <StatusBadge label="LONG-ONLY PILOT" variant="muted" />
        <StatusBadge
          label={data?.moduleEnabled ? "MODULE ON" : "AURA_CAPITAL_ENABLED=false"}
          variant={data?.moduleEnabled ? "success" : "warning"}
        />
        <StatusBadge
          label={data?.paperTrading.emergencyShutdown ? "EMERGENCY SHUTDOWN" : "PAPER ENGINE"}
          variant={data?.paperTrading.emergencyShutdown ? "danger" : "success"}
        />
        <StatusBadge
          label={data?.segregation.ledgerNamespace || "AURA_CAPITAL_PAPER"}
          variant="muted"
        />
        <span style={{ color: "var(--hq-text-muted)", fontSize: "0.78rem" }}>
          Founder / KeeKee isolated development — not production-ready
        </span>
      </div>

      <HqQueryBoundary query={center} hasRenderableData={Boolean(data)} loadingMessage="Loading Trading Command Center…">
        {data ? (
          <>
            <div className="hq-kpi-grid hq-fade-in" style={{ marginBottom: "1.25rem" }}>
              <KpiCard label="Paper cash" value={fmt(data.analytics.cash)} icon={TrendingUp} variant="gold" />
              <KpiCard
                label={`${data.symbol} position`}
                value={String(data.analytics.positionQty)}
                meta={`avg ${fmt(data.analytics.avgPrice)}`}
                icon={CandlestickChart}
              />
              <KpiCard
                label="Unrealized (signal-based)"
                value={fmt(data.analytics.unrealized)}
                meta={data.analytics.valuationLabel || "Not a live market quote"}
                icon={Activity}
                variant={(data.analytics.unrealized ?? 0) >= 0 ? "success" : "warning"}
              />
              <KpiCard
                label="Realized P&L (paper)"
                value={fmt(data.analytics.realizedPnl)}
                icon={TrendingUp}
              />
              <KpiCard
                label="Sharpe (fill-based, not MTM)"
                value={data.analytics.sharpe == null ? "—" : data.analytics.sharpe.toFixed(2)}
                meta={data.analytics.sharpeLabel || data.analytics.sharpeStatus}
                icon={Activity}
              />
              <KpiCard label="Signals" value={data.analytics.signals} icon={Activity} />
              <KpiCard label="Paper fills" value={data.analytics.fills} icon={TrendingUp} />
              <KpiCard
                label="Monitor"
                value={data.monitor.running ? "IN-PROCESS" : "IDLE"}
                meta={data.monitor.architecture}
                icon={Shield}
                variant={data.monitor.stale ? "warning" : "success"}
              />
            </div>

            <div className="hq-grid-2 hq-fade-in" style={{ marginBottom: "1.25rem" }}>
              <HqPanel
                title="TradingView (Founder config)"
                subtitle="HQ does not log into TradingView or enable live alerts."
              >
                <dl className="hq-dl">
                  <dt>Strategy</dt>
                  <dd>{data.tradingView.strategy}</dd>
                  <dt>Symbol</dt>
                  <dd>{data.tradingView.symbol}</dd>
                  <dt>Timeframe</dt>
                  <dd>{data.tradingView.timeframe}</dd>
                  <dt>2FA</dt>
                  <dd>{data.tradingView.twoFactorStatus}</dd>
                  <dt>Webhook field</dt>
                  <dd>{data.tradingView.webhookUrlFieldUnlocked}</dd>
                  <dt>TV notifications</dt>
                  <dd>{data.tradingView.appAndEmailNotificationsEnabled}</dd>
                </dl>
              </HqPanel>

              <HqPanel title="Proposed webhook URL" subtitle="Path on HQ / ifcdc.org — not a live-enabled production flag">
                <p style={{ fontFamily: "ui-monospace, monospace", fontSize: "0.82rem", color: "var(--hq-gold)", wordBreak: "break-all" }}>
                  {data.webhook.proposedUrl}
                </p>
                <p style={{ color: "var(--hq-text-muted)", fontSize: "0.8rem", margin: "0.75rem 0" }}>
                  Secret: {data.webhook.secretConfigured ? "configured on host (not in git)" : "NOT CONFIGURED — fail-closed"}
                  {" · "}HMAC required via <code>X-IFCDC-Capital-Signature</code> (sha256). JSON passphrase is not HMAC.
                  Native TradingView cannot set HMAC headers — use a trusted cert/mTLS ingress that HMAC-signs the body.
                </p>
                <button
                  type="button"
                  className="hq-btn hq-btn-secondary hq-btn-sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(data.webhook.proposedUrl);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  {copied ? "Copied" : "Copy proposed URL"}
                </button>
              </HqPanel>
            </div>

            <div className="hq-grid-2 hq-fade-in" style={{ marginBottom: "1.25rem" }}>
              <HqPanel title="Risk & emergency" subtitle="Paper engine only — live path hard-blocked">
                {data.liveTrading.envFlag ? (
                  <div className="hq-anomaly-alert hq-sev-high" role="status" style={{ marginBottom: "0.75rem" }}>
                    <AlertTriangle size={16} />
                    <div>
                      <strong>AURA_CAPITAL_LIVE_TRADING_ENABLED is true on this host</strong>
                      <span> Execution is still hard-blocked. Unset the flag. No brokerage is connected.</span>
                    </div>
                  </div>
                ) : null}
                <p style={{ fontSize: "0.85rem", color: "var(--hq-text-muted)", marginBottom: "0.75rem" }}>
                  {data.liveTrading.reason}
                </p>
                <label style={{ display: "block", fontSize: "0.8rem", color: "var(--hq-text-muted)", marginBottom: "0.35rem" }}>
                  Shutdown reason
                </label>
                <input
                  className="hq-input"
                  value={shutdownReason}
                  onChange={(e) => setShutdownReason(e.target.value)}
                  disabled={!data.moduleEnabled}
                  style={{ width: "100%", marginBottom: "0.75rem" }}
                />
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="hq-btn hq-btn-primary hq-btn-sm"
                    disabled={shutdown.isPending || !data.moduleEnabled}
                    onClick={() => shutdown.mutate()}
                  >
                    <Siren size={14} /> Emergency shutdown
                  </button>
                  <button
                    type="button"
                    className="hq-btn hq-btn-ghost hq-btn-sm"
                    disabled={resume.isPending || !data.moduleEnabled || !data.paperTrading.emergencyShutdown}
                    onClick={() => resume.mutate()}
                  >
                    Resume paper
                  </button>
                </div>
                {data.paperTrading.shutdownReason ? (
                  <p style={{ marginTop: "0.75rem", fontSize: "0.8rem", color: "var(--hq-danger)" }}>
                    {data.paperTrading.shutdownReason}
                    {data.paperTrading.shutdownAt ? ` · ${data.paperTrading.shutdownAt}` : ""}
                  </p>
                ) : null}
              </HqPanel>

              <HqPanel title="Fund segregation" subtitle="Never mix with IFCDC nonprofit, grants, or operating accounts">
                <p style={{ fontSize: "0.88rem", marginBottom: "0.5rem" }}>
                  <Lock size={14} style={{ verticalAlign: "middle" }} /> Namespace{" "}
                  <strong>{data.segregation.ledgerNamespace}</strong>
                </p>
                <p style={{ fontSize: "0.85rem", color: "var(--hq-text-muted)" }}>
                  Fund class <code>{data.segregation.fundClass}</code>. Mixes nonprofit funds:{" "}
                  {data.segregation.mixesNonprofitFunds ? "YES (FAIL)" : "NO"}.
                </p>
                <p style={{ fontSize: "0.8rem", color: "var(--hq-text-muted)", marginTop: "0.75rem" }}>
                  Monitor: {data.monitor.process} · {data.monitor.independentCloud}
                </p>
              </HqPanel>
            </div>
          </>
        ) : null}
      </HqQueryBoundary>

      <div className="hq-grid-2 hq-fade-in">
        <HqPanel title="Recent signals" subtitle="Validated TradingView payloads">
          <div className="hq-table-wrap">
            <table className="hq-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Action</th>
                  <th>Qty @ px</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(signals.data?.signals || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ color: "var(--hq-text-muted)" }}>
                      No paper signals yet.
                    </td>
                  </tr>
                ) : (
                  (signals.data?.signals || []).map((s) => (
                    <tr key={s.id}>
                      <td>{s.receivedAt}</td>
                      <td>
                        {s.action} {s.ticker} {s.interval}
                      </td>
                      <td>
                        {s.qty} @ {s.price}
                      </td>
                      <td>{s.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </HqPanel>

        <HqPanel title="Paper ledger" subtitle="AURA_CAPITAL_PAPER only">
          <div className="hq-table-wrap">
            <table className="hq-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Type</th>
                  <th>Amount</th>
                  <th>Cash</th>
                </tr>
              </thead>
              <tbody>
                {(ledger.data?.ledger || []).map((row) => (
                  <tr key={row.id}>
                    <td>{row.createdAt}</td>
                    <td>{row.entryType}</td>
                    <td>{fmt(row.amount)}</td>
                    <td>{fmt(row.cashAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </HqPanel>
      </div>

      <HqPanel title="Audit" subtitle="Capital + HQ audit (secrets redacted)" className="hq-fade-in">
        <ul style={{ listStyle: "none", padding: 0, margin: 0, fontSize: "0.82rem" }}>
          {(audit.data?.audit || []).map((a) => (
            <li key={a.id} style={{ padding: "0.35rem 0", borderBottom: "1px solid var(--hq-border, #222)" }}>
              <span style={{ color: "var(--hq-gold)" }}>{a.action}</span>
              {" · "}
              {a.detail}
              <span style={{ color: "var(--hq-text-muted)" }}> · {a.createdAt}</span>
            </li>
          ))}
        </ul>
      </HqPanel>
    </HQLayout>
  );
};

export default AuraCapitalCommandCenterPage;
