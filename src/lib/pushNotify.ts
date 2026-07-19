import { Capacitor } from "@capacitor/core";
import { peopleHubApi } from "./peopleHub";

// Expose the same privacy-safe chat copy to push-delivery integrations.
export { buildChatActivityNotification } from "./notify";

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
type PushPreferences = {
  notificationsEnabled: boolean;
  sharingEnabled: boolean;
  chatNotificationsEnabled: boolean;
  mutedChatIds: string[];
};
let currentPreferences: PushPreferences = {
  notificationsEnabled: true,
  sharingEnabled: true,
  chatNotificationsEnabled: true,
  mutedChatIds: [],
};

function cleanPreferences(input: Partial<PushPreferences>): PushPreferences {
  return {
    notificationsEnabled: input.notificationsEnabled !== false,
    sharingEnabled: input.sharingEnabled !== false,
    chatNotificationsEnabled: input.chatNotificationsEnabled !== false,
    mutedChatIds: [...new Set((Array.isArray(input.mutedChatIds) ? input.mutedChatIds : []).filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()))].slice(0, 250),
  };
}

async function registerTokenWithServer(token: string): Promise<void> {
  await peopleHubApi("/api/push/register", {
    method: "POST",
    body: JSON.stringify({ token, platform: Capacitor.getPlatform(), ...currentPreferences }),
  });
}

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
        void registerTokenWithServer(token.value).catch(() => {});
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

/** Keep server-side delivery gates in step with toggles and per-thread mutes. If
 * this device is already registered, updating preferences does not prompt the OS. */
export async function syncPushNotificationPreferences(input: Partial<PushPreferences>): Promise<void> {
  currentPreferences = cleanPreferences(input);
  if (!currentPreferences.notificationsEnabled || !currentPreferences.sharingEnabled) {
    await unregisterPushNotifications();
    return;
  }
  if (cachedToken) {
    await registerTokenWithServer(cachedToken).catch(() => {});
    return;
  }
  await registerForPushNotifications();
}

/**
 * A native registration token may arrive while Firebase is still restoring the
 * signed-in account. Retry the cached token after every successful sign-in so
 * an otherwise valid device never misses remote delivery because its first
 * authenticated API call was too early. The server upsert is idempotent.
 */
export async function retryCachedPushRegistration(): Promise<void> {
  if (!cachedToken) return;
  await registerTokenWithServer(cachedToken).catch(() => {});
}

export async function unregisterPushNotifications(): Promise<void> {
  if (!cachedToken) return;
  const token = cachedToken;
  try {
    await peopleHubApi("/api/push/unregister", { method: "POST", body: JSON.stringify({ token }) });
  } catch {
    /* best-effort */
  }
}
