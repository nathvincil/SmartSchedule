import { Capacitor, registerPlugin } from "@capacitor/core";
import { HOME_WIDGET_SETTINGS_EVENT, loadHomeWidgetSettings } from "./homeWidgets";
import { getLastKnownLocation } from "./permissions";
import { useStore } from "./store";
import { resolveWidgetFocusAction, type NativeWidgetAction } from "./widgetActions";
import { buildWidgetSnapshot, WIDGET_SNAPSHOT_KEY } from "./widgetSnapshot";

/** Cross-process contract shared by the iOS and Android widget extensions. */
interface WidgetBridgePlugin {
  setSnapshot(options: { group: string; key: string; json: string; eventUpdateURL?: string; eventUpdateHeaders?: Record<string, string>; eventUpdateOwner?: string }): Promise<void>;
  reload(): Promise<void>;
  setLockScreenWidgetsEnabled?(options: { enabled: boolean }): Promise<void>;
  getPendingActions(): Promise<{ actions?: NativeWidgetAction[] }>;
}

const WidgetBridge = registerPlugin<WidgetBridgePlugin>("WidgetBridge");

export const APP_GROUP = "group.com.getfasti.app";
export const SNAPSHOT_KEY = WIDGET_SNAPSHOT_KEY;
const LOCATION_CACHE_MAX_AGE_MS = 20 * 60_000;
const WRITE_DEBOUNCE_MS = 1_200;

let lastPayload = "";
let pendingActionImport: Promise<void> | null = null;
let pendingWidgetSync: Promise<void> | null = null;
let queuedWidgetSync = false;
let queuedWidgetSyncForce = false;

function waitForStoreHydration(): Promise<void> {
  if (useStore.persist.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe = () => {};
    const finish = () => {
      if (settled) return;
      settled = true;
      unsubscribe();
      resolve();
    };
    unsubscribe = useStore.persist.onFinishHydration(finish);
    if (useStore.persist.hasHydrated()) finish();
  });
}

/** Import once at a time. Native getPendingActions consumes the queued action. */
export function importPendingWidgetActions(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve();
  if (pendingActionImport) return pendingActionImport;
  pendingActionImport = (async () => {
    await waitForStoreHydration();
    const result = await WidgetBridge.getPendingActions();
    const current = useStore.getState();
    const resolution = resolveWidgetFocusAction({
      actions: result.actions,
      currentTimer: current.pomodoroTimer,
      settings: current.pomodoroSettings,
    });
    if ("timer" in resolution && current.onboarded) {
      current.setPomodoroTimer(resolution.timer);
    }
    // Widget controls intentionally do not navigate the app. A widget shell
    // tap has its own deep link; keeping the two paths separate prevents a
    // queued action from reopening Pomodoro when the user later returns Home.
  })().catch(() => {
    // Older native shells simply have no widget action bridge.
  }).finally(() => {
    pendingActionImport = null;
  });
  return pendingActionImport;
}

function payloadContent(json: string): string {
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    delete parsed.generatedAt;
    return JSON.stringify(parsed);
  } catch {
    return json;
  }
}

/** Build and write the latest small snapshot to the native widget container. */
export async function exportWidgetSnapshot(force = false): Promise<void> {
  const state = useStore.getState();
  const snapshot = buildWidgetSnapshot({
    events: state.events,
    eventCombinations: state.eventCombinations,
    sharedEvents: state.sharedEvents,
    shareView: state.shareView,
    goals: state.goals,
    retention: state.retention,
    pomodoroSessions: state.pomodoroSessions,
    pomodoroSettings: state.pomodoroSettings,
    pomodoroTimer: state.pomodoroTimer,
    todaySourceSelection: state.todaySourceSelection,
    eventLiveActivityEnabled: state.eventLiveActivityEnabled,
    eventLiveActivityWeekdaysEnabled: state.eventLiveActivityWeekdaysEnabled,
    eventLiveActivityWeekendsEnabled: state.eventLiveActivityWeekendsEnabled,
    widgetSettings: loadHomeWidgetSettings(),
    appAppearance: { accent: state.accent, tier: state.tier, ownedThemes: state.ownedThemes },
    rotationCycles: state.rotationCycles,
    breaks: state.breaks,
    currentLocation: getLastKnownLocation(LOCATION_CACHE_MAX_AGE_MS),
  });
  const json = JSON.stringify(snapshot);
  const content = payloadContent(json);
  if (!force && content === lastPayload) return;

  if (!Capacitor.isNativePlatform()) {
    try { localStorage.setItem(SNAPSHOT_KEY, json); } catch { /* storage unavailable */ }
    lastPayload = content;
    return;
  }
  try {
    let remote: { eventUpdateURL?: string; eventUpdateHeaders?: Record<string, string>; eventUpdateOwner?: string } = {};
    if (Capacitor.getPlatform() === "ios") {
      try {
        const [{ apiHeadersAsync }, { API_BASE }, { auth }] = await Promise.all([import("./ai"), import("./apiBase"), import("./firebase")]);
        const owner = auth?.currentUser?.uid || "";
        const headers = await apiHeadersAsync({ "Content-Type": "application/json" });
        if (owner === (auth?.currentUser?.uid || "")) {
          remote = { eventUpdateURL: `${API_BASE}/api/widgets/event-activity`, eventUpdateHeaders: headers, eventUpdateOwner: owner };
        }
      } catch { /* Local widget timelines must still work offline. */ }
    }
    await WidgetBridge.setSnapshot({ group: APP_GROUP, key: SNAPSHOT_KEY, json, ...remote });
    // Cache only a confirmed native write. A transient plugin failure must not
    // prevent the next state change from repairing the widget.
    lastPayload = content;
  } catch {
    // A widget export must never interrupt the schedule UI.
  }
}

/**
 * Pomodoro controls cannot wait for the regular widget debounce: a user may lock
 * their phone immediately after tapping Start. Flush the shared timer state now
 * so the native Live Activity / foreground service is created from that action.
 */
export function flushPomodoroTimerToNative(): Promise<void> {
  return exportWidgetSnapshot(true);
}

/** Persist the native-surface preference in the shared app group and reconcile
 * any active Live Activities immediately. Web builds simply keep the app
 * preference; the native bridge is intentionally best-effort. */
export async function setLockScreenWidgetsEnabled(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform() || !WidgetBridge.setLockScreenWidgetsEnabled) return;
  try {
    await WidgetBridge.setLockScreenWidgetsEnabled({ enabled });
  } catch {
    // Older native shells do not expose this method yet.
  }
}

/**
 * Native widget actions update the native snapshot first. Always consume them
 * before exporting app state so launch-time rehydration cannot overwrite a
 * just-started timer with an older idle snapshot.
 */
export function syncWidgetSnapshot(force = false): Promise<void> {
  queuedWidgetSync = true;
  queuedWidgetSyncForce ||= force;
  if (pendingWidgetSync) return pendingWidgetSync;
  pendingWidgetSync = (async () => {
    // A new foreground/deep-link event can arrive while the current export is
    // underway. Preserve a later forced refresh instead of dropping it behind
    // the in-flight write, which is especially important for native widgets.
    do {
      queuedWidgetSync = false;
      const syncForce = queuedWidgetSyncForce;
      queuedWidgetSyncForce = false;
      await importPendingWidgetActions();
      await exportWidgetSnapshot(syncForce);
    } while (queuedWidgetSync);
  })().finally(() => {
    pendingWidgetSync = null;
  });
  return pendingWidgetSync;
}

function meaningfulWidgetStateChanged(
  state: ReturnType<typeof useStore.getState>,
  previous: ReturnType<typeof useStore.getState>,
): boolean {
  return state.events !== previous.events
    || state.eventCombinations !== previous.eventCombinations
    || state.sharedEvents !== previous.sharedEvents
    || state.shareView !== previous.shareView
    || state.goals !== previous.goals
    || state.retention !== previous.retention
    || state.pomodoroSessions !== previous.pomodoroSessions
    || state.pomodoroSettings !== previous.pomodoroSettings
    || state.pomodoroTimer !== previous.pomodoroTimer
    || state.todaySourceSelection !== previous.todaySourceSelection
    || state.eventLiveActivityEnabled !== previous.eventLiveActivityEnabled
    || state.eventLiveActivityWeekdaysEnabled !== previous.eventLiveActivityWeekdaysEnabled
    || state.eventLiveActivityWeekendsEnabled !== previous.eventLiveActivityWeekendsEnabled
    || state.accent !== previous.accent
    || state.tier !== previous.tier
    || state.ownedThemes !== previous.ownedThemes
    || state.rotationCycles !== previous.rotationCycles
    || state.breaks !== previous.breaks;
}

/** Subscribe once to the state that contributes to the native widget artifact. */
export function installWidgetSnapshotSubscriber(): () => void {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const nativeListenerRemovers: Array<() => void> = [];
  const schedule = (force = false) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => {
      timeout = null;
      void syncWidgetSnapshot(force);
    }, force ? 0 : WRITE_DEBOUNCE_MS);
  };
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (meaningfulWidgetStateChanged(state, previous)) schedule();
  });
  const onWidgetSettings = () => schedule(true);
  window.addEventListener(HOME_WIDGET_SETTINGS_EVENT, onWidgetSettings);
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      schedule(true);
      return;
    }
    // Flush a final edit before a native WebView is suspended. Otherwise the
    // next refresh may not happen until the user opens Fasti again.
    if (timeout) {
      clearTimeout(timeout);
      timeout = null;
    }
    void syncWidgetSnapshot(true);
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  if (Capacitor.isNativePlatform()) {
    void import("@capacitor/app").then(async ({ App }) => {
      const stateListener = await App.addListener("appStateChange", ({ isActive }) => {
        schedule(true);
      });
      const urlListener = await App.addListener("appUrlOpen", ({ url }) => {
        if (String(url || "").toLowerCase().startsWith("fasti://widget")) {
          schedule(true);
        }
      });
      const removers = [() => stateListener.remove(), () => urlListener.remove()];
      if (disposed) removers.forEach((remove) => remove());
      else nativeListenerRemovers.push(...removers);
    }).catch(() => {});
  }
  void syncWidgetSnapshot(true);
  return () => {
    disposed = true;
    unsubscribe();
    window.removeEventListener(HOME_WIDGET_SETTINGS_EVENT, onWidgetSettings);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    nativeListenerRemovers.forEach((remove) => remove());
    if (timeout) clearTimeout(timeout);
  };
}
