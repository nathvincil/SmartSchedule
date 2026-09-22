import { Capacitor, registerPlugin } from "@capacitor/core";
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
const FastiPushBridge = registerPlugin<{ getFcmToken: () => Promise<{ token?: string }> }>("FastiPushBridge");
const FCM_TOKEN_RETRY_DELAYS_MS = [0, 250, 750, 1500, 3000];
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

/** Capacitor's iOS push plugin exposes the APNs token, while the server sends
 * through FCM. The native bridge reads the FCM token directly after APNs has
 * finished mapping it, which keeps iOS and Android on the same delivery path. */
async function loadNativeFcmToken(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  for (const delay of FCM_TOKEN_RETRY_DELAYS_MS) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const result = await FastiPushBridge.getFcmToken();
      const token = typeof result?.token === "string" ? result.token.trim() : "";
      if (token) return token;
    } catch {
      /* APNs/FCM may still be completing its first registration. */
    }
  }
  return null;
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
        // On iOS Capacitor reports the APNs device token here, while the API
        // sends through FCM. The native bridge below registers the FCM token;
        // caching this APNs value would make a transient FCM warm-up failure
        // look like a successful registration and block later retries.
        if (Capacitor.getPlatform() === "ios") return;
        cachedToken = token.value;
        void registerTokenWithServer(token.value).catch(() => {});
      });
      await PushNotifications.addListener("registrationError", () => {
        /* best-effort — push is additive, never surfaced as a user-facing error */
      });
      await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
        const data = (action.notification?.data || {}) as { kind?: string; chatId?: string };
        if (typeof data.kind === "string" && data.kind.startsWith("sharing:")) {
          window.dispatchEvent(new CustomEvent("fasti-open-people", { detail: data.chatId ? { chatId: data.chatId } : undefined }));
        }
      });
    }
    await PushNotifications.register();
    if (Capacitor.getPlatform() === "ios") {
      const fcmToken = await loadNativeFcmToken();
      if (fcmToken) {
        cachedToken = fcmToken;
        await registerTokenWithServer(fcmToken).catch(() => {});
      }
    }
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
  if (!cachedToken && Capacitor.getPlatform() === "ios") {
    cachedToken = await loadNativeFcmToken();
  }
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
