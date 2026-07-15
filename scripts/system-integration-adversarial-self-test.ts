import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { Course, CourseItem, CourseSource, Debt, EventChange, Expense, Goal, PlannerAppChange, SchedEvent } from "../src/lib/types";
import { expandEvents } from "../src/lib/date";
import { grossPayForEvent } from "../src/lib/finance";
import { goalProgress } from "../src/lib/goals";
import { periodMoney } from "../src/lib/money";
import { recurringOccurrenceDonePatch, recurringOccurrenceDone } from "../src/lib/recurrenceScope";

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
const { __cloudSyncInternalsForTests: sync } = await import("../src/lib/cloudSync");
console.warn = originalWarn;
console.error = originalError;

const RUNS_PER_FAMILY = 4_000;
const EXPECTED_SCENARIOS = 20_000;
const subscription = {
  tier: "pro" as const,
  interval: "monthly" as const,
  startedAt: 1,
  renewsAt: 4_102_444_800_000,
  status: "active" as const,
  source: "store" as const,
};

let scenarios = 0;
const families: Record<string, number> = {};

function count(family: string) {
  scenarios++;
  families[family] = (families[family] || 0) + 1;
}

function reset(pro = true) {
  useStore.getState().reset();
  useStore.setState({ tier: pro ? "pro" : "free", subscription: pro ? subscription : null });
}

function payload(state: Record<string, unknown>, deleted?: Record<string, unknown>) {
  return JSON.stringify({ state, deleted, version: 0 });
}

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Work shift",
    category: "work",
    date: "2026-07-06",
    start: "09:00",
    end: "12:00",
    ...patch,
  };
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
    updatedAt: 20,
    ...patch,
  };
}

function course(id: string, patch: Partial<Course> = {}): Course {
  return {
    id,
    code: "SYS 200",
    name: "Systems",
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
    title: "Course outline",
    fileName: "systems.pdf",
    rawText: "Assignment 1",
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

function expense(id: string, amount: number, flow: Expense["flow"] = "expense"): Expense {
  return { id, title: flow === "income" ? "Refund" : "Rent", amount, category: flow === "income" ? "refund" : "housing", date: "2026-07-10", recurring: "none", flow };
}

function debt(id: string, balance: number): Debt {
  return { id, kind: "credit_card", name: "Visa", balance, apr: 19.99, minPayment: 25, dueDay: 15, createdAt: 10, updatedAt: 20 };
}

// Family 1: recurrence overrides remain stable while pay and expenses are projected.
for (let i = 0; i < RUNS_PER_FAMILY; i++) {
  const occurrenceDate = `2026-07-${String(6 + (i % 4) * 7).padStart(2, "0")}`;
  let series = event(`series-${i}`, {
    recurrence: "weekly",
    recurrenceEnd: "2026-07-31",
    payRate: 15 + (i % 11),
    commission: i % 5,
    tasks: [{ id: "clock-out", text: "Clock out", done: true }],
  });
  series = { ...series, ...recurringOccurrenceDonePatch(series, occurrenceDate, true) };
  series = { ...series, ...recurringOccurrenceDonePatch(series, occurrenceDate, false) };

  assert.equal(recurringOccurrenceDone(series, occurrenceDate), false, "explicit recurrence undo must remain not done");
  assert.ok(series.undoneDates?.includes(occurrenceDate), "recurrence undo must retain its cloud tombstone");
  assert.ok(!series.doneDates?.includes(occurrenceDate), "a recurrence date cannot be both done and not done");

  const occurrences = expandEvents([series], dayjs("2026-07-01"), dayjs("2026-07-31").endOf("day"));
  assert.ok(occurrences.length >= 4 && occurrences.every((entry) => Number.isFinite(grossPayForEvent(entry, 17))), "expanded paid shifts must stay finite");
  const profile = useStore.getState().investmentProfile;
  const projection = periodMoney([series], [expense(`expense-${i}`, 20 + (i % 50))], 17, profile, "monthly", dayjs("2026-07-15"));
  assert.ok(Number.isFinite(projection.gross) && projection.gross > 0, "recurring work must contribute finite monthly gross pay");
  assert.equal(projection.expenses, 20 + (i % 50), "the matching expense must be counted exactly once");
  const cancelled = periodMoney([{ ...series, cancelled: true }], [], 17, profile, "monthly", dayjs("2026-07-15"));
  assert.equal(cancelled.gross, 0, "cancelled recurring shifts must never generate pay");
  count("recurrence-money");
}

// Family 2: the latest local completion intent wins an offline same-record merge,
// while independent money, Goal, and Workspace records are unioned.
for (let i = 0; i < RUNS_PER_FAMILY; i++) {
  const date = `2026-07-${String(6 + (i % 20)).padStart(2, "0")}`;
  const sharedId = `shared-${i}`;
  const local = payload({
    events: [event(sharedId, {
      done: false,
      recurrence: "weekly",
      undoneDates: [date],
      tasks: [{ id: "confirm", text: "Confirm attendance", done: false }],
    })],
    expenses: [expense(`local-expense-${i}`, 10 + (i % 20))],
    debts: [debt(`local-debt-${i}`, 100 + i)],
    userGoals: [moneyGoal(`goal-${i}`, { savedAmount: 300 + (i % 100), updatedAt: 200 })],
    courses: [course(`course-${i}`, { name: "Local Systems", updatedAt: 200 })],
  });
  const remote = payload({
    events: [event(sharedId, {
      done: true,
      recurrence: "weekly",
      doneDates: [date],
      tasks: [{ id: "confirm", text: "Confirm attendance", done: true }],
    })],
    expenses: [expense(`remote-expense-${i}`, 30 + (i % 20), "income")],
    debts: [debt(`remote-debt-${i}`, 200 + i)],
    userGoals: [moneyGoal(`goal-${i}`, { savedAmount: 50, updatedAt: 100 })],
    courses: [course(`course-${i}`, { name: "Remote Systems", updatedAt: 100 })],
  });
  const merged = sync.parsePayload(sync.mergePayloads(local, remote)).state;
  const mergedEvent = (merged.events as SchedEvent[]).find((entry) => entry.id === sharedId)!;
  assert.equal(mergedEvent.done, false, "local whole-event undo must beat a stale remote completion");
  assert.equal(mergedEvent.tasks?.find((task) => task.id === "confirm")?.done, false, "local task undo must beat stale remote completion");
  assert.ok(mergedEvent.undoneDates?.includes(date) && !mergedEvent.doneDates?.includes(date), "local recurrence tombstone must remove stale done date");
  assert.equal((merged.expenses as Expense[]).length, 2, "independent expense records must union");
  assert.equal((merged.debts as Debt[]).length, 2, "independent debt records must union");
  assert.equal((merged.userGoals as Goal[])[0].savedAmount, 300 + (i % 100), "newer Goal state must win");
  assert.equal((merged.courses as Course[])[0].name, "Local Systems", "newer Workspace state must win");
  count("offline-cloud-conflict");
}

// Family 3: one Planner turn crosses Calendar, Money, Goal, and Workspace, then
// both independent histories restore every domain without partial leftovers.
for (let i = 0; i < RUNS_PER_FAMILY; i++) {
  reset(true);
  const calendarChange: EventChange = {
    type: "add",
    event: {
      title: `Shift ${i}`,
      category: "work",
      date: "2026-07-14",
      start: "09:00",
      end: "13:00",
      payRate: 20,
      tasks: [{ id: "prep", text: "Prepare", done: false }],
    },
  };
  const calendarSet = useStore.getState().applyChanges([calendarChange], `calendar-${i}`);
  const appChanges: PlannerAppChange[] = [
    { domain: "expense", op: "add", data: { title: `Lunch ${i}`, amount: 10 + (i % 5), category: "food", date: "2026-07-14", flow: "expense" } },
    { domain: "debt", op: "add", data: { name: `Card ${i}`, kind: "credit_card", balance: 500 + i, apr: 12, minPayment: 25, dueDay: 15 } },
    { domain: "goal", op: "add", data: { kind: "money", title: `Fund ${i}`, emoji: "$", targetAmount: 1_000, savedAmount: 250 + (i % 100) } },
    { domain: "courseItem", op: "add", data: { courseCode: `SYS ${200 + (i % 8)}`, courseName: "Systems", type: "deadline", title: `Assignment ${i}`, date: "2026-09-15", confidence: 0.9 } },
    { domain: "expense", op: "add", data: { title: "Invalid missing amount", date: "2026-07-14" } },
  ];
  const result = useStore.getState().applyAppChanges(appChanges, `cross-domain-${i}`);
  const state = useStore.getState();
  assert.ok(result.set && result.failedOps.length === 1, "one invalid Planner op must not roll back valid sibling operations");
  assert.equal(state.events.length, 1, "Calendar mutation must land");
  assert.equal(state.expenses.length, 1, "Money mutation must land exactly once");
  assert.equal(state.debts.length, 1, "Debt mutation must land exactly once");
  assert.equal(state.userGoals.length, 1, "Goal mutation must land exactly once");
  assert.equal(state.courses.length, 1, "Workspace course must be auto-created once");
  assert.equal(state.courseItems.length, 1, "Workspace item must be linked once");
  assert.equal(state.courseItems[0].courseId, state.courses[0].id, "Workspace item must reference the canonical course");
  assert.ok(goalProgress(state.userGoals[0], "2026-07-14").pct > 0, "Goal progress must remain computable");
  const projection = periodMoney(state.events, state.expenses, state.goals.wage, state.investmentProfile, "monthly", dayjs("2026-07-15"));
  assert.ok(projection.gross > 0 && projection.expenses === 10 + (i % 5), "Calendar pay and Money expense must coexist in one projection");

  useStore.getState().undoAppChangeSet(result.set!.id);
  useStore.getState().undoChangeSet(calendarSet.id);
  const undone = useStore.getState();
  assert.equal(undone.events.length + undone.expenses.length + undone.debts.length + undone.userGoals.length + undone.courses.length + undone.courseItems.length, 0, "cross-domain undo must fully restore the pre-turn state");
  assert.equal(useStore.getState().redoChangeSet(calendarSet.id), true, "calendar redo should succeed when the snapshot is unchanged");
  assert.equal(useStore.getState().events.length, 1, "calendar redo must restore exactly one event");
  useStore.getState().undoChangeSet(calendarSet.id);
  count("planner-transaction-undo");
}

// Family 4: offline semantic duplicates collapse into one Workspace/event graph,
// and every foreign key is rewired to the canonical records.
for (let i = 0; i < RUNS_PER_FAMILY; i++) {
  const localCourse = `course-local-${i}`;
  const remoteCourse = `course-remote-${i}`;
  const localSource = `source-local-${i}`;
  const remoteSource = `source-remote-${i}`;
  const localItem = `item-local-${i}`;
  const remoteItem = `item-remote-${i}`;
  const localEvent = `event-local-${i}`;
  const remoteEvent = `event-remote-${i}`;
  const local = payload({
    courses: [course(localCourse, { updatedAt: 200 })],
    courseSources: [source(localSource, localCourse, { updatedAt: 200 })],
    courseItems: [item(localItem, localCourse, { sourceId: localSource, createdEventIds: [localEvent], updatedAt: 200 })],
    events: [event(localEvent, { title: "SYS 200 Assignment 1", category: "school", date: "2026-09-15", start: "09:00", end: "10:00", courseId: localCourse, sourceId: localSource, courseItemId: localItem })],
  });
  const remote = payload({
    courses: [course(remoteCourse, { updatedAt: 100 })],
    courseSources: [source(remoteSource, remoteCourse, { updatedAt: 100 })],
    courseItems: [item(remoteItem, remoteCourse, { sourceId: remoteSource, createdEventIds: [remoteEvent], updatedAt: 100 })],
    events: [event(remoteEvent, { title: "SYS 200 Assignment 1", category: "school", date: "2026-09-15", start: "09:00", end: "10:00", courseId: remoteCourse, sourceId: remoteSource, courseItemId: remoteItem })],
  });
  const state = sync.parsePayload(sync.mergePayloads(local, remote)).state;
  const courses = state.courses as Course[];
  const sources = state.courseSources as CourseSource[];
  const items = state.courseItems as CourseItem[];
  const events = state.events as SchedEvent[];
  assert.equal(courses.length, 1, "semantic offline courses must collapse");
  assert.equal(sources.length, 1, "semantic offline sources must collapse");
  assert.equal(items.length, 1, "semantic offline items must collapse");
  assert.equal(events.length, 1, "duplicate generated Workspace events must collapse");
  assert.equal(sources[0].courseId, courses[0].id, "source must reference canonical course");
  assert.equal(items[0].courseId, courses[0].id, "item must reference canonical course");
  assert.equal(items[0].sourceId, sources[0].id, "item must reference canonical source");
  assert.deepEqual(items[0].createdEventIds, [events[0].id], "item event references must be rewired after event dedupe");
  assert.equal(events[0].courseId, courses[0].id, "event must reference canonical course");
  assert.equal(events[0].sourceId, sources[0].id, "event must reference canonical source");
  assert.equal(events[0].courseItemId, items[0].id, "event must reference canonical item");
  count("semantic-graph-repair");
}

// Family 5: subscription gates and stale-redo protection keep unrelated domains
// untouched, including when the user edits the same date after an undo.
for (let i = 0; i < RUNS_PER_FAMILY; i++) {
  const pro = i % 2 === 0;
  reset(pro);
  const app = useStore.getState().applyAppChanges([
    { domain: "expense", op: "add", data: { title: `Protected ${i}`, amount: 25, category: "bills", date: "2026-07-20" } },
    { domain: "goal", op: "add", data: { kind: "money", title: `Protected goal ${i}`, targetAmount: 500, savedAmount: 50 } },
  ], `gate-${i}`);
  if (!pro) {
    assert.equal(app.set, null, "free subscription must block Planner app mutations");
    assert.equal(useStore.getState().expenses.length + useStore.getState().userGoals.length, 0, "blocked mutations must leave no partial state");
    count("gate-history-isolation");
    continue;
  }

  assert.ok(app.set, "active Pro must permit Planner app mutations");
  const first = useStore.getState().applyChanges([{ type: "add", event: { title: "Original", category: "other", date: "2026-07-20", start: "10:00", end: "11:00" } }], `first-${i}`);
  useStore.getState().undoChangeSet(first.id);
  useStore.getState().applyChanges([{ type: "add", event: { title: "Later edit", category: "other", date: "2026-07-20", start: "12:00", end: "13:00" } }], `later-${i}`);
  assert.equal(useStore.getState().redoChangeSet(first.id), false, "stale redo must not overwrite a later same-date edit");
  assert.equal(useStore.getState().events.length, 1, "failed stale redo must not duplicate the event");
  assert.equal(useStore.getState().expenses.length, 1, "calendar history must not disturb Money state");
  assert.equal(useStore.getState().userGoals.length, 1, "calendar history must not disturb Goal state");
  const synced = sync.parsePayload(sync.currentSyncPayload()).state;
  assert.equal((synced.expenses as Expense[]).length, 1, "Money state must remain serializable after guarded redo");
  assert.equal((synced.userGoals as Goal[]).length, 1, "Goal state must remain serializable after guarded redo");
  useStore.getState().undoAppChangeSet(app.set!.id);
  assert.equal(useStore.getState().events.length, 1, "app-history undo must not disturb Calendar state");
  count("gate-history-isolation");
}

assert.equal(scenarios, EXPECTED_SCENARIOS, `integration gate must execute exactly ${EXPECTED_SCENARIOS} scenarios`);
assert.deepEqual(Object.values(families), Array(5).fill(RUNS_PER_FAMILY), "every integration family must execute exactly 4,000 scenarios");
console.log(`system integration adversarial self-test passed (${scenarios.toLocaleString("en-US")} scenarios)`);
console.log(families);
