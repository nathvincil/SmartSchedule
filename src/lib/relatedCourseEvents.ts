import type { SchedEvent, SharedSchedEvent } from "./types";

function courseCode(event: SchedEvent): string | undefined {
  const match = event.title.match(/\b([a-z]{2,6})\s*[- ]?\s*(\d{3,4}[a-z]?)\b/i);
  return match ? `${match[1].toUpperCase()} ${match[2].toUpperCase()}` : undefined;
}

/** Related does not mean duplicate: an exam and its lecture keep their own
 * details and times until the user chooses to merge their calendar cards. */
export function areRelatedCourseEvents(a: SchedEvent, b: SchedEvent): boolean {
  if (a.date !== b.date || a.cancelled || b.cancelled || a.allDay || b.allDay || a.reminder || b.reminder) return false;
  const minutes = (time: string) => Number(time.split(":")[0]) * 60 + Number(time.split(":")[1]);
  const end = (event: SchedEvent) => minutes(event.end) + (minutes(event.end) < minutes(event.start) ? 1440 : 0);
  if (!(Math.max(minutes(a.start), minutes(b.start)) < Math.min(end(a), end(b)))) return false;
  const sources = (event: SchedEvent) => event.combinedSources?.length ? event.combinedSources : [event];
  return sources(a).some((left) => sources(b).some((right) => {
    if (left.category !== "school" || right.category !== "school") return false;
    if (left.courseSection && right.courseSection && left.courseSection.trim().toLowerCase() !== right.courseSection.trim().toLowerCase()) return false;
    const codeA = courseCode(left), codeB = courseCode(right);
    if (codeA && codeB) return codeA === codeB;
    return !!left.courseId && left.courseId === right.courseId;
  }));
}

export type EventOverlapAction = { kind: "related" | "conflict"; peer: SchedEvent };

/** A manual card action is available on either event, regardless of list order
 * or dismissed reminders. Shared-only clashes remain coordination, not an edit
 * the viewer can make; related shared sources can still be merged locally. */
export function eventOverlapAction(event: SchedEvent, events: readonly SchedEvent[]): EventOverlapAction | null {
  const shared = (value: SchedEvent) => !!(value as Partial<SharedSchedEvent>).shareId;
  const minute = (time: string) => Number(time.split(":")[0]) * 60 + Number(time.split(":")[1]);
  const end = (value: SchedEvent) => minute(value.end) + (minute(value.end) < minute(value.start) ? 1440 : 0);
  const peers = events.filter((peer) => peer !== event
    && !(peer.id === event.id && (peer as Partial<SharedSchedEvent>).shareId === (event as Partial<SharedSchedEvent>).shareId)
    && peer.date === event.date && !peer.cancelled && !event.cancelled && !peer.allDay && !event.allDay && !peer.reminder && !event.reminder
    && Math.max(minute(event.start), minute(peer.start)) < Math.min(end(event), end(peer)));
  // A real scheduling clash must not disappear behind a same-course suggestion.
  const conflict = !shared(event) && peers.find((peer) => !shared(peer) && !areRelatedCourseEvents(event, peer));
  if (conflict) return { kind: "conflict", peer: conflict };
  const related = peers.find((peer) => areRelatedCourseEvents(event, peer));
  return related ? { kind: "related", peer: related } : null;
}

/** One prompt per pair, placed immediately before the later card. Explicit pair
 * titles also keep the relationship clear when another event sits between them. */
export function eventOverlapZones(events: readonly SchedEvent[]): Map<number, { event: SchedEvent; action: EventOverlapAction }[]> {
  const zones = new Map<number, { event: SchedEvent; action: EventOverlapAction }[]>();
  const seen = new Set<string>();
  events.forEach((event, index) => {
    const action = eventOverlapAction(event, events);
    if (!action) return;
    const peerIndex = events.indexOf(action.peer);
    const key = [index, peerIndex].sort((a, b) => a - b).join(":");
    if (seen.has(key)) return;
    seen.add(key);
    const slot = Math.max(index, peerIndex);
    zones.set(slot, [...(zones.get(slot) || []), { event, action }]);
  });
  return zones;
}

/** Join only neighboring, genuinely overlapping rows into one visual surface.
 * Never pull unrelated intervening events into an artificial group. */
export function eventDisplayStacks(events: readonly SchedEvent[]): { events: SchedEvent[]; startIndex: number }[] {
  const stacks: { events: SchedEvent[]; startIndex: number }[] = [];
  events.forEach((event, index) => {
    const previousStack = stacks[stacks.length - 1];
    if (previousStack && eventOverlapAction(event, [...previousStack.events, event])) previousStack.events.push(event);
    else stacks.push({ events: [event], startIndex: index });
  });
  return stacks;
}

/** Keep the visual container stable even when a richer source becomes the
 * merged card's primary record. Includes share identity and occurrence date. */
export function eventStackIdentity(events: readonly SchedEvent[]): string {
  const sources = events.flatMap((event) => event.combinedSources?.length ? event.combinedSources : [event]);
  const ordered = [...sources].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)
    || JSON.stringify([(a as Partial<SharedSchedEvent>).shareId || "", a.id]).localeCompare(JSON.stringify([(b as Partial<SharedSchedEvent>).shareId || "", b.id])));
  const first = ordered[0];
  return first ? JSON.stringify([(first as Partial<SharedSchedEvent>).shareId || "", first.id, first.date]) : "empty";
}

/** Dismiss this suggestion, not an event. A changed time, title, owner or date
 * produces a new suggestion instead of hiding a materially different overlap. */
export function overlapSuggestionKey(first: SchedEvent, second: SchedEvent): string {
  return JSON.stringify([first, second].map((event) => [
    (event as Partial<SharedSchedEvent>).shareId || "", event.id, event.date, event.start, event.end, event.title,
  ]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}

/** Resolve a launch action back to its exact visible occurrence, not the first
 * week in a recurring series or a different friend's record with the same ID. */
export function resolveOverlapPair(events: readonly SchedEvent[], target?: { date?: string; eventIds?: string[]; shareIds?: string[] }) {
  if (!target?.date || target.eventIds?.length !== 2) return null;
  const find = (index: number) => {
    const matches = events.filter((event) => event.date === target.date && event.id === target.eventIds?.[index]
      && (!target.shareIds || String((event as Partial<SharedSchedEvent>).shareId || "") === target.shareIds[index]));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const first = find(0), second = find(1);
  return first && second && first !== second ? { first, second } : null;
}
