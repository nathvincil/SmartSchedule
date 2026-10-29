import assert from "node:assert/strict";
import dayjs from "dayjs";
import { computeWeek } from "../src/lib/diagnostics";
import { actionableConflicts, buildFirstWeekLoop, computeWeekHealth, enumerateConflicts } from "../src/lib/retention";
import { buildWeeklyReviewDiagnosis, semanticScheduleSignature } from "../src/lib/weeklyReview";
import { overlapInvolvesShared } from "../src/lib/shareSync";
import { overlapRatio } from "../src/lib/date";
import type { Goals, SchedEvent, SharedSchedEvent } from "../src/lib/types";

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
const conflictPairs = enumerateConflicts(overlapEvents);
assert.equal(conflictPairs.length, 1, "the same overlap should be represented by one stable pair");
const conflictKey = conflictPairs[0].key;
const dismissedReview = buildWeeklyReviewDiagnosis({ events: overlapEvents, goals,
  metrics: computeWeek(overlapEvents, goals, dayjs("2026-06-29")), anchor: dayjs("2026-06-29"), now: dayjs("2026-06-29T08:00:00"),
  retention: { completedActionIds: [], dismissedActionIds: [], streakDates: [], conflictNeverAsk: [conflictKey] },
});
assert.equal(dismissedReview.insights.some((insight) => /overlaps? needs a look/.test(insight.text)), false, "the weekly review must not revive an ignored conflict");
assert.equal(actionableConflicts(overlapEvents, { completedActionIds: [], dismissedActionIds: [], streakDates: [], conflictReminders: { [conflictKey]: dayjs("2026-07-01").valueOf() } }, dayjs("2026-06-29T08:00:00").valueOf()).length, 0, "a snoozed conflict must not reappear before its reminder time");
assert.equal(actionableConflicts(overlapEvents, { completedActionIds: [], dismissedActionIds: [], streakDates: [], conflictNeverAsk: [conflictKey] }, dayjs("2026-06-29T08:00:00").valueOf()).length, 0, "never-ask conflicts must stay suppressed");
const launchDismissedLoop = buildFirstWeekLoop({
  events: overlapEvents,
  goals,
  persona: "student",
  areas: [],
  metrics: computeWeek(overlapEvents, goals, dayjs("2026-06-29")),
  checkIns: [],
  importJobs: [],
  onboardedAt: dayjs("2026-06-29").valueOf(),
  progress: { completedActionIds: [], dismissedActionIds: [], streakDates: [], launchWeekDismissedDate: "2026-06-29" },
  now: dayjs("2026-06-29T08:00:00"),
});
assert.equal(launchDismissedLoop.actions.length, 0, "dismissing Launch Week must close its actions for the current day");
assert.equal(actionableConflicts(overlapEvents, { completedActionIds: [], dismissedActionIds: [], streakDates: [], conflictReminders: { [conflictKey]: dayjs("2026-06-28").valueOf() } }, dayjs("2026-06-29T08:00:00").valueOf()).length, 1, "expired conflict reminders must become actionable again");
const overlapHealth = computeWeekHealth(
  computeWeek(overlapEvents, goals, dayjs("2026-06-29")),
  goals,
  overlapEvents,
  { completedActionIds: [], dismissedActionIds: [], streakDates: [] },
);
assert.equal(overlapHealth.score, 68, "a single overlap remains visible without overwhelming the week-health score");

// A shared event overlapping the user's own isn't a "fix it yourself" conflict —
// the weekly review must not escalate it, unlike two of the user's own events.
const sharedOverlapEvent: SharedSchedEvent = {
  ...event({ id: "shared-shift", title: "Friend's shift", category: "work", date: "2026-06-29", start: "10:00", end: "20:00" }),
  shareId: "share-1",
  shareOwnerUid: "friend-uid",
  shareOwnerName: "Friend",
};
const sharedOverlapEvents: SchedEvent[] = [
  event({ id: "long-block", title: "Lab", date: "2026-06-29", start: "09:00", end: "15:22" }),
  sharedOverlapEvent,
];
const ownOnlyOverlapEvents = [sharedOverlapEvents[0]];
const ownOnlyMetrics = computeWeek(ownOnlyOverlapEvents, goals, dayjs("2026-06-29"));
const ownOnlyHealth = computeWeekHealth(
  ownOnlyMetrics,
  goals,
  ownOnlyOverlapEvents,
  { completedActionIds: [], dismissedActionIds: [], streakDates: [] },
);
assert.deepEqual(
  computeWeek(sharedOverlapEvents, goals, dayjs("2026-06-29")),
  ownOnlyMetrics,
  "received shared projections must not change personal weekly load, pay, or balance metrics",
);
const sharedOverlapReview = buildWeeklyReviewDiagnosis({
  events: sharedOverlapEvents,
  goals,
  metrics: computeWeek(sharedOverlapEvents, goals, dayjs("2026-06-29")),
  anchor: dayjs("2026-06-29"),
  now: dayjs("2026-06-29T10:00:00"),
});
const sharedOverlapPastWeekReview = buildWeeklyReviewDiagnosis({
  events: sharedOverlapEvents,
  goals,
  metrics: computeWeek(sharedOverlapEvents, goals, dayjs("2026-06-29")),
  anchor: dayjs("2026-06-29"),
  now: dayjs("2026-07-06T10:00:00"),
});
assert.match(
  sharedOverlapPastWeekReview.summary,
  /1 timed block/,
  "weekly review counts must exclude another user's shared block",
);
assert.doesNotMatch(
  sharedOverlapPastWeekReview.summary,
  /2 timed blocks/,
  "weekly review must not present shared blocks as personal workload",
);
const sharedOverlapLoop = buildFirstWeekLoop({
  events: sharedOverlapEvents,
  goals,
  persona: "student",
  areas: [],
  metrics: computeWeek(sharedOverlapEvents, goals, dayjs("2026-06-29")),
  checkIns: [],
  importJobs: [],
  onboardedAt: dayjs("2026-06-29").valueOf(),
  now: dayjs("2026-06-29T08:00:00"),
});
const sharedOverlapHealth = computeWeekHealth(
  computeWeek(sharedOverlapEvents, goals, dayjs("2026-06-29")),
  goals,
  sharedOverlapEvents,
  { completedActionIds: [], dismissedActionIds: [], streakDates: [] },
);
assert.ok(
  !sharedOverlapReview.insights.some((insight) => /overlap/i.test(insight.text)),
  "a shared-vs-own overlap must not be escalated as a scheduling problem to fix",
);
assert.equal(
  sharedOverlapLoop.actions.some((action) => action.intent === "fixConflict"),
  false,
  "the home retention loop must not show a Fix conflict action for a received shared event",
);
assert.equal(
  sharedOverlapHealth.conflicts,
  0,
  "week health must not count a received shared event as an actionable conflict",
);
assert.equal(
  sharedOverlapHealth.score,
  ownOnlyHealth.score,
  "received shared projections must not change the user's personal week-health score",
);
const sharedInterleavedOwnEvents: SchedEvent[] = [
  event({ id: "own-long", title: "Lab", date: "2026-06-29", start: "09:00", end: "15:22" }),
  sharedOverlapEvent,
  event({ id: "own-short", title: "Appointment", category: "work", date: "2026-06-29", start: "11:00", end: "12:00" }),
];
const sharedInterleavedHealth = computeWeekHealth(
  computeWeek(sharedInterleavedOwnEvents, goals, dayjs("2026-06-29")),
  goals,
  sharedInterleavedOwnEvents,
  { completedActionIds: [], dismissedActionIds: [], streakDates: [] },
);
assert.equal(
  sharedInterleavedHealth.conflicts,
  1,
  "a shared event must not hide a real own-vs-own overlap between it and another event",
);
assert.ok(
  overlapInvolvesShared(sharedOverlapEvents[0], sharedOverlapEvent),
  "overlapInvolvesShared must detect a shared event on either side of the pair",
);
assert.ok(
  !overlapInvolvesShared(overlapEvents[0], overlapEvents[1]),
  "two of the user's own events must not be flagged as a shared overlap",
);

// overlapRatio scales with how much of the SHORTER event's own duration is
// consumed — the basis for the graceful, proportional blend in the calendar.
assert.equal(overlapRatio("09:00", "10:00", "09:55", "10:55"), 1 / 12, "a 5-minute overlap on a 1-hour event is a small ratio");
assert.equal(overlapRatio("09:00", "10:00", "09:15", "10:15"), 0.75, "a 45-minute overlap on a 1-hour event is a large ratio");
assert.equal(overlapRatio("09:00", "10:00", "11:00", "12:00"), 0, "non-overlapping events have a zero ratio");
assert.equal(overlapRatio("09:00", "11:00", "09:00", "11:00"), 1, "fully identical ranges are a complete overlap");

console.log("Weekly review self-test passed");

// Accepting a suggestion in Calendar is reflected by Launch Week and review.
const { overlapSuggestionKey } = await import("../src/lib/relatedCourseEvents");
const explicitDiscard = { completedActionIds: [], dismissedActionIds: [], streakDates: [], discardedOverlapSuggestions: [overlapSuggestionKey(overlapEvents[0], overlapEvents[1])] };
const discardedSuggestionReview = buildWeeklyReviewDiagnosis({ events: overlapEvents, goals,
  metrics: computeWeek(overlapEvents, goals, dayjs("2026-06-29")), anchor: dayjs("2026-06-29"), now: dayjs("2026-06-29T08:00:00"), retention: explicitDiscard });
assert.equal(discardedSuggestionReview.insights.some((insight) => /overlaps? needs a look/.test(insight.text)), false, "explicit Discard cannot return as a weekly-review warning");
const coursePair = [event({ id: "exam", title: "ENGR 233 midterm", start: "13:00", end: "14:00" }), event({ id: "lecture", title: "ENGR 233 LEC", start: "13:15", end: "14:30" })];
assert.equal(actionableConflicts(coursePair, { completedActionIds: [], dismissedActionIds: [], streakDates: [] }).length, 0, "related course pairs use Merge consistently instead of a conflict penalty");
