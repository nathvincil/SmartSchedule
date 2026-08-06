import assert from "node:assert/strict";
import dayjs from "dayjs";
import { conflictsFor, expandEvents } from "../src/lib/date";
import { computeWeekHealth } from "../src/lib/retention";
import { clearRotationCache, cycleDayForDate, datesForRotationDay, rotationCycleWithBreaks } from "../src/lib/rotation";
import type { Break, Goals, RotationCycle, SchedEvent } from "../src/lib/types";

const cycle: RotationCycle = {
  id: "cycle-ab",
  name: "Day A / Day B",
  dayLabels: ["Day A", "Day B"],
  anchorDate: "2026-01-02",
  skipWeekends: true,
  skipDates: ["2026-01-06"],
};

clearRotationCache();
assert.equal(cycleDayForDate(cycle, "2026-01-02"), 0, "the anchor is cycle day zero");
assert.equal(cycleDayForDate(cycle, "2026-01-03"), -1, "Saturday is skipped");
assert.equal(cycleDayForDate(cycle, "2026-01-04"), -1, "Sunday is skipped");
assert.equal(cycleDayForDate(cycle, "2026-01-05"), 1, "the cycle advances on Monday");
assert.equal(cycleDayForDate(cycle, "2026-01-06"), -1, "a holiday is skipped");
assert.equal(cycleDayForDate(cycle, "2026-01-07"), 0, "the cycle resumes without advancing for the holiday");
const cycleWithGlobalBreak = rotationCycleWithBreaks({ ...cycle, skipDates: [] }, [{ id: "snow", label: "Closure", startDate: "2026-01-06", endDate: "2026-01-06" }]);
assert.equal(cycleDayForDate(cycleWithGlobalBreak, "2026-01-07"), 0, "a global break also pauses cycle advancement");
assert.equal(cycleDayForDate(cycle, "2025-12-31"), -1, "dates before the anchor are outside the cycle");
assert.deepEqual(datesForRotationDay(cycle, 0, "2026-01-02", "2026-01-09"), ["2026-01-02", "2026-01-07", "2026-01-09"]);

const longCycle: RotationCycle = { ...cycle, id: "long", anchorDate: "2018-09-04", skipDates: [] };
const longIndex = cycleDayForDate(longCycle, "2026-08-03");
assert.ok(longIndex === 0 || longIndex === 1, "a long-range anchor stays valid");
assert.equal(cycleDayForDate(longCycle, "2026-08-03"), longIndex, "the cached long-range lookup stays stable");

function event(patch: Partial<SchedEvent> = {}): SchedEvent {
  return { id: "rotation-class", title: "Chemistry", category: "school", date: "2026-01-02", start: "09:00", end: "10:00", recurrence: "none", ...patch };
}

const rotationEvent = event({ rotationCycleId: cycle.id, rotationDayIndex: 0 });
assert.deepEqual(
  expandEvents([rotationEvent], dayjs("2026-01-02"), dayjs("2026-01-09").endOf("day"), { rotationCycles: [cycle] }).map((item) => item.date),
  ["2026-01-02", "2026-01-07", "2026-01-09"],
  "rotation events expand through the normal event pipeline",
);

const overlap = event({ id: "overlap", title: "Office hours", date: "2026-01-07", start: "09:30", end: "10:30" });
assert.deepEqual(
  conflictsFor({ id: "candidate", date: "2026-01-07", start: "09:45", end: "10:15" }, [rotationEvent, overlap], { rotationCycles: [cycle] }).map((item) => item.id).sort(),
  ["overlap", "rotation-class"],
  "rotation occurrences participate in ordinary overlap detection",
);

const breakRange: Break = { id: "reading-week", label: "Reading Week", startDate: "2026-01-09", endDate: "2026-01-16" };
const weekly = event({ id: "weekly", recurrence: "weekly" });
assert.deepEqual(
  expandEvents([weekly], dayjs("2026-01-02"), dayjs("2026-01-30").endOf("day"), { breaks: [breakRange] }).map((item) => item.date),
  ["2026-01-02", "2026-01-23", "2026-01-30"],
  "weekly recurrence excludes every occurrence inside a global break",
);
assert.deepEqual(
  expandEvents([rotationEvent], dayjs("2026-01-02"), dayjs("2026-01-09").endOf("day"), { rotationCycles: [cycle], breaks: [breakRange] }).map((item) => item.date),
  ["2026-01-02", "2026-01-07"],
  "rotation recurrence uses the same break exclusion",
);

const goals: Goals = { sleepTarget: 8, maxWorkHours: 20, studyTarget: 0, wage: 20, commuteBuffer: 30 };
const breakHealth = computeWeekHealth(
  { classHours: 0, workHours: 0, fitnessHours: 0, requiredStudy: 0, busiestDay: { date: "2026-01-12", load: 12 }, tightTransitions: [{ date: "2026-01-12", from: "A", to: "B", gapMin: 5 }], estPay: 0, estCommission: 0, estHourlyPay: 0, actualPayReceived: 0, weeklyLoad: 0, freeHours: 100, sleepFeasible: true, perDay: [{ date: "2026-01-12", load: 12, events: 2 }] },
  goals,
  [event({ id: "a", date: "2026-01-12", start: "09:00", end: "11:00" }), event({ id: "b", date: "2026-01-12", start: "10:00", end: "12:00" })],
  { completedActionIds: [], dismissedActionIds: [], streakDates: [] },
  [breakRange],
);
assert.equal(breakHealth.overloadedDays, 0);
assert.equal(breakHealth.tightTransitions, 0);
assert.equal(breakHealth.conflicts, 0);
assert.equal(breakHealth.score, 88, "break-only pressure does not reduce week health");

console.log("rotation and breaks self-test passed");
