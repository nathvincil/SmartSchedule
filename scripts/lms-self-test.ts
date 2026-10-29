import assert from "node:assert/strict";
import {
  LMS_PROVIDERS,
  LMS_INSTITUTION_TARGETS,
  buildLmsMergePlan,
  isLmsProvider,
  normalizeLmsBaseUrl,
  normalizeLmsConnections,
  normalizeLmsSyncPayload,
} from "../src/lib/lms";

assert.equal(LMS_PROVIDERS.length, 5);
assert.equal(isLmsProvider("canvas"), true);
assert.equal(LMS_INSTITUTION_TARGETS.find((target) => target.id === "utoronto")?.provider, "canvas");
assert.equal(LMS_INSTITUTION_TARGETS.find((target) => target.id === "waterloo")?.provider, "brightspace");
assert.equal(LMS_INSTITUTION_TARGETS.find((target) => target.id === "ualberta")?.provider, "canvas");
assert.equal(LMS_INSTITUTION_TARGETS.find((target) => target.id === "york")?.provider, "moodle");
assert.equal(LMS_INSTITUTION_TARGETS.find((target) => target.id === "mit")?.baseUrl, "https://canvas.mit.edu");
assert.equal(isLmsProvider("blackboard"), true);
assert.equal(normalizeLmsBaseUrl("studium.umontreal.ca/"), "https://studium.umontreal.ca");
assert.equal(normalizeLmsBaseUrl("http://school.instructure.com"), "");
assert.equal(normalizeLmsBaseUrl("javascript:alert(1)"), "");

const connections = normalizeLmsConnections([
  {
    id: "canvas-1",
    provider: "canvas",
    baseUrl: "https://school.instructure.com/",
    label: "Fall Canvas",
    status: "connected",
    createdAt: 10,
    updatedAt: 12,
    importedCourseIds: ["math", "math", 9],
    accessToken: "must-not-survive",
  },
  {
    id: "canvas-1",
    provider: "canvas",
    baseUrl: "https://school.instructure.com",
    label: "Updated Canvas",
    status: "needs_setup",
    createdAt: 10,
    updatedAt: 14,
    importedCourseIds: ["math", "eng"],
  },
]);

assert.equal(connections.length, 1);
assert.equal(connections[0].label, "Updated Canvas");
assert.deepEqual(connections[0].importedCourseIds, ["math", "eng"]);
assert.equal("accessToken" in connections[0], false);

const connection = { id: "canvas-1", provider: "canvas" as const };
const normalized = normalizeLmsSyncPayload({
  courses: [{
    id: "course-1",
    name: "MATH 204 - Calculus II",
    term: "Fall 2026",
    assignments: [{ id: "a-1", name: "Problem Set 1", dueDate: "2026-09-10", pointsPossible: 20, score: { earned: 18, possible: 20 } }],
    assessments: [{ id: "e-1", name: "Mid-term Exam", dueAt: "2026-10-20T13:00:00-04:00", weight: 25 }],
  }],
  grades: [{ courseId: "course-1", id: "g-1", name: "Participation", score: "95%", weight: "10%" }],
}, connection);

assert.equal(normalized.courses[0].code, "MATH 204");
assert.equal(normalized.courses[0].name, "Calculus II");
assert.deepEqual(normalized.courses[0].items.map((item) => item.type), ["deadline", "exam", "grading"]);
assert.equal(normalized.courses[0].items[0].score, "18/20");
assert.equal(normalized.courses[0].items[1].weight, "25%");

// Brightspace Valence grade values use PascalCase and nest the actual result in
// GradeValue. Keep point ratios intact; never guess an unqualified number is a %.
const brightspace = normalizeLmsSyncPayload({
  Courses: [{
    Id: "bs-course-1",
    Name: "BIO 110 - Biology",
    GradeValues: [
      { GradeObjectIdentifier: "quiz-1", GradeObjectName: "Chapter Quiz", Weight: 20, GradeValue: { PointsNumerator: 18, PointsDenominator: 20, DisplayedGrade: "90%" } },
      { GradeObjectIdentifier: "exam-1", GradeObjectName: "Midterm Exam", Weight: 30, GradeValue: { PointsNumerator: null, PointsDenominator: null, DisplayedGrade: null } },
      { GradeObjectIdentifier: "assignment-1", GradeObjectName: "Lab Report", Weight: 10, GradeValue: { PointsNumerator: 8 } },
    ],
  }],
}, { id: "brightspace-1", provider: "brightspace" });
assert.equal(brightspace.courses[0].name, "Biology");
assert.equal(brightspace.courses[0].items[0].externalId, "quiz-1");
assert.equal(brightspace.courses[0].items[0].score, "18/20");
assert.equal(brightspace.courses[0].items[0].weight, "20%");
assert.equal(brightspace.courses[0].items[1].score, undefined, "ungraded Brightspace work must not count as zero or a grade");
assert.equal(brightspace.courses[0].items[2].score, undefined, "a points numerator without denominator must not be guessed to be a percent");

const explicitPoints = normalizeLmsSyncPayload({
  courses: [{ id: "c2", name: "CHEM 101", grades: [{ id: "g2", name: "Lab", score: 18, maxScore: 20 }] }],
}, { id: "canvas-1", provider: "canvas" });
assert.equal(explicitPoints.courses[0].items[0].score, "18/20");

const plans = buildLmsMergePlan(normalized.courses, [{
  id: "manual-1",
  code: "MATH 204",
  name: "Calculus II",
  term: "Fall 2026",
  color: "#fff",
  priority: "normal",
  weeklyStudyHours: 3,
  createdAt: 1,
  updatedAt: 1,
}], connection);
assert.equal(plans[0].confidence, "exact");
assert.equal(plans[0].suggestedCourseId, "manual-1");

console.log("lms self-test passed");
