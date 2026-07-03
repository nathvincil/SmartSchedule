import assert from "node:assert/strict";
import { compactPlannerEventContext, plannerEventSummary, plannerSyncContext, toEventChange } from "../src/lib/ai";
import { repairCalendarChangesFromMessage, resolvePlannerDateIntent, weekdayForIso } from "../src/lib/plannerDateGuard";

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

const saturdayIntent = resolvePlannerDateIntent("add my yoga session on saturday at 8 am to 9 am", "2026-07-02");
assert.equal(saturdayIntent?.date, "2026-07-04", "plain weekday should resolve to the upcoming matching weekday");
assert.equal(weekdayForIso(saturdayIntent?.date || ""), 6, "resolved Saturday date must actually be Saturday");

const repairedSaturday = repairCalendarChangesFromMessage([
  {
    type: "add" as const,
    event: {
      title: "yoga session",
      category: "fitness" as const,
      date: "2026-07-05",
      start: "08:00",
      end: "09:00",
      recurrence: "none" as const,
    },
  },
], "add my yoga session on saturday at 8 am to 9 am", "2026-07-02");
assert.equal(repairedSaturday.repaired, true, "weekday/date mismatch from Planner should be repaired");
assert.equal(repairedSaturday.changes[0].event.date, "2026-07-04", "Saturday July 2026 repair should land on July 4, not Sunday July 5");

const multiDay = repairCalendarChangesFromMessage([
  {
    type: "add" as const,
    event: {
      title: "gym",
      category: "fitness" as const,
      date: "2026-07-06",
      start: "18:00",
      end: "19:00",
      recurrence: "none" as const,
    },
  },
], "add gym on monday wednesday and friday at 6pm", "2026-07-02");
assert.equal(multiDay.repaired, false, "multi-weekday requests should stay with the model's per-event dates");

console.log("AI self-test passed");
