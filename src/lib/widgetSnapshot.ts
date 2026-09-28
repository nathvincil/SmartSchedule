import { eventPlaceLabel } from "./eventRoom";
import dayjs from "dayjs";
import { estimateCommuteBetweenPoints, fastestWithin, travelMinutes } from "./commute";
import { expandEvents, isTimedEvent } from "./date";
import { parseLatLng } from "./maps";
import { forgettability } from "./reminderScore";
import { currentStreak, streakInfo, type RetentionProgress } from "./retention";
import { cycleLabelForDate, rotationCycleWithBreaks } from "./rotation";
import { selectVisibleEvents } from "./store";
import {
  DEFAULT_HOME_WIDGET_SETTINGS,
  homeWidgetThemeTokens,
  resolvedHomeWidgetAccent,
  type HomeWidgetSettings,
  type HomeWidgetThemeTokens,
} from "./homeWidgets";
import type { Accent, OwnedTheme } from "./themeCatalog";
import type { Tier } from "./tiers";
import type {
  Break,
  CommuteMethod,
  EventTask,
  Goals,
  PomodoroSettings,
  PomodoroSession,
  PomodoroTimerState,
  RotationCycle,
  SchedEvent,
  SharedSchedEvent,
  ShareViewState,
} from "./types";
import { filterUpNextEvents, upNextSourceIds, upNextSources, type UpNextSourceSelection } from "./upNextFilter";
import { normalizePomodoroSettings } from "./pomodoro";

export const WIDGET_SNAPSHOT_KEY = "fasti.widgetSnapshot.v1";

export interface WidgetSnapshotState {
  events: SchedEvent[];
  eventCombinations?: import("./types").EventCombination[];
  sharedEvents: Record<string, SharedSchedEvent>;
  shareView: ShareViewState;
  goals: Goals;
  retention: RetentionProgress;
  pomodoroSessions: PomodoroSession[];
  pomodoroSettings?: PomodoroSettings;
  pomodoroTimer?: PomodoroTimerState;
  todaySourceSelection?: UpNextSourceSelection;
  eventLiveActivityEnabled?: boolean;
  eventLiveActivityWeekdaysEnabled?: boolean;
  eventLiveActivityWeekendsEnabled?: boolean;
  widgetSettings?: HomeWidgetSettings;
  appAppearance?: { accent: Accent; tier: Tier; ownedThemes: readonly OwnedTheme[] };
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
  room?: string;
  end?: string;
  allDay?: boolean;
  reminder?: boolean;
  done?: boolean;
  taskProgress?: number;
  startAt?: number;
  endAt?: number;
}

export interface WidgetSnapshot {
  appearance: HomeWidgetThemeTokens;
  streak: { count: number; alive: boolean; includesToday: boolean };
  upNext: WidgetEventSummary | null;
  /** The same filtered queue used by Up Next, so native surfaces can move
   * through events without inventing a second filtering rule. */
  upNextQueue: WidgetEventSummary[];
  lockScreenEventCard: { enabled: boolean; weekdays: boolean; weekends: boolean };
  today: WidgetEventSummary[];
  focus: {
    status: "idle" | "running" | "paused";
    phase: "work" | "shortBreak" | "longBreak";
    durationMs: number;
    remainingMs: number;
    endAt?: number;
    workMinutes: number;
    shortBreakMinutes: number;
    longBreakMinutes: number;
    workSeconds: number;
    shortBreakSeconds: number;
    longBreakSeconds: number;
    cyclesBeforeLongBreak: number;
    completedWorkCycles: number;
    updatedAt: number;
  };
  progress: { completedTasks: number; totalTasks: number; percent: number; focusMinutes: number };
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
  const startAt = dayjs(`${event.date}T${event.start}`).valueOf();
  let endAt = event.end ? dayjs(`${event.endDate || event.date}T${event.end}`).valueOf() : startAt;
  if (event.end && endAt < startAt && !event.endDate) endAt = dayjs(endAt).add(1, "day").valueOf();
  const progress = event.tasks?.some(taskTracksProgress)
    ? Math.round(taskListProgress(event.tasks) * 100)
    : undefined;
  return {
    id: event.id,
    title: event.title,
    date: event.date,
    start: event.start,
    category: event.category,
    ...(!event.allDay && Number.isFinite(startAt) && endAt > startAt ? { startAt, endAt } : {}),
    ...(event.end ? { end: event.end } : {}),
    ...(event.allDay ? { allDay: true } : {}),
    ...(event.reminder ? { reminder: true } : {}),
    ...(event.done ? { done: true } : {}),
    ...(progress !== undefined ? { taskProgress: progress } : {}),
    // Native widgets/Live Activities consume this display-only location label.
    // Keep room first so narrow widgets retain the actionable indoor destination.
    ...(eventPlaceLabel(event) ? { location: eventPlaceLabel(event) } : {}),
    ...(event.room?.trim() ? { room: event.room.trim() } : {}),
  };
}

function taskProgress(task: EventTask): number {
  if (task.done) return 1;
  if (task.subtasks?.length) return taskListProgress(task.subtasks);
  return task.trackProgress === true
    ? Math.max(0, Math.min(1, Number(task.progress || 0) / 100))
    : 0;
}

function taskTracksProgress(task: EventTask): boolean {
  return task.trackProgress === true || !!task.subtasks?.some(taskTracksProgress);
}

function taskListProgress(tasks: EventTask[]): number {
  if (!tasks.length) return 0;
  let weighted = 0;
  let totalWeight = 0;
  for (const task of tasks) {
    const weight = Math.max(0.01, Number(task.weight || 1));
    weighted += taskProgress(task) * weight;
    totalWeight += weight;
  }
  return totalWeight ? weighted / totalWeight : 0;
}

function leafTasks(tasks: EventTask[]): EventTask[] {
  return tasks.flatMap((task) => task.subtasks?.length ? leafTasks(task.subtasks) : [task]);
}

function todayOccurrences(state: WidgetSnapshotState, now: dayjs.Dayjs): SchedEvent[] {
  return expandEvents(selectVisibleEvents(state), now.startOf("day"), now.endOf("day"), {
    rotationCycles: state.rotationCycles,
    breaks: state.breaks,
  })
    .filter((event) => !event.cancelled && event.date === now.format("YYYY-MM-DD"))
    .sort((a, b) => {
      const aRank = a.allDay ? 0 : a.reminder ? 1 : 2;
      const bRank = b.allDay ? 0 : b.reminder ? 1 : 2;
      return aRank - bRank || a.start.localeCompare(b.start) || a.title.localeCompare(b.title);
    });
}

function focusSnapshot(state: WidgetSnapshotState, nowMs: number): WidgetSnapshot["focus"] {
  const timer = state.pomodoroTimer;
  const settings = normalizePomodoroSettings(state.pomodoroSettings);
  const workSeconds = settings.workSeconds ?? Math.round(settings.workMinutes * 60);
  const shortBreakSeconds = settings.shortBreakSeconds ?? Math.round(settings.shortBreakMinutes * 60);
  const longBreakSeconds = settings.longBreakSeconds ?? Math.round(settings.longBreakMinutes * 60);
  const snapshotSettings = {
    // Keep the legacy integer fields decodable by older native widget builds.
    workMinutes: Math.round(workSeconds / 60),
    shortBreakMinutes: Math.round(shortBreakSeconds / 60),
    longBreakMinutes: Math.round(longBreakSeconds / 60),
    workSeconds,
    shortBreakSeconds,
    longBreakSeconds,
    cyclesBeforeLongBreak: settings.cyclesBeforeLongBreak,
  };
  if (!timer) {
    return {
      status: "idle",
      phase: "work",
      durationMs: workSeconds * 1_000,
      remainingMs: workSeconds * 1_000,
      completedWorkCycles: 0,
      updatedAt: 0,
      ...snapshotSettings,
    };
  }
  const remainingMs = timer.status === "running"
    ? Math.max(0, timer.durationMs - Math.max(0, nowMs - (timer.startedAt || nowMs)))
    : timer.status === "paused"
      ? Math.max(0, timer.pausedRemainingMs ?? timer.durationMs)
      : Math.max(0, timer.phaseDurationMs ?? timer.durationMs);
  return {
    status: timer.status,
    phase: timer.phase,
    durationMs: Math.max(0, timer.phaseDurationMs ?? timer.durationMs),
    remainingMs,
    ...(timer.status === "running" ? { endAt: nowMs + remainingMs } : {}),
    completedWorkCycles: Math.max(0, Math.round(timer.completedWorkCycles || 0)),
    updatedAt: Math.max(0, Math.round(timer.updatedAt ?? timer.startedAt ?? 0)),
    ...snapshotSettings,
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
      const summary = eventSummary(event);
      return (summary.endAt ?? start.valueOf()) > now.valueOf() && start.isBefore(now.add(days, "day"));
  });

  // Match Home's source contract: the available owner ids come from the full
  // shared-event map, never just the rolling upcoming slice.
  const sourceIds = upNextSourceIds(upNextSources(Object.values(state.sharedEvents)));
  const selection = state.todaySourceSelection ?? sourceIds;
  return filterUpNextEvents(expanded, selection)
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
  const timestamp = nowMs ?? Date.now();
  const now = dayjs(timestamp);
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
  const upNextQueue = sevenDayUpcoming.slice(0, 32).map(eventSummary);
  const todaysEvents = todayOccurrences(state, now);
  const leafTaskList = todaysEvents.flatMap((event) => leafTasks(event.tasks || []));
  const completedTasks = leafTaskList.filter((task) => task.done || taskProgress(task) >= 1).length;
  const taskProgressValues = todaysEvents.flatMap((event) => {
    if (event.tasks?.length) return [taskListProgress(event.tasks)];
    return event.done === undefined ? [] : [event.done ? 1 : 0];
  });
  const taskPercent = taskProgressValues.length
    ? Math.round(taskProgressValues.reduce((sum, value) => sum + value, 0) / taskProgressValues.length * 100)
    : 0;
  const focusMinutes = state.pomodoroSessions
    .filter((session) => dayjs(session.completedAt).isSame(now, "day"))
    .reduce((sum, session) => sum + Math.max(0, Number(session.durationMinutes || 0)), 0);
  const widgetSettings = state.widgetSettings || DEFAULT_HOME_WIDGET_SETTINGS;
  const appAppearance = state.appAppearance || { accent: "default" as Accent, tier: "free" as Tier, ownedThemes: [] };
  const widgetAccent = resolvedHomeWidgetAccent({
    settings: widgetSettings,
    appAccent: appAppearance.accent,
    tier: appAppearance.tier,
    ownedThemes: appAppearance.ownedThemes,
  });
  return {
    appearance: homeWidgetThemeTokens(widgetAccent, widgetSettings.mode),
    streak: { count, alive: info.alive, includesToday: info.includesToday },
    upNext: upNextQueue[0] || null,
    upNextQueue,
    lockScreenEventCard: {
      enabled: state.eventLiveActivityEnabled !== false,
      weekdays: state.eventLiveActivityWeekdaysEnabled !== false,
      weekends: state.eventLiveActivityWeekendsEnabled !== false,
    },
    today: todaysEvents.slice(0, 7).map(eventSummary),
    focus: focusSnapshot(state, timestamp),
    progress: {
      completedTasks,
      totalTasks: leafTaskList.length,
      percent: taskPercent,
      focusMinutes: Math.round(focusMinutes),
    },
    easyToMiss: buildEasyToMiss(sevenDayUpcoming),
    leaveBy: buildLeaveBy(twoDayUpcoming, state, now),
    cycleDay: state.rotationCycles
      .map((cycle) => ({ name: cycle.name, label: cycleLabelForDate(rotationCycleWithBreaks(cycle, state.breaks), now.format("YYYY-MM-DD")) }))
      .filter((entry): entry is { name: string; label: string } => !!entry.label),
    generatedAt: now.toISOString(),
  };
}
