import assert from "node:assert/strict";
import type { CourseItemStatus, CourseItemType, CourseSourceType, PlannerAppChange, Recurrence } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");

const courses = [
  ["MATH 101", "Calculus I"],
  ["ENGR 213", "Statics"],
  ["COEN 311", "Software Engineering"],
  ["PHYS 204", "Mechanics"],
  ["CHEM 101", "General Chemistry"],
  ["BIOL 201", "Cell Biology"],
  ["ECON 203", "Microeconomics"],
  ["PSYC 200", "Intro Psychology"],
  ["HIST 210", "Modern History"],
  ["COMP 248", "Programming I"],
  ["COMM 215", "Business Communication"],
  ["FINA 230", "Personal Finance"],
  ["ANTH 202", "Culture and Society"],
  ["STAT 250", "Statistics"],
  ["MARK 201", "Marketing"],
  ["SOEN 287", "Web Programming"],
] as const;

const itemTypes: CourseItemType[] = ["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"];
const sourceTypes: CourseSourceType[] = ["syllabus", "rubric", "schedule", "readingList", "manual"];
const recurrences: Recurrence[] = ["none", "daily", "weekly", "biweekly", "monthly"];
const statuses: Array<CourseItemStatus | "done" | undefined> = [undefined, "approved", "needsReview", "dismissed", "done"];
const dates = ["2026-09-01", "2026-09-08", "2026-09-15", "2026-09-22", "2026-10-01", "2026-10-15", "2026-11-02", "2026-11-20"];

let scenarios = 0;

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

function runWorkspaceScenario(change: PlannerAppChange, assertState: () => void, label = "workspace matrix") {
  reset();
  setPro();
  const result = useStore.getState().applyAppChanges([change], label);
  assert.equal(result.failedOps.length, 0, `${label}: ${JSON.stringify(change)}`);
  assert.ok(result.set, `${label} should create app history`);
  assertState();
  useStore.getState().undoAppChangeSet(result.set!.id);
  assert.equal(useStore.getState().courses.length, 0, `${label} undo should restore courses`);
  assert.equal(useStore.getState().courseItems.length, 0, `${label} undo should restore course items`);
  assert.equal(useStore.getState().courseSources.length, 0, `${label} undo should restore sources`);
  scenarios++;
}

function expectedStatus(input: CourseItemStatus | "done" | undefined, type: CourseItemType, hasDate: boolean) {
  if (input === "approved" || input === "needsReview" || input === "dismissed") return input;
  return hasDate ? "approved" : "needsReview";
}

reset();
let freeBlocked = useStore.getState().applyAppChanges([
  { domain: "courseItem", op: "add", data: { courseCode: "MATH 101", title: "Quiz 1", type: "quiz", date: "2026-09-01" } },
], "workspace free block");
assert.equal(freeBlocked.set, null, "free users cannot apply workspace planner changes");
assert.equal(useStore.getState().courseItems.length, 0, "free users should not receive workspace items");

outer:
for (const [courseIndex, [courseCode, courseName]] of courses.entries()) {
  for (const [typeIndex, type] of itemTypes.entries()) {
    for (const [dateIndex, date] of dates.entries()) {
      for (const [recIndex, recurrence] of recurrences.entries()) {
        const status = statuses[(courseIndex + typeIndex + dateIndex + recIndex) % statuses.length];
        const hasDate = type !== "topic" || dateIndex % 2 === 0;
        const title = `${type === "deadline" ? "Assignment" : type === "officeHours" ? "Office hours" : type} ${dateIndex + 1}`;
        runWorkspaceScenario(
          {
            domain: "courseItem",
            op: "add",
            data: {
              courseCode,
              courseName,
              type,
              title,
              ...(hasDate ? { date } : {}),
              ...(type === "lecture" || type === "lab" || type === "officeHours" ? { start: "10:00", end: "11:15" } : {}),
              recurrence,
              weight: type === "exam" || type === "quiz" || type === "deadline" ? `${10 + dateIndex}%` : undefined,
              score: type === "grading" ? "84%" : undefined,
              gradeTarget: "B+",
              topics: [`${courseCode} topic ${typeIndex + 1}`, `Skill ${dateIndex + 1}`],
              mastery: 37,
              estimatedMinutes: 185,
              practicePrompts: [`Explain ${title} without notes.`, `Complete one ${type} practice question.`],
              milestone: `Module ${dateIndex + 1}`,
              status,
              confidence: 0.9,
              notes: `Generated coverage for ${courseCode} ${type}`,
            },
          },
          () => {
            const state = useStore.getState();
            assert.equal(state.courses.length, 1, "course auto-created once");
            assert.equal(state.courses[0].code, courseCode, "course code saved");
            assert.equal(state.courses[0].name, courseName, "course name saved");
            assert.equal(state.courses[0].gradeTarget, "B+", "course grade target saved");
            assert.equal(state.courseItems.length, 1, "workspace item saved");
            const item = state.courseItems[0];
            assert.equal(item.courseId, state.courses[0].id, "workspace item linked to course");
            assert.equal(item.type, type, "item type saved");
            assert.equal(item.title, title, "item title saved");
            assert.equal(item.status, expectedStatus(status, type, hasDate), "status sanitized");
            if (hasDate) assert.equal(item.date, date, "date saved");
            if (type === "lecture" || type === "lab" || type === "officeHours") {
              assert.equal(item.start, "10:00", "start saved");
              assert.equal(item.end, "11:15", "end saved");
            }
            assert.equal(item.recurrence, recurrence, "recurrence saved");
            assert.deepEqual(item.topics, [`${courseCode} topic ${typeIndex + 1}`, `Skill ${dateIndex + 1}`], "study topics saved");
            assert.equal(item.mastery, 37, "mastery saved");
            assert.equal(item.estimatedMinutes, 185, "estimated effort saved");
            assert.deepEqual(item.practicePrompts, [`Explain ${title} without notes.`, `Complete one ${type} practice question.`], "practice prompts saved");
            assert.equal(item.milestone, `Module ${dateIndex + 1}`, "milestone saved");
          },
          `courseItem ${courseCode} ${type} ${date}`,
        );
        if (scenarios >= 1100) break outer;
      }
    }
  }
}

for (const [courseCode, courseName] of courses) {
  for (const type of sourceTypes) {
    runWorkspaceScenario(
      {
        domain: "courseSource",
        op: "add",
        data: {
          courseCode,
          courseName,
          type,
          title: `${courseCode} ${type} source`,
          fileName: `${courseCode.replace(/\s+/g, "_")}_${type}.pdf`,
          rawText: "Week 1 intro\nWeek 2 quiz\nFinal exam date TBD",
        },
      },
      () => {
        const state = useStore.getState();
        assert.equal(state.courses.length, 1, "source auto-created course once");
        assert.equal(state.courseSources.length, 1, "source saved");
        assert.equal(state.courseSources[0].courseId, state.courses[0].id, "source linked to course");
        assert.equal(state.courseSources[0].type, type, "source type saved");
        assert.ok(state.courseSources[0].rawText?.includes("Week 2"), "source raw text saved");
      },
      `courseSource ${courseCode} ${type}`,
    );
  }
}

for (const [courseCode, courseName] of courses) {
  reset();
  setPro();
  const add = useStore.getState().applyAppChanges([
    { domain: "course", op: "add", data: { code: courseCode, name: courseName, term: "Fall 2026", weeklyStudyHours: 3 } },
  ], "add course");
  assert.ok(add.set, "course add should apply");
  const id = useStore.getState().courses[0]?.id;
  const edit = useStore.getState().applyAppChanges([
    { domain: "course", op: "edit", id, patch: { priority: "high", weeklyStudyHours: 6, instructor: "Dr. Matrix", location: "Room 120" } },
  ], "edit course");
  assert.equal(edit.failedOps.length, 0, "course edit should apply");
  assert.equal(useStore.getState().courses[0].priority, "high", "priority saved");
  assert.equal(useStore.getState().courses[0].weeklyStudyHours, 6, "weekly study hours saved");
  const duplicate = useStore.getState().applyAppChanges([
    { domain: "course", op: "add", data: { code: courseCode, name: `${courseName} Updated`, weeklyStudyHours: 8 } },
  ], "dedupe course");
  assert.equal(duplicate.failedOps.length, 0, "duplicate course add should become update");
  assert.equal(useStore.getState().courses.length, 1, "duplicate course add should not create second course");
  assert.equal(useStore.getState().courses[0].name, `${courseName} Updated`, "duplicate course payload updates existing course");
  const del = useStore.getState().applyAppChanges([{ domain: "course", op: "delete", id }], "delete course");
  assert.equal(del.failedOps.length, 0, "course delete should apply");
  assert.equal(useStore.getState().courses.length, 0, "course deleted");
  scenarios += 4;
}

const missingTargetOps: PlannerAppChange[] = [
  { domain: "course", op: "edit", id: "missing-course", patch: { priority: "high" } },
  { domain: "courseItem", op: "edit", id: "missing-item", patch: { title: "Nope" } },
  { domain: "courseSource", op: "delete", id: "missing-source" },
  { domain: "courseItem", op: "delete", id: "missing-item" },
];

for (const change of missingTargetOps) {
  reset();
  setPro();
  const result = useStore.getState().applyAppChanges([change], "missing target");
  assert.equal(result.set, null, "missing workspace target should not create history");
  assert.ok(result.failedOps.some((failure) => failure.code === "NO_EFFECT" || failure.code === "TARGET_NOT_FOUND"), "missing workspace target should be structured");
  scenarios++;
}

const genericWorkspaceOps: PlannerAppChange[] = [
  { domain: "settings", op: "setPath", data: { path: "goals.studyTarget", value: 18 } },
  { domain: "settings", op: "setPath", data: { path: "bottomTabs", value: ["home", "calendar", "courses", "assistant"] } },
  { domain: "settings", op: "setPath", data: { path: "todayCards", value: ["schedule", "money", "courses"] } },
];

for (const change of genericWorkspaceOps) {
  reset();
  setPro();
  const result = useStore.getState().applyAppChanges([change], "generic workspace settings");
  assert.equal(result.failedOps.length, 0, "generic workspace-adjacent settings should apply");
  assert.ok(result.set, "generic workspace settings should create history");
  scenarios++;
}

assert.ok(scenarios >= 1200, `expected at least 1200 workspace scenarios, covered ${scenarios}`);
console.log(`planner workspace matrix self-test passed (${scenarios} scenarios)`);
