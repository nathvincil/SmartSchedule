import assert from "node:assert/strict";
import { compactPlannerEventContext, plannerEventSummary, plannerSyncContext, toEventChange } from "../src/lib/ai";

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

const manyEvents = Array.from({ length: 240 }, (_, i) => ({
  id: `event-${i}`,
  title: `Event ${i}`,
  category: "school" as const,
  date: `2026-07-${String((i % 28) + 1).padStart(2, "0")}`,
  start: "09:00",
  end: "10:00",
  recurrence: "none" as const,
  cancelled: i % 17 === 0,
}));
const compact = compactPlannerEventContext(manyEvents, { today: "2026-07-15", max: 25, anchorDates: ["2026-07-01"] }) as Array<{ date: string; cancelled?: boolean }>;
assert.equal(compact.length, 25, "planner context should be capped before hitting API payload limits");
assert.equal(compact[0].date, "2026-07-01", "anchor dates should survive client compaction");
assert.equal(compact.slice(0, 5).some((e) => e.cancelled), false, "active events should sort ahead of cancelled events within the compact window");

console.log("AI self-test passed");
