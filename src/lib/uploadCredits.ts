import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import type { Tier } from "./tiers";

/** The small one-time import pack is intentionally separate from subscription
 * entitlements. It is a consumable balance shared by the RevenueCat customer,
 * and can later be linked to a signed-in account. */
export const STARTER_UPLOAD_CREDITS = 2;
export const UPLOAD_PACK_CREDITS = 2;
export const UPLOAD_PACK_PRODUCT_ID = "fasti_upload_pack_2";
export const UPLOAD_PACK_FALLBACK_PRICE = "CA$4.99";
export const UPLOAD_ALLOWANCE_CHANGED_EVENT = "fasti-upload-allowance-changed";

/** Notify mounted usage surfaces that the server-backed upload balance may have
 * changed. The server remains authoritative; this removes the wait for a
 * settings screen remount after an import or purchase. */
export function notifyUploadAllowanceChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(UPLOAD_ALLOWANCE_CHANGED_EVENT));
}

export type UploadAllowanceSource = "starter" | "purchased" | "monthly" | "unlimited" | "none";

export interface UploadAllowance {
  tier: Tier;
  available: number;
  starterRemaining: number;
  purchasedRemaining: number;
  monthlyUsed: number;
  monthlyLimit: number;
  source: UploadAllowanceSource;
  packSize: number;
  packPrice: string;
}

export async function fetchUploadAllowance(): Promise<UploadAllowance> {
  const response = await fetchWithTimeout(`${API_BASE}/api/billing/uploads`, {
    headers: await apiHeadersAsync(),
    cache: "no-store",
  }, 12_000);
  const data = await response.json().catch(() => null) as any;
  if (!response.ok) throw new Error(data?.message || data?.error || "upload_allowance_failed");
  return {
    tier: data?.tier === "plus" || data?.tier === "pro" ? data.tier : "free",
    available: Math.max(0, Number(data?.available) || 0),
    starterRemaining: Math.max(0, Number(data?.starterRemaining) || 0),
    purchasedRemaining: Math.max(0, Number(data?.purchasedRemaining) || 0),
    monthlyUsed: Math.max(0, Number(data?.monthlyUsed) || 0),
    monthlyLimit: Number.isFinite(Number(data?.monthlyLimit)) ? Number(data.monthlyLimit) : -1,
    source: ["starter", "purchased", "monthly", "unlimited", "none"].includes(data?.source) ? data.source : "none",
    packSize: UPLOAD_PACK_CREDITS,
    packPrice: typeof data?.packPrice === "string" && data.packPrice.trim() ? data.packPrice : UPLOAD_PACK_FALLBACK_PRICE,
  };
}

export async function claimGuestUploadCredits(revenueCatAppUserId: string): Promise<number> {
  const response = await fetchWithTimeout(`${API_BASE}/api/billing/claim-guest-purchases`, {
    method: "POST",
    headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
    body: JSON.stringify({ revenueCatAppUserId }),
  }, 12_000);
  const data = await response.json().catch(() => null) as any;
  if (!response.ok) throw new Error(data?.error || "guest_purchase_claim_failed");
  return Math.max(0, Number(data?.claimedCredits) || 0);
}
