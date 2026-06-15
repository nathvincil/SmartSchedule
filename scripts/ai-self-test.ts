import assert from "node:assert/strict";
import { toEventChange } from "../src/lib/ai";

const clearFields = toEventChange({
  op: "edit",
  id: "event-1",
  patch: { location: "", notes: "", reminderLeadMinutes: null },
});

assert.deepEqual(clearFields, {
  type: "edit",
  id: "event-1",
  patch: { location: "", notes: "", reminderLeadMinutes: null },
});

assert.equal(
  toEventChange({ op: "edit", id: "event-1", patch: { title: "", category: "not-real" } }),
  null,
  "empty/invalid edit patches should be ignored",
);

const reminder = toEventChange({
  op: "edit",
  id: "event-1",
  patch: { reminder: true, start: "14:30" },
});

assert.deepEqual(reminder, {
  type: "edit",
  id: "event-1",
  patch: { start: "14:30", reminder: true, allDay: false, end: "14:30" },
});

console.log("AI self-test passed");
