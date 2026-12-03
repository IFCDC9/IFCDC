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
  const [draft, setDraft] = useState<Record<string, string>>(EMPTY_DOMAINS);
  const [tab, setTab] = useState(DOMAINS[0].id);

  useEffect(() => {
    const next = { ...EMPTY_DOMAINS };
    for (const d of DOMAINS) {
      next[d.id] = String(savedDomains[d.id] ?? "");
    }
    setDraft(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hydrate when server plan identity changes
  }, [plan.updatedAt, schoolKey, schoolQuery.dataUpdatedAt]);

  const saveMut = useMutation({
    mutationFn: () => educationApi.saveSchoolPlan(schoolKey, draft),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });

  const schoolName = String(data.schoolName ?? `IFCDC School of ${schoolKey}`);
  const title = valid ? schoolName : "Unknown proposed school";
  const otherSchools = SCHOOL_KEYS.filter((k) => k !== schoolKey);
  const domainMeta = useMemo(() => DOMAINS.find((d) => d.id === tab) ?? DOMAINS[0], [tab]);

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
          <HqPanel title="Proposed — not approved" subtitle={`Independent of ${otherSchools.join(" and ")}`}>
            <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>
              {String(data.regulator ?? "")}. Public enrollment, live tuition, official transcripts, credentials, and real
              student records stay blocked. Saving a plan is Founder-only internal administration — not a license.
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
            </HqPanel>
          </div>
        </>
      )}
    </HQLayout>
  );
};

export default EducationSchoolAdminPage;
