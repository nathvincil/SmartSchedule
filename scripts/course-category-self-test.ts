import assert from "node:assert/strict";
import type { Course } from "../src/lib/types";
import {
  applyAutomaticCourseCategory,
  COURSE_LEVELS,
  COURSE_SUBJECTS,
  COURSE_TAXONOMY,
  courseBelongsToCohort,
  courseCategoryConflictsWithIdentity,
  courseCategoryKey,
  leaderboardCategoryKeyForCourse,
  leaderboardCategoryForCourse,
  courseClassificationPrompt,
  courseIdentitySubjectHint,
  courseExerciseProfile,
  defaultCourseTaxonomy,
  hasCompleteCourseTaxonomy,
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
  name: "Special Topics",
  topics: ["classes", "inheritance"],
  syllabusText: "Students implement object-oriented programs using classes, inheritance, polymorphism, and unit tests.",
  materialTitles: ["syllabus: Fall course outline"],
});
for (const subject of EXACT_SUBJECTS) assert.ok(prompt.includes(subject), `classification prompt contains ${subject}`);
for (const level of COURSE_LEVELS) assert.ok(prompt.includes(level), `classification prompt contains ${level}`);
assert.ok(prompt.includes('{"subject":"...","subcategory":"...","specialization":"...","level":"...","evidenceSource":"..."}'), "classification prompt locks the hierarchical response shape");
assert.match(prompt, /Evidence priority is strict: syllabus instructional topics/, "syllabus content is authoritative over ambiguous identity");
assert.match(prompt, /Programming & Software \[Programming Fundamentals; Object-Oriented Programming/, "the prompt contains valid parent-child taxonomy paths");

for (const subject of COURSE_SUBJECTS) {
  assert.ok(COURSE_TAXONOMY[subject].length > 0, `${subject} has at least one subcategory`);
  for (const branch of COURSE_TAXONOMY[subject]) {
    assert.ok(branch.specializations.length > 0, `${subject} > ${branch.name} has at least one specialization`);
    for (const specialization of branch.specializations) {
      assert.equal(courseExerciseProfile(subject, branch.name, specialization), branch.exerciseProfile, `${subject} > ${branch.name} > ${specialization} resolves an exercise profile`);
    }
  }
}

assert.deepEqual(
  validateCourseCategoryResponse({ subject: "Computer Science", level: "Intermediate" }),
  { subject: "Computer Science", level: "Intermediate" },
  "valid response survives strict validation",
);
const hierarchical = validateCourseCategoryResponse({
  subject: "Computer Science",
  subcategory: "Programming & Software",
  specialization: "Object-Oriented Programming",
  level: "Intermediate",
  exerciseProfile: "humanities", // ignored; the validated taxonomy owns this value
  evidenceSource: "syllabus",
});
assert.deepEqual(hierarchical, {
  subject: "Computer Science",
  subcategory: "Programming & Software",
  specialization: "Object-Oriented Programming",
  level: "Intermediate",
  exerciseProfile: "computing",
  evidenceSource: "syllabus",
}, "a valid hierarchy derives its trusted exercise profile");
assert.equal(hasCompleteCourseTaxonomy(hierarchical || undefined), true, "fully classified courses are migration-complete");
const migrated = defaultCourseTaxonomy("Computer Science", "Intermediate");
assert.equal(hasCompleteCourseTaxonomy(migrated || undefined), true, "legacy subject+level records receive a complete general taxonomy path");
assert.equal(migrated?.exerciseProfile, "computing", "legacy migration derives a trusted exercise profile");
assert.equal(defaultCourseTaxonomy("Made Up", "Intermediate"), null, "legacy migration rejects unknown subjects");
assert.equal(validateCourseCategoryResponse({ subject: "Computer Science", subcategory: "Core Chemistry", specialization: "Organic Chemistry", level: "Intermediate" }), null, "cross-subject hierarchy combinations are rejected");
assert.equal(validateCourseCategoryResponse({ subject: "Math", subcategory: "Applied Mathematics", specialization: "Made Up", level: "Intermediate" }), null, "free-form specializations are rejected");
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
assert.equal(courseIdentitySubjectHint({ code: "ENGR 301", name: "Engineering Mechanics" }), "Engineering", "strong engineering identity is recognised");
assert.equal(courseIdentitySubjectHint({ code: "BIOL 201", name: "Cell Biology" }), "Biology", "strong biology identity is recognised");
assert.equal(courseCategoryConflictsWithIdentity({ code: "ENGR 301", name: "Engineering Mechanics" }, { subject: "Biology", level: "Advanced" }), true, "contradictory AI category is flagged for repair");
assert.equal(courseCategoryConflictsWithIdentity({ code: "ENGR 301", name: "Engineering Mechanics" }, { subject: "Engineering", level: "Advanced" }), false, "matching category is not flagged");
const staleEngineering = { ...base, code: "ENGR 301", name: "Engineering Mechanics", category: { subject: "Biology", level: "Advanced" }, categorySource: "ai" as const };
assert.equal(leaderboardCategoryForCourse(staleEngineering)?.subject, "Engineering", "leaderboard cohort overrides a stale contradictory subject");
assert.equal(leaderboardCategoryKeyForCourse(staleEngineering), "Engineering|Advanced", "all leaderboard writes use the identity-correct cohort key");
assert.equal(courseBelongsToCohort(staleEngineering, "Engineering|Advanced"), true, "stale contradictory courses still belong to their identity-correct cohort");
assert.equal(courseBelongsToCohort(staleEngineering, "Biology|Advanced"), false, "stale contradictory courses never belong to the old subject cohort");

console.log("course category self-test passed");
