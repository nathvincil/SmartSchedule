import dayjs from "dayjs";
import type { EventChange, SchedEvent } from "./types";
import { expandEvents, isTimedEvent, overlapMinutes, toMin, type EventExpansionOptions } from "./date";
import { isDuplicateLikeEvent } from "./eventIdentity";
import { isBufferEvent } from "./eventMeta";
import { isReceivedSharedProjection } from "./sharedEventIdentity";

/**
 * The planner may be creative, but it must never be allowed to turn a local
 * gap into a broken calendar. This module is deliberately pure so the same
 * rules can be used by retention cards, check-ins, previews, and future
 * server-backed planner actions.
 */
export type ScheduleSafetyIssue =
  | "overlap"
  | "duplicate"
  | "overloaded_day"
  | "invalid_time"
  | "non_future_target"
  | "missing_target"
  | "protected_target";

export interface ScheduleSafetyResult {
  safe: boolean;
  issues: ScheduleSafetyIssue[];
  affectedDates: string[];
}

export interface ScheduleSafetyOptions {
  /** Hard upper bound for a day after an automated change. */
  maxDailyMinutes?: number;
  /** Buffers are only suggestions; do not use them to make an already full day fuller. */
  maxBufferDayMinutes?: number;
  /** Rotation cycles and school breaks needed to materialize the real calendar. */
  expansionOptions?: EventExpansionOptions;
  /** Finite guardrail for open-ended recurring changes. Defaults to two years. */
  recurrenceSafetyDays?: number;
}

const DEFAULT_MAX_DAILY_MINUTES = 14 * 60;
const DEFAULT_MAX_BUFFER_DAY_MINUTES = 12 * 60;
const DEFAULT_RECURRENCE_SAFETY_DAYS = 730;

function asEvent(value: Partial<SchedEvent>, id: string): SchedEvent {
  return {
    ...value,
    id,
    title: typeof value.title === "string" ? value.title : "",
    category: value.category || "other",
    date: typeof value.date === "string" ? value.date : "",
    start: typeof value.start === "string" ? value.start : "00:00",
    end: typeof value.end === "string" ? value.end : "00:00",
    recurrence: value.recurrence || "none",
  } as SchedEvent;
}

function activeTimed(event: SchedEvent): boolean {
  return isTimedEvent(event)
    && !event.cancelled
    && !event.deviceDeletePending
    && !isReceivedSharedProjection(event)
    && !!event.date
    && toMin(event.end) > toMin(event.start);
}

function validDate(date: unknown): date is string {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = dayjs(date);
  return parsed.isValid() && parsed.format("YYYY-MM-DD") === date;
}

function validTime(event: SchedEvent): boolean {
  if (!validDate(event.date)) return false;
  if (!isTimedEvent(event)) return true;
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  return clock.test(event.start)
    && clock.test(event.end)
    && toMin(event.end) > toMin(event.start);
}

function normalized(value: unknown): string {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function eventFingerprint(event: SchedEvent): string {
  return [
    normalized(event.title),
    normalized(event.category),
    event.date,
    event.start,
    event.end,
    event.allDay ? "all-day" : event.reminder ? "reminder" : "timed",
    normalized(event.location),
  ].join("|");
}

function pairKey(a: SchedEvent, b: SchedEvent): string {
  return `${a.date}|${[a.id, b.id].sort().join("|")}`;
}

function duplicateCandidate(event: SchedEvent): boolean {
  return !event.cancelled && !event.deviceDeletePending && !isReceivedSharedProjection(event);
}

function duplicatePairs(events: readonly SchedEvent[]): Set<string> {
  const candidates = events.filter(duplicateCandidate);
  const pairs = new Set<string>();
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i];
      const b = candidates[j];
      if (a.date !== b.date) continue;
      if (eventFingerprint(a) === eventFingerprint(b) || isDuplicateLikeEvent(a, b)) {
        pairs.add(pairKey(a, b));
      }
    }
  }
  return pairs;
}

function conflictPairs(events: readonly SchedEvent[]): Set<string> {
  const byDate = new Map<string, SchedEvent[]>();
  for (const event of events) {
    if (!activeTimed(event)) continue;
    byDate.set(event.date, [...(byDate.get(event.date) || []), event]);
  }
  const pairs = new Set<string>();
  for (const dayEvents of byDate.values()) {
    const sorted = dayEvents.slice().sort((a, b) => toMin(a.start) - toMin(b.start));
    // Check every pair. Checking only adjacent rows misses a long event that
    // contains several shorter events.
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        if (toMin(b.start) >= toMin(a.end)) break;
        if (overlapMinutes(a.start, a.end, b.start, b.end) > 0 && !isDuplicateLikeEvent(a, b)) {
          pairs.add(pairKey(a, b));
        }
      }
    }
  }
  return pairs;
}

function dailyLoads(events: readonly SchedEvent[]): Map<string, number> {
  const loads = new Map<string, number>();
  for (const event of events) {
    if (!activeTimed(event)) continue;
    loads.set(event.date, (loads.get(event.date) || 0) + (toMin(event.end) - toMin(event.start)));
  }
  return loads;
}

function addIssue(issues: Set<ScheduleSafetyIssue>, issue: ScheduleSafetyIssue): void {
  issues.add(issue);
}

function isRecurring(event: SchedEvent): boolean {
  return !!event.rotationCycleId || (!!event.recurrence && event.recurrence !== "none");
}

/**
 * Record each concrete date that a touched series can change. Open-ended series
 * need a finite planning horizon; two years covers the active academic window
 * without allowing one malformed model response to expand forever.
 */
function addAffectedEventDates(
  event: SchedEvent,
  dates: Set<string>,
  expansionOptions: EventExpansionOptions,
  recurrenceSafetyDays: number,
): void {
  if (!event.date) return;
  const base = dayjs(event.date);
  if (!base.isValid()) return;
  if (!isRecurring(event)) {
    dates.add(event.date);
    return;
  }

  const today = dayjs().startOf("day");
  const from = base.isAfter(today, "day") ? base.startOf("day") : today;
  let to = from.add(recurrenceSafetyDays, "day").endOf("day");
  const recurrenceEnd = event.recurrenceEnd ? dayjs(event.recurrenceEnd).endOf("day") : null;
  if (recurrenceEnd?.isValid() && recurrenceEnd.isBefore(to)) to = recurrenceEnd;
  if (to.isBefore(from, "day")) return;
  const sizeBefore = dates.size;
  for (const occurrence of expandEvents([event], from, to, expansionOptions)) {
    if (occurrence.date) dates.add(occurrence.date);
  }
  // A rotation event cannot be expanded without its cycle definition. Keep
  // its stored anchor visible to the validator instead of silently dropping it.
  if (dates.size === sizeBefore) dates.add(event.date);
}

function mergeDates(target: Set<string>, source: ReadonlySet<string>): void {
  for (const date of source) target.add(date);
}

/** Expand only the affected windows, then keep only affected dates. Nearby
 * recurring dates are batched so weekly/monthly series do not repeatedly walk
 * from their anchor for every occurrence. */
function materializeAffectedDates(
  events: readonly SchedEvent[],
  dates: ReadonlySet<string>,
  expansionOptions: EventExpansionOptions,
): SchedEvent[] {
  const validDates = [...dates]
    .map((iso) => ({ iso, day: dayjs(iso) }))
    .filter(({ day }) => day.isValid())
    .sort((a, b) => a.iso.localeCompare(b.iso));
  if (validDates.length === 0) return [];

  const batches: Array<{ from: dayjs.Dayjs; to: dayjs.Dayjs }> = [];
  for (const entry of validDates) {
    const current = batches[batches.length - 1];
    if (!current || entry.day.diff(current.to, "day") > 31) {
      batches.push({ from: entry.day.startOf("day"), to: entry.day.endOf("day") });
    } else {
      current.to = entry.day.endOf("day");
    }
  }

  const wanted = new Set(validDates.map(({ iso }) => iso));
  return batches.flatMap(({ from, to }) =>
    expandEvents([...events], from, to, expansionOptions).filter((event) => wanted.has(event.date)),
  );
}

/** Validate a proposed event without mutating the user's calendar. */
export function validateScheduleCandidate(
  events: readonly SchedEvent[],
  candidate: Omit<SchedEvent, "id">,
  options: ScheduleSafetyOptions = {},
): ScheduleSafetyResult {
  return validatePlannerChanges(events, [{ type: "add", event: candidate }], options);
}

/**
 * Simulate a complete change batch and reject only newly introduced damage.
 * Existing conflicts are not amplified by an unrelated edit, but any new
 * overlap, exact duplicate, invalid target, or unsafe load is blocked.
 */
export function validatePlannerChanges(
  events: readonly SchedEvent[],
  changes: readonly EventChange[],
  options: ScheduleSafetyOptions = {},
): ScheduleSafetyResult {
  const issues = new Set<ScheduleSafetyIssue>();
  const before = events.map((event) => ({ ...event }));
  const simulated = new Map(before.map((event) => [event.id, event]));
  const affectedDates = new Set<string>();
  const maxDailyMinutes = options.maxDailyMinutes ?? DEFAULT_MAX_DAILY_MINUTES;
  const maxBufferDayMinutes = options.maxBufferDayMinutes ?? DEFAULT_MAX_BUFFER_DAY_MINUTES;
  const expansionOptions = options.expansionOptions ?? {};
  const recurrenceSafetyDays = Math.max(1, options.recurrenceSafetyDays ?? DEFAULT_RECURRENCE_SAFETY_DAYS);
  const bufferDates = new Set<string>();

  for (const [index, change] of changes.entries()) {
    if (change.type === "add") {
      const candidate = asEvent(change.event, `__planner_proposal_${index}`);
      if (!validTime(candidate)) addIssue(issues, "invalid_time");
      if (candidate.deviceDeletePending || isReceivedSharedProjection(candidate)) {
        addIssue(issues, "protected_target");
      }
      const candidateDates = new Set<string>();
      addAffectedEventDates(candidate, candidateDates, expansionOptions, recurrenceSafetyDays);
      mergeDates(affectedDates, candidateDates);
      if (isBufferEvent(candidate)) mergeDates(bufferDates, candidateDates);
      simulated.set(candidate.id, candidate);
      continue;
    }

    const target = simulated.get(change.id);
    if (!target) {
      addIssue(issues, "missing_target");
      continue;
    }
    if (target.deviceDeletePending || isReceivedSharedProjection(target)) {
      addIssue(issues, "protected_target");
      continue;
    }
    const targetDates = new Set<string>();
    addAffectedEventDates(target, targetDates, expansionOptions, recurrenceSafetyDays);
    mergeDates(affectedDates, targetDates);
    const next = change.type === "delete"
      ? null
      : asEvent({ ...target, ...change.patch }, target.id);
    const nextDates = new Set<string>();
    if (next) addAffectedEventDates(next, nextDates, expansionOptions, recurrenceSafetyDays);
    mergeDates(affectedDates, nextDates);
    if (next && !validTime(next)) addIssue(issues, "invalid_time");
    if (next && isBufferEvent(next) && (
      !isBufferEvent(target)
      || target.date !== next.date
      || target.start !== next.start
      || target.end !== next.end
    )) {
      mergeDates(bufferDates, nextDates);
    }
    if (change.type === "delete") simulated.delete(change.id);
    else simulated.set(change.id, next!);
  }

  const after = [...simulated.values()];
  const beforeOccurrences = materializeAffectedDates(before, affectedDates, expansionOptions);
  const afterOccurrences = materializeAffectedDates(after, affectedDates, expansionOptions);
  const beforePairs = conflictPairs(beforeOccurrences);
  const afterPairs = conflictPairs(afterOccurrences);
  for (const pair of afterPairs) if (!beforePairs.has(pair)) addIssue(issues, "overlap");
  const beforeDuplicates = duplicatePairs(beforeOccurrences);
  const afterDuplicates = duplicatePairs(afterOccurrences);
  for (const pair of afterDuplicates) if (!beforeDuplicates.has(pair)) addIssue(issues, "duplicate");

  const loadContextDates = new Set(affectedDates);
  for (const iso of [...affectedDates]) {
    const date = dayjs(iso);
    if (!date.isValid()) continue;
    const weekStart = date.startOf("week");
    for (let offset = 0; offset < 7; offset++) {
      loadContextDates.add(weekStart.add(offset, "day").format("YYYY-MM-DD"));
    }
  }
  const beforeLoads = dailyLoads(materializeAffectedDates(before, loadContextDates, expansionOptions));
  const afterLoads = dailyLoads(materializeAffectedDates(after, loadContextDates, expansionOptions));
  for (const date of affectedDates) {
    const beforeLoad = beforeLoads.get(date) || 0;
    const afterLoad = afterLoads.get(date) || 0;
    if (afterLoad > beforeLoad && afterLoad > maxDailyMinutes) addIssue(issues, "overloaded_day");
    if (bufferDates.has(date) && afterLoad > beforeLoad && afterLoad > maxBufferDayMinutes) {
      addIssue(issues, "overloaded_day");
    }
  }

  // A buffer is optional protection, never a reason to make one day wildly
  // heavier than the rest. Keep this check generous so legitimate busy weeks
  // still work, while avoiding the classic "small gap" trap on a packed day.
  for (const bufferDate of bufferDates) {
    const otherLoads = [...beforeLoads.entries()]
      .filter(([date]) => date !== bufferDate)
      .map(([, load]) => load)
      .filter((load) => load > 0)
      .sort((a, b) => a - b);
    if (otherLoads.length >= 2) {
      const median = otherLoads[Math.floor(otherLoads.length / 2)];
      const beforeLoad = beforeLoads.get(bufferDate) || 0;
      const afterLoad = afterLoads.get(bufferDate) || 0;
      if (afterLoad > beforeLoad && afterLoad - median > 8 * 60) addIssue(issues, "overloaded_day");
    }
  }

  return {
    safe: issues.size === 0,
    issues: [...issues],
    affectedDates: [...affectedDates],
  };
}
