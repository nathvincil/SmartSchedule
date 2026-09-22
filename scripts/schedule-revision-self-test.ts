import assert from "node:assert/strict";
import type { SchedEvent } from "../src/lib/types";
import type { ImportJob } from "../src/lib/importJob";
import { planScheduleRevision, scheduleFields } from "../src/lib/scheduleRevision";
import { projectEventForShare } from "../src/lib/shareProjection";
import { readCalendarSyncStatus, reportCalendarSyncStatus, subscribeCalendarSyncStatus } from "../src/lib/calendarSyncStatus";
import { growthCopy, GROWTH_EXPERIENCE_VERSION } from "../src/lib/growthCopy";
import { analyticsSafeUrl } from "../src/lib/analyticsPrivacy";

const storage = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key), clear: () => storage.clear() };
(globalThis as any).window = globalThis;
const { useStore } = await import("../src/lib/store");
const { TIERS } = await import("../src/lib/tiers");
const base: SchedEvent = { id: "original", importJobId: "original-import", title: "ENGR 233 LEC", date: "2026-09-18", start: "13:15", end: "14:30", category: "school", recurrence: "weekly", recurrenceEnd: "2026-12-10", notes: "My personal notes", reminderLeadMinutes: 25, courseId: "course-233", extId: "native-source-key", tasks: [{ id: "task", text: "Read chapter", done: false }] } as SchedEvent;
base.importBaseline = scheduleFields(base);
const target: ImportJob = { id: "original-import", label: "Semester", category: "school", kind: "schedule", variation: "a", recurrence: "weekly", status: "ready", accepted: true, createdAt: 1 };
const incoming = { ...scheduleFields(base), end: "15:00", category: "school", _selected: true, notes: "Replacement source notes" };
function setup(originals: SchedEvent[] = [base], results = [incoming]) {
  const job = { ...target, id: "revision", accepted: false, results } as ImportJob;
  useStore.setState({ events: structuredClone(originals), importJobs: [structuredClone(target), job], tier: "pro" });
  return planScheduleRevision(target.id, job.id, useStore.getState().events, results.filter((event) => event._selected));
}
let plan = setup();
assert.equal(plan.rows[0].status, "changed");
assert.deepEqual(plan.rows[0].protectedFields, []);
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "applied");
const changed = useStore.getState().events[0];
for (const key of ["id", "extId", "notes", "reminderLeadMinutes", "courseId", "tasks", "importJobId"] as const) assert.deepEqual(changed[key], base[key], `${key} survives revision`);
assert.equal(changed.end, "15:00");
assert.equal(changed.deviceDirty, true);
assert.equal(changed.importLatestJobId, "revision");
assert.equal(changed.importRevisionHistory?.[0].before.end, "14:30");
assert.equal(changed.importBaseline?.end, "15:00");
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "stale", "a second tap cannot apply twice");

const unseen = { ...base, id: "not-in-crop", title: "ENGR 233 TUT" };
plan = setup([base, unseen]);
assert.equal(plan.unseen, 1);
useStore.getState().applyScheduleRevision(plan, [0]);
assert.deepEqual(useStore.getState().events[1], unseen, "partial screenshots never delete unseen events");
plan = setup([base], [{ ...incoming, ...scheduleFields(base) }]);
assert.equal(plan.rows[0].status, "unchanged");
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "applied");
assert.deepEqual(useStore.getState().events[0], base, "unchanged review does not dirty the original");

plan = setup([{ ...base, end: "14:45" }]);
assert.deepEqual(plan.rows[0].protectedFields, ["end"], "personal edits require opt-in");
plan = setup([{ ...base, importBaseline: undefined }]);
assert.deepEqual(plan.rows[0].protectedFields, ["end"], "legacy imports are conservative");
plan = setup([base], [incoming, incoming]);
assert.ok(plan.rows.every((row) => row.status === "ambiguous"));
assert.equal(useStore.getState().applyScheduleRevision(plan, [0, 1]), "stale");
assert.equal(planScheduleRevision(target.id, "revision", [base], [incoming], { 0: "deleted-id" }).rows[0].status, "ambiguous");
assert.equal(planScheduleRevision(target.id, "revision", [base, unseen], [incoming, { ...incoming, title: unseen.title }]).rows[1].existingId, unseen.id);
assert.equal(planScheduleRevision(target.id, "revision", [base], [{ ...incoming, date: "2026-09-19" }], { 0: base.id }).rows[0].status, "changed", "moved events can be explicitly linked");

plan = setup();
useStore.setState({ events: [{ ...base, start: "12:00" }] });
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "stale", "concurrent calendar changes rejected");
plan = setup();
useStore.setState({ importJobs: useStore.getState().importJobs.map((job) => job.id === "revision" ? { ...job, results: [{ ...incoming, start: "12:00" }] } as ImportJob : job) });
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "stale", "concurrent source changes rejected");
plan = setup();
useStore.setState({ importJobs: useStore.getState().importJobs.map((job) => job.id === "revision" ? { ...job, category: "work" } : job) });
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "stale", "cross-category update blocked");

const atLimit = Array.from({ length: TIERS.free.limits.activeEvents }, (_, i) => ({ ...base, id: i ? `other-${i}` : base.id, title: i ? `Other ${i}` : base.title }));
plan = setup(atLimit, [incoming, { ...incoming, title: "New lecture" }]);
useStore.setState({ tier: "free" });
assert.equal(useStore.getState().applyScheduleRevision(plan, [0, 1]), "limit");
assert.equal(useStore.getState().events[0].end, base.end, "cap failure is atomic");
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "applied", "updates allowed at cap");
plan = setup([...atLimit, { ...base, id: "over-limit", title: "Over cap" }]);
useStore.setState({ tier: "free" });
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "applied", "updates allowed above cap after downgrade");
plan = setup([base], [{ ...incoming, title: "New lecture" }]);
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "applied");
assert.equal(useStore.getState().events[1].notes, incoming.notes, "new events retain source notes");
assert.notEqual(useStore.getState().events[1].id, base.id);
plan = setup([base], [{ ...incoming, title: "Another new lecture", extId: "must-not-copy", deviceSyncIds: { phone: "must-not-copy" }, combinationSource: { eventId: "must-not-copy" }, shareId: "must-not-copy" } as any]);
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "applied");
for (const key of ["extId", "deviceSyncIds", "combinationSource", "shareId"]) assert.equal((useStore.getState().events[1] as any)[key], undefined, `${key} cannot be inherited by new rows`);
plan = setup([base], [{ ...incoming, title: "ENGR 301 LEC" }]);
useStore.setState({ courses: [] });
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "applied");
assert.ok(useStore.getState().events[1].courseId, "newly added class links into Course Hub");
assert.equal(useStore.getState().events[0].courseId, base.courseId, "new-course discovery cannot reassign existing links");
plan = setup();
useStore.setState({ importJobs: useStore.getState().importJobs.map((job) => job.id === "revision" ? { ...job, kind: "syllabus" } : job) });
assert.equal(useStore.getState().applyScheduleRevision(plan, [0]), "stale", "syllabus data cannot accidentally revise a class schedule");

for (const fields of [{ allDay: true }, { endDate: "2026-09-19", end: "01:00" }, { recurrenceStepDays: 21, recurrenceEnd: "2026-12-31" }]) {
  const result = planScheduleRevision(target.id, "revision", [base], [{ ...incoming, ...fields }], { 0: base.id });
  for (const field of Object.keys(fields)) assert.ok(result.rows[0].changes.includes(field as any), `${field} is explicitly reviewed`);
}
const projected = projectEventForShare(changed, { includeNotes: true, includeDeviceEvents: true })!;
for (const key of ["importBaseline", "importLatestJobId", "importRevisionHistory"]) assert.ok(!(key in projected), `${key} stays private`);
let notifications = 0;
const unsubscribe = subscribeCalendarSyncStatus(() => notifications++);
reportCalendarSyncStatus("running");
assert.equal(readCalendarSyncStatus().phase, "running");
assert.equal(readCalendarSyncStatus().finishedAt, undefined);
reportCalendarSyncStatus("failed");
assert.equal(readCalendarSyncStatus().phase, "failed");
reportCalendarSyncStatus("running"); reportCalendarSyncStatus("completed"); unsubscribe();
assert.equal(notifications, 4);
for (const copy of Object.values(growthCopy)) {
  assert.equal(Object.keys(copy).length, Object.keys(growthCopy.en).length);
  assert.ok(Object.values(copy).every((value) => value.length > 0));
}
assert.equal(analyticsSafeUrl("https://fasti.app/s/private-invite?code=private#claim"), "https://fasti.app/s/[redacted]");
assert.equal(analyticsSafeUrl("fasti://claim/private-invite"), "fasti://claim/[redacted]");
assert.equal(analyticsSafeUrl("/app?claimCode=private-invite"), "/app");
const { trackAnalyticsEvent } = await import("../src/lib/analytics");
trackAnalyticsEvent({ name: "local_version_test", path: "/s/private-invite", meta: { ...Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`field${i}`, i])), experienceVersion: "wrong" } });
const queue = JSON.parse(storage.get("fasti-analytics-queue-v1")!);
assert.equal(queue.at(-1).meta.experienceVersion, GROWTH_EXPERIENCE_VERSION, "version survives metadata cap and caller override");
assert.equal(queue.at(-1).path, "/s/[redacted]", "invite tokens are not queued in event paths");
console.log("Schedule revision: identity, personal data, ambiguity, partial input, concurrency, caps, privacy, recurrence, status and translations passed.");
process.exit(0);
