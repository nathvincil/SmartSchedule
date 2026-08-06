export const REFERRAL_PROMO_EXPIRED_EVENT = "fasti:referral-promo-expired";
const HANDLED_KEY = "fasti-referral-expiry-paywall-v1";

export type ReferralPromoExpiry = { expiryId: string; expiredAt: number };
export type PromoForExpiry = { until: number; kind?: "review" | "referral" | "beta" } | null | undefined;
type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** Returns an event only for the active→expired referral transition. */
export function referralPromoExpiry(promo: PromoForExpiry, now: number): ReferralPromoExpiry | null {
  if (!promo || promo.kind !== "referral" || !Number.isFinite(promo.until) || now <= promo.until) return null;
  return { expiryId: `referral:${Math.floor(promo.until)}`, expiredAt: Math.floor(promo.until) };
}

/** Persisted idempotency guard: the same expiry can never reopen on a later app start. */
export function claimReferralExpiryPaywall(expiryId: string, storage?: StorageLike | null): boolean {
  const clean = String(expiryId || "").trim();
  if (!clean) return false;
  let target = storage;
  if (target === undefined) {
    try { target = typeof localStorage === "undefined" ? null : localStorage; }
    catch { target = null; }
  }
  if (!target) return true;
  try {
    const raw = target.getItem(HANDLED_KEY);
    let handled: string[] = [];
    try {
      const parsed = JSON.parse(raw || "[]");
      handled = Array.isArray(parsed) ? parsed.map(String) : raw ? [raw] : [];
    } catch {
      handled = raw ? [raw] : [];
    }
    if (handled.includes(clean)) return false;
    target.setItem(HANDLED_KEY, JSON.stringify([...handled, clean].slice(-24)));
    return true;
  } catch {
    // The store transition itself is still one-shot when storage is unavailable.
    return true;
  }
}

export function notifyReferralPromoExpired(detail: ReferralPromoExpiry): void {
  try { window.dispatchEvent(new CustomEvent(REFERRAL_PROMO_EXPIRED_EVENT, { detail })); }
  catch { /* non-browser store usage */ }
}
