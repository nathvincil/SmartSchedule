import assert from "node:assert/strict";
import type { Course, CourseItem, CourseSource, Goal, PlannerAppChange, SchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const originalWarn = console.warn.bind(console);
const originalError = console.error.bind(console);
const isFirebaseNodeHarnessWarning = (args: unknown[]) =>
  args.join(" ").includes("@firebase/auth") && args.join(" ").includes("Expected a class definition");
console.warn = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalWarn(...args); };
console.error = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalError(...args); };

const { useStore } = await import("../src/lib/store");
const { goalProgress } = await import("../src/lib/goals");
const { __cloudSyncInternalsForTests: sync } = await import("../src/lib/cloudSync");
console.warn = originalWarn;
console.error = originalError;

const SEED = 0x5f3759df;
let randomState = SEED >>> 0;
function random() {
  randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
  return randomState / 0x1_0000_0000;
}

const subscription = {
  tier: "pro" as const,
  interval: "monthly" as const,
  startedAt: 1,
  renewsAt: 4_102_444_800_000,
  status: "active" as const,
  source: "store" as const,
};

function reset(pro = true) {
  useStore.getState().reset();
  useStore.setState({ tier: pro ? "pro" : "free", subscription: pro ? subscription : null });
}

function payload(state: Record<string, unknown>, deleted?: Record<string, unknown>) {
  return JSON.stringify({ state, deleted, version: 0 });
}

function moneyGoal(id: string, patch: Partial<Goal> = {}): Goal {
  return {
    id,
    kind: "money",
    title: "Emergency fund",
    emoji: "$",
    targetAmount: 1_000,
    savedAmount: 100,
    createdAt: 10,
    updatedAt: 10,
    ...patch,
  };
}

function course(id: string, patch: Partial<Course> = {}): Course {
  return {
    id,
    code: "MATH 101",
    name: "Calculus",
    term: "Fall 2026",
    color: "#5b8cff",
    priority: "normal",
    weeklyStudyHours: 3,
    createdAt: 10,
    updatedAt: 10,
    ...patch,
  };
}

function source(id: string, courseId: string, patch: Partial<CourseSource> = {}): CourseSource {
  return {
    id,
    courseId,
    type: "syllabus",
    title: "Syllabus",
    fileName: "syllabus.pdf",
    rawText: "Week 1",
    createdAt: 10,
    updatedAt: 10,
    ...patch,
  };
}

function item(id: string, courseId: string, patch: Partial<CourseItem> = {}): CourseItem {
  return {
    id,
    courseId,
    type: "deadline",
    title: "Assignment 1",
    date: "2026-09-15",
    confidence: 0.9,
    status: "approved",
    createdAt: 10,
    updatedAt: 10,
    ...patch,
  };
}

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "MATH 101 Lecture",
    category: "school",
    date: "2026-09-15",
    start: "10:00",
    end: "11:00",
    ...patch,
  };
}

function assertGoalIntegrity(goals: Goal[], label: string) {
  const ids = new Set<string>();
  for (const goal of goals) {
    assert.ok(goal.id && !ids.has(goal.id), `${label}: goal ids must be unique`);
    ids.add(goal.id);
    assert.ok(goal.title.trim(), `${label}: goal title required`);
    assert.ok(Number.isFinite(goal.createdAt) && goal.createdAt >= 0, `${label}: finite createdAt`);
    if (goal.updatedAt != null) assert.ok(Number.isFinite(goal.updatedAt) && goal.updatedAt >= goal.createdAt, `${label}: valid updatedAt`);
    if (goal.kind === "money") {
      assert.ok(Number.isFinite(goal.targetAmount) && (goal.targetAmount || 0) > 0, `${label}: positive money target`);
      assert.ok(Number.isFinite(goal.savedAmount) && (goal.savedAmount || 0) >= 0, `${label}: nonnegative savings`);
      assert.equal(goal.startDate, undefined, `${label}: money goal has no journey start`);
      assert.equal(goal.cadence, undefined, `${label}: money goal has no cadence`);
    } else {
      assert.equal(goal.targetAmount, undefined, `${label}: event goal has no money target`);
      assert.equal(goal.savedAmount, undefined, `${label}: event goal has no balance`);
      assert.equal(goal.deadline, undefined, `${label}: event goal has no money deadline`);
    }
    const progress = goalProgress(goal, "2026-09-15");
    assert.ok(Number.isFinite(progress.pct) && progress.pct >= 0 && progress.pct <= 1, `${label}: finite bounded progress`);
  }
}

function assertWorkspaceIntegrity(label: string) {
  const state = useStore.getState();
  const courseIds = new Set(state.courses.map((value) => value.id));
  const sourceById = new Map(state.courseSources.map((value) => [value.id, value]));
  const itemIds = new Set<string>();
  assert.equal(courseIds.size, state.courses.length, `${label}: unique course ids`);
  for (const value of state.courses) {
    assert.ok(value.code.trim() && value.name.trim(), `${label}: course identity required`);
    assert.ok(Number.isFinite(value.weeklyStudyHours) && value.weeklyStudyHours >= 0 && value.weeklyStudyHours <= 80, `${label}: study hours bounded`);
    assert.ok(Number.isFinite(value.updatedAt) && value.updatedAt >= value.createdAt, `${label}: course timestamp valid`);
  }
  for (const value of state.courseSources) {
    assert.ok(courseIds.has(value.courseId), `${label}: source course exists`);
    assert.ok(value.title.trim(), `${label}: source title required`);
    if (value.updatedAt != null) assert.ok(Number.isFinite(value.updatedAt) && value.updatedAt >= value.createdAt, `${label}: source timestamp valid`);
  }
  for (const value of state.courseItems) {
    assert.ok(!itemIds.has(value.id), `${label}: unique item ids`);
    itemIds.add(value.id);
    assert.ok(courseIds.has(value.courseId), `${label}: item course exists`);
    if (value.sourceId) {
      const linkedSource = sourceById.get(value.sourceId);
      assert.ok(linkedSource && linkedSource.courseId === value.courseId, `${label}: item source belongs to course`);
    }
    assert.ok(value.title.trim(), `${label}: item title required`);
    assert.ok(Number.isFinite(value.confidence) && value.confidence >= 0 && value.confidence <= 1, `${label}: confidence bounded`);
    if (value.start && value.end) assert.ok(value.end > value.start, `${label}: end follows start`);
    if (value.updatedAt != null) assert.ok(Number.isFinite(value.updatedAt) && value.updatedAt >= value.createdAt, `${label}: item timestamp valid`);
  }
}

const goalBuckets: Record<string, number> = {};
const workspaceBuckets: Record<string, number> = {};
let goalScenarios = 0;
let workspaceScenarios = 0;

function runGoal(bucket: string, index: number, test: () => void) {
  try {
    test();
  } catch (error) {
    throw new Error(`Goal ${bucket} scenario ${index} failed`, { cause: error });
  }
  goalBuckets[bucket] = (goalBuckets[bucket] || 0) + 1;
  goalScenarios++;
}

function runWorkspace(bucket: string, index: number, test: () => void) {
  try {
    test();
  } catch (error) {
    throw new Error(`Workspace ${bucket} scenario ${index} failed`, { cause: error });
  }
  workspaceBuckets[bucket] = (workspaceBuckets[bucket] || 0) + 1;
  workspaceScenarios++;
}

for (let index = 0; index < 4_000; index++) {
  runGoal("direct-crud", index, () => {
    reset();
    const target = 100 + index % 9_000;
    const initial = index % target;
    const id = useStore.getState().addUserGoal({ kind: "money", title: ` Fund ${index} `, emoji: "$", targetAmount: target, savedAmount: initial });
    let saved = useStore.getState().userGoals.find((value) => value.id === id)!;
    const firstTimestamp = saved.updatedAt || 0;
    const contribution = Math.round((1 + random() * 50) * 100) / 100;
    useStore.getState().contributeToGoal(id, contribution);
    useStore.getState().contributeToGoal(id, Number.POSITIVE_INFINITY);
    useStore.getState().contributeToGoal(id, -100_000);
    saved = useStore.getState().userGoals.find((value) => value.id === id)!;
    assert.equal(saved.savedAmount, 0, "withdrawals clamp at zero and infinity is ignored");
    assert.ok((saved.updatedAt || 0) > firstTimestamp, "mutations advance conflict timestamp");
    useStore.getState().updateUserGoal(id, { title: `Updated ${index}`, targetAmount: target + 1 });
    assertGoalIntegrity(useStore.getState().userGoals, "direct CRUD");
    useStore.getState().deleteUserGoal(id);
    assert.equal(useStore.getState().userGoals.length, 0, "goal delete is exact");
  });
}

const malformedNumbers: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10_000, "999999999999"];
for (let index = 0; index < 4_000; index++) {
  runGoal("malformed-and-preferences", index, () => {
    reset();
    const malformed = malformedNumbers[index % malformedNumbers.length];
    useStore.getState().setGoals({
      sleepTarget: malformed as number,
      maxWorkHours: malformed as number,
      studyTarget: malformed as number,
      wage: malformed as number,
      commuteBuffer: malformed as number,
      commuteMethod: "teleport" as any,
    });
    const prefs = useStore.getState().goals;
    assert.ok(prefs.sleepTarget >= 0 && prefs.sleepTarget <= 24, "sleep target bounded");
    assert.ok(prefs.maxWorkHours >= 0 && prefs.maxWorkHours <= 168, "work target bounded");
    assert.ok(prefs.studyTarget >= 0 && prefs.studyTarget <= 168, "study target bounded");
    assert.ok(prefs.wage >= 0 && prefs.wage <= 100_000, "wage bounded");
    assert.ok(Number.isInteger(prefs.commuteBuffer) && prefs.commuteBuffer >= 0 && prefs.commuteBuffer <= 240, "commute bounded");
    assert.equal(prefs.commuteMethod, "transit", "unknown commute method falls back");

    useStore.getState().addUserGoal({ kind: "money", title: "Invalid", emoji: "$", targetAmount: malformed as number, savedAmount: malformed as number });
    const numericTarget = typeof malformed === "string" ? Number(malformed) : malformed;
    const acceptedNumericString = typeof numericTarget === "number" && Number.isFinite(numericTarget) && numericTarget > 0;
    assert.equal(useStore.getState().userGoals.length, acceptedNumericString ? 1 : 0, "invalid goals are rejected and numeric strings are normalized");
    assertGoalIntegrity(useStore.getState().userGoals, "normalized numeric-string goal");
    const invalidMoney = moneyGoal("bad", { targetAmount: malformed as number, savedAmount: malformed as number });
    const invalidEvent: Goal = { id: "event", kind: "event", title: "Journey", emoji: "*", createdAt: Number.NaN, startDate: "not-a-date" };
    for (const value of [invalidMoney, invalidEvent]) {
      const progress = goalProgress(value, index % 2 ? "invalid" : "2026-09-15");
      assert.ok(Number.isFinite(progress.pct) && progress.pct >= 0 && progress.pct <= 1, "malformed goal progress stays bounded");
    }
  });
}

for (let index = 0; index < 4_000; index++) {
  runGoal("event-and-entitlement", index, () => {
    const pro = index % 8 !== 0;
    reset(pro);
    const change: PlannerAppChange = {
      domain: "goal",
      op: "add",
      data: { kind: "event", title: `Read daily ${index}`, startDate: "2026-01-01", cadence: index % 2 ? "daily" : "weekly" },
    };
    const applied = useStore.getState().applyAppChanges([change], "event goal depth");
    if (!pro) {
      assert.equal(applied.set, null, "free Planner goal mutation is gated");
      assert.equal(useStore.getState().userGoals.length, 0, "free mutation has no side effect");
      const id = useStore.getState().addUserGoal({ kind: "event", title: "Local journey", emoji: "*", startDate: "2026-01-01", cadence: "daily" });
      useStore.getState().contributeToGoal(id, 50);
      assert.equal(useStore.getState().userGoals[0].savedAmount, undefined, "event goals cannot receive money");
      assertGoalIntegrity(useStore.getState().userGoals, "free direct event");
      return;
    }
    assert.ok(applied.set, "Pro Planner event goal applies");
    const id = applied.applied.find((value) => value.domain === "goal")?.id!;
    useStore.getState().contributeToGoal(id, 50);
    assertGoalIntegrity(useStore.getState().userGoals, "Planner event goal");
    useStore.getState().undoAppChangeSet(applied.set!.id);
    assert.equal(useStore.getState().userGoals.length, 0, "event goal undo restores state");
  });
}

for (let index = 0; index < 4_000; index++) {
  runGoal("planner-and-undo", index, () => {
    reset();
    const added = useStore.getState().applyAppChanges([
      { domain: "goal", op: "add", data: { title: `Planner fund ${index}`, targetAmount: 1_000 + index, savedAmount: index % 100 } },
    ], "goal add depth");
    assert.equal(added.failedOps.length, 0, "Planner goal add succeeds");
    const id = added.applied.find((value) => value.domain === "goal")?.id!;
    const before = useStore.getState().userGoals[0].savedAmount || 0;
    const incremented = useStore.getState().applyAppChanges([
      { domain: "goal", op: "increment", id, data: { field: "savedAmount", value: 25.25 } },
    ], "goal increment depth");
    assert.equal(useStore.getState().userGoals[0].savedAmount, Math.round((before + 25.25) * 100) / 100, "Planner contribution is exact");
    assertGoalIntegrity(useStore.getState().userGoals, "Planner money goal");
    useStore.getState().undoAppChangeSet(incremented.set!.id);
    assert.equal(useStore.getState().userGoals[0].savedAmount, before, "contribution undo restores balance");
    useStore.getState().undoAppChangeSet(added.set!.id);
    assert.equal(useStore.getState().userGoals.length, 0, "goal add undo removes record");
  });
}

for (let index = 0; index < 4_000; index++) {
  runGoal("cloud-conflicts", index, () => {
    const id = `goal-${index}`;
    const mode = index % 4;
    const remote = moneyGoal(id, { savedAmount: 700, updatedAt: mode === 0 ? 30 : mode === 1 ? 50 : undefined });
    const local = moneyGoal(id, { title: "Local title", savedAmount: 100, updatedAt: mode === 0 ? 60 : mode === 1 ? 20 : undefined });
    const deleted = mode === 3 ? { userGoals: { [`id:${id}`]: Date.now() } } : undefined;
    const mergedPayload = sync.mergePayloads(payload({ userGoals: [local] }, deleted), payload({ userGoals: [remote] }));
    const goals = sync.parsePayload(mergedPayload).state.userGoals as Goal[];
    if (mode === 3) {
      assert.equal(goals.length, 0, "goal tombstone wins over stale copies");
      return;
    }
    assertGoalIntegrity(goals, "cloud goal");
    if (mode === 0) assert.equal(goals[0].savedAmount, 100, "newer withdrawal wins");
    if (mode === 1) assert.equal(goals[0].savedAmount, 700, "newer remote contribution wins");
    if (mode === 2) assert.equal(goals[0].savedAmount, 700, "legacy records preserve maximum contribution");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("direct-idempotency", index, () => {
    reset();
    const courseId = useStore.getState().addCourse({
      code: `MATH ${100 + index % 50}`,
      name: `Calculus ${index % 50}`,
      term: "Fall 2026",
      color: "#5b8cff",
      priority: "normal",
      weeklyStudyHours: 3,
    });
    const duplicateId = useStore.getState().addCourse({
      code: `math ${100 + index % 50}`,
      name: "Updated calculus",
      term: "Fall 2026",
      color: "#34d399",
      priority: "high",
      weeklyStudyHours: 5,
    });
    assert.equal(duplicateId, courseId, "duplicate course returns canonical id");
    assert.equal(useStore.getState().courses.length, 1, "duplicate course updates in place");
    const sourceDraft = { courseId, type: "syllabus" as const, title: "Syllabus", fileName: "course.pdf", rawText: "Week 1" };
    const sourceId = useStore.getState().addCourseSource(sourceDraft);
    const duplicateSourceId = useStore.getState().addCourseSource({ ...sourceDraft, rawText: "Week 1 revised" });
    assert.equal(duplicateSourceId, sourceId, "duplicate source returns canonical id");
    assert.equal(useStore.getState().courseSources.length, 1, "source retry is idempotent");
    const itemDraft = { courseId, sourceId, type: "lecture" as const, title: "Lecture 1", date: "2026-09-15", start: "10:00", end: "11:00", confidence: 0.8, status: "approved" as const };
    const firstItemId = useStore.getState().addCourseItems([itemDraft])[0];
    const secondItemId = useStore.getState().addCourseItems([itemDraft])[0];
    assert.equal(secondItemId, firstItemId, "duplicate item returns canonical id");
    assert.equal(useStore.getState().courseItems.length, 1, "item retry is idempotent");
    assertWorkspaceIntegrity("direct idempotency");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("validation-and-cascade", index, () => {
    reset();
    useStore.getState().addCourseSource({ courseId: "missing", type: "manual", title: "Orphan" });
    useStore.getState().addCourseItems([{ courseId: "missing", type: "topic", title: "Orphan", confidence: 2, status: "approved" }]);
    assert.equal(useStore.getState().courseSources.length, 0, "orphan source rejected");
    assert.equal(useStore.getState().courseItems.length, 0, "orphan item rejected");
    const courseId = useStore.getState().addCourse({ code: "COMP 248", name: "Programming", term: "Fall", color: "bad" as any, priority: "urgent" as any, weeklyStudyHours: 500 });
    const otherCourseId = useStore.getState().addCourse({ code: "PHYS 204", name: "Mechanics", term: "Fall", color: "#34d399", priority: "normal", weeklyStudyHours: 3 });
    const wrongSource = useStore.getState().addCourseSource({ courseId: otherCourseId, type: "manual", title: "Other" });
    const itemId = useStore.getState().addCourseItems([{ courseId, sourceId: wrongSource, type: "lab", title: "Lab", date: "2026-09-15", start: "12:00", end: "11:00", confidence: 8, status: "approved" }])[0];
    const value = useStore.getState().courseItems.find((candidate) => candidate.id === itemId)!;
    assert.equal(value.sourceId, undefined, "cross-course source link removed");
    assert.equal(value.end, undefined, "backwards time range removed");
    assert.equal(value.confidence, 1, "confidence clamped");
    useStore.setState({ events: [event("linked", { courseId, courseItemId: itemId })] });
    useStore.getState().deleteCourse(courseId);
    const linkedEvent = useStore.getState().events[0];
    assert.equal(linkedEvent.courseId, undefined, "course delete detaches event");
    assert.equal(linkedEvent.courseItemId, undefined, "course delete detaches item link");
    assert.equal(linkedEvent.courseAutoLinkSuppressed, true, "deleted course is not immediately auto-linked again");
    assertWorkspaceIntegrity("validation cascade");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("planner-retry-and-undo", index, () => {
    const pro = index % 10 !== 0;
    reset(pro);
    const itemChange: PlannerAppChange = {
      domain: "courseItem",
      op: "add",
      data: { courseCode: `SOEN ${200 + index % 40}`, courseName: "Software", type: "lecture", title: "Lecture 1", date: "2026-09-15", start: "10:00", end: "11:00" },
    };
    const first = useStore.getState().applyAppChanges([itemChange], "workspace Planner depth");
    if (!pro) {
      assert.equal(first.set, null, "free Workspace Planner mutation is gated");
      assert.equal(useStore.getState().courses.length, 0, "free Workspace mutation has no side effect");
      return;
    }
    const retry = useStore.getState().applyAppChanges([itemChange], "workspace Planner retry");
    assert.equal(useStore.getState().courses.length, 1, "Planner retry keeps one course");
    assert.equal(useStore.getState().courseItems.length, 1, "Planner retry keeps one item");
    const courseId = useStore.getState().courses[0].id;
    const sourceChange: PlannerAppChange = { domain: "courseSource", op: "add", data: { courseId, type: "syllabus", title: "Syllabus", fileName: "syllabus.pdf", rawText: "Week 1" } };
    const sourceFirst = useStore.getState().applyAppChanges([sourceChange], "source add");
    const sourceRetry = useStore.getState().applyAppChanges([{ ...sourceChange, data: { ...sourceChange.data, rawText: "Week 1 revised" } }], "source retry");
    assert.equal(useStore.getState().courseSources.length, 1, "Planner source retry is idempotent");
    const itemId = useStore.getState().courseItems[0].id;
    const invalidTimeEdit = useStore.getState().applyAppChanges([{ domain: "courseItem", op: "edit", id: itemId, patch: { start: "12:00", end: "11:00" } }], "invalid time edit");
    assert.equal(useStore.getState().courseItems[0].end, undefined, "Planner edit removes backwards end time");
    assertWorkspaceIntegrity("Planner retry");
    if (index % 20 === 1) {
      useStore.getState().undoAppChangeSet(invalidTimeEdit.set!.id);
      useStore.getState().undoAppChangeSet(sourceRetry.set!.id);
      useStore.getState().undoAppChangeSet(sourceFirst.set!.id);
      useStore.getState().undoAppChangeSet(retry.set!.id);
      useStore.getState().undoAppChangeSet(first.set!.id);
      assert.equal(useStore.getState().courses.length, 0, "Planner undo removes auto-created course");
      assert.equal(useStore.getState().courseSources.length, 0, "Planner undo removes source");
      assert.equal(useStore.getState().courseItems.length, 0, "Planner undo removes item");
    }
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("cloud-conflicts-and-orphans", index, () => {
    const courseId = `course-${index}`;
    const sourceId = `source-${index}`;
    const itemId = `item-${index}`;
    const eventId = `event-${index}`;
    const localNewer = index % 2 === 0;
    const localAt = localNewer ? 60 : 20;
    const remoteAt = localNewer ? 30 : 70;
    const localState = {
      courses: [course(courseId, { name: "Local", updatedAt: localAt })],
      courseSources: [source(sourceId, courseId, { rawText: "Local source", updatedAt: localAt })],
      courseItems: [item(itemId, courseId, { sourceId, status: "dismissed", updatedAt: localAt, createdEventIds: [eventId, "missing"] })],
      events: [event(eventId, { courseId, courseItemId: itemId, sourceId })],
      links: [],
    };
    const remoteState = {
      courses: [course(courseId, { name: "Remote", updatedAt: remoteAt })],
      courseSources: [source(sourceId, courseId, { rawText: "Remote source", updatedAt: remoteAt })],
      courseItems: [item(itemId, courseId, { sourceId, status: "approved", updatedAt: remoteAt, createdEventIds: [eventId] })],
      events: [event(eventId, { courseId, courseItemId: itemId, sourceId })],
      links: [],
    };
    const tombstone = index % 5 === 0 ? { courses: { [`id:${courseId}`]: Date.now() } } : undefined;
    const parsed = sync.parsePayload(sync.mergePayloads(payload(localState, tombstone), payload(remoteState))).state;
    const courses = parsed.courses as Course[];
    const sources = parsed.courseSources as CourseSource[];
    const items = parsed.courseItems as CourseItem[];
    const events = parsed.events as SchedEvent[];
    if (tombstone) {
      assert.equal(courses.length, 0, "course tombstone removes course");
      assert.equal(sources.length, 0, "orphan source pruned after course deletion");
      assert.equal(items.length, 0, "orphan item pruned after course deletion");
      assert.equal(events[0].courseId, undefined, "event course link pruned");
      assert.equal(events[0].courseItemId, undefined, "event item link pruned");
      assert.equal(events[0].courseAutoLinkSuppressed, true, "cloud deletion suppresses relink");
      return;
    }
    const expectedName = localNewer ? "Local" : "Remote";
    assert.equal(courses[0].name, expectedName, "newest course wins cloud conflict");
    assert.equal(sources[0].rawText, localNewer ? "Local source" : "Remote source", "newest source wins cloud conflict");
    assert.equal(items[0].status, localNewer ? "dismissed" : "approved", "newest item wins cloud conflict");
    assert.deepEqual(items[0].createdEventIds, [eventId], "stale created event ids pruned");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("cross-domain-integration", index, () => {
    reset();
    const goalId = useStore.getState().addUserGoal({ kind: "money", title: "Tuition", emoji: "$", targetAmount: 5_000, savedAmount: 500 });
    const expenseId = useStore.getState().addExpense({ title: "Book", amount: 50, category: "school", date: "2026-09-15", flow: "expense" });
    const eventId = useStore.getState().addEvent({ title: `COMP ${200 + index % 30} Lecture`, category: "school", date: "2026-09-15", start: "10:00", end: "11:00" });
    useStore.getState().syncCoursesFromSchedule();
    const derived = useStore.getState().courses[0];
    assert.ok(derived, "schedule derives a workspace course");
    assert.equal(useStore.getState().events.find((value) => value.id === eventId)?.courseId, derived.id, "derived course links to event");
    const itemId = useStore.getState().addCourseItems([{ courseId: derived.id, type: "deadline", title: "Project", date: "2026-09-20", confidence: 0.8, status: "needsReview" }])[0];
    const beforeTimestamp = useStore.getState().courseItems[0].updatedAt || 0;
    useStore.getState().linkCourseItemEvents(itemId, [eventId, eventId, "missing"]);
    useStore.getState().markCourseItems([itemId], "approved");
    const linked = useStore.getState().courseItems[0];
    assert.deepEqual(linked.createdEventIds, [eventId], "item links only existing unique events");
    assert.ok((linked.updatedAt || 0) > beforeTimestamp, "link/status mutations advance timestamp");
    useStore.getState().deleteCourse(derived.id);
    assert.ok(useStore.getState().userGoals.some((value) => value.id === goalId), "Workspace deletion preserves goals");
    assert.ok(useStore.getState().expenses.some((value) => value.id === expenseId), "Workspace deletion preserves money data");
    assert.ok(useStore.getState().events.some((value) => value.id === eventId), "Workspace deletion preserves calendar event");
    assert.equal(useStore.getState().events.find((value) => value.id === eventId)?.courseId, undefined, "Workspace deletion detaches calendar event");
    assertGoalIntegrity(useStore.getState().userGoals, "cross-domain goal");
    assertWorkspaceIntegrity("cross-domain Workspace");
  });
}

assert.equal(goalScenarios, 20_000, "Goal gate must execute exactly 20,000 scenarios");
assert.equal(workspaceScenarios, 20_000, "Workspace gate must execute exactly 20,000 scenarios");
assert.deepEqual(Object.values(goalBuckets), [4_000, 4_000, 4_000, 4_000, 4_000], "Goal buckets must be balanced");
assert.deepEqual(Object.values(workspaceBuckets), [4_000, 4_000, 4_000, 4_000, 4_000], "Workspace buckets must be balanced");

console.log(JSON.stringify({
  ok: true,
  seed: `0x${SEED.toString(16)}`,
  goalScenarios,
  workspaceScenarios,
  totalScenarios: goalScenarios + workspaceScenarios,
  goalBuckets,
  workspaceBuckets,
}, null, 2));
