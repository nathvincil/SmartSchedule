import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { SchedEvent } from "../src/lib/types";
import { expandEvents } from "../src/lib/date";
import { detachedRecurringOccurrenceDraft, detachRecurringOccurrencePatch, recurringOccurrenceDonePatch, recurringSeriesDonePatch } from "../src/lib/recurrenceScope";

const start = "2026-06-01";
const second = "2026-06-08";
const third = "2026-06-15";

function event(patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id: "series",
    title: "Lab",
    category: "school",
    date: start,
    start: "09:00",
    end: "10:00",
    recurrence: "weekly",
    recurrenceEnd: third,
    ...patch,
  };
}

function expandedDone(events: SchedEvent[]): Record<string, boolean> {
  return Object.fromEntries(
    expandEvents(events, dayjs(start).startOf("day"), dayjs(third).endOf("day"))
      .map((occurrence) => [occurrence.date, !!occurrence.done]),
  );
}

let series = event();
assert.deepEqual(expandedDone([series]), {
  [start]: false,
  [second]: false,
  [third]: false,
}, "recurring series should start with every occurrence open");

series = { ...series, ...recurringOccurrenceDonePatch(series, second, true) };
assert.deepEqual(series.doneDates, [second], "marking one occurrence done should write only that date");
assert.deepEqual(expandedDone([series]), {
  [start]: false,
  [second]: true,
  [third]: false,
}, "one occurrence done should not mark the rest of the series done");

series = { ...series, ...recurringOccurrenceDonePatch(series, second, false) };
assert.deepEqual(series.doneDates, [], "marking an open-series occurrence not done should clear its done override");
assert.deepEqual(series.undoneDates, [second], "marking it not done should retain an inverse sync tombstone");
assert.equal(expandedDone([series])[second], false, "the sync tombstone must not change local completion behavior");

series = { ...series, ...recurringOccurrenceDonePatch(series, second, true) };
assert.deepEqual(series.undoneDates, [], "marking the occurrence done again should clear the inverse tombstone");

series = { ...series, ...recurringSeriesDonePatch(true) };
assert.equal(series.done, true, "whole-series done should set the series default");
assert.deepEqual(series.doneDates, [], "whole-series done should clear stale done-date overrides");
assert.deepEqual(expandedDone([series]), {
  [start]: true,
  [second]: true,
  [third]: true,
}, "whole-series done should mark every occurrence done");

series = { ...series, ...recurringOccurrenceDonePatch(series, second, false) };
assert.deepEqual(series.undoneDates, [second], "undoing one date after whole-series done should record a not-done exception");
assert.deepEqual(expandedDone([series]), {
  [start]: true,
  [second]: false,
  [third]: true,
}, "one not-done exception should leave the rest of a done series completed");

series = { ...series, ...recurringOccurrenceDonePatch(series, second, true) };
assert.deepEqual(series.undoneDates, [], "marking that exception done again should clear it");
assert.deepEqual(expandedDone([series]), {
  [start]: true,
  [second]: true,
  [third]: true,
}, "clearing the exception should restore all occurrences to done");

series = {
  ...series,
  doneDates: [second],
  undoneDates: [third],
  ...detachRecurringOccurrencePatch({ ...series, doneDates: [second], undoneDates: [third] }, second),
};
const detached = event({ id: "detached", date: second, recurrence: "none", cancelled: true, done: false });
const expanded = expandEvents([series, detached], dayjs(start).startOf("day"), dayjs(third).endOf("day"));
assert(!expanded.some((occurrence) => occurrence.id === "series" && occurrence.date === second), "detaching should exclude the original occurrence date");
assert(expanded.some((occurrence) => occurrence.id === "detached" && occurrence.date === second && occurrence.cancelled), "detached cancelled occurrence should remain visible as its own event");
assert(!series.doneDates?.includes(second), "detaching should remove stale done override for the detached date");
assert(!series.undoneDates?.includes(second), "detaching should remove stale not-done override for the detached date");

const cancelledOneOff = detachedRecurringOccurrenceDraft(event(), { date: second, cancelled: true, done: false });
assert.equal(cancelledOneOff.date, second, "detached one-off keeps the selected occurrence date");
assert.equal(cancelledOneOff.recurrence, "none", "detached one-off must not keep the series recurrence");
assert.equal(cancelledOneOff.cancelled, true, "detached one-off carries the selected status patch");
assert.equal("id" in cancelledOneOff, false, "detached one-off should not reuse the series id");
assert.equal("exDates" in cancelledOneOff, false, "detached one-off should not carry series exclusion dates");
assert.equal("doneDates" in cancelledOneOff, false, "detached one-off should not carry series done overrides");
assert.equal("undoneDates" in cancelledOneOff, false, "detached one-off should not carry series undone overrides");

console.log("recurrence-scope self-test passed");
