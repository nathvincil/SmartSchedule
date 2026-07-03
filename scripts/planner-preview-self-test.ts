import assert from "node:assert/strict";
import { toEventChange } from "../src/lib/ai";
import { normalizePlannerCalendarChanges } from "../src/lib/plannerDateGuard";
import type { EventChange } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");

function mappedChange(raw: unknown): EventChange {
  const change = toEventChange(normalizePlannerCalendarChanges([raw as any])[0]);
  assert.ok(change, "raw Planner calendar output should map to an EventChange");
  return change;
}

storage.clear();
useStore.getState().reset();

const addChange = mappedChange({
  op: "add",
  event: {
    description: "Yoga session",
    start: "2026-07-04T08:00:00",
    end: "2026-07-04T09:00:00",
    category: "Fitness",
    location: "Studio A",
    notes: "Bring mat",
    reminderLeadMinutes: 15,
  },
});
const addSet = useStore.getState().applyChanges([addChange], "Calendar update");
assert.deepEqual(addSet.affectedDates, ["2026-07-04"], "preview should include the added event date");
assert.equal(addSet.beforeByDate["2026-07-04"].length, 0, "add preview should show an empty before state for that day");
assert.equal(addSet.afterByDate["2026-07-04"].length, 1, "add preview should show the new event after state");
const added = addSet.afterByDate["2026-07-04"][0];
assert.equal(added.title, "Yoga session");
assert.equal(added.category, "fitness");
assert.equal(added.date, "2026-07-04");
assert.equal(added.start, "08:00");
assert.equal(added.end, "09:00");
assert.equal(added.location, "Studio A");
assert.equal(added.notes, "Bring mat");
assert.equal(added.reminderLeadMinutes, 15);
assert.equal(useStore.getState().history[0].id, addSet.id, "chat preview history should keep the ChangeSet");

useStore.getState().undoChangeSet(addSet.id);
assert.equal(useStore.getState().history.find((set) => set.id === addSet.id)?.undone, true, "rewind should mark the preview reverted");
assert.equal(useStore.getState().events.some((event) => event.title === "Yoga session"), false, "rewind should remove the added event");

const existingId = "event-1";
useStore.setState({
  events: [{
    id: existingId,
    title: "Study",
    category: "school",
    date: "2026-07-03",
    start: "14:00",
    end: "15:00",
    recurrence: "none",
    allDay: false,
    reminder: false,
  }],
  history: [],
});

const editChange = mappedChange({
  op: "edit",
  id: existingId,
  patch: {
    subject: "Study moved",
    start: "2026-07-04T10:00:00",
    end: "2026-07-04T11:30:00",
    location: "Library",
  },
});
const editSet = useStore.getState().applyChanges([editChange], "Calendar update");
assert.deepEqual(editSet.affectedDates, ["2026-07-03", "2026-07-04"], "move preview should include old and new dates");
assert.equal(editSet.beforeByDate["2026-07-03"][0].title, "Study", "preview should preserve the old event snapshot");
assert.equal(editSet.afterByDate["2026-07-04"][0].title, "Study moved", "preview should show the edited event on the new date");
assert.equal(editSet.afterByDate["2026-07-04"][0].start, "10:00");
assert.equal(editSet.afterByDate["2026-07-04"][0].end, "11:30");
useStore.getState().undoChangeSet(editSet.id);
const restored = useStore.getState().events.find((event) => event.id === existingId);
assert.equal(restored?.title, "Study");
assert.equal(restored?.date, "2026-07-03");
assert.equal(restored?.start, "14:00");
assert.equal(restored?.end, "15:00");

console.log("planner preview self-test passed");
