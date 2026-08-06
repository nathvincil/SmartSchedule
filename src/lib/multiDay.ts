import dayjs from "dayjs";
import type { SchedEvent } from "./types";
import { normalizeEventTitleForMatch } from "./eventIdentity";
import { MULTI_DAY_MAX_SPAN_DAYS } from "./eventSanitize";

export interface MultiDaySpan {
  /** Stable key for the span — the source event's id for an explicit Fasti span,
   *  or the parsed device native id for an inferred device-calendar span. */
  id: string;
  title: string;
  date: string; // first day, YYYY-MM-DD
  endDate: string; // last day, inclusive, YYYY-MM-DD
  color: string;
  /** False for a span inferred from contiguous device-calendar mirrors — those are
   *  read-only (rendering only); true for a span the user created inside Fasti. */
  explicit: boolean;
}

/** A real multi-day span: an all-day item whose endDate reaches past its start date.
 *  (Sanitized on the way into the store, but events can also arrive from Firestore /
 *  localStorage hydration without going through the sanitizer, so re-check here.) */
export function isExplicitMultiDaySpan(e: Pick<SchedEvent, "allDay" | "reminder" | "date" | "endDate">): boolean {
  return !!e.allDay && !e.reminder && !!e.endDate && e.endDate > e.date;
}

/** Every date the span covers, inclusive, in order. */
export function multiDaySpanDates(date: string, endDate: string): string[] {
  const start = dayjs(date);
  const end = dayjs(endDate);
  if (!start.isValid() || !end.isValid() || !end.isAfter(start)) return [date];
  const days = end.diff(start, "day");
  return Array.from({ length: days + 1 }, (_, i) => start.add(i, "day").format("YYYY-MM-DD"));
}

/** A device-calendar mirror's id is `device:<nativeId>:<date>:<start>` (see
 *  deviceAsSchedEvent in calendarSync.ts). Multi-day native events are pulled as one
 *  per-day mirror per occurrence sharing the same nativeId — parsing it back out lets
 *  us recognize the span for display without touching that per-day sync/dedupe pipeline. */
function deviceNativeId(event: Pick<SchedEvent, "id" | "origin">): string | null {
  if (event.origin !== "device") return null;
  const match = /^device:(.+?):\d{4}-\d{2}-\d{2}:/.exec(event.id);
  return match ? match[1] : null;
}

/** Contiguous same-native-id, same-title, all-day device mirrors read as one span —
 *  this is how an Apple/Google-created multi-day event (which Fasti mirrors as N
 *  separate per-day all-day items, see listDeviceEvents) shows up themed in Fasti
 *  without any change to how those mirrors are synced or deduped. */
function inferDeviceSpans(events: SchedEvent[]): MultiDaySpan[] {
  const byGroup = new Map<string, SchedEvent[]>();
  for (const event of events) {
    if (event.cancelled || event.deviceDeletePending || !event.allDay || event.reminder) continue;
    const nativeId = deviceNativeId(event);
    if (!nativeId) continue;
    const key = `${nativeId}|${normalizeEventTitleForMatch(event.title)}`;
    byGroup.set(key, [...(byGroup.get(key) || []), event]);
  }
  const spans: MultiDaySpan[] = [];
  for (const [key, group] of byGroup) {
    const sorted = [...group].sort((a, b) => a.date.localeCompare(b.date));
    let runStart = sorted[0];
    let prev = sorted[0];
    const flushRun = (last: SchedEvent) => {
      if (last.date > runStart.date) {
        spans.push({ id: `device-span:${key}:${runStart.date}`, title: runStart.title, date: runStart.date, endDate: last.date, color: runStart.color || "", explicit: false });
      }
    };
    for (let i = 1; i < sorted.length; i++) {
      const cur = sorted[i];
      const isNextDay = dayjs(cur.date).diff(dayjs(prev.date), "day") === 1;
      if (!isNextDay) { flushRun(prev); runStart = cur; }
      prev = cur;
    }
    flushRun(prev);
  }
  return spans;
}

function explicitSpans(events: SchedEvent[]): MultiDaySpan[] {
  const spans: MultiDaySpan[] = [];
  for (const event of events) {
    if (event.cancelled || event.deviceDeletePending || !isExplicitMultiDaySpan(event)) continue;
    spans.push({ id: event.id, title: event.title, date: event.date, endDate: event.endDate!, color: event.color || "", explicit: true });
  }
  return spans;
}

/** Builds a date -> span lookup for every day in [fromISO, toISO] (inclusive) that
 *  falls inside a multi-day span. When spans overlap the same day, an explicit
 *  (user-created) span always wins over an inferred device one, and ties break on
 *  whichever span started earliest, then its id, so the choice is stable across
 *  re-renders instead of flickering between two equally-valid answers. */
export function buildMultiDaySpanIndex(events: SchedEvent[], fromISO: string, toISO: string): Map<string, MultiDaySpan> {
  const spans = [...explicitSpans(events), ...inferDeviceSpans(events)];
  const index = new Map<string, MultiDaySpan>();
  for (const span of spans) {
    for (const date of multiDaySpanDates(span.date, span.endDate)) {
      if (date < fromISO || date > toISO) continue;
      const current = index.get(date);
      if (!current) { index.set(date, span); continue; }
      if (current.explicit !== span.explicit) {
        if (span.explicit) index.set(date, span);
        continue;
      }
      if (span.date < current.date || (span.date === current.date && span.id < current.id)) index.set(date, span);
    }
  }
  return index;
}

export function multiDaySpanForDate(index: Map<string, MultiDaySpan>, dateISO: string): MultiDaySpan | undefined {
  return index.get(dateISO);
}

export { MULTI_DAY_MAX_SPAN_DAYS };
