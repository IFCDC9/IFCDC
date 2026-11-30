import React, { useState } from "react";
import { ExternalLink, RefreshCw, Scale, Shield } from "lucide-react";
import HQLayout from "../../layouts/HQLayout";
import { HqPanel } from "../../components/hq/HqPanel";
import { StatusBadge } from "../../components/hq/StatusBadge";
import { HqLoading } from "../../components/hq/HqLoading";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Dashboard = {
  mark: {
    wordMark: string;
    serialNumber: string;
    internationalClass: string;
    website: string;
    publicDisplay: string;
    symbol: string;
    founderApprovedRegisteredSymbol: boolean;
    statusOverrideNote: string | null;
  };
  tsdr: {
    connectivity: "unverified" | "live_read";
    lastSuccessfulConnectivity?: "unverified" | "live_read";
    cachedReadUnverified?: boolean;
    apiKeyConfigured: boolean;
    lastLiveReadAt: string | null;
    lastAttemptAt: string | null;
    lastError: string | null;
    parsed: {
      statusText: string | null;
      registrationNumber: string | null;
      registrationDate: string | null;
    };
    publicTsdrUrl: string;
    publicAssignmentUrl: string;
    apiManagerUrl?: string;
    faqUrl?: string;
    bulkDataUrl?: string;
    keyGuidePdfUrl?: string;
  };
  odp?: {
    apiKeyConfigured: boolean;
    connectivity: "unverified" | "live_read";
    classification?: string;
    classificationLabel?: string;
    lastSuccessfulConnectivity?: "unverified" | "live_read";
    cachedReadUnverified?: boolean;
    lastLiveReadAt?: string | null;
    lastAttemptAt?: string | null;
    lastError: string | null;
    authProbe?: {
      label: string;
      classification: string;
      httpStatus: number | null;
      requestIdentifier: string | null;
      errorDetails: unknown;
      count: number | null;
      fetchedAt: string | null;
      path: string;
      error: string | null;
      bodyKind: string | null;
    };
    serialProbe?: {
      label: string;
      classification: string;
      httpStatus: number | null;
      requestIdentifier: string | null;
      errorDetails: unknown;
      count: number | null;
      fetchedAt: string | null;
      path: string;
      error: string | null;
      bodyKind: string | null;
    };
    publicUrl: string;
    manageKeyUrl: string;
    note: string;
  };
  souDeadline?: {
    dueAt: string | null;
    source: string | null;
    noticeOfAllowanceDate: string | null;
    noticeOfAllowanceAuthority?: string;
    noaVerificationMethod?: "live_tsdr_api" | "manual_founder_verification" | "unverified";
    noaVerificationLabel?: string;
    dueAtLabel?: string;
    dueAtAuthority?: string;
    grantedExtensionCount?: number;
    formula?: string;
    initialCalculatedDue?: string;
    confirmedNoaDefault?: string;
    recommendation?: string;
    recommendationAuthority?: string;
    ituFormsUrl?: string;
    alertWindows: number[];
    officialDocumentBundleStored: boolean;
    officialDocumentBundleVerification?: string;
    officialDocumentSha256?: string | null;
    officialDocumentBytes?: number | null;
  };
  registeredSymbolGate: { ok: boolean; reason: string };
  documents: Array<{
    id: string;
    title: string;
    document_code: string | null;
    official_date: string | null;
    source?: string;
    original_filename?: string | null;
    verification_status?: string | null;
  }>;
  deadlines: Array<{ id: string; label: string; due_at: string | null; notes: string | null }>;
  evidence: Array<{
    id: string;
    url: string;
    captured_at: string;
    http_status: number | null;
    sha256: string | null;
    title_excerpt: string | null;
    published: number;
  }>;
  forbidden: string[];
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/hq/intellectual-property${path}`, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      (data as { message?: string; error?: string }).message ||
        (data as { error?: string }).error ||
        "IP Center request failed",
    );
  }
  return data as T;
}

const IntellectualPropertyCenterPage: React.FC = () => {
  const client = useQueryClient();
  const [message, setMessage] = useState("");
  const [overrideNote, setOverrideNote] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("https://ifcdc.org/programs");
  const [deadlineLabel, setDeadlineLabel] = useState("");
  const [deadlineDue, setDeadlineDue] = useState("");
  const [importName, setImportName] = useState("");

  const query = useQuery({
    queryKey: ["ip-center"],
    queryFn: () => api<Dashboard>("/dashboard"),
    staleTime: 30_000,
    refetchInterval: false,
  });

  const applyDashboard = (data: { dashboard?: Dashboard; message?: string }) => {
    if (data.dashboard) client.setQueryData(["ip-center"], data.dashboard);
    setMessage(data.message || "");
  };

  const refresh = useMutation({
    mutationFn: () => api<{ message: string; dashboard: Dashboard }>("/tsdr/refresh", { method: "POST", body: "{}" }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "Refresh failed"),
  });
  const testTsdr = useMutation({
    mutationFn: () => api<{ message: string; dashboard: Dashboard }>("/tsdr/test", { method: "POST", body: "{}" }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "TSDR test failed"),
  });
  const testOdp = useMutation({
    mutationFn: () => api<{ message: string; dashboard: Dashboard }>("/odp/test", { method: "POST", body: "{}" }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "ODP test failed"),
  });
  const approve = useMutation({
    mutationFn: () =>
      api<{ message: string; dashboard: Dashboard }>("/symbol/approve-registered", {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "Approval failed"),
  });
  const revoke = useMutation({
    mutationFn: () => api<{ dashboard: Dashboard }>("/symbol/revoke-registered", { method: "POST", body: "{}" }),
    onSuccess: (data) => applyDashboard({ ...data, message: "Public mark returned to ℠." }),
    onError: (error) => setMessage(error instanceof Error ? error.message : "Revoke failed"),
  });
  const override = useMutation({
    mutationFn: () =>
      api<{ message: string; dashboard: Dashboard }>("/status-override", {
        method: "POST",
        body: JSON.stringify({ note: overrideNote }),
      }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "Override failed"),
  });
  const evidence = useMutation({
    mutationFn: () =>
      api<{ message: string; dashboard: Dashboard }>("/evidence", {
        method: "POST",
        body: JSON.stringify({ url: evidenceUrl }),
      }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "Capture failed"),
  });
  const publish = useMutation({
    mutationFn: (id: string) =>
      api<{ message: string; dashboard: Dashboard }>(`/evidence/${id}/publish`, {
        method: "POST",
        body: JSON.stringify({ published: true }),
      }),
    onSuccess: applyDashboard,
  });
  const importDoc = useMutation({
    mutationFn: (body: { fileName: string; base64: string }) =>
      api<{ message: string; dashboard: Dashboard }>("/documents/import", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "Import failed"),
  });
  const confirmNoa = useMutation({
    mutationFn: (id: string) =>
      api<{ message: string; dashboard: Dashboard }>(`/documents/${id}/confirm-noa`, {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      }),
    onSuccess: applyDashboard,
    onError: (error) => setMessage(error instanceof Error ? error.message : "NOA confirmation failed"),
  });
  const deadline = useMutation({
    mutationFn: () =>
      api<{ dashboard: Dashboard }>("/deadlines", {
        method: "POST",
        body: JSON.stringify({ label: deadlineLabel, dueAt: deadlineDue }),
      }),
    onSuccess: (data) => {
      applyDashboard({ ...data, message: "Deadline recorded for Founder tracking." });
      setDeadlineLabel("");
      setDeadlineDue("");
    },
  });

  const d = query.data;
  const liveProbe = d?.tsdr.connectivity === "live_read";
  const cachedTsdr = Boolean(d?.tsdr.cachedReadUnverified);

  return (
    <HQLayout
      title="Intellectual Property Management Center"
      subtitle="Founder-exclusive desk — USPTO TSDR read-only · IFCDC℠ until registration + Founder approval"
      auraModule="aura"
    >
      {query.isLoading && !d && <HqLoading message="Loading intellectual property desk…" />}
      {query.isError && (
        <p style={{ color: "var(--hq-danger)" }}>
          {query.error instanceof Error ? query.error.message : "This desk is Founder-exclusive."}
        </p>
      )}
      {message && <p className="hq-muted-text" style={{ marginBottom: "1rem" }}>{message}</p>}
      {d && (
        <>
          <div className="hq-kpi-grid hq-fade-in" style={{ marginBottom: "1.25rem" }}>
            <div className="hq-panel" style={{ padding: "1rem" }}>
              <div className="hq-muted-text">Public mark</div>
              <strong style={{ fontSize: "1.4rem" }}>{d.mark.publicDisplay}</strong>
            </div>
            <div className="hq-panel" style={{ padding: "1rem" }}>
              <div className="hq-muted-text">TSDR connection health</div>
              <StatusBadge label={liveProbe ? "live probe" : "unverified"} variant={liveProbe ? "success" : "warning"} />
              {cachedTsdr && <div className="hq-muted-text">Cached payload is not a live connection</div>}
            </div>
            <div className="hq-panel" style={{ padding: "1rem" }}>
              <div className="hq-muted-text">Serial (not a registration)</div>
              <strong>{d.mark.serialNumber}</strong>
              <div className="hq-muted-text">Class {d.mark.internationalClass}</div>
            </div>
          </div>

          <div className="hq-grid-2 hq-fade-in">
            <HqPanel title="USPTO TSDR (read-only)" subtitle="Authorized casestatus GET only · no TEAS · no payments">
              <p className="hq-muted-text">
                TSDR key: {d.tsdr.apiKeyConfigured ? "configured" : "missing"}. Connection health is the last probe
                ({d.tsdr.connectivity}), not a cached success. Last successful payload: {d.tsdr.lastLiveReadAt || "never"}.
                Last probe: {d.tsdr.lastAttemptAt || "never"}.
              </p>
              {!liveProbe && <p>{d.tsdr.lastError}</p>}
              <p>TSDR-reported status (last successful payload): {d.tsdr.parsed.statusText || "not stated (unverified or absent from last payload)"}</p>
              <p>Registration number: {d.tsdr.parsed.registrationNumber || "none on last live payload"}</p>
              <p>Registration date: {d.tsdr.parsed.registrationDate || "none on last live payload"}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
                <button type="button" className="hq-btn hq-btn-primary hq-btn-sm" disabled={testTsdr.isPending} onClick={() => testTsdr.mutate()}>
                  <RefreshCw size={14} /> Test TSDR connection
                </button>
                <button type="button" className="hq-btn hq-btn-secondary hq-btn-sm" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
                  Manual TSDR refresh
                </button>
                <a className="hq-btn hq-btn-secondary hq-btn-sm" href={d.tsdr.publicTsdrUrl} target="_blank" rel="noopener noreferrer">
                  Official TSDR <ExternalLink size={14} />
                </a>
                <a className="hq-btn hq-btn-secondary hq-btn-sm" href={d.tsdr.publicAssignmentUrl} target="_blank" rel="noopener noreferrer">
                  Assignment search <ExternalLink size={14} />
                </a>
              </div>
            </HqPanel>

            <HqPanel title="® symbol controls" subtitle="Default remains ℠ · serial is not registration">
              <p>{d.registeredSymbolGate.reason}</p>
              <p className="hq-muted-text">Founder approval on file: {d.mark.founderApprovedRegisteredSymbol ? "yes" : "no"}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
                <button type="button" className="hq-btn hq-btn-primary hq-btn-sm" disabled={approve.isPending} onClick={() => approve.mutate()}>
                  <Scale size={14} /> Founder approve ®
                </button>
                <button type="button" className="hq-btn hq-btn-secondary hq-btn-sm" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
                  Return to ℠
                </button>
              </div>
              <label className="hq-muted-text" style={{ display: "block", marginTop: "1rem" }}>
                Status override note (does not mark Connected)
                <textarea value={overrideNote} onChange={(e) => setOverrideNote(e.target.value)} rows={3} style={{ width: "100%", marginTop: "0.35rem" }} />
              </label>
              <button type="button" className="hq-btn hq-btn-secondary hq-btn-sm" disabled={override.isPending} onClick={() => override.mutate()}>
                Save Founder override
              </button>
              {d.mark.statusOverrideNote && <p className="hq-muted-text">Current note: {d.mark.statusOverrideNote}</p>}
            </HqPanel>

            <HqPanel title="Official documents" subtitle="TSDR casedocs metadata · Founder-only manual import while TSDR API is unavailable">
              <p className="hq-muted-text">
                Official document bundle: {d.souDeadline?.officialDocumentBundleStored ? "stored under HQ data/ip/99748115" : "unverified"}.
                Verification: {d.souDeadline?.officialDocumentBundleVerification || "unverified"}.
                {d.souDeadline?.officialDocumentSha256
                  ? ` SHA-256 ${d.souDeadline.officialDocumentSha256.slice(0, 12)}… (${d.souDeadline.officialDocumentBytes ?? 0} bytes).`
                  : " XML/metadata may exist while the PDF GET remains unverified."}
              </p>
              <p className="hq-muted-text">
                Founder import records source=manual_founder_import with capture date, original filename, SHA-256, and size. PDF/XML magic-byte checks only — no virus-scan service is wired in HQ. Imported files are never treated as a live TSDR API read. Does not fabricate first use.
              </p>
              <label className="hq-muted-text" style={{ display: "block", marginTop: "0.75rem" }}>
                Import official USPTO PDF or XML
                <input
                  type="file"
                  accept=".pdf,.xml,application/pdf,text/xml,application/xml"
                  style={{ display: "block", marginTop: "0.35rem" }}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const raw = String(reader.result ?? "");
                      const base64 = raw.includes(",") ? raw.split(",")[1] : raw;
                      setImportName(file.name);
                      importDoc.mutate({ fileName: file.name, base64 });
                    };
                    reader.readAsDataURL(file);
                    event.target.value = "";
                  }}
                />
              </label>
              {importName && <p className="hq-muted-text">Last selected: {importName}</p>}
              <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                {d.documents.map((doc) => (
                  <li key={doc.id}>
                    {doc.title} {doc.document_code ? `(${doc.document_code})` : ""} {doc.official_date || ""}{" "}
                    {doc.source === "manual_founder_import" ? "· Founder import" : ""}{" "}
                    {doc.source === "tsdr_casedocs_pdf" || String(doc.source || "").includes("tsdr.uspto.gov")
                      ? "· Live TSDR API / casedocs metadata"
                      : ""}{" "}
                    {doc.verification_status === "founder_confirmed"
                      ? "· Manual Founder verification"
                      : doc.verification_status === "live_read"
                        ? "· Live TSDR API verification"
                        : ""}{" "}
                    {doc.original_filename ? `· ${doc.original_filename}` : ""}
                    {doc.source === "manual_founder_import" && doc.verification_status !== "founder_confirmed" && (
                      <button
                        type="button"
                        className="hq-btn hq-btn-secondary hq-btn-sm"
                        style={{ marginLeft: "0.5rem" }}
                        disabled={confirmNoa.isPending}
                        onClick={() => confirmNoa.mutate(doc.id)}
                      >
                        Founder confirm official NOA
                      </button>
                    )}
                  </li>
                ))}
                {!d.documents.length && <li className="hq-muted-text">No document index stored until a live TSDR documents read succeeds. Use the public TSDR Documents tab while unverified, or Founder-import an official PDF/XML.</li>}
              </ul>
            </HqPanel>

            <HqPanel title="Open Data Portal (separate from TSDR)" subtitle="Trademark Decisions and Proceedings · X-API-KEY">
              <StatusBadge
                label={d.odp?.classificationLabel || (d.odp?.connectivity === "live_read" ? "live probe" : "unverified")}
                variant={d.odp?.connectivity === "live_read" ? "success" : d.odp?.classification === "authentication_failed" ? "danger" : "warning"}
              />
              <p className="hq-muted-text">
                ODP key: {d.odp?.apiKeyConfigured ? "configured" : "missing"}. Independent of TSDR. JSON HTTP 404 is connected-empty
                only with documented empty-search evidence. HTTP 200 is connected only after search-envelope validation. Auth and
                serial results stay separate.
              </p>
              <p>
                <strong>Auth probe</strong> ({d.odp?.authProbe?.path || "GET /api/v1/trademark/decision-proceeding/search?limit=1"}):{" "}
                {d.odp?.authProbe?.label || "unverified"}. HTTP {d.odp?.authProbe?.httpStatus ?? "none"}. body {d.odp?.authProbe?.bodyKind || "unknown"}.
                requestIdentifier {d.odp?.authProbe?.requestIdentifier || "none"}.
              </p>
              {d.odp?.authProbe?.error && <p>{d.odp.authProbe.error}</p>}
              <p>
                <strong>Serial 99748115</strong> ({d.odp?.serialProbe?.path || "GET …/search?q=serialNumber:99748115&offset=0&limit=25"}):{" "}
                {d.odp?.serialProbe?.label || "not probed (auth must succeed first)"}. HTTP {d.odp?.serialProbe?.httpStatus ?? "none"}. body{" "}
                {d.odp?.serialProbe?.bodyKind || "unknown"}. requestIdentifier {d.odp?.serialProbe?.requestIdentifier || "none"}. Count{" "}
                {d.odp?.serialProbe?.count ?? "n/a"}.
              </p>
              {d.odp?.serialProbe?.error && <p>{d.odp.serialProbe.error}</p>}
              {d.odp?.connectivity !== "live_read" && d.odp?.lastError && <p>{d.odp.lastError}</p>}
              <p className="hq-muted-text">{d.odp?.note}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
                <button type="button" className="hq-btn hq-btn-primary hq-btn-sm" disabled={testOdp.isPending} onClick={() => testOdp.mutate()}>
                  Test ODP connection
                </button>
                <a className="hq-btn hq-btn-secondary hq-btn-sm" href={d.odp?.publicUrl} target="_blank" rel="noopener noreferrer">
                  ODP Trademark Decisions <ExternalLink size={14} />
                </a>
                <a className="hq-btn hq-btn-secondary hq-btn-sm" href={d.odp?.manageKeyUrl} target="_blank" rel="noopener noreferrer">
                  Manage ODP key <ExternalLink size={14} />
                </a>
              </div>
            </HqPanel>

            <HqPanel title="Deadlines" subtitle="Confirmed USPTO facts vs calculated TMEP windows vs recommendations">
              <p>
                <strong>NOA verification:</strong> {d.souDeadline?.noaVerificationLabel || "unverified"} ({d.souDeadline?.noaVerificationMethod || "unverified"}).
              </p>
              <p>
                <strong>Confirmed USPTO:</strong> Notice of Allowance date {d.souDeadline?.noticeOfAllowanceDate || "not on last live TSDR payload"} ({d.souDeadline?.noticeOfAllowanceAuthority || "unverified"}).
              </p>
              <p>
                <strong>Calculated deadline:</strong> {d.souDeadline?.dueAtLabel || d.souDeadline?.dueAt || "unverified"} ({d.souDeadline?.dueAtAuthority || "unverified"}).
                Granted extensions counted: {d.souDeadline?.grantedExtensionCount ?? 0} (granted only — pending/filed extensions do not add six months). Source: {d.souDeadline?.source || "none"}.
              </p>
              <p className="hq-muted-text">
                Recorded official NOA {d.souDeadline?.confirmedNoaDefault} → initial calculated due {d.souDeadline?.initialCalculatedDue} with zero granted extensions (TMEP 1108.01). Calculated dates stay labeled calculated. They are not USPTO-stated filing-requirement text unless the TSDR payload includes that due date.
              </p>
              <p className="hq-muted-text">{d.souDeadline?.formula}</p>
              <p>
                <strong>Recommendation:</strong> {d.souDeadline?.recommendation} ({d.souDeadline?.recommendationAuthority || "recommendation"}).
              </p>
              {d.souDeadline?.ituFormsUrl && (
                <p className="hq-muted-text">
                  <a href={d.souDeadline.ituFormsUrl} target="_blank" rel="noopener noreferrer">USPTO Intent-to-Use forms</a>
                </p>
              )}
              <p className="hq-muted-text">Alert windows: {(d.souDeadline?.alertWindows || [30, 14, 7]).join(", ")} days before a calculated due date from a live TSDR NOA or a Founder-confirmed official NOA while TSDR is down. Founder-entered rows below are tracking notes only.</p>
              <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                {d.deadlines.map((item) => (
                  <li key={item.id}>
                    {item.label} {item.due_at ? `· ${item.due_at}` : ""}
                  </li>
                ))}
                {!d.deadlines.length && <li className="hq-muted-text">No Founder-entered deadlines yet.</li>}
              </ul>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
                <input value={deadlineLabel} onChange={(e) => setDeadlineLabel(e.target.value)} placeholder="Deadline label" />
                <input type="date" value={deadlineDue} onChange={(e) => setDeadlineDue(e.target.value)} />
                <button type="button" className="hq-btn hq-btn-secondary hq-btn-sm" disabled={!deadlineLabel || deadline.isPending} onClick={() => deadline.mutate()}>
                  Add
                </button>
              </div>
            </HqPanel>

            <HqPanel title="Use evidence archive" subtitle="Genuine ifcdc.org pages only · no fabricated first-use dates">
              <p className="hq-muted-text">
                Class 041 on the application is academic mentoring for charitable purposes. Capture only pages already published on ifcdc.org (home, programs/youth & mentorship). Do not invent academic-mentoring claims.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                <input value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} style={{ minWidth: "16rem" }} />
                <button type="button" className="hq-btn hq-btn-primary hq-btn-sm" disabled={evidence.isPending} onClick={() => evidence.mutate()}>
                  Capture ifcdc.org
                </button>
              </div>
              <table className="hq-table" style={{ marginTop: "0.75rem" }}>
                <thead>
                  <tr>
                    <th>URL</th>
                    <th>Captured</th>
                    <th>HTTP</th>
                    <th>Publish</th>
                  </tr>
                </thead>
                <tbody>
                  {d.evidence.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <a href={row.url} target="_blank" rel="noopener noreferrer">{row.url}</a>
                        {row.title_excerpt ? <div className="hq-muted-text">{row.title_excerpt}</div> : null}
                      </td>
                      <td>{row.captured_at}</td>
                      <td>{row.http_status ?? "—"}</td>
                      <td>
                        {row.published ? (
                          "Published"
                        ) : (
                          <button type="button" className="hq-btn hq-btn-sm hq-btn-ghost" onClick={() => publish.mutate(row.id)}>
                            Founder publish
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </HqPanel>

            <HqPanel title="Forbidden from this desk" subtitle="Architecture freeze · no USPTO writes">
              <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                {d.forbidden.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className="hq-muted-text" style={{ marginTop: "0.75rem" }}>
                <Shield size={14} /> Website: {d.mark.website}. Notifications use existing @ifcdc/notifications. No new microservice.
              </p>
            </HqPanel>
          </div>
        </>
      )}
    </HQLayout>
  );
};

export default IntellectualPropertyCenterPage;
