import { Capacitor } from "@capacitor/core";
import { peopleHubApi } from "./peopleHub";

let _mod: typeof import("@capacitor/push-notifications") | null = null;
async function mod() {
  if (_mod) return _mod;
  try {
    _mod = await import("@capacitor/push-notifications");
    return _mod;
  } catch {
    return null;
  }
}

let cachedToken: string | null = null;
let listenersAttached = false;

/** Requests permission and registers this device for remote push. No-ops on web
 *  or if the native plugin isn't linked in yet (i.e. before a build that includes
 *  it) — safe to call unconditionally. A tapped sharing notification opens People,
 *  same as the local-notification path in NotificationController. */
export async function registerForPushNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const m = await mod();
  if (!m) return;
  const { PushNotifications } = m;
  try {
    let status = (await PushNotifications.checkPermissions()).receive;
    if (status === "prompt" || status === "prompt-with-rationale") {
      status = (await PushNotifications.requestPermissions()).receive;
    }
    if (status !== "granted") return;

    if (!listenersAttached) {
      listenersAttached = true;
      await PushNotifications.addListener("registration", (token) => {
        cachedToken = token.value;
        void peopleHubApi("/api/push/register", {
          method: "POST",
          body: JSON.stringify({ token: token.value, platform: Capacitor.getPlatform() }),
        }).catch(() => {});
      });
      await PushNotifications.addListener("registrationError", () => {
        /* best-effort — push is additive, never surfaced as a user-facing error */
      });
      await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
        const data = (action.notification?.data || {}) as { kind?: string };
        if (typeof data.kind === "string" && data.kind.startsWith("sharing:")) {
          window.dispatchEvent(new CustomEvent("fasti-open-people"));
        }
      });
    }
    await PushNotifications.register();
  } catch {
    /* best-effort — a push registration failure must never block app launch */
  }
}

export async function unregisterPushNotifications(): Promise<void> {
  if (!cachedToken) return;
  const token = cachedToken;
  cachedToken = null;
  try {
    await peopleHubApi("/api/push/unregister", { method: "POST", body: JSON.stringify({ token }) });
  } catch {
    /* best-effort */
  }
}
