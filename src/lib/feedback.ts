import { ApiError, apiHeaders } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";

const APP_VERSION = (import.meta as any).env?.VITE_APP_VERSION || "1.6.1";

export interface FeedbackEntry {
  id: string;
  message: string;
  email: string;
  createdAt: string;
  installId: string;
  installHash: string;
  tier: "free" | "plus" | "pro";
  persona: string;
  appVersion: string;
  platform: string;
  page: string;
  status: "new";
}

async function readError(res: Response, label: string): Promise<ApiError> {
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }
  return new ApiError(data?.message || data?.error || `${label} ${res.status}`, res.status, data);
}

export async function submitFeedback(input: {
  message: string;
  email?: string;
  page?: string;
  platform?: string;
}): Promise<{ ok: boolean; id: string }> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback`, {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json", "X-SS-Version": APP_VERSION }),
    body: JSON.stringify({
      message: input.message,
      email: input.email || "",
      page: input.page || "settings",
      platform: input.platform || (typeof navigator !== "undefined" ? navigator.userAgent : "unknown"),
      appVersion: APP_VERSION,
    }),
  }, 20_000);
  if (!res.ok) throw await readError(res, "feedback");
  return res.json() as Promise<{ ok: boolean; id: string }>;
}

function adminHeaders(adminKey: string, extra?: Record<string, string>) {
  return apiHeaders({
    ...extra,
    "X-SS-Admin": adminKey,
    "X-SS-Version": APP_VERSION,
  });
}

export async function fetchFeedbackInbox(adminKey: string, limit = 100): Promise<{ ok: boolean; count: number; entries: FeedbackEntry[] }> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback/admin?limit=${encodeURIComponent(String(limit))}`, {
    headers: adminHeaders(adminKey),
  }, 20_000);
  if (!res.ok) throw await readError(res, "feedback inbox");
  return res.json() as Promise<{ ok: boolean; count: number; entries: FeedbackEntry[] }>;
}

export async function summarizeFeedback(adminKey: string): Promise<{
  ok: boolean;
  count: number;
  summary: string | null;
  sentiment: string | null;
  themes: string[];
  message?: string;
}> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback/admin/summary`, {
    method: "POST",
    headers: adminHeaders(adminKey, { "Content-Type": "application/json" }),
    body: "{}",
  }, 30_000);
  if (!res.ok) throw await readError(res, "feedback summary");
  return res.json() as Promise<{
    ok: boolean;
    count: number;
    summary: string | null;
    sentiment: string | null;
    themes: string[];
    message?: string;
  }>;
}

export async function generateFeedbackPriorities(adminKey: string): Promise<{ ok: boolean; count: number; prompt: string }> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback/admin/priorities`, {
    method: "POST",
    headers: adminHeaders(adminKey, { "Content-Type": "application/json" }),
    body: "{}",
  }, 30_000);
  if (!res.ok) throw await readError(res, "feedback priorities");
  return res.json() as Promise<{ ok: boolean; count: number; prompt: string }>;
}
