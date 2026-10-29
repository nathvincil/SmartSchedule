import dayjs from "dayjs";
import type { Break, RotationCycle, SchedEvent } from "./types";
import { recurringOccurrenceDone } from "./recurrenceScope";
import { datesForRotationDay, rotationCycleWithBreaks } from "./rotation";
import { combineOccurrences } from "./eventCombinations";
import { coalesceAcademicOccurrences } from "./academicOccurrences";

export interface EventExpansionOptions {
  rotationCycles?: readonly RotationCycle[];
  breaks?: readonly Break[];
}

export const todayISO = () => dayjs().format("YYYY-MM-DD");

export function minutes(start: string, end: string): number {
  if (!start || !end || !start.includes(":") || !end.includes(":")) return 0;
  const sm = toMin(start);
  const em = toMin(end);
  let d = em - sm;
  if (d < 0) d += 24 * 60; // overnight
  return d;
}

export function durationH(e: SchedEvent): number {
  // All-day items and reminders have no clock duration — counting them as hours (or as
  // a midnight–23:59 block) is exactly the "it overlaps everything" bug we're fixing.
  if (!isTimedEvent(e)) return 0;
  if (!e?.start || !e?.end) return 0;
  return minutes(e.start, e.end) / 60;
}

/** A timed block competes for the clock (overlap, daily load, leave-by). All-day events
 *  and reminders do not — they live in the day's header bar, like Apple/Google calendars. */
export function isTimedEvent(e: Pick<SchedEvent, "allDay" | "reminder">): boolean {
  return !e?.allDay && !e?.reminder;
}

/** All-day events for a given day (used by the header bar in Today / Calendar). */
export function isAllDay(e: Pick<SchedEvent, "allDay" | "reminder">): boolean {
  return !!e?.allDay && !e?.reminder;
}

function calendarNoiseTitle(title?: string): string {
  return (title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function calendarNoiseKey(e: Pick<SchedEvent, "date" | "title">): string {
  return `${e.date}|${calendarNoiseTitle(e.title)}`;
}

function isDeviceCalendarMirror(e: Pick<SchedEvent, "origin" | "importLabel">): boolean {
  return e.origin === "device" || e.importLabel === "Device calendar";
}

function withoutAllDayTimedCalendarTwins(events: SchedEvent[]): SchedEvent[] {
  const allDayByDayTitle = new Set(
    events
      .filter((e) => isAllDay(e) && !e.cancelled && !e.deviceDeletePending)
      .map((e) => calendarNoiseKey(e)),
  );
  if (!allDayByDayTitle.size) return events;
  return events.filter((e) => {
    if (!isDeviceCalendarMirror(e) || !isTimedEvent(e) || e.reminder) return true;
    if (durationH(e) > 3) return true;
    return !allDayByDayTitle.has(calendarNoiseKey(e));
  });
}

export function toMin(hhmm: string): number {
  if (!hhmm || !hhmm.includes(":")) return 0;
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function fromMin(min: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Shift an HH:mm time by delta minutes (clamped to the day). */
export function shiftTime(hhmm: string, deltaMin: number): string {
  return fromMin(toMin(hhmm) + deltaMin);
}

/** Format a minute count, rolling 60+ into hours: 45→"45min", 165→"2h 45min", 120→"2h". */
export function fmtMins(m: number): string {
  m = Math.max(0, Math.round(m));
  if (m < 60) return `${m}min`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h}h ${mm}min` : `${h}h`;
}

export function fmtTime(t: string): string {
  if (!t || !t.includes(":")) return "—";
  const [h, m] = t.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return "—";
  const ampm = h >= 12 ? "PM" : "AM";
  const hh = h % 12 || 12;
  return m === 0 ? `${hh} ${ampm}` : `${hh}:${String(m).padStart(2, "0")} ${ampm}`;
}

export function weekRange(anchor = dayjs()): { start: dayjs.Dayjs; end: dayjs.Dayjs; days: dayjs.Dayjs[] } {
  const start = anchor.startOf("week");
  const days = Array.from({ length: 7 }, (_, i) => start.add(i, "day"));
  return { start, end: start.add(6, "day"), days };
}

function calendarOccurrence(base: dayjs.Dayjs, offset: number, unit: "month" | "year"): dayjs.Dayjs {
  const anchorDay = base.date();
  const target = base.date(1).add(offset, unit);
  return target.date(Math.min(anchorDay, target.daysInMonth()));
}

/** Expand recurring events into concrete instances within [from, to]. */
/** Two timed ranges overlap when each starts before the other ends. Touching
 * edges (9–10 and 10–11) do NOT count as a conflict. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return toMin(aStart) < toMin(bEnd) && toMin(bStart) < toMin(aEnd);
}

/** Minutes by which two timed ranges overlap (0 if they don't). */
export function overlapMinutes(aStart: string, aEnd: string, bStart: string, bEnd: string): number {
  if (!aStart || !aEnd || !bStart || !bEnd) return 0;
  const s = Math.max(toMin(aStart), toMin(bStart));
  const e = Math.min(toMin(aEnd), toMin(bEnd));
  return Math.max(0, e - s);
}

/** How much of the shorter event's own duration is consumed by the overlap —
 * the ratio the "graceful blend" layout scales on, not just raw minutes. A
 * 5-minute overlap on two 1-hour events should look minor; a 45-minute
 * overlap on the same events should look substantially concurrent. */
export function overlapRatio(aStart: string, aEnd: string, bStart: string, bEnd: string): number {
  const minutes = overlapMinutes(aStart, aEnd, bStart, bEnd);
  if (minutes <= 0) return 0;
  const aDur = Math.max(1, toMin(aEnd) - toMin(aStart));
  const bDur = Math.max(1, toMin(bEnd) - toMin(bStart));
  return Math.min(1, minutes / Math.min(aDur, bDur));
}

/** Events that collide in time with `cand` on its own date — recurring events are
 * expanded for that day, the candidate itself is excluded, and all-day / cancelled
 * events are ignored. Returns the clashing occurrences, earliest first. */
export function conflictsFor(
  cand: { id?: string; date: string; start: string; end: string; allDay?: boolean; reminder?: boolean },
  all: SchedEvent[],
  options: EventExpansionOptions = {},
): SchedEvent[] {
  // An all-day event or reminder owns no slice of the clock — it can't clash with
  // anything (not with timed events, and not with another all-day event). Bailing here
  // is what stops "00:00–23:59" from reading as overlapping the entire day.
  if (cand.allDay || cand.reminder) return [];
  if (!cand.date || !cand.start || !cand.end) return [];
  const day = dayjs(cand.date);
  return expandEvents(all, day.startOf("day"), day.endOf("day"), options).filter(
    (x) =>
      x.id !== cand.id &&
      x.date === cand.date &&
      !x.cancelled &&
      isTimedEvent(x) && // all-day events & reminders never count as a time clash
      !!x.start &&
      !!x.end &&
      overlaps(cand.start, cand.end, x.start, x.end),
  );
}

export function dateFallsInBreak(date: string, breaks: readonly Break[] = []): boolean {
  return breaks.some((item) => {
    if (!item?.startDate || !item?.endDate) return false;
    const start = item.startDate <= item.endDate ? item.startDate : item.endDate;
    const end = item.startDate <= item.endDate ? item.endDate : item.startDate;
    return date >= start && date <= end;
  });
}

/** One exclusion path for per-series detached dates and global school breaks. */
export function isOccurrenceExcluded(
  event: Pick<SchedEvent, "exDates">,
  date: string,
  breaks: readonly Break[] = [],
): boolean {
  return (event.exDates || []).includes(date) || dateFallsInBreak(date, breaks);
}

export function expandEvents(events: SchedEvent[], from: dayjs.Dayjs, to: dayjs.Dayjs, options: EventExpansionOptions = {}): SchedEvent[] {
  const out: SchedEvent[] = [];
  const occurrenceDone = (e: SchedEvent, iso: string): boolean => recurringOccurrenceDone(e, iso);
  const cycles = new Map((options.rotationCycles || []).map((cycle) => [cycle.id, cycle]));
  const breaks = options.breaks || [];
  for (const e of events) {
    if (!e?.date) continue;
    const base = dayjs(e.date);
    if (!base.isValid()) continue;
    const seriesEnd = e.recurrenceEnd ? dayjs(e.recurrenceEnd).endOf("day") : null;
    if (e.rotationCycleId && Number.isInteger(e.rotationDayIndex)) {
      const storedCycle = cycles.get(e.rotationCycleId);
      const cycle = storedCycle ? rotationCycleWithBreaks(storedCycle, breaks) : undefined;
      if (!cycle) continue;
      const start = from.isAfter(base, "day") ? from : base;
      const end = seriesEnd && seriesEnd.isBefore(to, "day") ? seriesEnd : to;
      for (const iso of datesForRotationDay(cycle, e.rotationDayIndex as number, start.format("YYYY-MM-DD"), end.format("YYYY-MM-DD"))) {
        if (!isOccurrenceExcluded(e, iso, breaks)) out.push({ ...e, date: iso, done: occurrenceDone(e, iso) });
      }
      continue;
    }
    // An explicit step (set by A/B(/C) rotating imports) wins over the recurrence enum
    // so a 14- or 21-day cycle can be expressed without inventing new recurrence values.
    const defaultStep = e.recurrence === "daily" ? 1 : e.recurrence === "weekly" ? 7 : e.recurrence === "biweekly" ? 14 : 0;
    // Monthly / yearly walk by calendar unit (so month-ends and leap years behave) — not a day step.
    const calUnit: "month" | "year" | null = e.recurrence === "monthly" ? "month" : e.recurrence === "yearly" ? "year" : null;
    const step = e.recurrence && e.recurrence !== "none" && !calUnit && e.recurrenceStepDays && e.recurrenceStepDays > 0
      ? e.recurrenceStepDays
      : defaultStep;
    if (calUnit) {
      let offset = 0;
      let cur = calendarOccurrence(base, offset, calUnit);
      while (cur.isBefore(from) && (!seriesEnd || cur.isBefore(seriesEnd))) {
        offset++;
        cur = calendarOccurrence(base, offset, calUnit);
      }
      while (cur.isBefore(to.add(1, "day"))) {
        const iso = cur.format("YYYY-MM-DD");
        if (seriesEnd && cur.isAfter(seriesEnd)) break;
        if (cur.isAfter(from.subtract(1, "day")) && !isOccurrenceExcluded(e, iso, breaks)) out.push({ ...e, date: iso, done: occurrenceDone(e, iso) });
        offset++;
        cur = calendarOccurrence(base, offset, calUnit);
      }
      continue;
    }
    if (!step) {
      if (base.isAfter(from.subtract(1, "day")) && base.isBefore(to.add(1, "day"))) out.push(e);
      continue;
    }
    // Walk forward from the series anchor to fill the window. The event date is the
    // start of the series; generating dates before it invents occurrences that never
    // existed and can leak into sync, pay, and load calculations.
    let cur = base;
    while (cur.isBefore(from) && (!seriesEnd || cur.isBefore(seriesEnd))) cur = cur.add(step, "day");
    while (cur.isBefore(to.add(1, "day"))) {
      const iso = cur.format("YYYY-MM-DD");
      if (seriesEnd && cur.isAfter(seriesEnd)) break;
      if (cur.isAfter(from.subtract(1, "day")) && !isOccurrenceExcluded(e, iso, breaks)) {
        out.push({ ...e, date: iso, done: occurrenceDone(e, iso) });
      }
      cur = cur.add(step, "day");
    }
  }
  return withoutAllDayTimedCalendarTwins(coalesceAcademicOccurrences(combineOccurrences(out)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)));
}
