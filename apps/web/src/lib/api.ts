const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");
const WS_BASE = (process.env.NEXT_PUBLIC_WS_URL || API_BASE.replace(/^http/, "ws")).replace(/\/+$/, "");

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("nightguard_token");
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem("nightguard_token", token);
  else window.localStorage.removeItem("nightguard_token");
}

export function getWebSocketUrl(token: string): string {
  return `${WS_BASE}/api/v1/events/ws?token=${encodeURIComponent(token)}`;
}

export function getReportDownloadUrl(reportId: string, format: "md" | "json", token: string): string {
  return `${API_BASE}/api/v1/reports/${encodeURIComponent(reportId)}/download?format=${format}&token=${encodeURIComponent(token)}`;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {})
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || `API request failed (${res.status})`);
  }
  return data as T;
}
