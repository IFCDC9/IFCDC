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

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function asText(v: unknown, fallback = "Unknown"): string {
  if (v == null) return fallback;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  return fallback;
}

function toneVariant(tone: string | undefined): "success" | "warning" | "danger" | "muted" {
  if (tone === "verified") return "success";
  if (tone === "blocked") return "danger";
  if (tone === "pending") return "warning";
  return "muted";
}

const AuraCapitalCommandCenterPage: React.FC = () => {
  const qc = useQueryClient();
  const [shutdownReason, setShutdownReason] = useState("Founder emergency shutdown — paper only");
  const [copied, setCopied] = useState(false);
  const [researchTitle, setResearchTitle] = useState("Isolated SPY 1h research note");
  const [researchBody, setResearchBody] = useState("");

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
  const propose = useMutation({
    mutationFn: () => hqApi.auraCapitalCreateResearch(researchTitle, researchBody),
    onSuccess: invalidate,
  });

  const data: AuraCapitalCommandCenter | undefined = center.data;

  return (
    <HQLayout
      title="AURA Capital Intelligence"
      subtitle="Trading Command Center — real-time operational connectivity. Live market data ≠ paper execution ≠ real-money brokerage. Live brokerage HARD-BLOCKED."
      auraModule="aura"
      auraActions={["ask", "explain"]}
    >
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1rem", alignItems: "center" }}>
        <StatusBadge label="LIVE BROKERAGE HARD-BLOCK" variant="danger" />
        <StatusBadge
          label={data?.liveTrading.hardBlock ? "HARD-BLOCK VERIFIED" : "HARD-BLOCK UNKNOWN"}
          variant={data?.liveTrading.hardBlock ? "success" : "warning"}
        />
        <StatusBadge
          label={data?.moduleEnabled ? "MODULE FLAG ON" : "MODULE FLAG OFF"}
          variant={data?.moduleEnabled ? "success" : "warning"}
        />
        <StatusBadge
          label={data?.paperTrading.enabled ? "PAPER FLAG ON" : "PAPER FLAG OFF"}
          variant={data?.paperTrading.enabled ? "success" : "warning"}
        />
        <StatusBadge
          label={Number(data?.analytics.fills ?? 0) > 0 ? "PAPER FILLS OBSERVED" : "PAPER EXECUTION PENDING"}
          variant={Number(data?.analytics.fills ?? 0) > 0 ? "success" : "warning"}
        />
        <StatusBadge
          label={data?.paperTrading.emergencyShutdown ? "EMERGENCY SHUTDOWN" : "LONG-ONLY PILOT"}
          variant={data?.paperTrading.emergencyShutdown ? "danger" : "muted"}
        />
        <StatusBadge
          label={data?.segregation.ledgerNamespace || "AURA_CAPITAL_PAPER"}
          variant="muted"
        />
        <StatusBadge label="LIVE READINESS · FLAGS OFF" variant="warning" />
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
                meta={`${data.monitor.ticks ?? 0} ticks · ${data.monitor.stale ? "last signal stale" : "signal fresh"} · ${data.monitor.architecture}`}
                icon={Shield}
                variant={data.monitor.running ? "success" : "warning"}
              />
            </div>

            {data.operationalConnectivity ? (
              <HqPanel
                title="Operational connectivity (real-time)"
                subtitle="Green only when THIS HQ process has verified the fact now. Historical HMAC or Render Save-without-restart is not green. Live market ≠ paper engine ≠ Alpaca paper API ≠ real-money brokerage."
                className="hq-fade-in"
              >
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
                  <StatusBadge
                    label={`LIVE MARKET · ${data.operationalConnectivity.lanes.liveMarketConnectivity.tone}`}
                    variant={toneVariant(data.operationalConnectivity.lanes.liveMarketConnectivity.tone)}
                  />
                  <StatusBadge
                    label={`PAPER TRADING · ${data.operationalConnectivity.lanes.activePaperTrading.tone}`}
                    variant={toneVariant(data.operationalConnectivity.lanes.activePaperTrading.tone)}
                  />
                  <StatusBadge
                    label={`REAL-MONEY BROKERAGE · ${data.operationalConnectivity.lanes.realMoneyBrokerage.tone}`}
                    variant={toneVariant(data.operationalConnectivity.lanes.realMoneyBrokerage.tone)}
                  />
                  {(() => {
                    const rows = data.operationalConnectivity.indicators;
                    const tls = rows.find((r) => r.id === "alpaca_paper_tls");
                    const auth = rows.find((r) => r.id === "alpaca_paper_auth");
                    const acct = rows.find((r) => r.id === "alpaca_paper_account");
                    const mkt = rows.find((r) => r.id === "alpaca_paper_market_data");
                    return (
                      <>
                        <StatusBadge
                          label={`ALPACA PAPER TLS · ${tls?.tone || "pending"}`}
                          variant={toneVariant(tls?.tone)}
                        />
                        <StatusBadge
                          label={`ALPACA PAPER AUTH · ${auth?.tone || "pending"}`}
                          variant={toneVariant(auth?.tone)}
                        />
                        <StatusBadge
                          label={`ALPACA PAPER ACCOUNT · ${acct?.tone || "pending"}`}
                          variant={toneVariant(acct?.tone)}
                        />
                        <StatusBadge
                          label={`ALPACA PAPER IEX SPY · ${mkt?.tone || "pending"}`}
                          variant={toneVariant(mkt?.tone)}
                        />
                      </>
                    );
                  })()}
                  <StatusBadge
                    label={`DASHBOARD READY · ${data.operationalConnectivity.dashboardReady ? "yes (not paper cert)" : "pending"}`}
                    variant={data.operationalConnectivity.dashboardReady ? "success" : "warning"}
                  />
                  <StatusBadge label="PAPER PERF CERT · withheld" variant="warning" />
                  <StatusBadge label="Auto-Deploy Unknown (not verified)" variant="muted" />
                  <StatusBadge label="Merge OFF" variant="muted" />
                </div>
                <p style={{ fontSize: "0.8rem", color: "var(--hq-text-muted)", marginBottom: "0.75rem" }}>
                  {data.operationalConnectivity.lanes.liveMarketConnectivity.detail} ·{" "}
                  {data.operationalConnectivity.lanes.activePaperTrading.detail} ·{" "}
                  {data.operationalConnectivity.lanes.realMoneyBrokerage.detail}
                </p>
                <dl className="hq-dl">
                  {data.operationalConnectivity.indicators.map((row) => (
                    <React.Fragment key={row.id}>
                      <dt>
                        <StatusBadge label={row.tone} variant={toneVariant(row.tone)} /> {row.label}
                      </dt>
                      <dd>{row.detail}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              </HqPanel>
            ) : null}

            {(() => {
              const rows = data.operationalConnectivity?.indicators || [];
              const hmacRoute = rows.find((r) => r.id === "alpaca_paper_hmac_routing");
              const hmacHist = rows.find((r) => r.id === "hmac_ingest_historical" || r.id === "hmac_ingest");
              const liveBrok = rows.find((r) => r.id === "live_brokerage");
              return (
                <HqPanel
                  title="Paper venues (do not mix greens)"
                  subtitle="Alpaca PAPER HMAC routing vs TradingView HMAC ingress vs Founder-verified external. live_brokerage stays blocked. Only CURRENT this-process facts may be green."
                  className="hq-fade-in"
                >
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
                    <StatusBadge
                      label={`HMAC→ALPACA PAPER · ${hmacRoute?.tone || "pending"}`}
                      variant={toneVariant(hmacRoute?.tone)}
                    />
                    <StatusBadge
                      label={`TV HMAC INGRESS · ${hmacHist?.tone || "pending"}`}
                      variant={toneVariant(hmacHist?.tone)}
                    />
                    <StatusBadge label="FOUNDER-VERIFIED EXTERNAL · not this process" variant="muted" />
                    <StatusBadge label={`LIVE BROKERAGE · ${liveBrok?.tone || "blocked"}`} variant="danger" />
                  </div>
                  <p style={{ fontSize: "0.8rem", color: "var(--hq-text-muted)" }}>
                    {hmacRoute?.detail || "HMAC→Alpaca PAPER routing not in this snapshot."} Founder-verified cash/SPY/round-trip
                    numbers are historical external evidence and must not green this-process badges.
                  </p>
                </HqPanel>
              );
            })()}

            {(() => {
              const lr = asRecord(data.liveReadiness);
              const fv = asRecord(lr.founderVerifiedPaper);
              if (!fv.source) return null;
              return (
                <HqPanel
                  title="Founder-verified Alpaca paper (external)"
                  subtitle="Labeled Founder-verified. Not a current HQ-process probe. Does not green live_brokerage. Production SHA 13e2644."
                  className="hq-fade-in"
                >
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
                    <StatusBadge label="FOUNDER-VERIFIED · not this process" variant="muted" />
                    <StatusBadge label={`ACCOUNT · ${asText(fv.accountStatus)}`} variant="warning" />
                    <StatusBadge label={`CASH · ${asText(fv.cash)}`} variant="warning" />
                    <StatusBadge label={`BP · ${asText(fv.buyingPower)}`} variant="warning" />
                    <StatusBadge label={`SPY · ${asText(fv.spyLast)} IEX`} variant="warning" />
                    <StatusBadge label="LIVE BROKERAGE · blocked" variant="danger" />
                    <StatusBadge label="TV HMAC FILLS · not this row" variant="warning" />
                  </div>
                  <p style={{ fontSize: "0.8rem", color: "var(--hq-text-muted)" }}>
                    HTTP {asText(fv.httpStatus)} ACTIVE cash {asText(fv.cash)} buyingPower {asText(fv.buyingPower)} equity{" "}
                    {asText(fv.equity)} positions {asText(fv.positionCount)} clockOpen {asText(fv.clockOpen)} SPY{" "}
                    {asText(fv.spyLast)} ageMs~{asText(fv.spyAgeMsApprox)} feed {asText(fv.spyFeed)}. Source{" "}
                    {asText(fv.source)}. Current-process probes are the Operational connectivity greens above.
                    Round-trip (Founder-verified, not TV HMAC): {asText(asRecord(fv.roundTrip).reason, "n/a")} cash{" "}
                    {asText(asRecord(fv.roundTrip).cashStart)} → buy {asText(asRecord(fv.roundTrip).cashAfterBuy)} → sell{" "}
                    {asText(asRecord(fv.roundTrip).cashAfterSell)} net {asText(asRecord(fv.roundTrip).netSimulatedCash)} positions{" "}
                    {asText(asRecord(fv.roundTrip).positionCountFinal)} duplicateRejected{" "}
                    {asText(asRecord(fv.roundTrip).duplicateRejected)} leftoverCanceled {asText(asRecord(fv.roundTrip).leftoverCanceled)}.
                  </p>
                </HqPanel>
              );
            })()}

            {(() => {
              const lr = asRecord(data.liveReadiness);
              const brokers = asRecord(lr.brokers);
              const rows = Array.isArray(brokers.brokers) ? brokers.brokers : [];
              const sandbox = asRecord(lr.sandbox);
              const paperBroker = asRecord(lr.paperBroker);
              const ledger = asRecord(lr.ledger);
              const limits = asRecord(lr.limits);
              const livePath = asRecord(lr.livePath);
              const reasons = Array.isArray(livePath.reasons) ? livePath.reasons.map((r) => asText(r)) : [];
              return (
                <HqPanel
                  title="Real-money trading readiness (isolated)"
                  subtitle="Sandbox connectivity only. Production SHA stays live. LIVE_TRADING_HARD_BLOCK remains. No real orders."
                  className="hq-fade-in"
                >
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
                    <StatusBadge label="LIVE PATH FAIL-CLOSED" variant="danger" />
                    <StatusBadge
                      label={`SANDBOX KEYS · ${asText(sandbox.reason, "unset")}`}
                      variant={sandbox.ok ? "success" : "warning"}
                    />
                    <StatusBadge
                      label={`ALPACA PAPER THIS PROCESS · ${paperBroker.authOk ? "current" : "not current"}`}
                      variant={paperBroker.authOk ? "success" : "warning"}
                    />
                    <StatusBadge label={`PAPER NS · ${asText(ledger.paperNamespace, "AURA_CAPITAL_PAPER")}`} variant="muted" />
                    <StatusBadge
                      label={`LIVE-READINESS NS · ${asText(ledger.liveReadinessNamespace)} · unwritten`}
                      variant="muted"
                    />
                  </div>
                  <p style={{ fontSize: "0.8rem", color: "var(--hq-text-muted)", marginBottom: "0.75rem" }}>
                    Live gate: {reasons.join(", ") || "LIVE_TRADING_HARD_BLOCK"}. Limits: max investment {asText(limits.maxInvestment)} ·
                    max position {asText(limits.maxPositionQty)} · max daily loss {asText(limits.maxDailyLoss)} (0 = fail-closed on live path).
                    Duplicate prevention: order_identity_key + Alpaca client_order_id. Emergency shutdown is HQ + API (this page works on mobile web).
                    This process paper account: cash {asText(paperBroker.cash, "n/a")} · buying power {asText(paperBroker.buyingPower, "n/a")} ·
                    SPY {asText(paperBroker.spyLast, "n/a")} ageMs {asText(paperBroker.spyAgeMs, "n/a")} feed {asText(paperBroker.spyFeed, "iex")}.
                    Production SHA 13e2644 does not run this client until Founder-authorized deploy+restart.
                  </p>
                  <div className="hq-table-wrap">
                    <table className="hq-table">
                      <thead>
                        <tr>
                          <th>Broker</th>
                          <th>Sandbox</th>
                          <th>Account</th>
                          <th>Fees</th>
                          <th>API</th>
                          <th>This build</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => {
                          const b = asRecord(row);
                          return (
                            <tr key={asText(b.id)}>
                              <td>{asText(b.name)}</td>
                              <td>{asText(b.sandboxAvailability)}</td>
                              <td>{asText(b.accountRequirements)}</td>
                              <td>{asText(b.fees)}</td>
                              <td>{asText(b.apiPermissions)}</td>
                              <td>{b.compatibleThisBuild ? "sandbox client only" : "not wired"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p style={{ fontSize: "0.78rem", color: "var(--hq-text-muted)", marginTop: "0.75rem" }}>
                    Founder action: keys already Save Only on Render are NOT in this process until restart of a SHA that includes this
                    client. Isolated cert: `npm run aura:capital-alpaca-paper-cert` with hidden env entry. No live host, no Yahoo scrape,
                    no paid SIP. TV HMAC paper fills remain a separate withheld gate.
                  </p>
                </HqPanel>
              );
            })()}

            <div className="hq-grid-2 hq-fade-in" style={{ marginBottom: "1.25rem", marginTop: "1.25rem" }}>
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

            {(() => {
              const intel = asRecord(data.intelligence);
              const auto = asRecord(intel.autonomous);
              const delivery = asRecord(auto.tvSignalDelivery);
              const market = asRecord(intel.market);
              const ai = asRecord(intel.aiCommentary);
              const buffett = asRecord(intel.buffettLiteracy);
              const buffettQuotes = Array.isArray(buffett.quotes) ? buffett.quotes : [];
              const risk = asRecord(intel.risk);
              const perf = asRecord(intel.performance);
              const oos = asRecord(perf.outOfSample);
              const bh = asRecord(perf.spyBuyHold);
              const learning = asRecord(intel.learning);
              const lessons = Array.isArray(learning.lessons) ? learning.lessons : [];
              const proposals = Array.isArray(learning.proposals) ? learning.proposals : [];
              const sizing = asRecord(risk.suggestedPositionSize);
              return (
                <>
                  <div className="hq-grid-2 hq-fade-in" style={{ marginBottom: "1.25rem" }}>
                    <HqPanel title="Autonomous paper performance" subtitle="HQ + Worker cloud path — not Founder-device dependent">
                      <dl className="hq-dl">
                        <dt>TV HMAC signals</dt>
                        <dd>{asText(delivery.hmacSignals, "0")}</dd>
                        <dt>Paper fills</dt>
                        <dd>{asText(delivery.paperFills, "0")}</dd>
                        <dt>Rejected</dt>
                        <dd>{asText(delivery.rejected, "0")}</dd>
                        <dt>Duplicate prevention</dt>
                        <dd>{asText(delivery.duplicatePrevention)}</dd>
                        <dt>Cloud</dt>
                        <dd>{asText(delivery.architecture)}</dd>
                        <dt>Accepted rationale</dt>
                        <dd>{asText(auto.lastAcceptedRationale)}</dd>
                        <dt>Rejected opportunity</dt>
                        <dd>{asText(auto.lastRejectedRationale)}</dd>
                      </dl>
                    </HqPanel>
                    <HqPanel
                      title="Market intelligence"
                      subtitle="Alpaca IEX is the authorized runtime feed (paper keys). Stooq is fail-closed / injected-test only — never the default. Never a live brokerage quote. No Yahoo. No paid SIP."
                    >
                      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
                        <StatusBadge
                          label={`DASHBOARD · ${asText(market.dashboardLabel, "Unknown")}`}
                          variant={asText(market.dashboardLabel, "Unknown") === "Observed" ? "success" : "warning"}
                        />
                        <StatusBadge label="NOT A LIVE QUOTE" variant="muted" />
                        <StatusBadge label="LIVE BROKERAGE HARD-BLOCK" variant="danger" />
                        <StatusBadge
                          label={`SOURCE · ${asText(market.source, "unknown")}`}
                          variant={asText(market.source) === "alpaca_iex" ? "success" : "warning"}
                        />
                      </div>
                      <p style={{ fontSize: "0.8rem", color: "var(--hq-gold)" }}>
                        Dashboard: {asText(market.dashboardLabel, "Unknown")} · label {asText(market.label)} · status {asText(market.status)} · source {asText(market.source)}
                        {market.blockReason ? ` · block ${asText(market.blockReason)}` : ""}
                        {market.bodyKind ? ` · body ${asText(market.bodyKind)}` : ""}
                        {` · resolved ${asText(market.connectivityResolved, "false")}`}
                      </p>
                      <dl className="hq-dl">
                        <dt>SPY last close (observed)</dt>
                        <dd>{market.lastClose == null || asText(market.dashboardLabel, "Unknown") === "Unknown" ? "Unknown" : asText(market.lastClose)}</dd>
                        <dt>Trend / vol / volume</dt>
                        <dd>
                          {asText(market.trend, "unknown")} · vol {market.realizedVolPct == null ? "Unknown" : asText(market.realizedVolPct)}% ·
                          avg vol {market.avgVolume == null ? "Unknown" : asText(market.avgVolume)}
                        </dd>
                        <dt>Connectivity evidence</dt>
                        <dd>{asText(market.connectivityEvidence, "Unknown — no public SPY CSV observed this process")}</dd>
                        <dt>Provider decision</dt>
                        <dd>
                          Alpaca IEX is the authorized runtime market-data source (paper keys, not SIP). Stooq JS challenges stay fail-closed Unknown and are not the default. Yahoo unofficial, Cboe/Nasdaq website JSON, and vendor API keys are not used.
                        </dd>
                        <dt>Econ calendar</dt>
                        <dd>Unknown — no public econ feed wired</dd>
                        <dt>Buffett (cited public)</dt>
                        <dd>
                          {buffettQuotes.length === 0
                            ? "none"
                            : buffettQuotes.slice(0, 2).map((q) => {
                                const quote = asRecord(q);
                                return (
                                  <span key={asText(quote.url)} style={{ display: "block", marginBottom: "0.35rem" }}>
                                    “{asText(quote.text)}” — {asText(quote.attribution)}, {asText(quote.citation)} ({asText(quote.label)})
                                  </span>
                                );
                              })}
                        </dd>
                        <dt>AI commentary ({asText(ai.label)})</dt>
                        <dd>{asText(ai.text)}</dd>
                      </dl>
                    </HqPanel>
                  </div>
                  <div className="hq-grid-2 hq-fade-in" style={{ marginBottom: "1.25rem" }}>
                    <HqPanel title="Risk & preservation" subtitle="Paper only — live path remains hard-blocked">
                      <dl className="hq-dl">
                        <dt>Max DD / max loss / preservation</dt>
                        <dd>
                          {asText(risk.maxDrawdownPct)}% / {asText(risk.maxLossPct)}% / cash {asText(risk.preservationCash)}
                        </dd>
                        <dt>Observed max DD</dt>
                        <dd>
                          {risk.maxDrawdownPctObserved == null ? "insufficient_data" : `${asText(risk.maxDrawdownPctObserved)}%`}
                        </dd>
                        <dt>Suggested size (not auto-applied)</dt>
                        <dd>
                          qty {asText(sizing.qty)} · {asText(sizing.reason)}
                        </dd>
                        <dt>Strategy lock</dt>
                        <dd>{asText(risk.unauthorizedStrategyChange)}</dd>
                      </dl>
                    </HqPanel>
                    <HqPanel title="Analytics vs SPY B&H" subtitle="Short history is insufficient_data — not a live track record">
                      <dl className="hq-dl">
                        <dt>Wins / losses / net</dt>
                        <dd>
                          {asText(perf.wins, "0")} / {asText(perf.losses, "0")} / {asText(perf.netProfit, "0")}
                        </dd>
                        <dt>Profit factor</dt>
                        <dd>{perf.profitFactor == null ? asText(perf.profitFactorStatus, "insufficient_data") : asText(perf.profitFactor)}</dd>
                        <dt>SPY buy & hold</dt>
                        <dd>
                          {asText(bh.status)} ({asText(bh.label)}) spy {bh.spyReturnPct == null ? "Unknown" : `${asText(bh.spyReturnPct)}%`} vs paper{" "}
                          {bh.paperReturnPct == null ? "Unknown" : `${asText(bh.paperReturnPct)}%`}
                        </dd>
                        <dt>Out-of-sample caution</dt>
                        <dd>{asText(oos.status)} — {asText(oos.caution)}</dd>
                      </dl>
                    </HqPanel>
                  </div>
                  <HqPanel title="Continuous learning (isolated research)" subtitle="Founder approval never mutates the active strategy constant">
                    <label style={{ display: "block", fontSize: "0.8rem", color: "var(--hq-text-muted)", marginBottom: "0.35rem" }}>
                      Research title
                    </label>
                    <input className="hq-input" value={researchTitle} onChange={(e) => setResearchTitle(e.target.value)} style={{ width: "100%", marginBottom: "0.5rem" }} />
                    <textarea
                      className="hq-input"
                      value={researchBody}
                      onChange={(e) => setResearchBody(e.target.value)}
                      rows={3}
                      placeholder="Proposal stays in research sqlite. Does not trade."
                      style={{ width: "100%", marginBottom: "0.5rem" }}
                    />
                    <button
                      type="button"
                      className="hq-btn hq-btn-secondary hq-btn-sm"
                      disabled={propose.isPending || !data.moduleEnabled}
                      onClick={() => propose.mutate()}
                    >
                      Save isolated research proposal
                    </button>
                    <ul style={{ listStyle: "none", padding: 0, margin: "0.75rem 0 0", fontSize: "0.8rem" }}>
                      {lessons.slice(0, 6).map((row) => {
                        const lesson = asRecord(row);
                        return (
                          <li key={asText(lesson.id, Math.random().toString())} style={{ padding: "0.25rem 0" }}>
                            <span style={{ color: "var(--hq-gold)" }}>{asText(lesson.source)}</span> · {asText(lesson.lesson)}
                          </li>
                        );
                      })}
                      {proposals.slice(0, 4).map((row) => {
                        const p = asRecord(row);
                        return (
                          <li key={asText(p.id, Math.random().toString())} style={{ padding: "0.25rem 0" }}>
                            Research · {asText(p.title)} · {asText(p.status)} · appliesToActiveStrategy=false
                          </li>
                        );
                      })}
                    </ul>
                  </HqPanel>
                </>
              );
            })()}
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
