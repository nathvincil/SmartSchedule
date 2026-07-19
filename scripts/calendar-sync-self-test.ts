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

const { useStore } = await import("../src/lib/store");
const { runCalendarSync, mirrorEventToDevice, enableFullCalendarSync, countPushableEvents, calendarSyncNudgeEligible, CAL_NUDGE_GAP_MS, __setCalendarSyncDeviceForTests, calendarSyncWorkSignature } = await import("../src/lib/calendarSync");
const { expandEvents } = await import("../src/lib/date");

type MutableDeviceEvent = DeviceEvent & { startMs?: number; endMs?: number };
type DeviceHooks = {
  beforeCreate?: () => void | Promise<void>;
  beforeModify?: () => void | Promise<void>;
  beforeDelete?: () => void | Promise<void>;
};

const today = dayjs().add(2, "day").format("YYYY-MM-DD");
const nextWeek = dayjs(today).add(7, "day").format("YYYY-MM-DD");
const twoWeeks = dayjs(today).add(14, "day").format("YYYY-MM-DD");

function resetStore(events: SchedEvent[] = []) {
  storage.clear();
  useStore.setState({
    events,
    sharedEvents: {},
    links: [],
    pendingCalMatches: [],
    dismissedMatchKeys: [],
    tier: "pro",
    calendarSync: { enabled: true, auto: true, lastSync: null },
  });
}

function makeDevice(events: MutableDeviceEvent[], hooks: DeviceHooks = {}) {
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
    listDeviceEvents: async (fromMs, toMs) => events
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

function withMasterOff() {
  useStore.setState({ calendarSync: { enabled: false, auto: true, lastSync: null } });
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

try {
  await testAcceptedShareCreatesUpdatesAndRevokesManagedDeviceEvent();
  await testRecurringShareProjectsAndRemovesApprovedOccurrences();
  await testEquivalentDirectAndGroupSharesUseOneDeviceIdentity();
  await testDistinctDeviceEventsDoNotMergeOscillate();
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
  await testAmbiguousCalendarMatchesAreSurfaced();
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
} catch (err) {
  __setCalendarSyncDeviceForTests();
  throw err;
}
