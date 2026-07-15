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

const SEED = 0xc0ffee42;
let rngState = SEED >>> 0;
function random() {
  rngState = (Math.imul(rngState, 1103515245) + 12345) >>> 0;
  return rngState / 0x1_0000_0000;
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
    title: "Fund",
    emoji: "$",
    targetAmount: 1_000,
    savedAmount: 100,
    createdAt: 10,
    updatedAt: 20,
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
    updatedAt: 20,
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
    updatedAt: 20,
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
    updatedAt: 20,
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

function assertGoalGraph(goals: Goal[], label: string) {
  const ids = new Set<string>();
  for (const goal of goals) {
    assert.ok(goal.id && !ids.has(goal.id), `${label}: unique goal id`);
    ids.add(goal.id);
    assert.ok(goal.title.trim().length > 0 && goal.title.length <= 120, `${label}: normalized title`);
    assert.ok(Number.isFinite(goal.createdAt) && goal.createdAt >= 0, `${label}: valid createdAt`);
    if (goal.updatedAt != null) assert.ok(Number.isFinite(goal.updatedAt) && goal.updatedAt >= goal.createdAt, `${label}: monotonic timestamp`);
    if (goal.kind === "money") {
      assert.ok(Number.isFinite(goal.targetAmount) && (goal.targetAmount || 0) > 0, `${label}: positive target`);
      assert.ok(Number.isFinite(goal.savedAmount) && (goal.savedAmount || 0) >= 0, `${label}: nonnegative balance`);
      assert.equal(goal.startDate, undefined, `${label}: no event field on money goal`);
      assert.equal(goal.cadence, undefined, `${label}: no cadence on money goal`);
    } else {
      assert.equal(goal.targetAmount, undefined, `${label}: no target on event goal`);
      assert.equal(goal.savedAmount, undefined, `${label}: no balance on event goal`);
      assert.equal(goal.deadline, undefined, `${label}: no deadline on event goal`);
      assert.equal(goal.destination, undefined, `${label}: no destination on event goal`);
    }
    const progress = goalProgress(goal, "2028-02-29");
    assert.ok(Number.isFinite(progress.pct) && progress.pct >= 0 && progress.pct <= 1, `${label}: bounded progress`);
  }
}

function assertWorkspaceGraph(label: string) {
  const state = useStore.getState();
  const courseIds = new Set(state.courses.map((value) => value.id));
  const sourceById = new Map(state.courseSources.map((value) => [value.id, value]));
  const itemIds = new Set(state.courseItems.map((value) => value.id));
  assert.equal(courseIds.size, state.courses.length, `${label}: unique courses`);
  assert.equal(sourceById.size, state.courseSources.length, `${label}: unique sources`);
  assert.equal(itemIds.size, state.courseItems.length, `${label}: unique items`);
  for (const value of state.courses) {
    assert.ok(value.code.trim() || value.name.trim(), `${label}: course identity`);
    assert.ok(Number.isFinite(value.weeklyStudyHours) && value.weeklyStudyHours >= 0 && value.weeklyStudyHours <= 80, `${label}: bounded study hours`);
  }
  for (const value of state.courseSources) {
    assert.ok(courseIds.has(value.courseId), `${label}: source course exists`);
    assert.ok(value.title.trim(), `${label}: source title`);
  }
  for (const value of state.courseItems) {
    assert.ok(courseIds.has(value.courseId), `${label}: item course exists`);
    assert.ok(value.title.trim(), `${label}: item title`);
    if (value.sourceId) {
      const linked = sourceById.get(value.sourceId);
      assert.ok(linked && linked.courseId === value.courseId, `${label}: source relationship valid`);
    }
    if (value.start && value.end) assert.ok(value.end > value.start, `${label}: valid time range`);
    assert.ok(Number.isFinite(value.confidence) && value.confidence >= 0 && value.confidence <= 1, `${label}: confidence bounded`);
    for (const eventId of value.createdEventIds || []) assert.ok(state.events.some((candidate) => candidate.id === eventId), `${label}: linked event exists`);
  }
  for (const value of state.events) {
    if (value.courseId) assert.ok(courseIds.has(value.courseId), `${label}: event course exists`);
    if (value.sourceId) assert.ok(sourceById.has(value.sourceId), `${label}: event source exists`);
    if (value.courseItemId) assert.ok(itemIds.has(value.courseItemId), `${label}: event item exists`);
  }
}

function parsedState(value: string) {
  return sync.parsePayload(value).state as Record<string, unknown>;
}

function canonicalSlice(state: Record<string, unknown>, keys: string[]) {
  const normalized: Record<string, unknown> = {};
  for (const key of keys) {
    const value = state[key];
    normalized[key] = Array.isArray(value)
      ? [...value].sort((a: any, b: any) => String(a?.id || "").localeCompare(String(b?.id || "")))
      : value;
  }
  return JSON.stringify(normalized);
}

const goalBuckets: Record<string, number> = {};
const workspaceBuckets: Record<string, number> = {};
let goalScenarios = 0;
let workspaceScenarios = 0;

function runGoal(bucket: string, index: number, test: () => void) {
  try {
    test();
  } catch (error) {
    throw new Error(`Advanced Goal ${bucket} scenario ${index} failed`, { cause: error });
  }
  goalBuckets[bucket] = (goalBuckets[bucket] || 0) + 1;
  goalScenarios++;
}

function runWorkspace(bucket: string, index: number, test: () => void) {
  try {
    test();
  } catch (error) {
    throw new Error(`Advanced Workspace ${bucket} scenario ${index} failed`, { cause: error });
  }
  workspaceBuckets[bucket] = (workspaceBuckets[bucket] || 0) + 1;
  workspaceScenarios++;
}

for (let index = 0; index < 4_000; index++) {
  runGoal("long-direct-state-machines", index, () => {
    reset();
    const expenseId = useStore.getState().addExpense({ title: "Sentinel", amount: 12, category: "other", date: "2028-02-29", flow: "expense" });
    const primaryId = useStore.getState().addUserGoal({ kind: "money", title: `Primary ${index}`, emoji: "$", targetAmount: 10_000, savedAmount: 500 });
    const secondaryId = useStore.getState().addUserGoal({ kind: "money", title: `Secondary ${index}`, emoji: "$", targetAmount: 2_000, savedAmount: 50 });
    const journeyId = useStore.getState().addUserGoal({ kind: "event", title: `Journey ${index}`, emoji: "*", startDate: "2024-02-29", cadence: "weekly" });
    let expected = 500;
    let previousTimestamp = useStore.getState().userGoals.find((value) => value.id === primaryId)?.updatedAt || 0;
    for (let step = 0; step < 16; step++) {
      const raw = Math.round((random() * 400 - 175) * 100) / 100;
      useStore.getState().contributeToGoal(primaryId, raw);
      expected = Math.round(Math.max(0, expected + raw) * 100) / 100;
      const primary = useStore.getState().userGoals.find((value) => value.id === primaryId)!;
      assert.equal(primary.savedAmount, expected, "direct sequence balance matches model");
      assert.ok((primary.updatedAt || 0) > previousTimestamp, "every effective contribution advances timestamp");
      previousTimestamp = primary.updatedAt || 0;
      if (step % 4 === 0) useStore.getState().updateUserGoal(primaryId, { destination: `Place ${step}`, deadline: `2029-0${step / 4 + 1}-15` });
      if (step === 5) useStore.getState().updateUserGoal(journeyId, { cadence: undefined });
      if (step === 7) useStore.getState().updateUserGoal(secondaryId, { kind: "event", startDate: "2025-01-01", cadence: "daily" });
      if (step === 10) useStore.getState().updateUserGoal(secondaryId, { kind: "money", targetAmount: 3_000, savedAmount: 125 });
      if (step === 13) useStore.getState().updateUserGoal(primaryId, { destination: "", deadline: "" });
    }
    const journey = useStore.getState().userGoals.find((value) => value.id === journeyId)!;
    assert.equal(journey.cadence, undefined, "optional cadence can be cleared");
    const primary = useStore.getState().userGoals.find((value) => value.id === primaryId)!;
    assert.equal(primary.destination, undefined, "destination can be cleared");
    assert.equal(primary.deadline, undefined, "deadline can be cleared");
    assertGoalGraph(useStore.getState().userGoals, "long direct state machine");
    assert.ok(useStore.getState().expenses.some((value) => value.id === expenseId), "Goal operations preserve expenses");
  });
}

for (let index = 0; index < 4_000; index++) {
  runGoal("planner-history-partial-failure", index, () => {
    reset();
    const id = useStore.getState().addUserGoal({ kind: "money", title: `History ${index}`, emoji: "$", targetAmount: 5_000, savedAmount: 0 });
    for (let step = 0; step < 25; step++) {
      const changes: PlannerAppChange[] = [
        { domain: "goal", op: "increment", id, data: { field: "savedAmount", value: 1 } },
      ];
      if (step % 5 === 0) changes.push({ domain: "goal", op: "edit", id: `missing-${step}`, patch: { title: "Missing" } });
      const result = useStore.getState().applyAppChanges(changes, `history step ${step}`);
      assert.ok(result.set, "effective part of mixed Planner batch is retained");
      if (step % 5 === 0) assert.ok(result.failedOps.length >= 1, "mixed batch reports missing target");
    }
    assert.equal(useStore.getState().userGoals[0].savedAmount, 25, "all Planner increments applied once");
    assert.equal(useStore.getState().appHistory.length, 20, "Planner history remains bounded");
    const retained = useStore.getState().appHistory.map((value) => value.id);
    for (const setId of retained) useStore.getState().undoAppChangeSet(setId);
    assert.equal(useStore.getState().userGoals[0].savedAmount, 5, "undoing retained history preserves five evicted operations");
    assertGoalGraph(useStore.getState().userGoals, "Planner history chain");
  });
}

for (let index = 0; index < 4_000; index++) {
  runGoal("kind-transitions-and-progress", index, () => {
    reset();
    const id = useStore.getState().addUserGoal({ kind: "event", title: "X".repeat(200), emoji: "*", startDate: "2024-02-29", cadence: "daily" });
    useStore.getState().updateUserGoal(id, { cadence: "none" as any, startDate: "not-a-date" });
    let value = useStore.getState().userGoals[0];
    assert.equal(value.cadence, undefined, "invalid cadence clears optional cadence");
    assert.equal(value.startDate, undefined, "invalid start date clears optional date");
    const toMoney = useStore.getState().applyAppChanges([
      { domain: "goal", op: "edit", id, patch: { kind: "money", targetAmount: "1,234.56", savedAmount: "25.55", deadline: "2030-02-28", destination: "Moon" } },
    ], "event to money");
    assert.ok(toMoney.set, "event to money transition applies with complete target");
    value = useStore.getState().userGoals[0];
    assert.equal(value.kind, "money", "kind changed to money");
    assert.equal(value.targetAmount, 1234.56, "formatted target normalized");
    assert.equal(value.startDate, undefined, "event date stripped from money goal");
    useStore.getState().applyAppChanges([{ domain: "goal", op: "edit", id, patch: { deadline: "", destination: "" } }], "clear money metadata");
    value = useStore.getState().userGoals[0];
    assert.equal(value.deadline, undefined, "Planner clears deadline");
    assert.equal(value.destination, undefined, "Planner clears destination");
    useStore.getState().updateUserGoal(id, { kind: "event", startDate: "2028-02-29", cadence: index % 2 ? "daily" : "weekly" });
    value = useStore.getState().userGoals[0];
    assert.equal(value.targetAmount, undefined, "money fields stripped on event transition");
    for (const today of ["1900-01-01", "2028-02-29", "9999-12-31", "invalid"]) {
      const progress = goalProgress(value, today);
      assert.ok(Number.isFinite(progress.pct) && progress.pct >= 0 && progress.pct <= 1, "progress stable across extreme dates");
    }
    assertGoalGraph(useStore.getState().userGoals, "kind transition chain");
  });
}

for (let index = 0; index < 4_000; index++) {
  runGoal("three-device-convergence", index, () => {
    const id = `goal-${index}`;
    const at = 100 + index;
    const a = payload({ userGoals: [moneyGoal(id, { title: "Alpha", savedAmount: 150, createdAt: 30, updatedAt: at })] });
    const b = payload({ userGoals: [moneyGoal(id, { title: "Beta", savedAmount: 75, createdAt: 20, updatedAt: at })] });
    const c = payload({ userGoals: [moneyGoal(id, { title: "Gamma", savedAmount: 225, createdAt: 10, updatedAt: at })] });
    const left = sync.mergePayloads(sync.mergePayloads(a, b), c);
    const right = sync.mergePayloads(a, sync.mergePayloads(b, c));
    const reversed = sync.mergePayloads(sync.mergePayloads(c, b), a);
    const leftState = parsedState(left);
    assert.equal(canonicalSlice(leftState, ["userGoals"]), canonicalSlice(parsedState(right), ["userGoals"]), "Goal merge is associative");
    assert.equal(canonicalSlice(leftState, ["userGoals"]), canonicalSlice(parsedState(reversed), ["userGoals"]), "Goal merge is commutative under tied clocks");
    const goals = leftState.userGoals as Goal[];
    assert.equal(goals.length, 1, "same-id Goal copies collapse");
    assert.equal(goals[0].createdAt, 10, "oldest creation timestamp survives");
    assertGoalGraph(goals, "three-device goal merge");

    const duplicatePayload = payload({ userGoals: [
      moneyGoal(id, { title: "Old duplicate", savedAmount: 1, updatedAt: at - 1 }),
      moneyGoal(id, { title: "New duplicate", savedAmount: 2, updatedAt: at + 1 }),
      { id: "invalid", kind: "money", title: "", targetAmount: 0, createdAt: Number.NaN },
    ] });
    const normalized = parsedState(sync.mergePayloads(duplicatePayload, payload({ userGoals: [] }))).userGoals as Goal[];
    assert.equal(normalized.length, 1, "duplicate and malformed Goal records normalize to one");
    assert.equal(normalized[0].title, "New duplicate", "newest duplicate wins");
  });
}

for (let index = 0; index < 4_000; index++) {
  runGoal("payload-roundtrip-isolation", index, () => {
    reset();
    const courseId = useStore.getState().addCourse({ code: "SAFE 101", name: "Sentinel", term: "Fall", color: "#5b8cff", priority: "normal", weeklyStudyHours: 2 });
    const eventId = useStore.getState().addEvent({ title: "Sentinel", category: "personal", date: "2028-02-29", start: "09:00", end: "10:00" });
    const goalId = `roundtrip-${index}`;
    const remote = payload({
      goals: { sleepTarget: 99, maxWorkHours: -5, studyTarget: 9, wage: 20, commuteBuffer: 999, commuteMethod: "car" },
      userGoals: [
        moneyGoal(goalId, { title: "Older", savedAmount: 10, updatedAt: 10 }),
        moneyGoal(goalId, { title: "Newest", savedAmount: 20, updatedAt: 20 }),
        { id: "bad", kind: "money", title: "Bad", targetAmount: Number.NaN, savedAmount: Number.POSITIVE_INFINITY, createdAt: 1 },
      ],
      courses: [course(courseId, { code: "SAFE 101", name: "Sentinel" })],
      courseSources: [],
      courseItems: [],
      events: [event(eventId, { category: "personal", courseId: undefined })],
      links: [],
    });
    sync.applyPayloadUnsafe(remote);
    const state = useStore.getState();
    assert.equal(state.userGoals.length, 1, "payload apply dedupes Goal records");
    assert.equal(state.userGoals[0].title, "Newest", "payload apply keeps newest Goal");
    assert.equal(state.courses.length, 1, "Goal payload repair preserves Workspace");
    assert.equal(state.events.length, 1, "Goal payload repair preserves calendar");
    assert.equal(state.tier, "pro", "cloud payload cannot overwrite entitlement");
    const exported = parsedState(sync.currentSyncPayload());
    assert.equal((exported.userGoals as Goal[]).length, 1, "roundtrip remains deduplicated");
    assert.equal("tier" in exported, false, "entitlement never enters cloud payload");
    assertGoalGraph(state.userGoals, "payload roundtrip");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("offline-semantic-convergence", index, () => {
    const suffix = String(index);
    const makeDevice = (tag: string, updatedAt: number) => {
      const courseId = `course-${tag}-${suffix}`;
      const sourceId = `source-${tag}-${suffix}`;
      const itemId = `item-${tag}-${suffix}`;
      const eventId = `event-${tag}-${suffix}`;
      return payload({
        courses: [course(courseId, { code: " math   101 ", name: `Calculus ${tag}`, updatedAt })],
        courseSources: [source(sourceId, courseId, { rawText: `Device ${tag}`, updatedAt })],
        courseItems: [item(itemId, courseId, { sourceId, notes: `Device ${tag}`, createdEventIds: [eventId], updatedAt })],
        events: [event(eventId, { courseId, sourceId, courseItemId: itemId })],
        links: [],
      });
    };
    const at = 500 + index;
    const a = makeDevice("a", at);
    const b = makeDevice("b", at);
    const c = makeDevice("c", at);
    const left = parsedState(sync.mergePayloads(sync.mergePayloads(a, b), c));
    const right = parsedState(sync.mergePayloads(a, sync.mergePayloads(b, c)));
    const reversed = parsedState(sync.mergePayloads(sync.mergePayloads(c, b), a));
    const keys = ["courses", "courseSources", "courseItems", "events"];
    assert.equal(canonicalSlice(left, keys), canonicalSlice(right, keys), "Workspace merge is associative");
    assert.equal(canonicalSlice(left, keys), canonicalSlice(reversed, keys), "Workspace merge is commutative");
    const courses = left.courses as Course[];
    const sources = left.courseSources as CourseSource[];
    const items = left.courseItems as CourseItem[];
    const events = left.events as SchedEvent[];
    assert.equal(courses.length, 1, "same offline course collapses semantically");
    assert.equal(sources.length, 1, "same offline source collapses semantically");
    assert.equal(items.length, 1, "same offline item collapses semantically");
    assert.equal(events.length, 1, "duplicate calendar projections collapse to one event");
    assert.ok(events.every((value) => value.courseId === courses[0].id), "all events rewire to canonical course");
    assert.ok(events.every((value) => value.sourceId === sources[0].id), "all events rewire to canonical source");
    assert.ok(events.every((value) => value.courseItemId === items[0].id), "all events rewire to canonical item");
    assert.deepEqual([...items[0].createdEventIds!].sort(), events.map((value) => value.id).sort(), "item rewires removed event ids to the repaired event");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("direct-correction-retries", index, () => {
    reset();
    const courseId = useStore.getState().addCourse({ code: `COMP ${200 + index % 50}`, name: "Programming", term: "Fall", color: "#5b8cff", priority: "normal", weeklyStudyHours: 3 });
    const sourceId = useStore.getState().addCourseSource({ courseId, type: "syllabus", title: "Syllabus", fileName: "syllabus.pdf", rawText: "Draft" });
    const firstId = useStore.getState().addCourseItems([{ courseId, sourceId, type: "lecture", title: "Lecture 1", date: "2028-02-29", start: "10:00", end: "11:00", notes: "Draft", confidence: 0.2, status: "needsReview" }])[0];
    const firstTimestamp = useStore.getState().courseItems[0].updatedAt || 0;
    const retryId = useStore.getState().addCourseItems([{ courseId, sourceId, type: "lecture", title: "Lecture 1", date: "2028-02-29", start: "10:00", end: "12:30", notes: "Corrected", confidence: 0.95, status: "approved" }])[0];
    assert.equal(retryId, firstId, "corrected retry keeps canonical item id");
    let value = useStore.getState().courseItems.find((candidate) => candidate.id === firstId)!;
    assert.equal(value.end, "12:30", "corrected retry updates end time");
    assert.equal(value.notes, "Corrected", "corrected retry updates notes");
    assert.equal(value.status, "approved", "corrected retry updates status");
    assert.ok((value.updatedAt || 0) > firstTimestamp, "corrected retry advances timestamp");
    const batchIds = useStore.getState().addCourseItems([
      { courseId, type: "quiz", title: "Quiz", date: "2028-03-01", start: "09:00", end: "09:30", confidence: 0.5, status: "needsReview" },
      { courseId, type: "quiz", title: "Quiz", date: "2028-03-01", start: "09:00", end: "10:00", confidence: 1, status: "approved" },
    ]);
    assert.equal(batchIds[0], batchIds[1], "duplicates inside one batch collapse");
    assert.equal(useStore.getState().courseItems.find((candidate) => candidate.id === batchIds[0])?.end, "10:00", "last corrected batch copy wins");
    useStore.getState().addCourseItems([{ courseId, sourceId, type: "lecture", title: "Lecture 1", date: "2028-03-01", start: "10:00", end: "11:00", confidence: 0.8, status: "approved" }]);
    assert.equal(useStore.getState().courseItems.length, 3, "same title on different date remains distinct");
    useStore.getState().updateCourseSource(sourceId, { fileName: undefined, rawText: undefined });
    const updatedSource = useStore.getState().courseSources[0];
    assert.equal(updatedSource.fileName, undefined, "source filename can be cleared");
    assert.equal(updatedSource.rawText, undefined, "source raw text can be cleared");
    assertWorkspaceGraph("direct correction retry");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("planner-batch-undo-cascades", index, () => {
    reset();
    const courseId = useStore.getState().addCourse({ code: "SOEN 341", name: "Software Process", term: "Fall", color: "#5b8cff", priority: "normal", weeklyStudyHours: 3 });
    const sourceId = useStore.getState().addCourseSource({ courseId, type: "manual", title: "Notes", rawText: "Original" });
    const itemId = useStore.getState().addCourseItems([{ courseId, sourceId, type: "lab", title: "Lab 1", date: "2028-03-01", start: "10:00", end: "11:00", confidence: 0.8, status: "approved" }])[0];
    const eventId = useStore.getState().addEvent({ title: "SOEN 341 Lab", category: "school", date: "2028-03-01", start: "10:00", end: "11:00", courseId, sourceId, courseItemId: itemId });
    const batch = useStore.getState().applyAppChanges([
      { domain: "course", op: "edit", id: courseId, patch: { priority: "high", weeklyStudyHours: 8 } },
      { domain: "courseSource", op: "edit", id: sourceId, patch: { rawText: "", fileName: "" } },
      { domain: "courseItem", op: "edit", id: itemId, patch: { start: "12:00", end: "11:00", status: "needsReview" } },
      { domain: "courseItem", op: "edit", id: `missing-${index}`, patch: { title: "Missing" } },
    ], "complex Workspace batch");
    assert.ok(batch.set, "valid operations in mixed Workspace batch apply");
    assert.ok(batch.failedOps.length >= 1, "mixed Workspace batch reports missing item");
    assert.equal(useStore.getState().courses[0].priority, "high", "course edit applied");
    assert.equal(useStore.getState().courseSources[0].rawText, undefined, "source clear applied");
    assert.equal(useStore.getState().courseItems[0].end, undefined, "invalid end cleared");
    useStore.getState().undoAppChangeSet(batch.set!.id);
    assert.equal(useStore.getState().courses[0].priority, "normal", "batch undo restores course");
    assert.equal(useStore.getState().courseSources[0].rawText, "Original", "batch undo restores source");
    assert.equal(useStore.getState().courseItems[0].end, "11:00", "batch undo restores item time");
    const deletion = useStore.getState().applyAppChanges([{ domain: "course", op: "delete", id: courseId }], "delete Workspace tree");
    assert.equal(useStore.getState().courses.length, 0, "Planner course delete removes course");
    assert.equal(useStore.getState().courseSources.length, 0, "Planner course delete removes sources");
    assert.equal(useStore.getState().courseItems.length, 0, "Planner course delete removes items");
    assert.equal(useStore.getState().events.find((value) => value.id === eventId)?.courseId, undefined, "Planner course delete detaches event");
    useStore.getState().undoAppChangeSet(deletion.set!.id);
    assert.equal(useStore.getState().courses.length, 1, "course undo restores course");
    assert.equal(useStore.getState().courseSources.length, 1, "course undo restores source");
    assert.equal(useStore.getState().courseItems.length, 1, "course undo restores item");
    assert.equal(useStore.getState().events.find((value) => value.id === eventId)?.courseItemId, itemId, "course undo restores event graph");
    assertWorkspaceGraph("Planner batch and cascade undo");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("corrupt-payload-repair", index, () => {
    const courseA = `course-a-${index}`;
    const courseB = `course-b-${index}`;
    const sourceA = `source-a-${index}`;
    const sourceB = `source-b-${index}`;
    const itemA = `item-a-${index}`;
    const itemB = `item-b-${index}`;
    const eventId = `event-${index}`;
    const corrupt = payload({
      courses: [
        course(courseA, { code: "MATH 101", name: "Old", updatedAt: 10 }),
        course(courseA, { code: "MATH 101", name: "Newer same id", updatedAt: 20 }),
        course(courseB, { code: " math 101 ", name: "Offline duplicate", updatedAt: 30 }),
        { id: "bad-course", code: "", name: "", createdAt: 1, updatedAt: 1 },
      ],
      courseSources: [
        source(sourceA, courseA, { rawText: "Old", updatedAt: 10 }),
        source(sourceB, courseB, { rawText: "New", updatedAt: 30 }),
        source("orphan-source", "missing", { title: "Orphan" }),
        { id: "bad-source", courseId: courseA, title: "" },
      ],
      courseItems: [
        item(itemA, courseA, { sourceId: sourceA, createdEventIds: [eventId, "missing"], updatedAt: 10 }),
        item(itemB, courseB, { sourceId: sourceB, createdEventIds: [eventId], updatedAt: 30 }),
        item("orphan-item", "missing", { title: "Orphan" }),
        { id: "bad-item", courseId: courseA, title: "" },
      ],
      events: [
        event(eventId, { courseId: courseB, sourceId: sourceB, courseItemId: itemB }),
        event(`stale-${index}`, { title: "Unrelated stale link", start: "12:00", end: "13:00", courseId: "missing", sourceId: "missing", courseItemId: "missing" }),
      ],
      links: [
        { id: "valid-link", dependentId: eventId, prerequisiteId: `stale-${index}`, kind: "after", by: "user" },
        { id: "bad-link", dependentId: eventId, prerequisiteId: "missing", kind: "after", by: "user" },
      ],
    });
    const repaired = parsedState(sync.mergePayloads(corrupt, payload({ courses: [], courseSources: [], courseItems: [], events: [], links: [] })));
    const courses = repaired.courses as Course[];
    const sources = repaired.courseSources as CourseSource[];
    const items = repaired.courseItems as CourseItem[];
    const events = repaired.events as SchedEvent[];
    assert.equal(courses.length, 1, "corrupt semantic courses collapse");
    assert.equal(courses[0].name, "Offline duplicate", "newest semantic course fields win");
    assert.equal(sources.length, 1, "duplicate and orphan sources collapse/prune");
    assert.equal(items.length, 1, "duplicate and orphan items collapse/prune");
    assert.deepEqual(items[0].createdEventIds, [eventId], "created event ids prune and dedupe");
    assert.equal(events.find((value) => value.id === eventId)?.courseId, courses[0].id, "valid event rewired to canonical course");
    const stale = events.find((value) => value.id === `stale-${index}`)!;
    assert.equal(stale.courseId, undefined, "stale event course cleared");
    assert.equal(stale.sourceId, undefined, "stale event source cleared");
    assert.equal(stale.courseItemId, undefined, "stale event item cleared");
    assert.equal(stale.courseAutoLinkSuppressed, true, "stale event does not immediately relink");
    assert.equal((repaired.links as any[]).length, 1, "invalid event dependency link pruned");
  });
}

for (let index = 0; index < 4_000; index++) {
  runWorkspace("calendar-derivation-isolation", index, () => {
    reset();
    const goalId = useStore.getState().addUserGoal({ kind: "money", title: "Tuition", emoji: "$", targetAmount: 8_000, savedAmount: 1_000 });
    const expenseId = useStore.getState().addExpense({ title: "Textbook", amount: 90, category: "school", date: "2028-03-01", flow: "expense" });
    const primaryEvents: string[] = [];
    for (let day = 0; day < 6; day++) {
      primaryEvents.push(useStore.getState().addEvent({ title: `COMP ${200 + index % 40} Lecture`, category: "school", date: `2028-03-${String(day + 1).padStart(2, "0")}`, start: "10:00", end: "11:00" }));
    }
    const secondEvent = useStore.getState().addEvent({ title: `PHYS ${200 + index % 40} Lab`, category: "school", date: "2028-03-10", start: "13:00", end: "14:00" });
    useStore.getState().syncCoursesFromSchedule();
    useStore.getState().syncCoursesFromSchedule();
    assert.equal(useStore.getState().courses.length, 2, "repeated schedule derivation is idempotent across two courses");
    const primaryCourseId = useStore.getState().events.find((value) => value.id === primaryEvents[0])!.courseId!;
    const secondaryCourseId = useStore.getState().events.find((value) => value.id === secondEvent)!.courseId!;
    assert.ok(primaryCourseId !== secondaryCourseId, "different course codes remain distinct");
    const primaryItem = useStore.getState().addCourseItems([{ courseId: primaryCourseId, type: "deadline", title: "Project", date: "2028-03-20", confidence: 0.8, status: "needsReview" }])[0];
    const secondaryItem = useStore.getState().addCourseItems([{ courseId: secondaryCourseId, type: "deadline", title: "Project", date: "2028-03-20", confidence: 0.8, status: "needsReview" }])[0];
    assert.ok(primaryItem !== secondaryItem, "same item identity in different courses remains distinct");
    useStore.getState().linkCourseItemEvents(primaryItem, [...primaryEvents, "missing"]);
    useStore.getState().markCourseItems([primaryItem, secondaryItem], "approved");
    assert.deepEqual(useStore.getState().courseItems.find((value) => value.id === primaryItem)?.createdEventIds?.sort(), [...primaryEvents].sort(), "all and only valid events link");
    useStore.getState().deleteCourse(primaryCourseId);
    assert.ok(primaryEvents.every((id) => useStore.getState().events.find((value) => value.id === id)?.courseAutoLinkSuppressed), "deleted derived course suppresses relink for all members");
    useStore.getState().syncCoursesFromSchedule();
    assert.equal(useStore.getState().courses.length, 1, "suppressed course is not recreated by derivation");
    assert.ok(useStore.getState().courses.some((value) => value.id === secondaryCourseId), "unrelated course remains");
    assert.ok(useStore.getState().userGoals.some((value) => value.id === goalId), "calendar Workspace changes preserve Goal data");
    assert.ok(useStore.getState().expenses.some((value) => value.id === expenseId), "calendar Workspace changes preserve expenses");
    assertGoalGraph(useStore.getState().userGoals, "Workspace cross-feature Goal");
    assertWorkspaceGraph("calendar derivation isolation");
  });
}

assert.equal(goalScenarios, 20_000, "advanced Goal gate must execute exactly 20,000 scenarios");
assert.equal(workspaceScenarios, 20_000, "advanced Workspace gate must execute exactly 20,000 scenarios");
assert.deepEqual(Object.values(goalBuckets), [4_000, 4_000, 4_000, 4_000, 4_000], "advanced Goal buckets balanced");
assert.deepEqual(Object.values(workspaceBuckets), [4_000, 4_000, 4_000, 4_000, 4_000], "advanced Workspace buckets balanced");

console.log(JSON.stringify({
  ok: true,
  kind: "additional-adversarial-depth",
  seed: `0x${SEED.toString(16)}`,
  goalScenarios,
  workspaceScenarios,
  additionalScenarios: goalScenarios + workspaceScenarios,
  cumulativeGoalScenarios: 40_000,
  cumulativeWorkspaceScenarios: 40_000,
  cumulativeScenarios: 80_000,
  goalBuckets,
  workspaceBuckets,
}, null, 2));
