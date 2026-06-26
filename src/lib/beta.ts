import { Capacitor } from "@capacitor/core";
import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import { useStore } from "./store";

const CLAIMED_KEY_PREFIX = "fasti-android-beta-claimed:";

function claimedKey(email: string): string {
  return `${CLAIMED_KEY_PREFIX}${email.trim().toLowerCase()}`;
}

function wasClaimed(email: string): boolean {
  try {
    return localStorage.getItem(claimedKey(email)) === "1";
  } catch {
    return false;
  }
}

function rememberClaimed(email: string) {
  try {
    localStorage.setItem(claimedKey(email), "1");
  } catch {
    /* storage unavailable */
  }
}

/** Android closed/open beta reward: testers who signed up on the website get one
 *  server-validated Pro month when they sign in with the same email in-app. */
export async function syncAndroidBetaReward(): Promise<void> {
  try {
    if (Capacitor.getPlatform() !== "android") return;
    const { auth } = await import("./firebase");
    const email = auth?.currentUser?.email?.trim().toLowerCase();
    if (!email || wasClaimed(email)) return;
    const res = await fetchWithTimeout(`${API_BASE}/api/beta/android/status`, {
      method: "POST",
      headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
      body: "{}",
    }, 15_000);
    if (!res.ok) return;
    const data = await res.json().catch(() => null) as { pendingDays?: number; matched?: boolean } | null;
    const days = Math.max(0, Number(data?.pendingDays) || 0);
    if (data?.matched && days > 0) {
      useStore.getState().applyPromoGrant(days, "beta");
      rememberClaimed(email);
    }
  } catch {
    /* best effort */
  }
}
