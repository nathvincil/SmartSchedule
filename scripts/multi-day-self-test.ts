import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { SchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { multiDaySpanDates, isExplicitMultiDaySpan, buildMultiDaySpanIndex } = await import("../src/lib/multiDay");
const { sanitizeEventDraft, sanitizeEventEndDate, MULTI_DAY_MAX_SPAN_DAYS } = await import("../src/lib/eventSanitize");
const { conflictsFor } = await import("../src/lib/date");
const { findScheduleConflicts } = await import("../src/lib/cloudSync");
const { timeBounds } = await import("../src/lib/calendarSync");
const { useStore } = await import("../src/lib/store");

function baseEvent(overrides: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id: overrides.id || "e1",
    title: "Event",
    category: "work",
    date: "2026-07-10",
    start: "09:00",
    end: "10:00",
    ...overrides,
  } as SchedEvent;
}

function trip(overrides: Partial<SchedEvent> = {}): SchedEvent {
  return baseEvent({
    id: "trip",
    title: "Trip to Miami",
    allDay: true,
    date: "2026-07-10",
    endDate: "2026-07-14",
    color: "#ff0000",
    ...overrides,
  });
}

// ── multiDaySpanDates ────────────────────────────────────────────────────────
assert.deepEqual(multiDaySpanDates("2026-07-10", "2026-07-14"), ["2026-07-10", "2026-07-11", "2026-07-12", "2026-07-13", "2026-07-14"], "inclusive date range, 5 days");
assert.deepEqual(multiDaySpanDates("2026-07-10", "2026-07-10"), ["2026-07-10"], "same start/end collapses to a single day");
assert.deepEqual(multiDaySpanDates("2026-07-10", "2026-07-05"), ["2026-07-10"], "a backwards endDate falls back to just the start day");

// ── isExplicitMultiDaySpan ──────────────────────────────────────────────────
assert.equal(isExplicitMultiDaySpan(trip()), true, "allDay + endDate past date is a span");
assert.equal(isExplicitMultiDaySpan(trip({ endDate: "2026-07-10" })), false, "endDate equal to date is not a span");
assert.equal(isExplicitMultiDaySpan({ ...trip(), allDay: false }), false, "a timed event is never a span regardless of endDate");
assert.equal(isExplicitMultiDaySpan({ ...trip(), reminder: true }), false, "a reminder is never a span");

// ── sanitizeEventEndDate / sanitizeEventDraft ───────────────────────────────
assert.equal(sanitizeEventEndDate("2026-07-14", "2026-07-10", true), "2026-07-14", "a valid later end date is kept");
assert.equal(sanitizeEventEndDate("2026-07-10", "2026-07-10", true), undefined, "an end date equal to the start date is dropped (not a span)");
assert.equal(sanitizeEventEndDate("2026-07-05", "2026-07-10", true), undefined, "an end date before the start date is dropped");
assert.equal(sanitizeEventEndDate("2026-07-14", "2026-07-10", false), undefined, "an end date on a non-all-day draft is always dropped");
assert.equal(sanitizeEventEndDate("not-a-date", "2026-07-10", true), undefined, "garbage input is dropped");
assert.ok(MULTI_DAY_MAX_SPAN_DAYS < 67, "sanity check: the fixture below is meant to exceed the cap");
assert.equal(sanitizeEventEndDate("2026-09-15", "2026-07-10", true), undefined, "a 67-day span far beyond the cap is dropped");
{
  const draft = sanitizeEventDraft({ title: "Trip", date: "2026-07-10", allDay: true, endDate: "2026-07-14" });
  assert.equal(draft.endDate, "2026-07-14", "sanitizeEventDraft preserves a valid multi-day span");
  const singleDay = sanitizeEventDraft({ title: "Errand", date: "2026-07-10", allDay: true, endDate: "2026-07-10" });
  assert.equal(singleDay.endDate, undefined, "sanitizeEventDraft drops a same-day endDate");
  const timed = sanitizeEventDraft({ title: "Meeting", date: "2026-07-10", start: "09:00", end: "10:00", endDate: "2026-07-14" });
  assert.equal(timed.endDate, undefined, "sanitizeEventDraft drops endDate on a timed (non-all-day) event");
  const overnight = sanitizeEventDraft({ title: "Late shift", date: "2026-07-10", start: "22:00", end: "06:00" });
  assert.equal(overnight.end, "23:00", "unsupported overnight ranges are repaired instead of entering the same-day event model");
}

// ── Manual Add Event path ───────────────────────────────────────────────────
{
  useStore.setState({ events: [] });
  const id = useStore.getState().addEvent({
    title: "Conference",
    category: "school",
    date: "2026-07-10",
    start: "00:00",
    end: "23:59",
    allDay: true,
    endDate: "2026-07-12",
  });
  const created = useStore.getState().events.find((event) => event.id === id)!;
  assert.equal(created.endDate, "2026-07-12", "manual Add Event payload stores the selected end date");
  assert.equal(isExplicitMultiDaySpan(created), true, "manual Add Event payload creates a real explicit multi-day span");

  useStore.getState().updateEvent(id, { allDay: undefined, start: "09:00", end: "10:00" });
  const timedAgain = useStore.getState().events.find((event) => event.id === id)!;
  assert.equal(timedAgain.endDate, undefined, "editing a multi-day event back to timed clears the span");
}

// ── buildMultiDaySpanIndex: explicit spans ──────────────────────────────────
{
  const events = [trip(), baseEvent({ id: "timed", date: "2026-07-12" })];
  const index = buildMultiDaySpanIndex(events, "2026-07-01", "2026-07-31");
  for (const date of ["2026-07-10", "2026-07-11", "2026-07-12", "2026-07-13", "2026-07-14"]) {
    assert.equal(index.get(date)?.title, "Trip to Miami", `${date} is covered by the span`);
  }
  assert.equal(index.get("2026-07-09"), undefined, "the day before the span is not covered");
  assert.equal(index.get("2026-07-15"), undefined, "the day after the span is not covered");
}
{
  // Range clipping: only dates inside [from, to] appear, even though the span extends past it.
  const index = buildMultiDaySpanIndex([trip()], "2026-07-12", "2026-07-13");
  assert.deepEqual([...index.keys()].sort(), ["2026-07-12", "2026-07-13"], "the index only contains dates within the requested range");
}
{
  const cancelledTrip = trip({ cancelled: true });
  const index = buildMultiDaySpanIndex([cancelledTrip], "2026-07-01", "2026-07-31");
  assert.equal(index.size, 0, "a cancelled span contributes no covered days");
}
{
  // Two explicit spans overlapping the same day: the earlier-starting one wins, deterministically.
  const earlier = trip({ id: "a", title: "Earlier trip", date: "2026-07-08", endDate: "2026-07-12" });
  const later = trip({ id: "b", title: "Later trip", date: "2026-07-10", endDate: "2026-07-16" });
  const index = buildMultiDaySpanIndex([earlier, later], "2026-07-01", "2026-07-31");
  assert.equal(index.get("2026-07-11")?.title, "Earlier trip", "the earlier-started span wins on an overlapping day");
  assert.equal(index.get("2026-07-15")?.title, "Later trip", "a day only the later span covers still resolves to it");
}

// ── buildMultiDaySpanIndex: inferred device-calendar spans ──────────────────
function deviceDay(nativeId: string, date: string, title = "Conference"): SchedEvent {
  return baseEvent({ id: `device:${nativeId}:${date}:00:00`, title, date, allDay: true, origin: "device" });
}
{
  const events = [deviceDay("native1", "2026-08-01"), deviceDay("native1", "2026-08-02"), deviceDay("native1", "2026-08-03")];
  const index = buildMultiDaySpanIndex(events, "2026-08-01", "2026-08-31");
  assert.equal(index.get("2026-08-01")?.title, "Conference", "a run of contiguous same-native-id device mirrors reads as one span (day 1)");
  assert.equal(index.get("2026-08-02")?.title, "Conference", "…day 2");
  assert.equal(index.get("2026-08-03")?.title, "Conference", "…day 3");
  assert.equal(index.get("2026-08-01")?.explicit, false, "an inferred device span is marked non-explicit");
}
{
  // A gap breaks the run: two separate single days, neither long enough to be a span.
  const events = [deviceDay("native2", "2026-08-01"), deviceDay("native2", "2026-08-05")];
  const index = buildMultiDaySpanIndex(events, "2026-08-01", "2026-08-31");
  assert.equal(index.size, 0, "non-contiguous device mirrors never merge into a span");
}
{
  // Same nativeId but a different title on one day: that day doesn't join the run.
  const events = [deviceDay("native3", "2026-08-01", "Retreat"), deviceDay("native3", "2026-08-02", "Retreat"), deviceDay("native3", "2026-08-03", "Unrelated")];
  const index = buildMultiDaySpanIndex(events, "2026-08-01", "2026-08-31");
  assert.equal(index.get("2026-08-01")?.title, "Retreat", "the matching-title run still forms a 2-day span");
  assert.equal(index.get("2026-08-03"), undefined, "a same-day mismatched title never joins the run as a single day");
}
{
  // Explicit always wins over inferred, even if the inferred one "started" earlier.
  const deviceSpan = [deviceDay("native4", "2026-07-10"), deviceDay("native4", "2026-07-11"), deviceDay("native4", "2026-07-12")];
  const explicitSpan = trip({ id: "explicit", title: "My real trip", date: "2026-07-11", endDate: "2026-07-13" });
  const index = buildMultiDaySpanIndex([...deviceSpan, explicitSpan], "2026-07-01", "2026-07-31");
  assert.equal(index.get("2026-07-11")?.title, "My real trip", "an explicit span outranks an overlapping inferred device span");
}

// ── Regression: a multi-day span never flags a false conflict ──────────────
// This is the user-facing requirement ("without flagging stupid conflict or overlap").
// It holds by construction (see src/lib/date.ts:conflictsFor / cloudSync.ts:findScheduleConflicts,
// both of which already exclude allDay items entirely) — these tests lock that guarantee in.
{
  // findScheduleConflicts scans a fixed window around the real wall-clock "now"
  // (see cloudSync.ts), so these fixtures must land inside that window rather than
  // using the fixed 2026-07 dates used above (which are purely for the pure,
  // clock-independent buildMultiDaySpanIndex/conflictsFor-by-exact-date checks).
  const spanStart = dayjs().add(5, "day").format("YYYY-MM-DD");
  const spanEnd = dayjs().add(9, "day").format("YYYY-MM-DD");
  const midSpanDate = dayjs().add(7, "day").format("YYYY-MM-DD");
  const span = trip({ date: spanStart, endDate: spanEnd });
  const midSpanEvent = baseEvent({ id: "study", title: "Study block", date: midSpanDate, start: "10:00", end: "11:00" });
  const all = [span, midSpanEvent];
  const conflicts = conflictsFor({ id: midSpanEvent.id, date: midSpanEvent.date, start: midSpanEvent.start, end: midSpanEvent.end }, all);
  assert.deepEqual(conflicts, [], "a normal event on day 3 of a 5-day span never conflicts with the span itself");

  const scheduled = findScheduleConflicts(all, 30);
  assert.deepEqual(scheduled, [], "the schedule-wide conflict scan never flags the span against a lone event inside it");
}
{
  // The span coexisting with TWO genuinely overlapping timed events on the same
  // in-span day: real conflicts between those two must still be caught — the span
  // must not accidentally suppress real overlap detection for everyone else that day.
  const spanStart = dayjs().add(5, "day").format("YYYY-MM-DD");
  const spanEnd = dayjs().add(9, "day").format("YYYY-MM-DD");
  const midSpanDate = dayjs().add(7, "day").format("YYYY-MM-DD");
  const span = trip({ date: spanStart, endDate: spanEnd });
  const a = baseEvent({ id: "a", title: "Meeting A", date: midSpanDate, start: "10:00", end: "11:00" });
  const b = baseEvent({ id: "b", title: "Meeting B", date: midSpanDate, start: "10:30", end: "11:30" });
  const all = [span, a, b];
  const conflicts = conflictsFor({ id: a.id, date: a.date, start: a.start, end: a.end }, all);
  assert.deepEqual(conflicts.map((c) => c.id), ["b"], "a real overlap between two timed events inside the span is still caught");
  const scheduled = findScheduleConflicts(all, 30);
  assert.equal(scheduled.length, 1, "the schedule-wide scan finds exactly the one real conflict, not the span");
}

// ── timeBounds: device-calendar export mapping ──────────────────────────────
{
  const single = timeBounds({ date: "2026-07-10", start: "00:00", end: "23:59", allDay: true });
  assert.equal(single.endMs - single.startMs, 24 * 60 * 60 * 1000, "a single-day all-day event still exports as exactly one day (unchanged behavior)");

  const span = timeBounds({ date: "2026-07-10", start: "00:00", end: "23:59", allDay: true, endDate: "2026-07-14" });
  assert.equal(span.endMs - span.startMs, 5 * 24 * 60 * 60 * 1000, "a 5-day span exports with an exclusive end 5 days after the start (EventKit/CalendarContract convention)");

  const timed = timeBounds({ date: "2026-07-10", start: "09:00", end: "10:00", allDay: false });
  assert.equal(timed.endMs - timed.startMs, 60 * 60 * 1000, "a timed event's bounds are unaffected by the endDate field");
}

// ── Stress / edge cases ──────────────────────────────────────────────────────

// Cap boundary: exactly at the limit is fine, one day past it is not.
{
  const atCap = dayjs("2026-07-10").add(MULTI_DAY_MAX_SPAN_DAYS, "day").format("YYYY-MM-DD");
  const overCap = dayjs("2026-07-10").add(MULTI_DAY_MAX_SPAN_DAYS + 1, "day").format("YYYY-MM-DD");
  assert.equal(sanitizeEventEndDate(atCap, "2026-07-10", true), atCap, "a span exactly at the cap is accepted");
  assert.equal(sanitizeEventEndDate(overCap, "2026-07-10", true), undefined, "one day past the cap is rejected");
}

// DST transition (US spring-forward, second Sunday of March): the span must still
// resolve to the correct set of CALENDAR dates. Asserting a fixed 24h-per-day ms
// delta here would be wrong — the transition day is genuinely 23 wall-clock hours,
// exactly like a real device's Calendar app; only the date-based day count matters.
{
  const dstDates = multiDaySpanDates("2026-03-06", "2026-03-10");
  assert.deepEqual(dstDates, ["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10"], "a span crossing DST spring-forward still yields exactly 5 correct calendar dates");
  const dstIndex = buildMultiDaySpanIndex([trip({ date: "2026-03-06", endDate: "2026-03-10", title: "DST trip" })], "2026-03-01", "2026-03-31");
  assert.equal(dstIndex.size, 5, "the DST-crossing span still covers exactly 5 days in the index");
  for (const date of dstDates) assert.equal(dstIndex.get(date)?.title, "DST trip", `${date} is covered across the DST boundary`);
}

// Year boundary (Dec 30 -> Jan 3): calendar-date arithmetic must roll over correctly.
{
  const dates = multiDaySpanDates("2026-12-30", "2027-01-03");
  assert.deepEqual(dates, ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"], "a span crossing a year boundary rolls over correctly");
}

// Live add/edit/remove: buildMultiDaySpanIndex is a pure function of the current
// events array (no hidden memo state of its own — CalendarScreen/HomeScreen memoize
// on `events` reference, which changes on every store mutation), so recomputing it
// after a mutation must immediately reflect that mutation with nothing stale left over.
{
  const original = trip({ date: "2026-05-01", endDate: "2026-05-05" });
  let events: SchedEvent[] = [original];
  let index = buildMultiDaySpanIndex(events, "2026-05-01", "2026-05-31");
  assert.equal(index.get("2026-05-03")?.title, "Trip to Miami", "initially covered");

  // Shorten the span (user edits the end date back by 2 days).
  const shortened = { ...original, endDate: "2026-05-03" };
  events = [shortened];
  index = buildMultiDaySpanIndex(events, "2026-05-01", "2026-05-31");
  assert.equal(index.get("2026-05-03")?.title, "Trip to Miami", "still covered right up to the new end date");
  assert.equal(index.get("2026-05-04"), undefined, "no longer covered past the shortened end date");
  assert.equal(index.get("2026-05-05"), undefined, "no longer covered on the original (now dropped) last day");

  // Collapse to a single day (endDate === date): no longer a span at all.
  const collapsed = { ...original, endDate: "2026-05-01" };
  events = [collapsed];
  index = buildMultiDaySpanIndex(events, "2026-05-01", "2026-05-31");
  assert.equal(index.size, 0, "collapsing endDate back to the start date removes the span entirely");

  // Delete the event outright.
  events = [];
  index = buildMultiDaySpanIndex(events, "2026-05-01", "2026-05-31");
  assert.equal(index.size, 0, "deleting the event leaves no span behind");
}

// state.updateEvent() (manual EventEditor saves, accepted-proposal local apply,
// and any other direct single-event edit) only ran the merged event through
// device-dirty/task bookkeeping, never through sanitizeEventEndDate — so an edit
// that only moves `date` (never touching `endDate`) could leave an invalid
// endDate <= date lying around, and nothing capped an absurdly long span. Both
// are now re-derived on every updateEvent call, the same invariant addEvent has
// always enforced via sanitizeEventDraft.
{
  useStore.setState({ events: [trip({ id: "trip-edit", date: "2026-06-01", endDate: "2026-06-05" })] });

  // Moving the start date later than the untouched endDate must not leave the
  // event in an invalid endDate < date state.
  useStore.getState().updateEvent("trip-edit", { date: "2026-06-10" });
  let after = useStore.getState().events.find((e) => e.id === "trip-edit")!;
  assert.equal(after.date, "2026-06-10");
  assert.equal(after.endDate, undefined, "an endDate that fell behind the new start date is dropped, not left dangling");

  // An absurdly long span (beyond MULTI_DAY_MAX_SPAN_DAYS) must be capped away,
  // exactly like a fresh draft would be.
  useStore.setState({ events: [trip({ id: "trip-edit", date: "2026-06-01", endDate: "2026-06-05" })] });
  useStore.getState().updateEvent("trip-edit", { endDate: "2028-01-01" });
  after = useStore.getState().events.find((e) => e.id === "trip-edit")!;
  assert.equal(after.endDate, undefined, `a span far beyond ${MULTI_DAY_MAX_SPAN_DAYS} days is rejected, not silently accepted`);

  // A legitimate in-range edit (shortening the trip by 2 days) still works.
  useStore.setState({ events: [trip({ id: "trip-edit", date: "2026-06-01", endDate: "2026-06-05" })] });
  useStore.getState().updateEvent("trip-edit", { endDate: "2026-06-03" });
  after = useStore.getState().events.find((e) => e.id === "trip-edit")!;
  assert.equal(after.endDate, "2026-06-03", "a valid in-range endDate edit still applies");
}

console.log("multi-day self-test passed");
process.exit(0);
