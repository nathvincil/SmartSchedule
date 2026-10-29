import assert from "node:assert/strict";
import { compactPlannerEventContext, plannerEventSummary, plannerSyncContext, presentPlannerReplyText, toEventChange } from "../src/lib/ai";
import { repairCalendarChangesFromMessage, resolvePlannerDateIntent, weekdayForIso } from "../src/lib/plannerDateGuard";

const clearFields = toEventChange({
  op: "edit",
  id: "event-1",
  patch: { location: "", notes: "", reminderLeadMinutes: null },
});

assert.equal(
  presentPlannerReplyText('Calendar Edited At 1792439623767 → 1792439709329\nCalendar Identity History {"title":"ENGR 213 LEC","date":"2026-11-02"}', "Calendar update"),
  "Calendar update ready. Open your calendar to review the event.",
  "internal calendar diagnostics should be presented as a user-facing message",
);
assert.equal(
  presentPlannerReplyText("I updated your ENGR 213 lecture.\nCalendar Identity History {\"title\":\"ENGR 213 LEC\"}", "Calendar update"),
  "I updated your ENGR 213 lecture.",
  "readable planner text before a diagnostic dump should be preserved",
);
assert.equal(presentPlannerReplyText("Your next class is at 11:45.", "Calendar update"), "Your next class is at 11:45.");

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

const richAdd = toEventChange({
  op: "add",
  event: {
    title: "Exam prep",
    category: "school",
    date: "2026-07-06",
    start: "18:00",
    end: "20:00",
    recurrence: "weekly",
    recurrenceEnd: "2026-08-31",
    recurrenceStepDays: 14,
    priority: "urgent",
    tags: ["Study", " exam ", "study"],
    tasks: ["Read chapter 4", { text: "Practice quiz", done: true }],
    notes: "Bring calculator",
    reminderLeadMinutes: 30,
  },
});
assert.deepEqual(richAdd, {
  type: "add",
  event: {
    title: "Exam prep",
    category: "school",
    date: "2026-07-06",
    start: "18:00",
    end: "20:00",
    allDay: false,
    reminder: false,
    location: "",
    notes: "Bring calculator",
    recurrence: "weekly",
    reminderLeadMinutes: 30,
    recurrenceEnd: "2026-08-31",
    recurrenceStepDays: 14,
    priority: "urgent",
    tags: ["study", "exam"],
    tasks: [
      { id: "planner-task-0-read-chapter-4", text: "Read chapter 4", done: false },
      { id: "planner-task-1-practice-quiz", text: "Practice quiz", done: true },
    ],
  },
});

const richEdit = toEventChange({
  op: "edit",
  id: "event-1",
  patch: {
    done: true,
    cancelled: false,
    tasks: [{ id: "pack", text: "Pack laptop" }],
    tags: ["work", "Focus"],
    commuteMethod: "transit",
    payRate: "22.50",
    actualPayReceived: 160,
  },
});
assert.deepEqual(richEdit, {
  type: "edit",
  id: "event-1",
  patch: {
    tasks: [{ id: "pack", text: "Pack laptop", done: false }],
    tags: ["work", "focus"],
    payRate: 22.5,
    actualPayReceived: 160,
    done: true,
    cancelled: false,
    commuteMethod: "transit",
  },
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

// Planner v3 multi-day span support: endDate isn't in ai.ts's own HANDLED/FORBIDDEN
// field lists, so it must round-trip through the generic v3 unknown-field
// pass-through (copyUnknownCalendarFields) exactly like any other new server field —
// the real endDate>date / 60-day-cap enforcement lives downstream in
// sanitizeEventDraft/applyEventPatch, not here.
const tripAdd = toEventChange({
  op: "add",
  event: {
    title: "Trip to Miami",
    category: "personal",
    date: "2026-07-10",
    allDay: true,
    endDate: "2026-07-14",
  },
});
assert.equal((tripAdd as any)?.event?.endDate, "2026-07-14", "a multi-day create passes endDate through to the applied event");
assert.equal((tripAdd as any)?.event?.allDay, true);

const tripExtend = toEventChange({
  op: "edit",
  id: "trip-1",
  patch: { endDate: "2026-07-20" },
});
assert.equal((tripExtend as any)?.patch?.endDate, "2026-07-20", "an edit patch can extend an existing span's endDate");

const tripClear = toEventChange({
  op: "edit",
  id: "trip-1",
  patch: { endDate: null },
});
assert.equal((tripClear as any)?.patch?.endDate, null, "an edit patch can explicitly clear endDate back to a single day");

const tripSummary = plannerEventSummary({
  id: "trip-2",
  title: "Trip to Miami",
  category: "personal",
  date: "2026-07-10",
  endDate: "2026-07-14",
  start: "00:00",
  end: "23:59",
  allDay: true,
  recurrence: "none",
} as any);
assert.equal(tripSummary.endDate, "2026-07-14", "plannerEventSummary surfaces endDate so the model can see an existing span, not just a single all-day day");

console.log("AI self-test passed");
