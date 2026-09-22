import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { SchedEvent } from "../src/lib/types";
import { validatePlannerChanges, validateScheduleCandidate } from "../src/lib/scheduleSafety";

const day = "2026-08-24";
let passed = 0;

function event(id: string, overrides: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Event",
    category: "personal",
    date: day,
    start: "09:00",
    end: "10:00",
    recurrence: "none",
    ...overrides,
  };
}

function candidate(overrides: Partial<SchedEvent> = {}): Omit<SchedEvent, "id"> {
  const { id: _id, ...rest } = event("candidate", overrides);
  return rest;
}

function check(name: string, actual: boolean, expected: boolean): void {
  assert.equal(actual, expected, name);
  passed += 1;
}

// A half-hour gap is a valid candidate when it does not damage the day.
check(
  "fits in a real gap",
  validateScheduleCandidate([
    event("a", { start: "09:00", end: "10:00" }),
    event("b", { start: "10:30", end: "12:00" }),
  ], candidate({ title: "Buffer", start: "10:00", end: "10:30" })).safe,
  true,
);

// Check every pair, including nested events, instead of only adjacent rows.
check(
  "rejects nested overlap",
  validateScheduleCandidate([
    event("long", { start: "09:00", end: "12:00" }),
    event("short", { start: "10:00", end: "11:00" }),
  ], candidate({ title: "New", start: "10:30", end: "11:30" })).safe,
  false,
);

check(
  "rejects an exact duplicate",
  validateScheduleCandidate([event("existing", { title: "Lunch", start: "12:00", end: "13:00" })], candidate({ title: "Lunch", start: "12:00", end: "13:00" })).safe,
  false,
);

check(
  "rejects a duplicate-like event even when category differs",
  validateScheduleCandidate([event("existing", { title: "Lunch", category: "personal", start: "12:00", end: "13:00" })], candidate({ title: "Lunch", category: "school", start: "12:00", end: "13:00" })).safe,
  false,
);

// Inferred all-day items and reminders are metadata, not 24-hour blockers.
check(
  "all-day and reminder entries do not block timed work",
  validateScheduleCandidate([
    event("holiday", { title: "Holiday", allDay: true }),
    event("reminder", { title: "Call", reminder: true, start: "00:00", end: "00:01" }),
  ], candidate({ title: "Meeting", start: "09:00", end: "10:00" })).safe,
  true,
);

// A shared projection is visible context but cannot make the recipient's own
// schedule look busy or create a false collision.
const sharedProjection = { ...event("shared", { title: "Friend's event", start: "09:00", end: "12:00" }), shareId: "share-1", shareOwnerUid: "other-user" } as SchedEvent;
check(
  "shared projections do not become personal collisions",
  validateScheduleCandidate([sharedProjection], candidate({ title: "My meeting", start: "10:00", end: "11:00" })).safe,
  true,
);

check(
  "recurring occurrences block a collision away from the series anchor",
  validateScheduleCandidate([
    event("weekly", { title: "Weekly lab", recurrence: "weekly", recurrenceEnd: "2026-10-31" }),
  ], candidate({ title: "Interview", date: "2026-08-31", start: "09:15", end: "10:15" })).safe,
  false,
);

check(
  "adding a recurring series checks its future occurrences",
  validateScheduleCandidate([
    event("future", { title: "Exam", date: dayjs().add(7, "day").format("YYYY-MM-DD"), start: "13:00", end: "15:00" }),
  ], candidate({ title: "Weekly study", date: dayjs().format("YYYY-MM-DD"), recurrence: "weekly", recurrenceEnd: dayjs().add(60, "day").format("YYYY-MM-DD"), start: "14:00", end: "15:00" })).safe,
  false,
);

check(
  "editing a recurring series checks every changed occurrence",
  validatePlannerChanges([
    event("weekly", { title: "Weekly lab", date: dayjs().format("YYYY-MM-DD"), recurrence: "weekly", recurrenceEnd: dayjs().add(60, "day").format("YYYY-MM-DD"), start: "09:00", end: "10:00" }),
    event("future", { title: "Interview", date: dayjs().add(7, "day").format("YYYY-MM-DD"), start: "10:30", end: "11:30" }),
  ], [{ type: "edit", id: "weekly", patch: { start: "10:45", end: "11:45" } }]).safe,
  false,
);

check(
  "received recurring projections never become personal collisions",
  validateScheduleCandidate([
    { ...event("shared-weekly", { title: "Friend's weekly shift", recurrence: "weekly", recurrenceEnd: "2026-10-31", start: "09:00", end: "12:00" }), shareId: "share-weekly", shareOwnerUid: "friend" } as SchedEvent,
  ], candidate({ title: "My meeting", date: "2026-08-31", start: "10:00", end: "11:00" })).safe,
  true,
);

const rotationCycle = {
  id: "cycle-ab",
  name: "A/B days",
  dayLabels: ["A", "B"],
  anchorDate: day,
  skipWeekends: false,
};
const rotatingClass = event("rotation-class", {
  title: "A-day class",
  rotationCycleId: rotationCycle.id,
  rotationDayIndex: 0,
  recurrenceEnd: "2026-10-31",
});
check(
  "rotation-day occurrences block collisions away from their anchor",
  validateScheduleCandidate(
    [rotatingClass],
    candidate({ title: "Interview", date: "2026-08-26", start: "09:15", end: "10:15" }),
    { expansionOptions: { rotationCycles: [rotationCycle] } },
  ).safe,
  false,
);

check(
  "school breaks suppress rotation-day collision targets",
  validateScheduleCandidate(
    [rotatingClass],
    candidate({ title: "Interview", date: "2026-08-26", start: "09:15", end: "10:15" }),
    {
      expansionOptions: {
        rotationCycles: [rotationCycle],
        breaks: [{ id: "break", label: "School closed", startDate: "2026-08-26", endDate: "2026-08-26" }],
      },
    },
  ).safe,
  true,
);

check(
  "pending device deletion does not reserve a future slot",
  validateScheduleCandidate([
    event("deleting", { title: "Deleted elsewhere", date: "2026-08-31", start: "10:00", end: "11:00", deviceDeletePending: true }),
  ], candidate({ title: "Replacement", date: "2026-08-31", start: "10:00", end: "11:00" })).safe,
  true,
);

check(
  "rejects an edit that creates a conflict",
  validatePlannerChanges([
    event("a", { start: "09:00", end: "10:00" }),
    event("b", { start: "11:00", end: "12:00" }),
  ], [{ type: "edit", id: "b", patch: { start: "09:30", end: "11:00" } }]).safe,
  false,
);

check(
  "rejects a missing edit target",
  validatePlannerChanges([], [{ type: "edit", id: "missing", patch: { start: "09:00", end: "10:00" } }]).safe,
  false,
);

check(
  "rejects invalid reversed times",
  validateScheduleCandidate([], candidate({ start: "14:00", end: "13:00" })).safe,
  false,
);

check(
  "rejects out-of-range clock values",
  validateScheduleCandidate([], candidate({ start: "24:00", end: "25:00" })).safe,
  false,
);

check(
  "rejects impossible dates even for all-day metadata",
  validateScheduleCandidate([], candidate({ date: "2026-02-31", allDay: true })).safe,
  false,
);

check(
  "rejects non-ISO dates",
  validateScheduleCandidate([], candidate({ date: "08/24/2026", reminder: true })).safe,
  false,
);

check(
  "blocks editing a received shared projection",
  validatePlannerChanges([
    { ...sharedProjection },
  ], [{ type: "edit", id: sharedProjection.id, patch: { start: "12:00", end: "13:00" } }]).safe,
  false,
);

check(
  "blocks deleting a received shared projection",
  validatePlannerChanges([
    { ...sharedProjection },
  ], [{ type: "delete", id: sharedProjection.id }]).safe,
  false,
);

check(
  "blocks editing an event pending device deletion",
  validatePlannerChanges([
    event("pending", { deviceDeletePending: true }),
  ], [{ type: "edit", id: "pending", patch: { notes: "resurrect me" } }]).safe,
  false,
);

check(
  "rejects an edit that creates a duplicate",
  validatePlannerChanges([
    event("lunch", { title: "Lunch", start: "12:00", end: "13:00" }),
    event("meeting", { title: "Meeting", start: "14:00", end: "15:00" }),
  ], [{ type: "edit", id: "meeting", patch: { title: "Lunch", start: "12:00", end: "13:00" } }]).safe,
  false,
);

check(
  "cancelled and received shared copies do not cause duplicate rejection",
  validateScheduleCandidate([
    event("cancelled", { title: "Lunch", start: "12:00", end: "13:00", cancelled: true }),
    { ...event("shared-copy", { title: "Lunch", start: "12:00", end: "13:00" }), shareId: "share-2", shareOwnerUid: "friend" } as SchedEvent,
  ], candidate({ title: "Lunch", start: "12:00", end: "13:00" })).safe,
  true,
);

// A buffer must not be the last straw on a day that is already too full.
check(
  "rejects a buffer that overloads a packed day",
  validateScheduleCandidate([
    event("one", { start: "08:00", end: "12:00" }),
    event("two", { start: "13:00", end: "17:00" }),
    event("three", { start: "18:00", end: "22:00" }),
  ], candidate({ title: "Commute buffer", start: "22:00", end: "22:30" }), { maxBufferDayMinutes: 12 * 60 }).safe,
  false,
);

check(
  "allows a normal non-buffer event under the regular daily cap",
  validateScheduleCandidate([
    event("one", { start: "08:00", end: "12:00" }),
    event("two", { start: "13:00", end: "17:00" }),
  ], candidate({ title: "Dinner", start: "18:00", end: "19:00" })).safe,
  true,
);

check(
  "allows a harmless edit on an already overloaded day",
  validatePlannerChanges([
    event("long", { title: "Long shift", start: "07:00", end: "22:00" }),
  ], [{ type: "edit", id: "long", patch: { notes: "Bring lunch" } }]).safe,
  true,
);

check(
  "allows editing metadata on an existing buffer without reapplying buffer caps",
  validatePlannerChanges([
    event("buffer", { title: "Commute buffer", start: "07:00", end: "20:00" }),
  ], [{ type: "edit", id: "buffer", patch: { notes: "Train instead of bus" } }]).safe,
  true,
);

check(
  "keeps buffer caps scoped to the date that receives the buffer",
  validatePlannerChanges([
    event("day-one", { start: "09:00", end: "10:00" }),
    event("day-two", { date: "2026-08-25", start: "07:00", end: "19:00" }),
  ], [
    { type: "add", event: candidate({ title: "Commute buffer", start: "10:00", end: "10:30" }) },
    { type: "add", event: candidate({ title: "Dinner", date: "2026-08-25", start: "19:00", end: "19:30" }) },
  ]).safe,
  true,
);

check(
  "allows a change that reduces an existing overload",
  validatePlannerChanges([
    event("long", { start: "07:00", end: "22:00" }),
  ], [{ type: "edit", id: "long", patch: { end: "21:00" } }]).safe,
  true,
);

// Protect against a mathematically small buffer making one day much heavier
// than the rest of the week.
check(
  "rejects a materially imbalanced buffer day",
  validateScheduleCandidate([
    event("heavy-1", { start: "08:00", end: "13:00" }),
    event("heavy-2", { start: "14:00", end: "19:00" }),
    event("other-1", { date: "2026-08-25", start: "09:00", end: "10:00" }),
    event("other-2", { date: "2026-08-26", start: "09:00", end: "10:00" }),
  ], candidate({ title: "Commute buffer", start: "19:00", end: "19:30" }), { maxBufferDayMinutes: 12 * 60 }).safe,
  false,
);

console.log(`schedule safety self-test passed (${passed} cases)`);
