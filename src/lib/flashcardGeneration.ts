import { ApiError, generateFlashcards } from "./ai";
import { trackAnalyticsEvent } from "./analytics";
import { courseLabel } from "./course";
import { todayISO } from "./date";
import { buildFlashcardReadyNotification, sendSharingNotification } from "./notify";
import { useStore } from "./store";
import { MAX_FLASHCARD_SOURCE_CHARS, normalizeFlashcardCount, type FlashcardFocus } from "./flashcards";
import type { CourseSource, CourseItem } from "./types";
import type { Flashcard } from "./types";

const FLASHCARD_COUNT = 15;
const LESSON_FLASHCARD_COUNT = 3;
const PLUS_LESSON_FLASHCARD_COUNT = 3;
const PRO_LESSON_FLASHCARD_COUNT = 5;
const MAX_FOCUSED_SOURCE_CHARS = 8_000;
const runningByCourse = new Map<string, Promise<void>>();

const STUDY_ITEM_TYPES = new Set<CourseItem["type"]>(["topic", "lecture", "lab", "reading", "exam", "quiz"]);
const ADMIN_TOPIC = /\b(?:prerequisite|office hours?|grading|attendance|instructor|professor|course policy|academic integrity|textbook|required materials?|room|schedule)\b/i;

function sourcePriority(source: CourseSource): number {
  if (source.type === "readingList") return 5;
  if (source.type === "manual") return 4;
  if (source.type === "rubric") return 3;
  if (source.type === "syllabus") return 2;
  return 1;
}

function combinedSourceText(sources: CourseSource[]): string | undefined {
  let remaining = MAX_FLASHCARD_SOURCE_CHARS;
  const sections: string[] = [];
  for (const source of sources
    .filter((candidate) => !!candidate.rawText?.trim())
    .sort((left, right) => sourcePriority(right) - sourcePriority(left) || (right.rawText?.length || 0) - (left.rawText?.length || 0))) {
    if (remaining <= 0) break;
    const heading = `SOURCE: ${source.title || source.type}\n`;
    const body = source.rawText!.trim().slice(0, Math.max(0, remaining - heading.length));
    if (!body) continue;
    const section = `${heading}${body}`;
    sections.push(section);
    remaining -= section.length + 2;
  }
  return sections.length ? sections.join("\n\n") : undefined;
}

/** Keep lesson-sized requests grounded in the few source passages that mention
 * the class topics. Sending the whole syllabus and exercise book for three cards
 * would erase most of the cost benefit of incremental generation. */
function focusedSourceText(sources: CourseSource[], topics: string[]): string | undefined {
  const terms = [...new Set(topics.flatMap((topic) => topic.toLowerCase().match(/[a-z0-9]{3,}/g) || []))]
    .filter((term) => !new Set(["the", "and", "for", "with", "from", "into", "what", "how", "lecture", "class", "today"]).has(term));
  if (!terms.length) return undefined;
  const matches: Array<{ section: string; score: number; length: number }> = [];
  for (const source of sources) {
    if (!source.rawText?.trim()) continue;
    const paragraphs = source.rawText.split(/\n\s*\n|(?<=\.)\s{2,}|\n(?=[A-Z0-9])/).map((part) => part.trim()).filter((part) => part.length >= 50);
    for (const paragraph of paragraphs) {
      const normalized = paragraph.toLowerCase();
      const score = terms.reduce((total, term) => total + (normalized.includes(term) ? 1 : 0), 0);
      if (score) matches.push({ section: `SOURCE: ${source.title || source.type}\n${paragraph}`, score, length: paragraph.length });
    }
  }
  matches.sort((left, right) => right.score - left.score || left.length - right.length);
  let remaining = MAX_FOCUSED_SOURCE_CHARS;
  const selected: string[] = [];
  for (const match of matches) {
    if (remaining <= 0) break;
    const passage = match.section.slice(0, remaining);
    if (passage.length < 50) continue;
    selected.push(passage);
    remaining -= passage.length + 2;
  }
  return selected.length ? selected.join("\n\n") : undefined;
}

function generationInput(courseId: string, focus: FlashcardFocus) {
  const state = useStore.getState();
  const course = state.courses.find((candidate) => candidate.id === courseId);
  if (!course) return null;
  const sources = state.courseSources
    .filter((candidate) => candidate.courseId === courseId && !!candidate.rawText?.trim())
    .sort((left, right) => sourcePriority(right) - sourcePriority(left) || (right.rawText?.length || 0) - (left.rawText?.length || 0));
  const source = sources[0];
  const sourceText = focus.kind === "topics" && focus.topics?.length
    ? focusedSourceText(sources, focus.topics) || (sources.length ? undefined : combinedSourceText(sources))
    : combinedSourceText(sources);
  const allTopics = [...new Set(state.courseItems
    .filter((item) => item.courseId === courseId && item.status !== "dismissed")
    .flatMap((item) => [
      ...(item.topics || []),
      ...(STUDY_ITEM_TYPES.has(item.type) ? [item.title] : []),
      ...(item.practicePrompts || []),
    ])
    .map((topic) => topic.trim())
    .filter((topic) => !!topic && !ADMIN_TOPIC.test(topic)))];
  const topics = focus.kind === "topics" && focus.topics?.length
    ? [...new Set(focus.topics.map((topic) => topic.trim()).filter(Boolean))]
    : allTopics;
  const assessmentLabels = state.courseItems
    .filter((item) => item.courseId === courseId && item.status !== "dismissed" && ["exam", "quiz", "deadline", "lab"].includes(item.type))
    .map((item) => [item.type, item.title, item.date, ...(item.topics || [])].filter(Boolean).join(": "))
    .filter((label) => !ADMIN_TOPIC.test(label))
    .slice(0, 20);
  if (!sourceText && !topics.length) return null;
  return { course, source, sources, sourceText, topics, assessmentLabels, focus };
}

function retryableFlashcardError(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403 || error.status === 400) return false;
    return error.status === 408 || error.status === 429 || error.status >= 500;
  }
  const message = error instanceof Error ? error.message : String(error || "");
  return /abort|network|fetch|timeout|temporar|unavailable|overload|quality_failed|generation_failed/i.test(message);
}

const retryDelay = (attempt: number) => new Promise((resolve) => setTimeout(resolve, 1200 * attempt));

/** Starts one detached deck request for a course. The request belongs to the app
 * store rather than a mounted screen, so closing the sheet or navigating away does
 * not cancel it or make a second request possible. */
export function startFlashcardGeneration(
  courseId: string,
  focus: FlashcardFocus = { kind: "all", label: "All course material" },
  options: { count?: number; preview?: boolean } = {},
): string | null {
  const alreadyRunning = useStore.getState().flashcardGenerationJobs.find(
    (job) => job.courseId === courseId && job.status === "generating" && !job.dismissed,
  );
  if (alreadyRunning) return alreadyRunning.id;

  const input = generationInput(courseId, focus);
  if (!input) return null;
  const { course, source, sources, sourceText, topics, assessmentLabels } = input;
  const generationTier = useStore.getState().tier;
  const lessonCount = generationTier === "pro" ? PRO_LESSON_FLASHCARD_COUNT : generationTier === "plus" ? PLUS_LESSON_FLASHCARD_COUNT : LESSON_FLASHCARD_COUNT;
  const requestedCount = normalizeFlashcardCount(options.count ?? (focus.lessonKey ? lessonCount : FLASHCARD_COUNT));
  const preview = options.preview ?? !!focus.preview;
  const state = useStore.getState();
  const jobId = state.addFlashcardGenerationJob({
    courseId,
    ...(sourceText && source ? { sourceId: source.id } : {}),
    courseLabel: courseLabel(course),
    requestedCount,
    scope: focus,
    startedAt: Date.now(),
    attempts: 0,
  });

  const task = finishFlashcardGeneration({
    jobId,
    courseId,
    sourceId: sourceText ? source?.id : undefined,
    sourceText,
    topics,
    focus,
    courseName: courseLabel(course),
    courseCode: course.code,
    subject: course.category?.subject,
    subcategory: course.category?.subcategory,
    specialization: course.category?.specialization,
    exerciseProfile: course.category?.exerciseProfile,
    level: course.category?.level,
    sourceIds: sourceText ? sources.map((candidate) => candidate.id) : [],
    sourceTypes: sourceText ? sources.map((candidate) => candidate.type) : [],
    materialLabels: sourceText ? sources.map((candidate) => `${candidate.type}: ${candidate.title || candidate.fileName || "Course material"}`) : [],
    assessmentLabels,
    requestedCount,
    preview,
  });
  runningByCourse.set(courseId, task);
  void task.finally(() => {
    if (runningByCourse.get(courseId) === task) runningByCourse.delete(courseId);
  });
  return jobId;
}

async function finishFlashcardGeneration(input: {
  jobId: string;
  courseId: string;
  sourceId?: string;
  sourceText?: string;
  topics: string[];
  focus: FlashcardFocus;
  courseName: string;
  courseCode: string;
  subject?: string;
  subcategory?: string;
  specialization?: string;
  exerciseProfile?: import("./types").CourseExerciseProfile;
  level?: string;
  sourceIds: string[];
  sourceTypes: import("./types").CourseSourceType[];
  materialLabels: string[];
  assessmentLabels: string[];
  requestedCount: number;
  preview: boolean;
}) {
  try {
    let generated: Flashcard[] | null = null;
    let lastError: unknown;
    const maxAttempts = input.preview ? 1 : 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      useStore.getState().updateFlashcardGenerationJob(input.jobId, { attempts: attempt, lastError: undefined });
      try {
        generated = await generateFlashcards({
          generationId: input.jobId,
          courseId: input.courseId,
          courseCode: input.courseCode,
          courseName: input.courseName,
          subject: input.subject,
          subcategory: input.subcategory,
          specialization: input.specialization,
          exerciseProfile: input.exerciseProfile,
          level: input.level,
          sourceText: input.sourceText,
          topics: input.topics,
          assessmentLabels: input.assessmentLabels,
          focus: input.focus,
          count: input.requestedCount,
          preview: input.preview,
        }, todayISO());
        break;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : "Generation failed";
        useStore.getState().updateFlashcardGenerationJob(input.jobId, { lastError: message.slice(0, 160) });
        if (attempt >= maxAttempts || !retryableFlashcardError(error)) throw error;
        await retryDelay(attempt);
      }
    }
    if (!generated) throw lastError || new Error("flashcard_generation_empty");
    const state = useStore.getState();
    const job = state.flashcardGenerationJobs.find((candidate) => candidate.id === input.jobId);
    const courseStillExists = state.courses.some((course) => course.id === input.courseId);
    const sourceStillExists = !input.sourceId || state.courseSources.some((source) => source.id === input.sourceId && source.courseId === input.courseId);
    // A deletion is authoritative. Never let a late request repopulate a course
    // or source the student intentionally removed while the request was running.
    if (!job || job.dismissed || job.status !== "generating" || !courseStillExists || !sourceStillExists) {
      if (job?.status === "generating") state.updateFlashcardGenerationJob(input.jobId, { status: "error", dismissed: true });
      return;
    }
    const generatedAt = Date.now();
    const cards: Flashcard[] = generated.map((card) => ({
      ...card,
      courseId: input.courseId,
      ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      generationContext: {
        ...((input.subject && input.level) ? { taxonomy: {
          subject: input.subject,
          ...(input.subcategory ? { subcategory: input.subcategory } : {}),
          ...(input.specialization ? { specialization: input.specialization } : {}),
          ...(input.exerciseProfile ? { exerciseProfile: input.exerciseProfile } : {}),
          level: input.level,
        } } : {}),
        sourceIds: input.sourceIds,
        sourceTypes: input.sourceTypes,
        materialLabels: input.materialLabels,
        assessedSkills: input.topics.slice(0, 40),
        assessmentLabels: input.assessmentLabels,
        ...(input.focus.lessonKey ? { lessonKey: input.focus.lessonKey } : {}),
        ...(input.focus.lessonDate ? { lessonDate: input.focus.lessonDate } : {}),
        ...(input.focus.topics?.length ? { studyTopics: input.focus.topics.slice(0, 10) } : {}),
        generatedAt,
      },
    }));
    state.addFlashcards(cards);
    state.bumpAiAsks();
    state.updateFlashcardGenerationJob(input.jobId, { status: "done", count: cards.length, lastError: undefined });
    trackAnalyticsEvent({
      name: "workspace_flashcards_generated",
      category: "feature",
      feature: "courses",
      screen: "courses",
      meta: {
        count: cards.length,
        grounding: input.sourceText ? "sourceText" : "topics",
        generationFlow: input.focus.lessonKey ? "lesson_review" : "course_library",
        preview: input.preview,
        asyncJob: true,
      },
    });
    if (state.notifPrefs.enabled && typeof document !== "undefined" && document.visibilityState === "hidden") {
      const copy = buildFlashcardReadyNotification(input.courseName, cards.length, state.language, input.jobId);
      void sendSharingNotification(
        "flashcards",
        copy.title,
        copy.body,
        `flashcards:${input.jobId}`,
        undefined,
        { courseId: input.courseId },
      );
    }
  } catch (error) {
    const state = useStore.getState();
    const job = state.flashcardGenerationJobs.find((candidate) => candidate.id === input.jobId);
    if (job?.status === "generating") {
      state.updateFlashcardGenerationJob(input.jobId, {
        status: "error",
        lastError: error instanceof Error ? error.message.slice(0, 160) : "Generation failed",
      });
    }
    trackAnalyticsEvent({
      name: "workspace_flashcards_generation_failed",
      category: "feature",
      feature: "courses",
      screen: "courses",
      meta: {
        source: input.sourceText ? "sourceText" : "topics",
        generationFlow: input.focus.lessonKey ? "lesson_review" : "course_library",
        preview: input.preview,
        message: error instanceof Error ? error.message.slice(0, 120) : "unknown",
      },
    });
  }
}

export function isFlashcardGenerationRunning(courseId: string): boolean {
  return runningByCourse.has(courseId);
}
