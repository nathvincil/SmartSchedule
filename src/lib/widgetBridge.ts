import { Capacitor, registerPlugin } from "@capacitor/core";
import { getLastKnownLocation } from "./permissions";
import { useStore } from "./store";
import { buildWidgetSnapshot, WIDGET_SNAPSHOT_KEY } from "./widgetSnapshot";

/**
 * Existing cross-process bridge contract. Its native implementation belongs to
 * the WidgetKit/App Widget IDE pass; this work package intentionally stops at
 * producing and writing the shared JSON artifact.
 */
interface WidgetBridgePlugin {
  setSnapshot(options: { group: string; key: string; json: string }): Promise<void>;
  reload(): Promise<void>;
}

const WidgetBridge = registerPlugin<WidgetBridgePlugin>("WidgetBridge");

export const APP_GROUP = "group.com.getfasti.app";
export const SNAPSHOT_KEY = WIDGET_SNAPSHOT_KEY;
const LOCATION_CACHE_MAX_AGE_MS = 20 * 60_000;
const WRITE_DEBOUNCE_MS = 1_200;

let lastPayload = "";

function payloadContent(json: string): string {
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    delete parsed.generatedAt;
    return JSON.stringify(parsed);
  } catch {
    return json;
  }
}

/** Build and write the latest small snapshot. Native bridge absence is expected
 * until the separately-scoped IDE target is installed, so it fails closed. */
export async function exportWidgetSnapshot(force = false): Promise<void> {
  const state = useStore.getState();
  const snapshot = buildWidgetSnapshot({
    events: state.events,
    sharedEvents: state.sharedEvents,
    shareView: state.shareView,
    goals: state.goals,
    retention: state.retention,
    pomodoroSessions: state.pomodoroSessions,
    rotationCycles: state.rotationCycles,
    breaks: state.breaks,
    currentLocation: getLastKnownLocation(LOCATION_CACHE_MAX_AGE_MS),
  });
  const json = JSON.stringify(snapshot);
  const content = payloadContent(json);
  if (!force && content === lastPayload) return;
  lastPayload = content;

  if (!Capacitor.isNativePlatform()) {
    try { localStorage.setItem(SNAPSHOT_KEY, json); } catch { /* storage unavailable */ }
    return;
  }
  try {
    await WidgetBridge.setSnapshot({ group: APP_GROUP, key: SNAPSHOT_KEY, json });
    await WidgetBridge.reload();
  } catch {
    // Expected until the native widget bridge is added in the IDE-only follow-up.
  }
}

function meaningfulWidgetStateChanged(
  state: ReturnType<typeof useStore.getState>,
  previous: ReturnType<typeof useStore.getState>,
): boolean {
  return state.events !== previous.events
    || state.sharedEvents !== previous.sharedEvents
    || state.shareView !== previous.shareView
    || state.goals !== previous.goals
    || state.retention !== previous.retention
    || state.pomodoroSessions !== previous.pomodoroSessions
    || state.rotationCycles !== previous.rotationCycles
    || state.breaks !== previous.breaks;
}

/** Subscribe once to the state that contributes to the native widget artifact. */
export function installWidgetSnapshotSubscriber(): () => void {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const schedule = (force = false) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => {
      timeout = null;
      void exportWidgetSnapshot(force);
    }, force ? 0 : WRITE_DEBOUNCE_MS);
  };
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (meaningfulWidgetStateChanged(state, previous)) schedule();
  });
  schedule(true);
  return () => {
    unsubscribe();
    if (timeout) clearTimeout(timeout);
  };
}
