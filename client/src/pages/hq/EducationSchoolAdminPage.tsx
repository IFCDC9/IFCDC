import React, { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import HQLayout from "../../layouts/HQLayout";
import { educationApi } from "../../api/educationApi";
import { HqPanel } from "../../components/hq/HqPanel";
import { HqLoading } from "../../components/hq/HqLoading";
import { StatusBadge } from "../../components/hq/StatusBadge";

const SCHOOL_KEYS = ["technology", "barbering", "cosmetology"] as const;
type SchoolKey = (typeof SCHOOL_KEYS)[number];

const DOMAINS: { id: string; label: string; hint: string }[] = [
  { id: "curriculum", label: "Curriculum", hint: "Proposed outlines only. Not an approved catalog." },
  { id: "programs", label: "Programs", hint: "Proposed program notes. Clock hours cited in catalog remain regulatory drafts." },
  { id: "staffing", label: "Staffing", hint: "Named instructors Unknown until hired and licensed as required." },
  { id: "facilities", label: "Facilities", hint: "Lease and square footage Unknown unless Founder records them here as proposed." },
  { id: "equipment", label: "Equipment", hint: "Inventory Unknown until purchased. Do not invent Board minimums as on-hand." },
  { id: "licensing", label: "Licensing", hint: "Not submitted. Software notes are not a PCS, Board school license, or ETPL listing." },
  { id: "budgets", label: "Budgets", hint: "Proposed categories. Not an appropriation. Do not spend from this plan." },
  { id: "grants", label: "Grants", hint: "Restricted awards ≠ payroll. No pre-award spend. Not school funding claims." },
  { id: "administrativePlanning", label: "Administrative planning", hint: "Internal Founder notes for this school only." },
];

const EMPTY_DOMAINS: Record<string, string> = Object.fromEntries(DOMAINS.map((d) => [d.id, ""]));

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

const EducationSchoolAdminPage: React.FC = () => {
  const { schoolKey: rawKey } = useParams();
  const schoolKey = String(rawKey ?? "").toLowerCase() as SchoolKey;
  const valid = (SCHOOL_KEYS as readonly string[]).includes(schoolKey);
  const qc = useQueryClient();
  const queryKey = ["education-school-admin", schoolKey];
  const schoolQuery = useQuery({
    queryKey,
    queryFn: () => educationApi.school(schoolKey),
    enabled: valid,
    staleTime: 10_000,
  });
  const data = asRecord(schoolQuery.data);
  const plan = asRecord(data.plan);
  const savedDomains = asRecord(plan.domains);
  const pcsWorkspace = asRecord(data.pcsWorkspace);
  const pcsEnabled = pcsWorkspace.enabled === true;
  const pcsSections = Array.isArray(pcsWorkspace.sections) ? (pcsWorkspace.sections as Record<string, unknown>[]) : [];
  const savedPcs = asRecord(pcsWorkspace.package);
  const citations = Array.isArray(pcsWorkspace.citations) ? (pcsWorkspace.citations as Record<string, unknown>[]) : [];
  const [draft, setDraft] = useState<Record<string, string>>(EMPTY_DOMAINS);
  const [pcsDraft, setPcsDraft] = useState<Record<string, string>>({});
  const [tab, setTab] = useState(DOMAINS[0].id);
  const [workspace, setWorkspace] = useState<"admin" | "pcs">("admin");
  const [pcsTab, setPcsTab] = useState("operationalPlan");

  useEffect(() => {
    const next = { ...EMPTY_DOMAINS };
    for (const d of DOMAINS) {
      next[d.id] = String(savedDomains[d.id] ?? "");
    }
    setDraft(next);
    const nextPcs: Record<string, string> = {};
    for (const s of pcsSections) {
      const id = String(s.id ?? "");
      if (id) nextPcs[id] = String(savedPcs[id] ?? "");
    }
    setPcsDraft(nextPcs);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hydrate when server plan identity changes
  }, [plan.updatedAt, schoolKey, schoolQuery.dataUpdatedAt]);

  useEffect(() => {
    setWorkspace(schoolKey === "technology" ? "pcs" : "admin");
  }, [schoolKey]);

  const saveMut = useMutation({
    mutationFn: () => educationApi.saveSchoolPlan(schoolKey, draft),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });
  const savePcsMut = useMutation({
    mutationFn: () => educationApi.savePcsPackage(schoolKey, pcsDraft),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });
  const exportQueryKey = ["education-pcs-exports", schoolKey];
  const exportsQuery = useQuery({
    queryKey: exportQueryKey,
    queryFn: () => educationApi.pcsExportVersions(schoolKey),
    enabled: valid && schoolKey === "technology",
    staleTime: 10_000,
  });
  const exportMut = useMutation({
    mutationFn: () => educationApi.exportPcsPackage(schoolKey),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: exportQueryKey });
    },
  });
  const barbExportQueryKey = ["education-school-package-exports", schoolKey];
  const barbExportsQuery = useQuery({
    queryKey: barbExportQueryKey,
    queryFn: () => educationApi.schoolPackageVersions(schoolKey),
    enabled: valid && schoolKey === "barbering",
    staleTime: 10_000,
  });
  const barbExportMut = useMutation({
    mutationFn: () => educationApi.exportSchoolPackage(schoolKey),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: barbExportQueryKey });
    },
  });
  const barbersApp = asRecord(data.barbersAppResource);

  const schoolName = String(data.schoolName ?? `IFCDC School of ${schoolKey}`);
  const title = valid ? schoolName : "Unknown proposed school";
  const otherSchools = SCHOOL_KEYS.filter((k) => k !== schoolKey);
  const domainMeta = useMemo(() => DOMAINS.find((d) => d.id === tab) ?? DOMAINS[0], [tab]);
  const pcsMeta = useMemo(
    () => pcsSections.find((s) => String(s.id) === pcsTab) ?? pcsSections[0],
    [pcsSections, pcsTab],
  );

  return (
    <HQLayout
      title={title}
      subtitle="Independent school administration · PROPOSED — NOT APPROVED · not NJ approval, ETPL, enrollment, tuition, or credentials"
      auraModule="education"
    >
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "1rem" }}>
        <Link to="/hq/education" className="hq-btn hq-btn-sm hq-btn-ghost">
          <ArrowLeft size={14} /> Education Center
        </Link>
        {SCHOOL_KEYS.map((k) => (
          <Link
            key={k}
            to={`/hq/education/schools/${k}`}
            className={`hq-btn hq-btn-sm ${k === schoolKey ? "hq-btn-primary" : "hq-btn-ghost"}`}
          >
            {k === "technology" ? "Technology" : k === "barbering" ? "Barbering" : "Cosmetology"}
          </Link>
        ))}
      </div>

      {!valid ? (
        <HqPanel title="Unknown school key" subtitle="Only three proposed schools exist">
          <p style={{ color: "var(--hq-text-muted)" }}>
            Use Technology, Barbering, or Cosmetology. Schools remain PROPOSED — NOT APPROVED.
          </p>
        </HqPanel>
      ) : schoolQuery.isLoading && !schoolQuery.data ? (
        <HqLoading message="Loading proposed school dashboard…" />
      ) : data.error && !data.schoolKey ? (
        <HqPanel title="School dashboard unavailable" subtitle="HQ Founder session required">
          <p style={{ color: "var(--hq-text-muted)" }}>{String(data.error)}</p>
        </HqPanel>
      ) : (
        <>
          {pcsWorkspace.hold ? (
            <HqPanel title="Barbering and Cosmetology — ON HOLD" subtitle="Founder directive 2026-12-02">
              <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>{String(pcsWorkspace.hold)}</p>
              <StatusBadge label="ON HOLD" variant="gold" />
            </HqPanel>
          ) : null}

          <HqPanel title="Proposed — not approved" subtitle={`Independent of ${otherSchools.join(" and ")}`}>
            <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>
              {String(data.regulator ?? "")}. Public enrollment, live tuition, official transcripts, credentials, and real
              student records stay blocked. Saving a plan is Founder-only internal administration — not a license.
              {pcsEnabled ? " Instructional model: 100% ONLINE (proposed). Not submitted to NJDOL/NJDOE/ETPL." : ""}
            </p>
            <StatusBadge label="PROPOSED — NOT APPROVED" variant="gold" />
            {plan.updatedAt ? (
              <p style={{ color: "var(--hq-text-muted)", fontSize: "0.8rem", marginTop: "0.5rem" }}>
                Last saved {String(plan.updatedAt)} · {String(plan.updatedByRole ?? "")}
              </p>
            ) : (
              <p style={{ color: "var(--hq-text-muted)", fontSize: "0.8rem", marginTop: "0.5rem" }}>No plan saved yet.</p>
            )}
          </HqPanel>

          {pcsEnabled ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", margin: "1rem 0" }}>
              <button
                type="button"
                className={`hq-btn hq-btn-sm ${workspace === "pcs" ? "hq-btn-primary" : "hq-btn-ghost"}`}
                onClick={() => setWorkspace("pcs")}
              >
                PCS Application Package
              </button>
              <button
                type="button"
                className={`hq-btn hq-btn-sm ${workspace === "admin" ? "hq-btn-primary" : "hq-btn-ghost"}`}
                onClick={() => setWorkspace("admin")}
              >
                School administration
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", margin: "1rem 0" }}>
              {DOMAINS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`hq-btn hq-btn-sm ${tab === d.id ? "hq-btn-primary" : "hq-btn-ghost"}`}
                  onClick={() => setTab(d.id)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          )}

          {pcsEnabled && workspace === "pcs" ? (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", margin: "0 0 1rem" }}>
                {pcsSections.map((s) => (
                  <button
                    key={String(s.id)}
                    type="button"
                    className={`hq-btn hq-btn-sm ${pcsTab === String(s.id) ? "hq-btn-primary" : "hq-btn-ghost"}`}
                    onClick={() => setPcsTab(String(s.id))}
                  >
                    {String(s.number)}. {String(s.label)}
                  </button>
                ))}
              </div>
              <div className="hq-grid-2 hq-fade-in">
                <HqPanel
                  title={`${pcsMeta ? String(pcsMeta.number) + ". " : ""}${pcsMeta ? String(pcsMeta.label) : "PCS section"}`}
                  subtitle="Founder-only proposed text · persists in hq_edu_admin_plans · not a filing"
                >
                  <label style={{ display: "block", color: "var(--hq-text-muted)", fontSize: "0.8rem", marginBottom: "0.35rem" }}>
                    Proposed PCS section (Founder)
                  </label>
                  <textarea
                    className="hq-input"
                    rows={16}
                    value={pcsDraft[pcsTab] ?? ""}
                    onChange={(e) => setPcsDraft((prev) => ({ ...prev, [pcsTab]: e.target.value }))}
                    placeholder="Proposed package text. Not submitted."
                  />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.75rem" }}>
                    <button
                      type="button"
                      className="hq-btn hq-btn-sm hq-btn-primary"
                      onClick={() => savePcsMut.mutate()}
                      disabled={savePcsMut.isPending}
                    >
                      {savePcsMut.isPending ? "Saving…" : "Save PCS package"}
                    </button>
                    <button
                      type="button"
                      className="hq-btn hq-btn-sm hq-btn-ghost"
                      onClick={() => exportMut.mutate()}
                      disabled={exportMut.isPending}
                    >
                      {exportMut.isPending ? "Exporting…" : "Export Complete PCS Package (PDF + DOCX)"}
                    </button>
                  </div>
                  {savePcsMut.isError ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>Save failed. Confirm Founder HQ session.</p>
                  ) : null}
                  {savePcsMut.isSuccess ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>
                      Proposed PCS package saved. Reload keeps Technology only. Not submitted.
                    </p>
                  ) : null}
                  {exportMut.isError ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>Export failed. Founder HQ session required.</p>
                  ) : null}
                  {exportMut.isSuccess ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>
                      Version {String(asRecord(exportMut.data).versionNumber ?? "")} stored. PROPOSED — NOT APPROVED. Not submitted.
                    </p>
                  ) : null}
                  {Array.isArray(asRecord(exportsQuery.data).versions) && (asRecord(exportsQuery.data).versions as unknown[]).length > 0 ? (
                    <div style={{ marginTop: "0.85rem" }}>
                      <p style={{ color: "var(--hq-text-muted)", fontSize: "0.8rem" }}>
                        Version history (prior copies kept). Authenticated download for this Founder session.
                      </p>
                      <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
                        {(asRecord(exportsQuery.data).versions as Record<string, unknown>[]).map((v) => (
                          <li key={String(v.versionId)} style={{ marginBottom: "0.35rem", fontSize: "0.85rem" }}>
                            v{String(v.versionNumber)} · {String(v.createdAt)} · {String(v.watermark)}
                            {" "}
                            <button
                              type="button"
                              className="hq-btn hq-btn-sm hq-btn-ghost"
                              onClick={() => void educationApi.downloadPcsExport(schoolKey, String(v.versionId), "pdf")}
                            >
                              PDF
                            </button>
                            <button
                              type="button"
                              className="hq-btn hq-btn-sm hq-btn-ghost"
                              onClick={() => void educationApi.downloadPcsExport(schoolKey, String(v.versionId), "docx")}
                            >
                              Word
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </HqPanel>
                <HqPanel title="Legal citations" subtitle="Official URLs · not legal advice">
                  <p style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                    {String(pcsWorkspace.identityRule ?? "")} N.J.A.C. 12:41-2.3 excepts solely distance-learning schools from
                    the pre-approval site visit — not automatically from address, bond, BRC, or 12:41-2.2 exhibits.
                  </p>
                  <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem" }}>
                    {citations.map((c) => (
                      <li key={String(c.url)} style={{ marginBottom: "0.45rem" }}>
                        <a href={String(c.url)} target="_blank" rel="noreferrer" style={{ color: "var(--hq-gold)" }}>
                          {String(c.title)}
                        </a>
                        <div style={{ color: "var(--hq-text-muted)", fontSize: "0.8rem" }}>{String(c.note ?? "")}</div>
                      </li>
                    ))}
                  </ul>
                </HqPanel>
              </div>
            </>
          ) : (
            <>
              {pcsEnabled ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", margin: "0 0 1rem" }}>
                  {DOMAINS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={`hq-btn hq-btn-sm ${tab === d.id ? "hq-btn-primary" : "hq-btn-ghost"}`}
                      onClick={() => setTab(d.id)}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="hq-grid-2 hq-fade-in">
                <HqPanel title={domainMeta.label} subtitle={domainMeta.hint}>
                  <label style={{ display: "block", color: "var(--hq-text-muted)", fontSize: "0.8rem", marginBottom: "0.35rem" }}>
                    Proposed notes (Founder)
                  </label>
                  <textarea
                    className="hq-input"
                    rows={12}
                    value={draft[tab] ?? ""}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [tab]: e.target.value }))}
                    placeholder={`Proposed ${domainMeta.label.toLowerCase()} for ${schoolName}. Not approved.`}
                  />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.75rem" }}>
                    <button
                      type="button"
                      className="hq-btn hq-btn-sm hq-btn-primary"
                      onClick={() => saveMut.mutate()}
                      disabled={saveMut.isPending}
                    >
                      {saveMut.isPending ? "Saving…" : "Save proposed plan"}
                    </button>
                    {schoolKey === "barbering" ? (
                      <button
                        type="button"
                        className="hq-btn hq-btn-sm hq-btn-ghost"
                        onClick={() => barbExportMut.mutate()}
                        disabled={barbExportMut.isPending}
                      >
                        {barbExportMut.isPending
                          ? "Exporting…"
                          : "Export Complete Barbering School Package (PDF + Word)"}
                      </button>
                    ) : null}
                  </div>
                  {saveMut.isError ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>Save failed. Confirm Founder HQ session.</p>
                  ) : null}
                  {saveMut.isSuccess ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>Proposed plan saved. Reload keeps this school only.</p>
                  ) : null}
                  {asRecord(saveMut.data).error ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>{String(asRecord(saveMut.data).error)}</p>
                  ) : null}
                  {barbExportMut.isError ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>Export failed. Founder HQ session required.</p>
                  ) : null}
                  {barbExportMut.isSuccess ? (
                    <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>
                      Version {String(asRecord(barbExportMut.data).versionNumber ?? "")} stored. PROPOSED — NOT APPROVED. Not submitted to the Board.
                    </p>
                  ) : null}
                  {schoolKey === "barbering" &&
                  Array.isArray(asRecord(barbExportsQuery.data).versions) &&
                  (asRecord(barbExportsQuery.data).versions as unknown[]).length > 0 ? (
                    <div style={{ marginTop: "0.85rem" }}>
                      <p style={{ color: "var(--hq-text-muted)", fontSize: "0.8rem" }}>
                        Barbering version history (independent of Technology PCS). Prior copies kept.
                      </p>
                      <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
                        {(asRecord(barbExportsQuery.data).versions as Record<string, unknown>[]).map((v) => (
                          <li key={String(v.versionId)} style={{ marginBottom: "0.35rem", fontSize: "0.85rem" }}>
                            v{String(v.versionNumber)} · {String(v.createdAt)} · {String(v.watermark)}{" "}
                            <button
                              type="button"
                              className="hq-btn hq-btn-sm hq-btn-ghost"
                              onClick={() =>
                                void educationApi.downloadSchoolPackageExport(schoolKey, String(v.versionId), "pdf")
                              }
                            >
                              PDF
                            </button>
                            <button
                              type="button"
                              className="hq-btn hq-btn-sm hq-btn-ghost"
                              onClick={() =>
                                void educationApi.downloadSchoolPackageExport(schoolKey, String(v.versionId), "docx")
                              }
                            >
                              Word
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </HqPanel>

                <HqPanel title="Catalog (read-only)" subtitle="Not enrollment">
                  <p style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                    Programs listed here are catalog drafts. They are not public offerings.
                  </p>
                  <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                    {(Array.isArray(data.catalogPrograms) ? data.catalogPrograms : []).map((p: Record<string, unknown>) => (
                      <li key={String(p.code ?? p.title)}>
                        {String(p.title)} · {String(p.clockHours ?? p.clock_hours_note ?? "hours Unknown")}
                      </li>
                    ))}
                  </ul>
                  {Array.isArray(data.compliance) && data.compliance.length > 0 ? (
                    <>
                      <h3 style={{ color: "var(--hq-gold)", marginTop: "1rem" }}>Readiness items</h3>
                      <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                        {(data.compliance as Record<string, unknown>[]).map((c) => (
                          <li key={String(c.id)}>
                            {String(c.title)} · {String(c.status)}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {schoolKey === "barbering" && barbersApp.product ? (
                    <>
                      <h3 style={{ color: "var(--hq-gold)", marginTop: "1rem" }}>Barbers App (supplemental resource)</h3>
                      <p style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                        {String(barbersApp.label ?? "")} Booking, payments, and storefront remain untouched.
                      </p>
                      <p style={{ fontSize: "0.85rem" }}>
                        <Link to={String(barbersApp.hqEmbedPath ?? "/app/barbershop")} style={{ color: "var(--hq-gold)" }}>
                          Open IFCDC Barbers App
                        </Link>
                        {" · "}
                        <Link to={String(barbersApp.softwareDivisionPath ?? "/hq/software")} style={{ color: "var(--hq-gold)" }}>
                          Software Division
                        </Link>
                      </p>
                      <p style={{ color: "var(--hq-text-muted)", fontSize: "0.75rem" }}>
                        Workspace path: {String(barbersApp.workspacePath ?? "Apps/IFCDC-BARBERS-APP/")}
                      </p>
                    </>
                  ) : null}
                </HqPanel>
              </div>
            </>
          )}
        </>
      )}
    </HQLayout>
  );
};

export default EducationSchoolAdminPage;
