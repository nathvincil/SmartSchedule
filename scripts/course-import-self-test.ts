import assert from "node:assert/strict";
import type { Course, CourseItem, SchedEvent } from "../src/lib/types";
import type { ImportJob } from "../src/lib/importJob";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");
const { courseItemToEvent, syllabusItemToCourseItem } = await import("../src/lib/course");
const { filterDuplicateMeetings } = await import("../src/lib/courseSync");
const { alignImportDateToPeriod, defaultImportPeriod, defaultImportRecurrence, importPeriodError, importRecurrenceEnd } = await import("../src/lib/importJob");

function course(id: string, patch: Partial<Course> = {}): Course {
  return {
    id,
    code: "MATH 101",
    name: "Calculus",
    term: "Fall 2026",
    color: "#0ea5e9",
    priority: "normal",
    weeklyStudyHours: 3,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "MATH 101 Lecture",
    category: "school",
    date: "2026-09-08",
    start: "09:30",
    end: "10:45",
    recurrence: "weekly",
    ...patch,
  };
}

function importJob(id: string, patch: Partial<ImportJob> = {}): ImportJob {
  return {
    id,
    label: "Fall schedule",
    category: "school",
    recurrence: "weekly",
    kind: "schedule",
    variation: "a",
    createdAt: 1,
    status: "ready",
    accepted: true,
    ...patch,
  };
}

function resetStore(patch: Parameters<typeof useStore.setState>[0] = {}) {
  storage.clear();
  useStore.setState({
    events: [],
    links: [],
    importJobs: [],
    courses: [],
    courseSources: [],
    courseItems: [],
    courseImports: [],
    pendingCalMatches: [],
    dismissedMatchKeys: [],
    tier: "pro",
    ...patch,
  });
}

function testCourseUnlinkSuppression() {
  resetStore({
    courses: [course("course-1")],
    events: [event("class-1", { courseId: "course-1", courseComponent: "lecture", courseSection: "A" })],
  });

  useStore.getState().deleteCourse("course-1");
  useStore.getState().syncCoursesFromSchedule();

  const state = useStore.getState();
  assert.equal(state.courses.length, 0, "deleted course should not be recreated immediately");
  assert.equal(state.events[0].courseId, undefined, "deleted course link should be removed from event");
  assert.equal(state.events[0].courseAutoLinkSuppressed, true, "explicit unlink should suppress future auto-linking");
}

function testStaleCourseMetadataRelinksToLiveCourse() {
  resetStore({
    courses: [course("live-course")],
    events: [event("stale-class", { courseId: "missing-course", courseItemId: "old-item", sourceId: "old-source" })],
  });

  useStore.getState().syncCoursesFromSchedule();

  const state = useStore.getState();
  assert.equal(state.courses.length, 1, "stale event should reuse matching live course instead of creating a duplicate");
  assert.equal(state.events[0].courseId, "live-course", "stale course id should be replaced");
  assert.equal(state.events[0].courseItemId, undefined, "stale course item link should be cleared");
  assert.equal(state.events[0].sourceId, undefined, "stale course source link should be cleared");
}

function testRotationPatchesWholeSet() {
  resetStore({
    importJobs: [
      importJob("imp-a", { variation: "a", rotationCount: 2, rotationWeeks: 1 }),
      importJob("imp-b", { label: "Fall schedule (B)", variation: "b", parentImportId: "imp-a", rotationCount: 2, rotationWeeks: 1 }),
    ],
    events: [
      event("a-class", { importJobId: "imp-a", recurrenceStepDays: 14 }),
      event("b-class", { importJobId: "imp-b", recurrenceStepDays: 14, date: "2026-09-15" }),
    ],
  });

  useStore.getState().applyImportRotation("imp-a", { rotationCount: 3, rotationWeeks: 1 });

  const state = useStore.getState();
  assert.deepEqual(state.events.map((e) => e.recurrenceStepDays), [21, 21], "A and B events should both move to the A/B/C cadence");
  assert.equal(state.importJobs.find((j) => j.id === "imp-b")?.rotationCount, 3, "B job metadata should update with the rotation set");
}

function testSyllabusRecurrenceAndSafety() {
  const unsafe = syllabusItemToCourseItem("course-1", "source-1", {
    type: "lecture",
    title: "Lecture",
    date: "2026-02-31",
    start: "25:99",
    end: "27:00",
    confidence: 0.95,
  });
  assert.equal(unsafe.date, undefined, "impossible syllabus dates should be dropped");
  assert.equal(unsafe.start, undefined, "impossible syllabus times should be dropped");
  assert.equal(unsafe.recurrence, undefined, "invalid meeting time should not imply weekly recurrence");

  const valid = syllabusItemToCourseItem("course-1", "source-1", {
    type: "lecture",
    title: "Limits",
    date: "2026-09-08",
    start: "09:30",
    end: "10:45",
    confidence: 0.95,
  }) as CourseItem;
  const draft = courseItemToEvent(course("course-1"), { ...valid, id: "item-1", createdAt: 1 });
  assert.equal(valid.recurrence, "weekly", "timed syllabus meetings should remain weekly by default");
  assert.equal(draft?.recurrence, "weekly", "course event should preserve syllabus recurrence");
  assert.equal(draft?.start, "09:30");
  assert.equal(draft?.end, "10:45");
}

function testDuplicateMeetingFilter() {
  const existing = [event("existing", { title: "MATH 101 LEC", location: "H-110" })];
  const incoming = [
    event("incoming", { title: "MATH 101 LEC", location: "H-110" }),
    event("lab", { title: "MATH 101 LAB", start: "13:00", end: "15:00", location: "H-210" }),
  ];

  const { kept, skipped } = filterDuplicateMeetings(incoming, existing);
  assert.equal(skipped, 1, "exact re-imported meeting should be skipped");
  assert.equal(kept.length, 1, "distinct lab section should survive duplicate filtering");
  assert.equal(kept[0].title, "MATH 101 LAB");
}

function testImportRecurrenceDefaults() {
  assert.equal(defaultImportRecurrence("school", "schedule"), "weekly", "class timetable imports should default to weekly");
  assert.equal(defaultImportRecurrence("school", "syllabus"), "none", "syllabus imports should let extracted items carry recurrence");
  assert.equal(defaultImportRecurrence("work", "schedule"), "none", "work schedules should stay one-off unless the user picks a cadence");
}

function testImportSchedulePeriods() {
  const defaults = defaultImportPeriod("2026-08-24");
  assert.deepEqual(defaults, { startDate: "2026-08-24", endDate: "2026-12-24", indefinite: false });
  assert.equal(
    alignImportDateToPeriod("2026-06-16", "weekly", "2026-09-01"),
    "2026-09-01",
    "weekly imports should begin on the first matching weekday in the selected period",
  );
  assert.equal(
    alignImportDateToPeriod("2026-06-16", "weekly", "2026-09-01", 7),
    "2026-09-08",
    "an alternating B schedule should retain its one-week phase offset",
  );
  assert.equal(
    alignImportDateToPeriod("2026-01-31", "monthly", "2026-02-01"),
    "2026-02-28",
    "monthly schedule anchors should clamp safely at month end",
  );
  assert.equal(importRecurrenceEnd({ category: "work", recurrence: "weekly", endDate: "2026-12-20", indefinite: false }, "2026-09-01"), "2026-12-20");
  assert.equal(importRecurrenceEnd({ category: "work", recurrence: "weekly", endDate: "2026-12-20", indefinite: true }, "2026-09-01"), undefined);
  assert.equal(importPeriodError({ recurrence: "weekly", startDate: "2026-09-01", endDate: "2026-08-31", indefinite: false }), "order");
  assert.equal(importPeriodError({ recurrence: "weekly", startDate: "2026-09-01", indefinite: true }), null);
  assert.equal(importPeriodError({ recurrence: "none", indefinite: false }), null, "one-off imports keep the dates extracted from their source");
}

testCourseUnlinkSuppression();
testStaleCourseMetadataRelinksToLiveCourse();
testRotationPatchesWholeSet();
testSyllabusRecurrenceAndSafety();
testDuplicateMeetingFilter();
testImportRecurrenceDefaults();
testImportSchedulePeriods();

console.log("course/import self-test passed");
