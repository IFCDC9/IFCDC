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
  exportPcsPackage: (schoolKey: string) =>
    apiFetch<Record<string, unknown>>(`/schools/${schoolKey}/pcs-package/export`, { method: "POST" }),
  pcsExportVersions: (schoolKey: string) =>
    apiFetch<Record<string, unknown>>(`/schools/${schoolKey}/pcs-package/exports`),
  pcsExportDownloadUrl: (schoolKey: string, versionId: string, format: "pdf" | "docx") =>
    `/api/hq/education/schools/${schoolKey}/pcs-package/exports/${versionId}/${format}`,
  exportSchoolPackage: (schoolKey: string) =>
    apiFetch<Record<string, unknown>>(`/schools/${schoolKey}/package/export`, { method: "POST" }),
  schoolPackageVersions: (schoolKey: string) =>
    apiFetch<Record<string, unknown>>(`/schools/${schoolKey}/package/exports`),
  schoolPackageDownloadUrl: (schoolKey: string, versionId: string, format: "pdf" | "docx") =>
    `/api/hq/education/schools/${schoolKey}/package/exports/${versionId}/${format}`,
  downloadSchoolPackageExport: async (schoolKey: string, versionId: string, format: "pdf" | "docx") => {
    const url = educationApi.schoolPackageDownloadUrl(schoolKey, versionId, format);
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error("Download failed");
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `IFCDC-${schoolKey}-Package.${format}`;
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },
  downloadPcsExport: async (schoolKey: string, versionId: string, format: "pdf" | "docx") => {
    const url = educationApi.pcsExportDownloadUrl(schoolKey, versionId, format);
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error("Download failed");
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `IFCDC-Technology-PCS-Package.${format}`;
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },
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
