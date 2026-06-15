import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { SchedEvent } from "../src/lib/types";
import type { DeviceEvent } from "../src/lib/deviceCalendar";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");
const { runCalendarSync, __setCalendarSyncDeviceForTests } = await import("../src/lib/calendarSync");
const { expandEvents } = await import("../src/lib/date");

type MutableDeviceEvent = DeviceEvent & { startMs?: number; endMs?: number };

const today = dayjs().add(2, "day").format("YYYY-MM-DD");
const nextWeek = dayjs(today).add(7, "day").format("YYYY-MM-DD");

function resetStore(events: SchedEvent[] = []) {
  storage.clear();
  useStore.setState({
    events,
    links: [],
    pendingCalMatches: [],
    dismissedMatchKeys: [],
    tier: "pro",
    calendarSync: { enabled: true, auto: true, lastSync: null },
  });
}

function makeDevice(events: MutableDeviceEvent[]) {
  let seq = 1;
  const calls = {
    created: [] as any[],
    modified: [] as any[],
    deleted: [] as any[],
  };
  const byId = () => new Map(events.map((event) => [event.nativeId, event]));

  __setCalendarSyncDeviceForTests({
    calendarPlatformSupported: () => true,
    hasCalendarAccess: async () => true,
    requestCalendarAccess: async () => true,
    listDeviceEvents: async () => events.map((event) => ({ ...event })),
    createDeviceEvent: async (input) => {
      const nativeId = `created-${seq++}`;
      calls.created.push({ nativeId, ...input });
      const start = dayjs(input.startMs);
      const end = dayjs(input.endMs);
      events.push({
        nativeId,
        title: input.title,
        date: start.format("YYYY-MM-DD"),
        start: input.allDay ? "00:00" : start.format("HH:mm"),
        end: input.allDay ? "23:59" : end.format("HH:mm"),
        location: input.location,
        notes: input.notes,
        allDay: input.allDay,
      });
      return nativeId;
    },
    modifyDeviceEvent: async (id, input) => {
      calls.modified.push({ id, ...input });
      const event = byId().get(id);
      if (!event) return false;
      const start = dayjs(input.startMs);
      const end = dayjs(input.endMs);
      Object.assign(event, {
        title: input.title,
        date: start.format("YYYY-MM-DD"),
        start: input.allDay ? "00:00" : start.format("HH:mm"),
        end: input.allDay ? "23:59" : end.format("HH:mm"),
        location: input.location,
        notes: input.notes,
        allDay: input.allDay,
      });
      return true;
    },
    deleteDeviceEvent: async (id, span) => {
      calls.deleted.push({ id, span });
      const idx = events.findIndex((event) => event.nativeId === id);
      if (idx === -1) return false;
      events.splice(idx, 1);
      return true;
    },
    commitCalendarChanges: async () => {},
  });

  return { events, calls };
}

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Physics Lab",
    category: "school",
    date: today,
    start: "10:00",
    end: "11:00",
    ...patch,
  };
}

function deviceKey(nativeId: string, date = today, start = "10:00") {
  return `v2:${encodeURIComponent(nativeId)}:${date}T${start}`;
}

async function sync() {
  return runCalendarSync({ force: true, reason: "manual" });
}

async function testPullIsIdempotent() {
  resetStore();
  makeDevice([{ nativeId: "dev-1", title: "Work shift", date: today, start: "09:00", end: "13:00" }]);

  const first = await sync();
  assert.equal(first?.pulled, 1, "first sync should pull one device event");
  assert.equal(useStore.getState().events.length, 1);
  assert.equal(useStore.getState().events[0].origin, "device");

  const second = await sync();
  assert.equal(second?.pulled, 0, "second sync should be idempotent");
  assert.equal(useStore.getState().events.length, 1);
}

async function testDeviceEditsMirrorIntoLinkedEvent() {
  resetStore();
  const device = makeDevice([{ nativeId: "dev-2", title: "Work shift", date: today, start: "09:00", end: "13:00" }]);
  await sync();

  Object.assign(device.events[0], { title: "Work shift updated", start: "10:00", end: "14:00", location: "Store B" });
  await sync();

  const local = useStore.getState().events[0];
  assert.equal(local.title, "Work shift updated");
  assert.equal(local.start, "10:00");
  assert.equal(local.end, "14:00");
  assert.equal(local.location, "Store B");
  assert.equal(useStore.getState().events.length, 1, "device edits should not create duplicates");
}

async function testLocalCreateUpdateDeleteRoundTrip() {
  resetStore();
  const device = makeDevice([]);
  const id = useStore.getState().addEvent(event("local-ignored", { title: "Dentist", category: "health", start: "15:00", end: "16:00" }));

  await sync();
  let local = useStore.getState().events.find((item) => item.id === id);
  assert.ok(local?.extId, "created local event should adopt a device sync key");
  assert.equal(device.events.length, 1, "local event should create one device event");

  useStore.getState().updateEvent(id, { location: "Room 4", notes: "Bring card" });
  local = useStore.getState().events.find((item) => item.id === id);
  assert.equal(local?.deviceDirty, true, "location/notes edits should mark synced event dirty");

  await sync();
  assert.equal(device.calls.modified.length, 1, "dirty linked event should modify the native event");
  assert.equal(device.events[0].location, "Room 4");
  assert.match(device.events[0].notes || "", /Bring card/);
  assert.equal(useStore.getState().events.find((item) => item.id === id)?.deviceDirty, false);

  useStore.getState().deleteEvent(id);
  assert.equal(useStore.getState().events.find((item) => item.id === id)?.deviceDeletePending, true);
  await sync();
  assert.equal(device.calls.deleted.length, 1, "delete tombstone should delete the native event");
  assert.equal(useStore.getState().events.some((item) => item.id === id), false, "delete tombstone should be removed after native delete");
}

async function testAllDayCoercionAndAdoption() {
  resetStore();
  makeDevice([{ nativeId: "dev-3", title: "Conference", date: today, start: "00:00", end: "23:59", allDay: false }]);
  await sync();
  assert.equal(useStore.getState().events[0].allDay, true, "00:00-23:59 device items should become all-day");

  resetStore([event("mine", { title: "Physics Lab", start: "10:00", end: "11:00" })]);
  makeDevice([{ nativeId: "dev-4", title: "Physics Lab", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const events = useStore.getState().events;
  assert.equal(events.length, 1, "matching unlinked local event should be adopted, not duplicated");
  assert.ok(events[0].extId, "adopted local event should receive device key");
}

async function testAmbiguousCalendarMatchesAreSurfaced() {
  resetStore([event("mine", { title: "Office Hours", start: "14:00", end: "15:00" })]);
  makeDevice([{ nativeId: "dev-5", title: "Office Hours", date: today, start: "16:00", end: "17:00" }]);
  await sync();
  assert.equal(useStore.getState().events.length, 2, "ambiguous same-title time change should keep both until user chooses");
  assert.equal(useStore.getState().pendingCalMatches.length, 1, "ambiguous same-title time change should surface a merge prompt");
}

async function testRecurringPushesOccurrences() {
  resetStore([event("series", { title: "Chem Lecture", recurrence: "weekly", recurrenceEnd: nextWeek })]);
  const device = makeDevice([]);
  await sync();
  const local = useStore.getState().events.find((item) => item.id === "series");
  assert.equal(device.events.length, 2, "finite weekly series should create each in-window occurrence");
  assert.ok(local?.deviceSyncIds?.[today], "first occurrence should get a sync key");
  assert.ok(local?.deviceSyncIds?.[nextWeek], "second occurrence should get a sync key");
}

async function testRecurringExpansionDoesNotInventPastOccurrences() {
  const anchor = nextWeek;
  const end = dayjs(anchor).add(14, "day").format("YYYY-MM-DD");
  const occurrences = expandEvents(
    [event("future-series", { date: anchor, recurrence: "weekly", recurrenceEnd: end })],
    dayjs(today),
    dayjs(end),
  );

  assert.deepEqual(
    occurrences.map((item) => item.date),
    [anchor, dayjs(anchor).add(7, "day").format("YYYY-MM-DD"), end],
    "recurring expansion should start at the series anchor, never before it",
  );
}

async function testReminderDoesNotCreateDeviceEvent() {
  resetStore([event("reminder", { title: "Take meds", reminder: true, start: "09:00", end: "09:00" })]);
  const device = makeDevice([]);

  await sync();

  assert.equal(device.calls.created.length, 0, "local reminders should not create OS calendar blocks");
  assert.equal(useStore.getState().events[0].extId, undefined, "local reminders should remain unlinked from OS calendar");
}

async function testReminderConversionDeletesNativeLink() {
  resetStore([event("linked-reminder", { title: "Call pharmacy", extId: deviceKey("dev-8"), start: "12:00", end: "12:30" })]);
  const device = makeDevice([{ nativeId: "dev-8", title: "Call pharmacy", date: today, start: "12:00", end: "12:30" }]);

  useStore.getState().updateEvent("linked-reminder", { reminder: true, end: "12:00" });
  assert.equal(useStore.getState().events[0].deviceDirty, true, "converting a synced block to a reminder should mark native cleanup dirty");

  await sync();

  const local = useStore.getState().events[0];
  assert.equal(device.calls.deleted.length, 1, "converting to reminder should delete the old native calendar block");
  assert.equal(device.events.length, 0);
  assert.equal(local.extId, undefined);
  assert.equal(local.deviceDirty, false);
}

async function testDeviceReadFailureDoesNotDeleteMirrors() {
  resetStore([event("mirror", { title: "Native only", origin: "device", extId: deviceKey("missing-native") })]);
  __setCalendarSyncDeviceForTests({
    calendarPlatformSupported: () => true,
    hasCalendarAccess: async () => true,
    requestCalendarAccess: async () => true,
    listDeviceEvents: async () => null,
  });

  const result = await sync();
  assert.equal(result, null, "failed native read should abort sync");
  assert.equal(useStore.getState().events.length, 1, "failed native read must not delete existing mirrors");
}

async function testApplyChangesMarksLinkedEventsDirty() {
  resetStore([event("linked", { extId: deviceKey("dev-6") })]);
  const device = makeDevice([{ nativeId: "dev-6", title: "Physics Lab", date: today, start: "10:00", end: "11:00" }]);

  useStore.getState().applyChanges([{ type: "edit", id: "linked", patch: { title: "Physics Lab moved", location: "Room 7" } }], "AI edit");
  assert.equal(useStore.getState().events[0].deviceDirty, true, "assistant edits to linked events should mark deviceDirty");

  await sync();
  assert.equal(device.calls.modified.length, 1);
  assert.equal(device.events[0].title, "Physics Lab moved");
  assert.equal(device.events[0].location, "Room 7");
}

async function testUndoSyncedAiAddDeletesNative() {
  resetStore();
  const device = makeDevice([]);
  const change = useStore.getState().applyChanges([{ type: "add", event: event("ignored", { title: "AI Added", start: "13:00", end: "14:00" }) }], "AI add");

  await sync();
  assert.equal(device.events.length, 1, "AI add should push to native calendar");
  useStore.getState().undoChangeSet(change.id);
  assert.equal(useStore.getState().events[0]?.deviceDeletePending, true, "undo of synced add should tombstone native delete");

  await sync();
  assert.equal(device.calls.deleted.length, 1);
  assert.equal(useStore.getState().events.length, 0);
}

async function testUndoSyncedAiEditRevertsNative() {
  resetStore([event("linked", { title: "Original", extId: deviceKey("dev-7") })]);
  const device = makeDevice([{ nativeId: "dev-7", title: "Original", date: today, start: "10:00", end: "11:00" }]);
  const change = useStore.getState().applyChanges([{ type: "edit", id: "linked", patch: { title: "Changed" } }], "AI edit");

  await sync();
  assert.equal(device.events[0].title, "Changed");
  useStore.getState().undoChangeSet(change.id);
  assert.equal(useStore.getState().events[0].deviceDirty, true, "undo of linked edit should mark restored event dirty");

  await sync();
  assert.equal(device.events[0].title, "Original");
}

// ── Regression tests for the editor↔sync round-trip (these scenarios were silently broken
// by a file revert; locking them here so a future merge/restore fails the suite instead).

async function testEditorAllDayConversionPersists() {
  resetStore();
  // short (≤3h) event so the all-day-companion suppression path is exercised too
  const device = makeDevice([{ nativeId: "dev-allday", title: "Standup", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const id = useStore.getState().events[0].id;
  assert.equal(useStore.getState().events[0].origin, "device");

  // The editor saves the FULL event object on save; it must send deviceDirty:undefined (not the
  // stored false) so the store recomputes dirtiness — otherwise the next pull reverts the edit.
  const stored = useStore.getState().events.find((e) => e.id === id)!;
  const { id: _omit, ...rest } = stored;
  useStore.getState().updateEvent(id, { ...rest, allDay: true, start: "00:00", end: "23:59", deviceDirty: undefined });
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.deviceDirty, true, "all-day conversion must mark the synced event dirty (else it reverts)");

  await sync();
  const afterPush = useStore.getState().events.find((e) => e.id === id);
  assert.ok(afterPush, "the converted event must not be deleted by all-day-companion suppression");
  assert.equal(afterPush?.allDay, true, "local event stays all-day after the push");
  assert.equal(device.events[0].allDay, true, "the all-day change is pushed out to the device");

  await sync();
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.allDay, true, "all-day must NOT revert on the next sync");
  assert.equal(useStore.getState().events.length, 1, "no duplicate created during the conversion");
}

async function testExplicitDeviceDirtyFalseStaysClean() {
  // Locks the store contract the editor fix relies on: a patch carrying deviceDirty:false
  // suppresses dirtiness — which is exactly the bug when the editor leaks the stored false.
  resetStore();
  makeDevice([{ nativeId: "dev-x", title: "Sync me", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const id = useStore.getState().events[0].id;
  useStore.getState().updateEvent(id, { title: "Renamed", deviceDirty: false });
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.deviceDirty, false, "explicit deviceDirty:false keeps the event clean (documents why the editor must send undefined)");
}

async function testPriorityTagsCarryToDeviceWithoutFooterLeak() {
  resetStore();
  const device = makeDevice([{ nativeId: "dev-pri", title: "Interview", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const id = useStore.getState().events[0].id;

  useStore.getState().updateEvent(id, { priority: "urgent", tags: ["work"] });
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.deviceDirty, true, "priority/tags edits mark the synced event dirty");

  await sync();
  assert.match(device.events[0].notes || "", /Urgent/, "priority carries into the device description");
  assert.match(device.events[0].notes || "", /work/, "tags carry into the device description");

  await sync();
  const local = useStore.getState().events.find((e) => e.id === id);
  assert.doesNotMatch(local?.notes || "", /Fasti/, "the device-only footer must NOT round-trip back into the app's notes");
}

async function testRecurringDeviceEditNotReverted() {
  resetStore();
  makeDevice([
    { nativeId: "rec-1", title: "Chem Lecture", date: today, start: "10:00", end: "11:00" },
    { nativeId: "rec-1", title: "Chem Lecture", date: nextWeek, start: "10:00", end: "11:00" },
  ]);
  await sync();
  const series = useStore.getState().events.find((e) => e.recurrence && e.recurrence !== "none");
  assert.ok(series, "two same-id weekly device occurrences collapse into one recurring local event");
  const id = series!.id;

  const stored = useStore.getState().events.find((e) => e.id === id)!;
  const { id: _omit, ...rest } = stored;
  useStore.getState().updateEvent(id, { ...rest, title: "Chem Lecture (moved)", deviceDirty: undefined });
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.deviceDirty, true, "editing a recurring device event marks it dirty");

  await sync();
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.title, "Chem Lecture (moved)", "recurring device-event edit must NOT be reverted by the series pull");

  await sync();
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.title, "Chem Lecture (moved)", "stays put on subsequent syncs");
}

try {
  await testPullIsIdempotent();
  await testDeviceEditsMirrorIntoLinkedEvent();
  await testLocalCreateUpdateDeleteRoundTrip();
  await testAllDayCoercionAndAdoption();
  await testAmbiguousCalendarMatchesAreSurfaced();
  await testRecurringPushesOccurrences();
  await testRecurringExpansionDoesNotInventPastOccurrences();
  await testReminderDoesNotCreateDeviceEvent();
  await testReminderConversionDeletesNativeLink();
  await testDeviceReadFailureDoesNotDeleteMirrors();
  await testApplyChangesMarksLinkedEventsDirty();
  await testUndoSyncedAiAddDeletesNative();
  await testUndoSyncedAiEditRevertsNative();
  await testEditorAllDayConversionPersists();
  await testExplicitDeviceDirtyFalseStaysClean();
  await testPriorityTagsCarryToDeviceWithoutFooterLeak();
  await testRecurringDeviceEditNotReverted();
  __setCalendarSyncDeviceForTests();
  console.log("calendar sync self-test passed");
} catch (err) {
  __setCalendarSyncDeviceForTests();
  throw err;
}
