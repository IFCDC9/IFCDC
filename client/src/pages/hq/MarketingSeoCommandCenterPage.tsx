import React, { useState } from "react";
import {
  BarChart3,
  Globe,
  LineChart,
  MapPinned,
  Search,
  Shield,
  Smartphone,
  Sparkles,
} from "lucide-react";
import HQLayout from "../../layouts/HQLayout";
import { marketingSeoApi } from "../../api/marketingSeoApi";
import { KpiCard } from "../../components/hq/KpiCard";
import { HqPanel } from "../../components/hq/HqPanel";
import { HqLoading } from "../../components/hq/HqLoading";
import { StatusBadge } from "../../components/hq/StatusBadge";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type TabId =
  | "overview"
  | "connections"
  | "keywords"
  | "indexing"
  | "appstores"
  | "competitors"
  | "aura"
  | "local"
  | "acquisition"
  | "reports";

const TABS: { id: TabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "connections", label: "Connections" },
  { id: "keywords", label: "Keywords" },
  { id: "indexing", label: "Indexing" },
  { id: "appstores", label: "App stores" },
  { id: "competitors", label: "Competitors" },
  { id: "aura", label: "AURA SEO" },
  { id: "local", label: "Local markets" },
  { id: "acquisition", label: "Acquisition" },
  { id: "reports", label: "Reports" },
];

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

const MarketingSeoCommandCenterPage: React.FC = () => {
  const [tab, setTab] = useState<TabId>("overview");
  const [productKey, setProductKey] = useState("barbers");
  const qc = useQueryClient();
  const dashboard = useQuery({
    queryKey: ["marketing-seo-dashboard", productKey],
    queryFn: () => marketingSeoApi.dashboard(productKey),
    staleTime: 15_000,
  });
  const dash = dashboard.data ?? {};
  const connections = (dash.connections as Record<string, Record<string, unknown>>) ?? {};
  const keywords = asList<Record<string, unknown>>(dash.keywords);
  const sitemaps = asList<Record<string, unknown>>(dash.sitemaps);
  const competitors = asList<Record<string, unknown>>(dash.competitors);
  const markets = asList<Record<string, unknown>>(dash.localMarkets);
  const recs = asList<string>(dash.auraRecommendations);
  const products = asList<string>(dash.products);
  const founderPreview = dash.founderPreview === true || dash.enabled === false;
  const apple = (dash.googleApis as Record<string, Record<string, unknown>> | undefined)?.appleAppStoreAnalytics;
  const play = (dash.googleApis as Record<string, Record<string, unknown>> | undefined)?.googlePlayConsole;
  const acquisition = (dash.barbersAcquisition as Record<string, unknown>) ?? {};
  const monitoring = (dash.monitoring as Record<string, unknown>) ?? {};
  const ga4Report = (dash.ga4Report as Record<string, unknown>) ?? {};

  const invalidate = () => void qc.invalidateQueries({ queryKey: ["marketing-seo-dashboard", productKey] });
  const registerMut = useMutation({
    mutationFn: (provider: string) => marketingSeoApi.register(provider, productKey, true),
    onSuccess: invalidate,
  });
  const discoveryMut = useMutation({
    mutationFn: (provider: string) => marketingSeoApi.publicDiscovery(provider, productKey),
    onSuccess: invalidate,
  });
  const syncMut = useMutation({
    mutationFn: (provider: string) => marketingSeoApi.sync(provider, productKey),
    onSuccess: invalidate,
  });
  const submitMut = useMutation({
    mutationFn: (loc: string) => marketingSeoApi.submitSitemap(loc, productKey),
    onSuccess: invalidate,
  });

  function connectionPanel(title: string, key: string) {
    const row = connections[key] ?? {};
    const statuses = asList<string>(row.statuses);
    const flags = (row.flags as Record<string, boolean>) ?? {};
    return (
      <HqPanel title={title} subtitle="Statuses never collapse into a single Connected flag">
        <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>{String(row.lastNote ?? "Disconnected")}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", margin: "0.6rem 0" }}>
          <StatusBadge label="Account Registered" variant={flags.accountRegistered ? "gold" : "muted"} />
          <StatusBadge label="Public Discovery Connected" variant={flags.publicDiscoveryConnected ? "gold" : "muted"} />
          <StatusBadge
            label="Authenticated Synchronization Verified"
            variant={flags.authenticatedSynchronizationVerified ? "gold" : "muted"}
          />
        </div>
        {statuses.length === 0 ? (
          <p style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>No statuses active — disconnected.</p>
        ) : (
          <ul>{statuses.map((s) => <li key={s}>{s}</li>)}</ul>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <button type="button" className="hq-btn hq-btn-sm hq-btn-primary" onClick={() => registerMut.mutate(key)}>
            Founder: Account Registered
          </button>
          {key === "gsc" || key === "ga4" ? (
            <>
              <button type="button" className="hq-btn hq-btn-sm hq-btn-ghost" onClick={() => discoveryMut.mutate(key)}>
                Probe public discovery
              </button>
              <button type="button" className="hq-btn hq-btn-sm hq-btn-ghost" onClick={() => syncMut.mutate(key)}>
                Authenticated sync
              </button>
            </>
          ) : null}
        </div>
      </HqPanel>
    );
  }

  return (
    <HQLayout
      title="Digital Marketing & SEO"
      subtitle="Founder-only HQ preview · HQ_MARKETING_SEO_ENABLED default false · IFCDC Barbers brand #1 objective"
      auraModule="analytics"
    >
      {dashboard.isLoading && !dashboard.data ? (
        <HqLoading message="Loading Marketing SEO…" />
      ) : (
        <>
          <div className="hq-kpi-grid" style={{ marginBottom: "1rem" }}>
            <KpiCard label="Flag" value={dash.enabled ? "on" : "off"} icon={Shield} variant="gold" />
            <KpiCard label="GSC verified" value={String((connections.gsc as { flags?: { authenticatedSynchronizationVerified?: boolean } })?.flags?.authenticatedSynchronizationVerified ? "yes" : "no")} icon={Search} />
            <KpiCard
              label="GA4 sessions"
              value={String(ga4Report.sessions ?? "Unknown")}
              icon={BarChart3}
              meta={ga4Report.stale === true ? `stale asOf ${String(ga4Report.asOf ?? "")}` : String(ga4Report.syncedAt ?? "")}
            />
            <KpiCard label="Keywords" value={keywords.length} icon={LineChart} />
            <KpiCard label="Sitemap URLs" value={sitemaps.length} icon={Globe} />
            <KpiCard label="Paid SEO SaaS" value="None" icon={BarChart3} />
            <KpiCard label="App store APIs" value="UNVERIFIED" icon={Smartphone} />
          </div>

          <div className="hq-marketing-seo-toolbar">
            <label style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>
              Tenant
              <select
                value={productKey}
                onChange={(e) => setProductKey(e.target.value)}
                style={{ marginLeft: "0.4rem", background: "#111", color: "var(--hq-gold)", border: "1px solid var(--hq-gold)" }}
              >
                {(products.length ? products : ["barbers", "beauty_store", "education", "ifcdc_org"]).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`hq-btn hq-btn-sm ${tab === t.id ? "hq-btn-primary" : "hq-btn-ghost"}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {founderPreview ? (
            <HqPanel title="Founder-only internal preview" subtitle="HQ_MARKETING_SEO_ENABLED remains false">
              <p style={{ color: "var(--hq-text-muted)" }}>
                Dashboard is visible to Founder with connections disconnected. Authenticated Synchronization Verified
                is never claimed without HTTP 200 from an authenticated Google API. No production deploy, no extra
                Google Cloud billing, no paid SEO tools.
              </p>
              <StatusBadge label="PHASE 2 — READ-ONLY GOOGLE AUTH; NOT PRODUCTION-READY" variant="gold" />
            </HqPanel>
          ) : null}

          {tab === "overview" && (
            <div className="hq-grid-2 hq-fade-in">
              <HqPanel title="Primary objective" subtitle="Barbers first">
                <p>{String(dash.primaryObjective ?? "Position IFCDC Barbers as #1 organic Google result for brand name")}</p>
              </HqPanel>
              {connectionPanel("Google Search Console", "gsc")}
              {connectionPanel("Google Analytics 4", "ga4")}
              <HqPanel title="OAuth setup (env only)" subtitle="Names, never secret values">
                <ul style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                  <li>Use the existing corporate Google Cloud project. Do not create a new billing account.</li>
                  <li>OAuth refresh-token flow (webmasters.readonly + analytics.readonly) or GSC service-account JSON path.</li>
                  <li>Render env names: GOOGLE_SEARCH_CONSOLE_* and GA4_*. Fallback client: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.</li>
                  <li>Barbers GSC property must be ifcdcbarbersapp.com or sc-domain:ifcdcbarbersapp.com.</li>
                  <li>
                    GA4 mapping is explicit per product: GA4_PROPERTY_ID_BARBERS={String((dash.ga4PropertyMap as Record<string, string | null> | undefined)?.barbers ?? "unset")}{" "}
                    · GA4_PROPERTY_ID_BEAUTY={String((dash.ga4PropertyMap as Record<string, string | null> | undefined)?.beauty_store ?? "unset")}{" "}
                    · GA4_PROPERTY_ID_EDUCATION={String((dash.ga4PropertyMap as Record<string, string | null> | undefined)?.education ?? "unset")}{" "}
                    · GA4_PROPERTY_ID_IFCDC_ORG={String((dash.ga4PropertyMap as Record<string, string | null> | undefined)?.ifcdc_org ?? "unset")}.
                    Global GA4_PROPERTY_ID is deprecated and ignored. Missing, removed, or mismatched property stays unverified.
                  </li>
                  <li>Secrets stay in Render env. This screen only shows present/absent.</li>
                </ul>
              </HqPanel>
            </div>
          )}

          {tab === "connections" && (
            <div className="hq-grid-2 hq-fade-in">
              {connectionPanel("Google Search Console", "gsc")}
              {connectionPanel("Google Analytics 4", "ga4")}
            </div>
          )}

          {tab === "keywords" && (
            <HqPanel title="Keyword ranking" subtitle="Search Console property-level · not department-specific">
              <p style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                {String((dash.gscAttribution as { label?: string } | undefined)?.label ?? "Search Console property-level (ifcdcbarbersapp.com) · barbers product only")}
              </p>
              <div style={{ overflowX: "auto" }}>
                <table className="hq-table" style={{ width: "100%", color: "var(--hq-text)" }}>
                  <thead>
                    <tr><th>Query</th><th>Position</th><th>Clicks</th><th>Impressions</th><th>Source</th><th>GSC scope</th><th>Stale</th><th>As of</th></tr>
                  </thead>
                  <tbody>
                    {keywords.map((k) => (
                      <tr key={String(k.query)}>
                        <td>{String(k.query)}</td>
                        <td>{String(k.position)}</td>
                        <td>{String(k.clicks)}</td>
                        <td>{String(k.impressions)}</td>
                        <td>{String(k.source)}</td>
                        <td>{String(k.gscLabel ?? k.gscScope ?? "Search Console property-level")}</td>
                        <td>{k.stale === true ? "stale" : "fresh"}</td>
                        <td>{String(k.asOf ?? k.syncedAt ?? "—")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </HqPanel>
          )}

          {tab === "indexing" && (
            <HqPanel title="Website indexing & sitemaps" subtitle="Founder-gated submit · default no auto-submit">
              <ul className="hq-activity-list" style={{ listStyle: "none", padding: 0 }}>
                {sitemaps.map((row) => (
                  <li key={String(row.loc)} className="hq-activity-item">
                    <div className="hq-activity-content">
                      <div className="hq-activity-title">{String(row.label)}</div>
                      <div style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                        {String(row.loc)} · {String(row.last_submit_status)}
                      </div>
                    </div>
                    <button type="button" className="hq-btn hq-btn-sm hq-btn-primary" onClick={() => submitMut.mutate(String(row.loc))}>
                      Founder submit
                    </button>
                  </li>
                ))}
              </ul>
            </HqPanel>
          )}

          {tab === "appstores" && (
            <div className="hq-grid-2">
              <HqPanel title="Apple App Store analytics" subtitle="Read-only placeholder">
                <p style={{ color: "var(--hq-text-muted)" }}>{String(apple?.note ?? "UNVERIFIED official free API")}</p>
                <StatusBadge label="UNVERIFIED" variant="muted" />
                {connectionPanel("Apple App Store", "apple_app_store")}
              </HqPanel>
              <HqPanel title="Google Play analytics" subtitle="Read-only placeholder">
                <p style={{ color: "var(--hq-text-muted)" }}>{String(play?.note ?? "Play Console API not called in Phase 1")}</p>
                <StatusBadge label="placeholder" variant="muted" />
                {connectionPanel("Google Play", "google_play")}
              </HqPanel>
            </div>
          )}

          {tab === "competitors" && (
            <HqPanel title="Competitor intelligence" subtitle="Public facts only · no paid SEO tools">
              <ul>
                {competitors.map((c) => (
                  <li key={String(c.name)}>
                    <strong>{String(c.name)}</strong> — {String(c.note)}
                  </li>
                ))}
              </ul>
            </HqPanel>
          )}

          {tab === "aura" && (
            <HqPanel title="AURA SEO recommendations" subtitle="Stored data only · no auto-publish">
              <ul>
                {recs.map((r) => (
                  <li key={r}><Sparkles size={12} /> {r}</li>
                ))}
              </ul>
            </HqPanel>
          )}

          {tab === "local" && (
            <HqPanel title="Local market expansion" subtitle="Barber discovery">
              <ul>
                {markets.map((m) => (
                  <li key={String(m.market)}>
                    <MapPinned size={12} /> {String(m.market)} — {String(m.status)} ({String(m.source)})
                  </li>
                ))}
              </ul>
            </HqPanel>
          )}

          {tab === "acquisition" && (
            <HqPanel title="Customer acquisition" subtitle="Existing Barbers snapshot only">
              <p style={{ color: "var(--hq-text-muted)" }}>{String(acquisition.note ?? "")}</p>
              <p>Bookings today: {String(acquisition.bookingsToday ?? "Unknown")}</p>
            </HqPanel>
          )}

          {tab === "reports" && (
            <HqPanel title="Automated monitoring" subtitle="Flags default off">
              <p>Daily monitoring: {String(monitoring.daily ?? false)}</p>
              <p>Weekly executive reports: {String(monitoring.weeklyReports ?? false)}</p>
              <p>Notifications: {String(monitoring.notifications ?? "flag_off")}</p>
              <p>GA4 sessions: {String(ga4Report.sessions ?? "Unknown")}</p>
              <p>GA4 users: {String(ga4Report.users ?? "Unknown")}</p>
              <p>GA4 page views: {String(ga4Report.pageViews ?? "Unknown")}</p>
              <p>GA4 stale: {ga4Report.stale === true ? "stale" : "fresh"}</p>
              <p>GA4 asOf: {String(ga4Report.asOf ?? "—")}</p>
              <p>GA4 syncedAt: {String(ga4Report.syncedAt ?? "—")}</p>
            </HqPanel>
          )}
        </>
      )}
    </HQLayout>
  );
};

export default MarketingSeoCommandCenterPage;
