import assert from "node:assert/strict";
import { computeCourseGPA } from "../src/lib/academicPlan";
import { academicSemesterBoundsForKey, leaderboardCohortKey } from "../src/lib/leaderboardCohort";
import type { Course, CourseItem } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyXpEventInMemory,
  applyXpProfileInMemory,
  createXpServerMemoryState,
  listXpLeaderboardInMemory,
  xpTotalForUserInMemory,
} = await import("../server.ts");

const state = createXpServerMemoryState();
const cohort = "Math|Intermediate";
const summer = "summer 2026";
const fall = "fall 2026";
const summerCohort = leaderboardCohortKey(cohort, summer);
const fallCohort = leaderboardCohortKey(cohort, fall);
assert.deepEqual(academicSemesterBoundsForKey(" Summer   2026 "), { start: "2026-05-01", end: "2026-08-31" }, "semester normalization uses the shared academic boundaries");
assert.equal(academicSemesterBoundsForKey("custom term"), null, "free-text terms stay exact cohorts instead of receiving guessed dates");
const hiddenAliceBadge = { id: "alice-private-100", kind: "course_100", courseId: "math", earnedAt: 1 };
const bobBadges = [
  { id: "bob-streak-7", kind: "streak_7", earnedAt: 2 },
  { id: "bob-course-25", kind: "course_25", courseId: "math", earnedAt: 3 },
];
const optedOutSecret = { id: "never-leak-optout", kind: "course_100", earnedAt: 4 };

applyXpProfileInMemory(state, "alice", {
  categoryKeys: [cohort],
  cohortKeys: [leaderboardCohortKey(cohort, "Summer 2026")],
  revealAcademicDetail: false,
  academicDetail: { avgGrade: 99, gpa: 4, badges: [hiddenAliceBadge] },
}, { displayName: "Alice", handle: "alice" });
applyXpProfileInMemory(state, "bob", {
  categoryKeys: [cohort],
  cohortKeys: [summerCohort],
  revealAcademicDetail: true,
  academicDetail: { avgGrade: 88, gpa: 3.7, badges: [...bobBadges, { id: "forged", kind: "invented_tier", earnedAt: 5 }] },
}, { displayName: "Bob", handle: "bob" });
applyXpProfileInMemory(state, "carol", {
  categoryKeys: [cohort],
  cohortKeys: [summerCohort],
  optedOutOfLeaderboard: true,
  revealAcademicDetail: true,
  academicDetail: { avgGrade: 100, gpa: 4.3, badges: [optedOutSecret] },
}, { displayName: "Carol", handle: "carol" });
applyXpProfileInMemory(state, "unclassified", {
  categoryKeys: ["Unknown|Intro"],
}, { displayName: "Unclassified" });
applyXpProfileInMemory(state, "summer-student", {
  categoryKeys: [cohort],
  cohortKeys: [summerCohort],
}, { displayName: "Summer Student", handle: "summer" });
applyXpProfileInMemory(state, "fall-student", {
  categoryKeys: [cohort],
  cohortKeys: [fallCohort],
}, { displayName: "Fall Student", handle: "fall" });

const event = (itemId: string, amount: number, timestamp: string, categoryKey = cohort, semesterKey?: string) => ({
  source: "courseItem",
  action: "completion",
  itemId,
  timestamp,
  amount,
  categoryKey,
  ...(semesterKey ? { semesterKey } : {}),
});

const firstAlice = applyXpEventInMemory(state, "alice", event("alice-a1", 30, "2026-08-03T12:00:00Z"), new Date("2026-08-03T13:00:00Z"));
assert.equal(firstAlice.status, 200, "valid XP event is accepted by server logic");
assert.equal(firstAlice.body.grantedXp, 30, "server grants the validated event amount");
const duplicateAlice = applyXpEventInMemory(state, "alice", event("alice-a1", 30, "2026-08-03T14:00:00Z"), new Date("2026-08-03T15:00:00Z"));
assert.equal(duplicateAlice.body.grantedXp, 0, "per-item completion is idempotent in server logic");
assert.equal(duplicateAlice.body.duplicate, true, "idempotency guard returns duplicate without a second grant");
applyXpEventInMemory(state, "alice", event("alice-a2", 20, "2026-08-04T12:00:00Z"), new Date("2026-08-04T13:00:00Z"));
applyXpEventInMemory(state, "alice", event("alice-old", 7, "2024-01-02T12:00:00Z"), new Date("2026-08-04T13:00:00Z"));
applyXpEventInMemory(state, "alice", event("alice-other-category", 11, "2030-01-02T12:00:00Z", "Computer Science|Intro"), new Date("2030-01-02T13:00:00Z"));
applyXpEventInMemory(state, "bob", event("bob-a1", 60, "2026-08-04T12:00:00Z"), new Date("2026-08-04T13:00:00Z"));
applyXpEventInMemory(state, "carol", event("carol-a1", 100, "2026-08-04T12:00:00Z"), new Date("2026-08-04T13:00:00Z"));
applyXpEventInMemory(state, "summer-student", event("summer-a1", 40, "2026-08-04T12:00:00Z", cohort, "Summer 2026"), new Date("2026-08-04T13:00:00Z"));
applyXpEventInMemory(state, "summer-student", event("summer-fall-a1", 90, "2026-09-04T12:00:00Z", cohort, "Fall 2026"), new Date("2026-09-04T13:00:00Z"));
applyXpEventInMemory(state, "fall-student", event("fall-a1", 70, "2026-08-04T12:00:00Z", cohort, "Fall 2026"), new Date("2026-08-04T13:00:00Z"));

const ranked = listXpLeaderboardInMemory(state, cohort, "week", new Date("2026-08-05T12:00:00Z"));
assert.deepEqual(ranked.map((row) => row.uid), ["fall-student", "bob", "alice", "summer-student"], "legacy unscoped helper remains sorted by raw total XP");
assert.deepEqual(ranked.map((row) => row.totalXp), [70, 60, 50, 40], "raw total XP is returned for every visible category row");
assert.equal(ranked.some((row) => row.uid === "carol"), false, "opted-out users never appear");
assert.equal(ranked.some((row) => row.uid === "unclassified"), false, "unclassified/invalid category users never enter the cohort");
const alice = ranked.find((row) => row.uid === "alice")!;
const bob = ranked.find((row) => row.uid === "bob")!;
assert.equal("detail" in alice, false, "reveal-off user's detail is absent from the server result object");
assert.deepEqual(bob.detail?.badges, bobBadges, "revealed detail includes the FULL badge records, not a count");
const serialized = JSON.stringify(ranked);
assert.equal(serialized.includes("invented_tier"), false, "server rejects badge kinds outside the locked badge tiers");
assert.equal(serialized.includes("alice-private-100"), false, "reveal-off badge detail never leaves server serialization");
assert.equal(serialized.includes("never-leak-optout"), false, "opted-out academic detail never leaves server serialization");
assert.equal(serialized.includes("99"), false, "reveal-off average grade never leaves server serialization");

const summerRanked = listXpLeaderboardInMemory(state, cohort, "allTime", new Date("2026-08-05T12:00:00Z"), "Summer 2026");
assert.equal(summerRanked.some((row) => row.uid === "fall-student"), false, "a different semester cohort never appears on the board");
assert.equal(summerRanked.find((row) => row.uid === "summer-student")?.totalXp, 40, "semester-scoped totals exclude activity from another semester");
assert.equal(summerRanked.find((row) => row.uid === "alice")?.totalXp, 50, "legacy same-category activity in the selected term remains visible while older activity stays out");
assert.equal(summerRanked.find((row) => row.uid === "alice")?.uid, "alice", "legacy profiles migrated into the normalized semester cohort remain visible");
const summerSemesterWindow = listXpLeaderboardInMemory(state, cohort, "semester", new Date("2026-08-05T12:00:00Z"), "Summer 2026");
assert.equal(summerSemesterWindow.find((row) => row.uid === "summer-student")?.totalXp, 40, "semester windows work even when a newer grant has no legacy date bounds");

const allTimeRanked = listXpLeaderboardInMemory(state, cohort, "allTime", new Date("1900-01-01T00:00:00Z"));
assert.equal(allTimeRanked.find((row) => row.uid === "alice")?.totalXp, 68, "the server all-time window includes past, present, future, and other-category grants without date filtering");
assert.equal(xpTotalForUserInMemory(state, "alice", "allTime", new Date("1900-01-01T00:00:00Z")), 68, "the authenticated-user total shares the all-time grant summation path and is not category-scoped");

const cappedState = createXpServerMemoryState();
applyXpProfileInMemory(cappedState, "cap", { categoryKeys: [cohort] }, { displayName: "Cap" });
const largeOne = applyXpEventInMemory(cappedState, "cap", event("large-1", 120, "2026-08-04T10:00:00Z"), new Date("2026-08-04T11:00:00Z"));
const largeTwo = applyXpEventInMemory(cappedState, "cap", event("large-2", 80, "2026-08-04T12:00:00Z"), new Date("2026-08-04T13:00:00Z"));
assert.equal(largeOne.body.grantedXp, 120);
assert.equal(largeTwo.body.grantedXp, 30, "server trims the second grant at the 150 XP daily cap");
assert.equal(largeTwo.body.dailyTotal, 150, "server-authoritative daily total never exceeds 150");

const contractCourse: Course = {
  id: "contract",
  code: "PHYS 204",
  name: "Physics",
  term: "Fall 2026",
  color: "#000000",
  priority: "normal",
  weeklyStudyHours: 3,
  credits: 3,
  gradingContract: {
    components: [
      { key: "midterm", label: "Midterm", weight: 20 },
      { key: "final", label: "Final", weight: 80 },
    ],
  },
  createdAt: 1,
  updatedAt: 1,
};
const gradeItem = (id: string, title: string, score: string): CourseItem => ({ id, courseId: "contract", type: "exam", title, score, confidence: 1, status: "done", createdAt: 1 });
const gpa = computeCourseGPA([contractCourse], [gradeItem("mid", "Midterm", "100%"), gradeItem("final", "Final", "0%")]);
assert.deepEqual(gpa, { gpa: 0, avgGrade: 20 }, "credit-weighted GPA helper respects the course grading contract instead of flat item weights");

console.log("leaderboard server self-test passed");
process.exit(0);
