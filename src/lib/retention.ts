import dayjs from "dayjs";
import { areRelatedCourseEvents, eventOverlapZones, overlapSuggestionKey } from "./relatedCourseEvents";
import type { Break, Category, CheckIn, Goals, Persona, RotationCycle, SchedEvent } from "./types";
import type { ImportJob } from "./importJob";
import type { WeekMetrics } from "./diagnostics";
import { dateFallsInBreak, expandEvents, fmtMins, fmtTime, fromMin, isTimedEvent, minutes, overlapMinutes, toMin } from "./date";
import { compareEventTimes } from "./eventSanitize";
import { isDuplicateLikeEvent, normalizeEventTitleForMatch } from "./eventIdentity";
import { bufferTitleFor, isBufferEvent } from "./eventMeta";
import { isReceivedSharedProjection } from "./sharedEventIdentity";
import { validateScheduleCandidate } from "./scheduleSafety";
import { isCheckInTrackableEvent } from "./checkInPlan";

export type RetentionIntent =
  | "confirmToday"
  | "reviewImport"
  | "rebalance"
  | "fixConflict"
  | "commuteBuffer"
  | "payForecast"
  | "studyBlock"
  | "checkIn"
  | "weeklyReview"
  | "widgets"
  | "monthInsight";

export type RetentionPriority = "high" | "medium" | "low";

export interface RetentionActionTarget {
  date?: string;
  eventIds?: string[];
  shareIds?: string[];
  view?: "today" | "week" | "money" | "widgets";
  event?: Omit<SchedEvent, "id">;
}

export interface FirstWeekAction {
  id: string;
  day: number;
  intent: RetentionIntent;
  priority: RetentionPriority;
  title: string;
  body: string;
  cta: string;
  doneLabel?: string;
  icon: "spark" | "calendar" | "alert" | "car" | "pay" | "study" | "check" | "widget";
  accent: string;
  target?: RetentionActionTarget;
  notifyHour: number;
}

export interface RetentionProgress {
  completedActionIds: string[];
  dismissedActionIds: string[];
  streakDates: string[];
  streakFreezeDates?: string[];
  lastStreakTick?: { date: string; state: "started" | "continued" | "freeze" | "break" };
  lastActionAt?: number;
  /** Conflict keys snoozed until a timestamp; unlike completion, this does not
   * pretend the overlap was fixed. */
  conflictReminders?: Record<string, number>;
  /** Conflict keys the user explicitly chose never to be prompted about again. */
  conflictNeverAsk?: string[];
  /** Local calendar suggestions explicitly discarded without deleting either source. */
  discardedOverlapSuggestions?: string[];
  /** The Launch Week card was dismissed for this local calendar day. */
  launchWeekDismissedDate?: string;
}

function normalizeRetentionProgress(progress?: RetentionProgress | null): RetentionProgress {
  const base = progress || { completedActionIds: [], dismissedActionIds: [], streakDates: [] };
  return {
    completedActionIds: Array.isArray(base.completedActionIds) ? base.completedActionIds : [],
    dismissedActionIds: Array.isArray(base.dismissedActionIds) ? base.dismissedActionIds : [],
    streakDates: Array.isArray(base.streakDates) ? base.streakDates : [],
    streakFreezeDates: Array.isArray(base.streakFreezeDates) ? base.streakFreezeDates : [],
    ...(base.lastStreakTick && typeof base.lastStreakTick === "object" ? { lastStreakTick: base.lastStreakTick } : {}),
    ...(typeof base.lastActionAt === "number" ? { lastActionAt: base.lastActionAt } : {}),
    conflictReminders: base.conflictReminders && typeof base.conflictReminders === "object"
      ? Object.fromEntries(Object.entries(base.conflictReminders).filter(([, value]) => typeof value === "number" && Number.isFinite(value)).slice(0, 300))
      : {},
    discardedOverlapSuggestions: Array.isArray(base.discardedOverlapSuggestions) ? base.discardedOverlapSuggestions.filter((x) => typeof x === "string").slice(-200) : [],
    conflictNeverAsk: Array.isArray(base.conflictNeverAsk) ? base.conflictNeverAsk.filter((x) => typeof x === "string") : [],
    ...(typeof base.launchWeekDismissedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(base.launchWeekDismissedDate)
      ? { launchWeekDismissedDate: base.launchWeekDismissedDate }
      : {}),
  };
}

/** Stable identity for the same two events, regardless of list order. */
export function conflictAlertKey(first: Pick<SchedEvent, "id" | "date">, second: Pick<SchedEvent, "id" | "date">): string {
  return `conflict:${first.date}:${[first.id, second.id].sort().join(":")}`;
}

export function conflictDismissalKeys(first: SchedEvent, second: SchedEvent): string[] {
  // Native IDs, categories and hours may change after an edit or a device switch.
  // Remember the user's decision for this named pair on this day as well as its IDs.
  const titles = [first, second].map((e) => normalizeEventTitleForMatch(e.title));
  return [conflictAlertKey(first, second), `conflict-pair:${JSON.stringify([first.id, second.id].sort())}`, ...(titles.every(Boolean)
    ? [`conflict-v2:${JSON.stringify([first.date, ...titles.sort()])}`] : [])];
}

export function conflictDismissalKeysForKey(key: string, events: SchedEvent[]): string[] {
  const date = key.match(/^conflict:(\d{4}-\d{2}-\d{2}):/)?.[1];
  if (!date) return [key];
  const occurrences = expandEvents(events, dayjs(date).startOf("day"), dayjs(date).endOf("day"));
  const byId = new Map(occurrences.map((event) => [event.id, event]));
  const pairIds = key.slice(`conflict:${date}:`.length);
  for (const first of occurrences) {
    const prefix = `${first.id}:`;
    if (!pairIds.startsWith(prefix)) continue;
    const second = byId.get(pairIds.slice(prefix.length));
    if (second && conflictAlertKey(first, second) === key) return conflictDismissalKeys(first, second);
  }
  return [key];
}

export function isConflictAlertSuppressed(progress: Pick<RetentionProgress, "conflictNeverAsk" | "conflictReminders" | "discardedOverlapSuggestions">, first: SchedEvent, second: SchedEvent, nowMs = Date.now()): boolean {
  return !!progress.discardedOverlapSuggestions?.includes(overlapSuggestionKey(first, second)) || conflictDismissalKeys(first, second).some((key) => progress.conflictNeverAsk?.includes(key)
    || Number(progress.conflictReminders?.[key] || 0) > nowMs);
}

export interface WeekHealth {
  score: number;
  label: string;
  summary: string;
  overloadedDays: number;
  tightTransitions: number;
  conflicts: number;
  studyGap: number;
  payForecast: number;
  progressCount: number;
  streak: number;
  streakState?: "started" | "continued" | "freeze" | "break";
  streakTickDate?: string;
  color: string;
}

export interface FirstWeekLoop {
  day: number;
  health: WeekHealth;
  actions: FirstWeekAction[];
}

export function buildFirstWeekLoop(args: {
  events: SchedEvent[];
  goals: Goals;
  persona: Persona;
  areas: Category[];
  metrics: WeekMetrics;
  checkIns: CheckIn[];
  importJobs: ImportJob[];
  onboardedAt?: number | null;
  progress?: RetentionProgress;
  rotationCycles?: RotationCycle[];
  breaks?: Break[];
  now?: dayjs.Dayjs;
}): FirstWeekLoop {
  const now = args.now || dayjs();
  const progress = normalizeRetentionProgress(args.progress);
  const events = Array.isArray(args.events) ? args.events : [];
  const checkIns = Array.isArray(args.checkIns) ? args.checkIns : [];
  const importJobs = Array.isArray(args.importJobs) ? args.importJobs : [];
  const areas = Array.isArray(args.areas) ? args.areas : [];
  const day = Math.max(1, Math.min(30, Math.floor(now.diff(dayjs(args.onboardedAt || now.valueOf()), "day")) + 1));
  const completed = new Set(progress.completedActionIds);
  const dismissed = new Set(progress.dismissedActionIds);
  const start = now.startOf("day");
  const end = now.add(7, "day").endOf("day");
  const expanded = expandEvents(events, start, end, { rotationCycles: args.rotationCycles, breaks: args.breaks }).filter((e) => !e.cancelled);
  const todayISO = now.format("YYYY-MM-DD");
  const todays = expanded.filter((e) => e.date === todayISO);
  const trackableToday = todays.filter(isCheckInTrackableEvent);
  const actions: FirstWeekAction[] = [];
  const launchWeekDismissedToday = progress.launchWeekDismissedDate === todayISO;

  const add = (action: FirstWeekAction) => {
    if (launchWeekDismissedToday) return;
    if (completed.has(action.id) || dismissed.has(action.id)) return;
    actions.push(action);
  };

  const readyImport = importJobs.find((j) => j.status === "ready" && !j.accepted && !j.dismissed && (j.results?.length || 0) > 0);
  if (readyImport) {
    add({
      id: `ret:import:${readyImport.id}`,
      day,
      intent: "reviewImport",
      priority: "high",
      title: "Your import is ready",
      body: `${readyImport.results?.length || 0} events are waiting for confirmation.`,
      cta: "Review import",
      icon: "spark",
      accent: "#a78bfa",
      notifyHour: 9,
      target: { view: "today" },
    });
  }

  const conflict = firstOverlap(expanded, progress, now.valueOf());
  const conflictKey = conflict?.key || "";
  if (conflict) {
    const related = areRelatedCourseEvents(conflict.first, conflict.second);
    const whenLabel = dayjs(conflict.first.date).isSame(dayjs(todayISO), "day")
      ? `Today ${fmtTime(conflict.first.start)}`
      : `${dayjs(conflict.first.date).format("ddd, MMM D")} · ${fmtTime(conflict.first.start)}`;
    add({
      id: `ret:conflict:${conflictKey}`,
      day,
      intent: "fixConflict",
      priority: "high",
      title: related ? "Related course events" : "Two events collide",
      // Lead with WHEN so the card says exactly which slot is in trouble; tapping the card
      // jumps to it, and the "Fix conflict" button still opens the resolver.
      body: `${whenLabel} — ${conflict.first.title} overlaps ${conflict.second.title} by ${fmtMins(conflict.minutes)}.`,
      cta: related ? "Merge events" : "Fix conflict",
      icon: related ? "calendar" : "alert",
      accent: related ? "#a78bfa" : "#ff6b6b",
      notifyHour: 11,
      target: { date: conflict.first.date, eventIds: [conflict.first.id, conflict.second.id], shareIds: [String((conflict.first as SchedEvent & { shareId?: string }).shareId || ""), String((conflict.second as SchedEvent & { shareId?: string }).shareId || "")] },
    });
  }

  const overloaded = args.metrics.perDay.find((d) => !dateFallsInBreak(d.date, args.breaks) && !dayjs(d.date).isBefore(dayjs(todayISO), "day") && d.load >= 10);
  if (overloaded) {
    add({
      id: `ret:overload:${overloaded.date}`,
      day,
      intent: "rebalance",
      priority: "high",
      title: `${dayjs(overloaded.date).format("dddd")} is overloaded`,
      body: `${Math.round(overloaded.load * 10) / 10}h planned. Open the week view and lighten the day.`,
      cta: "Rebalance week",
      icon: "alert",
      accent: "#ffb454",
      notifyHour: 17,
      target: { date: overloaded.date, view: "week" },
    });
  }

  const tight = args.metrics.tightTransitions.find((x) => !dateFallsInBreak(x.date, args.breaks) && !dayjs(x.date).isBefore(dayjs(todayISO), "day"));
  const buffer = tight ? bufferEventFor(tight, expanded, args.goals) : null;
  if (tight) {
    add({
      id: `ret:commute:${tight.date}:${tight.from}:${tight.to}`,
      day,
      intent: buffer ? "commuteBuffer" : "rebalance",
      priority: "medium",
      title: "Tight transition coming",
      body: `${tight.from} to ${tight.to} has only ${tight.gapMin} min.`,
      cta: buffer ? "Add buffer" : "Open week",
      icon: "car",
      accent: "#38bdf8",
      notifyHour: 8,
      target: buffer ? { date: tight.date, event: buffer } : { date: tight.date, view: "week" },
    });
  }

  const studyGap = Math.max(0, Math.round((args.metrics.requiredStudy - args.goals.studyTarget) * 10) / 10);
  const studyBlock = studyGap > 0 ? firstFreeBlock(expanded, now, Math.min(120, Math.max(60, Math.round(studyGap * 30)))) : null;
  if ((areas.includes("school") || args.persona === "student" || args.persona === "studentJob") && args.metrics.classHours > 0 && studyBlock) {
    const slotLabel = `${dayjs(`${studyBlock.date}T${studyBlock.start}`).format("ddd h:mm A")}–${dayjs(`${studyBlock.date}T${studyBlock.end}`).format("h:mm A")}`;
    add({
      id: `ret:study:${studyBlock.date}:${studyBlock.start}`,
      day,
      intent: "studyBlock",
      priority: studyGap >= 4 ? "high" : "medium",
      title: studyGap > 0 ? "Protect a study block" : "Lock in study time",
      body: studyGap > 0
        ? `${studyGap}h more study time would make this week safer. Suggested ${slotLabel} — tap to place it, you can change the time.`
        : `Suggested ${slotLabel} — tap to place it, you can change the time.`,
      cta: "Place study block",
      icon: "study",
      accent: "#c084fc",
      notifyHour: 15,
      target: {
        date: studyBlock.date,
        event: { title: "Focused study block", category: "school", date: studyBlock.date, start: studyBlock.start, end: studyBlock.end, recurrence: "none", notes: "Added from first-week loop" },
      },
    });
  }

  if ((areas.includes("work") || args.persona === "studentJob" || args.persona === "professional" || args.persona === "freelancer") && args.metrics.workHours > 0) {
    add({
      id: `ret:pay:${now.startOf("week").format("YYYY-MM-DD")}`,
      day,
      intent: "payForecast",
      priority: "medium",
      title: `Projected pay: $${Math.round(args.metrics.estPay)}`,
      body: `${args.metrics.workHours}h of work is on the books this week.`,
      cta: "Check forecast",
      icon: "pay",
      accent: "#4ade80",
      notifyHour: 12,
      target: { view: "money" },
    });
  }

  const checkinDue = !checkIns.some((c) => c.date === todayISO) && (
    now.hour() >= 16
    || trackableToday.some((e) => dayjs(`${e.date}T${e.end}`).isBefore(now))
  );
  if (checkinDue) {
    add({
      id: `ret:checkin:${todayISO}`,
      day,
      intent: "checkIn",
      priority: "medium",
      title: "Tune tomorrow",
      body: "Log what worked today so Fasti can adjust the next plan.",
      cta: "Open check-in",
      icon: "check",
      accent: "#18e0c8",
      notifyHour: 20,
      target: { view: "today" },
    });
  }

  if (trackableToday.length > 0) {
    add({
      id: `ret:confirm:${todayISO}`,
      day,
      intent: "confirmToday",
      priority: "low",
      title: "Confirm today's plan",
      body: `${trackableToday.length} event${trackableToday.length === 1 ? "" : "s"} today. Make sure the first move is clear.`,
      cta: "Looks right",
      icon: "calendar",
      accent: "#60a5fa",
      notifyHour: 7,
      target: { view: "today" },
    });
  }

  const isReviewMoment = now.day() === 0 || now.day() === 1 || day >= 6 || args.metrics.tightTransitions.length > 0 || args.metrics.perDay.some((d) => d.load >= 9);
  if (isReviewMoment) {
    add({
      id: `ret:review:${now.startOf("week").format("YYYY-MM-DD")}`,
      day,
      intent: "weeklyReview",
      priority: "low",
      title: "Run the weekly review",
      body: "Check week health, tight transitions, workload, and pay forecast.",
      cta: "Review week",
      icon: "spark",
      accent: "#f472b6",
      notifyHour: now.day() === 0 ? 18 : 9,
      target: { view: "week" },
    });
  }

  const nearMonthEnd = now.endOf("month").diff(now, "day") <= 4;
  if (day >= 14 || nearMonthEnd) {
    const overloadedCount = args.metrics.perDay.filter((d) => d.load >= 9).length;
    const trend = overloadedCount > 0
      ? `${overloadedCount} heavy day${overloadedCount === 1 ? "" : "s"} this week.`
      : args.metrics.estPay > 0
        ? `$${Math.round(args.metrics.estPay)} projected this week.`
        : `${Math.round(args.metrics.weeklyLoad)}h planned this week.`;
    add({
      id: `ret:month:${now.format("YYYY-MM")}`,
      day,
      intent: "monthInsight",
      priority: nearMonthEnd ? "medium" : "low",
      title: nearMonthEnd ? "Month-end insight" : "Build your momentum month",
      body: `${trend} Track what is improving before the next schedule reset.`,
      cta: "View trend",
      icon: "spark",
      accent: "#22d3ee",
      notifyHour: 18,
      target: { view: args.metrics.estPay > 0 ? "money" : "week" },
    });
  }

  const priorityRank = { high: 0, medium: 1, low: 2 };
  return {
    day,
    health: computeWeekHealth(args.metrics, args.goals, expanded, progress, args.breaks, now.valueOf()),
    actions: actions.sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]).slice(0, 5),
  };
}

export function computeWeekHealth(
  metrics: WeekMetrics,
  goals: Goals,
  expandedEvents: SchedEvent[],
  progress: RetentionProgress,
  breaks: readonly Break[] = [],
  nowMs = Date.now(),
): WeekHealth {
  const safeProgress = normalizeRetentionProgress(progress);
  const activePerDay = metrics.perDay.filter((d) => !dateFallsInBreak(d.date, breaks));
  const activeTransitions = metrics.tightTransitions.filter((item) => !dateFallsInBreak(item.date, breaks));
  const activeEvents = expandedEvents.filter((event) => !dateFallsInBreak(event.date, breaks));
  const overloadedDays = activePerDay.filter((d) => d.load >= 10).length;
  const conflicts = actionableConflicts(activeEvents, safeProgress, nowMs).length;
  const studyGap = Math.max(0, Math.round((metrics.requiredStudy - goals.studyTarget) * 10) / 10);
  const workOver = Math.max(0, metrics.workHours - goals.maxWorkHours);
  const completedThisWeek = safeProgress.completedActionIds.filter((id) => id.startsWith("ret:")).length;
  const streak = currentStreak(safeProgress.streakDates, dayjs(nowMs), breaks, safeProgress.streakFreezeDates);
  // An overlap is an actionable warning, not a verdict on the whole week. Keep
  // it below a heavy day or repeated tight transitions in the health score.
  const penalty = overloadedDays * 9 + activeTransitions.length * 8 + conflicts * 5 + Math.min(16, studyGap * 2) + Math.min(12, workOver * 1.4);
  const bonus = Math.min(10, completedThisWeek * 2 + streak);
  const score = Math.max(0, Math.min(100, Math.round(88 - penalty + bonus)));
  const label = score >= 78 ? "Healthy week" : score >= 58 ? "Tight week" : "At-risk week";
  const color = score >= 78 ? "#18e0c8" : score >= 58 ? "#ffb454" : "#ff6b6b";
  const summary =
    conflicts > 0 ? `${conflicts} conflict${conflicts === 1 ? "" : "s"} need action.`
      : activeTransitions.length > 0 ? `${activeTransitions.length} tight transition${activeTransitions.length === 1 ? "" : "s"} to protect.`
        : overloadedDays > 0 ? `${overloadedDays} overloaded day${overloadedDays === 1 ? "" : "s"} this week.`
          : studyGap > 0 ? `${studyGap}h study gap to close.`
            : "Your week has room to breathe.";
  return {
    score,
    label,
    summary,
    overloadedDays,
    tightTransitions: activeTransitions.length,
    conflicts,
    studyGap,
    payForecast: metrics.estPay,
    progressCount: completedThisWeek,
    streak,
    ...(safeProgress.lastStreakTick ? { streakState: safeProgress.lastStreakTick.state, streakTickDate: safeProgress.lastStreakTick.date } : {}),
    color,
  };
}

export interface ConflictPair {
  first: SchedEvent;
  second: SchedEvent;
  minutes: number;
  key: string;
}

/** Enumerate every factual, non-duplicate overlap once in stable order. */
export function enumerateConflicts(events: SchedEvent[]): ConflictPair[] {
  const byDay = new Map<string, SchedEvent[]>();
  // Received shared projections remain visible for coordination, but they are
  // never candidates for a personal "Fix conflict" action. Filtering them
  // before sorting also prevents one shared event from hiding an own-vs-own
  // overlap that happens on either side of it in the timeline.
  for (const e of events.filter((event) => isTimedEvent(event) && !event.cancelled && !isReceivedSharedProjection(event))) {
    byDay.set(e.date, [...(byDay.get(e.date) || []), e]);
  }
  const pairs: ConflictPair[] = [];
  for (const dayEvents of byDay.values()) {
    const sorted = dayEvents.sort((a, b) => compareEventTimes(a.start, b.start));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const first = sorted[i];
        const second = sorted[j];
        if (toMin(second.start) >= toMin(first.end)) break;
        const overlap = overlapMinutes(first.start, first.end, second.start, second.end);
        if (overlap > 0 && !isDuplicateLikeEvent(first, second)) {
          pairs.push({ first, second, minutes: overlap, key: conflictAlertKey(first, second) });
        }
      }
    }
  }
  return pairs;
}

export function actionableConflicts(events: SchedEvent[], progress: RetentionProgress, nowMs = Date.now()): ConflictPair[] {
  const safeProgress = normalizeRetentionProgress(progress);
  return enumerateConflicts(events).filter((pair) => !areRelatedCourseEvents(pair.first, pair.second) && !isConflictAlertSuppressed(safeProgress, pair.first, pair.second, nowMs));
}

function firstOverlap(events: SchedEvent[], progress?: RetentionProgress, nowMs = Date.now()) {
  const conflicts = actionableConflicts(events, progress || { completedActionIds: [], dismissedActionIds: [], streakDates: [] }, nowMs);
  if (conflicts.length) return conflicts[0];
  for (const zones of eventOverlapZones(events).values()) for (const { event, action } of zones) {
    if (action.kind !== "related" || (progress && isConflictAlertSuppressed(progress, event, action.peer, nowMs))) continue;
    const [first, second] = [event, action.peer].sort((a, b) => a.start.localeCompare(b.start));
    return { first, second, minutes: overlapMinutes(first.start, first.end, second.start, second.end), key: conflictAlertKey(first, second) };
  }
  return null;
}

function bufferEventFor(
  tight: WeekMetrics["tightTransitions"][number],
  events: SchedEvent[],
  goals: Goals
): Omit<SchedEvent, "id"> | null {
  if (isBufferEvent({ title: tight.from, notes: "" }) || isBufferEvent({ title: tight.to, notes: "" })) return null;
  const dayEvents = events
    .filter((e) => e.date === tight.date && isTimedEvent(e) && !e.cancelled && !isReceivedSharedProjection(e))
    .sort((a, b) => compareEventTimes(a.start, b.start));
  const pairIndex = dayEvents.findIndex((event, index) => (
    index < dayEvents.length - 1
    && event.title === tight.from
    && dayEvents[index + 1].title === tight.to
    && !isBufferEvent(event)
    && !isBufferEvent(dayEvents[index + 1])
  ));
  if (pairIndex < 0) return null;
  const prev = dayEvents[pairIndex];
  const next = dayEvents[pairIndex + 1];
  const bufferLabel = bufferTitleFor(next.title);
  if (dayEvents.some((e) => e.title === bufferLabel || isBufferEvent(e) && e.title.toLowerCase().includes(next.title.toLowerCase()))) return null;
  const gapMin = Math.max(0, minutes(prev.end, next.start));
  if (gapMin < 1) return null;
  const length = Math.max(5, Math.min(gapMin, Math.min(30, Math.max(10, goals.commuteBuffer - tight.gapMin))));
  const end = next.start;
  const start = fromMin(toMin(end) - length);
  if (toMin(start) < toMin(prev.end)) return null;
  if (toMin(start) >= toMin(end)) return null;
  const candidate: Omit<SchedEvent, "id"> = {
    title: bufferLabel,
    category: "personal",
    date: tight.date,
    start,
    end,
    recurrence: "none",
    notes: "Added from first-week commute loop",
  };
  return validateScheduleCandidate(events, candidate, { maxBufferDayMinutes: 12 * 60 }).safe ? candidate : null;
}

function firstFreeBlock(events: SchedEvent[], now: dayjs.Dayjs, durationMin: number): { date: string; start: string; end: string } | null {
  for (let d = 0; d < 7; d++) {
    const day = now.add(d, "day");
    const iso = day.format("YYYY-MM-DD");
    const dayEvents = events.filter((e) => e.date === iso && isTimedEvent(e) && !e.cancelled && !isReceivedSharedProjection(e));
    for (let start = d === 0 ? Math.max(17 * 60, Math.ceil((now.hour() * 60 + now.minute()) / 30) * 30 + 60) : 16 * 60; start <= 21 * 60 - durationMin; start += 30) {
      const end = start + durationMin;
      const busy = dayEvents.some((e) => toMin(e.start) < end && start < toMin(e.end));
      if (busy) continue;
      const candidate: Omit<SchedEvent, "id"> = {
        title: "Focused study block",
        category: "school",
        date: iso,
        start: fromMin(start),
        end: fromMin(end),
        recurrence: "none",
        notes: "Added from first-week loop",
      };
      if (validateScheduleCandidate(events, candidate).safe) {
        return { date: iso, start: candidate.start, end: candidate.end };
      }
    }
  }
  return null;
}

export function currentStreak(dates: string[], now: dayjs.Dayjs = dayjs(), breaks: readonly Break[] = [], freezeDates: readonly string[] = []) {
  return streakInfo(dates, now, breaks, freezeDates).count;
}

/**
 * Daily-use streak from the set of active days (YYYY-MM-DD).
 * - `count`: consecutive days ending today (if today is in the set) or yesterday.
 * - `includesToday`: today is already counted (no need to nudge).
 * - `alive`: the streak is still saveable (today or yesterday is in the set).
 * A streak counted through yesterday is still "alive" — the user just hasn't opened
 * today yet, which is exactly when a "keep your streak" nudge should fire.
 */
export function streakInfo(
  dates: string[],
  now: dayjs.Dayjs = dayjs(),
  breaks: readonly Break[] = [],
  freezeDates: readonly string[] = [],
): { count: number; includesToday: boolean; alive: boolean } {
  const set = new Set(dates);
  const freezes = new Set(freezeDates);
  const includesToday = set.has(now.format("YYYY-MM-DD"));
  let cursor = includesToday ? now : now.subtract(1, "day");
  let count = 0;
  for (let scanned = 0; scanned < 3660; scanned++) {
    const date = cursor.format("YYYY-MM-DD");
    if (dateFallsInBreak(date, breaks)) {
      cursor = cursor.subtract(1, "day");
      continue;
    }
    if (!set.has(date) && !freezes.has(date)) break;
    count += 1;
    cursor = cursor.subtract(1, "day");
  }
  return { count, includesToday, alive: count > 0 };
}

/**
 * Adds one active day while enforcing the automatic mercy rule. A single ordinary
 * missed day can be frozen once per rolling seven days; school breaks are skipped
 * without consuming that freeze.
 */
export function advanceStreakDay(
  progress: RetentionProgress,
  today: string,
  breaks: readonly Break[] = [],
): RetentionProgress {
  const normalized = normalizeRetentionProgress(progress);
  const current = dayjs(today).startOf("day");
  if (!current.isValid() || normalized.streakDates.includes(today)) return normalized;
  const previous = normalized.streakDates
    .map((date) => dayjs(date).startOf("day"))
    .filter((date) => date.isValid() && date.isBefore(current))
    .sort((a, b) => b.valueOf() - a.valueOf())[0];
  let state: NonNullable<RetentionProgress["lastStreakTick"]>["state"] = "started";
  let freezeDate = "";
  if (previous) {
    const missed: string[] = [];
    let breakDays = 0;
    for (let cursor = previous.add(1, "day"); cursor.isBefore(current); cursor = cursor.add(1, "day")) {
      const date = cursor.format("YYYY-MM-DD");
      if (dateFallsInBreak(date, breaks)) breakDays += 1;
      else missed.push(date);
    }
    if (!missed.length) state = breakDays ? "break" : "continued";
    else if (missed.length === 1) {
      const recentFreeze = (normalized.streakFreezeDates || []).some((date) => {
        const used = dayjs(date).startOf("day");
        const age = current.diff(used, "day");
        return used.isValid() && age >= 0 && age < 7;
      });
      if (!recentFreeze) {
        state = "freeze";
        freezeDate = missed[0];
      }
    }
  }
  return {
    ...normalized,
    streakDates: [today, ...normalized.streakDates.filter((date) => date !== today)].slice(0, 180),
    streakFreezeDates: freezeDate
      ? [freezeDate, ...(normalized.streakFreezeDates || []).filter((date) => date !== freezeDate)].slice(0, 52)
      : normalized.streakFreezeDates || [],
    lastStreakTick: { date: today, state },
  };
}
