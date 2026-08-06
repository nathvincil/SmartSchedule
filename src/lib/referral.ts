import { apiHeadersAsync } from "./ai";
import { useStore } from "./store";
import { API_BASE, fetchWithTimeout } from "./apiBase";

/**
 * Referral program. Each install has a stable, shareable code; a friend who redeems it gets a
 * free Pro window, and the referrer earns one too (delivered on next launch via /status).
 *
 * Rewards are granted through the existing `promo` machinery with kind "referral" — which unlocks
 * Pro features but, unlike the review code, NEVER confers admin powers (see lib/admin).
 *
 * The server (Firestore-backed, with an in-memory dev fallback) owns validation: it maps code →
 * owner, blocks self-redeems and double-redeems, and tracks the referrer's pending reward. The
 * client is intentionally not the source of truth — a local-only grant would be trivially gamed.
 */


export const REFERRAL_REDEEMER_DAYS = 14; // friend who redeems
export const REFERRAL_REFERRER_DAYS = 14; // person who shared, per successful referral

// Read the stable per-install id directly (same key ai.ts uses for the X-SS-Install header), so
// this module doesn't depend on an ai.ts export. The code only needs to be stable per device;
// server-side crediting uses the X-SS-Install header that apiHeaders() already attaches.
const INSTALL_KEY = "smartschedule-install-id";
const PARTNER_REF_KEY = "fasti-partner-ref";
function getInstallId(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const existing = localStorage.getItem(INSTALL_KEY);
      if (existing) return existing;
      const fresh = `ss_${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`}`;
      localStorage.setItem(INSTALL_KEY, fresh);
      return fresh;
    }
  } catch {
    /* storage disabled */
  }
  return "ss_anon";
}

function cleanPartnerRef(value: unknown): string {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 64);
}

export function rememberPartnerReferral(ref: unknown): string {
  const clean = cleanPartnerRef(ref);
  if (!clean) return "";
  try { localStorage.setItem(PARTNER_REF_KEY, clean); } catch { /* storage disabled */ }
  return clean;
}

export function rememberPartnerReferralFromUrl(url?: string | null): string {
  if (!url) return "";
  try {
    const parsed = new URL(url, "https://getfasti.com");
    return rememberPartnerReferral(parsed.searchParams.get("ref") || parsed.searchParams.get("partner"));
  } catch {
    return "";
  }
}

function storedPartnerReferral(): string {
  try { return cleanPartnerRef(localStorage.getItem(PARTNER_REF_KEY)); } catch { return ""; }
}

async function referralHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const partnerRef = storedPartnerReferral();
  return apiHeadersAsync({
    ...extra,
    ...(partnerRef ? { "X-SS-Partner-Ref": partnerRef } : {}),
  });
}

/** Deterministic, shareable code derived from the install id (e.g. "FASTI-7Q2K9"). */
export function myReferralCode(): string {
  const id = getInstallId();
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // 5 base-32 chars (no ambiguous 0/O/1/I) → ~33M space, enough for a niche app.
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let n = h >>> 0;
  let code = "";
  for (let i = 0; i < 5; i++) { code = alphabet[n % 32] + code; n = Math.floor(n / 32); }
  return `FASTI-${code}`;
}

export function referralShareText(): string {
  return `I plan my week with Fasti — snap your timetable and it builds your week. Use my code ${myReferralCode()} for free Pro: https://getfasti.com`;
}

export interface ReferralTrackerSummary { friendsJoined: number; daysEarned: number }
export interface ReferralStatus {
  code: string;
  referredCount: number;
  pendingDays: number;
  grantUntil?: string;
  tracker?: ReferralTrackerSummary;
}

export function normalizeReferralTracker(value: unknown): ReferralTrackerSummary | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const friendsJoined = Number(raw.friendsJoined);
  const daysEarned = Number(raw.daysEarned);
  if (!Number.isFinite(friendsJoined) || !Number.isFinite(daysEarned)) return undefined;
  return {
    friendsJoined: Math.max(0, Math.floor(friendsJoined)),
    daysEarned: Math.max(0, Math.floor(daysEarned)),
  };
}

export type RedeemResult =
  | { ok: true; days: number }
  | { ok: false; error: string };

function ownCode(code: string): boolean {
  return code.trim().toUpperCase().replace(/\s+/g, "") === myReferralCode().toUpperCase();
}

/** Register this install's code so redemptions can credit the right referrer. Idempotent. */
export async function registerReferralCode(): Promise<void> {
  try {
    await fetchWithTimeout(`${API_BASE}/api/referral/register`, {
      method: "POST",
      headers: await referralHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ code: myReferralCode() }),
    }, 15_000);
  } catch {
    /* best-effort */
  }
}

/** Redeem a friend's code → grants this device a free Pro window (server-validated). */
export async function redeemReferral(code: string): Promise<RedeemResult> {
  const clean = code.trim().toUpperCase().replace(/\s+/g, "");
  if (!clean) return { ok: false, error: "Enter a code." };
  if (ownCode(clean)) return { ok: false, error: "You can't redeem your own code." };
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/referral/redeem`, {
      method: "POST",
      headers: await referralHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ code: clean }),
    }, 15_000);
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) {
      const days = Number(data.days) || REFERRAL_REDEEMER_DAYS;
      const grantUntil = Date.parse(String(data.grantUntil || ""));
      if (Number.isFinite(grantUntil) && grantUntil > Date.now()) {
        useStore.getState().applyPromoGrantUntil(grantUntil, "referral");
      } else {
        useStore.getState().applyPromoGrant(days, "referral");
      }
      return { ok: true, days };
    }
    return { ok: false, error: data?.message || (res.status === 429 ? "This code has reached its limit." : "That code isn't valid.") };
  } catch {
    return { ok: false, error: "Couldn't reach the server. Check your connection." };
  }
}

/** On launch: register our code, then claim any reward earned because friends redeemed it. */
export async function syncReferralRewards(): Promise<ReferralStatus | null> {
  try { rememberPartnerReferralFromUrl(window.location?.href); } catch { /* web location unavailable */ }
  await registerReferralCode();
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/referral/status`, { headers: await referralHeaders() }, 15_000);
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as ReferralStatus | null;
    if (!data) return null;
    // Server zeroes pendingDays on read (deliver-once), so apply whatever it returned.
    const grantUntil = Date.parse(String(data.grantUntil || ""));
    if (Number.isFinite(grantUntil) && grantUntil > Date.now()) {
      useStore.getState().applyPromoGrantUntil(grantUntil, "referral");
    } else if (data.pendingDays > 0) {
      useStore.getState().applyPromoGrant(data.pendingDays, "referral");
    }
    return {
      code: data.code || myReferralCode(),
      referredCount: data.referredCount || 0,
      pendingDays: data.pendingDays || 0,
      grantUntil: typeof data.grantUntil === "string" ? data.grantUntil : undefined,
      tracker: normalizeReferralTracker(data.tracker),
    };
  } catch {
    return null;
  }
}
