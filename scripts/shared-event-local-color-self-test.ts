import assert from "node:assert/strict";
import type { SharedSchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, String(value)),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear(),
};
(globalThis as any).window = globalThis;

const { sharedEventStoreKey, useStore } = await import("../src/lib/store");

const key = sharedEventStoreKey("share-1", "event-1");
const shared = (patch: Partial<SharedSchedEvent> = {}): SharedSchedEvent => ({
  id: "event-1",
  title: "Dinner",
  category: "social",
  date: "2026-07-22",
  start: "18:00",
  end: "19:00",
  color: "#007aff",
  shareId: "share-1",
  shareOwnerUid: "owner-1",
  shareOwnerName: "Owner",
  sharePermissions: { edit: false, del: false },
  ...patch,
});

storage.clear();
useStore.setState({ sharedEvents: {}, sharedEventLocalOverrides: {}, events: [] });
useStore.getState().setSharedEvents([shared()]);

// A view-only recipient can choose a local color without going through the
// shared-event mutation endpoint or changing any owner-side event data.
useStore.getState().setSharedEventLocalColor("share-1", "event-1", "#ff2d55");
let state = useStore.getState();
assert.equal(state.sharedEvents[key].color, "#ff2d55");
assert.deepEqual(state.sharedEventLocalOverrides[key], { color: "#ff2d55", baseColor: "#007aff" });
assert.equal(state.sharedEvents[key].sharePermissions?.edit, false);

// A sender update still replaces canonical content, but the recipient's
// appearance remains private and the reset target tracks the new sender color.
useStore.getState().setSharedEvents([shared({ title: "Dinner updated", color: "#34c759" })]);
state = useStore.getState();
assert.equal(state.sharedEvents[key].title, "Dinner updated");
assert.equal(state.sharedEvents[key].color, "#ff2d55");
assert.deepEqual(state.sharedEventLocalOverrides[key], { color: "#ff2d55", baseColor: "#34c759" });

// Removing the sender color is also a valid canonical update. Auto must return
// to the shared default instead of treating the private color as the new base.
useStore.getState().setSharedEvents([shared({ color: undefined })]);
state = useStore.getState();
assert.equal(state.sharedEvents[key].color, "#ff2d55");
assert.deepEqual(state.sharedEventLocalOverrides[key], { color: "#ff2d55", baseColor: null });
useStore.getState().setSharedEventLocalColor("share-1", "event-1");
state = useStore.getState();
assert.equal(state.sharedEvents[key].color, undefined);
assert.equal(state.sharedEventLocalOverrides[key], undefined);

// Invalid values are ignored rather than being interpreted as a reset.
useStore.getState().setSharedEventLocalColor("share-1", "event-1", "#ff2d55");
useStore.getState().setSharedEventLocalColor("share-1", "event-1", "not-a-color");
state = useStore.getState();
assert.equal(state.sharedEvents[key].color, "#ff2d55");
assert.deepEqual(state.sharedEventLocalOverrides[key], { color: "#ff2d55", baseColor: null });

// Resetting removes the local override and returns to the sender's default state.
useStore.getState().setSharedEventLocalColor("share-1", "event-1");
state = useStore.getState();
assert.equal(state.sharedEvents[key].color, undefined);
assert.equal(state.sharedEventLocalOverrides[key], undefined);

console.log("shared event local color self-test passed");
