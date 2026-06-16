import { useEffect, useState } from "react";
import { watchCloudUser } from "./cloudSync";
import { useStore } from "./store";
import { apiHeaders } from "./ai";

/** The only accounts allowed to use in-app admin/debug powers (tier override, feedback
 *  inbox). Anyone else — including paying users — never sees them. */
export const ADMIN_EMAILS = ["essoussena@gmail.com", "getfasti.support@gmail.com"];

export function isAdminEmail(email?: string | null): boolean {
  return !!email && ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

/** The review promo code (for App Store review): unlocks every feature + admin powers
 *  for 30 days, capped at 15 redemptions total (enforced server-side). */
export const REVIEW_PROMO_CODE = "PleaseApproveMyapp2026";

/** Does a promo grant confer admin powers? Only the REVIEW code does — a referral reward
 *  (kind "referral") unlocks Pro features but must never expose admin/debug surfaces. */
export function promoGrantsAdmin(promo?: { until: number; kind?: "review" | "referral" } | null): boolean {
  return !!promo && Date.now() < promo.until && promo.kind !== "referral";
}

/** Reactive admin access: true when a recognized admin account is signed in, OR an active
 *  review-code grant is in effect. Referral rewards never grant admin. */
export function useAdminAccess(): { isAdmin: boolean; email?: string; viaPromo: boolean } {
  const [email, setEmail] = useState<string | undefined>(undefined);
  useEffect(() => watchCloudUser((user) => setEmail(user?.email || undefined)), []);
  const promo = useStore((s) => s.promo);
  const viaPromo = promoGrantsAdmin(promo);
  return { isAdmin: isAdminEmail(email) || viaPromo, email, viaPromo };
}

const API_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE || "").replace(/\/$/, "");

export type PromoResult =
  | { ok: true; days: number; remaining: number }
  | { ok: false; error: string };

/** Redeem a promo code against the server (which counts uses and enforces the cap). */
export async function redeemPromoCode(code: string): Promise<PromoResult> {
  try {
    const res = await fetch(`${API_BASE}/api/promo`, {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ code: code.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) return { ok: true, days: Number(data.days) || 30, remaining: Number(data.remaining) || 0 };
    return { ok: false, error: data?.message || (res.status === 429 ? "This code has reached its limit." : "That code isn't valid.") };
  } catch {
    return { ok: false, error: "Couldn't reach the server. Check your connection." };
  }
}
