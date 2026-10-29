import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { SchedEvent, SharedSchedEvent } from "../src/lib/types";
import type { DeviceEvent } from "../src/lib/deviceCalendar";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore, selectVisibleEvents } = await import("../src/lib/store");
const { __cloudSyncInternalsForTests: combinationCloud } = await import("../src/lib/cloudSync");
const { runCalendarSync, mirrorEventToDevice, enableFullCalendarSync, countPushableEvents, calendarSyncNudgeEligible, CAL_NUDGE_GAP_MS, __setCalendarSyncDeviceForTests, calendarSyncWorkSignature, timeBounds } = await import("../src/lib/calendarSync");
const { expandEvents } = await import("../src/lib/date");
const { mergeDuplicateEventPair, isDuplicateLikeEvent, isCrossDeviceCalendarTwin } = await import("../src/lib/eventIdentity");

type MutableDeviceEvent = DeviceEvent & { startMs?: number; endMs?: number };
type DeviceHooks = {
  failRead?: (read: number) => boolean;
  beforeCreate?: () => void | Promise<void>;
  beforeModify?: () => void | Promise<void>;
  beforeDelete?: () => void | Promise<void>;
};

const today = dayjs().add(2, "day").format("YYYY-MM-DD");
const nextWeek = dayjs(today).add(7, "day").format("YYYY-MM-DD");
const twoWeeks = dayjs(today).add(14, "day").format("YYYY-MM-DD");

// The basic example checks the next-day wall-clock end; its elapsed duration
// can be five hours on a fall-back transition, which is covered separately.
const overnight = timeBounds({ date: today, start: "22:00", end: "02:00", allDay: false });
const overnightTomorrow = dayjs(today).add(1, "day").format("YYYY-MM-DD");
assert.equal(overnight.endMs, dayjs(`${overnightTomorrow}T02:00`).valueOf(), "overnight events preserve their next-day wall-clock end across DST");
const missingEnd = timeBounds({ date: today, start: "14:00", end: undefined, allDay: false });
assert.equal(missingEnd.endMs - missingEnd.startMs, 60 * 60 * 1000, "events without an end keep the one-hour safety fallback");

// Run under Toronto, Paris and Auckland to exercise both hemispheres' DST
// transitions. Calendar end times are wall-clock times, not fixed 24-hour offsets.
for (const date of ["2026-03-07", "2026-10-31", "2026-03-28", "2026-10-24", "2026-04-04", "2026-09-26"]) {
  const tomorrow = dayjs(date).add(1, "day").format("YYYY-MM-DD");
  const bounds = timeBounds({ date, start: "22:00", end: "04:00", allDay: false });
  assert.equal(bounds.endMs, dayjs(`${tomorrow}T04:00`).valueOf(), `overnight end stays at 04:00 across DST: ${date}`);
  const allDayBounds = timeBounds({ date: tomorrow, start: "00:00", end: "23:59", allDay: true });
  assert.equal(allDayBounds.endMs, dayjs(tomorrow).add(1, "day").startOf("day").valueOf(), "all-day end is exclusive local midnight");
}

function resetStore(events: SchedEvent[] = []) {
  storage.clear();
  useStore.setState({
    events,
    eventCombinations: [],
    sharedEvents: {},
    shareView: { hiddenShareIds: [], hiddenEventIds: [], hiddenOwnerUids: [], categories: [] },
    links: [],
    pendingCalMatches: [],
    calendarMatchUndo: undefined,
    dismissedMatchKeys: [],
    tier: "pro",
    calendarSync: { enabled: true, auto: true, lastSync: null },
  });
}

function makeDevice(events: MutableDeviceEvent[], hooks: DeviceHooks = {}) {
  let seq = 1;
  let read = 0;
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
    listDeviceEvents: async (fromMs, toMs) => hooks.failRead?.(++read) ? null : events
      .filter((event) => {
        const startMs = dayjs(`${event.date}T${event.start}`).valueOf();
        return startMs >= fromMs && startMs <= toMs;
      })
      .map((event) => ({ ...event })),
    createDeviceEvent: async (input) => {
      await hooks.beforeCreate?.();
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
        color: input.color,
        modifiedAt: Date.now(),
      });
      return nativeId;
    },
    modifyDeviceEvent: async (id, input) => {
      await hooks.beforeModify?.();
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
        color: input.color,
        modifiedAt: Date.now(),
      });
      return true;
    },
    deleteDeviceEvent: async (id, span) => {
      await hooks.beforeDelete?.();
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

function sharedEvent(id: string, patch: Partial<SharedSchedEvent> = {}): SharedSchedEvent {
  return {
    ...event(id, { title: "Shared dinner", category: "social" }),
    shareId: "share-device-managed",
    shareOwnerUid: "owner-user",
    shareOwnerName: "Owner Name",
    shareOwnerHandle: "owner",
    ...patch,
  };
}

function deviceKey(nativeId: string, date = today, start = "10:00") {
  return `v2:${encodeURIComponent(nativeId)}:${date}T${start}`;
}

function oldDeviceBaseline(e: Partial<SchedEvent> = {}) {
  return JSON.stringify([
    (e.title || "Physics Lab").trim(),
    e.date || today,
    e.start || "10:00",
    e.end || "11:00",
    !!e.allDay,
    !!e.reminder,
    !!e.cancelled,
    (e.location || "").trim(),
    e.notes || "",
    e.recurrence || "none",
    e.recurrenceStepDays || 0,
    e.recurrenceEnd || "",
    [...(e.exDates || [])].sort(),
  ]);
}

async function sync() {
  return runCalendarSync({ force: true, reason: "manual" });
}

async function testCombinationRetainsBothSourcesAndNativeIdentity() {
  const original = event("fasti-source", { title: "ENGR 233 LEC / Vectors", courseId: "course-233", notes: "Syllabus details" });
  const native = event("apple-source", { title: "ENGR 233 LEC", origin: "device", extId: deviceKey("apple-old"), notes: "Apple details" });
  resetStore([original, native]);
  useStore.getState().combineEvents([original, native]);
  assert.equal(useStore.getState().events.length, 2, "combination retains both original source records");
  assert.deepEqual(useStore.getState().events.map((item) => item.id), [original.id, native.id], "no new event ID is manufactured");
  assert.deepEqual(useStore.getState().events.map((item) => item.title), [original.title, native.title], "source titles are not concatenated in storage");
  const visible = () => expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(today));
  assert.equal(visible().length, 1);
  assert.equal(visible()[0].combinedSources?.length, 2);
  for (const nativeId of ["apple-old", "ipad-new", "iphone-return"]) {
    storage.delete("fasti-calendar-roundtrip-v1");
    const device = makeDevice([{ nativeId, title: native.title, date: today, start: "10:00", end: "11:00" }]);
    await sync();
    await sync();
    assert.equal(useStore.getState().events.length, 2, "sync must retain combined originals");
    assert.equal(visible().length, 1, "source changes cannot recreate a visible duplicate");
    assert.equal(device.calls.created.length, 0);
    assert.equal(device.calls.deleted.length, 0, "combining never deletes an Apple event");
    assert.equal(useStore.getState().pendingCalMatches.length, 0, "known combination is recognized automatically");
  }
  const payload = combinationCloud.currentSyncPayload();
  const parsed = combinationCloud.parsePayload(payload);
  assert.equal((parsed.state.events as SchedEvent[]).length, 2, "explicitly retained native source survives account synchronization");
  assert.equal((parsed.state.eventCombinations as unknown[]).length, 1);
  assert.ok(!(parsed.state.events as SchedEvent[]).some((item) => item.extId), "native identifiers stay device-local");
  const groupIds = useStore.getState().eventCombinations.map((group) => group.id);
  useStore.getState().separateEvents(groupIds);
  assert.equal(visible().length, 2);
  useStore.getState().dedupeContentEvents();
  assert.equal(useStore.getState().events.length, 2, "separation cannot lose sources to hydration");
}

function testCombinationRespectsRecurrenceAndSharedOwnership() {
  const a = event("owned-weekly", { recurrence: "weekly", recurrenceEnd: nextWeek, exDates: [nextWeek] });
  const b = sharedEvent("shared-weekly", { recurrence: "weekly", recurrenceEnd: nextWeek, start: "10:15" });
  resetStore([a]);
  useStore.getState().setSharedEvents([b]);
  const beforeShared = JSON.stringify(useStore.getState().sharedEvents);
  useStore.getState().combineEvents([a, b], true);
  const rows = expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(nextWeek));
  assert.equal(rows.length, 2, "excluded recurring dates do not remove another source's occurrence");
  assert.equal(rows[0].combinedSources?.length, 2);
  assert.equal(rows[1].id, b.id);
  assert.equal(JSON.stringify(useStore.getState().sharedEvents), beforeShared, "combining cannot change shared-owner content or links");
  useStore.getState().toggleShareHidden("share", b.shareId, true);
  assert.equal(expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(today))[0].combinedSources, undefined, "hidden shared sources cannot leak through a combination");
}

async function testMarkedCombinationRebindsRetainedAliases() {
  const a = event("marked-source", { title: "ENGR 233 LEC / Vectors", extId: deviceKey("old-native") });
  const b = event("retained-source", { title: "ENGR 233 LEC", origin: "device", extId: deviceKey("old-native") });
  resetStore([a, b]);
  useStore.getState().combineEvents([a, b]);
  const device = makeDevice([{ nativeId: "new-native", title: "Renamed in Apple", date: today, start: "10:00", end: "11:00", notes: "— Fasti —\nFasti event ID: marked-source" }]);
  await sync();
  await sync();
  assert.equal(useStore.getState().events.length, 2, "marker re-ID cannot orphan a retained alias after a rename");
  assert.ok(useStore.getState().events.every((item) => item.extId?.includes("new-native")));
  assert.equal(expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(today)).length, 1);
  assert.equal(device.calls.created.length, 0);
  assert.equal(device.calls.deleted.length, 0);
}

function testCombinationScopeAndCloudSeparation() {
  const a = event("a", { recurrence: "weekly", recurrenceEnd: nextWeek });
  const b = event("b", { recurrence: "weekly", recurrenceEnd: nextWeek });
  resetStore([a, b]);
  useStore.getState().combineEvents([a, b]);
  useStore.getState().combineEvents([b, a]);
  assert.equal(useStore.getState().eventCombinations.length, 1, "reversed selection is idempotent");
  assert.equal(expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(nextWeek)).length, 3, "default combines only the selected day");
  const combinedPayload = combinationCloud.currentSyncPayload();
  const groupId = useStore.getState().eventCombinations[0].id;
  const separatePayload = JSON.stringify({ state: { events: useStore.getState().events, eventCombinations: [] }, deleted: { eventCombinations: { [`id:${groupId}`]: Date.now() } }, version: 0 });
  const merged = combinationCloud.parsePayload(combinationCloud.mergePayloads(combinedPayload, separatePayload));
  assert.deepEqual(merged.state.eventCombinations, [], "cloud tombstones prevent a second device resurrecting separated groups");
  assert.equal((merged.state.events as SchedEvent[]).length, 2);
  resetStore();
  combinationCloud.applyPayloadUnsafe(combinedPayload);
  assert.equal(useStore.getState().events.length, 2, "fresh device restores both retained originals");
  assert.equal(useStore.getState().eventCombinations.length, 1, "fresh device restores the relationship");
  assert.equal(expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(today)).length, 1);
  useStore.getState().updateEvent(b.id, { start: "14:00", end: "15:00" });
  assert.equal(expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(today)).length, 2, "rescheduled non-overlapping originals must not invent a long combined time block");
}

function withMasterOff() {
  useStore.setState({ calendarSync: { enabled: false, auto: true, lastSync: null } });
}

async function testCombinedNativeEditsPreserveImportedDetails() {
  const a = event("syllabus-original", { title: "ENGR 233 LEC / Vectors", extId: deviceKey("same-native"), notes: "Keep syllabus details" });
  const b = event("apple-original", { title: "ENGR 233 LEC", extId: deviceKey("same-native"), origin: "device" });
  resetStore([a, b]);
  useStore.getState().combineEvents([a, b]);
  const device = makeDevice([{ nativeId: "same-native", title: "ENGR 233 LEC", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  device.events[0].end = "11:15";
  device.events[0].modifiedAt = Date.now() + 60_000;
  await sync();
  assert.equal(useStore.getState().events.find((item) => item.id === b.id)?.end, "11:15", "retained Apple source still receives native edits");
  assert.equal(useStore.getState().events.find((item) => item.id === a.id)?.notes, a.notes, "Apple edits cannot erase the separate syllabus source");
  assert.equal(expandEvents(selectVisibleEvents(useStore.getState()), dayjs(today), dayjs(today))[0].end, "11:15");
  assert.equal(device.calls.created.length, 0);
  assert.equal(device.calls.deleted.length, 0);
}

async function testCombinationKeepsDistinctNativeConnections() {
  const a = event("one", { extId: deviceKey("native-one") });
  const b = event("two", { extId: deviceKey("native-two"), start: "10:15" });
  resetStore([a, b]);
  useStore.getState().combineEvents([a, b]);
  const device = makeDevice([
    { nativeId: "native-one", title: a.title, date: today, start: a.start, end: a.end },
    { nativeId: "native-two", title: b.title, date: today, start: b.start, end: b.end },
  ]);
  await sync();
  await sync();
  assert.equal(useStore.getState().events.find((item) => item.id === a.id)?.extId, a.extId);
  assert.ok(useStore.getState().events.find((item) => item.id === b.id)?.extId?.includes("native-two"));
  assert.equal(device.calls.created.length, 0);
  assert.equal(device.calls.deleted.length, 0, "grouping must not delete distinct native appointments");
}

async function testMirrorSingleEventWithoutMasterSync() {
  resetStore([event("e1", { title: "Dentist", date: today, start: "14:00", end: "15:00" })]);
  withMasterOff();
  const dev = makeDevice([]);
  const r = await mirrorEventToDevice("e1");
  assert.equal(r?.pushed, 1, "one-shot mirror should create exactly one native event");
  assert.equal(dev.calls.created.length, 1, "exactly one device create");
  const stored = useStore.getState().events.find((e) => e.id === "e1")!;
  assert.ok(stored.extId, "event is linked (extId) after a one-shot mirror");
  assert.equal(useStore.getState().calendarSync.enabled, false, "master sync stays OFF for a one-shot mirror");
  // Idempotent: mirroring an already-linked event creates nothing more.
  const again = await mirrorEventToDevice("e1");
  assert.equal(again?.pushed, 0, "already-linked event mirrors nothing");
  assert.equal(dev.calls.created.length, 1, "no duplicate device create on repeat");
}

async function testMirrorRecurringMirrorsOnlyTappedOccurrence() {
  resetStore([event("r1", { title: "Standup", date: today, start: "09:00", end: "09:15", recurrence: "weekly" })]);
  withMasterOff();
  const dev = makeDevice([]);
  // "Just this event" on a recurring series must be a SINGLE bounded write — the tapped instance,
  // never the whole series (a daily event would otherwise mean dozens of native writes = lag).
  const r = await mirrorEventToDevice("r1", { date: nextWeek, start: "09:00", end: "09:15", allDay: false, title: "Standup" });
  assert.equal(r?.pushed, 1, "recurring one-shot writes exactly one native event");
  assert.equal(dev.calls.created.length, 1, "only one device create, not the whole series");
  const stored = useStore.getState().events.find((e) => e.id === "r1")!;
  assert.deepEqual(Object.keys(stored.deviceSyncIds || {}), [nextWeek], "only the tapped occurrence is linked");
  assert.equal(stored.extId, undefined, "a recurring event links via deviceSyncIds, not extId");
  // A different occurrence stays unlinked (would still show the 'Add' button in the UI).
  assert.ok(!stored.deviceSyncIds?.[today], "the un-mirrored occurrence remains unlinked");
  // Idempotent: mirroring the same occurrence again does nothing.
  const again = await mirrorEventToDevice("r1", { date: nextWeek, start: "09:00", end: "09:15", allDay: false, title: "Standup" });
  assert.equal(again?.pushed, 0, "re-mirroring the same occurrence is a no-op");
  assert.equal(dev.calls.created.length, 1, "no duplicate native create");
}

async function testMirrorSurvivesEventDeletedMidFlight() {
  resetStore([event("e1", { title: "Call", date: today, start: "12:00", end: "12:30" })]);
  withMasterOff();
  // The user deletes the event while the native create is in flight → we must not leave a ghost.
  const dev = makeDevice([], { beforeCreate: () => { useStore.getState().deleteEvent("e1", { localOnly: true }); } });
  const r = await mirrorEventToDevice("e1", { date: today, start: "12:00", end: "12:30", allDay: false, title: "Call" });
  assert.equal(r?.pushed, 0, "nothing is reported as pushed when the event vanished mid-flight");
  assert.equal(dev.calls.deleted.length, 1, "the orphan native event we created is cleaned up");
}

async function testMirrorPreservesConcurrentEditDuringNativeWrite() {
  resetStore([event("e1", { title: "Gym 5pm", date: today, start: "17:00", end: "18:00" })]);
  withMasterOff();
  // The user edits the event WHILE the one-shot native create is in flight (the bridge round-trip
  // is hundreds of ms). The mirror must not mark the event clean against its stale snapshot — the
  // pending edit has to survive as deviceDirty and push out on the next sync, exactly like the
  // engine's own push (sameLocalRevision / acknowledgeDeviceWrite). Regression for the race where
  // the edit was silently reverted by the following pull.
  const dev = makeDevice([], { beforeCreate: () => {
    useStore.getState().updateEvent("e1", { title: "Gym 6pm", start: "18:00", end: "19:00" });
  } });
  const r = await mirrorEventToDevice("e1", { date: today, start: "17:00", end: "18:00", allDay: false, title: "Gym 5pm" });
  assert.equal(r?.pushed, 1, "the native write still succeeds");
  assert.equal(dev.calls.created.length, 1, "exactly one native event created");
  const ev = useStore.getState().events.find((e) => e.id === "e1")!;
  assert.ok(ev.extId, "the event is linked to the device event we created");
  assert.equal(ev.title, "Gym 6pm", "the concurrent edit is NOT reverted");
  assert.equal(ev.deviceDirty, true, "the mid-flight edit stays dirty so the next sync pushes it out");
}

async function testMirrorThenDowngradeDetachesLinkWithoutDataLoss() {
  resetStore([event("e1", { title: "Dentist", date: today, start: "14:00", end: "15:00" })]);
  withMasterOff();
  useStore.getState().setCalendarSync({ nudgeCount: 2, nudgeOptOut: false });
  makeDevice([]);
  await mirrorEventToDevice("e1", { date: today, start: "14:00", end: "15:00", allDay: false, title: "Dentist" });
  assert.ok(useStore.getState().events.find((e) => e.id === "e1")?.extId, "event linked after mirror");
  // Subscription lapses → free tier. The link must be detached, sync disabled, event KEPT.
  useStore.getState().setTier("free");
  const after = useStore.getState();
  const ev = after.events.find((e) => e.id === "e1");
  assert.ok(ev, "the event itself is never deleted on downgrade");
  assert.equal(ev?.extId, undefined, "the device-calendar link is detached on downgrade");
  assert.equal(after.calendarSync.enabled, false, "sync is disabled on downgrade");
  assert.equal(after.calendarSync.nudgeCount, 2, "nudge cadence survives a downgrade (no re-nag reset)");
}

async function testPromoGrantEnablesThenExpiryDisables() {
  resetStore([event("e1", { title: "Gym", date: today, start: "18:00", end: "19:00" })]);
  useStore.setState({ tier: "free", subscription: null, promo: null, calendarSync: { enabled: false, auto: true, lastSync: null } });
  makeDevice([]);
  // No entitlement yet.
  assert.equal(await enableFullCalendarSync(), false, "cannot enable full sync while free");
  // A promo/referral grant confers Pro → sync becomes available and enables + pushes.
  useStore.getState().applyPromoGrant(7, "referral");
  assert.equal(useStore.getState().tier, "pro", "promo grant lifts tier to pro");
  assert.equal(await enableFullCalendarSync(), true, "full sync enables under a promo grant");
  assert.equal(useStore.getState().calendarSync.enabled, true, "master sync on under promo");
  // Promo expires → reconcile drops to the prior (free) tier, which disables sync + detaches links.
  useStore.setState({ promo: { until: Date.now() - 1000, priorTier: "free", kind: "referral" } });
  useStore.getState().reconcileBilling();
  assert.equal(useStore.getState().tier, "free", "expired promo falls back to free");
  assert.equal(useStore.getState().calendarSync.enabled, false, "sync disables when the grant expires");
}

function nudgePrefs(over: Record<string, unknown> = {}) {
  return { enabled: false, nudgeOptOut: false, nudgeCount: 0, nudgeLastAt: 0, ...over } as any;
}

function testNudgeEligibilityAllBranches() {
  const now = 1_000_000_000_000;
  const ctx = { supported: true, onboarded: true, pushable: 3, now };
  // The headline rule: already enabled in Settings ⇒ NEVER prompted.
  assert.equal(calendarSyncNudgeEligible({ ...ctx, prefs: nudgePrefs({ enabled: true }) }), false, "enabled ⇒ no nudge");
  // Happy path.
  assert.equal(calendarSyncNudgeEligible({ ...ctx, prefs: nudgePrefs() }), true, "fresh + eligible ⇒ nudge");
  // Every silencing condition.
  assert.equal(calendarSyncNudgeEligible({ ...ctx, prefs: nudgePrefs({ nudgeOptOut: true }) }), false, "opt-out ⇒ no nudge");
  assert.equal(calendarSyncNudgeEligible({ ...ctx, prefs: nudgePrefs({ nudgeCount: 3 }) }), false, "hit cap ⇒ no nudge");
  assert.equal(calendarSyncNudgeEligible({ ...ctx, prefs: nudgePrefs({ nudgeLastAt: now - 1000 }) }), false, "within cooldown ⇒ no nudge");
  assert.equal(calendarSyncNudgeEligible({ ...ctx, prefs: nudgePrefs({ nudgeLastAt: now - CAL_NUDGE_GAP_MS - 1 }) }), true, "past cooldown ⇒ nudge");
  assert.equal(calendarSyncNudgeEligible({ ...ctx, supported: false, prefs: nudgePrefs() }), false, "web/unsupported ⇒ no nudge");
  assert.equal(calendarSyncNudgeEligible({ ...ctx, onboarded: false, prefs: nudgePrefs() }), false, "pre-onboarding ⇒ no nudge");
  assert.equal(calendarSyncNudgeEligible({ ...ctx, pushable: 2, prefs: nudgePrefs() }), false, "nothing worth syncing ⇒ no nudge");
}

function testCountPushableExcludesDeviceAndLinked() {
  const events = [
    event("a", { title: "Mine" }),
    event("b", { title: "Device", origin: "device" }),
    event("c", { title: "Linked", extId: "v2:x:2030-01-01T10:00" }),
    event("d", { title: "Reminder", reminder: true }),
    event("e", { title: "Cancelled", cancelled: true }),
    event("f", { title: "Mine2" }),
  ];
  assert.equal(countPushableEvents(events as any), 2, "only the user's own unlinked, non-reminder, live events count");
}

async function testEnableFullCalendarSyncTurnsOnAndPushes() {
  resetStore([event("e1", { title: "Gym", date: today, start: "18:00", end: "19:00" })]);
  withMasterOff();
  const dev = makeDevice([]);
  const ok = await enableFullCalendarSync();
  assert.equal(ok, true, "enable succeeds when entitled and access is granted");
  assert.equal(useStore.getState().calendarSync.enabled, true, "master sync is now ON permanently");
  assert.ok(dev.calls.created.length >= 1, "enabling full sync pushed the unlinked event out");
}

async function testMirrorAndEnableNoopWhenNotEntitled() {
  resetStore([event("e1", { title: "Movie", date: today, start: "20:00", end: "22:00" })]);
  useStore.setState({ tier: "free", calendarSync: { enabled: false, auto: true, lastSync: null } });
  const dev = makeDevice([]);
  assert.equal(await mirrorEventToDevice("e1"), null, "free tier cannot mirror a single event");
  assert.equal(await enableFullCalendarSync(), false, "free tier cannot enable full sync");
  assert.equal(dev.calls.created.length, 0, "no device writes happen for a free-tier user");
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

async function testNewestFastiEditWinsOlderDeviceEdit() {
  resetStore();
  const device = makeDevice([{ nativeId: "writer-fasti", title: "Original", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() - 10_000 }]);
  await sync();
  const id = useStore.getState().events[0].id;

  useStore.getState().updateEvent(id, { title: "Fasti newest" });
  const localEditAt = useStore.getState().events[0].deviceLocalEditAt!;
  Object.assign(device.events[0], { title: "Calendar older", modifiedAt: localEditAt - 1 });
  await sync();

  assert.equal(useStore.getState().events[0].title, "Fasti newest", "newer Fasti edit should stay authoritative");
  assert.equal(device.events[0].title, "Fasti newest", "newer Fasti edit should overwrite the older native edit");
  assert.equal(useStore.getState().events[0].deviceDirty, false);
  assert.equal(useStore.getState().events[0].deviceLocalEditAt, undefined);
}

async function testNewestDeviceEditWinsPendingFastiEdit() {
  resetStore();
  const device = makeDevice([{ nativeId: "writer-device", title: "Original", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() - 10_000 }]);
  await sync();
  const id = useStore.getState().events[0].id;

  useStore.getState().updateEvent(id, { title: "Fasti older" });
  const localEditAt = useStore.getState().events[0].deviceLocalEditAt!;
  Object.assign(device.events[0], { title: "Calendar newest", modifiedAt: localEditAt + 1_000 });
  await sync();

  assert.equal(useStore.getState().events[0].title, "Calendar newest", "newer native edit should replace the pending Fasti edit");
  assert.equal(device.events[0].title, "Calendar newest");
  assert.equal(device.calls.modified.length, 0, "a newer device edit must not be overwritten by a push");
  assert.equal(useStore.getState().events[0].deviceDirty, false);
}

async function testDeviceDeleteBeatsPendingFastiEdit() {
  resetStore();
  const device = makeDevice([{ nativeId: "device-delete-wins", title: "Delete me", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() }]);
  await sync();
  const id = useStore.getState().events[0].id;
  useStore.getState().updateEvent(id, { title: "Pending Fasti rename" });
  device.events.splice(0);

  await sync();

  assert.equal(useStore.getState().events.some((item) => item.id === id), false, "native deletion should be terminal even against a pending Fasti edit");
  assert.equal(device.calls.created.length, 0, "a deleted native event must never be resurrected");
}

async function testDeviceMoveBeyondNormalWindowIsNotDeletion() {
  resetStore();
  const device = makeDevice([{ nativeId: "far-move", title: "Conference", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() }]);
  await sync();
  const id = useStore.getState().events[0].id;
  const farDate = dayjs(today).add(120, "day").format("YYYY-MM-DD");
  Object.assign(device.events[0], { date: farDate, modifiedAt: Date.now() + 1_000 });

  await sync();

  const local = useStore.getState().events.find((item) => item.id === id);
  assert.ok(local, "moving a native event outside the normal pull window must not look like deletion");
  assert.equal(local?.date, farDate, "targeted missing-id lookup should follow the native move");
  assert.equal(useStore.getState().events.length, 1);
}

async function testFastiDeleteBeatsNewerDeviceEdit() {
  resetStore();
  const device = makeDevice([{ nativeId: "fasti-delete-wins", title: "Delete me", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() }]);
  await sync();
  const id = useStore.getState().events[0].id;
  useStore.getState().deleteEvent(id);
  const deleteAt = useStore.getState().events[0].deviceLocalEditAt!;
  Object.assign(device.events[0], { title: "Calendar edited", modifiedAt: deleteAt + 1_000 });

  await sync();

  assert.equal(device.events.length, 0, "explicit Fasti deletion should beat a concurrent native edit");
  assert.equal(useStore.getState().events.some((item) => item.id === id), false, "Fasti delete tombstone should clear after native confirmation");
}

async function testNewerEditSurvivesInFlightModifyAcknowledgement() {
  resetStore();
  const hooks: DeviceHooks = {};
  const device = makeDevice([{ nativeId: "inflight-modify", title: "Original", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() }], hooks);
  await sync();
  const id = useStore.getState().events[0].id;
  useStore.getState().updateEvent(id, { title: "First Fasti edit" });
  hooks.beforeModify = () => {
    hooks.beforeModify = undefined;
    useStore.getState().updateEvent(id, { title: "Newer Fasti edit" });
  };

  await sync();
  let local = useStore.getState().events.find((event) => event.id === id)!;
  assert.equal(local.title, "Newer Fasti edit");
  assert.equal(local.deviceDirty, true, "an old native acknowledgement must not clear a newer local revision");
  assert.equal(device.events[0].title, "First Fasti edit", "the first native write may finish, but remains only the acknowledged baseline");

  await sync();
  local = useStore.getState().events.find((event) => event.id === id)!;
  assert.equal(device.events[0].title, "Newer Fasti edit", "the queued newer revision should flush next");
  assert.equal(local.deviceDirty, false);
}

async function testNewerEditSurvivesInFlightCreateAcknowledgement() {
  resetStore();
  const hooks: DeviceHooks = {};
  const device = makeDevice([], hooks);
  const id = useStore.getState().addEvent(event("create-race", { title: "Create old" }));
  hooks.beforeCreate = () => {
    hooks.beforeCreate = undefined;
    useStore.getState().updateEvent(id, { title: "Create newest" });
  };

  await sync();
  let local = useStore.getState().events.find((event) => event.id === id)!;
  assert.equal(local.title, "Create newest");
  assert.equal(local.deviceDirty, true, "editing during native creation should queue a follow-up write");
  assert.equal(device.events[0].title, "Create old");

  await sync();
  local = useStore.getState().events.find((event) => event.id === id)!;
  assert.equal(device.events[0].title, "Create newest");
  assert.equal(local.deviceDirty, false);
}

async function testDeleteDuringInFlightCreateCleansNativeOrphan() {
  resetStore();
  const hooks: DeviceHooks = {};
  const device = makeDevice([], hooks);
  const id = useStore.getState().addEvent(event("create-delete-race", { title: "Never keep" }));
  hooks.beforeCreate = () => {
    hooks.beforeCreate = undefined;
    useStore.getState().deleteEvent(id);
  };

  await sync();

  assert.equal(useStore.getState().events.some((event) => event.id === id), false);
  assert.equal(device.events.length, 0, "deleting during native creation must clean the newly-created orphan");
  assert.equal(device.calls.deleted.length, 1);
}

async function testRestoreDuringInFlightDeleteRecreatesEvent() {
  resetStore();
  const hooks: DeviceHooks = {};
  const device = makeDevice([{ nativeId: "restore-delete-race", title: "Keep me", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() }], hooks);
  await sync();
  const id = useStore.getState().events[0].id;
  useStore.getState().deleteEvent(id);
  hooks.beforeDelete = () => {
    hooks.beforeDelete = undefined;
    useStore.getState().updateEvent(id, {
      title: "Restored newest",
      cancelled: false,
      deviceDeletePending: false,
    });
  };

  await sync();
  let local = useStore.getState().events.find((event) => event.id === id)!;
  assert.ok(local, "restoring during native deletion should preserve the newer local intent");
  assert.equal(local.deviceDirty, true);
  assert.equal(device.events.length, 0);

  await sync();
  local = useStore.getState().events.find((event) => event.id === id)!;
  assert.equal(device.events.length, 1, "the restored event should be recreated after deletion confirms");
  assert.equal(device.events[0].title, "Restored newest");
  assert.equal(local.deviceDirty, false);
}

async function testDeviceDeleteRemovesLinkedLocalEvent() {
  resetStore([event("linked-local", { title: "Dentist", extId: deviceKey("native-deleted") })]);
  makeDevice([]);

  await sync();

  assert.equal(useStore.getState().events.some((item) => item.id === "linked-local"), false, "deleting a linked native event should remove the local linked event too");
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

async function testAllDayPushUsesExclusiveNativeEnd() {
  resetStore([event("local-allday", { title: "Conference", allDay: true, start: "00:00", end: "23:59" })]);
  const device = makeDevice([]);

  await sync();

  assert.equal(device.calls.created.length, 1, "all-day local event should create one native event");
  assert.equal(device.calls.created[0].startMs, dayjs(today).startOf("day").valueOf());
  assert.equal(device.calls.created[0].endMs, dayjs(today).add(1, "day").startOf("day").valueOf(), "native all-day writes should use the exclusive next-midnight end");
}

async function testNearIdenticalCalendarTwinsNormalizeAutomatically() {
  resetStore([event("mine", { title: "ENGR 233 TUT", start: "08:30", end: "10:00" })]);
  const device = makeDevice([{ nativeId: "dev-near-twin", title: "ENGR 233 TUT", date: today, start: "08:45", end: "10:00" }]);
  await sync();
  assert.equal(useStore.getState().events.length, 1, "near-identical calendar twins should collapse to one canonical event");
  assert.equal(useStore.getState().pendingCalMatches.length, 0, "near-identical calendar twins should not open a review prompt");
  assert.equal(useStore.getState().events[0].start, "08:30", "automatic normalization should preserve the canonical Fasti time");
  assert.ok(useStore.getState().events[0].extId, "automatic normalization should adopt the device link");
  assert.equal(device.events.length, 1, "normalization should leave one native event");
}

async function testMateriallyDifferentCalendarMatchesAreSurfaced() {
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

async function testCalendarUnitRecurrenceKeepsAnchorDay() {
  const monthly = expandEvents(
    [event("month-end-series", { date: "2026-01-31", recurrence: "monthly", recurrenceEnd: "2026-05-31" })],
    dayjs("2026-01-01"),
    dayjs("2026-05-31"),
  );
  assert.deepEqual(
    monthly.map((item) => item.date),
    ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"],
    "monthly recurrence should stay anchored to the original day instead of drifting after short months",
  );

  const yearly = expandEvents(
    [event("leap-day-series", { date: "2024-02-29", recurrence: "yearly", recurrenceEnd: "2028-02-29" })],
    dayjs("2024-01-01"),
    dayjs("2028-03-01"),
  );
  assert.deepEqual(
    yearly.map((item) => item.date),
    ["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"],
    "yearly recurrence should return to Feb 29 on leap years instead of drifting permanently to Feb 28",
  );
}

async function testRecurringExDateDeletesUniqueNativeOccurrence() {
  resetStore([event("series-exdate", {
    title: "Chem Lecture",
    recurrence: "weekly",
    recurrenceEnd: nextWeek,
    deviceSyncIds: {
      [today]: deviceKey("native-today"),
      [nextWeek]: deviceKey("native-next", nextWeek),
    },
  })]);
  const device = makeDevice([
    { nativeId: "native-today", title: "Chem Lecture", date: today, start: "10:00", end: "11:00" },
    { nativeId: "native-next", title: "Chem Lecture", date: nextWeek, start: "10:00", end: "11:00" },
  ]);

  useStore.getState().updateEvent("series-exdate", { exDates: [today] });
  await sync();

  const local = useStore.getState().events.find((item) => item.id === "series-exdate")!;
  assert.equal(device.calls.deleted.length, 1, "excluding a uniquely linked occurrence should delete that native occurrence");
  assert.deepEqual(device.calls.deleted[0], { id: "native-today", span: "this" });
  assert.equal(device.events.some((item) => item.nativeId === "native-today"), false);
  assert.equal(local.deviceSyncIds?.[today], undefined, "excluded occurrence link should be removed after native cleanup");
  assert.ok(local.deviceSyncIds?.[nextWeek], "remaining occurrence link should be preserved");
  assert.deepEqual(expandEvents([local], dayjs(today), dayjs(nextWeek)).map((item) => item.date), [nextWeek]);

  await sync();
  assert.equal(device.calls.deleted.length, 1, "excluded occurrence cleanup should be idempotent");
  assert.equal(useStore.getState().events.length, 1, "excluded native occurrence should not pull back as a duplicate");
}

async function testRecurringExDateDoesNotResurrectSharedNativeSeries() {
  resetStore([event("shared-series", {
    title: "Bio Seminar",
    recurrence: "weekly",
    recurrenceEnd: nextWeek,
    deviceSyncIds: {
      [today]: deviceKey("shared-native"),
      [nextWeek]: deviceKey("shared-native", nextWeek),
    },
  })]);
  const device = makeDevice([
    { nativeId: "shared-native", title: "Bio Seminar", date: today, start: "10:00", end: "11:00" },
    { nativeId: "shared-native", title: "Bio Seminar", date: nextWeek, start: "10:00", end: "11:00" },
  ]);

  useStore.getState().updateEvent("shared-series", { exDates: [today] });
  await sync();

  let local = useStore.getState().events.find((item) => item.id === "shared-series")!;
  assert.equal(device.calls.deleted.length, 0, "shared native ids should not be deleted as a single occurrence");
  assert.equal(device.events.length, 2, "unsafe native occurrence cleanup should leave the native series untouched");
  assert.equal(useStore.getState().events.length, 1, "excluded shared-native occurrence should not reappear as a separate mirror");
  assert.deepEqual(expandEvents([local], dayjs(today), dayjs(nextWeek)).map((item) => item.date), [nextWeek]);

  await sync();
  local = useStore.getState().events.find((item) => item.id === "shared-series")!;
  assert.equal(useStore.getState().events.length, 1, "future pulls should continue to respect the local exDate");
  assert.deepEqual(expandEvents([local], dayjs(today), dayjs(nextWeek)).map((item) => item.date), [nextWeek]);
}

async function testDeviceDeleteAddsExDateForLinkedRecurringOccurrence() {
  resetStore([event("remote-missing-occurrence", {
    title: "Studio",
    recurrence: "weekly",
    recurrenceEnd: twoWeeks,
    deviceSyncIds: {
      [today]: deviceKey("shared-native", today),
      [nextWeek]: deviceKey("shared-native", nextWeek),
      [twoWeeks]: deviceKey("shared-native", twoWeeks),
    },
  })]);
  const device = makeDevice([
    { nativeId: "shared-native", title: "Studio", date: today, start: "10:00", end: "11:00" },
    { nativeId: "shared-native", title: "Studio", date: twoWeeks, start: "10:00", end: "11:00" },
  ]);

  await sync();

  const local = useStore.getState().events.find((item) => item.id === "remote-missing-occurrence")!;
  assert.ok(local, "series should remain when only one native occurrence was deleted");
  assert.equal(local.recurrence, "weekly", "a missing weekly occurrence must not coarsen the series into biweekly");
  assert.deepEqual(local.exDates, [nextWeek], "missing linked native occurrence should become a local exDate");
  assert.equal(local.deviceSyncIds?.[nextWeek], undefined, "missing occurrence link should be cleared");
  assert.ok(local.deviceSyncIds?.[today], "remaining first occurrence link should stay");
  assert.ok(local.deviceSyncIds?.[twoWeeks], "remaining future occurrence link should stay");
  assert.deepEqual(expandEvents([local], dayjs(today), dayjs(twoWeeks)).map((item) => item.date), [today, twoWeeks]);
  assert.equal(device.calls.created.length, 0, "deleted native occurrence should not be recreated");
  assert.equal(device.calls.deleted.length, 0, "already-deleted native occurrence should not be deleted again");
}

async function testReminderDoesNotCreateDeviceEvent() {
  resetStore([event("reminder", { title: "Take meds", reminder: true, start: "09:00", end: "09:00" })]);
  const device = makeDevice([]);

  await sync();

  assert.equal(device.calls.created.length, 0, "local reminders should not create OS calendar blocks");
  assert.equal(useStore.getState().events[0].extId, undefined, "local reminders should remain unlinked from OS calendar");
}

async function testReminderConversionDeletesNativeLink() {
  resetStore([event("linked-reminder", { title: "Call pharmacy", origin: "device", importLabel: "Device calendar", extId: deviceKey("dev-8"), start: "12:00", end: "12:30" })]);
  const device = makeDevice([{ nativeId: "dev-8", title: "Call pharmacy", date: today, start: "12:00", end: "12:30" }]);

  const beforeSig = calendarSyncWorkSignature(useStore.getState().events);
  useStore.getState().updateEvent("linked-reminder", { reminder: true, end: "12:00" });
  assert.equal(useStore.getState().events[0].deviceDirty, true, "converting a synced block to a reminder should mark native cleanup dirty");
  assert.notEqual(calendarSyncWorkSignature(useStore.getState().events), beforeSig, "editing a device-origin event must wake the auto-sync controller");

  await sync();

  const local = useStore.getState().events[0];
  assert.equal(device.calls.deleted.length, 1, "converting to reminder should delete the old native calendar block");
  assert.equal(device.events.length, 0);
  assert.equal(local.extId, undefined);
  assert.equal(local.deviceDirty, false);
  assert.equal(local.origin, undefined, "the surviving reminder should become a normal local item");
  assert.equal(local.importLabel, undefined, "the surviving reminder should no longer be labelled as a device mirror");

  // Simulate one stale EventKit/iCloud read after the committed deletion. The native-id
  // tombstone must keep the old block from being pulled back and recreating the conflict.
  device.events.push({ nativeId: "dev-8", title: "Call pharmacy", date: today, start: "12:00", end: "12:30" });
  await sync();
  assert.equal(useStore.getState().events.length, 1, "a stale native read must not resurrect the deleted calendar block");
  assert.equal(useStore.getState().events[0].reminder, true);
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

async function testRoomRoundTripAndClear() {
  resetStore([event("room-event", { title: "Room test", room: "H-820", location: "1455 De Maisonneuve", notes: "Bring laptop" })]);
  const device = makeDevice([]);
  await sync();
  assert.equal(device.events.length, 1);
  assert.equal(device.events[0].location, "1455 De Maisonneuve", "room must not replace native routing address");
  assert.ok(device.events[0].notes?.includes('Fasti room: "H-820"'));
  const before = calendarSyncWorkSignature(useStore.getState().events);
  useStore.getState().updateEvent("room-event", { room: "H-920" });
  assert.notEqual(calendarSyncWorkSignature(useStore.getState().events), before, "room-only changes wake sync");
  await sync();
  await sync();
  assert.equal(device.events.length, 1, "room edit never creates a new event");
  assert.ok(device.events[0].notes?.includes('Fasti room: "H-920"'));
  assert.equal(useStore.getState().events[0].notes, "Bring laptop", "room metadata stays out of personal notes");
  device.events[0].notes = device.events[0].notes!.replace('Fasti room: "H-920"', 'Fasti room: "H-930"');
  device.events[0].modifiedAt = Date.now() + 2000;
  await sync();
  assert.equal(useStore.getState().events[0].room, "H-930", "native room metadata edit flows back");
  useStore.getState().updateEvent("room-event", { room: "" });
  device.events[0].modifiedAt = 1;
  await sync();
  await sync();
  assert.equal(useStore.getState().events[0].room || "", "", "cleared room is not resurrected by resync");
  assert.ok(device.events[0].notes?.includes('Fasti room: ""'));
  assert.equal(useStore.getState().events[0].location, "1455 De Maisonneuve");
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

async function testColorCarriesToDeviceAndBackWithoutFooterLeak() {
  resetStore();
  const device = makeDevice([{ nativeId: "dev-color", title: "Interview", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const id = useStore.getState().events[0].id;

  useStore.getState().updateEvent(id, { color: "#22cc88" });
  assert.equal(useStore.getState().events.find((e) => e.id === id)?.deviceDirty, true, "color edits mark a synced event dirty");

  await sync();
  assert.equal(device.events[0].color, "#22cc88", "Fasti color carries into the device event");
  assert.match(device.events[0].notes || "", /Fasti color: #22cc88/, "Fasti color is also preserved in the device metadata footer");

  await sync();
  const local = useStore.getState().events.find((e) => e.id === id);
  assert.equal(local?.color, "#22cc88", "Fasti color round-trips back from the device");
  assert.doesNotMatch(local?.notes || "", /Fasti color/, "the color footer must NOT leak into the app's notes");
}

async function testCategoryColorCarriesToDeviceWhenExplicitColorMissing() {
  resetStore();
  const device = makeDevice([]);
  const id = useStore.getState().addEvent(event("category-color", {
    title: "Physics Lab",
    category: "school",
    color: undefined,
  }));

  await sync();

  assert.equal(device.events[0].color, "#7c5cff", "the visible Fasti category color should carry to device calendars");
  assert.equal(device.calls.created[0].calendarColor, "#7c5cff", "iOS should receive the same color for Fasti calendar-bucket routing");
  assert.match(device.events[0].notes || "", /Fasti color: #7c5cff/, "category colors should be preserved in the metadata footer too");
  assert.equal(useStore.getState().events.find((item) => item.id === id)?.deviceDirty, false);
}

async function testCategoryColorEditPushesDeviceColor() {
  resetStore([event("category-edit-color", {
    title: "Tutoring",
    category: "school",
    extId: deviceKey("category-edit-native"),
    deviceSyncBaseline: oldDeviceBaseline({ title: "Tutoring" }),
  })]);
  const device = makeDevice([{ nativeId: "category-edit-native", title: "Tutoring", date: today, start: "10:00", end: "11:00" }]);

  useStore.getState().updateEvent("category-edit-color", { category: "work" });
  await sync();

  assert.equal(device.events[0].color, "#18e0c8", "changing category should push the new visible Fasti color");
  assert.equal(device.calls.modified[0].calendarColor, "#18e0c8", "iOS calendar-bucket routing should follow category edits");
  assert.match(device.events[0].notes || "", /Fasti color: #18e0c8/);
  assert.equal(useStore.getState().events.find((item) => item.id === "category-edit-color")?.deviceDirty, false);
}

async function testFastiColorWinsOlderDeviceEcho() {
  resetStore();
  const device = makeDevice([{ nativeId: "color-fasti-wins", title: "Class", date: today, start: "10:00", end: "11:00", color: "#111111", modifiedAt: Date.now() - 10_000 }]);
  await sync();
  const id = useStore.getState().events[0].id;

  useStore.getState().updateEvent(id, { color: "#22cc88" });
  const localEditAt = useStore.getState().events[0].deviceLocalEditAt!;
  Object.assign(device.events[0], { color: "#ff0000", modifiedAt: localEditAt - 1 });

  await sync();

  assert.equal(useStore.getState().events[0].color, "#22cc88", "newer Fasti color should stay authoritative");
  assert.equal(device.events[0].color, "#22cc88", "newer Fasti color should overwrite the older native echo");
  assert.equal(useStore.getState().events[0].deviceDirty, false);
}

async function testNewestDeviceColorWinsPendingFastiColor() {
  resetStore();
  const device = makeDevice([{ nativeId: "color-device-wins", title: "Class", date: today, start: "10:00", end: "11:00", color: "#111111", modifiedAt: Date.now() - 10_000 }]);
  await sync();
  const id = useStore.getState().events[0].id;

  useStore.getState().updateEvent(id, { color: "#22cc88" });
  const localEditAt = useStore.getState().events[0].deviceLocalEditAt!;
  Object.assign(device.events[0], { color: "#ff8800", modifiedAt: localEditAt + 1_000 });

  await sync();

  assert.equal(useStore.getState().events[0].color, "#ff8800", "a newer real native color edit should replace the pending Fasti color");
  assert.equal(device.events[0].color, "#ff8800");
  assert.equal(device.calls.modified.length, 0, "a newer device color edit must not be overwritten by a push");
  assert.equal(useStore.getState().events[0].deviceDirty, false);
}

async function testDeviceColorClearWinsWhenNativeColorIsSupported() {
  resetStore();
  const device = makeDevice([{ nativeId: "color-clear", title: "Class", date: today, start: "10:00", end: "11:00", nativeColorSupported: true }]);
  await sync();
  const id = useStore.getState().events[0].id;

  useStore.getState().updateEvent(id, { color: "#22cc88" });
  await sync();
  assert.equal(useStore.getState().events[0].color, "#22cc88");
  assert.equal(device.events[0].color, "#22cc88");

  Object.assign(device.events[0], { color: undefined, nativeColorSupported: true, modifiedAt: Date.now() + 1_000 });
  await sync();

  assert.equal(useStore.getState().events[0].color, undefined, "clearing a supported native event color should clear the Fasti event color too");
  assert.equal(useStore.getState().events[0].deviceDirty, false);
}

async function testRetroactiveLocalColorPushesToExistingLinkedEvent() {
  const observedAt = Date.now() - 30_000;
  resetStore([event("retro-color", {
    title: "Physics Lab",
    extId: deviceKey("retro-native"),
    color: "#22cc88",
    deviceDirty: false,
    deviceRemoteModifiedAt: observedAt,
    deviceSyncBaseline: oldDeviceBaseline({ title: "Physics Lab" }),
  })]);
  const device = makeDevice([{
    nativeId: "retro-native",
    title: "Physics Lab",
    date: today,
    start: "10:00",
    end: "11:00",
    nativeColorSupported: true,
    modifiedAt: observedAt + 5_000,
  }]);

  await sync();

  const local = useStore.getState().events.find((item) => item.id === "retro-color")!;
  assert.equal(local.color, "#22cc88", "old linked Fasti color should not be cleared by an uncolored native event");
  assert.equal(local.deviceDirty, false, "retroactive color push should be acknowledged in the same sync pass");
  assert.equal(device.events[0].color, "#22cc88", "old linked Fasti color should push retroactively to the native event");
  assert.match(device.events[0].notes || "", /Fasti color: #22cc88/);
}

async function testRetroactiveCategoryColorPushesToExistingLinkedEvent() {
  const observedAt = Date.now() - 30_000;
  resetStore([event("retro-category-color", {
    title: "Physics Lab",
    category: "school",
    extId: deviceKey("retro-category-native"),
    deviceDirty: false,
    deviceRemoteModifiedAt: observedAt,
    deviceSyncBaseline: oldDeviceBaseline({ title: "Physics Lab" }),
  })]);
  const device = makeDevice([{
    nativeId: "retro-category-native",
    title: "Physics Lab",
    date: today,
    start: "10:00",
    end: "11:00",
    nativeColorSupported: true,
    modifiedAt: observedAt + 5_000,
  }]);

  await sync();

  const local = useStore.getState().events.find((item) => item.id === "retro-category-color")!;
  assert.equal(local.color, undefined, "retroactive category-color sync should not create a fake explicit event color");
  assert.equal(local.deviceDirty, false, "retroactive category color push should be acknowledged in the same sync pass");
  assert.equal(device.events[0].color, "#7c5cff", "old linked category color should push retroactively to the native event");
  assert.match(device.events[0].notes || "", /Fasti color: #7c5cff/);
}

async function testRetroactiveRecurringColorPushesLinkedOccurrences() {
  resetStore([event("retro-series-color", {
    title: "Chem Lecture",
    recurrence: "weekly",
    recurrenceEnd: nextWeek,
    color: "#5b8cff",
    deviceSyncIds: {
      [today]: deviceKey("retro-series-today"),
      [nextWeek]: deviceKey("retro-series-next", nextWeek),
    },
    deviceDirty: false,
    deviceRemoteModifiedAt: Date.now() - 30_000,
    deviceSyncBaseline: oldDeviceBaseline({ title: "Chem Lecture", recurrence: "weekly", recurrenceEnd: nextWeek }),
  })]);
  const device = makeDevice([
    { nativeId: "retro-series-today", title: "Chem Lecture", date: today, start: "10:00", end: "11:00", nativeColorSupported: true },
    { nativeId: "retro-series-next", title: "Chem Lecture", date: nextWeek, start: "10:00", end: "11:00", nativeColorSupported: true },
  ]);

  await sync();

  assert.deepEqual(device.events.map((item) => item.color), ["#5b8cff", "#5b8cff"], "old recurring Fasti colors should push to every linked native occurrence");
  assert.equal(useStore.getState().events.find((item) => item.id === "retro-series-color")?.deviceDirty, false);
}

async function testNewerExplicitDeviceColorBeatsRetroactiveLocalColor() {
  const observedAt = Date.now() - 30_000;
  resetStore([event("retro-device-wins", {
    title: "Physics Lab",
    extId: deviceKey("retro-device-wins-native"),
    color: "#22cc88",
    deviceDirty: false,
    deviceRemoteModifiedAt: observedAt,
    deviceSyncBaseline: oldDeviceBaseline({ title: "Physics Lab" }),
  })]);
  const device = makeDevice([{
    nativeId: "retro-device-wins-native",
    title: "Physics Lab",
    date: today,
    start: "10:00",
    end: "11:00",
    color: "#ff8800",
    nativeColorSupported: true,
    modifiedAt: observedAt + 5_000,
  }]);

  await sync();

  assert.equal(useStore.getState().events[0].color, "#ff8800", "a newer explicit device-calendar color should win over retroactive Fasti color");
  assert.equal(device.events[0].color, "#ff8800");
  assert.equal(device.calls.modified.length, 0);
}

async function testRecurringColorEditPushesLinkedOccurrences() {
  resetStore([event("linked-color-series", {
    title: "Chem Lecture",
    recurrence: "weekly",
    recurrenceEnd: nextWeek,
    deviceSyncIds: {
      [today]: deviceKey("series-color-today"),
      [nextWeek]: deviceKey("series-color-next", nextWeek),
    },
  })]);
  const device = makeDevice([
    { nativeId: "series-color-today", title: "Chem Lecture", date: today, start: "10:00", end: "11:00" },
    { nativeId: "series-color-next", title: "Chem Lecture", date: nextWeek, start: "10:00", end: "11:00" },
  ]);

  useStore.getState().updateEvent("linked-color-series", { color: "#5b8cff" });
  await sync();

  assert.deepEqual(device.events.map((item) => item.color), ["#5b8cff", "#5b8cff"], "recurring color edits should push to every linked native occurrence");
  assert.equal(useStore.getState().events.find((item) => item.id === "linked-color-series")?.deviceDirty, false);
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

async function testNewestDeviceSeriesEditWinsPendingFastiEdit() {
  resetStore();
  const device = makeDevice([
    { nativeId: "rec-writer", title: "Chem Lecture", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() - 10_000 },
    { nativeId: "rec-writer", title: "Chem Lecture", date: nextWeek, start: "10:00", end: "11:00", modifiedAt: Date.now() - 10_000 },
  ]);
  await sync();
  const series = useStore.getState().events.find((event) => event.recurrence && event.recurrence !== "none")!;
  useStore.getState().updateEvent(series.id, { title: "Fasti older" });
  const localEditAt = useStore.getState().events.find((event) => event.id === series.id)!.deviceLocalEditAt!;
  for (const occurrence of device.events) Object.assign(occurrence, { title: "Calendar newest", modifiedAt: localEditAt + 1_000 });

  await sync();

  const reconciled = useStore.getState().events.find((event) => event.id === series.id)!;
  assert.equal(reconciled.title, "Calendar newest", "newer native series edit should win as one coherent series");
  assert.equal(reconciled.deviceDirty, false);
  assert.equal(device.calls.modified.length, 0, "newer native series must not be overwritten occurrence-by-occurrence");
}

// ── Reproductions of the user's real-world reports: editing/deleting a synced event must
// update the device copy in place, never spawn a second one; a pushed event must not re-pull
// as a duplicate. These model the editor save path exactly (full object, deviceDirty undefined).
function editorSave(id: string, patch: Partial<SchedEvent>) {
  const stored = useStore.getState().events.find((e) => e.id === id)!;
  const { id: _omit, ...rest } = stored;
  useStore.getState().updateEvent(id, { ...rest, ...patch, deviceDirty: undefined });
}

async function testEditSyncedEventModifiesNotDuplicates() {
  resetStore();
  const device = makeDevice([{ nativeId: "dev-edit", title: "Lab", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const id = useStore.getState().events[0].id;
  editorSave(id, { title: "Lab renamed" });
  await sync();
  assert.equal(useStore.getState().events.length, 1, "editing a synced event must not create a second local event");
  assert.equal(device.events.length, 1, "editing must MODIFY the device event, not add a duplicate");
  assert.equal(device.events[0].title, "Lab renamed", "the device copy reflects the in-app edit");
  assert.ok(device.calls.modified.length >= 1 && device.calls.created.length === 0, "edit goes through modify, never create");
}

async function testEditTimeRelinksNoDuplicate() {
  resetStore();
  const device = makeDevice([{ nativeId: "dev-time", title: "Shift", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const id = useStore.getState().events[0].id;
  editorSave(id, { start: "14:00", end: "15:00" }); // changing the time changes the sync key
  await sync();
  assert.equal(device.events[0].start, "14:00", "device event moves to the new time");
  await sync(); // the dangerous second pass: stale key must not re-pull a duplicate
  assert.equal(useStore.getState().events.length, 1, "a time edit must not duplicate after re-link");
  assert.equal(device.events.length, 1, "still exactly one device event after a time edit");
}

async function testCreateThenResyncNoDuplicate() {
  resetStore();
  const device = makeDevice([]);
  useStore.getState().addEvent(event("mine-create", { title: "Dentist", category: "health", start: "15:00", end: "16:00" }));
  await sync(); // pushes → creates one device event
  assert.equal(device.events.length, 1, "app event creates exactly one device event");
  await sync(); // pull pass: the just-created device event must re-link, not re-import
  assert.equal(useStore.getState().events.length, 1, "a pushed event must not re-pull as a second app event");
  assert.equal(device.events.length, 1, "no duplicate device event after re-sync");
}

async function testDistinctDeviceEventsDoNotMergeOscillate() {
  // Real report: a device event whose title CONTAINS another event's title (e.g. a combined
  // "A + B due" entry) sits at the same time as the standalone "A". They are two separate native
  // calendar entries — collapsing them drops one native id, so the next pull re-adds it and the
  // dedupe merges again: a merge↔split flicker. Distinct device identities must never merge.
  resetStore();
  makeDevice([
    { nativeId: "dev-combo", title: "DUE: COEN352 ASSIGNMENT 3 + Due: PHYS204 - Assignment #11 due", date: today, start: "21:00", end: "23:59", location: "Online (eConcordia)" },
    { nativeId: "dev-single", title: "DUE: COEN352 ASSIGNMENT 3", date: today, start: "21:00", end: "23:59" },
  ]);
  await sync();
  assert.equal(useStore.getState().events.length, 2, "two distinct device events at the same time must stay separate, not merge");
  await sync();
  assert.equal(useStore.getState().events.length, 2, "they must NOT oscillate (merge then re-pull) across syncs");
  await sync();
  assert.equal(useStore.getState().events.length, 2, "stable across repeated syncs");
}

async function testCrossDeviceSyncReplacesStaleMirrorWithoutDuplicate() {
  // A previous phone left both the richer Fasti event and a device mirror carrying the old
  // native link. The new phone reports the same calendar item with a new native id and a shorter
  // title. This is the real device-switch shape: keep one canonical Fasti event and re-link it.
  const oldKey = deviceKey("old-phone-event");
  resetStore([
    event("fasti-course", {
      title: "COEN 352 LEC + Lecture: ENGR 301 - Introduction to Project Management",
      start: "08:45",
      end: "10:15",
      extId: deviceKey("old-phone-mirror"),
    }),
    event("old-device-mirror", {
      title: "COEN 352 LEC",
      start: "08:45",
      end: "10:00",
      origin: "device",
      importLabel: "Device calendar",
      extId: oldKey,
    }),
  ]);
  const device = makeDevice([{
    nativeId: "new-phone-event",
    title: "COEN 352 LEC",
    date: today,
    start: "08:45",
    end: "10:00",
  }]);

  await sync();
  const state = useStore.getState();
  assert.equal(state.events.length, 1, "switching devices must not leave a Fasti event plus a device mirror");
  assert.equal(state.events[0].id, "fasti-course", "the richer Fasti event remains canonical");
  assert.equal(state.events[0].extId, deviceKey("new-phone-event", today, "08:45"), "the current device link replaces the stale native id");
  assert.equal(state.events[0].origin, undefined, "the surviving event is owned by Fasti, not labelled as a device mirror");

  await sync();
  assert.equal(useStore.getState().events.length, 1, "the repaired identity stays stable on the next sync");
  assert.equal(useStore.getState().events[0].title, "COEN 352 LEC + Lecture: ENGR 301 - Introduction to Project Management", "unchanged Apple echo cannot replace the richer title");
  assert.equal(useStore.getState().events[0].end, "10:15", "unchanged Apple echo cannot shorten the canonical event");
  assert.equal(device.events.length, 1, "sync never creates a second native event");
}

async function testSharedCourseAdoptsLegacyAppleOccurrence() {
  resetStore([event("apple-mirror", { title: "ENGR 233 LEC", start: "13:15", end: "14:30", origin: "device", extId: deviceKey("apple-233", today, "13:15") })]);
  useStore.getState().setSharedEvents([sharedEvent("shared-233", {
    title: "ENGR 233 LEC / Lecture 1: Vectors, Dot Product", category: "school",
    date: dayjs(today).subtract(7, "day").format("YYYY-MM-DD"),
    start: "13:15", end: "14:30", recurrence: "weekly", recurrenceEnd: nextWeek,
  })]);
  const device = makeDevice([
    { nativeId: "apple-233", title: "ENGR 233 LEC", date: today, start: "13:15", end: "14:30" },
    { nativeId: "apple-next", title: "ENGR 233 LEC", date: nextWeek, start: "13:15", end: "14:30" },
  ]);
  await sync();
  assert.equal(useStore.getState().events.length, 0, "shared legacy mirror is removed after link adoption");
  const shared = Object.values(useStore.getState().sharedEvents)[0];
  assert.equal(shared.deviceSyncIds?.[today], deviceKey("apple-233", today, "13:15"));
  assert.equal(shared.deviceSyncIds?.[nextWeek], deviceKey("apple-next", nextWeek, "13:15"));
  assert.equal(shared.title, "ENGR 233 LEC / Lecture 1: Vectors, Dot Product", "approved shared content survives");
  await sync();
  assert.equal(useStore.getState().events.length, 0);
  assert.equal(device.events.filter((item) => item.date === today).length, 1);
}

async function testCleanupPreservesSeparateLiveAndDirtyMirrors() {
  for (const dirty of [false, true]) {
    resetStore([
      event("canonical", { title: "ENGR 233 LEC", extId: deviceKey("old-id") }),
      event("other-copy", { title: "ENGR 233 LEC", origin: "device", extId: deviceKey("separate-id"), deviceDirty: dirty, ...(dirty ? { notes: "My new notes" } : {}) }),
    ]);
    const device = makeDevice([
      { nativeId: "new-id", title: "ENGR 233 LEC", date: today, start: "10:00", end: "11:00", notes: "— Fasti —\nFasti event ID: canonical" },
      { nativeId: "separate-id", title: "ENGR 233 LEC", date: today, start: "10:00", end: "11:00" },
    ]);
    await sync();
    assert.ok(useStore.getState().events.find((item) => item.id === "other-copy"), "a distinct live calendar entry survives cleanup");
    assert.equal(device.calls.deleted.length, 0);
    if (dirty) assert.match(device.events.find((item) => item.nativeId === "separate-id")!.notes!, /My new notes/);
    await sync();
    assert.equal(useStore.getState().events.length, 2);
  }
}

async function testOrdinaryMarkerSurvivesThreeDevicesAndRename() {
  resetStore([event("my-event", { title: "Dentist" })]);
  const first = makeDevice([]);
  await sync();
  assert.match(first.events[0].notes!, /Fasti event ID: my-event/);
  const originalNotes = first.events[0].notes;
  for (const nativeId of ["ipad-id", "iphone-again-id", "ipad-again-id"]) {
    storage.delete("fasti-calendar-roundtrip-v1");
    const device = makeDevice([{ nativeId, title: "Completely renamed appointment", date: today, start: "10:00", end: "11:00", notes: originalNotes }]);
    await sync();
    assert.equal(useStore.getState().events.length, 1);
    assert.equal(useStore.getState().events[0].id, "my-event");
    assert.equal(useStore.getState().events[0].extId, deviceKey(nativeId));
    assert.equal(useStore.getState().events[0].title, "Completely renamed appointment", "a stable identity must still import a genuine native edit");
    assert.equal(device.calls.created.length, 0);
    await sync();
    assert.equal(useStore.getState().events.length, 1);
  }
  const moved = makeDevice([{ nativeId: "moved-id", title: "Moved appointment", date: nextWeek, start: "12:00", end: "13:00", notes: originalNotes }]);
  await sync();
  assert.equal(useStore.getState().events[0].date, nextWeek);
  assert.equal(useStore.getState().events[0].start, "12:00");
  assert.equal(moved.calls.created.length, 0);
}

async function testProtectedStaleMirrorRequiresReview() {
  resetStore([
    event("canonical", { title: "ENGR 233 LEC", extId: deviceKey("old-id"), importJobId: "syllabus" }),
    event("personal-mirror", { title: "ENGR 233 LEC", origin: "device", extId: deviceKey("old-id"), notes: "Notes I just added", deviceDirty: true }),
  ]);
  const device = makeDevice([{ nativeId: "new-id", title: "ENGR 233 LEC", date: today, start: "10:00", end: "11:00", notes: "— Fasti —\nFasti event ID: canonical" }]);
  await sync();
  assert.equal(useStore.getState().events.find((item) => item.id === "personal-mirror")?.notes, "Notes I just added", "device switch cannot discard a mirror's pending edits");
  const match = useStore.getState().pendingCalMatches[0];
  assert.ok(match, "personal work requires a review instead of automatic cleanup");
  assert.equal(device.calls.modified.length, 0, "neither version overwrites native data before a choice");
  useStore.getState().resolveCalMatch(match.id, "both");
  useStore.getState().finishCalMatch();
  await sync();
  assert.equal(device.events.length, 2, "keep both gives the personal copy a separate native identity");
  assert.equal(useStore.getState().events.length, 2);
  await sync();
  assert.equal(device.events.length, 2);
  assert.equal(useStore.getState().events.length, 2, "keep both survives generic repair and repeat sync");
}

async function testFailedReadCannotRemoveMirrors() {
  for (const failAt of [1, 2]) {
    resetStore([
      event("canonical", { title: "ENGR 233 LEC", extId: deviceKey("old-id") }),
      event("stale", { title: "ENGR 233 LEC", origin: "device", extId: deviceKey("old-id") }),
    ]);
    const device = makeDevice([{ nativeId: "new-id", title: "ENGR 233 LEC", date: today, start: "10:00", end: "11:00" }], { failRead: (read) => read === failAt });
    await sync();
    assert.ok(useStore.getState().events.find((item) => item.id === "stale"), "failed primary/confirmation read cannot justify deletion");
    assert.equal(device.calls.deleted.length, 0);
  }
}

function testMergeKeepsOtherOccurrenceLinks() {
  const lecture = event("lecture", { title: "ENGR 233 LEC Introduction to vectors and linear algebra" });
  const tutorial = event("tutorial", { title: "ENGR 233 TUT Introduction to vectors and linear algebra", origin: "device" });
  assert.equal(isDuplicateLikeEvent(lecture, tutorial), false, "overlapping lecture/tutorial titles must not merge");
  assert.equal(isCrossDeviceCalendarTwin(lecture, tutorial), false);
  const base = event("base", { recurrence: "weekly", deviceSyncIds: { [today]: deviceKey("today"), [nextWeek]: deviceKey("next", nextWeek) } });
  const mirror = event("mirror", { origin: "device", extId: deviceKey("today") });
  const merged = mergeDuplicateEventPair(base, mirror).event;
  assert.equal(merged.deviceSyncIds?.[nextWeek], deviceKey("next", nextWeek), "merging one occurrence must retain other dates");
  const unlinkedMirror = { ...mirror, extId: undefined };
  const linkedSingle = event("single", { extId: deviceKey("single") });
  assert.equal(mergeDuplicateEventPair(linkedSingle, unlinkedMirror).event.extId, linkedSingle.extId, "an unlinked mirror cannot erase the native link");
}

async function testAmbiguityAndUndoProtectBothRecords() {
  resetStore([event("candidate-a", { title: "Dentist" }), event("candidate-b", { title: "Dentist" })]);
  const device = makeDevice([{ nativeId: "ambiguous", title: "Dentist", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  assert.equal(useStore.getState().events.length, 3, "two possible Fasti matches require review, not arbitrary selection");
  const first = useStore.getState().pendingCalMatches[0];
  assert.ok(first, "ambiguous native copy is offered for review");
  useStore.getState().resolveCalMatch(first.id, "mine");
  assert.ok(useStore.getState().calendarMatchUndo);
  const writes = device.calls.modified.length;
  assert.equal(await sync(), null, "native writes wait while undo is offered");
  assert.equal(device.calls.modified.length, writes);
  useStore.getState().undoCalMatch();
  assert.equal(useStore.getState().events.length, 3, "undo restores the removed record");
  assert.ok(useStore.getState().pendingCalMatches.some((match) => match.pairKey === first.pairKey));
  useStore.getState().resolveCalMatch(first.id, "both");
  useStore.getState().finishCalMatch();
  await sync();
  assert.ok(useStore.getState().events.find((item) => item.id === first.deviceEventId), "keep both persists through another sync");
  assert.ok(useStore.getState().events.find((item) => item.id === first.localId));
}

function testSharedReviewAndUndoDoNotMutateOwnerData() {
  resetStore([event("shared-id", { title: "Unrelated owned event" }), event("mirror", { title: "Shared dinner", origin: "device", extId: deviceKey("review-native") })]);
  useStore.getState().setSharedEvents([sharedEvent("shared-id")]);
  const projection = Object.values(useStore.getState().sharedEvents)[0];
  useStore.getState().addCalMatches([{ id: "review", pairKey: "shared-id|review-native", localId: projection.id, localShareId: projection.shareId,
    deviceEventId: "mirror", deviceKey: deviceKey("review-native"), title: projection.title, mineDetail: "10:00", theirsDetail: "10:15" }]);
  useStore.getState().resolveCalMatch("review", "mine");
  assert.equal(Object.values(useStore.getState().sharedEvents)[0].extId, deviceKey("review-native"));
  assert.equal(useStore.getState().events.find((item) => item.id === "shared-id")!.extId, undefined, "a colliding local id never receives the shared link");
  useStore.getState().undoCalMatch();
  assert.equal(Object.values(useStore.getState().sharedEvents)[0].extId, undefined);
  assert.ok(useStore.getState().events.find((item) => item.id === "mirror"));
}

function testCalendarVersionPreservesIdentityAndUndoLinks() {
  resetStore([
    event("canonical", { courseId: "physics", location: "Lab 3", calendarEditedAt: 123, tasks: [{ id: "task", text: "Prepare", done: false }] }),
    event("mirror", { origin: "device", extId: deviceKey("native"), start: "10:15", notes: "Calendar notes" }),
    event("dependent", { title: "Homework" }),
  ]);
  useStore.setState({ links: [{ id: "link", dependentId: "dependent", prerequisiteId: "mirror", kind: "requires", by: "user" }] });
  useStore.getState().addCalMatches([{ id: "choose", pairKey: "canonical|native", localId: "canonical", deviceEventId: "mirror", deviceKey: deviceKey("native"), title: "Physics", mineDetail: "10:00", theirsDetail: "10:15" }]);
  useStore.getState().resolveCalMatch("choose", "theirs");
  const chosen = useStore.getState().events.find((item) => item.id === "canonical")!;
  assert.equal(chosen.start, "10:15");
  assert.equal(chosen.location, "Lab 3", "missing native metadata does not erase the local location");
  assert.ok(chosen.calendarEditedAt! > 123, "explicit resolution is a durable revision");
  assert.ok(chosen.calendarIdentityHistory?.some((item) => item.start === "10:00"));
  assert.equal(chosen.courseId, "physics", "choosing native content preserves Fasti course identity");
  assert.equal(chosen.tasks?.[0]?.id, "task");
  assert.equal(useStore.getState().links[0]?.prerequisiteId, "canonical", "dependencies follow the retained identity");
  useStore.getState().undoCalMatch();
  assert.equal(useStore.getState().events.length, 3);
  assert.ok(useStore.getState().events.find((item) => item.id === "canonical")!.calendarEditedAt! > chosen.calendarEditedAt!, "undo wins against a synced resolution on another device");
  assert.equal(useStore.getState().links[0]?.prerequisiteId, "mirror", "undo restores dependency targets");
}

async function testRecurringNativeIdChangeKeepsEveryDate() {
  const anchor = dayjs(today).subtract(14, "day").format("YYYY-MM-DD");
  const outside = dayjs(today).add(90, "day").format("YYYY-MM-DD");
  resetStore([event("weekly", { title: "ENGR 233 TUT", date: anchor, start: "08:30", end: "10:00", recurrence: "weekly", recurrenceEnd: nextWeek,
    deviceSyncIds: { [today]: deviceKey("old-series", today, "08:45"), [nextWeek]: deviceKey("old-series", nextWeek, "08:45"), [outside]: deviceKey("outside", outside, "08:30") } })]);
  const device = makeDevice([
    { nativeId: "new-series", title: "ENGR 233 TUT", date: today, start: "08:45", end: "10:00" },
    { nativeId: "new-series", title: "ENGR 233 TUT", date: nextWeek, start: "08:45", end: "10:00" },
  ]);
  await sync();
  const current = useStore.getState().events.find((item) => item.id === "weekly")!;
  assert.equal(current.date, anchor, "relinking does not reset a semester's anchor");
  assert.equal(current.start, "08:30", "approved Fasti time is preserved while adopting the old Apple copy");
  assert.equal(current.deviceSyncIds?.[today], deviceKey("new-series", today, "08:45"));
  assert.equal(current.deviceSyncIds?.[nextWeek], deviceKey("new-series", nextWeek, "08:45"));
  assert.equal(current.deviceSyncIds?.[outside], deviceKey("outside", outside, "08:30"));
  assert.equal(device.calls.deleted.length, 0);
  await sync();
  assert.equal(useStore.getState().events.find((item) => item.id === "weekly")!.start, "08:30", "repeat native series read preserves adopted Fasti times");
  device.events.filter((item) => item.nativeId === "new-series").forEach((item) => {
    item.start = "09:00";
    item.modifiedAt = Date.now() + 2000;
  });
  await sync();
  assert.equal(useStore.getState().events.find((item) => item.id === "weekly")!.start, "09:00", "a genuine later native edit still propagates");
  assert.equal(useStore.getState().events.find((item) => item.id === "weekly")!.date, anchor, "a native series edit retains the original anchor");
}

async function testAcceptedShareCreatesUpdatesAndRevokesManagedDeviceEvent() {
  const projection = sharedEvent("shared-projection", { notes: "Bring dessert" });
  resetStore();
  useStore.getState().setSharedEvents([projection]);
  const device = makeDevice([]);
  const accepted = await sync();
  assert.equal(accepted?.pushed, 1, "accepting a share creates its managed OS-calendar copy");
  assert.equal(device.calls.created.length, 1, "accepted share creates exactly one device event");
  assert.equal(device.calls.created[0].calendarKind, "shared", "shared writes target the dedicated Fasti Shared calendar");
  assert.equal(device.events[0].title, "[Owner Name] Shared dinner", "device title identifies the shared source at a glance");
  assert.match(device.events[0].notes || "", /Shared via Fasti by Owner Name/);
  assert.match(device.events[0].notes || "", /Fasti shared ID:/, "stable marker supports relinking without duplicates");
  assert.equal(useStore.getState().events.length, 0, "recipient projection never becomes an owned Fasti event");
  assert.ok(Object.values(useStore.getState().sharedEvents)[0]?.extId, "device-local id is retained with the shared projection");

  await sync();
  assert.equal(device.calls.created.length, 1, "repeat sync is idempotent for accepted shares");

  // A direct Calendar edit cannot bypass the owner-approval workflow. Fasti restores the
  // latest approved projection while leaving the server-owned shared content untouched.
  Object.assign(device.events[0], { title: "Unapproved device rename", modifiedAt: Date.now() + 1_000 });
  await sync();
  assert.equal(device.events[0].title, "[Owner Name] Shared dinner", "unapproved native edits are restored from the approved projection");
  assert.equal(Object.values(useStore.getState().sharedEvents)[0]?.title, "Shared dinner", "native edits never mutate shared source data");

  useStore.getState().setSharedEvents([{ ...projection, title: "Approved dinner rename", location: "Cafe" }]);
  await sync();
  assert.equal(device.events.length, 1, "approved owner edit updates in place without duplication");
  assert.equal(device.events[0].title, "[Owner Name] Approved dinner rename");
  assert.equal(device.events[0].location, "Cafe");

  useStore.getState().setContactNickname("owner-user", "Bae");
  await sync();
  assert.equal(device.events.length, 1, "renaming a shared source must not create another native event");
  assert.equal(device.events[0].title, "[Bae] Approved dinner rename", "native title follows a viewer nickname retroactively");
  assert.match(device.events[0].notes || "", /Shared via Fasti by Bae/);
  useStore.getState().setContactNickname("owner-user", "");
  await sync();
  assert.equal(device.events.length, 1, "resetting a shared source nickname remains in-place");
  assert.equal(device.events[0].title, "[Owner Name] Approved dinner rename", "reset returns to the canonical shared source name");

  const key = Object.keys(useStore.getState().sharedEvents)[0];
  useStore.getState().removeSharedEvents([key]);
  assert.equal(Object.keys(useStore.getState().sharedEvents).length, 0, "revoke hides the shared Fasti event immediately");
  assert.equal(useStore.getState().events.filter((item) => item.deviceDeletePending).length, 1, "revoke queues native cleanup even after the projection disappears");
  await sync();
  assert.equal(device.events.length, 0, "revoke deletes the recipient's device-calendar copy");
  assert.equal(useStore.getState().events.length, 0, "cleanup tombstone disappears after native deletion confirms");
}

async function testRecurringShareProjectsAndRemovesApprovedOccurrences() {
  const projection = sharedEvent("shared-series", {
    title: "Shared weekly class",
    recurrence: "weekly",
    recurrenceEnd: nextWeek,
  });
  resetStore();
  useStore.getState().setSharedEvents([projection]);
  const device = makeDevice([]);

  await sync();
  assert.equal(device.events.length, 2, "accepted recurring share projects each in-window occurrence once");
  assert.equal(device.calls.created.every((call) => call.calendarKind === "shared"), true);
  assert.equal(Object.keys(Object.values(useStore.getState().sharedEvents)[0]?.deviceSyncIds || {}).length, 2);

  useStore.getState().setSharedEvents([{ ...projection, exDates: [nextWeek] }]);
  await sync();
  assert.deepEqual(device.events.map((item) => item.date), [today], "approved instance removal deletes only that native occurrence");
  await sync();
  assert.equal(device.events.length, 1, "recurring reconciliation stays idempotent after an instance removal");
}

async function testEquivalentDirectAndGroupSharesUseOneDeviceIdentity() {
  const direct = sharedEvent("same-owner-event", {
    shareId: "direct-grant",
    sharePermissions: { edit: false, del: false },
  });
  const group = sharedEvent("same-owner-event", {
    shareId: "group-grant",
    sharePermissions: { edit: true, del: false },
  });
  resetStore();
  useStore.getState().setSharedEvents([direct, group]);
  const device = makeDevice([]);

  await sync();
  assert.equal(device.events.length, 1, "direct and group grants for one owner event create one native entry");
  assert.equal(device.calls.created.length, 1);

  const canonicalKey = Object.keys(useStore.getState().sharedEvents)
    .find((key) => key.startsWith("group-grant__"))!;
  const originalNativeId = device.events[0].nativeId;
  useStore.getState().removeSharedEvents([canonicalKey]);
  assert.equal(useStore.getState().events.some((item) => item.deviceDeletePending), false, "revoking one equivalent grant transfers the link instead of deleting it");
  await sync();
  assert.equal(device.events.length, 1, "remaining grant keeps the existing native entry");
  assert.equal(device.events[0].nativeId, originalNativeId, "grant fallback updates in place without delete/recreate churn");
  assert.equal(device.calls.created.length, 1, "grant fallback never creates a duplicate");

  const remainingKey = Object.keys(useStore.getState().sharedEvents)[0];
  useStore.getState().removeSharedEvents([remainingKey]);
  await sync();
  assert.equal(device.events.length, 0, "last active grant removal deletes the single native entry");
}

async function testSharedOwnerDeviceCalendarFilterRemovesDeselectedFriend() {
  const alex = sharedEvent("alex-event", {
    shareId: "alex-share",
    shareOwnerUid: "alex-uid",
    shareOwnerName: "Alex",
  });
  const jordan = sharedEvent("jordan-event", {
    shareId: "jordan-share",
    shareOwnerUid: "jordan-uid",
    shareOwnerName: "Jordan",
  });
  resetStore();
  useStore.getState().setSharedEvents([alex, jordan]);
  const device = makeDevice([]);

  await sync();
  assert.equal(device.events.length, 2, "legacy/default behavior mirrors every friend's shared event");

  useStore.getState().setCalendarSync({ sharedOwnerUids: [alex.shareOwnerUid] });
  await sync();
  assert.equal(device.events.length, 1, "deselecting a friend removes their managed device-calendar event");
  assert.equal(device.events[0].title.includes("Alex"), true, "the selected friend's event remains on the device calendar");
  assert.equal(useStore.getState().calendarSync.sharedOwnerUids?.join(","), "alex-uid");
  const manualMirror = await mirrorEventToDevice(jordan.id);
  assert.equal(manualMirror?.pushed, 0, "a one-off mirror cannot bypass the friend filter");
  assert.equal(device.events.length, 1);

  useStore.getState().setCalendarSync({ sharedOwnerUids: undefined });
  await sync();
  assert.equal(device.events.length, 2, "selecting all friends again restores the deselected projection");
}

async function testEditedShapeSurvivesStaleSecondDevice() {
  resetStore([event("durable-edit", { location: "Room 101", notes: "Bring notebook" })]);
  const phone = makeDevice([]);
  await sync();
  const stale = { ...phone.events[0] };
  useStore.getState().updateEvent("durable-edit", { category: "work", start: "12:00", end: "13:00" });
  await sync();
  const edited = useStore.getState().events[0];
  assert.equal(edited.category, "work");
  assert.equal(phone.events[0].start, "12:00");
  const tablet = makeDevice([{ ...stale, nativeId: "tablet-old-event", modifiedAt: Date.now() + 60_000 }]);
  for (let i = 0; i < 3; i++) await sync();
  assert.equal(useStore.getState().events.length, 1, "stale second device must not add the pre-edit event");
  assert.equal(useStore.getState().pendingCalMatches.length, 0, "known revision must not request duplicate review");
  assert.equal(useStore.getState().events[0].start, "12:00", "a stale echo with a bumped native timestamp must not undo the edit");
  assert.equal(useStore.getState().events[0].category, "work", "native inference must not reset the chosen category");
  assert.equal(tablet.events[0].start, "12:00");
  assert.equal(tablet.events[0].location, "Room 101");
  assert.match(tablet.events[0].notes!, /Bring notebook/);
  assert.equal(tablet.calls.created.length, 0);
  const writes = tablet.calls.modified.length;
  await sync();
  assert.equal(tablet.calls.modified.length, writes, "an unchanged sync must not repeatedly rewrite the event");
}

async function testUnmarkedHistoryRebindAndPreserveDetails() {
  resetStore([event("old-import", { location: "Lab 4", notes: "Required reading" })]);
  useStore.getState().updateEvent("old-import", { start: "15:00", end: "16:00", category: "personal" });
  const device = makeDevice([{ nativeId: "legacy-calendar-id", title: "Physics Lab", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  await sync();
  assert.equal(useStore.getState().events.length, 1, "history identifies the old shape even without a Fasti marker");
  assert.equal(useStore.getState().pendingCalMatches.length, 0);
  assert.equal(device.calls.created.length, 0);
  assert.equal(device.events[0].start, "15:00");
  assert.equal(device.events[0].location, "Lab 4");
  assert.match(device.events[0].notes!, /Required reading/);
}

async function testEditedDeviceMirrorBecomesAccountData() {
  resetStore();
  makeDevice([{ nativeId: "native-mirror", title: "Physics Lab", date: today, start: "10:00", end: "11:00" }]);
  await sync();
  const id = useStore.getState().events[0].id;
  useStore.getState().updateEvent(id, { category: "work", notes: "Personal instructions" });
  const edited = useStore.getState().events[0];
  assert.notEqual(edited.origin, "device", "user edits must no longer be excluded from account sync");
  assert.ok(edited.calendarEditedAt);
  assert.equal(edited.calendarIdentityHistory?.length, 1);
  const payload = combinationCloud.parsePayload(combinationCloud.currentSyncPayload());
  assert.ok((payload.state.events as SchedEvent[]).some((e) => e.id === id));
  await sync();
  await sync();
  assert.equal(useStore.getState().events[0].notes, "Personal instructions");
  assert.equal(useStore.getState().events[0].category, "work");
}

async function testNativeAllDaySpanKeepsCanonicalRange() {
  resetStore();
  const endDate = dayjs(today).add(2, "day").format("YYYY-MM-DD");
  const device = makeDevice([{ nativeId: "native-span", title: "Conference", date: today, endDate, start: "00:00", end: "23:59", allDay: true }]);
  await sync();
  assert.equal(useStore.getState().events.length, 1, "a native span is one canonical event");
  const imported = useStore.getState().events[0];
  assert.equal(imported.date, today);
  assert.equal(imported.endDate, endDate);
  await sync();
  assert.equal(useStore.getState().events[0].date, today, "resync must not drift to the last day");
  device.events[0].endDate = dayjs(today).add(3, "day").format("YYYY-MM-DD");
  device.events[0].modifiedAt = Date.now() + 2000;
  await sync();
  assert.equal(useStore.getState().events[0].id, imported.id);
  assert.equal(useStore.getState().events[0].endDate, device.events[0].endDate, "native span edits preserve identity");
  assert.equal(device.calls.created.length, 0);
}

async function testNativeMissingDescriptionsAreNotDeletions() {
  resetStore([event("description-safe", { extId: deviceKey("details-native"), location: "Room 2", notes: "Keep this", deviceSyncBaseline: oldDeviceBaseline({ location: "Room 2", notes: "Keep this" }) })]);
  const device = makeDevice([{ nativeId: "details-native", title: "Physics Lab updated", date: today, start: "10:00", end: "11:00", modifiedAt: Date.now() + 1000 }]);
  await sync();
  assert.equal(useStore.getState().events[0].location, "Room 2");
  assert.equal(useStore.getState().events[0].notes, "Keep this");
  Object.assign(device.events[0], { title: "Physics Lab final", notes: "", location: "", modifiedAt: Date.now() + 2000 });
  // An explicit deletion against an observed non-empty baseline is different
  // from an unavailable native field.
  useStore.getState().updateEvent("description-safe", { deviceSyncBaseline: oldDeviceBaseline({ title: "Physics Lab updated", location: "Room 2", notes: "Keep this" }), deviceDirty: false });
  await sync();
  assert.equal(useStore.getState().events[0].location, "");
  assert.equal(useStore.getState().events[0].notes, "");
}

async function testPartialRecurringEditMakesProgress() {
  const days = Array.from({ length: 43 }, (_, index) => dayjs(today).add(index, "day").format("YYYY-MM-DD"));
  resetStore([event("large-series", { recurrence: "daily", recurrenceEnd: days.at(-1), deviceSyncIds: Object.fromEntries(days.map((date, i) => [date, deviceKey(`series-${i}`, date)])) })]);
  const device = makeDevice(days.map((date, i) => ({ nativeId: `series-${i}`, title: "Physics Lab", date, start: "10:00", end: "11:00" })));
  await sync();
  const priorWrites = device.calls.modified.length;
  useStore.getState().updateEvent("large-series", { start: "12:00", end: "13:00" });
  await sync();
  assert.equal(useStore.getState().events.find((e) => e.id === "large-series")?.deviceDirty, true, "partial series writes must remain pending");
  for (let i = 0; i < 3; i++) await sync();
  assert.equal(device.events.length, 43);
  assert.ok(device.events.every((e) => e.start === "12:00" && e.end === "13:00"), "subsequent runs must finish the series, not keep rewriting its first forty entries");
  assert.equal(useStore.getState().events.find((e) => e.id === "large-series")?.deviceDirty, false);
  assert.equal(useStore.getState().pendingCalMatches.length, 0);
  assert.equal(device.calls.modified.length - priorWrites, 43, "each changed occurrence is written once across budget-limited runs");
}

async function testRepeatedEditsAndDeviceSwitchesConverge() {
  resetStore([event("switch-stress", { notes: "Keep my notes", location: "Original room" })]);
  let device = makeDevice([]);
  await sync();
  for (let i = 0; i < 12; i++) {
    const stale = { ...device.events[0] };
    const start = `${String(8 + i % 10).padStart(2, "0")}:15`;
    const end = `${String(9 + i % 10).padStart(2, "0")}:30`;
    const date = i % 2 ? nextWeek : today;
    const category = i % 2 ? "work" : "school";
    const notes = `Keep my notes ${i}`;
    useStore.getState().updateEvent("switch-stress", { start, end, date, category, notes });
    await sync();
    device = makeDevice([{ ...stale, nativeId: `second-device-${i}`, modifiedAt: Date.now() + 100_000 }]);
    await sync();
    await sync();
    const state = useStore.getState();
    assert.equal(state.events.length, 1, `device switch ${i}: one logical event`);
    assert.equal(state.pendingCalMatches.length, 0, `device switch ${i}: no false review`);
    assert.equal(state.events[0].date, date);
    assert.equal(state.events[0].start, start);
    assert.equal(state.events[0].category, category);
    assert.equal(state.events[0].notes, notes);
    assert.equal(device.events[0].date, date);
    assert.equal(device.events[0].start, start);
    assert.match(device.events[0].notes!, new RegExp(notes));
    assert.equal(device.calls.created.length, 0);
    assert.equal(device.calls.deleted.length, 0);
  }
}

try {
  await testRepeatedEditsAndDeviceSwitchesConverge();
  await testPartialRecurringEditMakesProgress();
  await testEditedShapeSurvivesStaleSecondDevice();
  await testUnmarkedHistoryRebindAndPreserveDetails();
  await testEditedDeviceMirrorBecomesAccountData();
  await testNativeMissingDescriptionsAreNotDeletions();
  await testNativeAllDaySpanKeepsCanonicalRange();
  await testCombinationRetainsBothSourcesAndNativeIdentity();
  testCombinationRespectsRecurrenceAndSharedOwnership();
  await testMarkedCombinationRebindsRetainedAliases();
  testCombinationScopeAndCloudSeparation();
  await testCombinedNativeEditsPreserveImportedDetails();
  await testCombinationKeepsDistinctNativeConnections();
  await testAmbiguityAndUndoProtectBothRecords();
  testSharedReviewAndUndoDoNotMutateOwnerData();
  testCalendarVersionPreservesIdentityAndUndoLinks();
  await testRecurringNativeIdChangeKeepsEveryDate();
  testMergeKeepsOtherOccurrenceLinks();
  await testSharedCourseAdoptsLegacyAppleOccurrence();
  await testCleanupPreservesSeparateLiveAndDirtyMirrors();
  await testOrdinaryMarkerSurvivesThreeDevicesAndRename();
  await testProtectedStaleMirrorRequiresReview();
  await testFailedReadCannotRemoveMirrors();
  await testAcceptedShareCreatesUpdatesAndRevokesManagedDeviceEvent();
  await testRecurringShareProjectsAndRemovesApprovedOccurrences();
  await testEquivalentDirectAndGroupSharesUseOneDeviceIdentity();
  await testSharedOwnerDeviceCalendarFilterRemovesDeselectedFriend();
  await testDistinctDeviceEventsDoNotMergeOscillate();
  await testCrossDeviceSyncReplacesStaleMirrorWithoutDuplicate();
  await testEditSyncedEventModifiesNotDuplicates();
  await testEditTimeRelinksNoDuplicate();
  await testCreateThenResyncNoDuplicate();
  await testPullIsIdempotent();
  await testDeviceEditsMirrorIntoLinkedEvent();
  await testLocalCreateUpdateDeleteRoundTrip();
  await testNewestFastiEditWinsOlderDeviceEdit();
  await testNewestDeviceEditWinsPendingFastiEdit();
  await testDeviceDeleteBeatsPendingFastiEdit();
  await testDeviceMoveBeyondNormalWindowIsNotDeletion();
  await testFastiDeleteBeatsNewerDeviceEdit();
  await testNewerEditSurvivesInFlightModifyAcknowledgement();
  await testNewerEditSurvivesInFlightCreateAcknowledgement();
  await testDeleteDuringInFlightCreateCleansNativeOrphan();
  await testRestoreDuringInFlightDeleteRecreatesEvent();
  await testDeviceDeleteRemovesLinkedLocalEvent();
  await testAllDayCoercionAndAdoption();
  await testAllDayPushUsesExclusiveNativeEnd();
  await testNearIdenticalCalendarTwinsNormalizeAutomatically();
  await testMateriallyDifferentCalendarMatchesAreSurfaced();
  await testRecurringPushesOccurrences();
  await testRecurringExpansionDoesNotInventPastOccurrences();
  await testCalendarUnitRecurrenceKeepsAnchorDay();
  await testRecurringExDateDeletesUniqueNativeOccurrence();
  await testRecurringExDateDoesNotResurrectSharedNativeSeries();
  await testDeviceDeleteAddsExDateForLinkedRecurringOccurrence();
  await testReminderDoesNotCreateDeviceEvent();
  await testReminderConversionDeletesNativeLink();
  await testDeviceReadFailureDoesNotDeleteMirrors();
  await testApplyChangesMarksLinkedEventsDirty();
  await testUndoSyncedAiAddDeletesNative();
  await testUndoSyncedAiEditRevertsNative();
  await testEditorAllDayConversionPersists();
  await testExplicitDeviceDirtyFalseStaysClean();
  await testPriorityTagsCarryToDeviceWithoutFooterLeak();
  await testRoomRoundTripAndClear();
  await testColorCarriesToDeviceAndBackWithoutFooterLeak();
  await testCategoryColorCarriesToDeviceWhenExplicitColorMissing();
  await testCategoryColorEditPushesDeviceColor();
  await testFastiColorWinsOlderDeviceEcho();
  await testNewestDeviceColorWinsPendingFastiColor();
  await testDeviceColorClearWinsWhenNativeColorIsSupported();
  await testRetroactiveLocalColorPushesToExistingLinkedEvent();
  await testRetroactiveCategoryColorPushesToExistingLinkedEvent();
  await testRetroactiveRecurringColorPushesLinkedOccurrences();
  await testNewerExplicitDeviceColorBeatsRetroactiveLocalColor();
  await testRecurringColorEditPushesLinkedOccurrences();
  await testRecurringDeviceEditNotReverted();
  await testNewestDeviceSeriesEditWinsPendingFastiEdit();
  await testMirrorSingleEventWithoutMasterSync();
  await testMirrorRecurringMirrorsOnlyTappedOccurrence();
  await testMirrorSurvivesEventDeletedMidFlight();
  await testMirrorPreservesConcurrentEditDuringNativeWrite();
  await testMirrorThenDowngradeDetachesLinkWithoutDataLoss();
  await testPromoGrantEnablesThenExpiryDisables();
  await testEnableFullCalendarSyncTurnsOnAndPushes();
  await testMirrorAndEnableNoopWhenNotEntitled();
  testNudgeEligibilityAllBranches();
  testCountPushableExcludesDeviceAndLinked();
  __setCalendarSyncDeviceForTests();
  console.log("calendar sync self-test passed");
  process.exit(0);
} catch (err) {
  __setCalendarSyncDeviceForTests();
  throw err;
}
