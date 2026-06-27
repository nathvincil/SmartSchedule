import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import type { Tier } from "./tiers";

type BillingStatusUser = {
  getIdToken(forceRefresh?: boolean): Promise<string>;
};

export type WebBillingStatus = {
  tier: Tier;
  pro: boolean;
  source?: string;
  authenticated?: boolean;
};

function tierFromStatus(value: unknown): Tier {
  return value === "plus" || value === "pro" ? value : "free";
}

async function authHeaderForUser(user?: BillingStatusUser | null): Promise<Record<string, string>> {
  if (!user?.getIdToken) return {};
  try {
    const token = await Promise.race([
      user.getIdToken(false),
      new Promise<string>((_, reject) => globalThis.setTimeout(() => reject(new Error("auth token timeout")), 8_000)),
    ]);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export async function fetchWebBillingStatus(user?: BillingStatusUser | null): Promise<WebBillingStatus> {
  const headers = {
    ...await apiHeadersAsync(),
    ...await authHeaderForUser(user),
  };
  const res = await fetchWithTimeout(`${API_BASE}/api/billing/status`, {
    headers,
    cache: "no-store",
  }, 12_000);
  const data = await res.json().catch(() => null) as any;
  if (!res.ok) throw new Error(data?.message || data?.error || "billing_status_failed");
  const tier = tierFromStatus(data?.tier);
  return {
    tier,
    pro: tier === "pro" && data?.pro !== false,
    source: typeof data?.source === "string" ? data.source : undefined,
    authenticated: !!data?.authenticated,
  };
}
