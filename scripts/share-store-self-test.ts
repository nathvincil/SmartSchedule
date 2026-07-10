import assert from "node:assert/strict";
import type { SchedEvent, SharedSchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { selectVisibleEvents, sharedEventStoreKey, useStore } = await import("../src/lib/store");
const { __cloudSyncInternalsForTests } = await import("../src/lib/cloudSync");

function ownEvent(overrides: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id: "own",
    title: "Mine",
    category: "work",
    date: "2026-07-10",
    start: "09:00",
    end: "10:00",
    ...overrides,
  } as SchedEvent;
}

function sharedEvent(overrides: Partial<SharedSchedEvent> = {}): SharedSchedEvent {
  return {
    ...ownEvent({ id: "shared", title: "Shared shift" }),
    shareId: "share_1",
    shareOwnerUid: "owner",
    shareOwnerName: "Owner",
    ...overrides,
  };
}

function reset() {
  storage.clear();
  useStore.getState().reset();
}

reset();
useStore.setState({ events: [ownEvent()] });
const shared = sharedEvent();
const key = sharedEventStoreKey(shared.shareId, shared.id);

useStore.getState().setSharedEvents([shared]);
assert.equal(useStore.getState().events.length, 1, "shared events do not merge into canonical events");
assert.equal(useStore.getState().sharedEvents[key]?.title, "Shared shift", "shared event lands in sharedEvents slice");
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "selector combines own + shared events");

useStore.getState().toggleShareHidden("share", "share_1", true);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "hidden share source is excluded");
useStore.getState().toggleShareHidden("share", "share_1", false);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "unhiding share restores it");

useStore.getState().toggleShareHidden("event", key, true);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "hidden shared event is excluded");
useStore.getState().toggleShareHidden("event", key, false);
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id).sort(), ["own", "shared"], "unhiding event restores it");

// REGRESSION: selectVisibleEvents must be reference-stable across an UNRELATED
// store update, or every `useStore(selectVisibleEvents)` subscriber re-renders on
// every single store change anywhere in the app (this store has no shallow-equality
// wrapper). Found via a real device crash report ("Maximum update depth exceeded")
// traced to this selector feeding an unstable prop into a component whose effect
// dependency array included the raw array (not a content signature).
{
  const originalEvents = useStore.getState().events;
  const before = selectVisibleEvents(useStore.getState());
  useStore.getState().touchRetentionDay(); // touches an unrelated slice only
  const after = selectVisibleEvents(useStore.getState());
  assert.equal(before, after, "selector returns the SAME array reference when events/sharedEvents/shareView haven't changed");

  useStore.setState({ events: [...originalEvents, ownEvent({ title: "Second" })] });
  const afterRealChange = selectVisibleEvents(useStore.getState());
  assert.notEqual(after, afterRealChange, "selector returns a NEW reference once events actually change");
  assert.equal(afterRealChange.length, 3, "and the new result reflects the real change (own + new own + shared)");

  useStore.setState({ events: originalEvents }); // restore for the assertions below
}

useStore.getState().removeSharedEvents([key]);
assert.equal(Object.keys(useStore.getState().sharedEvents).length, 0, "tombstone key removes shared event");
assert.deepEqual(selectVisibleEvents(useStore.getState()).map((e) => e.id), ["own"], "selector drops removed shared event");

useStore.getState().setSharedEvents([shared]);
useStore.getState().toggleShareHidden("share", "share_1", true);
const payload = JSON.parse(__cloudSyncInternalsForTests.currentSyncPayload());
assert.equal("sharedEvents" in payload.state, false, "cloud payload excludes sharedEvents");
assert.equal("shareView" in payload.state, false, "cloud payload excludes shareView");
assert.equal(__cloudSyncInternalsForTests.syncKeys.includes("sharedEvents" as never), false, "SYNC_KEYS excludes sharedEvents");
assert.equal(__cloudSyncInternalsForTests.syncKeys.includes("shareView" as never), false, "SYNC_KEYS excludes shareView");

console.log("share store self-test passed");
process.exit(0);
