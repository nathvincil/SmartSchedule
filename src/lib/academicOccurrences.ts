import type { SchedEvent, SharedSchedEvent } from "./types";

function meetingKey(event: SchedEvent): string | undefined {
  if (event.category !== "school" || event.allDay || event.reminder || event.cancelled || event.calendarKeepSeparate) return;
  const imported = event.courseId || event.courseItemId || event.importJobId || event.importLabel || event.seriesKey
    || (event as Partial<SharedSchedEvent>).shareId || event.origin === "device";
  if (!imported) return;
  const match = event.title.match(/\b([a-z]{2,6})\s*[- ]?\s*(\d{3,4}[a-z]?)\s+(lec(?:ture)?|tut(?:orial)?|lab(?:oratory)?)\b/i);
  if (!match) return;
  return `${match[1].toUpperCase()} ${match[2].toUpperCase()} ${match[3].toLowerCase().slice(0, 3)}`;
}

function sameMeeting(a: SchedEvent, b: SchedEvent): boolean {
  const key = meetingKey(a);
  if (!key || key !== meetingKey(b) || a.date !== b.date || a.start !== b.start || a.end !== b.end) return false;
  const section = (event: SchedEvent) => (event.courseSection
    || event.title.match(/\bsection\s+([a-z0-9-]+)/i)?.[1]
    || event.title.match(/\b(?:lec|tut|lab)\s+([a-z]\d{0,2}|\d{1,3})\b/i)?.[1])?.trim().toLowerCase();
  const sectionA = section(a), sectionB = section(b);
  if (sectionA && sectionB && sectionA !== sectionB) return false;
  if (a.courseComponent && b.courseComponent && a.courseComponent !== b.courseComponent) return false;
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
  if (a.location && b.location && normalize(a.location) !== normalize(b.location)) return false;
  if (a.room && b.room && normalize(a.room) !== normalize(b.room)) return false;
  const ownerA = (a as Partial<SharedSchedEvent>).shareOwnerUid;
  const ownerB = (b as Partial<SharedSchedEvent>).shareOwnerUid;
  if (ownerA && ownerB && ownerA !== ownerB) return false;
  // Independently authored native entries and pending owned edits still need
  // calendar reconciliation. Shared projections are authoritative owner snapshots:
  // their dirty flag means "push this projection to the viewer's calendar", not
  // an unresolved viewer edit. A refresh must not bring duplicate cards back.
  if (a.origin === "device" && b.origin === "device") return false;
  if ((a.deviceDirty && !ownerA) || (b.deviceDirty && !ownerB)) return false;
  return true;
}

/** Collapse re-imported class cards only after recurrence and explicit combinations
 * have produced real occurrences. Internal course/series/native IDs can differ
 * across imports; all source records remain intact for editing, sharing and sync.
 * Runs on hydrated and refreshed records too: old installs need no migration or
 * re-import, and there is no persisted "repaired" flag for cloud sync to undo. */
export function coalesceAcademicOccurrences(events: SchedEvent[]): SchedEvent[] {
  const sources = (event: SchedEvent) => event.combinedSources?.length ? event.combinedSources : [event];
  const kept = new Set<SchedEvent>();
  const buckets = new Map<string, SchedEvent[]>();
  // Keep explicit combined cards ahead of their standalone imported copies.
  const ranked = [...events].sort((a, b) => sources(b).length - sources(a).length);
  for (const event of ranked) {
    const key = JSON.stringify([event.date, event.start, event.end]);
    const candidates = buckets.get(key) || [];
    const duplicate = candidates.some((candidate) => sources(event).every((source) =>
      sources(candidate).some((other) => sameMeeting(source, other))));
    if (duplicate) continue;
    kept.add(event);
    candidates.push(event);
    buckets.set(key, candidates);
  }
  return events.filter((event) => kept.has(event));
}
