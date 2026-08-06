import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  completionXp,
  grantXpEvent,
  levelForXp,
  XP_DAILY_CAP,
  XP_MANUAL_MULTIPLIER,
  XP_POMODORO_DAILY_CAP,
  xpForPomodoroSessions,
  xpForWindow,
  type XpEvent,
  type XpGrantLedger,
} from "../src/lib/xp";
import { advanceStreakDay, currentStreak } from "../src/lib/retention";

const beforeDue = "2026-09-01T12:00:00";
const due = "2026-09-10";

assert.deepEqual(levelForXp(0), { level: 1, xpIntoLevel: 0, xpForNextLevel: 200 }, "zero XP starts at level 1");
assert.deepEqual(levelForXp(199), { level: 1, xpIntoLevel: 199, xpForNextLevel: 200 }, "199 XP remains one point below level 2");
assert.deepEqual(levelForXp(200), { level: 2, xpIntoLevel: 0, xpForNextLevel: 400 }, "the exact 200 XP threshold starts level 2");
assert.deepEqual(levelForXp(600), { level: 3, xpIntoLevel: 0, xpForNextLevel: 600 }, "the exact 600 XP threshold starts level 3");
assert.deepEqual(levelForXp(99_900_000), { level: 1000, xpIntoLevel: 0, xpForNextLevel: 200_000 }, "the closed-form curve stays exact at a large level boundary");

assert.equal(completionXp({ weight: "25%", dueDate: due, createdAt: beforeDue, completedAt: "2026-09-10" }), 25, "25%-weight item earns 25 on-time XP");
assert.equal(completionXp({ weight: "2%", dueDate: due, createdAt: beforeDue, completedAt: "2026-09-10" }), 2, "2%-weight item earns 2 on-time XP");
assert.equal(completionXp({ dueDate: due, createdAt: beforeDue, completedAt: "2026-09-10" }), 1, "unweighted item uses the floor of 1 XP");
assert.equal(completionXp({ weight: "20%", dueDate: due, createdAt: beforeDue, completedAt: "2026-09-09" }), 30, "early multiplier is exactly 1.5x");
assert.equal(completionXp({ weight: "20%", dueDate: due, createdAt: beforeDue, completedAt: "2026-09-10" }), 20, "day-of completion is exactly 1x");
assert.equal(completionXp({ weight: "20%", dueDate: due, createdAt: beforeDue, completedAt: "2026-09-11" }), 0, "late completion earns zero, never negative");
assert.equal(completionXp({ weight: "20%", dueDate: due, createdAt: beforeDue, completedAt: "2026-09-10", manual: true }), 5, "manual work earns exactly 25% of imported work");
assert.equal(XP_MANUAL_MULTIPLIER, 0.25, "manual multiplier remains locked");
assert.equal(completionXp({ weight: "100%", dueDate: due, createdAt: "2026-09-10", completedAt: "2026-09-10" }), 0, "item created on its due date cannot be backfilled for XP");

const pomodoros = Array.from({ length: 7 }, (_, index) => ({ completedAt: Date.parse(`2026-09-08T${String(8 + index).padStart(2, "0")}:00:00`) }));
assert.equal(xpForPomodoroSessions(pomodoros), XP_POMODORO_DAILY_CAP, "Pomodoro XP caps at six sessions / 30 XP per day");

const emptyLedger = (): XpGrantLedger => ({ events: [], xpGrantedFor: new Set() });
const completion: XpEvent = {
  id: "grant-1",
  grantKey: "item:item-1:completion",
  source: "courseItem",
  itemId: "item-1",
  occurredAt: "2026-09-10T12:00:00",
  amount: 20,
};
const first = grantXpEvent(emptyLedger(), completion);
assert.equal(first.granted, 20, "first done transition grants XP");
const afterUndoneAndDoneAgain = grantXpEvent(first.ledger, { ...completion, id: "grant-2", occurredAt: "2026-09-10T14:00:00" });
assert.equal(afterUndoneAndDoneAgain.granted, 0, "done/undone/done cannot double-grant the same item");
assert.equal(afterUndoneAndDoneAgain.reason, "duplicate", "double grant is blocked by the Set-shaped grant key guard");

const capFirst = grantXpEvent(emptyLedger(), { ...completion, id: "large-1", grantKey: "large-1", amount: 120 });
const capSecond = grantXpEvent(capFirst.ledger, { ...completion, id: "large-2", grantKey: "large-2", amount: 80 });
assert.equal(capSecond.granted, 30, "last grant is trimmed to the hard daily remainder");
assert.equal(capSecond.ledger.events.reduce((sum, event) => sum + event.amount, 0), XP_DAILY_CAP, "all sources combined never exceed 150 XP/day");

const windowEvents: XpEvent[] = [
  { ...completion, id: "sun", grantKey: "sun", occurredAt: "2026-09-06T12:00:00", amount: 1 },
  { ...completion, id: "mon", grantKey: "mon", occurredAt: "2026-09-07T00:00:00", amount: 2, semesterStart: "2026-08-31", semesterEnd: "2026-12-20" },
  { ...completion, id: "sep", grantKey: "sep", occurredAt: "2026-09-30T23:59:59", amount: 3, semesterStart: "2026-08-31", semesterEnd: "2026-12-20" },
  { ...completion, id: "oct", grantKey: "oct", occurredAt: "2026-10-01T00:00:00", amount: 4, semesterStart: "2026-08-31", semesterEnd: "2026-12-20" },
  { ...completion, id: "next", grantKey: "next", occurredAt: "2027-01-10T12:00:00", amount: 8, semesterStart: "2027-01-05", semesterEnd: "2027-04-30" },
];
assert.equal(xpForWindow(windowEvents, "week", "2026-09-09"), 2, "week begins Monday and excludes prior Sunday");
assert.equal(xpForWindow(windowEvents, "month", "2026-09-15"), 6, "month uses exact calendar boundaries");
assert.equal(xpForWindow(windowEvents, "semester", "2026-10-15"), 9, "semester uses event course-term bounds containing the anchor");
assert.equal(xpForWindow(windowEvents, "allTime", "not-a-date"), 18, "all-time XP includes every grant without consulting event or anchor date bounds");

const baseProgress = { completedActionIds: [], dismissedActionIds: [], streakDates: ["2026-09-07"], streakFreezeDates: [] };
const frozen = advanceStreakDay(baseProgress, "2026-09-09");
assert.equal(frozen.lastStreakTick?.state, "freeze", "one missed day is saved automatically");
assert.deepEqual(frozen.streakFreezeDates, ["2026-09-08"], "automatic freeze records the covered day");
assert.equal(currentStreak(frozen.streakDates, (await import("dayjs")).default("2026-09-09"), [], frozen.streakFreezeDates), 3, "freeze preserves the streak");
const cannotFarmSecondFreeze = advanceStreakDay(frozen, "2026-09-11");
assert.equal(cannotFarmSecondFreeze.lastStreakTick?.state, "started", "a second freeze inside rolling seven days is refused");
const breakSaved = advanceStreakDay(baseProgress, "2026-09-11", [{ id: "reading-week", label: "Reading week", startDate: "2026-09-08", endDate: "2026-09-10" }]);
assert.equal(breakSaved.lastStreakTick?.state, "break", "school break pauses streak without consuming a freeze");
assert.deepEqual(breakSaved.streakFreezeDates, [], "break does not spend the mercy freeze");

const courseHubSource = readFileSync(new URL("../src/screens/CourseHubScreen.tsx", import.meta.url), "utf8");
const settingsSource = readFileSync(new URL("../src/components/SocialProfileSettings.tsx", import.meta.url), "utf8");
const summarySource = readFileSync(new URL("../src/components/XpLevelSummary.tsx", import.meta.url), "utf8");
const leaderboardClientSource = readFileSync(new URL("../src/lib/leaderboard.ts", import.meta.url), "utf8");
assert.match(courseHubSource, /<XpLevelSummary/, "Course Hub renders the shared persistent XP summary");
assert.match(settingsSource, /<XpLevelSummary/, "Social settings renders the same persistent XP summary");
assert.match(summarySource, /fetchXpSummary\(\)/, "the shared display resolves its total through one client data path");
assert.match(leaderboardClientSource, /\/api\/xp\/me\?window=allTime/, "the shared data path reads the authenticated all-time endpoint");
assert.doesNotMatch(courseHubSource + settingsSource, /fetchXpSummary/, "neither surface duplicates or drifts from the shared total-fetching component");

console.log("xp self-test passed");
