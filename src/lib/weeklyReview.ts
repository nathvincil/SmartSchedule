import dayjs from "dayjs";
import { areRelatedCourseEvents } from "./relatedCourseEvents";
import type { Diagnosis, DiagnosisInsight, Goals, SchedEvent } from "./types";
import type { WeekMetrics } from "./diagnostics";
import { durationH, expandEvents, isTimedEvent, overlapMinutes, toMin } from "./date";
import { compareEventTimes } from "./eventSanitize";
import { overlapInvolvesShared } from "./shareSync";
import { isReceivedSharedProjection } from "./sharedEventIdentity";
import { isConflictAlertSuppressed, type RetentionProgress } from "./retention";
import { isDuplicateLikeEvent } from "./eventIdentity";

type ReviewTone = "open" | "light" | "balanced" | "focused" | "heavy";

export function semanticScheduleSignature(events: SchedEvent[]): string {
  return events
    .map((e) => [
      e.id,
      e.title,
      e.category,
      e.date,
      e.start,
      e.end,
      e.allDay ? "all" : e.reminder ? "reminder" : "timed",
      e.recurrence || "none",
      e.recurrenceEnd || "",
      e.recurrenceStepDays ?? "",
      (e.exDates || []).slice().sort().join(","),
      e.location || "",
      (e.notes || "").slice(0, 160),
      e.cancelled ? "cancelled" : "active",
      e.done ? "done" : "todo",
      (e.doneDates || []).slice().sort().join(","),
      (e.undoneDates || []).slice().sort().join(","),
      (e.tasks || []).map((task) => `${task.text}:${task.done ? 1 : 0}`).join(","),
      e.payRate ?? "",
      e.workProfileId || "",
      e.commission ?? "",
      e.actualPayReceived ?? "",
      e.priority || "",
      (e.tags || []).slice().sort().join(","),
    ].join("~"))
    .sort()
    .join("|");
}

export function buildWeeklyReviewDiagnosis(args: {
  events: SchedEvent[];
  goals: Goals;
  metrics: WeekMetrics;
  anchor?: dayjs.Dayjs;
  now?: dayjs.Dayjs;
  retention?: RetentionProgress;
}): Diagnosis {
  const now = args.now || dayjs();
  const anchor = args.anchor || now;
  const start = anchor.startOf("week");
  const end = start.add(6, "day");
  // Shared calendars remain visible in the calendar itself, but this is a personal
  // workload review. Including another user's blocks here makes the headline,
  // counts, and overload language misleading (and can make a shared block look
  // like something the viewer should fix).
  const expanded = expandEvents(args.events, start, end)
    .filter((event) => !event.cancelled && !event.deviceDeletePending && !isReceivedSharedProjection(event));
  const timed = expanded.filter(isTimedEvent).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  const allDayOrReminders = expanded.filter((event) => !isTimedEvent(event));
  const isCurrentWeek = now.startOf("week").isSame(start, "day");
  const todayIndex = isCurrentWeek ? clamp(now.startOf("day").diff(start, "day"), 0, 6) : 0;
  const currentMinute = now.hour() * 60 + now.minute();
  const remaining = timed.filter((event) => {
    const date = dayjs(event.date);
    if (!isCurrentWeek) return true;
    if (date.isAfter(now, "day")) return true;
    return date.isSame(now, "day") && toMin(event.end) > currentMinute;
  });
  const todayEvents = isCurrentWeek ? timed.filter((event) => event.date === now.format("YYYY-MM-DD")) : [];
  const tone = weekTone(args.metrics, timed.length);
  const rangeLabel = `${start.format("MMM D")}–${end.format("MMM D")}`;
  const totalHours = Math.round(args.metrics.weeklyLoad * 10) / 10;
  const blockLabel = plural(timed.length, "timed block");
  const headline = makeHeadline(tone, todayIndex, timed.length);
  const summary = makeSummary({
    rangeLabel,
    totalHours,
    timedCount: timed.length,
    allDayCount: allDayOrReminders.length,
    remainingCount: remaining.length,
    todayCount: todayEvents.length,
    isCurrentWeek,
    now,
  });
  const insights = buildInsights({
    retention: args.retention,
    nowMs: now.valueOf(),
    metrics: args.metrics,
    goals: args.goals,
    timed,
    todayEvents,
    remaining,
    isCurrentWeek,
    todayIndex,
  });

  if (!timed.length && !allDayOrReminders.length) {
    return {
      headline: "Your week is open.",
      summary: `${rangeLabel} has no scheduled blocks yet. Add classes, shifts, deadlines, or reminders and the review will shape itself around them.`,
      insights: [
        { icon: "ok", severity: "low", text: "Nothing looks overloaded right now." },
        { icon: "study", severity: "low", text: "A clean week is a good time to place study, admin, or recovery blocks before it fills up." },
      ],
    };
  }

  return {
    headline,
    summary: `${summary} ${timed.length ? `That is ${blockLabel} and about ${totalHours}h of committed time.` : ""}`.trim(),
    insights,
  };
}

function makeHeadline(tone: ReviewTone, todayIndex: number, timedCount: number): string {
  if (!timedCount) return "Mostly unscheduled this week.";
  const toneWord = tone === "heavy" ? "heavy" : tone === "focused" ? "focused" : tone === "light" ? "light" : "balanced";
  if (todayIndex <= 1) return `This week starts ${toneWord}.`;
  if (todayIndex <= 4) return `Midweek read: ${toneWord}.`;
  return `Final stretch: ${toneWord}.`;
}

function makeSummary(args: {
  rangeLabel: string;
  totalHours: number;
  timedCount: number;
  allDayCount: number;
  remainingCount: number;
  todayCount: number;
  isCurrentWeek: boolean;
  now: dayjs.Dayjs;
}): string {
  const dayName = args.now.format("dddd");
  const extra = args.allDayCount ? ` plus ${plural(args.allDayCount, "all-day/reminder item")}` : "";
  if (!args.isCurrentWeek) {
    return `${args.rangeLabel} has ${plural(args.timedCount, "timed block")}${extra}.`;
  }
  if (args.remainingCount <= 0) {
    return `It is ${dayName}, and the scheduled part of ${args.rangeLabel} is basically wrapped${extra}.`;
  }
  if (args.todayCount > 0) {
    return `It is ${dayName}; ${plural(args.todayCount, "block")} lands today and ${plural(args.remainingCount, "block")} remains in ${args.rangeLabel}${extra}.`;
  }
  return `It is ${dayName}; no timed blocks land today, with ${plural(args.remainingCount, "block")} still ahead in ${args.rangeLabel}${extra}.`;
}

function buildInsights(args: {
  retention?: RetentionProgress;
  nowMs: number;
  metrics: WeekMetrics;
  goals: Goals;
  timed: SchedEvent[];
  todayEvents: SchedEvent[];
  remaining: SchedEvent[];
  isCurrentWeek: boolean;
  todayIndex: number;
}): DiagnosisInsight[] {
  const insights: DiagnosisInsight[] = [];
  const conflicts = countConflicts(args.timed, args.retention, args.nowMs);
  const busiest = args.metrics.busiestDay;
  const lastToday = args.todayEvents.slice().sort((a, b) => compareEventTimes(a.end, b.end)).at(-1);
  const categoryHours = hoursByCategory(args.timed);
  const schoolHours = categoryHours.school || 0;
  const workHours = args.metrics.workHours;

  if (conflicts > 0) {
    insights.push({ icon: "alert", severity: "high", text: `${plural(conflicts, "overlap")} needs a look before it turns into a real scheduling problem.` });
  }
  if (args.metrics.tightTransitions.length > 0) {
    const tight = args.metrics.tightTransitions[0];
    insights.push({ icon: "commute", severity: "medium", text: `${dayjs(tight.date).format("ddd")} is tight: ${tight.from} to ${tight.to} leaves only ${tight.gapMin}min.` });
  }
  if (busiest && busiest.load >= 6) {
    const severity = busiest.load >= 9 ? "high" : "medium";
    insights.push({ icon: "alert", severity, text: `${dayjs(busiest.date).format("ddd")} carries the most weight at about ${round1(busiest.load)}h.` });
  }
  if (args.isCurrentWeek && lastToday) {
    const remainingToday = args.todayEvents.filter((event) => args.remaining.some((next) => next.id === event.id && next.date === event.date)).length;
    insights.push({
      icon: remainingToday > 0 ? "ok" : "sleep",
      severity: remainingToday > 2 ? "medium" : "low",
      text: remainingToday > 0
        ? `${plural(remainingToday, "block")} still sits on today's calendar; the last one ends around ${formatTime(lastToday.end)}.`
        : `Today's timed blocks are done; protect the rest instead of letting it refill by accident.`,
    });
  }
  if (workHours > args.goals.maxWorkHours && args.goals.maxWorkHours > 0) {
    insights.push({ icon: "pay", severity: "medium", text: `Work is above your ${round1(args.goals.maxWorkHours)}h target at ${round1(workHours)}h, so recovery time matters this week.` });
  }
  if (schoolHours > 0 && args.metrics.requiredStudy > 0) {
    insights.push({ icon: "study", severity: args.metrics.requiredStudy >= 8 ? "medium" : "low", text: `Classes imply roughly ${round1(args.metrics.requiredStudy)}h of study time; place it before the busy days, not after.` });
  }
  if (!args.metrics.sleepFeasible) {
    insights.push({ icon: "sleep", severity: "high", text: "Sleep is mathematically squeezed by this plan. Something should move, shorten, or become optional." });
  }
  if (args.metrics.estPay > 0) {
    insights.push({ icon: "pay", severity: "low", text: `Scheduled work points to about $${Math.round(args.metrics.estPay)} gross this week before any actual pay overrides.` });
  }
  if (insights.length === 0) {
    insights.push({ icon: "ok", severity: "low", text: "No obvious conflicts, overloads, or impossible transitions are showing right now." });
  }
  if (insights.length < 3 && args.remaining.length > 0) {
    insights.push({ icon: "ok", severity: "low", text: `${plural(args.remaining.length, "timed block")} remains ahead; the week is still live, not locked in.` });
  }
  if (insights.length < 3) {
    insights.push({ icon: "ok", severity: "low", text: "This brief updates from schedule edits, while sync-only metadata is ignored." });
  }
  return insights.slice(0, 4);
}

function countConflicts(events: SchedEvent[], retention?: RetentionProgress, nowMs = Date.now()): number {
  let count = 0;
  const byDay = new Map<string, SchedEvent[]>();
  for (const event of events) {
    if (!event.start || !event.end) continue;
    byDay.set(event.date, [...(byDay.get(event.date) || []), event]);
  }
  for (const dayEvents of byDay.values()) {
    const sorted = dayEvents.slice().sort((a, b) => compareEventTimes(a.start, b.start));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        if (toMin(sorted[j].start) >= toMin(sorted[i].end)) break;
        // A shared event overlapping the user's own isn't something they can fix
        // themselves — only two of the user's own events colliding is a real
        // scheduling problem worth escalating in the weekly review.
        if (overlapInvolvesShared(sorted[i], sorted[j])) continue;
        if (areRelatedCourseEvents(sorted[i], sorted[j]) || isDuplicateLikeEvent(sorted[i], sorted[j]) || (retention && isConflictAlertSuppressed(retention, sorted[i], sorted[j], nowMs))) continue;
        if (overlapMinutes(sorted[i].start, sorted[i].end, sorted[j].start, sorted[j].end) > 0) count++;
      }
    }
  }
  return count;
}

function hoursByCategory(events: SchedEvent[]): Partial<Record<SchedEvent["category"], number>> {
  const out: Partial<Record<SchedEvent["category"], number>> = {};
  for (const event of events) out[event.category] = (out[event.category] || 0) + durationH(event);
  return out;
}

function weekTone(metrics: WeekMetrics, eventCount: number): ReviewTone {
  if (eventCount === 0) return "open";
  if (!metrics.sleepFeasible || metrics.weeklyLoad >= 60) return "heavy";
  if (metrics.weeklyLoad >= 42 || metrics.tightTransitions.length >= 2) return "focused";
  if (metrics.weeklyLoad <= 18) return "light";
  return "balanced";
}

function formatTime(value: string): string {
  const min = toMin(value);
  const hour24 = Math.floor(min / 60);
  const minute = min % 60;
  const hour = hour24 % 12 || 12;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  return minute ? `${hour}:${String(minute).padStart(2, "0")} ${suffix}` : `${hour} ${suffix}`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
