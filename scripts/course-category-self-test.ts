import assert from "node:assert/strict";
import type { Course } from "../src/lib/types";
import {
  applyAutomaticCourseCategory,
  COURSE_LEVELS,
  COURSE_SUBJECTS,
  courseBelongsToCohort,
  courseCategoryKey,
  courseClassificationPrompt,
  validateCourseCategoryResponse,
} from "../src/lib/courseCategory";

const EXACT_SUBJECTS = [
  "Math", "Computer Science", "Physics", "Chemistry", "Biology", "Engineering",
  "Economics", "Business", "Psychology", "Political Science", "History",
  "English & Literature", "Languages", "Art & Design", "Music", "Philosophy",
  "Nursing & Health Sciences", "Other",
];

assert.deepEqual(COURSE_SUBJECTS, EXACT_SUBJECTS, "the locked 18-item subject taxonomy is exact and ordered");
assert.deepEqual(COURSE_LEVELS, ["Intro", "Intermediate", "Advanced", "Graduate"], "level taxonomy is locked");

const prompt = courseClassificationPrompt({
  code: "COMP 248",
  name: "Object-Oriented Programming",
  topics: ["classes", "inheritance"],
});
for (const subject of EXACT_SUBJECTS) assert.ok(prompt.includes(subject), `classification prompt contains ${subject}`);
for (const level of COURSE_LEVELS) assert.ok(prompt.includes(level), `classification prompt contains ${level}`);
assert.ok(prompt.includes('{"subject":"...","level":"..."}'), "classification prompt locks the response shape");

assert.deepEqual(
  validateCourseCategoryResponse({ subject: "Computer Science", level: "Intermediate" }),
  { subject: "Computer Science", level: "Intermediate" },
  "valid response survives strict validation",
);
assert.equal(validateCourseCategoryResponse({ subject: "Software Engineering", level: "Intermediate" }), null, "free-text subject is rejected");
assert.equal(validateCourseCategoryResponse({ subject: "Math", level: "200-level" }), null, "free-text level is rejected");
assert.equal(validateCourseCategoryResponse({ subject: "Math" }), null, "partial response is rejected");

const base: Course = {
  id: "course-1",
  code: "MATH 240",
  name: "Discrete Mathematics",
  term: "Fall 2026",
  color: "#123456",
  priority: "normal",
  weeklyStudyHours: 4,
  createdAt: 1,
  updatedAt: 1,
};
const manual: Course = {
  ...base,
  category: { subject: "Math", level: "Intermediate" },
  categorySource: "manual",
};
assert.strictEqual(
  applyAutomaticCourseCategory(manual, { subject: "Computer Science", level: "Advanced" }),
  manual,
  "a later auto-classification cannot clobber a manual override",
);

const automatic = applyAutomaticCourseCategory(base, { subject: "Math", level: "Intermediate" });
assert.deepEqual(automatic.category, { subject: "Math", level: "Intermediate" }, "automatic classification applies to an unclassified course");
assert.equal(automatic.categorySource, "ai", "automatic source is recorded");
const cohortKey = courseCategoryKey(automatic.category)!;
assert.equal(courseBelongsToCohort(automatic, cohortKey), true, "classified course joins its normalized cohort");
assert.equal(courseBelongsToCohort(base, cohortKey), false, "unclassified course is excluded instead of joining an unknown bucket");
assert.equal(courseCategoryKey(undefined), null, "unclassified courses have no cohort key");

console.log("course category self-test passed");
