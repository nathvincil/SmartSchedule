import dayjs from "dayjs";
import { estimateCommuteBetweenPoints, fastestWithin, travelMinutes } from "./commute";
import { expandEvents, isTimedEvent } from "./date";
import { parseLatLng } from "./maps";
import { forgettability } from "./reminderScore";
import { currentStreak, streakInfo, type RetentionProgress } from "./retention";
import { cycleLabelForDate, rotationCycleWithBreaks } from "./rotation";
import { selectVisibleEvents } from "./store";
import type {
  Break,
  CommuteMethod,
  Goals,
  PomodoroSession,
  RotationCycle,
  SchedEvent,
  SharedSchedEvent,
  ShareViewState,
} from "./types";
import { filterUpNextEvents, upNextSourceIds, upNextSources } from "./upNextFilter";

export const WIDGET_SNAPSHOT_KEY = "fasti.widgetSnapshot.v1";

export interface WidgetSnapshotState {
  events: SchedEvent[];
  sharedEvents: Record<string, SharedSchedEvent>;
  shareView: ShareViewState;
  goals: Goals;
  retention: RetentionProgress;
  pomodoroSessions: PomodoroSession[];
  rotationCycles: RotationCycle[];
  breaks: Break[];
  /** Supplied by the data-layer subscriber from the existing trusted location cache. */
  currentLocation?: { lat: number; lng: number } | null;
}

export interface WidgetEventSummary {
  id: string;
  title: string;
  date: string;
  start: string;
  category: string;
  location?: string;
}

export interface WidgetSnapshot {
  streak: { count: number; alive: boolean; includesToday: boolean };
  upNext: WidgetEventSummary | null;
  easyToMiss: (WidgetEventSummary & { score: number }) | null;
  leaveBy: (WidgetEventSummary & {
    time: string;
    distanceKm: number;
    travelMinutes: number;
    method: CommuteMethod;
    fastestMethod: CommuteMethod;
  }) | null;
  cycleDay: Array<{ name: string; label: string }>;
  generatedAt: string;
}

function eventSummary(event: SchedEvent): WidgetEventSummary {
  return {
    id: event.id,
    title: event.title,
    date: event.date,
    start: event.start,
    category: event.category,
    ...(event.location?.trim() ? { location: event.location.trim() } : {}),
  };
}

function upcomingOccurrences(state: WidgetSnapshotState, now: dayjs.Dayjs, days: number): SchedEvent[] {
  const visible = selectVisibleEvents(state);
  const expanded = expandEvents(visible, now.subtract(1, "day"), now.add(days, "day"), {
    rotationCycles: state.rotationCycles,
    breaks: state.breaks,
  }).filter((event) => {
    if (event.cancelled || !isTimedEvent(event)) return false;
    const start = dayjs(`${event.date}T${event.start}`);
    return start.isAfter(now) && start.isBefore(now.add(days, "day"));
  });

  // Match Home's source contract: the available owner ids come from the full
  // shared-event map, never just the rolling upcoming slice.
  const sourceIds = upNextSourceIds(upNextSources(Object.values(state.sharedEvents)));
  return filterUpNextEvents(expanded, sourceIds)
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
}

function buildEasyToMiss(events: SchedEvent[]): WidgetSnapshot["easyToMiss"] {
  let best: { event: SchedEvent; score: number } | null = null;
  const byDate = new Map<string, SchedEvent[]>();
  for (const event of events) byDate.set(event.date, [...(byDate.get(event.date) || []), event]);
  for (const event of events) {
    const score = forgettability(event, byDate.get(event.date) || []).score;
    if (!best || score > best.score) best = { event, score };
  }
  return best ? { ...eventSummary(best.event), score: best.score } : null;
}

function buildLeaveBy(
  events: SchedEvent[],
  state: WidgetSnapshotState,
  now: dayjs.Dayjs,
): WidgetSnapshot["leaveBy"] {
  if (!state.currentLocation) return null;
  const target = events.find((event) => !!parseLatLng(event.location));
  if (!target) return null;
  const destination = parseLatLng(target.location);
  if (!destination) return null;

  const estimate = estimateCommuteBetweenPoints(
    { lat: state.currentLocation.lat, lon: state.currentLocation.lng },
    { lat: destination.lat, lon: destination.lng },
  );
  const gapMinutes = Math.max(0, dayjs(`${target.date}T${target.start}`).diff(now, "minute"));
  const preferred = target.commuteMethod || state.goals.commuteMethod || "transit";
  const fastestMethod = fastestWithin(estimate, gapMinutes);
  // `estimate.byMethod` is authoritative; this call also deliberately keeps the
  // snapshot tied to the shared commute duration function rather than local math.
  const fallbackMinutes = travelMinutes(estimate.km, preferred);
  const duration = estimate.byMethod[preferred] ?? fallbackMinutes;
  return {
    ...eventSummary(target),
    time: dayjs(`${target.date}T${target.start}`).subtract(duration, "minute").format("HH:mm"),
    distanceKm: estimate.km,
    travelMinutes: duration,
    method: preferred,
    fastestMethod,
  };
}

/** Assemble the complete, deliberately tiny native-widget payload from app state. */
export function buildWidgetSnapshot(state: WidgetSnapshotState, nowMs?: number): WidgetSnapshot {
  const now = dayjs(nowMs ?? Date.now());
  const activeDates = [...new Set([
    ...(state.retention?.streakDates || []),
    ...(state.pomodoroSessions || []).map((session) => dayjs(session.completedAt).format("YYYY-MM-DD")),
  ])];
  const info = streakInfo(activeDates, now, state.breaks, state.retention?.streakFreezeDates || []);
  const count = nowMs === undefined
    ? currentStreak(activeDates, now, state.breaks, state.retention?.streakFreezeDates || [])
    : info.count;
  const twoDayUpcoming = upcomingOccurrences(state, now, 2);
  const sevenDayUpcoming = upcomingOccurrences(state, now, 7);
  return {
    streak: { count, alive: info.alive, includesToday: info.includesToday },
    upNext: twoDayUpcoming[0] ? eventSummary(twoDayUpcoming[0]) : null,
    easyToMiss: buildEasyToMiss(sevenDayUpcoming),
    leaveBy: buildLeaveBy(twoDayUpcoming, state, now),
    cycleDay: state.rotationCycles
      .map((cycle) => ({ name: cycle.name, label: cycleLabelForDate(rotationCycleWithBreaks(cycle, state.breaks), now.format("YYYY-MM-DD")) }))
      .filter((entry): entry is { name: string; label: string } => !!entry.label),
    generatedAt: now.toISOString(),
  };
}
