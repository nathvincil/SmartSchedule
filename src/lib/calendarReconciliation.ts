import type { SchedEvent } from "./types";
import { normalizeEventTitleForMatch } from "./eventIdentity";

export type CalendarIdentityVersion = Pick<SchedEvent, "title" | "date" | "start" | "end" | "endDate" | "allDay" | "reminder" | "recurrence" | "recurrenceEnd" | "recurrenceStepDays" | "location" | "room" | "notes"> & { recordedAt?: number };

export function calendarIdentityVersion(event: SchedEvent): CalendarIdentityVersion {
  const { title, date, start, end, endDate, allDay, reminder, recurrence, recurrenceEnd, recurrenceStepDays, location, room, notes } = event;
  return { title, date, start, end, endDate, allDay, reminder, recurrence, recurrenceEnd, recurrenceStepDays, location, room, notes, recordedAt: event.calendarEditedAt || event.createdAt || 0 };
}

export function mergeCalendarHistory(...histories: (CalendarIdentityVersion[] | undefined)[]): CalendarIdentityVersion[] {
  const versions = new Map<string, CalendarIdentityVersion>();
  for (const item of histories.flatMap((items) => items || [])) {
    const key = JSON.stringify([item.title, item.date, item.start, item.end, !!item.allDay, !!item.reminder,
      item.recurrence || "none", item.recurrenceEnd || "", item.recurrenceStepDays || 0, item.location || "", item.room || "", item.notes || "", item.endDate || ""]);
    if (!versions.has(key) || (item.recordedAt || 0) > (versions.get(key)?.recordedAt || 0)) versions.set(key, item);
  }
  // Stable order matters: two devices merging in opposite directions must not
  // continually upload reordered history arrays. Retain the 32 newest shapes.
  return [...versions.entries()].sort(([aKey, a], [bKey, b]) => (a.recordedAt || 0) - (b.recordedAt || 0) || aKey.localeCompare(bKey)).slice(-32).map(([, item]) => item);
}

/** Previous shapes are account data, unlike EventKit/CalendarContract identifiers. */
export function matchesCalendarHistory(event: SchedEvent, incoming: CalendarIdentityVersion, expand: (event: SchedEvent, date: string) => SchedEvent | undefined): boolean {
  if (event.calendarKeepSeparate) return false;
  return (event.calendarIdentityHistory || []).some((prior) => {
    const occurrence = expand({ ...event, ...prior, exDates: event.exDates }, incoming.date);
    return occurrence && normalizeEventTitleForMatch(occurrence.title) === normalizeEventTitleForMatch(incoming.title)
      && occurrence.start === incoming.start && occurrence.end === incoming.end
      && (occurrence.endDate || "") === (incoming.endDate || "")
      && !!occurrence.allDay === !!incoming.allDay;
  });
}

/** Missing native fields aren't deletions. Clear only when a known baseline changed. */
export function reconcileCalendarText(local: string | undefined, remote: string | undefined, baseline: string | undefined): string | undefined {
  if (remote === undefined) return local;
  if (baseline === undefined) return remote || local;
  if (remote === baseline) return local;
  if ((local || "") === baseline) return remote;
  // Independent edits to descriptive fields must not silently discard either version.
  if (!remote || !local || local === remote) return local || remote;
  if (local.includes(remote)) return local;
  if (remote.includes(local)) return remote;
  return `${local}\n\n${remote}`;
}
