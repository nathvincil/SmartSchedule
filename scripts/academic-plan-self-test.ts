import assert from "node:assert/strict";
import type { Course, CourseItem, SchedEvent } from "../src/lib/types";
import {
  buildCourseStudyBrief,
  buildGradePressure,
  buildGuidedStudyPlanForDate,
  buildStudyRecommendations,
  buildWorkspaceStudyQueue,
} from "../src/lib/academicPlan";

const TODAY = "2026-08-01";
let checks = 0;

function ok(label: string, condition: unknown) {
  checks++;
  assert.ok(condition, label);
}

function equal<T>(label: string, actual: T, expected: T) {
  checks++;
  assert.deepEqual(actual, expected, `${label}: got ${String(actual)}, expected ${String(expected)}`);
}

function course(patch: Partial<Course> = {}): Course {
  return {
    id: "course-1",
    code: "BIO 201",
    name: "Cell Biology",
    term: "Fall 2026",
    color: "#25c6b8",
    priority: "normal",
    weeklyStudyHours: 5,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function item(patch: Partial<CourseItem> = {}): CourseItem {
  return {
    id: "item-1",
    courseId: "course-1",
    type: "exam",
    title: "Final exam",
    date: "2026-08-10",
    confidence: 1,
    status: "approved",
    createdAt: 1,
    ...patch,
  };
}

function event(patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id: "event-1",
    title: "Existing commitment",
    category: "personal",
    date: "2026-08-09",
    start: "08:00",
    end: "22:00",
    recurrence: "none",
    ...patch,
  };
}

function minutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function overlaps(left: Pick<SchedEvent, "date" | "start" | "end">, right: Pick<SchedEvent, "date" | "start" | "end">) {
  return left.date === right.date && minutes(left.start) < minutes(right.end) && minutes(right.start) < minutes(left.end);
}

// Exact target pressure: 80% on 60% of the grade means 67.5% is needed on the 40% final to finish at 75%.
{
  const pressure = buildGradePressure(
    course({ gradeTarget: "75%" }),
    [
      item({ id: "graded", type: "deadline", weight: "60%", score: "80%" }),
      item({ id: "final", weight: "40%" }),
    ],
  );
  equal("grade pressure needed", pressure.needed, 67.5);
  equal("grade pressure remaining weight", pressure.remainingWeight, 40);
  equal("grade pressure level", pressure.level, "steady");
  ok("grade pressure is readable", pressure.headline.includes("67.5%"));
  ok("sole remaining final is named", pressure.headline.includes("Final exam"));
  ok("target is named", pressure.headline.includes("75%"));
}

// An impossible target must be explicit rather than returning a reassuring average.
{
  const pressure = buildGradePressure(
    course({ gradeTarget: "95%" }),
    [
      item({ id: "graded", weight: "80%", score: "50%" }),
      item({ id: "final", weight: "20%" }),
    ],
  );
  equal("impossible target level", pressure.level, "critical");
  ok("impossible target copy", pressure.headline.includes("not reachable"));
}

// Non-standard syllabus caps must drive the study-pressure summary too. The flat rows
// total 105%, but the capped grading contract is an effective 100%.
{
  const pressure = buildGradePressure(
    course({
      gradeTarget: "88%",
      gradingContract: {
        components: [
          { key: "project", label: "Project", weight: 15 },
          { key: "weekly_quizzes", label: "Weekly quizzes", weight: 10 },
          { key: "final_exam", label: "Final exam", weight: 80 },
        ],
        caps: [{ keys: ["project", "weekly_quizzes"], cap: 20 }],
      },
    }),
    [
      item({ id: "project", title: "Project", type: "deadline", weight: "15%" }),
      item({ id: "quizzes", title: "Weekly quizzes", type: "quiz", weight: "10%" }),
      item({ id: "final", title: "Final exam", weight: "80%" }),
    ],
  );
  equal("capped grade pressure effective total", pressure.remainingWeight, 100);
  ok("capped grade pressure omits false 105 warning", !pressure.detail.includes("105%"));
  ok("capped grade pressure omits missing-weight warning", !pressure.detail.includes("add missing weights"));
}

// Weak, high-weight, close work wins over a strong, low-weight, later reading.
{
  const recommendations = buildStudyRecommendations(
    course({ gradeTarget: "85%" }),
    [
      item({
        id: "weak-final",
        title: "Mechanisms final",
        date: "2026-08-05",
        weight: "45%",
        mastery: 25,
        topics: ["Cell signaling", "Gene regulation"],
      }),
      item({
        id: "easy-reading",
        title: "Optional journal reading",
        type: "reading",
        date: "2026-08-20",
        weight: "5%",
        mastery: 90,
        milestone: "Pages 40-55",
      }),
    ],
    TODAY,
  );
  equal("impact ranking count", recommendations.length, 2);
  equal("weak high-impact item ranks first", recommendations[0].courseItemId, "weak-final");
  ok("source topics retained", recommendations[0].topics.includes("Cell signaling"));
  ok("reading milestone retained", recommendations[1].topics.includes("Pages 40-55"));
}

// A dated topic/milestone is first-class study input, not silently ignored.
{
  const recommendations = buildStudyRecommendations(
    course(),
    [item({ id: "topic-1", type: "topic", title: "Metabolism checkpoint", milestone: "Glycolysis through Krebs cycle" })],
    TODAY,
  );
  equal("topic recommendation included", recommendations.length, 1);
  equal("topic milestone used", recommendations[0].topics[0], "Glycolysis through Krebs cycle");
}

// Missing confidence stays visibly unknown and must not be presented as measured weakness.
{
  const [recommendation] = buildStudyRecommendations(
    course(),
    [item({ id: "unknown-confidence", mastery: undefined })],
    TODAY,
  );
  equal("unknown confidence marker", recommendation.masteryKnown, false);
  ok("unknown confidence does not claim weakness", !recommendation.reasons.includes("Needs practice") && !recommendation.reasons.includes("Weak topic"));
}

// Generated blocks must fit genuine free time and never overlap timed commitments.
{
  const blockers = [
    event({ id: "morning", date: "2026-08-09", start: "08:00", end: "18:00" }),
    event({ id: "evening", date: "2026-08-09", start: "18:00", end: "22:00" }),
    event({ id: "work", date: "2026-08-08", start: "08:00", end: "20:30" }),
  ];
  const plan = buildGuidedStudyPlanForDate(
    course(),
    [item({ estimatedMinutes: 180, topics: ["Mitosis"], practicePrompts: ["Draw mitosis from memory."] })],
    blockers,
    TODAY,
  );
  ok("plan found other open time", plan.length > 0);
  ok("no generated block overlaps timed commitments", plan.every((planned) => blockers.every((busy) => !overlaps(planned as SchedEvent, busy))));
}

// Future occurrences of recurring commitments must block study placement, not just the series anchor.
{
  const recurringClass = event({
    id: "daily-class",
    date: TODAY,
    start: "08:00",
    end: "21:00",
    recurrence: "daily",
    recurrenceEnd: "2026-08-09",
  });
  const plan = buildGuidedStudyPlanForDate(
    course(),
    [item({ id: "recurrence-aware", estimatedMinutes: 120, topics: ["Cell cycles"] })],
    [recurringClass],
    TODAY,
  );
  ok("recurrence-aware plan exists", plan.length > 0);
  ok("future recurring classes block their time", plan.every((planned) => minutes(planned.start) >= 21 * 60));
}

// All-day labels and reminder nudges are context, not 24-hour blockers.
{
  const contextOnly = [
    event({ id: "holiday", date: TODAY, allDay: true, start: "00:00", end: "23:59" }),
    event({ id: "nudge", date: TODAY, reminder: true, start: "17:00", end: "17:05" }),
  ];
  const plan = buildGuidedStudyPlanForDate(
    course(),
    [item({ id: "today-exam", date: TODAY, estimatedMinutes: 60, topics: ["Rapid recall"] })],
    contextOnly,
    TODAY,
  );
  equal("due-today session scheduled around context-only items", plan.length, 1);
  equal("due-today session stays timed", Boolean(plan[0].allDay || plan[0].reminder), false);
}

// Existing linked study sessions count toward effort, preventing duplicate generation.
{
  const studyItem = item({ id: "dedupe-item", estimatedMinutes: 120, topics: ["Cell division"] });
  const withoutExisting = buildGuidedStudyPlanForDate(course(), [studyItem], [], TODAY);
  const existingStudy = event({
    id: "existing-study",
    title: "BIO 201: Cell division",
    date: "2026-08-08",
    start: "18:00",
    end: "19:00",
    category: "school",
    courseId: "course-1",
    courseItemId: "dedupe-item",
    tags: ["study", "guided"],
  });
  const withExisting = buildGuidedStudyPlanForDate(course(), [studyItem], [existingStudy], TODAY);
  equal("one existing study block replaces one generated block", withExisting.length, Math.max(0, withoutExisting.length - 1));
}

// Every block is actionable and traceable to the syllabus item.
{
  const plan = buildGuidedStudyPlanForDate(
    course(),
    [item({
      id: "actionable",
      estimatedMinutes: 60,
      topics: ["Membrane transport"],
      practicePrompts: ["Compare active and passive transport with one example each."],
      sourceId: "syllabus-1",
    })],
    [],
    TODAY,
  );
  const block = plan[0];
  ok("actionable plan exists", Boolean(block));
  equal("block course link", block.courseId, "course-1");
  equal("block item link", block.courseItemId, "actionable");
  equal("block source link", block.sourceId, "syllabus-1");
  equal("block task count", block.tasks?.length, 3);
  ok("block includes source-backed practice", block.tasks?.some((task) => task.text.includes("active and passive transport")));
  ok("block has study tags", block.tags?.includes("study"));
  ok("block has advance reminder", block.reminderLeadMinutes === 30);
  ok("block explains why it was scheduled", block.notes?.includes("Why now:"));
}

// Workspace queue compares courses coherently instead of ranking only inside each course.
{
  const queue = buildWorkspaceStudyQueue(
    [
      course({ id: "course-1", code: "BIO 201" }),
      course({ id: "course-2", code: "ART 100", priority: "low" }),
    ],
    [
      item({ id: "bio-final", courseId: "course-1", date: "2026-08-03", weight: "50%", mastery: 20 }),
      item({ id: "art-reading", courseId: "course-2", type: "reading", date: "2026-08-20", weight: "5%", mastery: 90 }),
    ],
    TODAY,
  );
  equal("cross-course queue first item", queue[0].courseItemId, "bio-final");
}

// The combined brief must keep pressure and priority generated from the same records.
{
  const brief = buildCourseStudyBrief(
    course({ gradeTarget: "80%" }),
    [
      item({ id: "midterm", type: "exam", date: "2026-08-04", weight: "40%", mastery: 35 }),
      item({ id: "homework", type: "deadline", date: "2026-08-12", weight: "10%", score: "90%" }),
    ],
    TODAY,
  );
  ok("brief contains grade pressure", brief.pressure.target === 80);
  equal("brief top priority", brief.recommendations[0].courseItemId, "midterm");
}

// Dismissed extraction noise must not influence grade pressure or study guidance.
{
  const pressure = buildGradePressure(
    course({ gradeTarget: "80%" }),
    [
      item({ id: "real-midterm", weight: "20%", score: "80%", status: "approved" }),
      item({ id: "dismissed-final", weight: "80%", status: "dismissed" }),
    ],
  );
  equal("dismissed weights are excluded from pressure", pressure.remainingWeight, 0);
  equal("recorded target is secured without dismissed noise", pressure.level, "secured");
}

console.log(`academic plan self-test passed (${checks} checks)`);
