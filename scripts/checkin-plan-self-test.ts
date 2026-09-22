import assert from "node:assert/strict";
import type { SchedEvent } from "../src/lib/types";
import { areCheckInSuggestedChangesAllowed, buildCheckInEventPlan, isCheckInTrackableEvent, isValidCheckInMoveDate } from "../src/lib/checkInPlan";

const today = "2026-08-24";
const tomorrow = "2026-08-25";

for (const invalidMoveDate of ["", "2026-8-25", "2026-02-29", "not-a-date", "2026-08-23", today]) {
  assert.equal(isValidCheckInMoveDate(invalidMoveDate, today), false, `invalid/non-future move date must be rejected: ${invalidMoveDate}`);
}
assert.equal(isValidCheckInMoveDate(tomorrow, today), true, "tomorrow is a valid move target");
assert.equal(isValidCheckInMoveDate("2028-02-29", "2028-02-28"), true, "a real future leap day is valid");

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Class",
    category: "school",
    date: today,
    start: "09:00",
    end: "10:00",
    recurrence: "none",
    ...patch,
  };
}

function newEvent(patch: Partial<SchedEvent> = {}): Omit<SchedEvent, "id"> {
  const { id: _id, ...draft } = event("draft", patch);
  return draft;
}

const own = event("own");
const safeMove = buildCheckInEventPlan({
  events: [own],
  occurrences: [own],
  doneIds: new Set(),
  moveMissedTo: tomorrow,
});
assert.equal(safeMove.rescheduleApplied, true, "a missed event should move into a genuinely open day");
assert.deepEqual(safeMove.changes, [{ type: "edit", id: "own", patch: { done: false, date: tomorrow } }]);

const blocker = event("blocker", { date: tomorrow, title: "Exam", start: "09:30", end: "11:00" });
const blockedMove = buildCheckInEventPlan({
  events: [own, blocker],
  occurrences: [own],
  doneIds: new Set(),
  moveMissedTo: tomorrow,
});
assert.equal(blockedMove.rescheduleApplied, false, "a selected day must not be allowed to create a collision");
assert.deepEqual(blockedMove.changes, [{ type: "edit", id: "own", patch: { done: false } }], "an unsafe move must leave the date untouched");

for (const nonFutureDate of [today, "2026-08-23"]) {
  const nonFutureMove = buildCheckInEventPlan({
    events: [own],
    occurrences: [own],
    doneIds: new Set(),
    moveMissedTo: nonFutureDate,
  });
  assert.equal(nonFutureMove.rescheduleApplied, false, "Daily Reset must never move unfinished work to today or the past");
  assert.ok(nonFutureMove.rescheduleSafety?.issues.includes("non_future_target"));
}

const first = event("first", { start: "09:00", end: "10:00" });
const second = event("second", { start: "09:30", end: "10:30" });
const mutuallyBlocked = buildCheckInEventPlan({
  events: [first, second],
  occurrences: [first, second],
  doneIds: new Set(),
  moveMissedTo: tomorrow,
});
assert.equal(mutuallyBlocked.rescheduleApplied, false, "missed events must also be checked against one another on the target day");

const series = event("series", { recurrence: "weekly", recurrenceEnd: "2026-09-30" });
const recurringMove = buildCheckInEventPlan({
  events: [series],
  occurrences: [series],
  doneIds: new Set(),
  moveMissedTo: tomorrow,
});
assert.equal(recurringMove.rescheduleApplied, true, "one recurring occurrence should be detachable and movable");
assert.equal(recurringMove.changes.length, 2, "moving a recurring occurrence should edit the series and add one detached event");
assert.equal(recurringMove.changes[0].type, "edit");
assert.ok(recurringMove.changes[0].type === "edit" && recurringMove.changes[0].patch.exDates?.includes(today), "the source occurrence must be excluded from its series");
assert.ok(recurringMove.changes[1].type === "add" && recurringMove.changes[1].event.date === tomorrow && recurringMove.changes[1].event.recurrence === "none", "the moved occurrence must become a one-off on the target date");

const recurringCollision = buildCheckInEventPlan({
  events: [series],
  occurrences: [series],
  doneIds: new Set(),
  moveMissedTo: "2026-08-31",
});
assert.equal(recurringCollision.rescheduleApplied, false, "a moved occurrence must not duplicate the series' existing target-day occurrence");

const staleSeries = event("series", { recurrence: "weekly", recurrenceEnd: "2026-09-30", exDates: [today] });
const stalePlan = buildCheckInEventPlan({
  events: [staleSeries],
  occurrences: [series],
  doneIds: new Set(),
  moveMissedTo: tomorrow,
});
assert.equal(stalePlan.changes.length, 0, "a stale open sheet must not resurrect a removed recurring occurrence");

const shared = { ...event("shared"), shareId: "share-1", shareOwnerUid: "friend" } as SchedEvent;
const ignored = [
  event("cancelled", { cancelled: true }),
  event("all-day", { allDay: true }),
  event("reminder", { reminder: true }),
  event("pending-delete", { deviceDeletePending: true }),
  shared,
];
assert.deepEqual(ignored.map(isCheckInTrackableEvent), [false, false, false, false, false], "metadata, pending deletions, and received shared projections must not become check-in tasks");
const ignoredPlan = buildCheckInEventPlan({ events: ignored, occurrences: ignored, doneIds: new Set() });
assert.equal(ignoredPlan.changes.length, 0, "ignored rows must never be modified by a check-in");

const sharedBlocker = { ...event("shared-blocker", { date: tomorrow, start: "09:00", end: "10:00" }), shareId: "share-2", shareOwnerUid: "friend" } as SchedEvent;
const sharedDoesNotBlock = buildCheckInEventPlan({
  events: [own, sharedBlocker],
  occurrences: [own],
  doneIds: new Set(),
  moveMissedTo: tomorrow,
});
assert.equal(sharedDoesNotBlock.rescheduleApplied, true, "a friend's visible shared event must not become the user's personal collision");

assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "edit", id: "own", patch: { date: tomorrow, start: "10:00", end: "11:00", reminderLeadMinutes: 30 } },
]), true, "Daily Reset may adjust timing and reminder lead time");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: newEvent({ title: "Prep buffer for Class", recurrence: "none" }) },
  { type: "add", event: newEvent({ title: "Pack notes", reminder: true, recurrence: "none" }) },
]), true, "Daily Reset may add clearly identified buffers and reminder metadata");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "delete", id: "own" },
]), false, "Daily Reset must never delete calendar data");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "edit", id: "own", patch: { title: "Surprise rename" } },
]), false, "Daily Reset must not rewrite unrelated event fields");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "edit", id: "own", patch: { recurrence: "daily" } },
]), false, "Daily Reset must not create or rewrite recurrence rules");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: newEvent({ title: "Unexpected appointment", recurrence: "none" }) },
]), false, "Daily Reset must not invent ordinary calendar events");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: { ...newEvent({ title: "Prep buffer for Class", recurrence: "none" }), shareId: "share-3", shareOwnerUid: "friend" } },
]), false, "Daily Reset must not inject shared metadata or projections");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: { ...newEvent({ title: "Prep buffer for Class", recurrence: "none" }), tasks: [{ id: "hidden", text: "Unrelated mutation", done: false }] } },
]), false, "Daily Reset buffers must not smuggle unrelated event fields into the calendar");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: { ...newEvent({ title: "Pack notes", reminder: true, recurrence: "none" }), done: true } },
]), false, "Daily Reset reminders must not be pre-completed or carry unsupported state");

assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "edit", id: "own", patch: { start: "10:00" } },
]), false, "Daily Reset must never produce a half-updated time range");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "edit", id: "own", patch: { reminderLeadMinutes: -5 } },
]), false, "Daily Reset must reject negative reminder lead times");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "edit", id: "own", patch: { reminderLeadMinutes: 8 * 24 * 60 } },
]), false, "Daily Reset must reject reminders more than one week early");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "edit", id: "own", patch: { date: tomorrow } },
], { lockedEventIds: new Set(["own"]) }), false, "the model must not move an event already rescheduled by the local flow");

const morningClass = event("morning-class", { title: "Calculus", date: tomorrow, start: "09:00", end: "10:00" });
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: newEvent({ title: "Prep buffer for Calculus", date: tomorrow, start: "08:30", end: "09:00", recurrence: "none" }) },
], { events: [morningClass] }), true, "a short buffer tied to a real event may be proposed");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: newEvent({ title: "Prep buffer for Imaginary meeting", date: tomorrow, start: "08:30", end: "09:00", recurrence: "none" }) },
], { events: [morningClass] }), false, "a buffer must name a real calendar event");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: newEvent({ title: "Prep buffer for Calculus", date: tomorrow, start: "10:00", end: "10:30", recurrence: "none" }) },
], { events: [morningClass] }), false, "a prep buffer must occur before its target event");
assert.equal(areCheckInSuggestedChangesAllowed([
  { type: "add", event: newEvent({ title: "Prep buffer for Calculus", date: tomorrow, start: "08:30", end: "09:00", allDay: true, recurrence: "none" }) },
], { events: [morningClass] }), false, "all-day metadata must never masquerade as a travel or prep buffer");

const heavyDay = event("heavy-day", {
  title: "Long shift",
  date: tomorrow,
  start: "00:00",
  end: "13:30",
});
const overloadedMove = buildCheckInEventPlan({
  events: [own, heavyDay],
  occurrences: [own],
  doneIds: new Set(),
  moveMissedTo: tomorrow,
});
assert.equal(overloadedMove.rescheduleApplied, false, "a move that makes the target day materially overloaded must be rejected even without an overlap");

console.log("check-in plan self-test passed");
