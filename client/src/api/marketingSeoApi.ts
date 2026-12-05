async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/hq/marketing/seo${path}`, { credentials: "include", ...options });
  const body = await res.json().catch(() => ({ error: res.statusText }));
  return body as T;
}

export const marketingSeoApi = {
  status: () => apiFetch<Record<string, unknown>>("/status"),
  dashboard: (productKey = "barbers") =>
    apiFetch<Record<string, unknown>>(`/dashboard?productKey=${encodeURIComponent(productKey)}`),
  register: (provider: string, productKey: string, registered = true) =>
    apiFetch<Record<string, unknown>>("/connections/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, productKey, registered }),
    }),
  publicDiscovery: (provider: string, productKey: string) =>
    apiFetch<Record<string, unknown>>("/connections/public-discovery", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, productKey }),
    }),
  sync: (provider: string, productKey: string) =>
    apiFetch<Record<string, unknown>>("/connections/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, productKey }),
    }),
  submitSitemap: (loc: string, productKey: string) =>
    apiFetch<Record<string, unknown>>("/sitemaps/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ loc, productKey, confirm: true }),
    }),
};
