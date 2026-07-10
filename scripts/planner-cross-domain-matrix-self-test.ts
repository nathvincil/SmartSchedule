import assert from "node:assert/strict";
import type { EventChange, PlannerAppChange } from "../src/lib/types";
import { deterministicCalendarChangesFromText, repairCalendarChangesFromMessage } from "../src/lib/plannerDateGuard";
import { extractMoneyAppChangesFromText } from "../src/lib/plannerAppRepair";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");

const TODAY = "2026-07-06";
const coursePairs = [
  ["MATH 101", "Calculus I"],
  ["ENGR 213", "Statics"],
  ["COEN 311", "Software Engineering"],
  ["PHYS 204", "Mechanics"],
  ["CHEM 101", "General Chemistry"],
  ["BIOL 201", "Cell Biology"],
] as const;
const moneyLines = [
  "track Netflix $30 monthly due tomorrow",
  "I dropped $12 on lunch yesterday",
  "rent is $1400 due on the 1st monthly",
  "got a $20 refund from Amazon yesterday",
  "remember Bell internet $90 monthly due in 2 weeks",
  "spent 8 bucks on Starbucks today",
];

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

function toEventChanges(rawChanges: any[]): EventChange[] {
  return rawChanges.map((change) => {
    if (change.type === "add") return change as EventChange;
    if (change.op === "add") return { type: "add", event: change.event } as EventChange;
    if (change.op === "edit") return { type: "edit", id: change.id, patch: change.patch } as EventChange;
    return { type: "delete", id: change.id } as EventChange;
  });
}

let scenarios = 0;

for (let i = 0; i < 132; i++) {
  reset();
  setPro();

  const [courseCode, courseName] = coursePairs[i % coursePairs.length];
  const calendarMessage = `${i % 2 ? "schedule" : "add"} work every weekday from 8:30 am to 4:30 pm until August 31 with tasks open store, close register`;
  const calendar = deterministicCalendarChangesFromText(calendarMessage, TODAY);
  assert.ok(calendar, "calendar deterministic change should exist");
  const repairedCalendar = repairCalendarChangesFromMessage(calendar!.changes, calendarMessage, TODAY);
  const calendarSet = useStore.getState().applyChanges(toEventChanges(repairedCalendar.changes), "cross calendar");

  const money = extractMoneyAppChangesFromText(moneyLines[i % moneyLines.length], TODAY);
  assert.equal(money.length, 1, "money side of cross-domain turn should parse");
  const workspace: PlannerAppChange = {
    domain: "courseItem",
    op: "add",
    data: {
      courseCode,
      courseName,
      type: i % 3 === 0 ? "exam" : i % 3 === 1 ? "quiz" : "deadline",
      title: `${i % 3 === 0 ? "Midterm" : i % 3 === 1 ? "Quiz" : "Assignment"} ${i + 1}`,
      date: `2026-${String(9 + (i % 3)).padStart(2, "0")}-${String(1 + (i % 24)).padStart(2, "0")}`,
      weight: `${10 + (i % 30)}%`,
      confidence: 0.9,
    },
  };
  const appSet = useStore.getState().applyAppChanges([...money, workspace], "cross app");

  assert.equal(appSet.failedOps.length, 0, "cross-domain app changes should apply");
  assert.ok(appSet.set, "cross-domain app changes should create history");
  assert.equal(useStore.getState().events.length, 5, "calendar weekday series saved");
  assert.equal(useStore.getState().events.every((event) => event.tasks?.length === 2), true, "calendar tasks preserved");
  assert.equal(useStore.getState().expenses.length, 1, "money entry saved");
  assert.equal(useStore.getState().courses.length, 1, "workspace course saved");
  assert.equal(useStore.getState().courseItems.length, 1, "workspace item saved");
  assert.equal(useStore.getState().courseItems[0].courseId, useStore.getState().courses[0].id, "workspace item linked");

  useStore.getState().undoAppChangeSet(appSet.set!.id);
  useStore.getState().undoChangeSet(calendarSet.id);
  assert.equal(useStore.getState().events.length, 0, "calendar undo restores cross-domain turn");
  assert.equal(useStore.getState().expenses.length, 0, "money undo restores cross-domain turn");
  assert.equal(useStore.getState().courses.length, 0, "workspace undo restores cross-domain turn");
  assert.equal(useStore.getState().courseItems.length, 0, "workspace item undo restores cross-domain turn");
  scenarios++;
}

assert.ok(scenarios >= 120, `expected at least 120 cross-domain scenarios, covered ${scenarios}`);
console.log(`planner cross-domain matrix self-test passed (${scenarios} scenarios)`);
