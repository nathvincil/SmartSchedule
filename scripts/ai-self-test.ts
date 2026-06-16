import assert from "node:assert/strict";
import { plannerEventSummary, plannerSyncContext, toEventChange } from "../src/lib/ai";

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

const linkedSummary = plannerEventSummary({
  id: "event-2",
  title: "Synced class",
  category: "school",
  date: "2026-06-16",
  start: "09:00",
  end: "10:00",
  recurrence: "none",
  origin: "device",
  extId: "native-1",
});
const syncContext = plannerSyncContext([linkedSummary as any], { enabled: true, auto: true, lastSync: 123 });

assert.equal(syncContext.deviceCalendarSync.enabled, true);
assert.equal(syncContext.deviceCalendarSync.linkedEvents, 1);
assert.equal(syncContext.deviceCalendarSync.deviceMirrorEvents, 1);

console.log("AI self-test passed");
