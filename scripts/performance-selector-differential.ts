import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { selectVisibleEvents, useStore } from "../src/lib/store";
import type { SchedEvent, SharedSchedEvent } from "../src/lib/types";

const referencePath = process.argv[2];
assert.ok(referencePath, "Pass the preserved before-change store.ts snapshot");
const reference = await import(pathToFileURL(referencePath).href);
let seed = 97241;
const random = (limit: number) => { seed = (1664525 * seed + 1013904223) >>> 0; return seed % limit; };
const defaults = useStore.getState();
let compared = 0;
for (let round = 0; round < 250; round++) {
  const events: SchedEvent[] = Array.from({ length: 100 }, (_, i) => ({
    id: `round-${round}-${i}`, title: ["Lecture", "Lecture notes", "Shift", "Meeting", "Lunch"][random(5)],
    category: random(2) ? "school" : "work", date: `2026-10-${String(1 + random(15)).padStart(2, "0")}`,
    start: `${String(8 + random(5)).padStart(2, "0")}:${random(2) ? "00" : "15"}`,
    end: `${String(14 + random(5)).padStart(2, "0")}:00`, reminder: !random(8), allDay: !random(9),
    calendarKeepSeparate: !random(9), notes: random(2) ? "Detailed notes" : "", courseId: random(3) ? undefined : `course-${random(3)}`,
  }));
  for (let i = 0; i < 10; i++) {
    const source = events[random(100)];
    events.push({ ...source, id: `copy-${round}-${i}`, notes: i % 2 ? "Preferred detail" : "", deviceEventId: i % 3 ? undefined : `native-${i}`, deviceCalendarId: i % 3 ? undefined : "native-calendar" });
  }
  if (round % 5 === 0) events.push(events[0]);
  const sharedEvents: Record<string, SharedSchedEvent> = {};
  for (let i = 0; i < 8; i++) {
    const event = events[i];
    sharedEvents[`owner::${event.id}`] = { ...event, shareId: `share-${i % 3}`, shareOwnerUid: `owner-${i % 2}`, shareOwnerName: "Fixture owner", sharePermissions: { edit: !!(i % 2), del: false } as any };
  }
  const state = { events, sharedEvents, eventCombinations: [], shareView: { ...defaults.shareView,
    hiddenShareIds: round % 3 ? [] : ["share-0"], hiddenEventIds: round % 4 ? [] : [events[1].id], hiddenOwnerUids: round % 5 ? [] : ["owner-0"], categories: round % 2 ? [] : ["school"] } };
  const before = reference.selectVisibleEvents(state);
  const after = selectVisibleEvents(state as any);
  assert.deepEqual(after, before, `visible records or ordering changed in fixture ${round}`);
  assert.deepEqual(selectVisibleEvents(state as any), after, "cache-hit result changed");
  const renamed = { ...state, events: events.map((event) => event.id === events[0].id ? { ...event, title: "Distinct renamed event" } : event) };
  assert.deepEqual(selectVisibleEvents(renamed as any), reference.selectVisibleEvents(renamed), `editing a duplicate did not invalidate fixture ${round}`);
  compared += 2;
}
console.log(`performance selector differential passed: ${compared} mixed duplicate/share/filter datasets`);
