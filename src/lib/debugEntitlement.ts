import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import type { Tier } from "./tiers";

export type BillingStatusUser = {
  email?: string | null;
  getIdToken(forceRefresh?: boolean): Promise<string>;
};

export type DebugBillingStatus = {
  tier: Tier;
  pro: boolean;
  source?: string;
  authenticated?: boolean;
  debug?: boolean;
  webAccess?: boolean;
};

const OWNER_DEBUG_EMAILS = new Set(["essoussena@gmail.com"]);

function normalizeEmail(email: unknown): string {
  return String(email || "").trim().toLowerCase();
}

function tierFromStatus(value: unknown): Tier {
  return value === "plus" || value === "pro" ? value : "free";
}

export function isOwnerDebugEmail(email: unknown): boolean {
  return OWNER_DEBUG_EMAILS.has(normalizeEmail(email));
}

export async function authHeaderForUser(user?: BillingStatusUser | null, forceRefresh = false): Promise<Record<string, string>> {
  if (!user?.getIdToken) return {};
  try {
    const token = await Promise.race([
      user.getIdToken(forceRefresh),
      new Promise<string>((_, reject) => globalThis.setTimeout(() => reject(new Error("auth token timeout")), 8_000)),
    ]);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export async function setDebugBillingTier(tier: Tier, user?: BillingStatusUser | null): Promise<DebugBillingStatus> {
  const headers = {
    ...await apiHeadersAsync({ "Content-Type": "application/json" }),
    ...await authHeaderForUser(user),
  };
  const res = await fetchWithTimeout(`${API_BASE}/api/billing/debug-tier`, {
    method: "POST",
    headers,
    body: JSON.stringify({ tier }),
    cache: "no-store",
  }, 12_000);
  const data = await res.json().catch(() => null) as any;
  if (!res.ok) throw new Error(data?.message || data?.error || "debug_tier_failed");
  const resolvedTier = tierFromStatus(data?.tier);
  return {
    tier: resolvedTier,
    pro: resolvedTier === "pro" && data?.pro !== false,
    source: typeof data?.source === "string" ? data.source : undefined,
    authenticated: !!data?.authenticated,
    debug: data?.debug === true,
    webAccess: data?.webAccess === true,
  };
}
