import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import type { Tier } from "./tiers";

export type WebBillingStatus = {
  tier: Tier;
  pro: boolean;
  source?: string;
  authenticated?: boolean;
};

function tierFromStatus(value: unknown): Tier {
  return value === "plus" || value === "pro" ? value : "free";
}

export async function fetchWebBillingStatus(): Promise<WebBillingStatus> {
  const res = await fetchWithTimeout(`${API_BASE}/api/billing/status`, {
    headers: await apiHeadersAsync(),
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
