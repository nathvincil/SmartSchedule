import type { Course, CourseItem, Flashcard, SchedEvent } from "./types";
import { usefulFlashcards } from "./flashcards";

const GENERIC_CLASS_TITLE = /^(?:class|lecture|lesson|course|lab|tutorial|seminar|workshop)(?:\s*\d+|\s+(?:section|meeting)\s*\w+)?$/i;
const ADMIN_TOPIC = /\b(?:office hours?|attendance|grading|instructor|professor|course policy|academic integrity|textbook|required materials?|room number|registration)\b/i;

export interface CompletedLessonPrompt {
  event: SchedEvent;
  course: Course;
  lessonKey: string;
  topics: string[];
  savedCards: Flashcard[];
  existingCards: Flashcard[];
}

function cleanTopics(topics: Array<string | undefined>): string[] {
  return [...new Set(topics.map((topic) => (topic || "").trim()).filter((topic) => (
    topic.length >= 3 && topic.length <= 120 && !GENERIC_CLASS_TITLE.test(topic) && !ADMIN_TOPIC.test(topic)
  )))].slice(0, 6);
}

export function completedLessonPrompts(input: {
  events: readonly SchedEvent[];
  courses: readonly Course[];
  courseItems: readonly CourseItem[];
  flashcards: readonly Flashcard[];
  date: string;
  time: string;
  nowMs?: number;
}): CompletedLessonPrompt[] {
  const coursesById = new Map(input.courses.map((course) => [course.id, course]));
  const itemsById = new Map(input.courseItems.map((item) => [item.id, item]));
  return input.events
    .filter((event) => event.date === input.date
      && !!event.courseId
      && !!coursesById.get(event.courseId)
      && !event.cancelled
      && !event.allDay
      && !event.reminder
      && event.courseComponent !== "exam"
      && (!!event.done || !!event.end && event.end <= input.time))
    .map((event) => {
      const course = coursesById.get(event.courseId!)!;
      const item = event.courseItemId ? itemsById.get(event.courseItemId) : undefined;
      const topics = cleanTopics([
        ...(item?.topics || []),
        item && ["topic", "lecture", "lab", "reading"].includes(item.type) ? item.title : undefined,
        ...((item?.notes || event.notes) ? [(item?.notes || event.notes)!.slice(0, 120)] : []),
        event.title,
      ]);
      const lessonKey = `${event.id}:${event.date}`;
      const existingCards = usefulFlashcards(input.flashcards.filter((card) => card.courseId === course.id && card.generationContext?.lessonKey === lessonKey));
      const asOf = input.nowMs ?? new Date(`${input.date}T${input.time}:00`).getTime();
      const savedCards = existingCards.filter((card) => !card.dueAt || card.dueAt <= asOf);
      return { event, course, lessonKey, topics, savedCards, existingCards };
    })
    .sort((left, right) => left.event.start.localeCompare(right.event.start));
}

export function dailyStudySamplerCards(cards: readonly Flashcard[], _date: string, maxCardsPerCourse = 3, asOf = Date.now(), maxTotal = 12): Flashcard[] {
  const due = usefulFlashcards(cards.filter((card) => !card.dueAt || card.dueAt <= asOf));
  const byCourse = new Map<string, Flashcard[]>();
  for (const card of due) {
    const group = byCourse.get(card.courseId) || [];
    group.push(card);
    byCourse.set(card.courseId, group);
  }
  const queues = [...byCourse.values()].map((group) => group
    .sort((left, right) => (left.dueAt || left.createdAt) - (right.dueAt || right.createdAt)
      || (left.mastery || 0) - (right.mastery || 0)
      || left.id.localeCompare(right.id))
    .slice(0, maxCardsPerCourse));
  const mixed: Flashcard[] = [];
  for (let index = 0; index < maxCardsPerCourse && mixed.length < maxTotal; index += 1) {
    for (const queue of queues) {
      if (queue[index]) mixed.push(queue[index]);
      if (mixed.length >= maxTotal) break;
    }
  }
  return mixed;
}

/** Free gets one small sampler per course at the end of a class day. Several
 * same-day meetings/topics share one request and one saved daily set. */
export function freeDailyLessonPrompts(lessons: readonly CompletedLessonPrompt[], cards: readonly Flashcard[], date: string, asOf = Date.now()): CompletedLessonPrompt[] {
  const byCourse = new Map<string, CompletedLessonPrompt[]>();
  for (const lesson of lessons) {
    const group = byCourse.get(lesson.course.id) || [];
    group.push(lesson);
    byCourse.set(lesson.course.id, group);
  }
  return [...byCourse.values()].map((group) => {
    const first = group[0];
    const lessonKey = `free-sample:${first.course.id}:${date}`;
    const topics = [...new Set(group.flatMap((lesson) => lesson.topics))].slice(0, 6);
    const existingCards = usefulFlashcards(cards.filter((card) => card.courseId === first.course.id && card.generationContext?.lessonKey === lessonKey));
    const savedCards = existingCards.filter((card) => !card.dueAt || card.dueAt <= asOf);
    return {
      ...first,
      event: { ...first.event, id: lessonKey, title: "Today's class sampler" },
      lessonKey,
      topics,
      savedCards,
      existingCards,
    };
  });
}
