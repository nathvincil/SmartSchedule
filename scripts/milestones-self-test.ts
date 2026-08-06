import assert from "node:assert/strict";
import type { Badge, Course, CourseItem } from "../src/lib/types";
import { deriveMilestones, reconcileEarnedBadges } from "../src/lib/milestones";

const courses: Course[] = [{
  id: "math",
  code: "MATH 240",
  name: "Discrete Mathematics",
  term: "Winter 2026",
  color: "#8b5cf6",
  priority: "normal",
  weeklyStudyHours: 5,
  createdAt: 1,
  updatedAt: 1,
}];

const dueAt = (date: string) => Date.parse(`${date}T12:00:00Z`);
const item = (id: string, type: CourseItem["type"], status: CourseItem["status"], date: string, score?: string): CourseItem => ({
  id,
  courseId: "math",
  title: id,
  type,
  status,
  date,
  score,
  confidence: 1,
  createdAt: Date.parse("2026-01-01T12:00:00Z"),
  ...(status === "done" ? { completedAt: dueAt(date) } : {}),
});

const oneDone: CourseItem[] = [
  item("assignment-1", "deadline", "done", "2026-03-02", "90%"),
  item("assignment-2", "deadline", "approved", "2026-03-09"),
  item("midterm", "exam", "approved", "2026-03-16", "84%"),
  item("final", "exam", "approved", "2026-03-23"),
  item("grading-not-progress", "grading", "approved", "2026-03-01"),
  item("dismissed-not-progress", "quiz", "dismissed", "2026-03-05"),
];

const first = deriveMilestones(courses, oneDone);
assert.equal(first.total, 4, "dismissed and grading-only rows are excluded from progress totals");
assert.equal(first.done, 1, "one live item is done");
assert.deepEqual(first.byType.deadline, { done: 1, total: 2 }, "workspace breakdown by type is correct");
assert.deepEqual(first.byType.exam, { done: 0, total: 2 }, "exam breakdown is correct");
assert.equal(first.courses[0].percent, 25, "course progress is 25%");
assert.equal(first.courses[0].allExamsComplete, false, "all-exams milestone remains locked");
assert.deepEqual(first.courses[0].grades.map((grade) => grade.score), ["90%", "84%"], "recorded grades stay in the private milestone view");

const allDone = oneDone.map((entry) => entry.status === "approved" && entry.type !== "grading"
  ? { ...entry, status: "done" as const, completedAt: dueAt(entry.date!) }
  : entry);
const recomputed = deriveMilestones(courses, allDone);
assert.equal(recomputed.done, 4, "derivation recomputes from changed live statuses");
assert.equal(recomputed.courses[0].percent, 100, "course reaches 100%");
assert.equal(recomputed.courses[0].allExamsComplete, true, "all exams complete milestone derives from live exams");

const firstBadges = reconcileEarnedBadges({ existing: [], courses, items: oneDone, streak: 7, now: "2026-05-01" });
assert.ok(firstBadges.badges.some((badge) => badge.kind === "course_25"), "25% course badge is earned once threshold is met");
assert.ok(firstBadges.badges.some((badge) => badge.kind === "streak_7"), "7-day streak badge is earned");

const completedBadges = reconcileEarnedBadges({ existing: firstBadges.badges, courses, items: allDone, streak: 30, now: "2026-05-01" });
assert.deepEqual(
  completedBadges.badges.filter((badge) => badge.courseId === "math").map((badge) => badge.kind).sort(),
  ["course_100", "course_25", "course_50", "course_75"],
  "locked four course tiers are exact; syllabus cleared is the 100% badge, not a duplicate",
);
assert.equal(completedBadges.badges.filter((badge) => badge.kind === "no_late_month" && badge.month === "2026-03").length, 1, "no-late badge is a separate monthly record");
assert.ok(completedBadges.badges.some((badge) => badge.kind === "streak_30"), "30-day streak badge is earned once");

const reopened = allDone.map((entry) => entry.id === "final" ? { ...entry, status: "approved" as const, completedAt: undefined } : entry);
const retained = reconcileEarnedBadges({ existing: completedBadges.badges, courses, items: reopened, streak: 1, now: "2026-05-02" });
assert.ok(retained.badges.some((badge) => badge.kind === "course_100"), "earned completion badges are never revoked when an item is reopened");
assert.ok(retained.badges.some((badge) => badge.kind === "streak_30"), "streak badges are never re-earned or revoked after a break");
assert.equal(new Set(retained.badges.map((badge) => badge.id)).size, retained.badges.length, "badge ids enforce earned-once semantics");

for (const badge of retained.badges as Badge[]) {
  assert.equal(typeof badge.id, "string");
  assert.equal(typeof badge.kind, "string");
  assert.equal(typeof badge.earnedAt, "number");
}

assert.equal(deriveMilestones.length, 2, "milestone API accepts only owner-supplied courses/items and has no uid/viewer parameter");
console.log("milestones self-test passed");
