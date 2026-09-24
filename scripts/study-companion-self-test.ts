import assert from "node:assert/strict";
import { completedLessonPrompts, dailyStudySamplerCards, freeDailyLessonPrompts } from "../src/lib/studyCompanion";
import type { Course, CourseItem, Flashcard, SchedEvent } from "../src/lib/types";

const now = new Date(2026, 8, 24, 16, 0).getTime();
const course: Course = {
  id: "course-1", code: "ENGR 213", name: "Differential Equations", term: "Fall 2026", color: "#fff",
  priority: "normal", weeklyStudyHours: 4, createdAt: 1, updatedAt: 1,
};
const lesson: CourseItem = {
  id: "item-1", courseId: course.id, type: "lecture", title: "Lecture 4", topics: ["Separable differential equations"],
  confidence: 1, status: "approved", createdAt: 1,
};
const event = (id: string, overrides: Partial<SchedEvent> = {}): SchedEvent => ({
  id, title: "Lecture", category: "school", date: "2026-09-24", start: "14:00", end: "15:00", courseId: course.id,
  courseItemId: lesson.id, courseComponent: "lecture", ...overrides,
});
const card = (id: string, dueAt?: number): Flashcard => ({
  id, courseId: course.id, type: "flashcard", prompt: id, answer: "Answer", timesCorrect: 0, timesSeen: 0, createdAt: 1,
  ...(dueAt == null ? {} : { dueAt }),
});

const prompts = completedLessonPrompts({
  events: [
    event("ended"),
    event("future", { start: "17:00", end: "18:00" }),
    event("exam", { courseComponent: "exam" }),
    event("cancelled", { cancelled: true }),
    event("other-day", { date: "2026-09-25" }),
  ],
  courses: [course],
  courseItems: [lesson],
  flashcards: [
    { ...card("saved"), generationContext: { lessonKey: "ended:2026-09-24", lessonDate: "2026-09-24", studyTopics: ["Separable differential equations"], generatedAt: 1 } },
  ],
  date: "2026-09-24",
  time: "16:00",
  nowMs: now,
});
assert.equal(prompts.length, 1, "only a completed, linked class on the selected day gets a prompt");
assert.deepEqual(prompts[0].topics, ["Separable differential equations"], "class topic evidence comes from the linked course item");
assert.equal(prompts[0].savedCards.length, 1, "the lesson card set is recognized for reuse");
const secondLesson = { ...prompts[0], lessonKey: "ended-lab:2026-09-24", topics: ["Linear systems"] };
const dailyFree = freeDailyLessonPrompts([prompts[0], secondLesson], [], "2026-09-24", now);
assert.equal(dailyFree.length, 1, "free samplers consolidate same-day meetings into one course set");
assert.deepEqual(dailyFree[0].topics, ["Separable differential equations", "Linear systems"], "the daily free set covers topics from the day’s classes");
assert.equal(dailyFree[0].lessonKey, "free-sample:course-1:2026-09-24", "free sampler keys are stable per course and local study date");

const sampler = dailyStudySamplerCards([
  card("due-1", now - 2_000), card("due-2", now - 1_000), card("due-3", now), card("due-4", now - 500),
  card("future-card", now + 10_000),
  { ...card("another-course"), courseId: "course-2" },
], "2026-09-24", 3, now);
assert.equal(sampler.length, 4, "daily sampler excludes not-yet-due cards and allows up to three per course");
assert.equal(sampler.filter((entry) => entry.courseId === course.id).length, 3, "daily sampler has a per-course cap");
assert.ok(!sampler.some((entry) => entry.id === "future-card"), "future spaced-review cards stay hidden until due");

console.log("Study companion self-test passed.");
