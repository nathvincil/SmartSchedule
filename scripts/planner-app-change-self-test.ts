import assert from "node:assert/strict";
import type { PlannerAppChange } from "../src/lib/types";
import { extractMoneyAppChangesFromText, mergePlannerAppChangesFromText, wantsPlannerAppMutation } from "../src/lib/plannerAppRepair";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");

function reset() {
  storage.clear();
  useStore.getState().reset();
}

function setPro() {
  useStore.getState().applyStoreEntitlement({
    tier: "pro",
    productIdentifier: "fasti_pro_monthly",
    renewsAt: Date.now() + 30 * 86_400_000,
    willRenew: true,
  });
}

const promptListChanges: PlannerAppChange[] = [
  ["Apple Developer", 52, "2026-07-25", "monthly", "subscription"],
  ["Netflix", 30, "2026-06-28", "monthly", "subscription"],
  ["Excess", 5, "2026-06-29", "monthly", "subscription"],
  ["Fairstone", 95, "2026-07-10", "biweekly", "bills"],
  ["Amazon", 60, "2026-07-11", "monthly", "subscription"],
  ["Fairstone2", 300, "2026-07-05", "monthly", "bills"],
  ["Google Play", 35, "2026-07-18", "monthly", "subscription"],
  ["Disney+", 20, "2026-07-18", "monthly", "subscription"],
  ["Bell", 320, "2026-07-25", "monthly", "bills"],
  ["Transport", 64, "2026-07-02", "monthly", "transport"],
  ["Gym", 40, "2026-07-25", "monthly", "health"],
].map(([title, amount, date, recurring, category]) => ({
  domain: "expense",
  op: "add",
  data: { title, amount, date, recurring, category, flow: "expense" },
}));

const pastedPayments = `Add this: Subscriptions / Payments
Apple Developer: $52.00 - Monthly - due in 4 weeks
Netflix: $30.00 - Monthly - due tomorrow
Excess: $5.00 - Monthly - due in 2 days
Fairstone: $95.00 - Biweekly - due in 13 days
Amazon: $60.00 - Monthly - due in 2 weeks
Fairstone2: $300.00 - Monthly - due in 8 days
Google Play: $35.00 - Monthly - due in 3 weeks
Disney+: $20.00 - Monthly - due in 3 weeks
Bell: $320.00 - Monthly - due in 4 weeks
Transport: $64.00 - Monthly - due in 5 days
Gym: $40.00 - Monthly - due in 4 weeks`;

const parsedPayments = extractMoneyAppChangesFromText(pastedPayments, "2026-06-27");
assert.equal(wantsPlannerAppMutation(pastedPayments), true, "pasted payment lists should be treated as app mutations");
assert.equal(wantsPlannerAppMutation("Can I afford a week off work?"), false, "read-only money questions should not be treated as mutations");
assert.equal(
  wantsPlannerAppMutation("can I afford rent and bills before my next payday? analyze my budget and recommend what to change"),
  false,
  "read-only money strategy questions with the word change should still reach Planner",
);
assert.equal(wantsPlannerAppMutation("change rent to 1200"), true, "explicit app edit commands should still be treated as mutations");
assert.equal(
  wantsPlannerAppMutation("Read this timetable and list every course code. Do not add anything."),
  false,
  "read-only vision questions must not be mistaken for course mutations because they negate add",
);
assert.equal(
  wantsPlannerAppMutation("Show me my courses without modifying the workspace."),
  false,
  "read-only workspace questions with an explicit no-edit instruction must reach Planner",
);
assert.equal(
  wantsPlannerAppMutation("Read this syllabus, summarize it, and then add CHEM 201 to my workspace."),
  true,
  "a real positive mutation remains gated even when the same message also asks a read-only question",
);
assert.equal(parsedPayments.length, 11, "the pasted subscription/payment prompt should produce one expense per line");
assert.deepEqual(
  parsedPayments.map((change) => change.data?.title),
  promptListChanges.map((change) => change.data?.title),
  "planner money parser should preserve every merchant title in order",
);
assert.deepEqual(
  parsedPayments.map((change) => [change.data?.amount, change.data?.date, change.data?.recurring, change.data?.category]),
  promptListChanges.map((change) => [change.data?.amount, change.data?.date, change.data?.recurring, change.data?.category]),
  "planner money parser should extract amounts, due dates, cadence, and categories",
);

const richNamedExpense = extractMoneyAppChangesFromText(
  "Add an expense named QA Preview Expense for $12.34 on July 14 2026 in Food and dining, recurring monthly, mark it essential, with notes Manual QA preview. Do not modify anything else.",
  "2026-07-13",
);
assert.equal(richNamedExpense.length, 1, "a rich named expense request should produce exactly one entry");
assert.deepEqual(richNamedExpense[0]?.data, {
  title: "QA Preview Expense",
  amount: 12.34,
  category: "food",
  date: "2026-07-14",
  recurring: "monthly",
  flow: "expense",
  essential: true,
  notes: "Manual QA preview",
});

const repairedPayments = mergePlannerAppChangesFromText(
  pastedPayments,
  [{ domain: "expense", op: "add", data: { title: "Apple Developer", recurring: "monthly", category: "subscription" } }],
  "2026-06-27",
);
assert.equal(repairedPayments.length, 11, "a malformed model item should be replaced by deterministic parsed payments");
assert.equal(repairedPayments.find((change) => change.data?.title === "Apple Developer")?.data?.amount, 52);

const pomodoroCommand = mergePlannerAppChangesFromText(
  "Start a 45 minute pomodoro with a 5 minute short break and no long break",
  [],
  "2026-06-27",
);
assert.deepEqual(pomodoroCommand, [{
  domain: "pomodoro",
  op: "edit",
  data: { settings: { workMinutes: 45, shortBreakMinutes: 5, longBreakMinutes: 0 }, action: "start" },
}], "Planner should deterministically parse Pomodoro start settings, including a zero long break");

const precisePomodoroCommand = mergePlannerAppChangesFromText(
  "Set the Pomodoro short break to 2 minutes 30 seconds",
  [],
  "2026-06-27",
);
assert.equal(precisePomodoroCommand[0]?.data?.settings?.shortBreakSeconds, 150, "Planner should preserve seconds in a Pomodoro break");

reset();
let blocked = useStore.getState().applyAppChanges(promptListChanges.slice(0, 1), "Planner test");
assert.equal(blocked.set, null, "planner app mutations must stay Pro-only");
assert.equal(useStore.getState().expenses.length, 0, "free users must not receive app-wide planner mutations");

setPro();
const result = useStore.getState().applyAppChanges(parsedPayments, "Planner test");
assert.ok(result.set, "planner should create an undoable app change set");
assert.deepEqual(result.failures, [], "well-formed planner money changes should not silently fail");
assert.equal(useStore.getState().expenses.length, promptListChanges.length, "every pasted payment line should become an expense");
assert.equal(result.set?.summaries.length, promptListChanges.length, "history should include every pasted payment line");

const byTitle = new Map(useStore.getState().expenses.map((e) => [e.title, e]));
assert.equal(byTitle.get("Apple Developer")?.amount, 52);
assert.equal(byTitle.get("Apple Developer")?.date, "2026-07-25");
assert.equal(byTitle.get("Apple Developer")?.category, "subscription");
assert.equal(byTitle.get("Netflix")?.date, "2026-06-28");
assert.equal(byTitle.get("Fairstone")?.recurring, "biweekly");
assert.equal(byTitle.get("Bell")?.amount, 320);
assert.equal(byTitle.get("Transport")?.category, "transport");
assert.equal(byTitle.get("Gym")?.category, "health");

useStore.getState().undoAppChangeSet(result.set!.id);
assert.equal(useStore.getState().expenses.length, 0, "reverting the planner app change set should remove every added expense");
assert.equal(useStore.getState().appHistory.find((set) => set.id === result.set!.id)?.undone, true, "planner app history should mark reverted changes");

const failed = useStore.getState().applyAppChanges([
  { domain: "expense", op: "add", data: { title: "No amount", category: "other", date: "2026-06-28", flow: "expense" } },
], "Planner test");
assert.equal(failed.set, null, "invalid money changes should not create history");
assert.ok(failed.failures.some((msg) => msg.includes("no amount")), "missing amounts should be reported to the user");

reset();
setPro();
const fallCourseId = useStore.getState().addCourse({ code: "COMP 301", name: "Algorithms", term: "Fall 2026", color: "#5b8cff", priority: "normal", weeklyStudyHours: 3 });
const winterCourseId = useStore.getState().addCourse({ code: "COMP 301", name: "Algorithms", term: "Winter 2027", color: "#34d399", priority: "normal", weeklyStudyHours: 3 });
assert.notEqual(fallCourseId, winterCourseId, "the same course code in different terms must create separate enrollments");
assert.equal(useStore.getState().courses.length, 2, "term-separated enrollments must both remain");

const syllabusSourceId = useStore.getState().addCourseSource({ courseId: fallCourseId, type: "syllabus", title: "Syllabus" });
const readingSourceId = useStore.getState().addCourseSource({ courseId: fallCourseId, type: "readingList", title: "Readings" });
useStore.getState().updateCourse(fallCourseId, {
  gradingContract: {
    components: [
      { key: "project", label: "Project", weight: 15 },
      { key: "quizzes", label: "Quizzes", weight: 10 },
      { key: "final", label: "Final", weight: 80 },
    ],
    caps: [{ keys: ["project", "quizzes"], cap: 20 }],
  },
});
assert.ok(useStore.getState().courses.find((course) => course.id === fallCourseId)?.gradingContract, "test grading contract should be stored before source deletion");
useStore.getState().deleteCourseSource(readingSourceId);
assert.ok(useStore.getState().courses.find((course) => course.id === fallCourseId)?.gradingContract, "deleting an unrelated source must preserve the syllabus grading contract");

const [courseItemId] = useStore.getState().addCourseItems([{
  courseId: fallCourseId,
  sourceId: syllabusSourceId,
  type: "exam",
  title: "Final",
  date: "2026-12-10",
  confidence: 1,
  status: "approved",
}]);
const eventId = useStore.getState().addEvent({
  title: "COMP 301 Final",
  category: "school",
  date: "2026-12-10",
  start: "09:00",
  end: "12:00",
  recurrence: "none",
  courseId: fallCourseId,
  courseItemId,
  sourceId: syllabusSourceId,
});
useStore.getState().linkCourseItemEvents(courseItemId, [eventId]);
const sourceDelete = useStore.getState().applyAppChanges([
  { domain: "courseSource", op: "delete", id: syllabusSourceId },
], "Delete syllabus");
assert.ok(sourceDelete.set, "planner syllabus deletion should be undoable");
assert.equal(useStore.getState().events.find((event) => event.id === eventId)?.courseItemId, undefined, "planner source deletion clears item-only event links");
assert.equal(useStore.getState().courses.find((course) => course.id === fallCourseId)?.gradingContract, undefined, "deleting the last syllabus clears its grading contract");
useStore.getState().undoAppChangeSet(sourceDelete.set!.id);
assert.equal(useStore.getState().events.find((event) => event.id === eventId)?.courseItemId, courseItemId, "undo restores the event-to-item relationship");
assert.equal(useStore.getState().events.find((event) => event.id === eventId)?.sourceId, syllabusSourceId, "undo restores the event-to-source relationship");
assert.ok(useStore.getState().courses.find((course) => course.id === fallCourseId)?.gradingContract, "undo restores the syllabus grading contract");

const rename = useStore.getState().applyAppChanges([
  { domain: "course", op: "edit", id: fallCourseId, data: { name: "Planner name" } },
], "Rename course");
assert.ok(rename.set, "planner rename should create history");
useStore.getState().updateCourse(fallCourseId, { name: "Manual name after planner" });
useStore.getState().undoAppChangeSet(rename.set!.id);
assert.equal(useStore.getState().courses.find((course) => course.id === fallCourseId)?.name, "Manual name after planner", "undo must not overwrite a newer manual edit");

useStore.getState().deleteEvent(eventId);
assert.deepEqual(useStore.getState().courseItems.find((item) => item.id === courseItemId)?.createdEventIds || [], [], "event deletion prunes CourseItem.createdEventIds");

console.log("planner app-change self-test passed");
