import dayjs from "dayjs";
import type { SchedEvent, Goals, Category, InvestmentProfile } from "./types";
import { isBufferEvent } from "./eventMeta";
import { durationH, expandEvents, isTimedEvent, minutes, toMin, weekRange, type EventExpansionOptions } from "./date";
import { compareEventTimes } from "./eventSanitize";
import { CATEGORY_META } from "./theme";
import { commissionForEvent, grossPayForEvent, hourlyPayForEvent, isPayEvent, safeNonNegative } from "./finance";
import { isReceivedSharedProjection } from "./sharedEventIdentity";

const STUDY_MULTIPLIER = 1.7; // outside-study hours per class hour (uni default)

/** Timeline hours an event commits. All-day events and reminders are NOT time blocks (an
 *  all-day event reads as ~24h), so they commit zero hours toward load / budgets. */
function committedH(e: SchedEvent): number {
  if (e.allDay || e.reminder) return 0;
  return durationH(e);
}

export interface WeekMetrics {
  classHours: number;
  workHours: number;
  fitnessHours: number;
  requiredStudy: number;
  busiestDay: { date: string; load: number } | null;
  tightTransitions: { date: string; from: string; to: string; gapMin: number }[];
  estPay: number;
  estCommission: number;
  estHourlyPay: number;
  actualPayReceived: number;
  weeklyLoad: number; // total committed hours
  freeHours: number;
  sleepFeasible: boolean;
  perDay: { date: string; load: number; events: number }[];
}

export function computeWeek(
  events: SchedEvent[],
  goals: Goals,
  profileOrAnchor?: InvestmentProfile | dayjs.Dayjs,
  anchorArg?: dayjs.Dayjs,
  options: EventExpansionOptions = {},
): WeekMetrics {
  const profile = dayjs.isDayjs(profileOrAnchor) ? undefined : profileOrAnchor;
  const anchor = dayjs.isDayjs(profileOrAnchor) ? profileOrAnchor : anchorArg || dayjs();
  const { start, end, days } = weekRange(anchor);
  const wk = expandEvents(events, start, end, options).filter((e) => !e.cancelled && !isReceivedSharedProjection(e));

  let classHours = 0;
  let workHours = 0;
  let fitnessHours = 0;
  let estPay = 0;
  let estCommission = 0;
  let estHourlyPay = 0;
  let actualPayReceived = 0;

  for (const e of wk) {
    const h = committedH(e);
    if (e.category === "school") classHours += h;
    if (isPayEvent(e, profile)) {
      workHours += h;
      const hourlyPay = hourlyPayForEvent(e, goals.wage, profile);
      const commission = commissionForEvent(e);
      estHourlyPay += hourlyPay;
      estCommission += commission;
      estPay += grossPayForEvent(e, goals.wage, profile);
      actualPayReceived += safeNonNegative(e.actualPayReceived);
    }
    if (e.category === "fitness") fitnessHours += h;
  }

  const requiredStudy = classHours * STUDY_MULTIPLIER;

  // per-day load + busiest
  const perDay = days.map((d) => {
    const iso = d.format("YYYY-MM-DD");
    const dayEvents = wk.filter((e) => e.date === iso);
    const load = dayEvents.reduce((s, e) => s + committedH(e), 0);
    return { date: iso, load: Math.round(load * 10) / 10, events: dayEvents.length };
  });
  const busiestDay = perDay.reduce<{ date: string; load: number } | null>(
    (best, d) => (!best || d.load > best.load ? { date: d.date, load: d.load } : best),
    null
  );

  // tight transitions: <(commuteBuffer) gap between back-to-back events with locations
  const tightTransitions: WeekMetrics["tightTransitions"] = [];
  for (const d of days) {
    const iso = d.format("YYYY-MM-DD");
    const dayEvents = wk
      .filter((e) => e.date === iso && isTimedEvent(e) && !e.cancelled && !isReceivedSharedProjection(e))
      .sort((a, b) => compareEventTimes(a.start, b.start));
    for (let i = 0; i < dayEvents.length - 1; i++) {
      const a = dayEvents[i];
      const b = dayEvents[i + 1];
      if (isBufferEvent(a) || isBufferEvent(b)) continue;
      const gap = minutes(a.end, b.start);
      const needsTravel = !!(a.location?.trim() && b.location?.trim() && a.location.trim().toLowerCase() !== b.location.trim().toLowerCase());
      if (gap >= 0 && gap < (goals.commuteBuffer ?? 30) && needsTravel) {
        tightTransitions.push({ date: iso, from: a.title, to: b.title, gapMin: gap });
      }
    }
  }

  const weeklyLoad = classHours + workHours + fitnessHours + requiredStudy;
  const sleepHours = goals.sleepTarget * 7;
  const freeHours = Math.max(0, 7 * 24 - weeklyLoad - sleepHours - 6 * 7 /* meals/misc */);
  const sleepFeasible = freeHours >= 0 && weeklyLoad + sleepHours <= 7 * 24;

  return {
    classHours: round(classHours),
    workHours: round(workHours),
    fitnessHours: round(fitnessHours),
    requiredStudy: round(requiredStudy),
    busiestDay,
    tightTransitions,
    estPay: roundMoney(estPay),
    estCommission: roundMoney(estCommission),
    estHourlyPay: roundMoney(estHourlyPay),
    actualPayReceived: roundMoney(actualPayReceived),
    weeklyLoad: round(weeklyLoad),
    freeHours: round(freeHours),
    sleepFeasible,
    perDay,
  };
}

function round(n: number) {
  return Math.round(n * 10) / 10;
}

function roundMoney(n: number) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export interface TimeSegment {
  key: string; // category | "sleep" | "study" | "free"
  label: string;
  emoji: string;
  hours: number;
  color: string;
}

export interface TimeBudget {
  segments: TimeSegment[]; // non-zero, in display order
  totalH: number; // 168
  usedH: number;
  freeH: number;
  usedPct: number; // 0-100
  health: "good" | "tight" | "over";
}

const SPECIAL = {
  sleep: { label: "Sleep", emoji: "😴", color: "#5b6ee1" },
  study: { label: "Study", emoji: "📚", color: "#7c3aed" },
  free: { label: "Free", emoji: "🕓", color: "rgba(255,255,255,0.16)" },
};

function categoryHoursWithoutDoubleCounting(events: SchedEvent[]): Record<string, number> {
  const byDate: Record<string, SchedEvent[]> = {};
  // All-day events and reminders are day labels / point-in-time nudges, NOT timeline blocks.
  // Counting their nominal span (an all-day event reads as 00:00–23:59 ≈ 24h) would eat the
  // whole ring and read as 100% used — so they're excluded from time-budget accounting.
  for (const e of events) {
    if (e.allDay || e.reminder) continue;
    (byDate[e.date] ||= []).push(e);
  }

  const byCat: Record<string, number> = {};
  for (const dayEvents of Object.values(byDate)) {
    const occupied: Array<[number, number]> = [];
    const sorted = dayEvents
      .filter((e) => e.start && e.end && toMin(e.end) > toMin(e.start))
      .sort((a, b) => compareEventTimes(a.start, b.start));

    for (const e of sorted) {
      const start = toMin(e.start);
      const end = toMin(e.end);
      const uncovered = uncoveredMinutes(start, end, occupied);
      if (uncovered > 0) byCat[e.category] = (byCat[e.category] || 0) + uncovered / 60;
      insertInterval(occupied, [start, end]);
    }
  }
  return byCat;
}

function uncoveredMinutes(start: number, end: number, occupied: Array<[number, number]>): number {
  let cursor = start;
  let free = 0;
  for (const [os, oe] of occupied) {
    if (oe <= cursor) continue;
    if (os >= end) break;
    if (os > cursor) free += Math.max(0, Math.min(os, end) - cursor);
    cursor = Math.max(cursor, oe);
    if (cursor >= end) break;
  }
  return free + Math.max(0, end - cursor);
}

function insertInterval(occupied: Array<[number, number]>, next: [number, number]) {
  occupied.push(next);
  occupied.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < occupied.length - 1; i++) {
    const cur = occupied[i];
    const after = occupied[i + 1];
    if (cur[1] >= after[0]) {
      cur[1] = Math.max(cur[1], after[1]);
      occupied.splice(i + 1, 1);
      i--;
    }
  }
}

/**
 * How the week's 168 hours are dispatched: sleep, each active category,
 * required study, and whatever's left as free time.
 */
export function timeBudget(events: SchedEvent[], goals: Goals, anchor = dayjs(), options: EventExpansionOptions = {}): TimeBudget {
  const m = computeWeek(events, goals, anchor, undefined, options);
  const { start, end } = weekRange(anchor);
  const wk = expandEvents(events, start, end, options).filter((e) => !e.cancelled && !isReceivedSharedProjection(e));

  const byCat = categoryHoursWithoutDoubleCounting(wk);

  const totalH = 168;
  const sleep = Math.min(totalH, goals.sleepTarget * 7);
  const study = (byCat.school || 0) * STUDY_MULTIPLIER;

  const catSegments: TimeSegment[] = (Object.keys(byCat) as Category[])
    .filter((c) => byCat[c] > 0.05)
    .sort((a, b) => byCat[b] - byCat[a])
    .map((c) => ({
      key: c,
      label: CATEGORY_META[c].label,
      emoji: CATEGORY_META[c].emoji,
      hours: round(byCat[c]),
      color: CATEGORY_META[c].color,
    }));

  const committed = sleep + study + catSegments.reduce((s, x) => s + x.hours, 0);
  const free = Math.max(0, round(totalH - committed));
  const usedH = round(totalH - free);

  const segments: TimeSegment[] = [
    { key: "sleep", label: SPECIAL.sleep.label, emoji: SPECIAL.sleep.emoji, hours: round(sleep), color: SPECIAL.sleep.color },
    ...catSegments,
  ];
  if (study > 0.05) segments.push({ key: "study", label: SPECIAL.study.label, emoji: SPECIAL.study.emoji, hours: round(study), color: SPECIAL.study.color });
  segments.push({ key: "free", label: SPECIAL.free.label, emoji: SPECIAL.free.emoji, hours: free, color: SPECIAL.free.color });

  const usedPct = Math.round((usedH / totalH) * 100);
  const health: TimeBudget["health"] = !m.sleepFeasible || free <= 4 ? "over" : free <= 16 ? "tight" : "good";

  return { segments, totalH, usedH, freeH: free, usedPct, health };
}

/**
 * How a SINGLE day's 24 hours are dispatched: sleep, each category on that day,
 * and free time. Powers the per-day ring shown when swiping to another day.
 */
export function dayBudget(events: SchedEvent[], goals: Goals, dateISO: string, options: EventExpansionOptions = {}): TimeBudget {
  const day = dayjs(dateISO);
  const dayEvents = expandEvents(events, day.startOf("day"), day.endOf("day"), options).filter((e) => e.date === dateISO && !e.cancelled && !isReceivedSharedProjection(e));

  const byCat = categoryHoursWithoutDoubleCounting(dayEvents);

  const totalH = 24;
  const sleep = Math.min(totalH, goals.sleepTarget);
  const load = round(Object.values(byCat).reduce((s, h) => s + h, 0));

  const catSegments: TimeSegment[] = (Object.keys(byCat) as Category[])
    .filter((c) => byCat[c] > 0.05)
    .sort((a, b) => byCat[b] - byCat[a])
    .map((c) => ({ key: c, label: CATEGORY_META[c].label, emoji: CATEGORY_META[c].emoji, hours: round(byCat[c]), color: CATEGORY_META[c].color }));

  const committed = sleep + load;
  const free = Math.max(0, round(totalH - committed));
  const usedH = round(totalH - free);
  const segments: TimeSegment[] = [
    { key: "sleep", label: SPECIAL.sleep.label, emoji: SPECIAL.sleep.emoji, hours: round(sleep), color: SPECIAL.sleep.color },
    ...catSegments,
    { key: "free", label: SPECIAL.free.label, emoji: SPECIAL.free.emoji, hours: free, color: SPECIAL.free.color },
  ];
  const usedPct = Math.round((usedH / totalH) * 100);
  // a day is "over" when ~10h+ of commitments, "tight" past ~6h, else "good"
  const health: TimeBudget["health"] = load >= 10 ? "over" : load >= 6 ? "tight" : "good";

  return { segments, totalH, usedH, freeH: free, usedPct, health };
}

/** Month-level version of the ring using the same separated sleep/category/study/free slices. */
export function monthBudget(events: SchedEvent[], goals: Goals, anchor = dayjs(), options: EventExpansionOptions = {}): TimeBudget {
  const start = anchor.startOf("month");
  const end = anchor.endOf("month");
  const days = end.date();
  const monthEvents = expandEvents(events, start, end, options).filter((e) => !e.cancelled && !isReceivedSharedProjection(e));

  const byCat = categoryHoursWithoutDoubleCounting(monthEvents);

  const totalH = days * 24;
  const sleep = Math.min(totalH, goals.sleepTarget * days);
  const study = (byCat.school || 0) * STUDY_MULTIPLIER;

  const catSegments: TimeSegment[] = (Object.keys(byCat) as Category[])
    .filter((c) => byCat[c] > 0.05)
    .sort((a, b) => byCat[b] - byCat[a])
    .map((c) => ({ key: c, label: CATEGORY_META[c].label, emoji: CATEGORY_META[c].emoji, hours: round(byCat[c]), color: CATEGORY_META[c].color }));

  const committed = sleep + study + catSegments.reduce((s, x) => s + x.hours, 0);
  const free = Math.max(0, round(totalH - committed));
  const usedH = round(totalH - free);
  const segments: TimeSegment[] = [
    { key: "sleep", label: SPECIAL.sleep.label, emoji: SPECIAL.sleep.emoji, hours: round(sleep), color: SPECIAL.sleep.color },
    ...catSegments,
  ];
  if (study > 0.05) segments.push({ key: "study", label: SPECIAL.study.label, emoji: SPECIAL.study.emoji, hours: round(study), color: SPECIAL.study.color });
  segments.push({ key: "free", label: SPECIAL.free.label, emoji: SPECIAL.free.emoji, hours: free, color: SPECIAL.free.color });

  const usedPct = Math.round((usedH / totalH) * 100);
  const health: TimeBudget["health"] = free <= days * 0.6 ? "over" : free <= days * 2.3 ? "tight" : "good";

  return { segments, totalH, usedH, freeH: free, usedPct, health };
}

/** Quick local life-load score 0-100 (higher = heavier). */
export function lifeLoadScore(m: WeekMetrics, goals: Goals): number {
  const workPressure = Math.min(1, m.workHours / Math.max(1, goals.maxWorkHours));
  const studyGap = Math.max(0, m.requiredStudy - goals.studyTarget) / Math.max(1, m.requiredStudy || 1);
  const transitionPenalty = Math.min(1, m.tightTransitions.length / 3);
  const sleepPenalty = m.sleepFeasible ? 0 : 1;
  const raw = workPressure * 0.3 + studyGap * 0.3 + transitionPenalty * 0.2 + sleepPenalty * 0.2;
  return Math.round(Math.min(100, raw * 100 + m.weeklyLoad * 0.4));
}
