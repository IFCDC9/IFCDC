async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/hq/education${path}`, { credentials: "include", ...options });
  const body = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) {
    return body as T;
  }
  return body as T;
}

export const educationApi = {
  status: () => apiFetch<Record<string, unknown>>("/status"),
  dashboard: () => apiFetch<Record<string, unknown>>("/dashboard"),
  school: (schoolKey: string) => apiFetch<Record<string, unknown>>(`/schools/${schoolKey}`),
  schoolPlan: (schoolKey: string) => apiFetch<Record<string, unknown>>(`/schools/${schoolKey}/plan`),
  saveSchoolPlan: (schoolKey: string, domains: Record<string, string>, pcsPackage?: Record<string, string>) =>
    apiFetch<Record<string, unknown>>(`/schools/${schoolKey}/plan`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pcsPackage ? { domains, pcsPackage } : { domains }),
    }),
  savePcsPackage: (schoolKey: string, pcsPackage: Record<string, string>) =>
    apiFetch<Record<string, unknown>>(`/schools/${schoolKey}/plan`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pcsPackage }),
    }),
  students: () => apiFetch<{ students: Record<string, unknown>[] }>("/students"),
  grants: () => apiFetch<Record<string, unknown>>("/grants"),
  aura: () => apiFetch<Record<string, unknown>>("/aura"),
  attendance: (body: Record<string, unknown>) =>
    apiFetch("/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  exam: (body: Record<string, unknown>) =>
    apiFetch("/exams", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  sisNote: (body: Record<string, unknown>) =>
    apiFetch("/sis-notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  tryTuition: (body: Record<string, unknown>) =>
    apiFetch("/tuition/collect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  tryTranscript: (body: Record<string, unknown>) =>
    apiFetch("/transcripts/official", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  tryEnrollment: () => apiFetch("/public-enrollment", { method: "POST" }),
  tryCredential: () => apiFetch("/credentials/issue", { method: "POST" }),
};
