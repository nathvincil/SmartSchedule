import dayjs from "dayjs";
import type { Break, RotationCycle } from "./types";

const cycleDayCache = new Map<string, number>();
const CACHE_LIMIT = 12_000;

function normalizedLabels(cycle: RotationCycle): string[] {
  return (Array.isArray(cycle.dayLabels) ? cycle.dayLabels : [])
    .map((label) => typeof label === "string" ? label.trim() : "")
    .filter(Boolean);
}

function cycleSignature(cycle: RotationCycle): string {
  return [
    cycle.id,
    cycle.anchorDate,
    cycle.skipWeekends ? "1" : "0",
    normalizedLabels(cycle).join("\u001f"),
    [...new Set(cycle.skipDates || [])].sort().join(","),
  ].join("|");
}

function isSkipped(cycle: RotationCycle, date: dayjs.Dayjs): boolean {
  const iso = date.format("YYYY-MM-DD");
  if (iso !== cycle.anchorDate && (cycle.skipDates || []).includes(iso)) return true;
  return iso !== cycle.anchorDate && cycle.skipWeekends && (date.day() === 0 || date.day() === 6);
}

/**
 * Return the zero-based cycle-day index for a calendar date. A skipped date, an
 * invalid date, or a date before the cycle anchor has no cycle day and returns -1.
 */
export function cycleDayForDate(cycle: RotationCycle, date: string): number {
  const labels = normalizedLabels(cycle);
  const anchor = dayjs(cycle.anchorDate).startOf("day");
  const target = dayjs(date).startOf("day");
  if (!labels.length || !anchor.isValid() || !target.isValid() || target.isBefore(anchor, "day")) return -1;

  const key = `${cycleSignature(cycle)}|${target.format("YYYY-MM-DD")}`;
  const cached = cycleDayCache.get(key);
  if (cached !== undefined) return cached;
  if (isSkipped(cycle, target)) {
    remember(key, -1);
    return -1;
  }

  let activeDays = 0;
  for (let cursor = anchor.add(1, "day"); !cursor.isAfter(target, "day"); cursor = cursor.add(1, "day")) {
    if (!isSkipped(cycle, cursor)) activeDays++;
  }
  const index = activeDays % labels.length;
  remember(key, index);
  return index;
}

/** Every calendar date in the inclusive range that lands on `dayIndex`. */
export function datesForRotationDay(
  cycle: RotationCycle,
  dayIndex: number,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  const labels = normalizedLabels(cycle);
  const start = dayjs(rangeStart).startOf("day");
  const end = dayjs(rangeEnd).startOf("day");
  if (!labels.length || !Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= labels.length || !start.isValid() || !end.isValid() || end.isBefore(start, "day")) return [];

  const dates: string[] = [];
  for (let cursor = start; !cursor.isAfter(end, "day"); cursor = cursor.add(1, "day")) {
    const iso = cursor.format("YYYY-MM-DD");
    if (cycleDayForDate(cycle, iso) === dayIndex) dates.push(iso);
  }
  return dates;
}

export function cycleLabelForDate(cycle: RotationCycle, date: string): string | null {
  const index = cycleDayForDate(cycle, date);
  return index >= 0 ? normalizedLabels(cycle)[index] || null : null;
}

/** Fold global school-break ranges into a cycle's non-advancing dates. */
export function rotationCycleWithBreaks(cycle: RotationCycle, breaks: readonly Break[] = []): RotationCycle {
  if (!breaks.length) return cycle;
  const skipped = new Set(cycle.skipDates || []);
  for (const item of breaks) {
    const first = dayjs(item.startDate).startOf("day");
    const last = dayjs(item.endDate).startOf("day");
    if (!first.isValid() || !last.isValid()) continue;
    const start = first.isAfter(last, "day") ? last : first;
    const end = first.isAfter(last, "day") ? first : last;
    for (let cursor = start; !cursor.isAfter(end, "day"); cursor = cursor.add(1, "day")) skipped.add(cursor.format("YYYY-MM-DD"));
  }
  return { ...cycle, skipDates: [...skipped].sort() };
}

/** Test/support hook: prevents a long-running process from retaining stale cycle entries. */
export function clearRotationCache(): void {
  cycleDayCache.clear();
}

function remember(key: string, value: number): void {
  if (cycleDayCache.size >= CACHE_LIMIT) {
    const oldest = cycleDayCache.keys().next().value as string | undefined;
    if (oldest) cycleDayCache.delete(oldest);
  }
  cycleDayCache.set(key, value);
}
