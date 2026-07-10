/**
 * Share projection matrix self-test — proves the engine that decides what
 * leaves a user's calendar (src/lib/shareProjection.ts) is airtight.
 *
 * The non-negotiable invariant: NO private field (money, sync internals,
 * import/course/share provenance, media — and any UNKNOWN future field) ever
 * survives projection, under ANY filter combination, including force-includes
 * and all opt-in toggles enabled.
 */
import assert from "node:assert/strict";
import {
  SHARE_BASE_FIELDS,
  SHARE_PRIVATE_FIELDS,
  SHARE_TOGGLE_FIELDS,
  advanceSeriesTo,
  diffProjection,
  matchesShareFilter,
  projectEventForShare,
  projectEventsForShare,
  type ShareFilter,
} from "../src/lib/shareProjection";
import type { SchedEvent } from "../src/lib/types";

let seq = 0;
function ev(overrides: Partial<SchedEvent> & Record<string, unknown> = {}): SchedEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    title: `Event ${seq}`,
    category: "work",
    date: "2026-07-10",
    start: "09:00",
    end: "17:00",
    ...overrides,
  } as SchedEvent;
}

/** An event stuffed with every private field + an unknown future field. */
function sensitiveEvent(overrides: Partial<SchedEvent> & Record<string, unknown> = {}): SchedEvent {
  return ev({
    location: "123 Secret St",
    notes: "confidential notes",
    tasks: [{ id: "t1", text: "secret task", done: false }],
    done: true,
    doneDates: ["2026-07-10"],
    undoneDates: ["2026-07-11"],
    image: "data:image/png;base64,xxx",
    importJobId: "imp_work",
    importLabel: "Work shifts",
    importCategory: "work",
    courseId: "c1",
    courseItemId: "ci1",
    sourceId: "s1",
    courseAutoLinkSuppressed: true,
    courseComponent: "lecture" as never,
    courseSection: "L01",
    seriesKey: "sk1",
    confidence: 0.9,
    payRate: 25.5,
    commission: 40,
    actualPayReceived: 180.25,
    workProfileId: "wp1",
    extId: "device-ext-1",
    deviceSyncIds: { "2026-07-10": "x" },
    deviceDirty: true,
    deviceLocalEditAt: 123,
    deviceLocalRevision: 4,
    deviceDeletePending: false,
    deviceSyncBaseline: "baseline",
    deviceRemoteModifiedAt: 456,
    shareOwnerName: "Friend",
    shareOwnerHandle: "friend",
    shareRev: 12,
    sharePermissions: { edit: true },
    futureSecretField: "MUST NEVER LEAK",
    anotherUnknown: { nested: "secret" },
    ...overrides,
  });
}

const ALWAYS_PRIVATE = SHARE_PRIVATE_FIELDS.filter((f) => !(f in SHARE_TOGGLE_FIELDS));
const TOGGLE_PRIVATE = Object.keys(SHARE_TOGGLE_FIELDS);

// ── 1. Privacy invariant across the full filter/toggle matrix ────────────────
{
  const toggleCombos: ShareFilter[] = [];
  for (let mask = 0; mask < 16; mask++) {
    toggleCombos.push({
      includeNotes: !!(mask & 1),
      includeTasks: !!(mask & 2),
      includeCompletion: !!(mask & 4),
      includeLocation: !!(mask & 8),
    });
  }
  const filterShapes: Array<Partial<ShareFilter>> = [
    {},
    { importJobIds: ["imp_work"] },
    { categories: ["work"] },
    { dateFrom: "2026-07-01", dateTo: "2026-07-31" },
    { timeFrom: "08:00", timeTo: "18:00" },
    { includeEventIds: [] }, // patched per-event below
    { importJobIds: ["imp_work"], categories: ["work"], dateFrom: "2026-07-01", dateTo: "2026-07-31", timeFrom: "08:00", timeTo: "18:00" },
  ];
  let checked = 0;
  for (const shape of filterShapes) {
    for (const toggles of toggleCombos) {
      const source = sensitiveEvent();
      const filter: ShareFilter = { ...shape, ...toggles };
      if (Array.isArray(filter.includeEventIds)) filter.includeEventIds = [source.id];
      const projected = projectEventForShare(source, filter);
      assert.ok(projected, "sensitive event matches this filter and projects");
      checked += 1;
      // never-shared fields: gone under every combination
      for (const field of ALWAYS_PRIVATE) {
        assert.equal(field in projected!, false, `${field} must NEVER survive projection (filter=${JSON.stringify(filter)})`);
      }
      // unknown fields: private by default (allowlist posture)
      assert.equal("futureSecretField" in projected!, false, "unknown fields never leak");
      assert.equal("anotherUnknown" in projected!, false, "unknown object fields never leak");
      // toggle-gated fields: present IFF toggled
      assert.equal("notes" in projected!, toggles.includeNotes === true, "notes obey the toggle");
      assert.equal("tasks" in projected!, toggles.includeTasks === true, "tasks obey the toggle");
      assert.equal("done" in projected!, toggles.includeCompletion === true, "done obeys the toggle");
      assert.equal("doneDates" in projected!, toggles.includeCompletion === true, "doneDates obey the toggle");
      assert.equal("location" in projected!, toggles.includeLocation === true, "location obeys the toggle");
      // base fields survive
      assert.equal(projected!.title, source.title);
      assert.equal(projected!.id, source.id);
    }
  }
  console.log(`privacy invariant held across ${checked} filter/toggle combinations`);
}

// ── 2. Filter semantics matrix ────────────────────────────────────────────────
{
  const events: SchedEvent[] = [
    ev({ id: "w1", category: "work", importJobId: "impA", date: "2026-07-05", start: "09:00" }),
    ev({ id: "w2", category: "work", importJobId: "impB", date: "2026-07-15", start: "22:00" }),
    ev({ id: "s1", category: "school", importJobId: "impA", date: "2026-07-20", start: "10:00" }),
    ev({ id: "f1", category: "fitness", date: "2026-08-05", start: "07:00" }),
    ev({ id: "a1", category: "personal", date: "2026-07-10", allDay: true, start: "00:00", end: "23:59" }),
    ev({ id: "dev1", category: "work", origin: "device", date: "2026-07-11", start: "09:00" }),
    ev({ id: "shared1", category: "work", date: "2026-07-12", start: "09:00", shareId: "friend-share" } as never),
  ];
  const project = (filter: ShareFilter) => projectEventsForShare(events, filter).events.map((e) => e.id).sort();

  assert.deepEqual(project({}), ["a1", "f1", "s1", "w1", "w2"], "no filter → everything except device-origin");
  assert.deepEqual(project({ importJobIds: ["impA"] }), ["s1", "w1"], "import filter");
  assert.deepEqual(project({ categories: ["work"] }), ["w1", "w2"], "category filter (device-origin still excluded)");
  assert.deepEqual(project({ dateFrom: "2026-07-01", dateTo: "2026-07-31" }), ["a1", "s1", "w1", "w2"], "date window");
  assert.deepEqual(project({ timeFrom: "08:00", timeTo: "12:00" }), ["a1", "s1", "w1"], "time window keeps all-day, drops 22:00 + 07:00");
  assert.deepEqual(project({ categories: ["work"], excludeEventIds: ["w2"] }), ["w1"], "exclude always wins");
  assert.deepEqual(project({ categories: ["school"], includeEventIds: ["f1"] }), ["f1", "s1"], "force-include bypasses predicates");
  assert.deepEqual(project({ onlyEventIds: ["w1", "f1"] }), ["f1", "w1"], "onlyEventIds shares exactly the hand-picked set");
  assert.deepEqual(project({ includeDeviceEvents: true }), ["a1", "dev1", "f1", "s1", "w1", "w2"], "full calendar can opt into owner device-calendar events");
  assert.deepEqual(project({ onlyEventIds: ["dev1", "w1"] }), ["w1"], "device-origin events require includeDeviceEvents even when hand-picked");
  assert.deepEqual(project({ onlyEventIds: ["dev1", "w1"], includeDeviceEvents: true }), ["dev1", "w1"], "hand-picked device-origin events project when explicitly enabled");
  assert.equal(project({ includeEventIds: ["dev1"] }).includes("dev1"), false, "device-origin blocked from additive include unless enabled");
  assert.equal(project({ includeEventIds: ["shared1"], includeDeviceEvents: true }).includes("shared1"), false, "shared-in events are never re-shared");
  assert.deepEqual(project({ categories: ["work"], includeEventIds: ["w2"], excludeEventIds: ["w2"] }), ["w1"], "exclude beats include");
  assert.deepEqual(project({ onlyEventIds: ["w1"], excludeEventIds: ["w1"] }), [], "exclude beats onlyEventIds");
}

// ── 3. Recurrence clamping ────────────────────────────────────────────────────
{
  // weekly series long before the window
  const weekly = ev({ id: "r1", date: "2026-01-05", recurrence: "weekly" }); // a Monday
  const first = advanceSeriesTo(weekly, "2026-07-01");
  assert.equal(first, "2026-07-06", "weekly series advances to the first Monday ≥ Jul 1");
  const projected = projectEventForShare(weekly, { dateFrom: "2026-07-01", dateTo: "2026-07-31" });
  assert.equal(projected!.date, "2026-07-06", "projected series starts inside the window");
  assert.equal(projected!.recurrenceEnd, "2026-07-31", "projected series clamped to window end");

  // custom step (A/B import, 21 days)
  const abc = ev({ id: "r2", date: "2026-06-01", recurrence: "weekly", recurrenceStepDays: 21 });
  assert.equal(advanceSeriesTo(abc, "2026-07-01"), "2026-07-13", "21-day step honored (Jun 1 → Jun 22 → Jul 13)");

  // monthly on the 31st — month-length clamping must not loop forever
  const monthly = ev({ id: "r3", date: "2026-01-31", recurrence: "monthly" });
  const advanced = advanceSeriesTo(monthly, "2026-07-01");
  assert.ok(advanced && advanced >= "2026-07-01" && advanced <= "2026-07-31", `monthly advances into July (got ${advanced})`);

  // series that ends before the window → excluded entirely
  const ended = ev({ id: "r4", date: "2026-01-05", recurrence: "weekly", recurrenceEnd: "2026-03-01" });
  assert.equal(projectEventForShare(ended, { dateFrom: "2026-07-01" }), null, "series ending before the window is excluded");

  // owner recurrenceEnd earlier than window end is respected
  const shortSeries = ev({ id: "r5", date: "2026-07-01", recurrence: "daily", recurrenceEnd: "2026-07-10" });
  const p5 = projectEventForShare(shortSeries, { dateFrom: "2026-07-01", dateTo: "2026-07-31" });
  assert.equal(p5!.recurrenceEnd, "2026-07-10", "existing earlier recurrenceEnd wins over window clamp");

  // non-recurring outside window
  assert.equal(projectEventForShare(ev({ date: "2026-06-30" }), { dateFrom: "2026-07-01" }), null, "one-off before window excluded");
}

// ── 4. Diff engine ────────────────────────────────────────────────────────────
{
  const base = projectEventsForShare([ev({ id: "d1", title: "A" }), ev({ id: "d2", title: "B" })], {}).events;
  const next = projectEventsForShare([ev({ id: "d1", title: "A" }), ev({ id: "d3", title: "C" })], {}).events;
  // rebuild d1 identically (ids differ per seq — construct explicit events)
  const prevSet = [{ id: "x1", title: "Same" }, { id: "x2", title: "Old" }] as never[];
  const nextSet = [{ id: "x1", title: "Same" }, { id: "x3", title: "New" }] as never[];
  const diff = diffProjection(prevSet, nextSet);
  assert.deepEqual(diff.adds.map((e) => e.id), ["x3"], "add detected");
  assert.deepEqual(diff.deleteIds, ["x2"], "delete detected");
  assert.equal(diff.edits.length, 0, "unchanged event produces no edit");

  const editDiff = diffProjection([{ id: "x1", title: "Same", tags: ["a"] }] as never[], [{ id: "x1", title: "Same", tags: ["a", "b"] }] as never[]);
  assert.equal(editDiff.edits.length, 1, "field change detected as edit");
  assert.equal(diffProjection(base, base).edits.length + diffProjection(next, next).adds.length, 0, "self-diff is empty");
}

// ── 5. Truncation cap ─────────────────────────────────────────────────────────
{
  const many = Array.from({ length: 30 }, (_, i) => ev({ id: `m${i}` }));
  const res = projectEventsForShare(many, {}, { maxEvents: 10 });
  assert.equal(res.events.length, 10, "cap applied");
  assert.equal(res.truncated, true, "truncation flagged (never silent)");
}

// ── 6. matchesShareFilter is consistent with projection ──────────────────────
{
  const sample = sensitiveEvent({ date: "2026-07-10", start: "09:00" });
  const filters: ShareFilter[] = [
    {}, { categories: ["school"] }, { dateFrom: "2026-08-01" }, { timeFrom: "10:00" }, { importJobIds: ["impZ"] },
  ];
  for (const f of filters) {
    const m = matchesShareFilter(sample, f);
    const p = projectEventForShare(sample, f);
    assert.equal(m, p != null, `matches ↔ projects agree for ${JSON.stringify(f)}`);
  }
}

console.log("share projection matrix self-test passed");
process.exit(0);
