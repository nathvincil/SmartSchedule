import assert from "node:assert/strict";
import dayjs from "dayjs";
import { computeWeek } from "../src/lib/diagnostics";
import { buildFirstWeekLoop, computeWeekHealth } from "../src/lib/retention";
import { buildWeeklyReviewDiagnosis, semanticScheduleSignature } from "../src/lib/weeklyReview";
import type { Goals, SchedEvent } from "../src/lib/types";

const goals: Goals = {
  sleepTarget: 8,
  maxWorkHours: 12,
  studyTarget: 8,
  wage: 20,
  commuteBuffer: 30,
};

function event(patch: Partial<SchedEvent>): SchedEvent {
  return {
    id: patch.id || "event-1",
    title: patch.title || "Class",
    category: patch.category || "school",
    date: patch.date || "2026-06-29",
    start: patch.start || "09:00",
    end: patch.end || "10:00",
    recurrence: "none",
    ...patch,
  };
}

const base = event({ id: "class-1", title: "Math", location: "Campus" });
const syncOnly = {
  ...base,
  origin: "device" as const,
  extId: "native-event-id",
  deviceSyncIds: { "2026-06-29": "native-occurrence-id" },
  deviceDirty: true,
  deviceLocalEditAt: 123,
  deviceLocalRevision: 9,
  deviceRemoteModifiedAt: 456,
  deviceSyncBaseline: "server ack",
};
assert.equal(
  semanticScheduleSignature([base]),
  semanticScheduleSignature([syncOnly]),
  "weekly review signatures must ignore sync-only metadata",
);
assert.notEqual(
  semanticScheduleSignature([base]),
  semanticScheduleSignature([{ ...base, start: "10:00", end: "11:00" }]),
  "real user edits must invalidate the weekly review signature",
);

const weekEvents: SchedEvent[] = [
  event({ id: "class-mon", title: "Lecture", category: "school", date: "2026-06-29", start: "09:00", end: "12:00", location: "Campus A" }),
  event({ id: "work-mon", title: "Shift", category: "work", date: "2026-06-29", start: "11:30", end: "18:00", location: "Cafe" }),
  event({ id: "gym-wed", title: "Gym", category: "fitness", date: "2026-07-01", start: "17:00", end: "18:00" }),
  event({ id: "work-thu", title: "Shift", category: "work", date: "2026-07-02", start: "08:00", end: "15:00" }),
];
const metrics = computeWeek(weekEvents, goals, dayjs("2026-06-29"));
const review = buildWeeklyReviewDiagnosis({
  events: weekEvents,
  goals,
  metrics,
  anchor: dayjs("2026-06-29"),
  now: dayjs("2026-06-29T10:00:00"),
});

assert.match(review.headline, /starts|Midweek|Final|week/i, "review should include a week-level headline");
assert.match(review.summary, /Monday|Jun 29|Jul 5|block/i, "review should brief the current day and week range");
assert.ok(review.insights.length >= 3, "review should include several actionable insights");
assert.ok(review.insights.some((insight) => /overlap|tight|weight|today|work|study/i.test(insight.text)), "review should explain concrete schedule pressure");

const emptyMetrics = computeWeek([], goals, dayjs("2026-06-29"));
const emptyReview = buildWeeklyReviewDiagnosis({
  events: [],
  goals,
  metrics: emptyMetrics,
  anchor: dayjs("2026-06-29"),
  now: dayjs("2026-06-29T10:00:00"),
});
assert.match(emptyReview.headline, /open/i, "empty weeks should still get a helpful local brief");
assert.ok(emptyReview.insights.length >= 2, "empty week brief should not render as blank");

const overlapEvents: SchedEvent[] = [
  event({ id: "long-block", title: "Lab", date: "2026-06-29", start: "09:00", end: "15:22" }),
  event({ id: "shift", title: "Shift", category: "work", date: "2026-06-29", start: "10:00", end: "20:00" }),
];
const overlapLoop = buildFirstWeekLoop({
  events: overlapEvents,
  goals,
  persona: "student",
  areas: [],
  metrics: computeWeek(overlapEvents, goals, dayjs("2026-06-29")),
  checkIns: [],
  importJobs: [],
  onboardedAt: dayjs("2026-06-29").valueOf(),
  now: dayjs("2026-06-29T08:00:00"),
});
const conflictAction = overlapLoop.actions.find((action) => action.intent === "fixConflict");
assert.match(conflictAction?.body || "", /by 5h 22min\./, "conflict cards should use a readable hour-and-minute duration");
assert.doesNotMatch(conflictAction?.body || "", /322 min/, "conflict cards must not expose raw long minute totals");
const overlapHealth = computeWeekHealth(
  computeWeek(overlapEvents, goals, dayjs("2026-06-29")),
  goals,
  overlapEvents,
  { completedActionIds: [], dismissedActionIds: [], streakDates: [] },
);
assert.equal(overlapHealth.score, 68, "a single overlap remains visible without overwhelming the week-health score");

console.log("Weekly review self-test passed");
