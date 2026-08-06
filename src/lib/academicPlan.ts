import dayjs from "dayjs";
import { contractTotalWeight, courseGradeWithContract, neededForTargetWithContract, parseScorePercent, parseWeightPercent, pointsForPercent } from "./grades";
export { parseWeightPercent } from "./grades";
import type { Course, CourseItem, EventPriority, SchedEvent } from "./types";
import { expandEvents, toMin } from "./date";

const STUDY_ITEM_TYPES = new Set<CourseItem["type"]>(["deadline", "exam", "quiz", "reading", "topic"]);
const DAY_START = 8 * 60;
const DAY_END = 22 * 60;
const MIN_SLOT = 25;
const MAX_PLAN_EVENTS = 12;

export function computeCourseGPA(courses: readonly Course[], items: readonly CourseItem[]): { gpa: number | null; avgGrade: number | null } {
  const graded = courses.flatMap((course) => {
    const ownItems = items.filter((item) => item.courseId === course.id && item.status !== "dismissed");
    const grade = courseGradeWithContract(ownItems, course.gradingContract);
    if (grade.percent == null) return [];
    const credits = course.credits != null && course.credits > 0 ? course.credits : 1;
    return [{ percent: grade.percent, points: pointsForPercent(grade.percent), credits }];
  });
  const totalCredits = graded.reduce((sum, row) => sum + row.credits, 0);
  if (!totalCredits) return { gpa: null, avgGrade: null };
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    gpa: round(graded.reduce((sum, row) => sum + row.points * row.credits, 0) / totalCredits),
    avgGrade: round(graded.reduce((sum, row) => sum + row.percent * row.credits, 0) / totalCredits),
  };
}

export interface GradePressure {
  target: number | null;
  needed: number | null;
  remainingWeight: number;
  level: "unknown" | "steady" | "attention" | "high" | "critical" | "secured";
  headline: string;
  detail: string;
}

export interface StudyRecommendation {
  courseId: string;
  courseItemId: string;
  courseLabel: string;
  title: string;
  dueDate: string;
  type: CourseItem["type"];
  score: number;
  daysLeft: number;
  gradeWeight: number;
  mastery: number;
  masteryKnown: boolean;
  estimatedMinutes: number;
  topics: string[];
  reasons: string[];
  practicePrompts: string[];
}

export interface CourseStudyBrief {
  pressure: GradePressure;
  recommendations: StudyRecommendation[];
}

type BusyEvent = Pick<SchedEvent, "date" | "start" | "end" | "cancelled" | "allDay" | "reminder">;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function courseName(course: Course) {
  return course.code || course.name;
}

function targetPercent(course: Course): number | null {
  return parseScorePercent(course.gradeTarget) ?? null;
}

export function buildGradePressure(course: Course, items: CourseItem[]): GradePressure {
  items = items.filter((item) => item.status !== "dismissed");
  const target = targetPercent(course);
  const targetLabel = course.gradeTarget?.trim() || (target == null ? "" : `${round(target)}%`);
  if (target == null) {
    return {
      target: null,
      needed: null,
      remainingWeight: 0,
      level: "unknown",
      headline: "Choose a target grade",
      detail: "Add assessment weights and scores to see the result needed on remaining work.",
    };
  }

  const result = neededForTargetWithContract(items, course.gradingContract, target);
  const weightedItems = items.filter((item) => parseWeightPercent(item.weight) != null);
  const totalWeight = course.gradingContract
    ? contractTotalWeight(course.gradingContract)
    : weightedItems.reduce((sum, item) => sum + (parseWeightPercent(item.weight) || 0), 0);
  const remainingItems = weightedItems.filter((item) => parseScorePercent(item.score) == null);
  const weightNotice = totalWeight >= 98 && totalWeight <= 102
    ? ""
    : ` Defined weights currently total ${round(totalWeight)}%, so add missing weights for a final-grade estimate.`;
  if (!result) {
    return {
      target,
      needed: null,
      remainingWeight: 0,
      level: "unknown",
      headline: `Target ${round(target)}%`,
      detail: "Add the syllabus grading weights to calculate pressure accurately.",
    };
  }
  if (result.alreadySecured) {
    return {
      target,
      needed: 0,
      remainingWeight: result.remainingWeight,
      level: "secured",
      headline: "Target is already secured",
      detail: `Your recorded work already protects a ${targetLabel} finish.${weightNotice}`,
    };
  }

  const needed = result.needed;
  const level: GradePressure["level"] = !result.achievable || needed > 100
    ? "critical"
    : needed >= 85
      ? "high"
      : needed >= 70
        ? "attention"
        : "steady";
  return {
    target,
    needed,
    remainingWeight: result.remainingWeight,
    level,
    headline: result.achievable
      ? remainingItems.length === 1
        ? `Likely need ${round(needed)}% on ${remainingItems[0].title} to reach ${targetLabel}`
        : `Likely need a ${round(needed)}% average on remaining work to reach ${targetLabel}`
      : `${targetLabel} is not reachable from recorded weights`,
    detail: `${round(result.remainingWeight)}% of the defined course weight is still ungraded. Update scores as results arrive.${weightNotice}`,
  };
}

function normalizedTopics(item: CourseItem): string[] {
  const explicit = (item.topics || []).map((topic) => topic.trim()).filter(Boolean);
  if (explicit.length) return [...new Set(explicit)].slice(0, 6);
  const milestone = item.milestone?.trim();
  if (milestone) return [milestone];
  return [item.title.trim()].filter(Boolean);
}

function defaultPracticePrompts(item: CourseItem, topics: string[]): string[] {
  const explicit = (item.practicePrompts || []).map((prompt) => prompt.trim()).filter(Boolean);
  if (explicit.length) return [...new Set(explicit)].slice(0, 5);
  const topic = topics[0] || item.title;
  if (item.type === "reading") {
    return [
      `Summarize ${topic} from memory in five sentences.`,
      `Write three questions the reading should let you answer.`,
    ];
  }
  if (item.type === "deadline") {
    return [
      `List the deliverables and finish the riskiest unfinished part of ${item.title}.`,
      `Check ${item.title} against its rubric without looking at your notes first.`,
    ];
  }
  return [
    `Explain ${topic} without notes, then check what you missed.`,
    `Complete one representative ${topic} problem under a short time limit.`,
  ];
}

function baseEffort(item: CourseItem, weight: number, mastery: number) {
  if (item.estimatedMinutes && item.estimatedMinutes > 0) return clamp(Math.round(item.estimatedMinutes), 25, 900);
  const base = item.type === "exam" ? 240 : item.type === "deadline" ? 150 : item.type === "quiz" ? 90 : 60;
  const weightBoost = Math.min(180, weight * 4);
  const weaknessBoost = Math.min(180, (100 - mastery) * 2);
  return clamp(Math.round(base + weightBoost + weaknessBoost), 45, 600);
}

export function buildStudyRecommendations(
  course: Course,
  items: CourseItem[],
  todayISO: string,
): StudyRecommendation[] {
  const today = dayjs(todayISO).startOf("day");
  if (!today.isValid()) return [];
  const pressure = buildGradePressure(course, items);
  return items
    .filter((item) => item.status === "approved" && item.date && STUDY_ITEM_TYPES.has(item.type))
    .flatMap((item) => {
      const due = dayjs(item.date).startOf("day");
      if (!due.isValid() || due.isBefore(today)) return [];
      const daysLeft = Math.max(0, due.diff(today, "day"));
      const gradeWeight = parseWeightPercent(item.weight) || 0;
      const masteryKnown = Number.isFinite(item.mastery);
      const mastery = clamp(masteryKnown ? Number(item.mastery) : 55, 0, 100);
      const proximity = daysLeft <= 1 ? 40 : daysLeft <= 3 ? 36 : daysLeft <= 7 ? 30 : daysLeft <= 14 ? 22 : daysLeft <= 30 ? 14 : 7;
      const weightScore = Math.min(25, gradeWeight * 0.65);
      const weaknessScore = (100 - mastery) * 0.22;
      const typeScore = item.type === "exam" ? 10 : item.type === "deadline" ? 8 : item.type === "quiz" ? 7 : 4;
      const gradePressureScore = pressure.level === "critical" ? 8 : pressure.level === "high" ? 6 : pressure.level === "attention" ? 3 : 0;
      const manualPriority = course.priority === "high" ? 5 : course.priority === "low" ? -4 : 0;
      const score = clamp(Math.round(proximity + weightScore + weaknessScore + typeScore + gradePressureScore + manualPriority), 1, 100);
      const topics = normalizedTopics(item);
      const reasons = [
        daysLeft === 0 ? "Due today" : daysLeft === 1 ? "Due tomorrow" : `${daysLeft} days left`,
        gradeWeight > 0 ? `${round(gradeWeight)}% of grade` : "",
        masteryKnown && mastery <= 40 ? "Weak topic" : masteryKnown && mastery <= 65 ? "Needs practice" : "",
        item.type === "reading" ? "Reading milestone" : "",
      ].filter(Boolean);
      return [{
        courseId: course.id,
        courseItemId: item.id,
        courseLabel: courseName(course),
        title: item.title,
        dueDate: item.date!,
        type: item.type,
        score,
        daysLeft,
        gradeWeight,
        mastery,
        masteryKnown,
        estimatedMinutes: baseEffort(item, gradeWeight, mastery),
        topics,
        reasons,
        practicePrompts: defaultPracticePrompts(item, topics),
      }];
    })
    .sort((a, b) => b.score - a.score || a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
}

export function buildCourseStudyBrief(
  course: Course,
  items: CourseItem[],
  todayISO: string,
): CourseStudyBrief {
  return {
    pressure: buildGradePressure(course, items),
    recommendations: buildStudyRecommendations(course, items, todayISO),
  };
}

export function buildWorkspaceStudyQueue(
  courses: Course[],
  items: CourseItem[],
  todayISO: string,
): StudyRecommendation[] {
  return courses
    .flatMap((course) => buildStudyRecommendations(course, items.filter((item) => item.courseId === course.id), todayISO))
    .sort((a, b) => b.score - a.score || a.dueDate.localeCompare(b.dueDate))
    .slice(0, 12);
}

function formatTime(total: number) {
  const safe = clamp(Math.round(total), 0, 1439);
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function openSlots(date: string, existingEvents: SchedEvent[], plannedEvents: BusyEvent[], requestedMinutes: number) {
  const day = dayjs(date);
  const existingOccurrences = day.isValid()
    ? expandEvents(existingEvents, day.startOf("day"), day.endOf("day"))
    : [];
  const busy = [...existingOccurrences, ...plannedEvents.filter((event) => event.date === date)]
    .filter((event) => !event.cancelled && !event.allDay && !event.reminder)
    .map((event) => ({ start: clamp(toMin(event.start), DAY_START, DAY_END), end: clamp(toMin(event.end), DAY_START, DAY_END) }))
    .filter((event) => event.end > event.start)
    .sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of busy) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end, interval.end);
    else merged.push({ ...interval });
  }

  const free: Array<{ start: number; end: number; minutes: number }> = [];
  let cursor = DAY_START;
  for (const interval of merged) {
    if (interval.start - cursor >= MIN_SLOT) {
      const minutes = Math.min(requestedMinutes, interval.start - cursor);
      free.push({ start: cursor, end: cursor + minutes, minutes });
    }
    cursor = Math.max(cursor, interval.end);
  }
  if (DAY_END - cursor >= MIN_SLOT) {
    const minutes = Math.min(requestedMinutes, DAY_END - cursor);
    free.push({ start: cursor, end: cursor + minutes, minutes });
  }
  return free.sort((a, b) => {
    const aEvening = a.start >= 17 * 60 ? 0 : 1;
    const bEvening = b.start >= 17 * 60 ? 0 : 1;
    return aEvening - bEvening || b.minutes - a.minutes || a.start - b.start;
  });
}

function priorityFor(score: number): EventPriority {
  return score >= 74 ? "urgent" : score >= 48 ? "important" : "normal";
}

function candidateDates(todayISO: string, dueDate: string) {
  const today = dayjs(todayISO).startOf("day");
  const due = dayjs(dueDate).startOf("day");
  if (!today.isValid() || !due.isValid() || due.isBefore(today)) return [];
  const last = due.subtract(1, "day");
  const dates: string[] = [];
  const maxDays = Math.min(21, Math.max(1, last.diff(today, "day") + 1));
  const windowStart = last.subtract(maxDays - 1, "day").isAfter(today) ? last.subtract(maxDays - 1, "day") : today;
  for (let day = windowStart; !day.isAfter(last); day = day.add(1, "day")) dates.push(day.format("YYYY-MM-DD"));
  return dates;
}

function stableTaskId(itemId: string, session: number, task: number) {
  return `study-${itemId}-${session}-${task}`;
}

export function buildGuidedStudyPlanForDate(
  course: Course,
  items: CourseItem[],
  existingEvents: SchedEvent[],
  todayISO: string,
): Omit<SchedEvent, "id">[] {
  const recommendations = buildStudyRecommendations(course, items, todayISO);
  const planned: Omit<SchedEvent, "id">[] = [];
  const plannedBusy: BusyEvent[] = [];
  const weeklyMinutes = Math.max(120, Math.round((course.weeklyStudyHours || 3) * 60));

  for (const recommendation of recommendations) {
    if (planned.length >= MAX_PLAN_EVENTS) break;
    const existingForItem = existingEvents.filter((event) =>
      event.courseItemId === recommendation.courseItemId
      && !event.cancelled
      && (event.tags?.includes("study") || /\bstudy|review|practice\b/i.test(event.title)));
    const desiredSessionMinutes = recommendation.type === "exam" ? 60 : recommendation.type === "reading" ? 45 : 50;
    const effortCount = clamp(Math.ceil(recommendation.estimatedMinutes / desiredSessionMinutes), 1, 6);
    const weeklyBudgetCount = clamp(Math.ceil(weeklyMinutes / desiredSessionMinutes), 1, 6);
    const desiredCount = recommendation.daysLeft > 7 ? Math.min(effortCount, weeklyBudgetCount) : effortCount;
    let remainingSessions = Math.max(0, desiredCount - existingForItem.length);
    if (!remainingSessions) continue;
    const dates = candidateDates(todayISO, recommendation.dueDate);
    if (!dates.length && recommendation.daysLeft === 0) dates.push(todayISO);
    const usedDates = new Set(existingForItem.map((event) => event.date));

    while (remainingSessions > 0 && dates.length && planned.length < MAX_PLAN_EVENTS) {
      let selected: { date: string; start: number; end: number; minutes: number } | null = null;
      for (const date of dates.slice().reverse()) {
        if (usedDates.has(date) && dates.length > remainingSessions) continue;
        const slots = openSlots(date, existingEvents, plannedBusy, desiredSessionMinutes);
        const slot = slots.find((candidate) => candidate.minutes >= MIN_SLOT);
        if (slot) {
          selected = { date, ...slot };
          break;
        }
      }
      if (!selected) break;
      const topic = recommendation.topics[(desiredCount - remainingSessions) % recommendation.topics.length] || recommendation.title;
      const prompt = recommendation.practicePrompts[(desiredCount - remainingSessions) % recommendation.practicePrompts.length];
      const sessionIndex = desiredCount - remainingSessions;
      const event: Omit<SchedEvent, "id"> = {
        title: `${recommendation.courseLabel}: ${topic}`,
        category: "school",
        date: selected.date,
        start: formatTime(selected.start),
        end: formatTime(selected.end),
        notes: [
          `Guided study for ${recommendation.title}.`,
          `Why now: ${recommendation.reasons.join(" · ")}.`,
          prompt ? `Practice: ${prompt}` : "",
        ].filter(Boolean).join("\n"),
        importLabel: recommendation.courseLabel,
        importCategory: "school",
        courseId: course.id,
        courseItemId: recommendation.courseItemId,
        sourceId: items.find((item) => item.id === recommendation.courseItemId)?.sourceId,
        recurrence: "none",
        reminderLeadMinutes: 30,
        priority: priorityFor(recommendation.score),
        tags: ["study", "guided", recommendation.courseLabel.toLowerCase()],
        tasks: [
          { id: stableTaskId(recommendation.courseItemId, sessionIndex, 0), text: `Recall ${topic} without notes`, done: false },
          { id: stableTaskId(recommendation.courseItemId, sessionIndex, 1), text: prompt || `Practice ${topic}`, done: false },
          { id: stableTaskId(recommendation.courseItemId, sessionIndex, 2), text: "Record one mistake or remaining question", done: false },
        ],
      };
      planned.push(event);
      plannedBusy.push(event);
      usedDates.add(selected.date);
      remainingSessions--;
    }
  }
  return planned;
}
