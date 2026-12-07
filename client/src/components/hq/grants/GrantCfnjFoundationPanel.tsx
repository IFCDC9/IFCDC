import React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { grantsApi } from "../../../api/grantsApi";
import { HqPanel } from "../HqPanel";
import { HqLoading } from "../HqLoading";
import { useAuth } from "../../../auth/AuthContext";
import { isFounderRole } from "../../../auth/founderSession";
import { useGrantManage } from "../../../hooks/useGrantManage";

export const GrantCfnjFoundationPanel: React.FC = () => {
  const { user } = useAuth();
  const { canManage } = useGrantManage();
  const isFounder = isFounderRole(user?.role) || user?.enterpriseRole === "founder" || user?.role === "owner";
  const panel = useQuery({
    queryKey: ["grant-cfnj-foundation"],
    queryFn: grantsApi.cfnjFoundationPanel,
    staleTime: 60_000,
  });
  const attest = useMutation({
    mutationFn: (registered: boolean) => grantsApi.markCfnjAccountRegistered(registered),
    onSuccess: () => void panel.refetch(),
  });
  const sync = useMutation({
    mutationFn: grantsApi.syncCfnjPublicDiscovery,
    onSuccess: () => void panel.refetch(),
  });

  const data = panel.data;
  const flags = data?.foundation?.flags;
  const statuses = data?.foundation?.statuses ?? [];

  return (
    <HqPanel
      title="Private foundations — CFNJ (Foundant)"
      subtitle="Reusable Grant Center adapter. Not production-ready. HQ never auto-submits and never stores portal passwords."
    >
      {panel.isLoading && <HqLoading label="Loading CFNJ connection" />}
      {panel.isError && <p className="hq-muted-text">CFNJ panel unavailable.</p>}
      {data && (
        <>
          <p className="hq-muted-text" style={{ marginBottom: "0.75rem" }}>
            Connection statuses stay separate: Account Registered (Founder attestation), Public Discovery Connected (successful public HTML parse), Authenticated Synchronization Verified (official applicant API HTTP 200 only). Foundant GLM documents a grantmaker Data Set API — not an applicant API ({String(data.foundantApplicantApi?.publicApplicantApi ?? "UNVERIFIED")}).
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
            <span className="hq-chip">{statuses.includes("Account Registered") ? "Account Registered" : "Not Account Registered"}</span>
            <span className="hq-chip">{statuses.includes("Public Discovery Connected") ? "Public Discovery Connected" : "Public Discovery not connected"}</span>
            <span className="hq-chip">{statuses.includes("Authenticated Synchronization Verified") ? "Authenticated Synchronization Verified" : "Not Authenticated Synchronization Verified"}</span>
            <span className="hq-chip">sync flag {data.foundation?.syncFlagEnabled ? "on" : "off (default)"}</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", marginBottom: "0.85rem" }}>
            <a className="hq-btn hq-btn-sm hq-btn-primary" href={data.portal?.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} /> Open CFNJ Foundant portal
            </a>
            <a className="hq-btn hq-btn-sm hq-btn-secondary" href={data.discovery?.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} /> Open Find Grants
            </a>
            {isFounder && (
              <button type="button" className="hq-btn hq-btn-sm" onClick={() => attest.mutate(!flags?.accountRegistered)} disabled={attest.isPending}>
                {flags?.accountRegistered ? "Clear Account Registered" : "Mark Account Registered"}
              </button>
            )}
            {canManage && (
              <button type="button" className="hq-btn hq-btn-sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
                {sync.isPending ? "Public fetch…" : "Run public discovery (flag required)"}
              </button>
            )}
          </div>
          <p className="hq-muted-text">Support categories (names only, no live payroll): {(data.supportCategories?.financeBudgetCategories ?? []).join(", ") || "Unknown finance"} · HR {(data.supportCategories?.hrRoleCategories ?? []).slice(0, 8).join(", ") || "Unknown"}</p>
          <h4 style={{ margin: "0.85rem 0 0.4rem", color: "var(--hq-gold)" }}>Seed tracking</h4>
          <ul className="hq-muted-text">
            {(data.seedTracking ?? []).map((row) => (
              <li key={String(row.slug)}>
                {String(row.title)} — {String(row.public_facts)} Amount {String(row.amount_as_published ?? "Unknown")}.
                {row.packet_path ? ` Packet: ${String(row.packet_path)}` : " Packet: Unknown on this branch."}
              </li>
            ))}
          </ul>
          <h4 style={{ margin: "0.85rem 0 0.4rem", color: "var(--hq-gold)" }}>Public listings stored in Grant Center</h4>
          {(data.opportunities ?? []).length === 0 && <p className="hq-muted-text">No CFNJ rows yet. Enable GRANT_CENTER_CFNJ_SYNC_ENABLED to fetch public HTML.</p>}
          {(data.opportunities ?? []).map((opp) => (
            <div key={String(opp.id)} style={{ borderTop: "1px solid var(--hq-border, #333)", padding: "0.55rem 0" }}>
              <strong>{String(opp.title)}</strong>
              <p className="hq-muted-text" style={{ margin: "0.2rem 0 0" }}>
                Status {String(opp.status)} · opening {String(opp.openingDate)} · deadline {String(opp.deadline)} · access code {String(opp.accessCodePublic)} · tax class {String(opp.taxClassAsPublished)} · labels {(opp.rankingLabels as string[] | undefined)?.join(", ") || "none"}
              </p>
              <p className="hq-muted-text">Eligibility as published: {String(opp.eligibilityAsPublished)}</p>
            </div>
          ))}
        </>
      )}
    </HqPanel>
  );
};
