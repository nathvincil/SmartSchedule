import { registerPlugin, Capacitor } from "@capacitor/core";
import dayjs from "dayjs";
import { useStore } from "./store";
import { expandEvents, fmtTime, todayISO, toMin } from "./date";
import type { SchedEvent } from "./types";

/**
 * Bridge to the iOS home-screen widget.
 *
 * WidgetKit widgets can't read the app's Zustand store, so the app writes a small JSON
 * snapshot into the shared App Group container; the widget's timeline provider reads it.
 * The native side (a tiny Capacitor plugin, see the Xcode guide) just persists the JSON to
 * `UserDefaults(suiteName: APP_GROUP)` and calls `WidgetCenter.reloadAllTimelines()`.
 *
 * No-ops cleanly on web / Android / before the native plugin exists.
 */
interface WidgetBridgePlugin {
  setSnapshot(options: { group: string; key: string; json: string }): Promise<void>;
  reload(): Promise<void>;
}

const WidgetBridge = registerPlugin<WidgetBridgePlugin>("WidgetBridge");

// Must match the App Group id you create in Xcode and the widget's UserDefaults suite name.
export const APP_GROUP = "group.com.getfasti.app";
export const SNAPSHOT_KEY = "fasti.widget.snapshot";
const MAX_AGENDA = 5;

export interface WidgetAgendaItem {
  title: string;
  time: string; // "9:00 AM" or "All day"
  category: string;
  done: boolean;
  past: boolean;
}

export interface WidgetSnapshot {
  updatedAt: string; // ISO
  next: { title: string; time: string; location: string; category: string; minutesUntil: number } | null;
  agenda: WidgetAgendaItem[];
  remaining: number; // how many timed events are still ahead today
  insight: string; // one-line, planner-style read on the rest of the day
}

/** Build today's timed agenda (expanded, recurrence-aware), sorted by start. */
function todaysTimedEvents(events: SchedEvent[]): SchedEvent[] {
  const today = dayjs();
  const occ = expandEvents(events, today.startOf("day"), today.endOf("day"));
  return occ
    .filter((e) => !e.cancelled && !e.allDay && !e.reminder && e.date === todayISO())
    .sort((a, b) => toMin(a.start) - toMin(b.start));
}

function isDone(e: SchedEvent): boolean {
  if (e.recurrence && e.recurrence !== "none") return (e.doneDates || []).includes(e.date);
  return !!e.done;
}

/** A short, planner-voice read on the rest of today — the "live insight" line. */
function buildInsight(timed: SchedEvent[], nowMin: number): string {
  const ahead = timed.filter((e) => toMin(e.end || e.start) > nowMin && !isDone(e));
  if (!ahead.length) return timed.length ? "You're all clear for the rest of today." : "Nothing scheduled today — a clean slate.";

  // Find the first gap of >= 90 min between now and the next few events → a focus window.
  let cursor = Math.max(nowMin, toMin(ahead[0].start) <= nowMin ? toMin(ahead[0].end) : nowMin);
  for (const e of ahead) {
    const s = toMin(e.start);
    if (s - cursor >= 90) {
      return `~${Math.round((s - cursor) / 60)}h free until ${fmtTime(ahead.find((x) => toMin(x.start) === s)?.start || e.start)} — good for deep work.`;
    }
    cursor = Math.max(cursor, toMin(e.end || e.start));
  }
  const next = ahead[0];
  const mins = Math.max(0, toMin(next.start) - nowMin);
  if (mins <= 0) return `${next.title} is on now. ${ahead.length - 1} more after.`;
  return `${ahead.length} left today — next in ${mins < 60 ? `${mins} min` : `${Math.round(mins / 60)}h`}. Back-to-back, pace yourself.`;
}

/** Compute the current widget snapshot from the live store. */
export function buildWidgetSnapshot(): WidgetSnapshot {
  const events = useStore.getState().events;
  const timed = todaysTimedEvents(events);
  const nowMin = dayjs().hour() * 60 + dayjs().minute();

  const agenda: WidgetAgendaItem[] = timed.slice(0, MAX_AGENDA).map((e) => ({
    title: e.title,
    time: fmtTime(e.start),
    category: e.category,
    done: isDone(e),
    past: toMin(e.end || e.start) <= nowMin,
  }));

  const upNext = timed.find((e) => toMin(e.start) >= nowMin && !isDone(e))
    || timed.find((e) => toMin(e.end || e.start) > nowMin && !isDone(e));

  const next = upNext
    ? {
        title: upNext.title,
        time: fmtTime(upNext.start),
        location: upNext.location || "",
        category: upNext.category,
        minutesUntil: Math.max(0, toMin(upNext.start) - nowMin),
      }
    : null;

  return {
    updatedAt: new Date().toISOString(),
    next,
    agenda,
    remaining: timed.filter((e) => toMin(e.end || e.start) > nowMin && !isDone(e)).length,
    insight: buildInsight(timed, nowMin),
  };
}

let _lastJson = "";

/**
 * Write the latest snapshot to the shared container and refresh the widget.
 * Skips the native call when the payload hasn't changed, so it's cheap to call often.
 */
export async function exportWidgetSnapshot(force = false): Promise<void> {
  if (Capacitor.getPlatform() !== "ios") return; // iOS-only widget for now
  try {
    const json = JSON.stringify(buildWidgetSnapshot());
    if (!force && json === _lastJson) return;
    _lastJson = json;
    await WidgetBridge.setSnapshot({ group: APP_GROUP, key: SNAPSHOT_KEY, json });
    await WidgetBridge.reload();
  } catch {
    // Plugin not installed yet (pre-Xcode setup) or unavailable — ignore silently.
  }
}
