import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { SchedEvent } from "../src/lib/types";
import { expandEvents } from "../src/lib/date";
import { repairEventCollection } from "../src/lib/eventSanitize";
import {
  eventTimeSwapPatches,
  matchingMeetingGroupSiblings,
  recurringDonePatchForScope,
  scopedEventDeletePlan,
  scopedEventMutationPlan,
  type ScopedEventDeletePlan,
  type ScopedEventMutationPlan,
} from "../src/lib/recurrenceScope";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const originalWarn = console.warn.bind(console);
const originalError = console.error.bind(console);
const isFirebaseNodeHarnessWarning = (args: unknown[]) =>
  args.join(" ").includes("@firebase/auth") && args.join(" ").includes("Expected a class definition");
console.warn = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalWarn(...args); };
console.error = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalError(...args); };

const { useStore } = await import("../src/lib/store");
const { __cloudSyncInternalsForTests: cloud } = await import("../src/lib/cloudSync");
console.warn = originalWarn;
console.error = originalError;

const start = "2026-06-01";
const second = "2026-06-08";
const third = "2026-06-15";
const fourth = "2026-06-22";

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Physics Lab",
    category: "school",
    date: start,
    start: "09:00",
    end: "10:00",
    ...patch,
  };
}

function weekly(id = "series", patch: Partial<SchedEvent> = {}): SchedEvent {
  return event(id, { recurrence: "weekly", recurrenceEnd: fourth, ...patch });
}

function occurrenceOn(series: SchedEvent, date: string): SchedEvent {
  const occurrence = expandEvents([series], dayjs(date).startOf("day"), dayjs(date).endOf("day"))
    .find((candidate) => candidate.id === series.id && candidate.date === date);
  assert.ok(occurrence, `expected ${series.id} occurrence on ${date}`);
  return occurrence;
}

function resetStore(events: SchedEvent[] = []) {
  storage.clear();
  cloud.clearSyncMeta();
  useStore.getState().reset();
  useStore.setState({
    events,
    links: [],
    pendingCalMatches: [],
    dismissedMatchKeys: [],
  });
}

function stored(id: string): SchedEvent {
  const found = useStore.getState().events.find((candidate) => candidate.id === id);
  assert.ok(found, `expected stored event ${id}`);
  return found;
}

function executeMutation(plan: ScopedEventMutationPlan): string | undefined {
  const state = useStore.getState();
  if (plan.kind === "update") {
    state.updateEvent(plan.eventId, plan.patch);
    return undefined;
  }
  // This is the ordering used by the UI: make the canonical record non-conflicting
  // before persistence can observe and repair the intentional detached one-off.
  state.updateEvent(plan.eventId, plan.seriesPatch);
  return state.addEvent(plan.detached);
}

function executeDelete(plan: ScopedEventDeletePlan) {
  const state = useStore.getState();
  if (plan.kind === "exclude") state.updateEvent(plan.eventId, plan.seriesPatch);
  else state.deleteEvent(plan.eventId);
}

function testOrdinaryCrud() {
  resetStore();
  const id = useStore.getState().addEvent({
    title: "  Dentist  ",
    category: "health",
    date: second,
    start: "13:00",
    end: "14:00",
  });
  assert.equal(stored(id).title, "Dentist", "ordinary create should pass through event sanitization");

  useStore.getState().updateEvent(id, { start: "13:30", end: "14:30", notes: "Bring insurance card" });
  assert.deepEqual(
    { start: stored(id).start, end: stored(id).end, notes: stored(id).notes },
    { start: "13:30", end: "14:30", notes: "Bring insurance card" },
    "ordinary edit should persist all changed fields",
  );

  useStore.getState().deleteEvent(id);
  assert.equal(useStore.getState().events.some((candidate) => candidate.id === id), false, "ordinary delete should remove the event");
}

function testWeeklyEditCancelAndCompleteScopes() {
  resetStore([weekly()]);
  const secondOccurrence = occurrenceOn(stored("series"), second);
  const detachedEditId = executeMutation(scopedEventMutationPlan(stored("series"), secondOccurrence, {
    title: "Physics Lab - makeup",
    start: "11:00",
    end: "12:00",
  }, "this"));
  assert.ok(detachedEditId, "occurrence edit should create a detached record");
  assert.deepEqual(stored("series").exDates, [second], "occurrence edit should exclude only its original date");
  assert.equal(stored("series").title, "Physics Lab", "occurrence edit should not rename the series");
  assert.deepEqual(
    { date: stored(detachedEditId).date, title: stored(detachedEditId).title, start: stored(detachedEditId).start, recurrence: stored(detachedEditId).recurrence },
    { date: second, title: "Physics Lab - makeup", start: "11:00", recurrence: "none" },
    "occurrence edit should preserve its edited date/time as a one-off",
  );

  executeMutation(scopedEventMutationPlan(stored("series"), occurrenceOn(stored("series"), third), { location: "Room 204" }, "series"));
  assert.equal(stored("series").location, "Room 204", "series edit should update the canonical weekly event");
  assert.equal(stored(detachedEditId).location, undefined, "series edit should not rewrite an already detached occurrence");

  const cancelOccurrence = occurrenceOn(stored("series"), third);
  const cancelledId = executeMutation(scopedEventMutationPlan(stored("series"), cancelOccurrence, { cancelled: true }, "this"));
  assert.ok(cancelledId, "occurrence cancel should create a visible detached cancellation");
  assert.equal(stored(cancelledId).cancelled, true, "detached occurrence should carry cancellation state");
  assert.deepEqual(stored("series").exDates, [second, third], "occurrence cancellation should leave other weekly dates in the series");

  executeMutation(scopedEventMutationPlan(stored("series"), occurrenceOn(stored("series"), fourth), { cancelled: true }, "series"));
  assert.equal(stored("series").cancelled, true, "series cancellation should cancel the canonical event");
  assert.equal(!!stored(detachedEditId).cancelled, false, "series cancellation should not retroactively cancel detached edits");

  resetStore([weekly()]);
  let series = stored("series");
  useStore.getState().updateEvent(series.id, recurringDonePatchForScope(series, second, true, "this"));
  series = stored("series");
  const occurrenceDone = Object.fromEntries(
    expandEvents([series], dayjs(start), dayjs(third)).map((candidate) => [candidate.date, !!candidate.done]),
  );
  assert.deepEqual(occurrenceDone, { [start]: false, [second]: true, [third]: false }, "occurrence completion should not complete the weekly series");

  useStore.getState().updateEvent(series.id, recurringDonePatchForScope(series, second, true, "series"));
  series = stored("series");
  assert.equal(series.done, true, "series completion should set the canonical default");
  assert.deepEqual(series.doneDates, [], "series completion should clear occurrence completion overrides");
  assert(expandEvents([series], dayjs(start), dayjs(third)).every((candidate) => candidate.done), "series completion should complete every visible occurrence");

  useStore.getState().updateEvent(series.id, recurringDonePatchForScope(series, second, false, "this"));
  series = stored("series");
  assert.deepEqual(series.undoneDates, [second], "reopening one completed occurrence should retain its inverse cloud tombstone");
  assert.equal(occurrenceOn(series, second).done, false, "the reopened occurrence should render incomplete");
}

function testWeeklyDeleteScopes() {
  resetStore([weekly()]);
  const occurrence = occurrenceOn(stored("series"), second);
  executeDelete(scopedEventDeletePlan(stored("series"), occurrence, "this"));
  assert.deepEqual(stored("series").exDates, [second], "occurrence delete should write one exclusion date");
  assert.equal(
    expandEvents([stored("series")], dayjs(second).startOf("day"), dayjs(second).endOf("day")).length,
    0,
    "deleted occurrence should disappear while the weekly series remains",
  );

  executeDelete(scopedEventDeletePlan(stored("series"), stored("series"), "series"));
  assert.equal(useStore.getState().events.length, 0, "series delete should remove the canonical event");
}

function testGroupedMeetingScope() {
  const lecture = weekly("lecture-a", { title: "ENGR 201 Lecture", courseId: "engr", seriesKey: "engr-lecture-a" });
  const sameMeeting = weekly("lecture-b", { title: "ENGR 201 Lecture", date: second, courseId: "engr", seriesKey: "engr-lecture-a" });
  const tutorial = weekly("tutorial", { title: "ENGR 201 Tutorial", courseId: "engr", seriesKey: "engr-tutorial" });
  const cancelledCopy = weekly("cancelled", { title: "ENGR 201 Lecture", date: third, courseId: "engr", seriesKey: "engr-lecture-a", cancelled: true });
  resetStore([lecture, sameMeeting, tutorial, cancelledCopy]);

  const siblings = matchingMeetingGroupSiblings(useStore.getState().events, lecture);
  assert.deepEqual(siblings.map((candidate) => candidate.id), ["lecture-b"], "group scope should include only active copies of the same stable meeting");
  for (const candidate of [lecture, ...siblings]) useStore.getState().updateEvent(candidate.id, { start: "10:30", end: "11:30" });
  assert.equal(stored("lecture-a").start, "10:30", "group edit should update the selected meeting");
  assert.equal(stored("lecture-b").start, "10:30", "group edit should update its matching copy");
  assert.equal(stored("tutorial").start, "09:00", "group edit must not touch another course component");
  assert.equal(stored("cancelled").start, "09:00", "group edit must not restore or move a cancelled copy");

  const manual = event("manual", { title: "Seminar", date: start, start: "14:00", courseId: "seminar" });
  const nextMonday = event("manual-next", { title: " seminar ", date: second, start: "14:00", courseId: "seminar" });
  const wrongSlot = event("manual-late", { title: "Seminar", date: second, start: "15:00", courseId: "seminar" });
  assert.deepEqual(
    matchingMeetingGroupSiblings([manual, nextMonday, wrongSlot], manual).map((candidate) => candidate.id),
    ["manual-next"],
    "fallback meeting identity should require title, weekday, start time, and family",
  );
}

function applyBulk(events: SchedEvent[], patch: Partial<SchedEvent>, scope: "this" | "series") {
  for (const occurrence of events) {
    const series = useStore.getState().events.find((candidate) => candidate.id === occurrence.id) || occurrence;
    executeMutation(scopedEventMutationPlan(series, occurrence, patch, scope));
  }
}

function testMixedRecurringBulkEdit() {
  const oneOff = event("one-off", { title: "Office hours", date: second, start: "12:00", end: "13:00" });
  resetStore([weekly(), oneOff]);
  applyBulk([occurrenceOn(stored("series"), second), stored("one-off")], { category: "personal", color: "#ff3b30" }, "this");
  assert.equal(stored("series").category, "school", "this-occurrence bulk edit should leave the weekly default unchanged");
  const detached = useStore.getState().events.find((candidate) => candidate.id !== "series" && candidate.id !== "one-off");
  assert.ok(detached, "mixed bulk edit should detach its recurring selection");
  assert.equal(detached.category, "personal", "detached bulk occurrence should carry the bulk patch");
  assert.equal(stored("one-off").category, "personal", "mixed bulk edit should update non-recurring selections in place");

  resetStore([weekly(), oneOff]);
  applyBulk([occurrenceOn(stored("series"), second), stored("one-off")], { category: "work", cancelled: true }, "series");
  assert.equal(stored("series").category, "work", "all-occurrences bulk edit should update the weekly series");
  assert.equal(stored("series").cancelled, true, "all-occurrences bulk cancel should update the weekly series");
  assert.equal(stored("one-off").cancelled, true, "all-occurrences bulk cancel should also update one-offs");
  assert.equal(useStore.getState().events.length, 2, "series-scope mixed bulk edit should not create detached records");
}

function testDragMovePaths() {
  const dragged = event("dragged", { start: "09:00", end: "10:00" });
  const target = event("target", { start: "14:00", end: "15:00" });
  assert.deepEqual(
    eventTimeSwapPatches(dragged, target).map(([candidate, patch]) => [candidate.id, patch]),
    [["dragged", { start: "14:00", end: "15:00" }], ["target", { start: "09:00", end: "10:00" }]],
    "simple drag should exchange the two time slots",
  );

  const sibling = event("sibling", { start: "10:00", end: "10:30" });
  assert.deepEqual(
    eventTimeSwapPatches(dragged, target, [dragged, sibling]).map(([candidate, patch]) => [candidate.id, patch]),
    [
      ["target", { start: "09:00", end: "10:00" }],
      ["dragged", { start: "14:00", end: "15:00" }],
      ["sibling", { start: "15:00", end: "15:30" }],
    ],
    "group drag should preserve relative offsets while the target takes the dragged slot",
  );

  const recurring = weekly("dragged");
  const occurrence = occurrenceOn(recurring, second);
  resetStore([recurring, target]);
  for (const [candidate, patch] of eventTimeSwapPatches(occurrence, target)) {
    const series = useStore.getState().events.find((storedEvent) => storedEvent.id === candidate.id) || candidate;
    executeMutation(scopedEventMutationPlan(series, candidate, patch, "this"));
  }
  assert.equal(stored("dragged").start, "09:00", "occurrence drag should not move every weekly occurrence");
  const movedOccurrence = useStore.getState().events.find((candidate) => candidate.id !== "dragged" && candidate.id !== "target");
  assert.equal(movedOccurrence?.start, "14:00", "occurrence drag should create the moved one-off at the target slot");
  assert.equal(stored("target").start, "09:00", "occurrence drag target should take the old occurrence slot");

  resetStore([recurring, target]);
  for (const [candidate, patch] of eventTimeSwapPatches(occurrence, target)) {
    const series = useStore.getState().events.find((storedEvent) => storedEvent.id === candidate.id) || candidate;
    executeMutation(scopedEventMutationPlan(series, candidate, patch, "series"));
  }
  assert.equal(stored("dragged").start, "14:00", "series drag should move the canonical weekly time");
  assert.equal(stored("target").start, "09:00", "series drag should still exchange the target slot");
  assert.equal(useStore.getState().events.length, 2, "series drag should not create a detached occurrence");
}

function testDetachedReloadCloudAndDuplicateInvariants() {
  const imported = weekly("imported", {
    importJobId: "job-1",
    importLabel: "Fall timetable",
    seriesKey: "physics-lab-a",
    courseId: "physics",
    extId: "native-series",
    deviceSyncIds: { [start]: "native-start" },
    deviceDirty: true,
    doneDates: [start],
  });
  const anchor = occurrenceOn(imported, start);
  const plan = scopedEventMutationPlan(imported, anchor, {
    cancelled: true,
    recurrence: "daily",
    recurrenceEnd: "2026-12-31",
    recurrenceStepDays: 1,
    exDates: ["2099-01-01"],
    doneDates: ["2099-01-02"],
    undoneDates: ["2099-01-03"],
    extId: "must-not-leak",
    deviceSyncIds: { [start]: "must-not-leak" },
    deviceDirty: true,
    deviceDeletePending: true,
    origin: "device",
  }, "this");
  assert.equal(plan.kind, "detach", "anchor edit should produce a detach plan");
  if (plan.kind !== "detach") return;
  assert.equal(plan.seriesPatch.date, second, "detaching a weekly anchor should advance the canonical series to its next date");
  assert.deepEqual(plan.seriesPatch.exDates, [start], "anchor detach should retain the detached date as an exclusion");
  for (const key of ["recurrenceEnd", "recurrenceStepDays", "exDates", "doneDates", "undoneDates", "extId", "deviceSyncIds", "deviceDirty", "deviceDeletePending", "origin"]) {
    assert.equal(key in plan.detached, false, `detached broad editor patch must strip ${key}`);
  }
  assert.equal(plan.detached.recurrence, "none", "detached broad editor patch must remain a one-off");
  assert.equal(plan.detached.cancelled, true, "detached broad editor patch should retain user-visible cancellation");

  const deterministicDetached = { ...plan.detached, id: "detached-anchor" } as SchedEvent;
  const repairedPair = repairEventCollection([{ ...imported, ...plan.seriesPatch }, deterministicDetached]);
  assert.deepEqual(
    repairedPair.events.map((candidate) => candidate.id).sort(),
    ["detached-anchor", "imported"],
    "reload repair must preserve an intentional imported anchor detachment",
  );

  resetStore([imported]);
  const detachedId = executeMutation(plan);
  assert.ok(detachedId, "anchor detach should add its one-off through the store");
  assert.equal(new Set(useStore.getState().events.map((candidate) => candidate.id)).size, 2, "detach should leave unique persisted ids");

  const payload = cloud.currentSyncPayload();
  const cloudEvents = cloud.parsePayload(payload).state.events as SchedEvent[];
  assert.equal(cloudEvents.length, 2, "cloud payload repair should preserve the series and detached anchor");
  assert.equal(new Set(cloudEvents.map((candidate) => candidate.id)).size, cloudEvents.length, "cloud payload must not contain duplicate event ids");
  const cloudDetached = cloudEvents.find((candidate) => candidate.id === detachedId);
  assert.equal(cloudDetached?.recurrence, "none", "cloud payload should retain the detached record as a one-off");
  assert.equal(cloudDetached?.cancelled, true, "cloud payload should retain detached cancellation state");
  assert.equal(cloudDetached?.extId, undefined, "cloud payload should not carry native linkage on a detached record");

  useStore.setState({ events: [] });
  cloud.applyPayloadUnsafe(payload, "event-recurrence-ui-reload");
  const reloaded = useStore.getState().events;
  assert.equal(reloaded.length, 2, "cloud reload should restore both canonical and detached records");
  assert.equal(new Set(reloaded.map((candidate) => candidate.id)).size, 2, "cloud reload should preserve unique ids");
  const visible = expandEvents(reloaded, dayjs(start).startOf("day"), dayjs(second).endOf("day"));
  assert.equal(visible.filter((candidate) => candidate.date === start).length, 1, "detached anchor date should render exactly one record after reload");
  assert.equal(visible.find((candidate) => candidate.date === start)?.cancelled, true, "the reloaded anchor date should be the detached cancellation");
  assert.equal(visible.filter((candidate) => candidate.date === second && candidate.id === "imported").length, 1, "the weekly series should continue once on its next date");

  const monthEnd = event("month-end", { date: "2026-01-31", recurrence: "monthly", recurrenceEnd: "2026-04-30" });
  const monthPlan = scopedEventMutationPlan(monthEnd, monthEnd, { title: "Detached month end" }, "this");
  assert.equal(monthPlan.kind, "detach");
  if (monthPlan.kind === "detach") assert.equal(monthPlan.seriesPatch.date, "2026-02-28", "monthly anchor detach must clamp to the next month's final day");

  const leapDay = event("leap-day", { date: "2024-02-29", recurrence: "yearly", recurrenceEnd: "2028-12-31" });
  const yearPlan = scopedEventMutationPlan(leapDay, leapDay, { title: "Detached leap day" }, "this");
  assert.equal(yearPlan.kind, "detach");
  if (yearPlan.kind === "detach") assert.equal(yearPlan.seriesPatch.date, "2025-02-28", "yearly anchor detach must clamp leap day in a non-leap year");

  resetStore([
    weekly("same-id", { notes: "canonical" }),
    weekly("same-id", { date: second, notes: "expanded duplicate", tasks: [{ id: "task-1", text: "Bring goggles", done: false }] }),
  ]);
  const duplicateCloudEvents = cloud.parsePayload(cloud.currentSyncPayload()).state.events as SchedEvent[];
  assert.equal(duplicateCloudEvents.filter((candidate) => candidate.id === "same-id").length, 1, "cloud serialization should collapse accidental same-id occurrence records");
  assert.equal(duplicateCloudEvents[0]?.recurrence, "weekly", "same-id repair should retain the canonical recurring record");
  assert.equal(duplicateCloudEvents[0]?.tasks?.[0]?.text, "Bring goggles", "same-id repair should retain useful data from the duplicate record");
}

const scenarios: Array<[string, () => void]> = [
  ["ordinary CRUD", testOrdinaryCrud],
  ["weekly edit/cancel/complete scopes", testWeeklyEditCancelAndCompleteScopes],
  ["weekly delete scopes", testWeeklyDeleteScopes],
  ["grouped meeting scope", testGroupedMeetingScope],
  ["mixed recurring bulk edit", testMixedRecurringBulkEdit],
  ["drag and move paths", testDragMovePaths],
  ["reload/cloud/detached duplicate invariants", testDetachedReloadCloudAndDuplicateInvariants],
];

for (const [, run] of scenarios) run();

console.log(`event recurrence UI self-test passed (${scenarios.length} deterministic scenarios)`);
