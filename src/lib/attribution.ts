// Apple Search Ads attribution — joins a paid install to the campaign/keyword that bought it.
//
// Every growth memo in performance/ (2026-07-19-growth-decision-memo.md onward) hit the same
// wall: Apple Ads spend was never tied to what an install actually did (import, paywall,
// purchase), so "resume/scale ads" decisions had no real signal. This module closes that gap
// on the client side; POST /api/attribution/apple does the actual exchange with Apple.
//
// iOS-native only. AdServices does not exist on Android or web, and a token fetched from a
// non-App-Store install would be meaningless, so this is a deliberate no-op everywhere else.

import { Capacitor, registerPlugin } from "@capacitor/core";
import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";

const FastiAttribution = registerPlugin<{ getAttributionToken: () => Promise<{ token?: string }> }>("FastiAttribution");

const SENT_KEY = "fasti-apple-attribution-sent";

/**
 * Fetch this install's AdServices token and exchange it with the server, once ever.
 *
 * Call this once after onboarding (not on every app_open) — Apple's token is intended for a
 * single exchange, and the server already caches on its side too, but there is no reason to
 * spend the native call repeatedly. Failures are swallowed: an install with no attribution
 * data (organic, or attribution unavailable) must never block or error the app.
 */
export async function reportAppleAttributionOnce(): Promise<void> {
  try {
    if (Capacitor.getPlatform?.() !== "ios") return;
    if (typeof localStorage !== "undefined" && localStorage.getItem(SENT_KEY) === "true") return;
    const { token } = await FastiAttribution.getAttributionToken();
    if (!token) return;
    const res = await fetchWithTimeout(`${API_BASE}/api/attribution/apple`, {
      method: "POST",
      headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
      body: JSON.stringify({ token }),
    }, 15_000);
    // Mark sent even on a non-OK response — a malformed/expired token will never succeed on
    // retry, and retrying it would just spend rate-limit budget on every future app open.
    if (res.ok || res.status < 500) {
      try { localStorage.setItem(SENT_KEY, "true"); } catch { /* storage can be disabled */ }
    }
  } catch {
    /* attribution is best-effort; never surface this to the user */
  }
}
