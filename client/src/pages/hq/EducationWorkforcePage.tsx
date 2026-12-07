import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Building2,
  GraduationCap,
  Scale,
  Shield,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import HQLayout from "../../layouts/HQLayout";
import { educationApi } from "../../api/educationApi";
import { KpiCard } from "../../components/hq/KpiCard";
import { HqPanel } from "../../components/hq/HqPanel";
import { HqLoading } from "../../components/hq/HqLoading";
import { StatusBadge } from "../../components/hq/StatusBadge";

type TabId =
  | "overview"
  | "schools"
  | "sis"
  | "lms"
  | "compliance"
  | "funding"
  | "operations"
  | "aura";

const TABS: { id: TabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "schools", label: "Schools & programs" },
  { id: "sis", label: "SIS / enrollment" },
  { id: "lms", label: "LMS & curriculum" },
  { id: "compliance", label: "Licensing" },
  { id: "funding", label: "Grants & budgets" },
  { id: "operations", label: "Hours / exams / placement" },
  { id: "aura", label: "AURA intelligence" },
];

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

const EducationWorkforcePage: React.FC = () => {
  const [tab, setTab] = useState<TabId>("overview");
  const qc = useQueryClient();
  const dashboard = useQuery({ queryKey: ["education-dashboard"], queryFn: educationApi.dashboard, staleTime: 15_000 });
  const dash = dashboard.data ?? {};
  const students = asList<Record<string, unknown>>(dash.students);
  const programs = asList<Record<string, unknown>>(dash.programs);
  const schools = asList<Record<string, unknown>>(dash.schools);
  const firstStudent = String(students[0]?.id ?? "");
  const firstProgram = String(programs[0]?.id ?? "");

  const invalidate = () => void qc.invalidateQueries({ queryKey: ["education-dashboard"] });

  const attendMut = useMutation({
    mutationFn: () =>
      educationApi.attendance({
        student_id: firstStudent,
        program_id: firstProgram,
        session_date: new Date().toISOString().slice(0, 10),
        clock_hours: 1,
      }),
    onSuccess: invalidate,
  });
  const examMut = useMutation({
    mutationFn: () =>
      educationApi.exam({ student_id: firstStudent, program_id: firstProgram, title: "Internal quiz", score: 80 }),
    onSuccess: invalidate,
  });
  const tuitionMut = useMutation({
    mutationFn: () => educationApi.tryTuition({ student_id: firstStudent, amount_cents: 100 }),
  });
  const transcriptMut = useMutation({
    mutationFn: () => educationApi.tryTranscript({ student_id: firstStudent }),
  });

  const founderPreview = dash.founderPreview === true || dash.enabled === false;
  const disabled = Boolean(dash.error) && !founderPreview;
  const identity = (dash.identity as Record<string, unknown>) ?? {};
  const funding = (dash.funding as Record<string, unknown>) ?? {};
  const gates = (dash.gates as Record<string, unknown>) ?? {};
  const aura = (dash.aura as Record<string, unknown>) ?? {};
  const barbers = (dash.barbersReadOnly as Record<string, unknown>) ?? {};

  return (
    <HQLayout
      title="Education & Workforce Development"
      subtitle="Founder-only HQ preview · PROPOSED — NOT APPROVED · Imperial Foundation Community Development Center · NJ 0400724318 · EIN 47-3125994"
      auraModule="education"
    >
      {dashboard.isLoading && !dashboard.data ? (
        <HqLoading message="Loading Education Center…" />
      ) : (
        <>
          <div className="hq-kpi-grid" style={{ marginBottom: "1rem" }}>
            <KpiCard label="Schools" value={schools.length} icon={Building2} variant="gold" />
            <KpiCard label="Programs" value={programs.length} icon={BookOpen} />
            <KpiCard label="Synthetic students" value={students.length} icon={Users} />
            <KpiCard label="Live tuition" value="Blocked" icon={Wallet} />
            <KpiCard label="Official transcripts" value="Gated" icon={GraduationCap} />
            <KpiCard label="Production ready" value="No" icon={Shield} />
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "1rem" }}>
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
            <Link to="/hq/grants" className="hq-btn hq-btn-sm hq-btn-secondary">Grant Center</Link>
            <Link to="/hq/people" className="hq-btn hq-btn-sm hq-btn-ghost">HR</Link>
            <Link to="/hq/compliance" className="hq-btn hq-btn-sm hq-btn-ghost">Compliance</Link>
            <Link to="/hq/learning" className="hq-btn hq-btn-sm hq-btn-ghost">Staff L&D</Link>
          </div>

          {founderPreview ? (
            <HqPanel title="Founder-only internal preview" subtitle="IFCDC_EDUCATION_CENTER_ENABLED remains false">
              <p style={{ color: "var(--hq-text-muted)" }}>
                Administrative dashboards for three proposed schools. Public enrollment, live tuition, official
                transcripts, credentials, and real student records stay disabled. This preview is not NJ approval,
                ETPL, or a Board school license.
              </p>
              <StatusBadge label="PROPOSED — NOT APPROVED" variant="gold" />
            </HqPanel>
          ) : null}
          {disabled ? (
            <HqPanel title="Education Center unavailable" subtitle="HQ session required">
              <p style={{ color: "var(--hq-text-muted)" }}>{String(dash.error ?? "Sign in to HQ to continue.")}</p>
            </HqPanel>
          ) : null}

          {tab === "overview" && (
            <div className="hq-grid-2 hq-fade-in">
              <HqPanel title="Legal identity" subtitle="One corporation. One EIN.">
                <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                  <li>{String(identity.legalName ?? "Imperial Foundation Community Development Center")}</li>
                  <li>NJ Entity ID {String(identity.njEntityId ?? "0400724318")}</li>
                  <li>Formed {String(identity.formed ?? "2015-02-13")}</li>
                  <li>EIN {String(identity.ein ?? "47-3125994")}</li>
                  <li>NJ 2027 annual report filed 2026-12-02 (Founder-verified)</li>
                  <li>BRC: UNVERIFIED · standing certificate: UNVERIFIED · SAM: UNVERIFIED</li>
                  <li>Second corp/EIN: forbidden</li>
                </ul>
              </HqPanel>
              <HqPanel title="Activation gates" subtitle="Flags default off">
                <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>
                  Public enrollment, live tuition, official transcripts, credentials, and “state approved” copy stay blocked
                  until regulatory + Founder flags exist. Software flags are not a NJ license.
                </p>
                <StatusBadge label={gates.productionReady ? "ready" : "not production-ready"} variant="muted" />
              </HqPanel>
              <HqPanel title="Barbers App (read-only)" subtitle="Booking/payments/storefront not modified">
                <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>{String(barbers.label ?? "")}</p>
              </HqPanel>
              <HqPanel title="Independent school portals" subtitle="Click a school — not a license">
                <ul className="hq-activity-list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                  {(["technology", "barbering", "cosmetology"] as const).map((key) => {
                    const row = schools.find((s) => String(s.schoolKey ?? s.slug ?? s.id) === key);
                    const name =
                      String(row?.name ?? "") ||
                      (key === "technology"
                        ? "IFCDC School of Technology"
                        : key === "barbering"
                          ? "IFCDC School of Barbering"
                          : "IFCDC School of Cosmetology");
                    return (
                      <li key={key} className="hq-activity-item">
                        <div className="hq-activity-content">
                          <Link to={`/hq/education/schools/${key}`} className="hq-activity-title" style={{ color: "var(--hq-gold)" }}>
                            {name}
                          </Link>
                          <div className="hq-activity-detail">PROPOSED — NOT APPROVED · independent dashboard</div>
                        </div>
                        <Link to={`/hq/education/schools/${key}`} className="hq-btn hq-btn-sm hq-btn-primary">
                          Open portal
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </HqPanel>
              <HqPanel title="Regulators" subtitle="PCS ≠ Board of Cosmetology">
                <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>
                  Technology: NJ PCS + ETPL pathway. Barbering and Cosmetology: N.J.A.C. 13:28 school license. A future
                  technology PCS approval does not cover barber or cosmetology.
                </p>
              </HqPanel>
            </div>
          )}

          {tab === "schools" && (
            <HqPanel title="Proposed schools and campuses" subtitle="Open each school’s independent administration portal">
              <ul className="hq-activity-list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                {schools.map((s) => {
                  const schoolKey = String(s.schoolKey ?? s.slug ?? s.id);
                  return (
                  <li key={String(s.id)} className="hq-activity-item">
                    <div className="hq-activity-content">
                      <Link to={`/hq/education/schools/${schoolKey}`} className="hq-activity-title" style={{ color: "var(--hq-gold)" }}>
                        {String(s.name)}
                      </Link>
                      <div className="hq-activity-detail">
                        Regulator {String(s.regulator_key)} · {String(s.status)}
                      </div>
                    </div>
                    <Link to={`/hq/education/schools/${schoolKey}`} className="hq-btn hq-btn-sm hq-btn-primary">
                      Open portal
                    </Link>
                  </li>
                  );
                })}
              </ul>
              <h3 style={{ color: "var(--hq-gold)", marginTop: "1rem" }}>Programs</h3>
              <ul className="hq-activity-list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                {programs.map((p) => (
                  <li key={String(p.id)} className="hq-activity-item">
                    <div className="hq-activity-content">
                      <div className="hq-activity-title">{String(p.title)}</div>
                      <div className="hq-activity-detail">{String(p.clock_hours_note)} · CIP {String(p.cip ?? "n/a")}</div>
                    </div>
                  </li>
                ))}
              </ul>
              <h3 style={{ color: "var(--hq-gold)", marginTop: "1rem" }}>School administration — authorization indicators</h3>
              <p style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                Enrollment, tuition, transcripts, credentials, and “state approved” copy follow school + campus + program
                authorization. Global software flags never imply NJ approval.
              </p>
              <ul className="hq-activity-list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                {asList<Record<string, unknown>>((dash.indicators as Record<string, unknown> | undefined)?.programs).map((row) => (
                  <li key={`${row.school_id}-${row.program_id}`} className="hq-activity-item">
                    <div className="hq-activity-content">
                      <div className="hq-activity-title">{String(row.program_title ?? row.program_id)}</div>
                      <div className="hq-activity-detail">
                        {String(row.school_name ?? "school")} · {String(row.campus_name ?? "campus")} · enrollment{" "}
                        {row.publicEnrollment ? "authorized" : "blocked"} · tuition {row.liveTuition ? "authorized" : "blocked"} ·
                        transcripts {row.officialTranscripts ? "authorized" : "blocked"}
                      </div>
                    </div>
                    <StatusBadge label={row.authorized ? "bound evidence" : "PROPOSED"} variant={row.authorized ? "muted" : "gold"} />
                  </li>
                ))}
              </ul>
            </HqPanel>
          )}

          {tab === "sis" && (
            <HqPanel title="Student information (synthetic, not public)" subtitle="Barbers accounts cannot read SIS">
              <ul className="hq-activity-list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                {students.map((s) => (
                  <li key={String(s.id)} className="hq-activity-item">
                    <div className="hq-activity-content">
                      <div className="hq-activity-title">{String(s.display_name)}</div>
                      <div className="hq-activity-detail">{String(s.student_code)} · {String(s.status)}</div>
                    </div>
                  </li>
                ))}
              </ul>
              {founderPreview ? (
                <p style={{ color: "var(--hq-text-muted)", fontSize: "0.85rem" }}>
                  SIS writes and live student records are off in Founder preview. Synthetic review requires the local
                  process flag — never production.
                </p>
              ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.75rem" }}>
                <button type="button" className="hq-btn hq-btn-sm hq-btn-secondary" onClick={() => attendMut.mutate()}>
                  Record 1 clock hour
                </button>
                <button type="button" className="hq-btn hq-btn-sm hq-btn-ghost" onClick={() => examMut.mutate()}>
                  Record exam
                </button>
                <button type="button" className="hq-btn hq-btn-sm hq-btn-ghost" onClick={() => tuitionMut.mutate()}>
                  Attempt live tuition
                </button>
                <button type="button" className="hq-btn hq-btn-sm hq-btn-ghost" onClick={() => transcriptMut.mutate()}>
                  Attempt official transcript
                </button>
              </div>
              )}
              {tuitionMut.data ? (
                <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>{JSON.stringify(tuitionMut.data)}</p>
              ) : null}
              {transcriptMut.data ? (
                <p style={{ color: "var(--hq-gold)", fontSize: "0.85rem" }}>{JSON.stringify(transcriptMut.data)}</p>
              ) : null}
            </HqPanel>
          )}

          {tab === "lms" && (
            <div className="hq-grid-2">
              <HqPanel title="LMS-lite courses">
                <ul>
                  {asList<Record<string, unknown>>(dash.lms).map((c) => (
                    <li key={String(c.id)}>{String(c.title)}</li>
                  ))}
                </ul>
              </HqPanel>
              <HqPanel title="Curriculum units (official hours where cited)">
                <ul>
                  {asList<Record<string, unknown>>(dash.curriculum).map((c) => (
                    <li key={String(c.id)}>
                      {String(c.title)} · theory {String(c.theory_hours ?? "?")} / practical {String(c.practical_hours ?? "?")}
                    </li>
                  ))}
                </ul>
              </HqPanel>
            </div>
          )}

          {tab === "compliance" && (
            <HqPanel title="Licensing & accreditation readiness" subtitle="Not submitted">
              <ul className="hq-activity-list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                {asList<Record<string, unknown>>(dash.compliance).map((c) => (
                  <li key={String(c.id)} className="hq-activity-item">
                    <div className="hq-activity-content">
                      <div className="hq-activity-title">{String(c.title)}</div>
                      <div className="hq-activity-detail">{String(c.citation)}</div>
                    </div>
                    <StatusBadge label={String(c.status)} variant="muted" />
                  </li>
                ))}
              </ul>
            </HqPanel>
          )}

          {tab === "funding" && (
            <HqPanel title="Funding framework" subtitle="Requested vs awarded vs received vs unfunded">
              <p style={{ color: "var(--hq-text-muted)", fontSize: "0.9rem" }}>{String(funding.restrictedIsNotPayroll ?? "")}</p>
              <ul className="hq-activity-list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                {asList<Record<string, unknown>>(funding.requestedVsAwardedVsReceivedVsUnfunded).map((o) => (
                  <li key={String(o.id)} className="hq-activity-item">
                    <div className="hq-activity-content">
                      <div className="hq-activity-title">{String(o.title)}</div>
                      <div className="hq-activity-detail">
                        requested {String(o.requested)} · awarded {String(o.awarded)} · received {String(o.received)} · unfunded {String(o.unfunded)}
                        {o.officialUrl ? ` · ${String(o.officialUrl)}` : ""}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </HqPanel>
          )}

          {tab === "operations" && (
            <div className="hq-grid-2">
              <HqPanel title="Faculty credentials" subtitle="Not licensed instructors on file">
                <ul>
                  {asList<Record<string, unknown>>(dash.faculty).map((f) => (
                    <li key={String(f.id)}>
                      {String(f.display_name)} — {String(f.credential_note)}
                    </li>
                  ))}
                </ul>
              </HqPanel>
              <HqPanel title="Inventory / scholarships / placements">
                <p>Equipment rows are Unknown until purchased. Scholarships unfunded. Placement rates not invented.</p>
                <ul>
                  {asList<Record<string, unknown>>(dash.scholarships).map((s) => (
                    <li key={String(s.id)}>{String(s.title)} · {String(s.status)}</li>
                  ))}
                </ul>
              </HqPanel>
            </div>
          )}

          {tab === "aura" && (
            <HqPanel title="AURA education intelligence" subtitle="Grant Center + org memory — no fake awards">
              <p style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                <Sparkles size={16} /> {String(aura.speechSummary ?? "")}
              </p>
              <ul>
                {asList<Record<string, unknown>>(aura.facts).map((f, i) => (
                  <li key={i}>{String(f.statement)}</li>
                ))}
              </ul>
              <p>
                <Scale size={14} /> Grant Center rows read: {String(aura.grantCenterRead ?? 0)} · packet rows{" "}
                {String(aura.packetRows ?? 0)}
              </p>
            </HqPanel>
          )}
        </>
      )}
    </HQLayout>
  );
};

export default EducationWorkforcePage;
