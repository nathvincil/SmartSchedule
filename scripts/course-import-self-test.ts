import assert from "node:assert/strict";
import path from "node:path";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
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
const { courseItemToEvent, gradingContractFromText, reconcileSyllabusItems, syllabusItemToCourseItem, normalizeGradingContract } = await import("../src/lib/course");
const { contractTotalWeight, contractCurrentGrade } = await import("../src/lib/grades");
const { filterDuplicateMeetings } = await import("../src/lib/courseSync");
const { alignImportDateToPeriod, defaultImportPeriod, defaultImportRecurrence, importPeriodError, importRecurrenceEnd } = await import("../src/lib/importJob");
const { deleteImportPayload } = await import("../src/lib/importPayloadStore");
const { ApiError, shouldFallbackToDirectExtractJob } = await import("../src/lib/ai");
const {
  ImportCancelledError,
  importErrorMessageKey,
  importSourceForMessage,
  isImportCancelledError,
  shouldKeepPollingExtractJob,
  waitForExtractJob,
} = await import("../src/lib/importRuntime");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IMPORT_SCREENSHOT_FIXTURES = [
  "class-schedule-week-grid.png",
  "bx286-june-2026-month.png",
  "bx286-july-2026-month.png",
];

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

function extractedEvent(patch: Partial<Omit<SchedEvent, "id">> = {}) {
  const { id: _id, ...draft } = event("extracted", patch);
  return { ...draft, _selected: true };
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
    cancelledImportJobIds: [],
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

async function testImportScreenshotFixtures() {
  for (const name of IMPORT_SCREENSHOT_FIXTURES) {
    const file = path.join(root, "test-fixtures/import-screenshots", name);
    assert.ok(existsSync(file), `${name} should be kept as a durable import test fixture`);
    assert.ok(statSync(file).size > 100 * 1024, `${name} should be the real screenshot, not a tiny placeholder`);
    const meta = await sharp(file).metadata();
    assert.equal(meta.width, 1320, `${name} width should match the provided screenshot`);
    assert.equal(meta.height, 2868, `${name} height should match the provided screenshot`);
  }
}

function testDeletedImportBlocksLateBackgroundUpdates() {
  resetStore();
  const id = useStore.getState().addImportJob({
    label: "June work calendar",
    category: "work",
    source: "file",
    recurrence: "none",
    kind: "schedule",
    variation: "a",
  });

  useStore.getState().removeImportJob(id);
  const { id: _lateId, ...lateResult } = event("late-result", { category: "work", title: "BX286", date: "2026-06-02", start: "14:30", end: "21:15" });
  useStore.getState().updateImportJob(id, {
    status: "ready",
    results: [{ ...lateResult, _selected: true }],
  });

  const state = useStore.getState();
  assert.equal(state.importJobs.some((job) => job.id === id), false, "deleted import should stay deleted after a late result");
  assert.equal(state.cancelledImportJobIds.includes(id), true, "deleted import id should tombstone late background writes");
}

function testMultipleImportJobsStayIsolated() {
  resetStore();
  const deletedId = useStore.getState().addImportJob({
    label: "June work calendar",
    category: "work",
    source: "file",
    recurrence: "none",
    kind: "schedule",
    variation: "a",
  });
  const liveId = useStore.getState().addImportJob({
    label: "July work calendar",
    category: "work",
    source: "file",
    recurrence: "none",
    kind: "schedule",
    variation: "a",
  });

  useStore.getState().removeImportJob(deletedId);
  useStore.getState().updateImportJob(deletedId, { status: "ready", results: [extractedEvent()] });
  useStore.getState().updateImportJob(liveId, { status: "ready", results: [extractedEvent({ title: "BX286", date: "2026-07-02", start: "15:30", end: "21:15" })] });

  const state = useStore.getState();
  assert.equal(state.importJobs.some((job) => job.id === deletedId), false, "a cancelled import should not reappear when another import completes");
  const live = state.importJobs.find((job) => job.id === liveId);
  assert.equal(live?.status, "ready", "a separate concurrent import should still complete");
  assert.equal(live?.results?.[0]?.title, "BX286");
}

function testInterruptedImportsSurfaceActionableState() {
  resetStore({
    importJobs: [
      importJob("stale-local", {
        status: "uploading",
        source: undefined,
        resumable: false,
        createdAt: Date.now() - 20 * 60 * 1000,
        lastStartedAt: Date.now() - 20 * 60 * 1000,
      }),
      importJob("durable-server", {
        status: "uploading",
        source: undefined,
        resumable: true,
        serverJobId: "server-job-1",
        createdAt: Date.now() - 20 * 60 * 1000,
        lastStartedAt: Date.now() - 20 * 60 * 1000,
      }),
    ],
  });

  useStore.getState().failStaleImports();

  const state = useStore.getState();
  assert.equal(state.importJobs.find((job) => job.id === "stale-local")?.status, "error", "cold-killed uploads without a durable job should not stay stuck");
  assert.equal(state.importJobs.find((job) => job.id === "stale-local")?.messageKey, "import.errInterrupted");
  assert.equal(state.importJobs.find((job) => job.id === "durable-server")?.status, "uploading", "server-backed jobs should remain resumable after app offload/backgrounding");
  assert.equal(state.importJobs.find((job) => job.id === "durable-server")?.serverJobId, "server-job-1");
}

async function testImportPayloadDeletionIsBestEffort() {
  await deleteImportPayload("missing-or-private-mode");
}

function testImportErrorMessageKeys() {
  assert.equal(importSourceForMessage({ source: "server" }, "text"), "text");
  assert.equal(importSourceForMessage({ source: "server" }), "file");
  assert.equal(importErrorMessageKey(new ApiError("quota", 429, { error: "quota_exceeded", quota: "uploads" }), "file"), "limit.uploadsTitle");
  assert.equal(importErrorMessageKey(new ApiError("too large", 413), "file"), "import.errTooLarge");
  assert.equal(importErrorMessageKey(new ApiError("auth", 401), "file"), "import.errAuth");
  assert.equal(importErrorMessageKey(new ApiError("missing", 404, { error: "job_not_found" }), "file"), "import.errExpired");
  assert.equal(importErrorMessageKey(new ApiError("server", 503), "file"), "import.errServer");
  assert.equal(importErrorMessageKey(new ApiError("busy", 429, { error: "rate_limited" }), "file"), "import.errBusy");
  assert.equal(importErrorMessageKey(new ApiError("bad text", 400), "text"), "import.errParse");
  assert.equal(importErrorMessageKey(new Error("Failed to fetch"), "file"), "import.errOffline");
  const abort = new Error("The operation was aborted");
  abort.name = "AbortError";
  assert.equal(importErrorMessageKey(abort, "file"), "import.errTimeout");

  assert.equal(
    shouldFallbackToDirectExtractJob(new ApiError("queue unavailable", 503, { error: "extract_queue_unavailable" })),
    true,
    "a missing durable worker should fall back to the direct extraction route",
  );
  assert.equal(
    shouldFallbackToDirectExtractJob(new ApiError("generic outage", 503, { error: "job_status_unavailable" })),
    false,
    "generic job failures must not start a possibly-duplicated direct extraction",
  );
}

async function testExtractJobPollingEdgeCases() {
  assert.equal(shouldKeepPollingExtractJob(new TypeError("network")), true, "network loss should keep polling durable jobs");
  assert.equal(shouldKeepPollingExtractJob(new ApiError("too early", 425)), true);
  assert.equal(shouldKeepPollingExtractJob(new ApiError("busy", 429)), true);
  assert.equal(shouldKeepPollingExtractJob(new ApiError("server", 503)), true);
  assert.equal(shouldKeepPollingExtractJob(new ApiError("bad request", 400)), false);
  assert.equal(shouldKeepPollingExtractJob(new ApiError("missing", 404)), false);

  let now = 0;
  const sleeps: number[] = [];
  let calls = 0;
  const completed = await waitForExtractJob("server-job", {
    now: () => now,
    maxWaitMs: 20_000,
    sleepFn: async (ms, shouldCancel) => {
      if (shouldCancel?.()) throw new ImportCancelledError();
      sleeps.push(ms);
      now += ms;
    },
    getJob: async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("network changed");
      if (calls === 2) return { id: "server-job", status: "processing" };
      return { id: "server-job", status: "done", result: { events: [extractedEvent()], scheduleCount: 1 } };
    },
  });
  assert.equal(completed.status, "done");
  assert.equal(calls, 3, "polling should retry after transient network loss and processing states");
  assert.deepEqual(sleeps, [5000, 800], "polling should reconnect after outage, then use the fast polling window");

  await assert.rejects(
    () => waitForExtractJob("server-job", {
      isCancelled: () => true,
      getJob: async () => {
        throw new Error("should not run");
      },
      sleepFn: async () => {},
    }),
    (err) => isImportCancelledError(err),
    "deleted imports should stop polling immediately",
  );

  await assert.rejects(
    () => waitForExtractJob("missing-job", {
      getJob: async () => {
        throw new ApiError("missing", 404, { error: "job_not_found" });
      },
      sleepFn: async () => {},
    }),
    (err) => err instanceof ApiError && err.status === 404,
    "permanent job errors should not spin in the background",
  );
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

function testManualCourseItemAndGradingContractDeletionFlow() {
  resetStore();
  const gradingContract = {
    components: [
      { key: "project", label: "Project", weight: 15 },
      { key: "quizzes", label: "Quizzes", weight: 10 },
      { key: "final", label: "Final", weight: 80 },
    ],
    caps: [{ keys: ["project", "quizzes"], cap: 20, label: "Coursework cap" }],
    note: "Project and quizzes count for at most 20%.",
  };
  const courseId = useStore.getState().addCourse({
    code: "QA 401",
    name: "Manual override QA",
    term: "Summer 2026",
    color: "#0ea5e9",
    priority: "normal",
    weeklyStudyHours: 3.5,
    gradingContract,
  });
  assert.equal(useStore.getState().courses.find((item) => item.id === courseId)?.weeklyStudyHours, 3.5, "half-hour weekly study targets should not be rounded away");
  assert.deepEqual(useStore.getState().courses.find((item) => item.id === courseId)?.gradingContract, gradingContract, "a normalized non-standard grading contract should persist on a course");

  const sourceId = useStore.getState().addCourseSource({
    courseId,
    type: "manual",
    title: "Disposable QA source",
    rawText: "Project 15%, quizzes 10%, final 80%; coursework capped at 20%.",
  });
  const [itemId] = useStore.getState().addCourseItems([{
    courseId,
    sourceId,
    type: "deadline",
    title: "Manual assignment",
    date: "2026-08-10",
    weight: "15%",
    score: "17/20",
    confidence: 1,
    status: "approved",
  }]);
  const eventId = useStore.getState().addEvent({
    title: "Manual assignment",
    category: "school",
    date: "2026-08-10",
    start: "09:00",
    end: "10:00",
    recurrence: "none",
    courseId,
    courseItemId: itemId,
    sourceId,
  });

  useStore.getState().updateCourseItem(itemId, { title: "Manual assignment override", weight: "25%", score: "A-" });
  const edited = useStore.getState().courseItems.find((item) => item.id === itemId);
  assert.equal(edited?.title, "Manual assignment override", "manual workspace item edits should persist");
  assert.equal(edited?.weight, "25%", "manual weight overrides should persist");
  assert.equal(edited?.score, "A-", "manual score formats should persist");
  useStore.getState().updateCourseItem(itemId, { weight: undefined, score: undefined });
  const cleared = useStore.getState().courseItems.find((item) => item.id === itemId);
  assert.equal(cleared?.weight, undefined, "clearing a manual weight should remove it instead of silently restoring the previous value");
  assert.equal(cleared?.score, undefined, "clearing a manual score should remove it");

  useStore.getState().updateCourse(courseId, { gradingContract: undefined });
  assert.equal(useStore.getState().courses.find((item) => item.id === courseId)?.gradingContract, undefined, "a manual grading override should be able to disable the syllabus contract");
  useStore.getState().updateCourse(courseId, { gradingContract });
  assert.ok(useStore.getState().courses.find((item) => item.id === courseId)?.gradingContract, "a valid contract should be restorable");

  useStore.getState().deleteCourseSource(sourceId);
  const state = useStore.getState();
  assert.equal(state.courseSources.some((source) => source.id === sourceId), false, "deleting a source should remove the source");
  assert.equal(state.courseItems.some((item) => item.id === itemId), false, "deleting a source should remove every item imported from it");
  assert.equal(state.events.some((item) => item.id === eventId), true, "source deletion should preserve already-published calendar events");
  assert.equal(state.events.find((item) => item.id === eventId)?.courseId, courseId, "the preserved calendar event should remain linked to the workspace");
  assert.equal(state.events.find((item) => item.id === eventId)?.sourceId, undefined, "the preserved event should not retain a dangling source link");
  assert.equal(state.events.find((item) => item.id === eventId)?.courseItemId, undefined, "the preserved event should not retain a dangling item link");
  assert.equal(state.courses.find((item) => item.id === courseId)?.gradingContract, undefined, "deleting the source should also remove its course-level grading rule");
}

function testCourseImportLifecycleAndSourceIsolation() {
  resetStore();
  const gradingContract = {
    components: [
      { key: "project", label: "Project", weight: 15 },
      { key: "quizzes", label: "Quizzes", weight: 10 },
      { key: "final", label: "Final", weight: 80 },
    ],
    caps: [{ keys: ["project", "quizzes"], cap: 20 }],
  };
  const courseId = useStore.getState().addCourse({
    code: "QA 402",
    name: "Import lifecycle",
    term: "Summer 2026",
    color: "#0ea5e9",
    priority: "normal",
    weeklyStudyHours: 3,
    gradingContract,
  });
  const firstSourceId = useStore.getState().addCourseSource({
    courseId,
    type: "manual",
    title: "Manual grading rules",
    rawText: "Project 20%, capped at 15%; final 85%.",
  });
  const backupSourceId = useStore.getState().addCourseSource({
    courseId,
    type: "rubric",
    title: "Backup grading rubric",
    rawText: "Project and final rubric.",
  });
  const firstJobId = useStore.getState().addCourseImport({ courseId, sourceId: firstSourceId, courseLabel: "QA 402" });
  useStore.getState().deleteCourseSource(firstSourceId);
  assert.equal(useStore.getState().courseImports.find((job) => job.id === firstJobId)?.dismissed, true, "deleting a source immediately hides its in-flight import");
  assert.ok(useStore.getState().courses.find((value) => value.id === courseId)?.gradingContract, "another grading-capable source preserves the course grading contract");

  const backupJobId = useStore.getState().addCourseImport({ courseId, sourceId: backupSourceId, courseLabel: "QA 402" });
  useStore.getState().deleteCourseSource(backupSourceId);
  assert.equal(useStore.getState().courseImports.find((job) => job.id === backupJobId)?.dismissed, true, "each source owns only its own import indicator");
  assert.equal(useStore.getState().courses.find((value) => value.id === courseId)?.gradingContract, undefined, "the last grading-capable source removes its derived grading contract");

  const retainedIds: string[] = [];
  for (let index = 0; index < 12; index++) {
    retainedIds.push(useStore.getState().addCourseImport({ courseId, courseLabel: `QA 402 run ${index}` }));
  }
  assert.equal(useStore.getState().courseImports.length, 8, "background Workspace imports retain only the eight most recent jobs");
  assert.deepEqual(
    useStore.getState().courseImports.map((job) => job.id),
    retainedIds.slice(-8).reverse(),
    "the import cap evicts only the oldest jobs",
  );
  useStore.getState().updateCourseImport(retainedIds[0], { status: "done", count: 99 });
  assert.equal(useStore.getState().courseImports.some((job) => job.id === retainedIds[0]), false, "late updates cannot resurrect an evicted import job");

  useStore.getState().deleteCourse(courseId);
  assert.ok(useStore.getState().courseImports.every((job) => job.dismissed), "deleting a workspace immediately hides all of its background import indicators");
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

  const guided = syllabusItemToCourseItem("course-1", "source-1", {
    type: "exam",
    title: "Final",
    date: "2026-12-10",
    weight: "40%",
    topics: ["Limits", "Derivatives"],
    mastery: 35,
    estimatedMinutes: 360,
    practicePrompts: ["Solve one related-rates problem without notes."],
    milestone: "Chapters 1-6",
    confidence: 0.98,
  });
  assert.equal(guided.weight, "40%", "syllabus grade weight should remain structured");
  assert.deepEqual(guided.topics, ["Limits", "Derivatives"], "syllabus topics should remain structured");
  assert.equal(guided.mastery, 35, "mastery should remain structured");
  assert.equal(guided.estimatedMinutes, 360, "preparation effort should remain structured");
  assert.deepEqual(guided.practicePrompts, ["Solve one related-rates problem without notes."], "practice prompts should remain structured");
  assert.equal(guided.milestone, "Chapters 1-6", "reading/coverage milestone should remain structured");

  const officeHours = syllabusItemToCourseItem("course-1", "source-1", {
    type: "officeHours",
    title: "Office hours",
    start: "14:00",
    end: "16:00",
    weight: "15%",
    notes: "Weekly quizzes: 15% total.",
    confidence: 0.95,
  });
  assert.equal(officeHours.weight, undefined, "meetings must never retain a grade weight");
  assert.equal(officeHours.notes, undefined, "grade lines leaked into meeting notes should be removed");

  // A weight is a share of the final grade → (0, 100]. The extractor sometimes misfiles a
  // date/time into the weight field ("2000-01-01T08:20:00Z" would otherwise parse to 2000%,
  // corrupting the grade total). It must be dropped at ingestion, not stored or shown.
  const misfiledWeight = syllabusItemToCourseItem("course-1", "source-1", {
    type: "exam",
    title: "Midterm Exam",
    date: "2026-06-02",
    weight: "2000-01-01T08:20:00Z",
    confidence: 1,
  });
  assert.equal(misfiledWeight.weight, undefined, "a non-percentage weight (misfiled timestamp) must be dropped");
  assert.equal(/2000-01-01/.test(misfiledWeight.notes || ""), false, "misfiled weight must not leak into item notes");
  assert.equal(misfiledWeight.date, "2026-06-02", "the item itself (its date) survives even when its weight is garbage");

  const reconciled = reconcileSyllabusItems([
    {
      type: "officeHours",
      title: "Office hours",
      start: "14:00",
      end: "16:00",
      weight: "15%",
      confidence: 0.95,
    },
    {
      type: "exam",
      title: "Final exam",
      date: "2026-12-10",
      confidence: 0.98,
    },
  ], [
    "Final exam: December 10, 2026 — 40%.",
    "Weekly quizzes: 15% total.",
    "Office hours Tuesday 2 PM to 4 PM.",
  ].join("\n"));
  assert.equal(reconciled.find((item) => item.type === "officeHours")?.weight, undefined, "reconciliation should strip meeting weights");
  assert.equal(reconciled.find((item) => item.title === "Final exam")?.weight, "40%", "reconciliation should attach an explicit weight to the matching assessment");
  const quizzes = reconciled.find((item) => /weekly quizzes/i.test(item.title));
  assert.equal(quizzes?.weight, "15%", "omitted standalone grading lines should be recovered");
  assert.equal(quizzes?.type, "quiz", "quiz grading components should retain their assessment type");
  assert.equal(quizzes?.title, "Weekly quizzes", "weighted grading titles should not keep a trailing Total");

  const duplicateWeights = reconcileSyllabusItems([
    { type: "exam", title: "Final Exam", weight: "45%", confidence: 0.9 },
    { type: "grading", title: "Final Exam Weight Summary", weight: "45%", confidence: 0.95 },
    { type: "exam", title: "Midterm Exam", date: "2026-06-03", weight: "25%", confidence: 0.95 },
    { type: "grading", title: "Midterm Weight Summary", weight: "25%", confidence: 0.95 },
    { type: "deadline", title: "Assignment 1", date: "2026-05-27", weight: "5%", confidence: 0.95 },
    { type: "deadline", title: "Assignment 2", date: "2026-06-10", weight: "5%", confidence: 0.95 },
    { type: "deadline", title: "Assignment 3", date: "2026-06-22", weight: "5%", confidence: 0.95 },
    { type: "grading", title: "Assignments Weight Summary", weight: "15%", confidence: 0.95 },
    { type: "grading", title: "Labs and Quiz Weight Summary", weight: "15%", confidence: 0.95 },
  ], [
    "Assignments (3) 15%",
    "Midterm 25%",
    "Labs (4 + Quiz) 15%",
    "Final Exam 45%",
  ].join("\n"));
  const retainedWeight = duplicateWeights.reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  assert.equal(retainedWeight, 100, "dated assessments and aggregate summaries must not double-count course weight");
  assert.equal(duplicateWeights.filter((item) => /final exam/i.test(item.title)).length, 1, "final exam summary should merge into the concrete final");
  assert.equal(duplicateWeights.filter((item) => /midterm/i.test(item.title)).length, 1, "midterm summary should merge into the dated midterm");
  assert.equal(duplicateWeights.some((item) => /assignments weight summary/i.test(item.title)), false, "assignment aggregate should drop when its component weights fully account for it");
  assert.equal(duplicateWeights.some((item) => /labs and quiz/i.test(item.title) && item.weight === "15%"), true, "a standalone aggregate with no component rows should remain");

  const flexiblePhysics = reconcileSyllabusItems([
    ...Array.from({ length: 13 }, (_, index) => ({
      type: "quiz" as const,
      title: `Quiz #${index + 1}`,
      date: `2026-06-${String(Math.min(22, index + 1)).padStart(2, "0")}`,
      weight: "7%",
      confidence: 0.95,
    })),
    ...Array.from({ length: 13 }, (_, index) => ({
      type: "deadline" as const,
      title: `Assignment #${index + 1}`,
      date: `2026-06-${String(Math.min(22, index + 1)).padStart(2, "0")}`,
      weight: "12%",
      confidence: 0.95,
    })),
    { type: "exam", title: "Midterm Exam", date: "2026-05-31", weight: "31%", confidence: 0.98 },
    { type: "exam", title: "Final Exam", weight: "50%", confidence: 0.98 },
    { type: "grading", title: "Final and Midterm Weight Summary", weight: "81%", confidence: 0.98 },
  ], [
    "Weekly Quizzes on WebAssign 7%",
    "Weekly Assignments on WebAssign 12%",
    "Final and Midterm 81% (flexible)",
    "Scheme A: Midterm = 31%, Final = 50%",
    "Scheme B: Midterm = 0%, Final = 81%",
  ].join("\n"));
  const physicsWeight = flexiblePhysics.reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  const quizWeight = flexiblePhysics.filter((item) => /^Quiz #/i.test(item.title)).reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  const assignmentWeight = flexiblePhysics.filter((item) => /^Assignment #/i.test(item.title)).reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  assert.ok(Math.abs(quizWeight - 7) < 0.001, "weekly quiz occurrences should share the 7% category weight");
  assert.ok(Math.abs(assignmentWeight - 12) < 0.001, "weekly assignment occurrences should share the 12% category weight");
  assert.ok(Math.abs(physicsWeight - 100) < 0.002, "flexible PHYS grading should retain one valid 100% scheme");
  assert.equal(flexiblePhysics.some((item) => /final and midterm/i.test(item.title) && item.weight === "81%"), false, "the flexible exam aggregate must not double-count the selected scheme");

  const physicsTextOnly = reconcileSyllabusItems([], [
    "Assessment                                                            Percentage",
    "Weekly Quizzes on WebAssign                                           7%",
    "Weekly Assignments on WebAssign                                       12%",
    "Final and Midterm                                                     81% (flexible)",
    "Scheme A: Midterm = 31%, Final = 50%",
    "Scheme B: Midterm = 0%, Final = 81%",
    "You must obtain a grade of 35% or higher on the Midterm exam to be eligible for Flexible Grading.",
    "Important: In order to pass the course, you must achieve a grade of at least 50% on the final exam.",
  ].join("\n"));
  const physicsTextOnlyWeight = physicsTextOnly.reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  assert.ok(Math.abs(physicsTextOnlyWeight - 100) < 0.002, "text-only PHYS import should recover one valid 100% grading scheme");
  assert.equal(physicsTextOnly.some((item) => /pass|eligible|important/i.test(item.title)), false, "narrative thresholds must never become grade weights");
  assert.equal(physicsTextOnly.find((item) => /weekly quizzes/i.test(item.title))?.weight, "7%");
  assert.equal(physicsTextOnly.find((item) => /weekly assignments/i.test(item.title))?.weight, "12%", "shared words like Weekly/WebAssign must not merge distinct assessment categories");

  const leakedAggregateWeight = reconcileSyllabusItems([
    ...Array.from({ length: 13 }, (_, index) => ({
      type: "deadline" as const,
      title: `Assignment #${index + 1}${index === 0 ? " - Review" : ""}`,
      date: `2026-06-${String(Math.min(22, index + 1)).padStart(2, "0")}`,
      weight: index === 0 ? "12%" : "1%",
      confidence: 0.95,
    })),
  ], "Weekly Assignments on WebAssign 12%");
  const leakedAggregateTotal = leakedAggregateWeight.reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  assert.ok(Math.abs(leakedAggregateTotal - 12) < 0.002, "an aggregate category weight copied onto one specially-labeled occurrence must be redistributed across the full category");
  assert.ok(leakedAggregateWeight.every((item) => Math.abs((Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0) - (12 / 13)) < 0.002));

  const markBasedOutline = reconcileSyllabusItems([], [
    "Grading Scheme",
    "Moodle Assignment 1 (group)",
    "Releasing Week 1 Monday",
    "10 marks",
    "Moodle Assignment 2 (group)",
    "Releasing Week 3 Monday",
    "10 marks",
    "Moodle Assignment 3 (group)",
    "Releasing Week 4 Thursday",
    "video demo",
    "10 marks",
    "Demo of Assignment 1 by all team members (5 marks) 10 marks",
    "Demo of Assignment 2 all team members (5 marks)",
    "In Person Midterm",
    "lecture time",
    "20 marks",
    "Final Exam                                     40 marks",
    "Attendance                                     Negative one mark",
    "TOTAL                                          100 marks",
  ].join("\n"));
  const markBasedTotal = markBasedOutline.reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  assert.equal(markBasedTotal, 100, "a syllabus with an explicit 100-mark total should normalize mark rows into percentage weights");
  assert.equal(markBasedOutline.filter((item) => /demo of assignment/i.test(item.title)).length, 2, "separately stated demo marks should remain separate grade rows");
  assert.equal(markBasedOutline.some((item) => /attendance/i.test(item.title)), false, "negative attendance deductions are not positive grade weights");

  const spacedPdfPercentages = reconcileSyllabusItems([
    { type: "exam", title: "Final 6", confidence: 0.7 },
  ], [
    "Assessment Tool Weight",
    "Midterm on June 2 in tutorial 2 0 %",
    "Final 6 0 %",
    "Project (around end of May)* 6 %",
    "Quizzes (3)* 9 %",
    "WebWork (6)* 10 %",
    "Total 100%",
    "(WebWork + Quizzes + Projects) is 20%.",
  ].join("\n"));
  const spacedPdfTotal = spacedPdfPercentages.reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  assert.ok(Math.abs(spacedPdfTotal - 100) < 0.002, "PDF text with spaced percentage digits should still reconcile to the capped 100% total");
  assert.equal(spacedPdfPercentages.find((item) => item.weight === "60%")?.title, "Final", "a truncated model title should be repaired from the authoritative grading row");

  const pdfOnlyPhysics = reconcileSyllabusItems([
    ...Array.from({ length: 13 }, (_, index) => ({
      type: "quiz" as const,
      title: `Quiz #${index + 1}`,
      date: `2026-06-${String(Math.min(22, index + 1)).padStart(2, "0")}`,
      weight: index === 0 ? "7%" : undefined,
      confidence: 0.95,
    })),
    { type: "quiz", title: "Weekly Quizzes on WebAssign", weight: "7%", confidence: 0.98 },
    ...Array.from({ length: 13 }, (_, index) => ({
      type: "deadline" as const,
      title: `Assignment #${index + 1}`,
      date: `2026-06-${String(Math.min(22, index + 1)).padStart(2, "0")}`,
      weight: index === 0 ? "12%" : undefined,
      confidence: 0.95,
    })),
    { type: "deadline", title: "Weekly Assignments on WebAssign", weight: "12%", confidence: 0.98 },
    { type: "exam", title: "Midterm Exam", date: "2026-05-31", weight: "31%", confidence: 0.98 },
    { type: "exam", title: "Final Exam", weight: "50%", confidence: 0.98 },
    { type: "grading", title: "Final and Midterm Weight Summary", weight: "81%", confidence: 0.98 },
  ], "");
  const pdfOnlyWeight = pdfOnlyPhysics.reduce((sum, item) => sum + (Number(String(item.weight || "").replace(/[^0-9.]/g, "")) || 0), 0);
  assert.ok(Math.abs(pdfOnlyWeight - 100) < 0.002, "PDF-only extraction should reconcile aggregate rows without pasted source text");
  assert.equal(pdfOnlyPhysics.some((item) => /^Weekly (Quizzes|Assignments)/i.test(item.title)), false, "distributed PDF aggregate rows should not remain as duplicate grade components");

  // Some extractions emit the same weekly meeting dozens of times (one real run produced
  // 50 identical "Lecture (Monday)" items). Exact-duplicate meetings must collapse to one…
  const dupMeetings = reconcileSyllabusItems(
    Array.from({ length: 50 }, () => ({
      type: "lecture" as const, title: "Lecture (Monday)", date: "2026-05-11", start: "14:45", end: "16:00", recurrence: "weekly" as const, confidence: 0.9,
    })),
    "",
  );
  assert.equal(dupMeetings.filter((item) => /lecture \(monday\)/i.test(item.title)).length, 1, "identical duplicated meeting items must collapse to one");
  // …while genuinely distinct meetings (different day) are preserved.
  const distinctMeetings = reconcileSyllabusItems([
    { type: "lecture", title: "Lecture (Monday)", date: "2026-05-11", start: "14:45", end: "16:00", confidence: 0.9 },
    { type: "lecture", title: "Lecture (Wednesday)", date: "2026-05-13", start: "14:45", end: "16:00", confidence: 0.9 },
  ], "");
  assert.equal(distinctMeetings.filter((item) => /lecture/i.test(item.title)).length, 2, "distinct meetings on different days must be preserved");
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

  const timetableWeekdays = [
    "2026-08-03", "2026-08-03", "2026-08-03",
    "2026-08-04", "2026-08-04",
    "2026-08-05", "2026-08-05", "2026-08-05",
    "2026-07-30", "2026-07-30",
    "2026-07-31",
  ];
  const semesterAnchors = timetableWeekdays.map((date) => alignImportDateToPeriod(date, "weekly", "2026-06-01"));
  assert.deepEqual(
    semesterAnchors,
    [
      "2026-06-01", "2026-06-01", "2026-06-01",
      "2026-06-02", "2026-06-02",
      "2026-06-03", "2026-06-03", "2026-06-03",
      "2026-06-04", "2026-06-04",
      "2026-06-05",
    ],
    "the photographed 11-block timetable should anchor to the correct first semester week",
  );
  assert.ok(
    semesterAnchors.every((date) => importRecurrenceEnd(
      { category: "school", recurrence: "weekly", endDate: "2026-08-20", indefinite: false },
      date,
    ) === "2026-08-20"),
    "every photographed class series should stop at the selected semester end",
  );
}

function testGradingContractNormalization() {
  // ENGR 213 shape: components sum to 105, {project,quizzes,webwork} capped at 20 → 100.
  const engr = normalizeGradingContract({
    components: [
      { key: "midterm", label: "Midterm", weight: 20 },
      { key: "final", label: "Final", weight: 60 },
      { key: "project", label: "Project", weight: 6 },
      { key: "quizzes", label: "Quizzes", weight: 9 },
      { key: "webwork", label: "WebWork", weight: 10 },
    ],
    caps: [{ keys: ["project", "quizzes", "webwork"], cap: 20 }],
  });
  assert.ok(engr, "capped-group contract survives normalization");
  assert.equal(engr!.caps?.length, 1, "the binding cap is kept");
  assert.equal(contractTotalWeight(engr!), 100, "105% listed → 100% effective after the cap");

  // PHYS 204 shape: schema-friendly variant weights (array) + eligibility fields → best-of.
  const phys = normalizeGradingContract({
    components: [
      { key: "quizzes", label: "Quizzes", weight: 7 },
      { key: "assignments", label: "Assignments", weight: 12 },
      { key: "midterm", label: "Midterm", weight: 31 },
      { key: "final", label: "Final", weight: 50 },
    ],
    variants: [
      { label: "Scheme A", weights: [{ key: "midterm", weight: 31 }, { key: "final", weight: 50 }] },
      { label: "Scheme B", weights: [{ key: "midterm", weight: 0 }, { key: "final", weight: 81 }], eligibilityKey: "midterm", eligibilityMinScore: 35 },
    ],
  });
  assert.ok(phys, "best-of contract survives normalization");
  assert.equal(phys!.variants?.length, 2, "both schemes are kept");
  assert.equal(phys!.variants?.[1].eligibility?.minScore, 35, "the eligibility threshold is preserved (guards against overstating)");
  // Eligible (40≥35) drops the midterm; ineligible (30) must NOT.
  assert.ok(Math.abs((contractCurrentGrade(phys!, { quizzes: 100, assignments: 100, midterm: 40, final: 90 }).percent ?? 0) - 91.9) < 0.1, "eligible → Scheme B");
  assert.ok(Math.abs((contractCurrentGrade(phys!, { quizzes: 100, assignments: 100, midterm: 30, final: 90 }).percent ?? 0) - 73.3) < 0.1, "ineligible → Scheme A (no overstatement)");

  // Plain additive (sums to 100, no cap/variant) → NO contract; flat weights already suffice.
  assert.equal(normalizeGradingContract({ components: [{ key: "midterm", label: "Midterm", weight: 40 }, { key: "final", label: "Final", weight: 60 }] }), undefined, "ordinary grading produces no contract");
  // A non-binding cap (cap ≥ group sum) is dropped rather than kept as a no-op.
  const nonbinding = normalizeGradingContract({ components: [{ key: "a", label: "A", weight: 10 }, { key: "b", label: "B", weight: 10 }], caps: [{ keys: ["a", "b"], cap: 25 }] });
  assert.equal(nonbinding, undefined, "a cap that never binds is not a real contract");
  // Garbage weights are rejected, not parsed into a giant weight.
  assert.equal(normalizeGradingContract({ components: [{ key: "x", label: "X", weight: 2000 as any }, { key: "y", label: "Y", weight: 50 }] }), undefined, "an out-of-range weight is dropped");

  // SAFETY: an ungated "drop the midterm" variant (zeroes a base-positive component with no
  // eligibility) must be discarded — auto-applying it would overstate the grade. Here only the
  // ungated drop-variant exists, so no best-of survives → no contract → safe flat weights.
  const ungatedDrop = normalizeGradingContract({
    components: [{ key: "midterm", label: "Midterm", weight: 40 }, { key: "final", label: "Final", weight: 60 }],
    variants: [{ label: "Drop midterm", weights: [{ key: "midterm", weight: 0 }, { key: "final", weight: 100 }] }],
  });
  assert.equal(ungatedDrop, undefined, "an ungated component-dropping variant is not auto-applied");
  // …but the SAME drop-variant WITH its threshold is kept (safe to apply under the gate).
  const gatedDrop = normalizeGradingContract({
    components: [{ key: "midterm", label: "Midterm", weight: 40 }, { key: "final", label: "Final", weight: 60 }],
    variants: [{ label: "Drop midterm", weights: [{ key: "midterm", weight: 0 }, { key: "final", weight: 100 }], eligibilityKey: "midterm", eligibilityMinScore: 40 }],
  });
  assert.ok(gatedDrop?.variants?.length === 1, "a gated drop-variant is kept");

  const recoveredCap = gradingContractFromText(
    [
      "Project 15%",
      "Weekly quizzes 10%",
      "Final exam 80%",
      "Project and Weekly quizzes combined are capped at 20% of the final grade.",
    ].join("\n"),
    [
      { type: "grading", title: "Project", weight: "15%", confidence: 1 },
      { type: "quiz", title: "Weekly quizzes", weight: "10%", confidence: 1 },
      { type: "exam", title: "Final exam", weight: "80%", confidence: 1 },
    ],
  );
  assert.ok(recoveredCap, "an explicit pasted cap should produce a deterministic grading contract");
  assert.deepEqual(recoveredCap?.caps?.[0]?.keys.sort(), ["project", "weekly_quizzes"], "only components named before the cap phrase should be capped");
  assert.equal(recoveredCap?.caps?.[0]?.cap, 20);
  assert.equal(contractTotalWeight(recoveredCap!), 100, "the recovered cap should turn the nominal 105% table into an effective 100%");

  const separateFinalDate = reconcileSyllabusItems(
    [{ type: "exam", title: "Final exam", weight: "80%", confidence: 0.9 }],
    "Final exam 80%\nFinal exam August 20, 2026.",
  );
  assert.equal(separateFinalDate.length, 1, "a separate final-exam date should merge into the weighted assessment");
  assert.equal(separateFinalDate[0].date, "2026-08-20", "the merged weighted assessment should retain its explicit date");
  assert.equal(separateFinalDate[0].weight, "80%", "the merged assessment should retain its grading weight");
}

testGradingContractNormalization();
testCourseUnlinkSuppression();
testManualCourseItemAndGradingContractDeletionFlow();
testCourseImportLifecycleAndSourceIsolation();
testStaleCourseMetadataRelinksToLiveCourse();
testRotationPatchesWholeSet();
testSyllabusRecurrenceAndSafety();
testDuplicateMeetingFilter();
testImportRecurrenceDefaults();
testImportSchedulePeriods();
testDeletedImportBlocksLateBackgroundUpdates();
testMultipleImportJobsStayIsolated();
testInterruptedImportsSurfaceActionableState();
await testImportPayloadDeletionIsBestEffort();
testImportErrorMessageKeys();
await testExtractJobPollingEdgeCases();
await testImportScreenshotFixtures();

console.log("course/import self-test passed");
