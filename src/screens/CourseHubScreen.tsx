import { Children, Fragment, useEffect, useMemo, useRef, useState } from "react";
import dayjs from "dayjs";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FileText,
  GitMerge,
  GraduationCap,
  Gauge,
  Layers,
  Link2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Target,
  TimerReset,
  TrendingUp,
  Trophy,
  WalletCards,
  Trash2,
  Unlink2,
  Upload,
  UserCheck,
  Users2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useStore } from "../lib/store";
import type { Badge, Course, CourseComponent, CourseItem, CourseItemStatus, CourseItemType, CoursePriority, CourseSource, CourseSourceType, Flashcard, Recurrence, SchedEvent } from "../lib/types";
import { COURSE_COLORS, cleanCourseCode, courseItemToEvent, courseLabel, extractCourseItems, reconcileSyllabusItems, syllabusItemToCourseItem, buildStudyPlan, gradingContractFromText, normalizeGradingContract } from "../lib/course";
import { classifyCourse, extractSyllabus } from "../lib/ai";
import { applyAutomaticCourseCategory, COURSE_LEVELS, COURSE_SUBJECTS, courseCategoryConflictsWithIdentity, courseIdentitySubjectHint, courseSpecializations, courseSubcategories, defaultCourseTaxonomy, hasCompleteCourseTaxonomy, leaderboardCategoryForCourse, leaderboardCategoryKeyForCourse, validateCourseCategoryResponse } from "../lib/courseCategory";
import { todayISO } from "../lib/date";
import { notifPermission, sendImportDoneNotification } from "../lib/notify";
import type { CourseImportJob, FlashcardGenerationJob } from "../lib/importJob";
import { startFlashcardGeneration } from "../lib/flashcardGeneration";
import { flashcardSessionXp, usefulFlashcards, type FlashcardFocus } from "../lib/flashcards";
import { pageTransition, playfulSpring, PrimaryButton, Sheet, Spinner, Tap, spring } from "../components/ui";
import PersonSheet from "../components/PersonSheet";
import Paywall from "../components/Paywall";
import GradesSheet from "../components/GradesSheet";
import FlashcardReview from "../components/FlashcardReview";
import Portal from "../components/Portal";
import FlashcardEditSheet from "../components/FlashcardEditSheet";
import ExamModeSetup from "../components/ExamModeSetup";
import PomodoroTimer, { PomodoroRingButton } from "../components/PomodoroTimer";
import PerformanceAnalytics from "../components/PerformanceAnalytics";
import XpLevelSummary from "../components/XpLevelSummary";
import { courseGrade, courseGradeWithContract, parseScorePercent, parseWeightPercent } from "../lib/grades";
import EventEditor from "../components/EventEditor";
import { haptics } from "../lib/haptics";
import { TIERS } from "../lib/tiers";
import { trackAnalyticsEvent } from "../lib/analytics";
import { isAndroidNative } from "../lib/platform";
import { buildCourseStudyBrief, buildWorkspaceStudyQueue, type CourseStudyBrief, type StudyRecommendation } from "../lib/academicPlan";
import { xpForCourseItemCompletion } from "../lib/xp";
import { deriveMilestones, reconcileEarnedBadges, type MilestoneSummary } from "../lib/milestones";
import { currentStreak } from "../lib/retention";
import { fetchLeaderboard, reportXpEvent, semesterBoundsForItems, semesterKeyForCourse, syncLeaderboardAcademicProfile, type LeaderboardEntry } from "../lib/leaderboard";
import { ALL_TERMS, coursesForTerm, knownTerms, pendingTermSuggestion, resolveActiveTerm, suggestedTerms } from "../lib/terms";
import { inferTerm } from "../lib/courseSync";
import { courseCategoryKey } from "../lib/courseCategory";
import type { XpWindow } from "../lib/xp";
import { auth } from "../lib/firebase";
import type { PaywallContext } from "../lib/paywallContext";
import { useT } from "../lib/useT";
import { submitFlashcardFeedback } from "../lib/feedback";
import { WORKSPACE_NAV_ITEMS, type WorkspaceView } from "../lib/workspaceNavigation";

const ITEM_TYPES: CourseItemType[] = ["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"];
const SOURCE_TYPES: CourseSourceType[] = ["syllabus", "schedule", "rubric", "readingList", "manual"];
const PRIORITIES: CoursePriority[] = ["low", "normal", "high"];

const workspacePageVariants = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 14, scale: 0.985 }),
  center: { opacity: 1, x: 0, scale: 1 },
  exit: (direction: number) => ({ opacity: 0, x: direction * -14, scale: 0.985 }),
};

const COMPONENT_ORDER: CourseComponent[] = ["lecture", "lab", "tutorial", "seminar", "conference", "workshop", "exam", "other"];

type Translator = (key: string, vars?: Record<string, string | number>) => string;

function componentLabel(t: Translator, component: CourseComponent): string {
  if (component === "lecture") return t("workspace.component.lecture");
  if (component === "lab") return t("workspace.component.lab");
  if (component === "tutorial") return t("workspace.component.tutorial");
  if (component === "seminar") return t("workspace.component.seminar");
  if (component === "conference") return t("workspace.component.conference");
  if (component === "workshop") return t("workspace.component.workshop");
  if (component === "exam") return t("workspace.type.exam");
  return t("workspace.component.class");
}

function componentAbbr(t: Translator, component: CourseComponent): string {
  if (component === "lecture") return t("workspace.componentAbbr.lecture");
  if (component === "lab") return t("workspace.componentAbbr.lab");
  if (component === "tutorial") return t("workspace.componentAbbr.tutorial");
  if (component === "seminar") return t("workspace.componentAbbr.seminar");
  if (component === "conference") return t("workspace.componentAbbr.conference");
  if (component === "workshop") return t("workspace.componentAbbr.workshop");
  if (component === "exam") return t("workspace.componentAbbr.exam");
  return t("workspace.componentAbbr.class");
}

function itemTypeLabel(t: Translator, type: CourseItemType): string {
  if (type === "deadline") return t("workspace.type.deadline");
  if (type === "exam") return t("workspace.type.exam");
  if (type === "quiz") return t("workspace.type.quiz");
  if (type === "lecture") return t("workspace.type.lecture");
  if (type === "lab") return t("workspace.type.lab");
  if (type === "officeHours") return t("workspace.type.officeHours");
  if (type === "reading") return t("workspace.type.reading");
  if (type === "topic") return t("workspace.type.topic");
  return t("workspace.type.grading");
}

const courseClassificationInFlight = new Set<string>();

async function classifyCourseOnce(courseId: string) {
  if (courseClassificationInFlight.has(courseId)) return;
  const startingState = useStore.getState();
  const course = startingState.courses.find((candidate) => candidate.id === courseId);
  const identityHint = course ? courseIdentitySubjectHint({ code: course.code, name: course.name }) : null;
  const categoryNeedsReview = !!course && courseCategoryConflictsWithIdentity({ code: course.code, name: course.name }, course.category);
  if (!course || (hasCompleteCourseTaxonomy(course.category) && !categoryNeedsReview) || course.categorySource === "manual") return;
  courseClassificationInFlight.add(courseId);
  try {
    const topics = startingState.courseItems
      .filter((item) => item.courseId === courseId && item.status !== "dismissed")
      .flatMap((item) => item.topics?.length ? item.topics : [item.title])
      .map((topic) => topic.trim())
      .filter(Boolean);
    const courseSources = startingState.courseSources.filter((source) => source.courseId === courseId);
    const syllabusText = courseSources
      .filter((source) => source.type === "syllabus" && !!source.rawText?.trim())
      .map((source) => source.rawText!.trim())
      .join("\n\n")
      .slice(0, 18_000);
    const category = validateCourseCategoryResponse(await classifyCourse({
      code: course.code,
      name: course.name,
      topics,
      syllabusText,
      materialTitles: courseSources.map((source) => `${source.type}: ${source.title}`),
    }));
    if (!category) return;
    // A strong, recognisable course-code prefix outranks a stale or contradictory
    // model result. Keep the model's level when valid, but use the subject's
    // complete general taxonomy path so an ENGR/COEN course cannot remain Biology.
    const corrected = identityHint && category.subject !== identityHint
      ? defaultCourseTaxonomy(identityHint, category.level) || category
      : category;
    // Re-read after the network call: a manual correction made while AI was running wins.
    const latest = useStore.getState().courses.find((candidate) => candidate.id === courseId);
    if (!latest) return;
    const classified = applyAutomaticCourseCategory(latest, corrected);
    if (classified === latest) return;
    useStore.getState().updateCourse(courseId, { category: classified.category, categorySource: "ai" });
  } catch {
    // Classification is enrichment. Keep the course unclassified (and out of cohorts)
    // when offline; the next creation/import completion can safely retry.
  } finally {
    courseClassificationInFlight.delete(courseId);
  }
}

/** Distinct components present in a course's linked meetings, in display order. */
function courseComponents(events: SchedEvent[], courseId: string): CourseComponent[] {
  const set = new Set<CourseComponent>();
  for (const e of events) if (e.courseId === courseId && e.courseComponent) set.add(e.courseComponent);
  return COMPONENT_ORDER.filter((c) => set.has(c));
}

interface MeetingRow { component: CourseComponent; section?: string; days: number[]; start: string; end: string; location?: string; eventIds: string[] }

/** Collapse a course's recurring meetings into one row per component/section/time, with all weekdays. */
function courseMeetings(events: SchedEvent[]): MeetingRow[] {
  const byKey = new Map<string, MeetingRow>();
  for (const e of events) {
    if (!e.courseComponent || !e.recurrence || e.recurrence === "none" || e.cancelled) continue;
    const day = dayjs(e.date).day();
    const key = `${e.courseComponent}|${e.courseSection || ""}|${e.start}|${e.end}|${e.location || ""}`;
    const row = byKey.get(key);
    if (row) {
      if (!row.days.includes(day)) row.days.push(day);
      if (!row.eventIds.includes(e.id)) row.eventIds.push(e.id);
    } else {
      byKey.set(key, { component: e.courseComponent, section: e.courseSection, days: [day], start: e.start, end: e.end, location: e.location, eventIds: [e.id] });
    }
  }
  return [...byKey.values()].sort((a, b) =>
    COMPONENT_ORDER.indexOf(a.component) - COMPONENT_ORDER.indexOf(b.component) || a.start.localeCompare(b.start)
  );
}

function dayAbbr(t: Translator, day: number): string {
  if (day === 0) return t("workspace.day.sun");
  if (day === 1) return t("workspace.day.mon");
  if (day === 2) return t("workspace.day.tue");
  if (day === 3) return t("workspace.day.wed");
  if (day === 4) return t("workspace.day.thu");
  if (day === 5) return t("workspace.day.fri");
  return t("workspace.day.sat");
}

function formatDays(t: Translator, days: number[]): string {
  return days.slice().sort((a, b) => a - b).map((day) => dayAbbr(t, day)).join("/");
}

type MergeCandidate = { item: CourseItem; event: SchedEvent; score: number; reason: string };

function normalizeText(value: string | undefined): string {
  return (value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function tokens(value: string | undefined): Set<string> {
  return new Set(normalizeText(value).split(" ").filter((part) => part.length > 2 && !["the", "and", "for", "with", "class"].includes(part)));
}

function tokenOverlapScore(a: string | undefined, b: string | undefined): number {
  const aa = tokens(a);
  const bb = tokens(b);
  if (!aa.size || !bb.size) return 0;
  let hit = 0;
  for (const token of aa) if (bb.has(token)) hit += 1;
  return hit / Math.min(aa.size, bb.size);
}

function timeMergeScore(item: CourseItem, event: SchedEvent): number {
  if (!item.start) return 0;
  if (item.start === event.start) return 1.2;
  if (!item.end) return Math.abs(timeToMinutes(item.start) - timeToMinutes(event.start)) <= 20 ? 0.8 : 0;
  const overlap = Math.min(timeToMinutes(item.end), timeToMinutes(event.end)) - Math.max(timeToMinutes(item.start), timeToMinutes(event.start));
  if (overlap <= 0) return 0;
  const itemMins = Math.max(1, timeToMinutes(item.end) - timeToMinutes(item.start));
  return Math.min(1.4, overlap / itemMins);
}

function timeToMinutes(value: string): number {
  const [hh, mm] = value.split(":").map(Number);
  return (hh || 0) * 60 + (mm || 0);
}

function minTime(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return timeToMinutes(a) <= timeToMinutes(b) ? a : b;
}

function maxTime(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return timeToMinutes(a) >= timeToMinutes(b) ? a : b;
}

function itemLooksInClass(item: CourseItem): boolean {
  const text = normalizeText(`${item.title} ${item.notes || ""}`);
  return (item.type === "exam" || item.type === "quiz") && /\b(in class|during class|during lecture|in lecture|lecture time)\b/.test(text);
}

function sameCourseSignal(course: Course, event: SchedEvent): number {
  if (event.courseId === course.id) return 2.2;
  if (event.courseId && event.courseId !== course.id) return -99;
  const code = normalizeText(course.code);
  const nameScore = tokenOverlapScore(course.name, `${event.title} ${event.importLabel || ""} ${event.notes || ""}`);
  const haystack = normalizeText(`${event.title} ${event.importLabel || ""} ${event.notes || ""}`);
  if (code && haystack.includes(code)) return 1.6;
  if (event.category === "school" && nameScore >= 0.4) return 1.2;
  if (event.category === "school" && event.importLabel && tokenOverlapScore(course.code || course.name, event.importLabel) >= 0.4) return 1.1;
  return 0;
}

function findCourseMergeCandidates(t: Translator, course: Course, items: CourseItem[], events: SchedEvent[]): MergeCandidate[] {
  const ranked: MergeCandidate[] = [];
  for (const item of items) {
    if (!item.date || item.type === "grading") continue;
    let best: MergeCandidate | null = null;
    for (const event of events) {
      if (event.cancelled || event.date !== item.date || event.title.toLowerCase().includes("study")) continue;
      const courseSignal = sameCourseSignal(course, event);
      if (courseSignal < 0) continue;
      const inClass = itemLooksInClass(item);
      const titleScore = tokenOverlapScore(item.title, event.title);
      const timeScore = timeMergeScore(item, event);
      let score = 1.1 + courseSignal + titleScore * 2 + timeScore;
      if (inClass && (event.courseId === course.id || !!event.courseComponent)) score += 2.1;
      if ((item.type === "exam" || item.type === "quiz") && /exam|test|midterm|quiz/i.test(event.title)) score += 1.2;
      if (!event.courseId && courseSignal === 0 && titleScore < 0.45 && timeScore === 0 && !inClass) continue;
      if (score < 3) continue;
      const reason = inClass && (event.courseId === course.id || !!event.courseComponent)
        ? t("workspace.merge.reason.inClass")
        : timeScore > 0
          ? t("workspace.merge.reason.matchingTime")
          : event.courseId === course.id
            ? t("workspace.merge.reason.sameCourse")
            : t("workspace.merge.reason.likelySameCourse");
      const candidate = { item, event, score, reason };
      if (!best || candidate.score > best.score) best = candidate;
    }
    if (best) ranked.push(best);
  }
  const usedEvents = new Set<string>();
  return ranked
    .sort((a, b) => b.score - a.score)
    .filter((candidate) => {
      if (usedEvents.has(candidate.event.id)) return false;
      usedEvents.add(candidate.event.id);
      return true;
    })
    .slice(0, 8);
}

function mergedEventTitle(event: SchedEvent, item: CourseItem): string {
  const eventNorm = normalizeText(event.title);
  const itemNorm = normalizeText(item.title);
  if (!itemNorm || eventNorm.includes(itemNorm) || itemNorm.includes(eventNorm)) return event.title;
  return `${event.title} / ${item.title}`;
}

function mergedCourseNotes(t: Translator, event: SchedEvent, item: CourseItem): string | undefined {
  const parts = [
    event.notes,
    t("workspace.mergedItemNote", { type: itemTypeLabel(t, item.type), title: item.title }),
    item.notes,
  ].filter(Boolean) as string[];
  return [...new Set(parts)].join("\n\n") || undefined;
}

/**
 * Reads a syllabus in the BACKGROUND. Runs detached from the screen (uses the store
 * directly, not React state), so the user can navigate elsewhere — or leave the app —
 * while the AI works. Course items are written straight into the store as reviewable
 * drafts; the job status drives the on-screen indicator and a done notification.
 */
async function runCourseSyllabusImport(opts: {
  jobId: string;
  courseId: string;
  sourceId: string;
  courseLabelStr: string;
  fallbackTitle: string;
  fallbackNote: string;
  text: string;
  file?: File;
}) {
  const { jobId, courseId, sourceId, courseLabelStr, fallbackTitle, fallbackNote, text, file } = opts;
  const stateAtStart = useStore.getState();
  const courseAtStart = stateAtStart.courses.find((course) => course.id === courseId);
  const courseUpdatedAtAtStart = courseAtStart?.updatedAt;
  const manualGradingAtStart = !courseAtStart?.gradingContract
    && stateAtStart.courseItems.some((item) => item.courseId === courseId && item.status !== "dismissed" && (!!item.weight || !!item.score));
  const sourceStillExists = () => {
    const state = useStore.getState();
    return state.courses.some((course) => course.id === courseId)
      && state.courseSources.some((source) => source.id === sourceId && source.courseId === courseId);
  };
  const stopIfSourceWasDeleted = () => {
    if (sourceStillExists()) return false;
    useStore.getState().dismissCourseImport(jobId);
    return true;
  };
  const reconcileExistingSourceItems = (drafts: Array<Omit<CourseItem, "id" | "createdAt">>) => {
    if (!drafts.length) return;
    const keys = new Set(drafts.map((draft) => [
      draft.courseId,
      draft.type,
      draft.title.trim().toLowerCase(),
      draft.date || "",
      draft.start || "",
      draft.sourceId || "",
    ].join("|")));
    const state = useStore.getState();
    for (const item of state.courseItems) {
      if (item.sourceId !== sourceId) continue;
      const key = [item.courseId, item.type, item.title.trim().toLowerCase(), item.date || "", item.start || "", item.sourceId || ""].join("|");
      if (!keys.has(key)) state.deleteCourseItem(item.id);
    }
  };
  const fallbackTopic: Omit<CourseItem, "id" | "createdAt"> = {
    courseId,
    sourceId,
    type: "topic",
    title: fallbackTitle,
    notes: fallbackNote,
    confidence: 0.35,
    status: "needsReview",
  };
  const notifyDone = async (ok: boolean) => {
    if (!useStore.getState().notifPrefs.enabled) return;
    try {
      const allowed = await notifPermission();
      if (allowed) void sendImportDoneNotification(courseLabelStr, ok);
    } catch { /* notifications unavailable */ }
  };
  try {
    const { items, context, sourceText: extractedSourceText } = await extractSyllabus({ file, text: text.trim() || undefined }, todayISO(), courseLabelStr);
    if (stopIfSourceWasDeleted()) return;
    // Preserve deterministic text extracted from PDFs alongside the source. This
    // makes lecture notes, tutorials, assignments, and practice exams available
    // to the later flashcard-generation pass instead of throwing away everything
    // except the calendar items found by the syllabus reader.
    const studySourceText = (text.trim() || extractedSourceText?.trim() || "").slice(0, 8000);
    if (studySourceText) useStore.getState().updateCourseSource(sourceId, { rawText: studySourceText });
    const reconciledItems = reconcileSyllabusItems(items, text);
    const drafts = reconciledItems.map((it) => syllabusItemToCourseItem(courseId, sourceId, it));
    reconcileExistingSourceItems(drafts);
    useStore.getState().addCourseItems(drafts.length ? drafts : [fallbackTopic]);
    trackAnalyticsEvent({ name: "workspace_source_ready", category: "feature", feature: "courses", screen: "courses", meta: { count: drafts.length, fallback: drafts.length === 0 } });
    // enrich the course from context — only fill blanks, never clobber edits (re-read latest)
    const latest = useStore.getState().courses.find((c) => c.id === courseId);
    if (latest && latest.updatedAt === courseUpdatedAtAtStart) {
      const patch: Partial<Course> = {};
      if (context.instructor && !latest.instructor) patch.instructor = context.instructor;
      if (context.location && !latest.location) patch.location = context.location;
      if (context.room && !latest.room) patch.room = context.room;
      // Non-standard grade rules (a capped group, or a best-of/flexible scheme) → attach the
      // validated contract so the grade tracker computes caps and best-of exactly.
      // Explicit grading prose in the uploaded source is more trustworthy than a model
      // contract: models sometimes return a structurally valid cap whose component keys do
      // not match the extracted rows. Prefer deterministic source-text recovery whenever it
      // can prove the rule, then fall back to the model for flexible/best-of schemes.
      const gradingContract = gradingContractFromText(text, reconciledItems) || normalizeGradingContract(context.gradingContract);
      if (gradingContract && !manualGradingAtStart) patch.gradingContract = gradingContract;
      if (Object.keys(patch).length) useStore.getState().updateCourse(courseId, patch);
    }
    useStore.getState().updateCourseImport(jobId, { status: "done", count: drafts.length });
    void classifyCourseOnce(courseId);
    void notifyDone(true);
  } catch {
    if (stopIfSourceWasDeleted()) return;
    // graceful offline/error fallback to the local parser
    const localItems = text.trim() ? extractCourseItems(courseId, sourceId, text) : [];
    // The local parser intentionally stays conservative, but it must still pass through
    // the same deterministic grading reconciliation as an AI result. Otherwise a timeout
    // produces visibly similar items with silently missing/duplicated weights.
    const reconciledItems = text.trim()
      ? reconcileSyllabusItems(localItems.map((item) => ({
          type: item.type,
          title: item.title,
          date: item.date,
          start: item.start,
          end: item.end,
          recurrence: item.recurrence === "none" || item.recurrence === "daily" || item.recurrence === "weekly" || item.recurrence === "biweekly"
            ? item.recurrence
            : undefined,
          weight: item.weight,
          notes: item.notes,
          topics: item.topics,
          mastery: item.mastery,
          estimatedMinutes: item.estimatedMinutes,
          practicePrompts: item.practicePrompts,
          milestone: item.milestone,
          confidence: item.confidence,
        })), text)
      : [];
    const drafts = reconciledItems.map((item) => syllabusItemToCourseItem(courseId, sourceId, item));
    reconcileExistingSourceItems(drafts);
    useStore.getState().addCourseItems(drafts.length ? drafts : [fallbackTopic]);
    const gradingContract = gradingContractFromText(text, reconciledItems);
    const latest = useStore.getState().courses.find((course) => course.id === courseId);
    if (gradingContract && !manualGradingAtStart && latest?.updatedAt === courseUpdatedAtAtStart) {
      useStore.getState().updateCourse(courseId, { gradingContract });
    }
    trackAnalyticsEvent({ name: "workspace_source_failed", category: "feature", feature: "courses", screen: "courses", meta: { count: drafts.length, fallback: drafts.length === 0 } });
    useStore.getState().updateCourseImport(jobId, { status: drafts.length ? "done" : "error", count: drafts.length });
    void classifyCourseOnce(courseId);
    void notifyDone(false);
  }
}

/** Progress for background syllabus reads — shown in the Workspace so the user can
 *  see/dismiss reads that are running or just finished (they keep going off-screen). */
function CourseImportBanner({ imports, onDismiss }: { imports: CourseImportJob[]; onDismiss: (id: string) => void }) {
  const t = useT();
  const grouped = new Map<string, CourseImportJob[]>();
  for (const job of imports.filter((candidate) => !candidate.dismissed)) {
    const group = grouped.get(job.courseId) || [];
    group.push(job);
    grouped.set(job.courseId, group);
  }
  const active = [...grouped.values()].map((group) => {
    const reading = group.find((job) => job.status === "reading");
    if (reading) return reading;
    return [...group].sort((left, right) => right.createdAt - left.createdAt)[0];
  }).filter(Boolean);
  if (!active.length) return null;
  return (
    <div className="space-y-2">
      {active.map((j) => {
        const reading = j.status === "reading";
        const error = j.status === "error";
        const count = j.count ?? 0;
        return (
          <motion.div
            key={j.id}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={spring}
            className="rounded-2xl px-4 py-3 flex items-center gap-2.5 text-[12.5px] font-semibold"
            style={{
              background: error ? "rgba(255,80,80,0.10)" : "color-mix(in srgb, var(--accent) 12%, var(--fill))",
              color: error ? "#ff6b6b" : "var(--accent-soft)",
              border: `1px solid ${error ? "rgba(255,80,80,0.3)" : "color-mix(in srgb, var(--accent) 26%, transparent)"}`,
            }}
          >
            <span className="shrink-0 flex">{reading ? <Spinner size={14} /> : <Check size={15} />}</span>
            <span className="flex-1 min-w-0 truncate">
              {reading
                ? t("workspace.import.reading", { course: j.courseLabel })
                : error
                  ? t("workspace.import.error", { course: j.courseLabel })
                  : t("workspace.import.added", { course: j.courseLabel, count })}
            </span>
            {!reading && (
              <button
                onClick={() => onDismiss(j.id)}
                aria-label={t("common.dismiss")}
                className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center"
                style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}
              >
                <X size={12} />
              </button>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}

/** Background deck creation follows the same visible, dismissible status pattern
 * as syllabus reads, so leaving the course never leaves the student guessing. */
function FlashcardGenerationBanner({ jobs, onDismiss, onOpen }: { jobs: FlashcardGenerationJob[]; onDismiss: (id: string) => void; onOpen?: (courseId: string) => void }) {
  const t = useT();
  const latestByCourse = new Map<string, FlashcardGenerationJob>();
  for (const job of jobs.filter((candidate) => !candidate.dismissed)) {
    const previous = latestByCourse.get(job.courseId);
    if (!previous || job.createdAt > previous.createdAt) latestByCourse.set(job.courseId, job);
  }
  const active = [...latestByCourse.values()].sort((left, right) => right.createdAt - left.createdAt);
  if (!active.length) return null;
  return (
    <div className="space-y-2">
      {active.map((job) => {
        const generating = job.status === "generating";
        const error = job.status === "error";
        return (
          <motion.div
            key={job.id}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={spring}
            className="rounded-2xl px-4 py-3 flex items-center gap-2.5 text-[12.5px] font-semibold"
            style={{
              background: error ? "rgba(255,80,80,0.10)" : "color-mix(in srgb, var(--accent) 12%, var(--fill))",
              color: error ? "#ff6b6b" : "var(--accent-soft)",
              border: `1px solid ${error ? "rgba(255,80,80,0.3)" : "color-mix(in srgb, var(--accent) 26%, transparent)"}`,
            }}
          >
            <span className="shrink-0 flex">{generating ? <Spinner size={14} /> : <Check size={15} />}</span>
            <span className="flex-1 min-w-0 truncate">
              {generating
                ? `${t("flashcards.buildingDeck")} ${job.courseLabel}${job.scope?.kind !== "all" && job.scope?.label ? ` · ${job.scope.label}` : ""}`
                : error
                  ? `${t("workspace.flashcards.generateError")} ${job.courseLabel}`
                  : `${t("flashcards.readyNotice", { count: job.count || job.requestedCount })} ${job.courseLabel}`}
            </span>
            {!generating && onOpen && (
              <Tap haptic="light" onClick={() => onOpen(job.courseId)} className="shrink-0 text-[11px] font-black" style={{ color: "var(--accent-soft)" }}>
                {t("workspace.action.flashcards")}
              </Tap>
            )}
            {!generating && (
              <button
                onClick={() => onDismiss(job.id)}
                aria-label={t("common.dismiss")}
                className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center"
                style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}
              >
                <X size={12} />
              </button>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}

export default function CourseHubScreen({ onNavigate, initialView, onInitialViewHandled }: { onNavigate: (tab: "money") => void; initialView?: WorkspaceView; onInitialViewHandled?: () => void }) {
  const t = useT();
  const allCourses = useStore((s) => s.courses);
  const activeTerm = useStore((s) => s.activeTerm);
  const setActiveTerm = useStore((s) => s.setActiveTerm);
  const customTerms = useStore((s) => s.customTerms);
  const addCustomTerm = useStore((s) => s.addCustomTerm);
  const termOptions = useMemo(() => knownTerms(allCourses, customTerms), [allCourses, customTerms]);
  const scopedTerm = useMemo(() => resolveActiveTerm(activeTerm, allCourses, customTerms), [activeTerm, allCourses, customTerms]);
  // Everything below this line sees only the selected semester's courses. Past terms are
  // never deleted — switching back restores them untouched.
  const courses = useMemo(() => coursesForTerm(allCourses, scopedTerm, customTerms), [allCourses, scopedTerm, customTerms]);
  // A leaderboard is always a semester cohort, even when the workspace list is intentionally
  // showing every term. In that case use the newest known term, which is also the fresh-install
  // default, rather than mixing historical semesters into one ranking.
  const leaderboardTerm = scopedTerm || termOptions[0] || "";
  const leaderboardCourses = useMemo(
    () => leaderboardTerm ? coursesForTerm(allCourses, leaderboardTerm, customTerms) : courses,
    [allCourses, courses, customTerms, leaderboardTerm],
  );
  const confirmedTerms = useStore((s) => s.confirmedTerms);
  const confirmTermSuggestion = useStore((s) => s.confirmTermSuggestion);
  const termSuggestion = useMemo(
    () => pendingTermSuggestion(allCourses, confirmedTerms),
    [allCourses, confirmedTerms],
  );
  const courseSources = useStore((s) => s.courseSources);
  const seenFlows = useStore((s) => s.seenFlows);
  const markFlowSeen = useStore((s) => s.markFlowSeen);
  const courseItems = useStore((s) => s.courseItems);
  const flashcards = useStore((s) => s.flashcards);
  const events = useStore((s) => s.events);
  const tier = useStore((s) => s.tier);
  const addEvent = useStore((s) => s.addEvent);
  const updateEvent = useStore((s) => s.updateEvent);
  const deleteEvent = useStore((s) => s.deleteEvent);
  const addCourse = useStore((s) => s.addCourse);
  const updateCourse = useStore((s) => s.updateCourse);
  const deleteCourse = useStore((s) => s.deleteCourse);
  const addCourseSource = useStore((s) => s.addCourseSource);
  const deleteCourseSource = useStore((s) => s.deleteCourseSource);
  const addCourseItems = useStore((s) => s.addCourseItems);
  const addCourseImport = useStore((s) => s.addCourseImport);
  const courseImports = useStore((s) => s.courseImports);
  const dismissCourseImport = useStore((s) => s.dismissCourseImport);
  const flashcardGenerationJobs = useStore((s) => s.flashcardGenerationJobs);
  const dismissFlashcardGenerationJob = useStore((s) => s.dismissFlashcardGenerationJob);
  const updateCourseItem = useStore((s) => s.updateCourseItem);
  const deleteCourseItem = useStore((s) => s.deleteCourseItem);
  const reviewFlashcard = useStore((s) => s.reviewFlashcard);
  const updateFlashcard = useStore((s) => s.updateFlashcard);
  const freshUsage = useStore((s) => s.freshUsage);
  const linkCourseItemEvents = useStore((s) => s.linkCourseItemEvents);
  const syncCoursesFromSchedule = useStore((s) => s.syncCoursesFromSchedule);
  const earnedBadges = useStore((s) => s.earnedBadges);
  const recordEarnedBadges = useStore((s) => s.recordEarnedBadges);
  const retention = useStore((s) => s.retention);
  const breaks = useStore((s) => s.breaks);

  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("list");
  const [pomodoroOpen, setPomodoroOpen] = useState(false);
  const [courseSheetOpen, setCourseSheetOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [studyIntroVisible, setStudyIntroVisible] = useState(false);
  const [itemSheetOpen, setItemSheetOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CourseItem | null>(null);
  const [editingEvent, setEditingEvent] = useState<SchedEvent | null>(null);
  const [linkEventOpen, setLinkEventOpen] = useState(false);
  const [mergeCandidates, setMergeCandidates] = useState<MergeCandidate[]>([]);
  const mergeScanKeyRef = useRef("");
  const handledStudySessionRequestsRef = useRef(new Set<string>());
  const handledCourseMaterialsRequestsRef = useRef(new Set<string>());
  const addSourceAfterCourseCreateRef = useRef(false);
  const studyIntroHandledRef = useRef(false);
  const [notice, setNotice] = useState("");
  const [xpGain, setXpGain] = useState<{ itemId: string; amount: number; nonce: number } | null>(null);
  const [badgeQueue, setBadgeQueue] = useState<Badge[]>([]);
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [paywallContext, setPaywallContext] = useState<PaywallContext>("syllabusAi");
  const [flashcardsOpen, setFlashcardsOpen] = useState(false);
  const [flashcardsError, setFlashcardsError] = useState("");
  const [flashcardFocus, setFlashcardFocus] = useState<FlashcardFocus>({ kind: "all", label: "All material" });
  const [editingFlashcard, setEditingFlashcard] = useState<Flashcard | null>(null);
  const [examSetupOpen, setExamSetupOpen] = useState(false);
  const [flashcardSession, setFlashcardSession] = useState<{ kind: "review" | "exam"; limit?: number; minutes?: number }>({ kind: "review" });
  const [gradesOpen, setGradesOpen] = useState(false);
  const [gradesCourseId, setGradesCourseId] = useState<string | null>(null);
  const workspaceDirection = workspaceView === "list" ? -1 : 1;
  const syllabusAi = TIERS[tier].limits.syllabusAi;
  const studyTools = TIERS[tier].limits.studyTools;
  const examMode = TIERS[tier].limits.examMode;
  const openGrades = (courseId: string | null) => { setGradesCourseId(courseId); setGradesOpen(true); haptics.impact("light"); };

  useEffect(() => {
    if (!initialView) return;
    setSelectedCourseId(null);
    setWorkspaceView(initialView);
    onInitialViewHandled?.();
  }, [initialView, onInitialViewHandled]);

  useEffect(() => {
    const onTourWorkspaceSurface = (event: Event) => {
      const detail = (event as CustomEvent<{ surface?: "list" | "grades" | "grades-gpa" | "flashcards" | "pomodoro" | "leaderboard" | "performance"; anchor?: string }>).detail;
      const surface = detail?.surface;
      if (!surface) return;
      setGradesOpen(false);
      setPomodoroOpen(false);
      setFlashcardsOpen(false);
      setPaywallOpen(false);

      if (surface === "list") {
        setSelectedCourseId(null);
        setWorkspaceView("list");
      } else if (surface === "grades" || surface === "grades-gpa") {
        setSelectedCourseId(null);
        setWorkspaceView("list");
        setGradesCourseId(null);
        setGradesOpen(true);
      } else if (surface === "pomodoro") {
        setSelectedCourseId(null);
        setWorkspaceView("list");
        setPomodoroOpen(true);
      } else if (surface === "leaderboard" || surface === "performance") {
        setSelectedCourseId(null);
        setWorkspaceView(surface);
      } else if (surface === "flashcards") {
        const state = useStore.getState();
        const wantsGeneration = detail?.anchor === "tour-flashcards-generate";
        const course = state.courses.find((candidate) => (
          wantsGeneration
            ? !state.flashcards.some((card) => card.courseId === candidate.id)
            : state.flashcards.some((card) => card.courseId === candidate.id)
        )) || state.courses[0];
        setWorkspaceView("list");
        if (course) {
          setSelectedCourseId(course.id);
          setFlashcardsError("");
          setFlashcardsOpen(true);
        }
      }
    };
    window.addEventListener("fasti-tour-workspace-surface", onTourWorkspaceSurface);
    return () => window.removeEventListener("fasti-tour-workspace-surface", onTourWorkspaceSurface);
  }, []);

  useEffect(() => {
    setFlashcardFocus({ kind: "all", label: t("flashcards.focusAll") });
  }, [selectedCourseId, t]);

  useEffect(() => {
    if (workspaceView !== "list" || studyIntroHandledRef.current || seenFlows["study-materials-intro"]) return;
    studyIntroHandledRef.current = true;
    setStudyIntroVisible(true);
    markFlowSeen("study-materials-intro");
  }, [markFlowSeen, seenFlows, workspaceView]);

  useEffect(() => {
    const openStudySession = (event: Event) => {
      const detail = (event as CustomEvent<{
        courseId?: string;
        focus?: FlashcardFocus;
        generate?: boolean;
        preview?: boolean;
        count?: number;
        requestId?: string;
      }>).detail;
      const courseId = detail?.courseId;
      const courseExists = useStore.getState().courses.some((course) => course.id === courseId);
      if (!courseId || !courseExists) return;
      const requestId = detail.requestId;
      if (requestId && handledStudySessionRequestsRef.current.has(requestId)) return;
      if (requestId) {
        handledStudySessionRequestsRef.current.add(requestId);
        window.dispatchEvent(new CustomEvent("fasti-study-session-opened", { detail: { requestId } }));
      }
      const focus = detail.focus || { kind: "all" as const, label: t("flashcards.focusAll") };
      const generate = !!detail.generate;
      const preview = !!detail.preview;
      const count = Math.max(3, Math.min(preview ? 3 : 5, Math.floor(Number(detail.count) || 3)));
      setWorkspaceView("list");
      setSelectedCourseId(courseId);
      window.setTimeout(() => {
        setFlashcardFocus(focus);
        setFlashcardSession({ kind: "review", limit: count });
        setFlashcardsError("");
        setFlashcardsOpen(true);
        if (!generate) return;

        const state = useStore.getState();
        const currentTier = state.tier;
        const currentLimits = TIERS[currentTier].limits;
        if (preview && currentTier !== "free") return;
        if (!preview && !currentLimits.studyTools) {
          setPaywallContext("studyTools");
          setPaywallOpen(true);
          haptics.warning();
          return;
        }
        if (currentLimits.aiAsksPerMonth >= 0 && state.freshUsage().aiAsks >= currentLimits.aiAsksPerMonth) {
          setPaywallContext(currentTier === "free" ? "aiAsks" : "aiAsksPro");
          setPaywallOpen(true);
          haptics.warning();
          return;
        }
        const jobId = startFlashcardGeneration(courseId, focus, { count, preview });
        if (!jobId) setFlashcardsError(t("workspace.flashcards.needSource"));
      }, 40);
    };
    window.addEventListener("fasti-open-study-session", openStudySession);
    return () => window.removeEventListener("fasti-open-study-session", openStudySession);
  }, [t]);

  useEffect(() => {
    const openCourseMaterials = (event: Event) => {
      const detail = (event as CustomEvent<{ courseId?: string; requestId?: string }>).detail;
      const courseId = detail?.courseId;
      const requestId = detail?.requestId;
      if (!courseId || (requestId && handledCourseMaterialsRequestsRef.current.has(requestId))) return;
      const state = useStore.getState();
      const course = state.courses.find((candidate) => candidate.id === courseId);
      if (!course) return;
      if (requestId) handledCourseMaterialsRequestsRef.current.add(requestId);
      state.setActiveTerm(course.term);
      setWorkspaceView("list");
      setSelectedCourseId(courseId);
      setFlashcardsOpen(false);
      setSourceOpen(true);
      if (requestId) window.dispatchEvent(new CustomEvent("fasti-course-materials-opened", { detail: { requestId } }));
    };
    window.addEventListener("fasti-open-course-materials", openCourseMaterials);
    return () => window.removeEventListener("fasti-open-course-materials", openCourseMaterials);
  }, []);

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;
  useEffect(() => {
    if (!addSourceAfterCourseCreateRef.current || !selectedCourse || courseSheetOpen) return;
    addSourceAfterCourseCreateRef.current = false;
    setSourceOpen(true);
  }, [courseSheetOpen, selectedCourse]);
  const selectedItems = useMemo(
    () => courseItems.filter((item) => item.courseId === selectedCourseId),
    [courseItems, selectedCourseId]
  );
  const selectedSources = useMemo(
    () => courseSources.filter((source) => source.courseId === selectedCourseId),
    [courseSources, selectedCourseId]
  );
  const flashcardTopics = useMemo(() => {
    const candidates = selectedItems
      .filter((item) => item.status !== "dismissed")
      .flatMap((item) => [
        ...(item.topics || []),
        ...(item.type === "topic" || item.type === "lecture" || item.type === "lab" || item.type === "reading" || item.type === "exam" || item.type === "quiz" ? [item.title] : []),
      ])
      .map((topic) => topic.trim())
      .filter((topic) => topic.length >= 3 && topic.length <= 90 && !/\b(?:office hours?|attendance|grading|instructor|professor|course policy|academic integrity|textbook|required materials?|room)\b/i.test(topic));
    return [...new Set(candidates)].slice(0, 20);
  }, [selectedItems]);
  const selectedEvents = useMemo(
    () => events.filter((event) => event.courseId === selectedCourseId),
    [events, selectedCourseId]
  );
  const selectedFlashcards = useMemo(
    () => {
      const courseCards = usefulFlashcards(flashcards.filter((card) => card.courseId === selectedCourseId));
      if (!flashcardFocus.lessonKey) return courseCards;
      const lessonCards = courseCards.filter((card) => card.generationContext?.lessonKey === flashcardFocus.lessonKey);
      if (lessonCards.length) return lessonCards;
      const focusTopics = new Set((flashcardFocus.topics || []).map((topic) => topic.toLowerCase()));
      return courseCards.filter((card) => focusTopics.has((card.topic || "").toLowerCase()));
    },
    [flashcardFocus, flashcards, selectedCourseId],
  );
  const selectedFlashcardJob = useMemo(
    () => flashcardGenerationJobs
      .filter((job) => job.courseId === selectedCourseId && !job.dismissed)
      .sort((left, right) => right.createdAt - left.createdAt)[0],
    [flashcardGenerationJobs, selectedCourseId],
  );
  const flashcardsGenerating = selectedFlashcardJob?.status === "generating";
  const pendingCount = courseItems.filter((item) => item.status === "needsReview").length;
  const approvedDated = selectedItems.filter((item) => item.status === "approved" && item.date);
  const nextItems = selectedItems
    .filter((item) => item.status !== "dismissed" && item.date && dayjs(item.date).isAfter(dayjs().subtract(1, "day")))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const planningToday = todayISO();
  const selectedStudyBrief = useMemo(
    () => selectedCourse ? buildCourseStudyBrief(selectedCourse, selectedItems, planningToday) : null,
    [planningToday, selectedCourse, selectedItems],
  );
  const workspaceStudyQueue = useMemo(
    () => buildWorkspaceStudyQueue(courses, courseItems, planningToday),
    [courseItems, courses, planningToday],
  );
  const milestoneSummary = useMemo(() => deriveMilestones(courses, courseItems), [courseItems, courses]);
  const selectedMilestoneSummary = useMemo(
    () => selectedCourse ? deriveMilestones([selectedCourse], selectedItems) : null,
    [selectedCourse, selectedItems],
  );
  const streak = useMemo(
    () => currentStreak(retention.streakDates, dayjs(), breaks, retention.streakFreezeDates || []),
    [breaks, retention.streakDates, retention.streakFreezeDates],
  );

  useEffect(() => {
    const reconciled = reconcileEarnedBadges({ existing: earnedBadges, courses, items: courseItems, streak });
    if (!reconciled.newlyEarned.length) return;
    recordEarnedBadges(reconciled.newlyEarned);
    setBadgeQueue((current) => [...current, ...reconciled.newlyEarned.filter((badge) => !current.some((queued) => queued.id === badge.id))]);
  }, [courseItems, courses, earnedBadges, recordEarnedBadges, streak]);

  useEffect(() => {
    // Keep every enrollment in the account's cohort set. The visible workspace may be
    // narrowed to one term, but switching terms must not erase the user's membership in
    // the other semester's leaderboard.
    void syncLeaderboardAcademicProfile(allCourses, courseItems, earnedBadges).catch(() => {});
  }, [allCourses, courseItems, earnedBadges]);

  useEffect(() => {
    for (const course of courses) {
      if (course.categorySource === "manual") continue;
      const identityHint = courseIdentitySubjectHint({ code: course.code, name: course.name });
      if (identityHint && course.category && course.category.subject !== identityHint) {
        // A recognisable course-code prefix is stronger than a stale AI label.
        // Repair the local course immediately so the course list and leaderboard
        // agree even when classification is offline or still loading.
        const repaired = defaultCourseTaxonomy(identityHint, course.category.level);
        if (repaired) {
          updateCourse(course.id, { category: repaired, categorySource: "ai" });
          continue;
        }
      }
      if (!hasCompleteCourseTaxonomy(course.category) || courseCategoryConflictsWithIdentity({ code: course.code, name: course.name }, course.category)) {
        void classifyCourseOnce(course.id);
      }
    }
  }, [courses, updateCourse]);

  const openNewCourse = () => {
    setEditingCourse(null);
    setCourseSheetOpen(true);
  };

  const startStudyMaterialsSetup = () => {
    setStudyIntroVisible(false);
    const targetCourse = courses.find((course) => !courseSources.some((source) => source.courseId === course.id)) || courses[0];
    if (!targetCourse) {
      addSourceAfterCourseCreateRef.current = true;
      openNewCourse();
      return;
    }
    setActiveTerm(targetCourse.term);
    setWorkspaceView("list");
    setSelectedCourseId(targetCourse.id);
    setSourceOpen(true);
  };

  const openCourseItem = (item?: CourseItem) => {
    setEditingItem(item || null);
    setItemSheetOpen(true);
  };

  const saveCourse = (course: Omit<Course, "id" | "createdAt" | "updatedAt">) => {
    if (editingCourse) {
      updateCourse(editingCourse.id, course);
      setSelectedCourseId(editingCourse.id);
    } else {
      const id = addCourse(course);
      setSelectedCourseId(id);
      void classifyCourseOnce(id);
    }
    trackAnalyticsEvent({
      name: "workspace_course_saved",
      category: "feature",
      feature: "courses",
      screen: "courses",
      target: editingCourse ? "edit" : "create",
      meta: { priority: course.priority || "normal", weeklyStudyHours: course.weeklyStudyHours || 0 },
    });
    setCourseSheetOpen(false);
    haptics.success();
  };

  const publishDates = () => {
    if (!selectedCourse) return;
    const limit = TIERS[tier].limits.activeEvents;
    let created = 0;
    for (const item of approvedDated) {
      if (selectedEvents.some((event) => event.courseItemId === item.id && !event.title.toLowerCase().includes("study"))) continue;
      if (limit >= 0 && events.length + created >= limit) break;
      const draft = courseItemToEvent(selectedCourse, item);
      if (!draft) continue;
      const id = addEvent(draft);
      if (!id) break;
      linkCourseItemEvents(item.id, [id]);
      created += 1;
    }
    setNotice(created ? t("workspace.notice.datesAdded", { count: created }) : t("workspace.notice.nothingNew"));
    trackAnalyticsEvent({ name: "workspace_events_published", category: "feature", feature: "courses", screen: "courses", meta: { created } });
    haptics.success();
  };

  const publishStudyPlan = () => {
    if (!selectedCourse) return;
    const drafts = buildStudyPlan(selectedCourse, selectedItems, events);
    const limit = TIERS[tier].limits.activeEvents;
    let created = 0;
    for (const draft of drafts) {
      if (limit >= 0 && events.length + created >= limit) break;
      const id = addEvent(draft);
      if (!id) break;
      if (draft.courseItemId) linkCourseItemEvents(draft.courseItemId, [id]);
      created += 1;
    }
    setNotice(
      created
        ? t("workspace.notice.studyBlocksBuilt", { count: created })
        : selectedStudyBrief?.recommendations.length
          ? t("workspace.notice.studyPlanCurrent")
          : t("workspace.notice.approveStudyItem")
    );
    trackAnalyticsEvent({ name: "workspace_study_plan_published", category: "feature", feature: "courses", screen: "courses", meta: { created } });
    haptics.success();
  };

  const generateSelectedCourseFlashcards = () => {
    if (!selectedCourse || flashcardsGenerating) return;
    if (!studyTools) {
      setPaywallContext("studyTools");
      setPaywallOpen(true);
      haptics.warning();
      return;
    }
    const aiLimit = TIERS[tier].limits.aiAsksPerMonth;
    if (aiLimit >= 0 && freshUsage().aiAsks >= aiLimit) {
      setPaywallContext(tier === "free" ? "aiAsks" : "aiAsksPro");
      setPaywallOpen(true);
      haptics.warning();
      return;
    }
    const jobId = startFlashcardGeneration(selectedCourse.id, flashcardFocus);
    if (!jobId) {
      setFlashcardsError(t("workspace.flashcards.needSource"));
      haptics.warning();
      return;
    }
    setFlashcardsError("");
    haptics.impact("medium");
  };

  const openFlashcardsForCourse = (courseId: string) => {
    setSelectedCourseId(courseId);
    setWorkspaceView("list");
    setFlashcardsError("");
    setFlashcardFocus({ kind: "all", label: t("flashcards.focusAll") });
    setFlashcardsOpen(true);
  };

  const completeFlashcardSession = ({ sessionId, reviewedCount, correctCount, kind }: { sessionId: string; reviewedCount: number; correctCount: number; kind: "review" | "exam" }) => {
    const course = selectedCourse;
    if (!course) return;
    const amount = flashcardSessionXp(reviewedCount, correctCount);
    trackAnalyticsEvent({
      name: "workspace_flashcard_session_completed",
      category: "feature",
      feature: "courses",
      screen: "courses",
      meta: {
        reviewedCount,
        correctCount,
        accuracyPct: reviewedCount > 0 ? Math.round((correctCount / reviewedCount) * 100) : null,
        kind,
      },
    });
    if (amount <= 0) return;
    void reportXpEvent({
      source: "flashcardSession",
      action: "completed",
      itemId: sessionId,
      timestamp: Date.now(),
      amount,
      categoryKey: leaderboardCategoryKeyForCourse(course) || undefined,
      semesterKey: semesterKeyForCourse(course),
      ...semesterBoundsForItems(course.id, courseItems),
    }).then(({ grantedXp }) => {
      if (grantedXp > 0) setNotice(t("workspace.notice.flashcardXp", { amount: grantedXp }));
    }).catch(() => {});
  };

  const removeCourse = () => {
    if (!selectedCourse || !confirm(t("workspace.confirm.deleteWorkspace", { course: courseLabel(selectedCourse) }))) return;
    deleteCourse(selectedCourse.id);
    setSelectedCourseId(null);
    trackAnalyticsEvent({ name: "workspace_course_deleted", category: "feature", feature: "courses", screen: "courses" });
    haptics.warning();
  };

  const linkEventToSelectedCourse = (event: SchedEvent) => {
    if (!selectedCourse) return;
    updateEvent(event.id, {
      category: "school",
      importCategory: "school",
      importLabel: selectedCourse.code || selectedCourse.name,
      courseId: selectedCourse.id,
      courseAutoLinkSuppressed: undefined,
    });
    setNotice(t("workspace.notice.eventLinked", { event: event.title, course: courseLabel(selectedCourse) }));
    setLinkEventOpen(false);
    trackAnalyticsEvent({ name: "workspace_event_linked", category: "feature", feature: "courses", screen: "courses" });
    haptics.success();
  };

  const unlinkCourseEvent = (event: SchedEvent) => {
    if (!selectedCourse) return;
    updateEvent(event.id, {
      courseId: undefined,
      courseItemId: undefined,
      sourceId: undefined,
      courseComponent: undefined,
      courseSection: undefined,
      courseAutoLinkSuppressed: true,
    });
    setNotice(t("workspace.notice.eventUnlinked", { event: event.title, course: courseLabel(selectedCourse) }));
    trackAnalyticsEvent({ name: "workspace_event_unlinked", category: "feature", feature: "courses", screen: "courses" });
    haptics.warning();
  };

  const deleteCourseEvent = (event: SchedEvent) => {
    if (!confirm(t("workspace.confirm.deleteCalendarEvent", { event: event.title }))) return;
    deleteEvent(event.id);
    setEditingEvent(null);
    setNotice(t("workspace.notice.eventDeleted", { event: event.title }));
    trackAnalyticsEvent({ name: "workspace_event_deleted", category: "feature", feature: "courses", screen: "courses" });
    haptics.warning();
  };

  const saveCourseItemDrafts = (drafts: Omit<CourseItem, "id" | "createdAt">[]): CourseItem[] => {
    const ids = addCourseItems(drafts);
    const now = Date.now();
    const created = drafts.map((draft, index) => ({ ...draft, id: ids[index], createdAt: now }));
    trackAnalyticsEvent({ name: "workspace_item_saved", category: "feature", feature: "courses", screen: "courses", target: "draft_batch", meta: { count: drafts.length } });
    if (selectedCourse) {
      const candidates = findCourseMergeCandidates(t, selectedCourse, created, events);
      if (candidates.length) setMergeCandidates(candidates);
    }
    return created;
  };

  const toggleCourseItemDone = (item: CourseItem) => {
    if (item.status === "done") {
      updateCourseItem(item.id, { status: "approved", completedAt: undefined });
      haptics.impact("light");
      return;
    }
    if (item.status !== "approved") return;
    const completedAt = Date.now();
    const source = courseSources.find((candidate) => candidate.id === item.sourceId);
    const manual = !source || source.type === "manual";
    const amount = xpForCourseItemCompletion(item, completedAt, manual);
    updateCourseItem(item.id, { status: "done", completedAt });
    if (amount > 0) {
      const course = courses.find((candidate) => candidate.id === item.courseId);
      void reportXpEvent({
        source: manual ? "manualItem" : "courseItem",
        action: "completion",
        itemId: item.id,
        timestamp: completedAt,
        amount,
        ...(leaderboardCategoryKeyForCourse(course) ? { categoryKey: leaderboardCategoryKeyForCourse(course)! } : {}),
        ...(course ? { semesterKey: semesterKeyForCourse(course) } : {}),
        ...semesterBoundsForItems(item.courseId, courseItems),
      }).then(({ grantedXp }) => {
        if (grantedXp <= 0) return;
        const nonce = Date.now();
        setXpGain({ itemId: item.id, amount: grantedXp, nonce });
        window.setTimeout(() => setXpGain((current) => current?.nonce === nonce ? null : current), 1700);
      }).catch(() => {});
    }
    haptics.success();
  };

  useEffect(() => {
    if (!selectedCourse || mergeCandidates.length) return;
    const reviewable = selectedItems.filter((item) => item.status !== "dismissed" && !item.createdEventIds?.length);
    const scanKey = [
      selectedCourse.id,
      reviewable.map((item) => `${item.id}:${item.status}:${item.date || ""}:${item.start || ""}`).join("|"),
      selectedEvents.map((event) => `${event.id}:${event.date}:${event.start}:${event.end}:${event.courseItemId || ""}`).join("|"),
    ].join("::");
    if (mergeScanKeyRef.current === scanKey) return;
    mergeScanKeyRef.current = scanKey;
    const candidates = findCourseMergeCandidates(t, selectedCourse, reviewable, events);
    if (candidates.length) setMergeCandidates(candidates);
  }, [events, mergeCandidates.length, selectedCourse, selectedEvents, selectedItems]);

  const mergeCourseCandidate = (candidate: MergeCandidate) => {
    if (!selectedCourse) return;
    const nextStart = minTime(candidate.event.start, candidate.item.start) || candidate.event.start;
    const nextEnd = maxTime(candidate.event.end, candidate.item.end) || candidate.event.end;
    updateEvent(candidate.event.id, {
      title: mergedEventTitle(candidate.event, candidate.item),
      category: "school",
      importCategory: "school",
      importLabel: selectedCourse.code || selectedCourse.name,
      courseId: selectedCourse.id,
      courseItemId: candidate.item.id,
      sourceId: candidate.item.sourceId,
      courseAutoLinkSuppressed: undefined,
      start: nextStart,
      end: nextEnd,
      notes: mergedCourseNotes(t, candidate.event, candidate.item),
    });
    updateCourseItem(candidate.item.id, { status: "approved" });
    linkCourseItemEvents(candidate.item.id, [candidate.event.id]);
    setMergeCandidates((prev) => prev.filter((c) => c.item.id !== candidate.item.id || c.event.id !== candidate.event.id));
    setNotice(t("workspace.notice.itemsMerged", { item: candidate.item.title, event: candidate.event.title }));
    haptics.success();
  };

  const skipCourseCandidate = (candidate: MergeCandidate) => {
    setMergeCandidates((prev) => prev.filter((c) => c.item.id !== candidate.item.id || c.event.id !== candidate.event.id));
    haptics.selection();
  };

  if (selectedCourse) {
    return (
      <div className="app-page app-page-wide space-y-5">
        <div className="flex items-center gap-3">
          <Tap haptic="light" onClick={() => setSelectedCourseId(null)} aria-label={t("workspace.backToWorkspaces")} className="w-10 h-10 rounded-full glass flex items-center justify-center shrink-0">
            <ArrowLeft size={18} />
          </Tap>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-[24px] font-bold tracking-tight truncate">{selectedCourse.code || selectedCourse.name}</h1>
              {selectedCourse.autoCreated && <ImportedBadge />}
            </div>
            <div className="text-[12.5px] truncate" style={{ color: "var(--text-dim)" }}>{selectedCourse.name} · {selectedCourse.term}</div>
          </div>
          <Tap haptic="light" onClick={() => { setEditingCourse(selectedCourse); setCourseSheetOpen(true); }} aria-label={t("workspace.editWorkspace")} className="w-10 h-10 rounded-full glass flex items-center justify-center">
            <Pencil size={16} color="var(--accent-soft)" />
          </Tap>
        </div>

        {notice && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={spring}
            className="rounded-2xl px-4 py-3 flex items-center gap-2 text-[13px] font-semibold"
            style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--fill))", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 28%, transparent)" }}>
            <Check size={15} /> {notice}
          </motion.div>
        )}
        <CourseImportBanner imports={courseImports} onDismiss={dismissCourseImport} />
        <FlashcardGenerationBanner jobs={flashcardGenerationJobs} onDismiss={dismissFlashcardGenerationJob} onOpen={openFlashcardsForCourse} />

        <div className="grid grid-cols-3 gap-2">
          <Metric label={t("workspace.metric.review")} value={selectedItems.filter((item) => item.status === "needsReview").length} />
          <Metric label={t("workspace.metric.approved")} value={approvedDated.length} />
          <Metric label={t("workspace.metric.calendar")} value={selectedEvents.length} />
        </div>

        {selectedMilestoneSummary && (
          <MilestonesPanel summary={selectedMilestoneSummary} badges={earnedBadges.filter((badge) => !badge.courseId || badge.courseId === selectedCourse.id)} courses={courses} />
        )}

        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
          <ActionCard icon={Upload} title={t("workspace.action.addSource")} sub={t("workspace.action.addSourceSub")} onClick={() => setSourceOpen(true)} />
          <ActionCard icon={Plus} title={t("workspace.action.addItem")} sub={t("workspace.action.addItemSub")} onClick={() => openCourseItem()} />
          <ActionCard
            icon={BookMarked}
            tour="tour-workspace-action-flashcards"
            title={t("workspace.action.flashcards")}
            sub={flashcardsGenerating
              ? t("flashcards.buildingDeck")
              : selectedFlashcards.length
                ? t("workspace.action.flashcardsCount", { count: selectedFlashcards.length })
                : t("workspace.action.flashcardsSub")}
            onClick={() => { setFlashcardSession({ kind: "review" }); setFlashcardsError(""); setFlashcardsOpen(true); }}
          />
          <ActionCard
            icon={ClipboardCheck}
            title={t("workspace.action.examMode")}
            sub={examMode ? t("workspace.action.examModeSub") : t("workspace.action.examModeLocked")}
            onClick={() => {
              if (!examMode) {
                setPaywallContext("examMode");
                setPaywallOpen(true);
                haptics.warning();
                return;
              }
              if (!selectedFlashcards.length) {
                setFlashcardSession({ kind: "review" });
                setFlashcardsError(t("flashcards.examNeedsDeck"));
                setFlashcardsOpen(true);
                return;
              }
              setExamSetupOpen(true);
              haptics.impact("light");
            }}
          />
          {(() => { const g = courseGradeWithContract(selectedItems, selectedCourse.gradingContract); return (
            <ActionCard icon={GraduationCap} tour="tour-workspace-action-grades" title={t("grades.title")}
              sub={g.percent == null ? t("workspace.action.trackGrade") : t("workspace.action.gradeSummary", { percent: Math.round(g.percent * 10) / 10, letter: g.letter || "" })}
              onClick={() => openGrades(selectedCourse.id)} />
          ); })()}
          <ActionCard icon={CalendarPlus} title={t("workspace.action.publishDates")} sub={t("workspace.action.publishDatesSub")} onClick={publishDates} />
          <ActionCard icon={ClipboardCheck} title={t("workspace.action.scheduleStudy")} sub={t("workspace.action.scheduleStudySub")} onClick={publishStudyPlan} />
          <ActionCard icon={Link2} title={t("workspace.action.linkEvent")} sub={t("workspace.action.linkEventSub")} onClick={() => setLinkEventOpen(true)} />
        </div>

        {selectedStudyBrief && (
          <AcademicPlanPanel
            brief={selectedStudyBrief}
            color={selectedCourse.color}
            onBuild={publishStudyPlan}
            onOpenGrades={() => openGrades(selectedCourse.id)}
            onOpenItem={(itemId) => {
              const item = selectedItems.find((candidate) => candidate.id === itemId);
              if (item) openCourseItem(item);
            }}
          />
        )}

        <Section title={t("workspace.section.nextUp")} count={nextItems.length}>
          {nextItems.length === 0 ? (
            <EmptyCard text={t("workspace.empty.upcoming")} />
          ) : (
            <ExpandableList initialCount={3} noun={t("workspace.noun.upcomingItems")} className="space-y-2.5">
              {nextItems.map((item) => (
                <CourseItemRow key={item.id} item={item} onClick={() => openCourseItem(item)} onToggleDone={() => toggleCourseItemDone(item)} xpGain={xpGain?.itemId === item.id ? xpGain.amount : undefined} />
              ))}
            </ExpandableList>
          )}
        </Section>

        <Section
          title={t("workspace.section.reviewBoard")}
          count={selectedItems.length}
          defaultOpen={selectedItems.some((item) => item.status === "needsReview")}
        >
          <div>
            {selectedItems.length === 0 ? (
              <EmptyCard text={t("workspace.empty.reviewBoard")} />
            ) : (
              <ExpandableList initialCount={4} noun={t("workspace.noun.reviewItems")} className="space-y-2.5">
                {selectedItems
                  .slice()
                  .sort(sortCourseItems)
                  .map((item) => (
                  <CourseItemRow
                    key={item.id}
                    item={item}
                    onClick={() => openCourseItem(item)}
                    onToggleDone={() => toggleCourseItemDone(item)}
                    xpGain={xpGain?.itemId === item.id ? xpGain.amount : undefined}
                    onApprove={() => updateCourseItem(item.id, { status: "approved" })}
                    onDismiss={() => updateCourseItem(item.id, { status: "dismissed" })}
                  />
                  ))}
              </ExpandableList>
            )}
          </div>
        </Section>

        <Section title={t("workspace.section.sources")} count={selectedSources.length} defaultOpen={false}>
          {selectedSources.length === 0 ? (
            <EmptyCard text={t("workspace.empty.sources")} />
          ) : (
            <ExpandableList initialCount={3} noun={t("workspace.noun.sources")} className="space-y-2">
              {selectedSources.map((source) => (
                <div key={source.id} className="glass rounded-2xl p-3 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
                    <FileText size={16} color="var(--accent-soft)" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[14px] font-semibold truncate">{source.title}</div>
                    <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
                      {sourceTypeLabel(t, source.type)}{source.fileName ? ` · ${source.fileName}` : ""} · {dayjs(source.createdAt).format("MMM D")}
                    </div>
                  </div>
                  <Tap
                    haptic="heavy"
                    aria-label={t("workspace.source.deleteAria", { title: source.title })}
                    onClick={() => {
                      if (!window.confirm(t("workspace.confirm.deleteSource", { title: source.title }))) return;
                      deleteCourseSource(source.id);
                      haptics.success();
                    }}
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                    style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b" }}
                  >
                    <Trash2 size={15} />
                  </Tap>
                </div>
              ))}
            </ExpandableList>
          )}
        </Section>

        {(() => {
          const meetings = courseMeetings(selectedEvents);
          if (meetings.length === 0) return null;
          return (
            <Section title={t("workspace.section.meetings")} count={meetings.length} defaultOpen={false}>
              <ExpandableList initialCount={3} noun={t("workspace.noun.meetings")} className="space-y-2">
                {meetings.map((mtg, i) => (
                  <Tap key={i} haptic="light" onClick={() => {
                    const event = selectedEvents.find((ev) => mtg.eventIds.includes(ev.id));
                    if (event) setEditingEvent(event);
                  }} className="w-full text-left glass rounded-2xl p-3 flex items-center gap-3">
                    <div className="px-2 py-1 rounded-lg text-[10.5px] font-bold shrink-0" style={{ background: `${selectedCourse.color}22`, color: selectedCourse.color }}>
                      {componentAbbr(t, mtg.component)}{mtg.section ? ` ${mtg.section}` : ""}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-semibold truncate">{componentLabel(t, mtg.component)}{mtg.section ? t("workspace.meeting.section", { section: mtg.section }) : ""}</div>
                      <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
                        {formatDays(t, mtg.days)} · {mtg.start}–{mtg.end}{mtg.location ? ` · ${mtg.location}` : ""}
                      </div>
                    </div>
                    <ChevronRight size={16} color="var(--text-dim)" />
                  </Tap>
                ))}
              </ExpandableList>
            </Section>
          );
        })()}

        <Section title={t("workspace.section.linkedEvents")} count={selectedEvents.length} defaultOpen={false}>
          {selectedEvents.length === 0 ? (
            <EmptyCard text={t("workspace.empty.linkedEvents")} />
          ) : (
            <ExpandableList initialCount={4} noun={t("workspace.noun.calendarEvents")} className="space-y-2">
              {selectedEvents.slice().sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).map((event) => (
                <div key={event.id} className="glass rounded-2xl p-3">
                  <Tap haptic="light" onClick={() => setEditingEvent(event)} className="w-full text-left flex items-center gap-3">
                    <div className="w-2 self-stretch rounded-full" style={{ background: selectedCourse.color }} />
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-semibold truncate">{event.title}</div>
                      <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>
                        {dayjs(event.date).format("ddd, MMM D")} · {event.start}-{event.end}
                        {event.location ? ` · ${event.location}` : ""}
                      </div>
                    </div>
                    <ChevronRight size={16} color="var(--text-dim)" />
                  </Tap>
                  <div className="grid grid-cols-3 gap-2 mt-3">
                    <Tap haptic="selection" onClick={() => setEditingEvent(event)} className="py-2 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
                      <Pencil size={13} /> {t("common.edit")}
                    </Tap>
                    <Tap haptic="selection" onClick={() => unlinkCourseEvent(event)} className="py-2 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                      <Unlink2 size={13} /> {t("workspace.unlink")}
                    </Tap>
                    <Tap haptic="heavy" onClick={() => deleteCourseEvent(event)} className="py-2 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "rgba(255,80,80,0.11)", color: "#ff6b6b" }}>
                      <Trash2 size={13} /> {t("import.delete")}
                    </Tap>
                  </div>
                </div>
              ))}
            </ExpandableList>
          )}
        </Section>

        <Tap haptic="heavy" onClick={removeCourse} className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2 mb-2"
          style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b" }}>
          <Trash2 size={15} /> {t("workspace.deleteWorkspace")}
        </Tap>

        <CourseFormSheet open={courseSheetOpen} onClose={() => setCourseSheetOpen(false)} initial={editingCourse} onSave={saveCourse}
          knownTermOptions={termOptions} activeTermDefault={scopedTerm || undefined} />
        <SourceSheet
          open={sourceOpen}
          onClose={() => setSourceOpen(false)}
          course={selectedCourse}
          onSave={(source, { text, file }) => {
            if (!syllabusAi) { setSourceOpen(false); setPaywallContext("syllabusAi"); setPaywallOpen(true); haptics.warning(); return; }
            const sourceId = addCourseSource(source);
            const courseId = selectedCourse.id;
            const courseLabelStr = courseLabel(selectedCourse);
            const jobId = addCourseImport({ courseId, sourceId, courseLabel: courseLabelStr });
            trackAnalyticsEvent({
              name: "workspace_source_added",
              category: "feature",
              feature: "courses",
              screen: "courses",
              target: source.type,
              meta: { hasFile: !!file, hasText: !!text.trim() },
            });
            // Close immediately and read the syllabus in the background — the user can
            // keep using the app (or leave) while it works; results land as review drafts.
            setSourceOpen(false);
            setNotice("");
            haptics.success();
            void runCourseSyllabusImport({
              jobId,
              courseId,
              sourceId,
              courseLabelStr,
              fallbackTitle: source.fileName ? t("workspace.import.reviewFile", { file: source.fileName }) : t("workspace.import.reviewSource"),
              fallbackNote: t("workspace.import.fallbackNote"),
              text,
              file,
            });
          }}
        />
        <CourseItemSheet open={itemSheetOpen} onClose={() => { setItemSheetOpen(false); setEditingItem(null); }} item={editingItem}
          canGrade={TIERS[tier].limits.grades}
          hasGradingContract={!!selectedCourse.gradingContract}
          onGradeUpgrade={() => { setItemSheetOpen(false); setEditingItem(null); openGrades(selectedCourse.id); }}
          onSave={(patch) => {
            const previousWeight = editingItem ? parseWeightPercent(editingItem.weight) : null;
            const nextWeight = parseWeightPercent(patch.weight);
            if (selectedCourse.gradingContract && nextWeight !== previousWeight) {
              updateCourse(selectedCourse.id, { gradingContract: undefined });
            }
            if (editingItem) {
              updateCourseItem(editingItem.id, patch);
            } else {
              const title = patch.title?.trim();
              if (!title) return;
              saveCourseItemDrafts([{
                courseId: selectedCourse.id,
                type: patch.type || "deadline",
                confidence: 1,
                status: patch.status || "needsReview",
                ...patch,
                title,
              }]);
            }
            setItemSheetOpen(false);
            setEditingItem(null);
            trackAnalyticsEvent({
              name: "workspace_item_saved",
              category: "feature",
              feature: "courses",
              screen: "courses",
              target: editingItem ? "edit" : "create",
              meta: { type: patch.type || editingItem?.type || "deadline", status: patch.status || editingItem?.status || "needsReview" },
            });
            haptics.success();
          }}
          onDelete={() => {
            if (!editingItem) return;
            if (!window.confirm(t("workspace.confirm.deleteItem", { title: editingItem.title }))) return;
            deleteCourseItem(editingItem.id);
            setItemSheetOpen(false);
            setEditingItem(null);
            trackAnalyticsEvent({ name: "workspace_item_deleted", category: "feature", feature: "courses", screen: "courses", target: editingItem.type });
            haptics.warning();
          }}
        />
        <EventEditor
          open={!!editingEvent}
          onClose={() => setEditingEvent(null)}
          initial={editingEvent}
          onSave={(event) => {
            if (!editingEvent) return;
            updateEvent(editingEvent.id, event);
            setEditingEvent(null);
            haptics.success();
          }}
          onDelete={() => {
            if (!editingEvent) return;
            deleteCourseEvent(editingEvent);
          }}
        />
        <LinkExistingEventSheet
          open={linkEventOpen}
          onClose={() => setLinkEventOpen(false)}
          course={selectedCourse}
          events={events}
          onLink={linkEventToSelectedCourse}
        />
        <MergeCandidatesSheet
          open={mergeCandidates.length > 0}
          onClose={() => setMergeCandidates([])}
          course={selectedCourse}
          candidates={mergeCandidates}
          onMerge={mergeCourseCandidate}
          onSkip={skipCourseCandidate}
        />
        <ExamModeSetup
          open={examSetupOpen}
          onClose={() => setExamSetupOpen(false)}
          courseName={courseLabel(selectedCourse)}
          availableCards={selectedFlashcards.length}
          onStart={(limit, minutes) => {
            setFlashcardSession({ kind: "exam", limit, minutes });
            setExamSetupOpen(false);
            setFlashcardsError("");
            setFlashcardsOpen(true);
          }}
        />
        <FlashcardReview
          open={flashcardsOpen}
          courseName={courseLabel(selectedCourse)}
          cards={selectedFlashcards}
          generating={flashcardsGenerating}
          error={flashcardsError || (selectedFlashcardJob?.status === "error" ? t("workspace.flashcards.generateError") : "")}
          canGenerate={studyTools}
          onClose={() => setFlashcardsOpen(false)}
          onGenerate={generateSelectedCourseFlashcards}
          focus={flashcardFocus}
          availableTopics={flashcardTopics}
          onFocusChange={setFlashcardFocus}
          onUnlock={() => { setPaywallContext("studyTools"); setPaywallOpen(true); haptics.warning(); }}
          onReview={(cardId, correct, reviewedAt) => reviewFlashcard(cardId, correct, reviewedAt)}
          onEdit={setEditingFlashcard}
          sessionKind={flashcardSession.kind}
          sessionLimit={flashcardSession.limit}
          timeLimitMinutes={flashcardSession.minutes}
          onSessionComplete={completeFlashcardSession}
          onNotUseful={(card, reason) => submitFlashcardFeedback({ card, reason, course: selectedCourse }).then(() => undefined)}
        />
        <FlashcardEditSheet
          card={editingFlashcard}
          onClose={() => setEditingFlashcard(null)}
          onSave={(patch) => {
            if (!editingFlashcard) return;
            updateFlashcard(editingFlashcard.id, patch);
            setNotice(t("flashcards.cardSaved"));
            haptics.success();
          }}
        />
        <Paywall
          open={paywallOpen}
          onClose={() => setPaywallOpen(false)}
          highlight={paywallContext === "aiAsksPro" || paywallContext === "performanceInsights" || paywallContext === "examMode" ? "pro" : "plus"}
          source="courses"
          context={paywallContext}
        />
        <GradesSheet open={gradesOpen} onClose={() => setGradesOpen(false)} initialCourseId={gradesCourseId} />
        <BadgeUnlockCelebration badge={badgeQueue[0]} courses={courses} onClose={() => setBadgeQueue((current) => current.slice(1))} />
      </div>
    );
  }

  if (workspaceView === "milestones") {
    return (
      <AnimatePresence initial={false} mode="wait" custom={workspaceDirection}>
        <motion.div
          key="milestones"
          custom={workspaceDirection}
          variants={workspacePageVariants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={pageTransition}
          className="app-page app-page-wide space-y-5"
        >
        <div className="flex items-center gap-3">
          <Tap haptic="light" onClick={() => setWorkspaceView("list")} aria-label={t("workspace.backToWorkspace")} className="w-10 h-10 rounded-full glass flex items-center justify-center shrink-0">
            <ArrowLeft size={18} />
          </Tap>
          <div className="flex-1 min-w-0">
            <h1 className="text-[24px] font-bold tracking-tight">{t("workspace.milestones.title")}</h1>
            <div className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>{t("workspace.milestones.subtitle")}</div>
          </div>
        </div>
        <MilestonesPanel summary={milestoneSummary} badges={earnedBadges} courses={courses} hideHeader />
        <GradesSheet open={gradesOpen} onClose={() => setGradesOpen(false)} initialCourseId={gradesCourseId} />
        <PomodoroTimer open={pomodoroOpen} onClose={() => setPomodoroOpen(false)} />
        </motion.div>
      </AnimatePresence>
    );
  }

  if (workspaceView === "leaderboard") {
    return (
      <AnimatePresence initial={false} mode="wait" custom={workspaceDirection}>
        <motion.div
          key="leaderboard"
          custom={workspaceDirection}
          variants={workspacePageVariants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={pageTransition}
          className="app-page app-page-wide space-y-5"
        >
        <div className="flex items-center gap-3">
          <Tap haptic="light" onClick={() => setWorkspaceView("list")} aria-label={t("workspace.backToWorkspace")} className="w-10 h-10 rounded-full glass flex items-center justify-center shrink-0">
            <ArrowLeft size={18} />
          </Tap>
          <div className="flex-1 min-w-0">
            <h1 className="text-[24px] font-bold tracking-tight">{t("workspace.leaderboard.title")}</h1>
            <div className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>{t("workspace.leaderboard.subtitle")}</div>
          </div>
        </div>
        <LeaderboardPanel courses={leaderboardCourses} semesterKey={leaderboardTerm} />
        <GradesSheet open={gradesOpen} onClose={() => setGradesOpen(false)} initialCourseId={gradesCourseId} />
        <PomodoroTimer open={pomodoroOpen} onClose={() => setPomodoroOpen(false)} />
        </motion.div>
      </AnimatePresence>
    );
  }

  if (workspaceView === "performance") {
    return (
      <AnimatePresence initial={false} mode="wait" custom={workspaceDirection}>
        <motion.div
          key="performance"
          custom={workspaceDirection}
          variants={workspacePageVariants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={pageTransition}
          className="app-page app-page-wide space-y-5"
        >
        <div className="flex items-center gap-3">
          <Tap haptic="light" onClick={() => setWorkspaceView("list")} aria-label={t("workspace.backToWorkspace")} className="w-10 h-10 rounded-full glass flex items-center justify-center shrink-0">
            <ArrowLeft size={18} />
          </Tap>
          <div className="flex-1 min-w-0">
            <h1 className="text-[24px] font-bold tracking-tight">{t("workspace.performance.title")}</h1>
            <div className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>{t("workspace.performance.subtitle")}</div>
          </div>
        </div>
        <PerformanceAnalytics
          onUnlock={() => { setPaywallContext("studyTools"); setPaywallOpen(true); haptics.warning(); }}
          onQuotaExceeded={(currentTier, quota) => {
            setPaywallContext(quota === "performanceInsights" ? "performanceInsights" : currentTier === "free" ? "aiAsks" : "aiAsksPro");
            setPaywallOpen(true);
          }}
        />
        <Paywall
          open={paywallOpen}
          onClose={() => setPaywallOpen(false)}
          highlight={paywallContext === "aiAsksPro" || paywallContext === "performanceInsights" || paywallContext === "examMode" ? "pro" : "plus"}
          source="courses"
          context={paywallContext}
        />
        <GradesSheet open={gradesOpen} onClose={() => setGradesOpen(false)} initialCourseId={gradesCourseId} />
        <PomodoroTimer open={pomodoroOpen} onClose={() => setPomodoroOpen(false)} />
        </motion.div>
      </AnimatePresence>
    );
  }

  return (
    <AnimatePresence initial={false} mode="wait" custom={workspaceDirection}>
      <motion.div
        key="list"
        custom={workspaceDirection}
        variants={workspacePageVariants}
        initial="enter"
        animate="center"
        exit="exit"
        transition={pageTransition}
        className="app-page app-page-wide space-y-5"
      >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-bold tracking-tight">{t("workspace.studyTitle")}</h1>
          <p className="text-[13px] mt-1 max-w-[34rem]" style={{ color: "var(--text-dim)" }}>
            {t("workspace.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <PomodoroRingButton onOpen={() => setPomodoroOpen(true)} size={44} />
          <Tap haptic="medium" onClick={() => { syncCoursesFromSchedule(); setNotice(t("workspace.notice.synced")); haptics.success(); }}
            className="w-11 h-11 rounded-full glass flex items-center justify-center" aria-label={t("workspace.syncAria")}>
            <RefreshCw size={18} color="var(--accent-soft)" />
          </Tap>
          <Tap haptic="light" onClick={openNewCourse} aria-label={t("workspace.addWorkspace")} className="w-11 h-11 rounded-full flex items-center justify-center"
            style={{ background: "var(--grad)" }}>
            <Plus size={20} color="#fff" />
          </Tap>
        </div>
      </div>

      {notice && (
        <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={spring}
          className="rounded-2xl px-4 py-3 flex items-center gap-2 text-[13px] font-semibold"
          style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--fill))", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 28%, transparent)" }}>
          <Check size={15} /> {notice}
        </motion.div>
      )}
      <CourseImportBanner imports={courseImports} onDismiss={dismissCourseImport} />
      <FlashcardGenerationBanner jobs={flashcardGenerationJobs} onDismiss={dismissFlashcardGenerationJob} onOpen={openFlashcardsForCourse} />

      <AnimatePresence initial={false}>
        {studyIntroVisible && (
          <motion.section
            initial={{ opacity: 0, y: -8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: "auto" }}
            exit={{ opacity: 0, y: -6, height: 0 }}
            className="glass rounded-3xl p-4 overflow-hidden"
            aria-labelledby="study-materials-intro-title"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))" }}><BookMarked size={19} color="var(--accent-soft)" /></div>
              <div className="min-w-0 flex-1">
                <h2 id="study-materials-intro-title" className="text-[14px] font-bold">{t("workspace.studyIntro.title")}</h2>
                <p className="text-[12px] leading-relaxed mt-1" style={{ color: "var(--text-dim)" }}>{t("workspace.studyIntro.body")}</p>
              </div>
              <Tap haptic="light" onClick={() => setStudyIntroVisible(false)} aria-label={t("common.close")} className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}><X size={15} /></Tap>
            </div>
            <div className="flex flex-wrap gap-1.5 mt-3 ml-[52px]">
              {["workspace.studyIntro.syllabus", "workspace.studyIntro.notes", "workspace.studyIntro.exercises"].map((key) => (
                <span key={key} className="rounded-full px-2.5 py-1 text-[10.5px] font-semibold" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t(key)}</span>
              ))}
            </div>
            <div className="flex items-center gap-3 mt-3 ml-[52px]">
              <PrimaryButton onClick={startStudyMaterialsSetup}>{courses.length ? t("workspace.studyIntro.addSource") : t("workspace.studyIntro.addCourse")}</PrimaryButton>
              <Tap haptic="light" onClick={() => setStudyIntroVisible(false)} className="min-h-11 px-2 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("common.later")}</Tap>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* An import guessed a semester for these courses and nobody has confirmed it yet.
          Asked once per term, then never again — see pendingTermSuggestion. */}
      {/* AnimatePresence so resolving the card animates OUT instead of popping away —
          without it the confirmation just vanishes mid-tap, which reads as a glitch. */}
      <AnimatePresence initial={false}>
        {termSuggestion && (
          <TermSuggestionCard
            key={termSuggestion.term}
            suggestion={termSuggestion}
            termOptions={termOptions}
            onResolve={(chosenTerm) => {
              confirmTermSuggestion({
                courseIds: termSuggestion.courseIds,
                suggestedTerm: termSuggestion.term,
                chosenTerm,
              });
              haptics.success();
            }}
          />
        )}
      </AnimatePresence>

      {/* Semester scope, directly above the course list. Always rendered — it is the only
          way to reach a past semester or start a new one, so hiding it when the user happens
          to have a single term left them with no route to either. */}
      <TermPicker
        terms={termOptions}
        activeTerm={scopedTerm}
        onSelect={(term) => { setActiveTerm(term); haptics.selection(); }}
        onCreate={(term) => { addCustomTerm(term); haptics.success(); }}
      />

      {courses.length === 0 ? (
        <div className="glass rounded-3xl p-5 text-center">
          <div className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center mb-3" style={{ background: "var(--fill)" }}>
            <GraduationCap size={25} color="var(--accent-soft)" />
          </div>
          <div className="text-[16px] font-bold">{t("workspace.empty.title")}</div>
          <div className="text-[12.5px] mt-1 mb-4" style={{ color: "var(--text-dim)" }}>
            {t("workspace.empty.subtitle")}
          </div>
          <PrimaryButton onClick={openNewCourse}>{t("workspace.addWorkspace")}</PrimaryButton>
        </div>
      ) : (
        <Section title={t("workspace.yourWorkspaces")} count={courses.length}>
          <ExpandableList initialCount={4} noun={t("workspace.noun.workspaces")} className="space-y-3">
            {courses.map((course) => {
              const items = courseItems.filter((item) => item.courseId === course.id);
              const next = items
                .filter((item) => item.date && item.status !== "dismissed" && dayjs(item.date).isAfter(dayjs().subtract(1, "day")))
                .sort((a, b) => (a.date || "").localeCompare(b.date || ""))[0];
              return (
                <Tap key={course.id} haptic="light" data-tour={`tour-workspace-course-${course.id}`} onClick={() => setSelectedCourseId(course.id)} className="w-full text-left glass rounded-3xl p-4 flex gap-3 items-center">
                  <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `${course.color}22`, color: course.color }}>
                    <BookOpen size={21} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="text-[16px] font-bold truncate">{course.code || course.name}</div>
                      {course.autoCreated && <ImportedBadge />}
                      <div className="text-[11px] shrink-0 ml-auto" style={{ color: "var(--text-dim)" }}>{course.term}</div>
                    </div>
                    <div className="text-[12.5px] truncate" style={{ color: "var(--text-dim)" }}>{course.name}</div>
                    {(() => {
                      const comps = courseComponents(events, course.id);
                      if (comps.length === 0) return null;
                      return (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {comps.map((c) => (
                            <span key={c} className="px-1.5 py-0.5 rounded-md text-[9.5px] font-bold tracking-wide" style={{ background: `${course.color}1f`, color: course.color }}>
                              {componentAbbr(t, c)}
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                    <div className="text-[11.5px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>
                      {t("workspace.course.toReview", { count: items.filter((item) => item.status === "needsReview").length })}
                      {next ? t("workspace.course.next", { title: next.title, date: dayjs(next.date).format("MMM D") }) : ""}
                    </div>
                  </div>
                  <ChevronRight size={18} color="var(--text-dim)" />
                </Tap>
              );
            })}
          </ExpandableList>
        </Section>
      )}

      <div className="pt-1">
        <div className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("workspace.studyTitle")} tools</div>
        <div className="grid grid-cols-3 gap-2">
          <Metric label={t("workspace.metric.workspaces")} value={courses.length} />
          <Metric label={t("workspace.metric.review")} value={pendingCount} />
          <Metric label={t("workspace.metric.sources")} value={courseSources.length} />
        </div>
      </div>

      <WorkspaceTabBar
        active={workspaceView}
        onSelectView={setWorkspaceView}
        onOpenGrades={() => openGrades(null)}
        onOpenPomodoro={() => setPomodoroOpen(true)}
        onOpenMoney={() => onNavigate("money")}
      />

      {workspaceStudyQueue.length > 0 && (
        <WorkspaceStudyQueue
          recommendations={workspaceStudyQueue}
          courses={courses}
          onOpenCourse={setSelectedCourseId}
        />
      )}

      <CourseFormSheet open={courseSheetOpen} onClose={() => setCourseSheetOpen(false)} initial={editingCourse} onSave={saveCourse}
          knownTermOptions={termOptions} activeTermDefault={scopedTerm || undefined} />
      <GradesSheet open={gradesOpen} onClose={() => setGradesOpen(false)} initialCourseId={gradesCourseId} />
      <PomodoroTimer open={pomodoroOpen} onClose={() => setPomodoroOpen(false)} />
      <BadgeUnlockCelebration badge={badgeQueue[0]} courses={courses} onClose={() => setBadgeQueue((current) => current.slice(1))} />
      </motion.div>
    </AnimatePresence>
  );
}

function MilestonesPanel({ summary, badges, courses, hideHeader }: { summary: MilestoneSummary; badges: Badge[]; courses: Course[]; hideHeader?: boolean }) {
  const t = useT();
  const percent = summary.total ? Math.round((summary.done / summary.total) * 100) : 0;
  const typeRows = Object.entries(summary.byType)
    .filter((entry): entry is [CourseItemType, { done: number; total: number }] => !!entry[1]?.total)
    .sort((a, b) => b[1].total - a[1].total);
  return (
    <section className="glass rounded-3xl p-4 overflow-hidden">
      <div className="flex items-center gap-3">
        {!hideHeader && (
          <>
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, #fbbf24 20%, var(--fill))" }}>
              <Trophy size={20} color="#fbbf24" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[15px] font-bold">{t("workspace.milestones.title")}</div>
              <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{t("workspace.milestones.progress", { done: summary.done, total: summary.total })}</div>
            </div>
          </>
        )}
        {hideHeader && (
          <div className="flex-1 min-w-0 text-[12.5px]" style={{ color: "var(--text-dim)" }}>{t("workspace.milestones.progress", { done: summary.done, total: summary.total })}</div>
        )}
        <div className="text-[20px] font-black tabular-nums">{percent}%</div>
      </div>
      <div className="h-2 rounded-full overflow-hidden mt-3" style={{ background: "var(--fill-2)" }}>
        <motion.div initial={{ width: 0 }} animate={{ width: `${percent}%` }} transition={{ ...spring, delay: 0.08 }} className="h-full rounded-full" style={{ background: "var(--grad)" }} />
      </div>

      {typeRows.length > 0 && (
        <div className="flex gap-1.5 flex-wrap mt-3">
          {typeRows.map(([type, count]) => (
            <span key={type} className="px-2 py-1 rounded-lg text-[10.5px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
              {itemTypeLabel(t, type)} {count.done}/{count.total}
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-2 mt-3">
        {summary.courses.filter((course) => course.total > 0).map((course) => (
          <div key={course.courseId} className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="flex items-center gap-2">
              <div className="text-[12.5px] font-bold truncate flex-1">{course.courseLabel}</div>
              {course.allExamsComplete && <span className="text-[9.5px] font-bold px-2 py-1 rounded-full" style={{ background: "rgba(74,222,128,0.14)", color: "#4ade80" }}>{t("workspace.milestones.allExams")}</span>}
              <span className="text-[11px] font-bold tabular-nums" style={{ color: "var(--accent-soft)" }}>{course.done}/{course.total}</span>
            </div>
            {course.grades.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-2">
                {course.grades.map((grade) => (
                  <span key={grade.itemId} className="px-2 py-0.5 rounded-md text-[9.5px]" title={grade.title} style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
                    {grade.title}: <strong style={{ color: "var(--text)" }}>{grade.score}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {badges.length > 0 && (
        <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--card-border)" }}>
          <div className="text-[10.5px] uppercase tracking-wide font-bold mb-2" style={{ color: "var(--text-dim)" }}>{t("workspace.milestones.earnedBadges", { count: badges.length })}</div>
          <ExpandableList initialCount={6} noun={t("workspace.noun.badges")} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {badges.map((badge) => (
              <div key={badge.id} className="rounded-xl p-2.5 flex items-center gap-2" style={{ background: "color-mix(in srgb, #fbbf24 9%, var(--fill))", border: "1px solid color-mix(in srgb, #fbbf24 22%, var(--card-border))" }}>
                <Trophy size={14} color="#fbbf24" className="shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11px] font-bold truncate">{localizedBadgeLabel(t, badge, courses)}</div>
                  <div className="text-[9.5px]" style={{ color: "var(--text-dim)" }}>{dayjs(badge.earnedAt).format("MMM D, YYYY")}</div>
                </div>
              </div>
            ))}
          </ExpandableList>
        </div>
      )}
    </section>
  );
}

function LeaderboardPanel({ courses, semesterKey }: { courses: Course[]; semesterKey: string }) {
  const t = useT();
  const categories = useMemo(() => [...new Map(courses.flatMap((course) => {
    const category = leaderboardCategoryForCourse(course);
    const key = courseCategoryKey(category || undefined);
    return key && category ? [[key, category] as const] : [];
  })).entries()], [courses]);
  const [categoryKey, setCategoryKey] = useState("");
  const [xpWindow, setXpWindow] = useState<XpWindow>("week");
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<LeaderboardEntry | null>(null);
  const [previousOwnRank, setPreviousOwnRank] = useState<number | null>(null);
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const myUid = auth?.currentUser?.uid || "";
  // Accepted connections, so a ranked row can be marked as someone you actually know and
  // the profile sheet opened from here knows the real relationship (it previously passed
  // no connection at all, which made every leaderboard stranger look like a friend).
  const peopleHubData = useStore((s) => s.peopleHubData);
  const acceptedConnections = useMemo(
    () => (peopleHubData?.connections || []).filter((c) => c.status === "accepted"),
    [peopleHubData],
  );
  const friendUids = useMemo(() => new Set(acceptedConnections.map((c) => c.otherUid)), [acceptedConnections]);
  const activeCategory = useMemo(
    () => categories.find(([key]) => key === categoryKey)?.[1] || null,
    [categories, categoryKey],
  );


  useEffect(() => {
    if (!categories.some(([key]) => key === categoryKey)) setCategoryKey(categories[0]?.[0] || "");
  }, [categories, categoryKey]);

  useEffect(() => {
    if (!categoryKey) { setEntries([]); return; }
    let alive = true;
    setLoading(true);
    setError("");
    if (!semesterKey) { setEntries([]); setLoading(false); return; }
    void fetchLeaderboard(categoryKey, xpWindow, semesterKey)
      .then((next) => {
        if (!alive) return;
        const storageKey = `fasti.leaderboard.rank:${myUid}:${categoryKey}:${semesterKey}:${xpWindow}`;
        const stored = typeof localStorage !== "undefined" ? Number(localStorage.getItem(storageKey)) : 0;
        setPreviousOwnRank(Number.isFinite(stored) && stored > 0 ? stored : null);
        setEntries(next);
        const rank = next.findIndex((entry) => entry.uid === myUid) + 1;
        if (rank > 0 && typeof localStorage !== "undefined") window.setTimeout(() => localStorage.setItem(storageKey, String(rank)), 700);
      })
      .catch(() => { if (alive) setError(t("workspace.leaderboard.unavailable")); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [categoryKey, myUid, semesterKey, xpWindow]);

  if (!categories.length) {
    return (
      <section className="glass rounded-3xl p-4 space-y-3" data-tour="tour-leaderboard-ranking">
        <XpLevelSummary />
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}><Trophy size={19} color="var(--accent-soft)" /></div>
          <div><div className="text-[14px] font-bold">{t("workspace.leaderboard.courseTitle")}</div><div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("workspace.leaderboard.classifyHint")}</div></div>
        </div>
      </section>
    );
  }

  return (
    <section className="glass rounded-3xl p-4 overflow-hidden" data-tour="tour-leaderboard-ranking">
      {loading && <div className="flex justify-end"><Spinner size={16} /></div>}
      {/* Collapsing picker rather than a horizontal chip strip. Category labels are
          "Subject · Level" and run long ("Computer Science · Intermediate"), so in a
          scrolling row they were clipped mid-word and collided with each other inside
          this section's overflow-hidden. A single row showing the active category, with
          the full list expanding beneath it, gives every label its own line and full
          width at any text size. */}
      {categories.length > 1 ? (
        <div>
          <Tap
            haptic="selection"
            onClick={() => { setCategoryPickerOpen((open) => !open); haptics.selection(); }}
            ariaExpanded={categoryPickerOpen}
            ariaControls="leaderboard-category-list"
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-left"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}
          >
            <span className="flex-1 min-w-0 text-[12px] font-bold truncate">
              {activeCategory ? `${activeCategory.subject} · ${activeCategory.level}` : t("workspace.leaderboard.courseTitle")}
            </span>
            <motion.span
              className="shrink-0 flex"
              animate={{ rotate: categoryPickerOpen ? 180 : 0 }}
              transition={spring}
            >
              <ChevronDown size={15} color="var(--text-dim)" />
            </motion.span>
          </Tap>
          <AnimatePresence initial={false}>
            {categoryPickerOpen && (
              <motion.div
                id="leaderboard-category-list"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="grid gap-1 pt-1.5">
                  {categories.map(([key, category], i) => {
                    const selected = categoryKey === key;
                    return (
                      // Keyframes, not `initial` — suppressed by the AnimatePresence above.
                      <motion.div
                        key={key}
                        animate={{ opacity: [0, 1], y: [6, 0] }}
                        transition={{ duration: 0.24, delay: i * 0.03, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <Tap
                          haptic="selection"
                          onClick={() => { setCategoryKey(key); setCategoryPickerOpen(false); }}
                          ariaPressed={selected}
                          className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-[11.5px] font-bold"
                          style={{
                            background: selected ? "var(--grad)" : "var(--fill)",
                            color: selected ? "#fff" : "var(--text-dim)",
                          }}
                        >
                          <span className="flex-1 min-w-0 truncate">{category.subject} · {category.level}</span>
                          {selected && (
                            <motion.span className="shrink-0 flex" animate={{ scale: [0.5, 1] }} transition={playfulSpring}>
                              <Check size={13} color="#fff" strokeWidth={3} />
                            </motion.span>
                          )}
                        </Tap>
                      </motion.div>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ) : activeCategory ? (
        <div className="px-3 py-2.5 rounded-xl text-[12px] font-bold truncate" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          {activeCategory.subject} · {activeCategory.level}
        </div>
      ) : null}
      <XpLevelSummary className="mt-3" />
      <div className="grid grid-cols-3 gap-1.5 mt-2">
        {(["week", "month", "semester"] as XpWindow[]).map((option) => (
          <Tap key={option} haptic="selection" onClick={() => setXpWindow(option)} className="py-2 rounded-xl text-[11px] font-bold capitalize" style={{ background: xpWindow === option ? "color-mix(in srgb, var(--accent) 18%, var(--fill))" : "var(--fill)", color: xpWindow === option ? "var(--accent-soft)" : "var(--text-dim)" }}>{xpWindowLabel(t, option)}</Tap>
        ))}
      </div>
      {error ? <div className="text-[12px] mt-3" style={{ color: "#ff8f9b" }}>{error}</div> : entries.length === 0 && !loading ? (
        <div className="rounded-2xl p-4 text-center text-[12px] mt-3" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{t("workspace.leaderboard.empty")}</div>
      ) : (
        <motion.div layout={!isAndroidNative} className="grid gap-2 mt-3">
          <AnimatePresence initial={false}>
            {entries.map((entry, index) => {
              const rank = index + 1;
              const own = entry.uid === myUid;
              // Accepted connections read differently at a glance, so you can spot the
              // people you actually know in a long ranked list without opening each row.
              const isFriend = !own && friendUids.has(entry.uid);
              const oldOffset = own && previousOwnRank ? Math.max(-80, Math.min(80, (previousOwnRank - rank) * 18)) : 0;
              return (
                <motion.button
                  layout={!isAndroidNative}
                  key={entry.uid}
                  initial={own && oldOffset ? { opacity: 0.55, y: oldOffset, scale: 0.97 } : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={spring}
                  onClick={() => setSelected(entry)}
                  className="w-full rounded-2xl p-3 flex items-center gap-3 text-left"
                  style={{
                    background: own
                      ? "color-mix(in srgb, var(--accent) 12%, var(--fill))"
                      : isFriend
                        ? "color-mix(in srgb, #30D158 9%, var(--fill))"
                        : "var(--fill)",
                    border: own
                      ? "1px solid color-mix(in srgb, var(--accent) 34%, var(--card-border))"
                      : isFriend
                        ? "1px solid color-mix(in srgb, #30D158 30%, var(--card-border))"
                        : "1px solid var(--card-border)",
                  }}
                >
                  <div className="w-8 h-8 rounded-xl flex items-center justify-center text-[12px] font-black shrink-0" style={{ background: rank <= 3 ? "color-mix(in srgb, #fbbf24 20%, transparent)" : "var(--fill-2)", color: rank <= 3 ? "#fbbf24" : "var(--text-dim)" }}>#{rank}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13px] font-bold truncate">{entry.displayName}{own ? t("workspace.leaderboard.youSuffix") : ""}</span>
                      {/* Colour alone must not carry the meaning — the icon keeps the
                          friend marker legible for colour-blind users too. */}
                      {isFriend && <UserCheck size={13} color="#30D158" className="shrink-0" aria-label={t("people.connections")} />}
                      {entry.synthetic && <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-bold" style={{ background: "color-mix(in srgb, #fbbf24 15%, transparent)", color: "#fbbf24" }}>{t("workspace.leaderboard.demo")}</span>}
                    </div>
                    {entry.handle && <div className="text-[10.5px] truncate" style={{ color: "var(--text-dim)" }}>@{entry.handle}</div>}
                  </div>
                  <div className="text-right"><div className="text-[16px] font-black tabular-nums">{entry.totalXp}</div><div className="text-[9.5px] font-bold uppercase" style={{ color: "var(--text-dim)" }}>{t("workspace.xp")}</div></div>
                </motion.button>
              );
            })}
          </AnimatePresence>
        </motion.div>
      )}
      <PersonSheet
        open={!!selected}
        profile={selected ? { uid: selected.uid, displayName: selected.displayName, handle: selected.handle || undefined } : null}
        shares={{ owned: [], received: [] }}
        sharingConfig={null}
        onClose={() => setSelected(null)}
        onChanged={() => {}}
        connection={selected ? acceptedConnections.find((c) => c.otherUid === selected.uid) || null : null}
        leaderboardDetail={selected?.detail}
      />
    </section>
  );
}

function BadgeUnlockCelebration({ badge, courses, onClose }: { badge?: Badge; courses: Course[]; onClose: () => void }) {
  const t = useT();
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!badge) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [badge, onClose]);

  return (
    <Portal>
    <AnimatePresence mode="wait">
      {badge && (
        <motion.div
          key={badge.id}
          className="fixed inset-0 z-[140] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-4 sm:p-6"
          style={{ paddingTop: "max(calc(var(--safe-top) + 16px), 16px)", paddingBottom: "max(calc(var(--safe-bottom) + 16px), 16px)", background: "rgba(4,6,14,0.58)", backdropFilter: isAndroidNative ? "none" : "blur(5px)" }}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.08 : 0.18 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="badge-unlock-title"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: reduceMotion ? 8 : 18, scale: reduceMotion ? 1 : 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduceMotion ? 0 : 10, scale: reduceMotion ? 1 : 0.98 }}
            transition={reduceMotion ? { duration: 0.08 } : { type: "spring", stiffness: 420, damping: 34 }}
            className="relative w-full max-w-[360px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-32px)] overflow-y-auto overscroll-contain rounded-[24px] p-5"
            onClick={(event) => event.stopPropagation()}
            style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 24px 60px -28px rgba(0,0,0,0.6)" }}
          >
            <Tap
              haptic="light"
              onClick={onClose}
              ariaLabel={t("common.close")}
              className="absolute right-3 top-3 w-9 h-9 rounded-full flex items-center justify-center"
              style={{ background: "var(--fill)", color: "var(--text-dim)" }}
            >
              <X size={17} strokeWidth={2.2} />
            </Tap>
            <div className="flex items-start gap-3 pr-9">
              <motion.div
                aria-hidden
                initial={{ scale: reduceMotion ? 1 : 0.88, opacity: reduceMotion ? 1 : 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={reduceMotion ? { duration: 0.08 } : { type: "spring", stiffness: 420, damping: 28, delay: 0.06 }}
                className="w-[64px] h-[64px] shrink-0 rounded-[20px] flex items-center justify-center"
                style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 35%, var(--card-border))" }}
              >
                <Trophy size={29} strokeWidth={2.1} color="var(--accent-soft)" />
              </motion.div>
              <div className="min-w-0 pt-0.5">
                <div className="text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>{t("workspace.badge.unlocked")}</div>
                <h2 id="badge-unlock-title" className="text-[22px] leading-tight font-black mt-1 break-words">{localizedBadgeLabel(t, badge, courses)}</h2>
              </div>
            </div>
            <div className="mt-5 pt-4" style={{ borderTop: "1px solid var(--card-border)" }}>
              <Tap
                haptic="medium"
                onClick={onClose}
                className="w-full min-h-[48px] rounded-2xl px-4 py-3 text-[15px] font-semibold flex items-center justify-center"
                style={{ background: "var(--accent-control)", color: "#fff", boxShadow: "0 10px 24px -14px var(--accent)" }}
              >
                {t("common.done")}
              </Tap>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </Portal>
  );
}

function CourseFormSheet({
  open,
  onClose,
  initial,
  onSave,
  knownTermOptions,
  activeTermDefault,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Course | null;
  onSave: (course: Omit<Course, "id" | "createdAt" | "updatedAt">) => void;
  knownTermOptions?: string[];
  activeTermDefault?: string;
}) {
  const t = useT();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [term, setTerm] = useState("");
  const [color, setColor] = useState(COURSE_COLORS[0]);
  const [priority, setPriority] = useState<CoursePriority>("normal");
  const [weeklyStudyHours, setWeeklyStudyHours] = useState(5);
  const [gradeTarget, setGradeTarget] = useState("");
  const [instructor, setInstructor] = useState("");
  const [location, setLocation] = useState("");
  const [categorySubject, setCategorySubject] = useState("");
  const [categorySubcategory, setCategorySubcategory] = useState("");
  const [categorySpecialization, setCategorySpecialization] = useState("");
  const [categoryLevel, setCategoryLevel] = useState("");
  const [termIsCustom, setTermIsCustom] = useState(false);
  // Existing semesters + the calendar-derived previous/current/next, newest first. The
  // course's own term is always included so editing an old course never silently retags it.
  const termChoices = useMemo(() => {
    const merged = new Set<string>([...(knownTermOptions || []), ...suggestedTerms(dayjs().format("YYYY-MM-DD"))]);
    if (term.trim()) merged.add(term.trim());
    return knownTerms([...merged].map((value) => ({ term: value }) as Course));
  }, [knownTermOptions, term]);

  useEffect(() => {
    if (!open) return;
    setCode(initial?.code || "");
    setName(initial?.name || "");
    // New courses default to the CURRENT semester ("Fall 2026"), not a bare year. This is
    // the same inference imports already used — a hand-added course was the only path that
    // produced a year-only term, which then read as its own separate "semester".
    setTerm(initial?.term || activeTermDefault || inferTerm(dayjs().format("YYYY-MM-DD")));
    setTermIsCustom(false);
    setColor(initial?.color || COURSE_COLORS[0]);
    setPriority(initial?.priority || "normal");
    setWeeklyStudyHours(initial?.weeklyStudyHours || 5);
    setGradeTarget(initial?.gradeTarget || "");
    setInstructor(initial?.instructor || "");
    setLocation(initial?.location || "");
    const formCategory = initial?.category && !hasCompleteCourseTaxonomy(initial.category)
      ? defaultCourseTaxonomy(initial.category.subject, initial.category.level)
      : initial?.category;
    setCategorySubject(formCategory?.subject || "");
    setCategorySubcategory(formCategory?.subcategory || "");
    setCategorySpecialization(formCategory?.specialization || "");
    setCategoryLevel(formCategory?.level || "");
  }, [open, initial]);

  const disabled = !name.trim() && !code.trim();
  return (
    <Sheet open={open} onClose={onClose} title={initial ? t("workspace.form.editTitle") : t("workspace.form.newTitle")}>
      <div className="space-y-4 pb-2">
        <div className="grid grid-cols-1 gap-3">
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t("workspace.form.codePlaceholder")} className="course-input" />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("workspace.form.namePlaceholder")} className="course-input" />
          {/* Semester: pick an existing one, a calendar-derived suggestion, or type a new
              name. This is how semesters get created and renamed — a free-text-only field
              made it far too easy to type a near-miss ("Fall2026") and silently split one
              semester into two. */}
          <div className="grid gap-2">
            <select
              value={termIsCustom ? "__custom__" : term}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "__custom__") { setTermIsCustom(true); return; }
                setTermIsCustom(false);
                setTerm(value);
              }}
              className="course-input"
              aria-label={t("workspace.form.termAria")}
            >
              {termChoices.map((option) => <option key={option} value={option}>{option}</option>)}
              <option value="__custom__">{t("workspace.form.termCustom")}</option>
            </select>
            {termIsCustom && (
              <input
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder={t("workspace.form.termPlaceholder")}
                className="course-input"
                aria-label={t("workspace.form.termAria")}
              />
            )}
          </div>
        </div>
        <div>
          <div className="course-label">{t("workspace.form.category")}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select value={categorySubject} onChange={(event) => {
              setCategorySubject(event.target.value);
              setCategorySubcategory("");
              setCategorySpecialization("");
              if (!event.target.value) setCategoryLevel("");
            }} className="course-input" aria-label={t("workspace.form.subjectAria")}>
              <option value="">{t("workspace.form.classifyAuto")}</option>
              {COURSE_SUBJECTS.map((subject) => <option key={subject} value={subject}>{subject}</option>)}
            </select>
            <select
              value={categorySubcategory}
              onChange={(event) => { setCategorySubcategory(event.target.value); setCategorySpecialization(""); }}
              className="course-input"
              aria-label={t("workspace.form.subcategoryAria")}
              disabled={!categorySubject}
            >
              <option value="">{t("workspace.form.chooseSubcategory")}</option>
              {courseSubcategories(categorySubject).map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
            </select>
            <select
              value={categorySpecialization}
              onChange={(event) => setCategorySpecialization(event.target.value)}
              className="course-input"
              aria-label={t("workspace.form.specializationAria")}
              disabled={!categorySubcategory}
            >
              <option value="">{t("workspace.form.chooseSpecialization")}</option>
              {courseSpecializations(categorySubject, categorySubcategory).map((specialization) => <option key={specialization} value={specialization}>{specialization}</option>)}
            </select>
            <select value={categoryLevel} onChange={(event) => setCategoryLevel(event.target.value)} className="course-input" aria-label={t("workspace.form.levelAria")}>
              <option value="">{t("workspace.form.chooseLevel")}</option>
              {COURSE_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
            </select>
          </div>
          <div className="text-[11px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("workspace.form.categoryHint")}</div>
        </div>
        <div>
          <div className="course-label">{t("workspace.form.color")}</div>
          <div className="grid grid-cols-8 gap-2">
            {COURSE_COLORS.map((c) => (
              <Tap key={c} haptic="selection" onClick={() => setColor(c)}
                className="h-9 rounded-xl flex items-center justify-center"
                style={{ background: c, boxShadow: color === c ? `0 0 0 3px ${c}55` : "none" }}>
                {color === c && <Check size={15} color="#fff" />}
              </Tap>
            ))}
          </div>
        </div>
        <div>
          <div className="course-label">{t("editor.priority")}</div>
          <div className="grid grid-cols-3 gap-2">
            {PRIORITIES.map((p) => (
              <Chip key={p} active={priority === p} onClick={() => setPriority(p)}>{coursePriorityLabel(t, p)}</Chip>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block min-w-0">
            <div className="course-label">{t("workspace.form.studyHours")}</div>
            <input type="number" min="0" step="0.5" value={weeklyStudyHours} onChange={(e) => setWeeklyStudyHours(Math.max(0, Number(e.target.value)))} className="course-input" />
          </label>
          <label className="block min-w-0">
            <div className="course-label">{t("workspace.form.targetGrade")}</div>
            <input value={gradeTarget} onChange={(e) => setGradeTarget(e.target.value)} placeholder={t("workspace.form.targetGradePlaceholder")} className="course-input" />
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3">
          <input value={instructor} onChange={(e) => setInstructor(e.target.value)} placeholder={t("workspace.form.instructorPlaceholder")} className="course-input" />
          <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t("workspace.form.locationPlaceholder")} className="course-input" />
        </div>
        <PrimaryButton disabled={disabled || (!!categorySubject !== !!categoryLevel) || (!!categorySubject && (!categorySubcategory || !categorySpecialization))} onClick={() => {
          const category = validateCourseCategoryResponse({
            subject: categorySubject,
            subcategory: categorySubcategory,
            specialization: categorySpecialization,
            level: categoryLevel,
            evidenceSource: "courseIdentity",
          }) || undefined;
          const categoryChanged = !!category && (
            category.subject !== initial?.category?.subject
            || category.subcategory !== initial?.category?.subcategory
            || category.specialization !== initial?.category?.specialization
            || category.level !== initial?.category?.level
          );
          onSave({
            code: cleanCourseCode(code),
            name: name.trim() || cleanCourseCode(code),
            term: term.trim() || dayjs().format("YYYY"),
            color,
            priority,
            weeklyStudyHours,
            gradeTarget: gradeTarget.trim() || undefined,
            instructor: instructor.trim() || undefined,
            location: location.trim() || undefined,
            category,
            categorySource: category ? (categoryChanged ? "manual" : initial?.categorySource) : undefined,
          });
        }}>
          {initial ? t("workspace.form.save") : t("workspace.form.create")}
        </PrimaryButton>
      </div>
      <CourseStyles />
    </Sheet>
  );
}

function SourceSheet({
  open,
  onClose,
  course,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  course: Course;
  onSave: (source: Omit<CourseSource, "id" | "createdAt">, payload: { text: string; file?: File }) => void | Promise<void>;
}) {
  const t = useT();
  const [type, setType] = useState<CourseSourceType>("syllabus");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileNote, setFileNote] = useState("");
  const [fileObj, setFileObj] = useState<File | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const submitLocked = useRef(false);

  useEffect(() => {
    if (!open) return;
    setType("syllabus");
    setTitle("");
    setText("");
    setFileName("");
    setFileNote("");
    setFileObj(undefined);
    setBusy(false);
    submitLocked.current = false;
  }, [open]);

  const pickFile = async (file?: File) => {
    if (!file) return;
    setFileName(file.name);
    setTitle((prev) => prev || file.name.replace(/\.[^.]+$/, ""));
    if (file.type.startsWith("text/") || /\.(txt|csv|md|ics)$/i.test(file.name)) {
      setText(await file.text());
      setFileNote(t("workspace.source.textLoaded"));
      setFileObj(undefined); // we already have the text
    } else {
      setFileObj(file); // image / PDF → send to the AI directly
      setFileNote(t("workspace.source.fileReady"));
    }
  };

  const submit = async () => {
    if (busy || submitLocked.current) return;
    submitLocked.current = true;
    setBusy(true);
    haptics.impact("medium");
    try {
      await onSave(
        { courseId: course.id, type, title: title.trim() || sourceTypeLabel(t, type), fileName: fileName || undefined, rawText: text.trim() || undefined },
        { text, file: fileObj }
      );
    } finally {
      setBusy(false);
    }
  };
  const canSubmit = !!fileObj || !!text.trim();

  return (
    <Sheet open={open} onClose={onClose} title={t("workspace.source.addTo", { course: course.code || course.name })}>
      <div className="space-y-4 pb-2">
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(112px, 1fr))" }}>
          {SOURCE_TYPES.map((s) => <Chip key={s} active={type === s} onClick={() => setType(s)}>{sourceTypeLabel(t, s)}</Chip>)}
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("workspace.source.titlePlaceholder")} className="course-input" />
        <label className="w-full rounded-2xl p-4 flex items-center gap-3 cursor-pointer" style={{ background: "var(--fill)", border: "1px dashed var(--card-border)" }}>
          <Upload size={18} color="var(--accent-soft)" />
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold truncate">{fileName || t("import.chooseFile")}</div>
            <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{fileNote || t("workspace.source.fileHint")}</div>
          </div>
          <input type="file" accept=".txt,.csv,.md,.ics,.pdf,image/*" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
        </label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("workspace.source.textPlaceholder")}
          rows={7}
          className="course-input resize-none"
        />
        <PrimaryButton disabled={!canSubmit || busy} loading={busy} onClick={submit}>
          <span className="inline-flex items-center justify-center gap-2">
            {busy ? <><Spinner size={15} /> {t("workspace.source.reading")}</> : <><FileText size={15} /> {t("workspace.source.read")}</>}
          </span>
        </PrimaryButton>
        <div className="text-[11.5px] text-center" style={{ color: "var(--text-dim)" }}>
          {t("workspace.source.explainer")}
        </div>
      </div>
      <CourseStyles />
    </Sheet>
  );
}

function CourseItemSheet({
  open,
  onClose,
  item,
  canGrade,
  hasGradingContract,
  onGradeUpgrade,
  onSave,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  item: CourseItem | null;
  canGrade: boolean;
  hasGradingContract: boolean;
  onGradeUpgrade: () => void;
  onSave: (patch: Partial<CourseItem>) => void;
  onDelete: () => void;
}) {
  const t = useT();
  const [type, setType] = useState<CourseItemType>("deadline");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [recurrence, setRecurrence] = useState<Recurrence>("none");
  const [status, setStatus] = useState<CourseItemStatus>("needsReview");
  const [notes, setNotes] = useState("");
  const [weight, setWeight] = useState("");
  const [score, setScore] = useState("");
  const [topics, setTopics] = useState("");
  const [mastery, setMastery] = useState(55);
  const [estimatedMinutes, setEstimatedMinutes] = useState("");
  const [practicePrompts, setPracticePrompts] = useState("");
  const [milestone, setMilestone] = useState("");

  useEffect(() => {
    if (!open) return;
    if (!item) {
      setType("deadline");
      setTitle("");
      setDate("");
      setStart("");
      setEnd("");
      setRecurrence("none");
      setStatus("needsReview");
      setNotes("");
      setWeight("");
      setScore("");
      setTopics("");
      setMastery(55);
      setEstimatedMinutes("");
      setPracticePrompts("");
      setMilestone("");
      return;
    }
    setType(item.type);
    setTitle(item.title);
    setDate(item.date || "");
    setStart(item.start || "");
    setEnd(item.end || "");
    setRecurrence(item.recurrence || "none");
    setStatus(item.status);
    setNotes(item.notes || "");
    setWeight(item.weight ? String(parseWeightPercent(item.weight) ?? "") : "");
    setScore(item.score || "");
    setTopics((item.topics || []).join(", "));
    setMastery(Number.isFinite(item.mastery) ? Math.max(0, Math.min(100, Number(item.mastery))) : 55);
    setEstimatedMinutes(item.estimatedMinutes ? String(item.estimatedMinutes) : "");
    setPracticePrompts((item.practicePrompts || []).join("\n"));
    setMilestone(item.milestone || "");
  }, [open, item]);
  // Grade metadata is meaningful only for graded work (assignments/exams/quizzes/labs).
  const gradable = type === "deadline" || type === "exam" || type === "quiz" || type === "lab" || type === "grading";
  const studyRelevant = type === "deadline" || type === "exam" || type === "quiz" || type === "reading" || type === "topic";
  const parsedWeight = weight.trim() ? parseWeightPercent(weight) : null;
  const weightInvalid = gradable && !!weight.trim() && parsedWeight == null;
  const scoreInvalid = gradable && canGrade && !!score.trim() && parseScorePercent(score) == null;

  return (
    <Sheet open={open} onClose={onClose} title={item ? t("workspace.item.editTitle") : t("workspace.item.addTitle")}>
      <div className="space-y-4 pb-2">
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(102px, 1fr))" }}>
          {ITEM_TYPES.map((it) => <Chip key={it} active={type === it} onClick={() => setType(it)}>{itemTypeLabel(t, it)}</Chip>)}
        </div>
        <input aria-label={t("workspace.item.title")} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("workspace.item.title")} className="course-input" />
        <div className="grid grid-cols-2 gap-3">
          <input aria-label={t("workspace.item.dateAria")} type="date" value={date} onChange={(e) => setDate(e.target.value)} className="course-input col-span-2" />
          <input aria-label={t("workspace.item.startAria")} type="time" value={start} onChange={(e) => setStart(e.target.value)} className="course-input" />
          <input aria-label={t("workspace.item.endAria")} type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="course-input" />
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["none", "weekly", "monthly"] as Recurrence[]).map((r) => <Chip key={r} active={recurrence === r} onClick={() => setRecurrence(r)}>{recurrenceLabel(t, r)}</Chip>)}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["needsReview", "approved", "dismissed"] as CourseItemStatus[]).map((s) => <Chip key={s} active={status === s} onClick={() => setStatus(s)}>{statusLabel(t, s)}</Chip>)}
        </div>
        {gradable && (
          <div>
            <div className="course-label mb-1.5 flex items-center gap-1.5"><GraduationCap size={13} color="var(--accent-soft)" /> {t("workspace.item.grade")}</div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <input aria-label={t("workspace.item.weightAria")} value={weight} onChange={(e) => setWeight(e.target.value)} inputMode="decimal" placeholder={t("workspace.item.weightPlaceholder")} className="course-input" />
              </div>
              {canGrade ? (
                <input aria-label={t("workspace.item.scoreAria")} value={score} onChange={(e) => setScore(e.target.value)} inputMode="text" placeholder={t("workspace.item.scorePlaceholder")} className="course-input" />
              ) : (
                <Tap haptic="medium" onClick={onGradeUpgrade} className="course-input flex items-center justify-center gap-1.5" style={{ color: "var(--accent-soft)" }}>
                  <Lock size={13} /> <span className="text-[12.5px] font-semibold">{t("workspace.item.scorePlus")}</span>
                </Tap>
              )}
            </div>
            <div className="text-[10.5px] mt-1" style={{ color: "var(--text-dim)" }}>{t("workspace.item.weightHint")}</div>
            {(weightInvalid || scoreInvalid) && (
              <div role="alert" className="text-[10.5px] mt-1.5" style={{ color: "#ff8f8f" }}>
                {weightInvalid ? t("workspace.item.weightError") : t("workspace.item.scoreError")}
              </div>
            )}
            {hasGradingContract && (
              <div className="text-[10.5px] mt-1.5 rounded-xl px-2.5 py-2" style={{ color: "#ffcf70", background: "rgba(255,180,84,0.10)", border: "1px solid rgba(255,180,84,0.25)" }}>
                {t("workspace.item.gradingRule")}
              </div>
            )}
          </div>
        )}
        {studyRelevant && (
          <div className="space-y-3 rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="course-label mb-0 flex items-center gap-1.5">
              <Target size={13} color="var(--accent-soft)" /> {t("workspace.item.studyGuidance")}
            </div>
            <input
              value={topics}
              onChange={(e) => setTopics(e.target.value)}
              placeholder={t("workspace.item.topicsPlaceholder")}
              className="course-input"
            />
            <input
              value={milestone}
              onChange={(e) => setMilestone(e.target.value)}
              placeholder={t("workspace.item.milestonePlaceholder")}
              className="course-input"
            />
            <div className="grid grid-cols-[1fr_minmax(118px,0.55fr)] gap-3 items-end">
              <label className="block min-w-0">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold mb-2" style={{ color: "var(--text-dim)" }}>
                  <span>{t("workspace.item.currentConfidence")}</span>
                  <span className="tabular-nums" style={{ color: "var(--accent-soft)" }}>{mastery}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={mastery}
                  onChange={(e) => setMastery(Number(e.target.value))}
                  className="w-full accent-[var(--accent)]"
                />
              </label>
              <label className="block min-w-0">
                <div className="text-[11px] font-semibold mb-2" style={{ color: "var(--text-dim)" }}>{t("workspace.item.effortMinutes")}</div>
                <input
                  type="number"
                  min="25"
                  max="900"
                  step="5"
                  value={estimatedMinutes}
                  onChange={(e) => setEstimatedMinutes(e.target.value)}
                  placeholder={t("workspace.item.auto")}
                  className="course-input"
                />
              </label>
            </div>
            <textarea
              value={practicePrompts}
              onChange={(e) => setPracticePrompts(e.target.value)}
              rows={3}
              placeholder={t("workspace.item.practicePlaceholder")}
              className="course-input resize-none"
            />
            <div className="text-[10.5px]" style={{ color: "var(--text-dim)" }}>
              {t("workspace.item.practiceHint")}
            </div>
          </div>
        )}
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder={t("editor.notes")} className="course-input resize-none" />
        <div className="flex gap-3">
          {item && (
            <Tap haptic="heavy" onClick={onDelete} aria-label={t("workspace.item.deleteAria", { title: item.title })} className="px-4 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,80,80,0.14)", border: "1px solid rgba(255,80,80,0.4)" }}>
              <Trash2 size={18} color="#ff6b6b" />
            </Tap>
          )}
          <div className="flex-1">
            <PrimaryButton disabled={!title.trim() || weightInvalid || scoreInvalid} onClick={() => onSave({
              type,
              title: title.trim(),
              date: date || undefined,
              start: start || undefined,
              end: end || undefined,
              recurrence,
              status,
              notes: notes.trim() || undefined,
              ...(studyRelevant ? {
                topics: topics.split(/[,;\n]/).map((value) => value.trim()).filter(Boolean).slice(0, 12),
                mastery: Math.max(0, Math.min(100, Math.round(mastery))),
                estimatedMinutes: estimatedMinutes.trim()
                  ? Math.max(25, Math.min(900, Math.round(Number(estimatedMinutes) || 0)))
                  : undefined,
                practicePrompts: practicePrompts.split("\n").map((value) => value.trim()).filter(Boolean).slice(0, 8),
                milestone: milestone.trim() || undefined,
              } : {}),
              ...(gradable ? {
                weight: parsedWeight != null ? `${parsedWeight}%` : undefined,
                ...(canGrade ? { score: score.trim() || undefined } : {}),
              } : { weight: undefined, score: undefined }),
            })}>
              {item ? t("workspace.item.save") : t("workspace.action.addItem")}
            </PrimaryButton>
          </div>
        </div>
      </div>
      <CourseStyles />
    </Sheet>
  );
}

function LinkExistingEventSheet({
  open,
  onClose,
  course,
  events,
  onLink,
}: {
  open: boolean;
  onClose: () => void;
  course: Course;
  events: SchedEvent[];
  onLink: (event: SchedEvent) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const q = query.trim().toLowerCase();
  const candidates = useMemo(
    () => events
      .filter((event) => !event.cancelled && event.courseId !== course.id)
      .filter((event) => {
        if (!q) return true;
        return [event.title, event.location, event.importLabel, event.notes]
          .filter(Boolean)
          .some((value) => value!.toLowerCase().includes(q));
      })
      .sort((a, b) => {
        const schoolFirst = Number(b.category === "school") - Number(a.category === "school");
        if (schoolFirst) return schoolFirst;
        return (a.date + a.start).localeCompare(b.date + b.start);
      })
      .slice(0, 40),
    [course.id, events, q]
  );

  return (
    <Sheet open={open} onClose={onClose} title={t("workspace.link.title", { course: course.code || course.name })}>
      <div className="space-y-4 pb-2">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" color="var(--text-dim)" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("workspace.link.searchPlaceholder")} className="course-input pl-9" />
        </div>
        {candidates.length === 0 ? (
          <EmptyCard text={t("workspace.link.empty")} />
        ) : (
          <div className="space-y-2 max-h-[52vh] overflow-y-auto no-scrollbar">
            {candidates.map((event) => (
              <Tap key={event.id} haptic="selection" onClick={() => onLink(event)} className="w-full text-left glass rounded-2xl p-3 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)", color: event.category === "school" ? course.color : "var(--accent-soft)" }}>
                  <Link2 size={16} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[14px] font-semibold truncate">{event.title}</div>
                  <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
                    {dayjs(event.date).format("ddd, MMM D")} · {event.start}-{event.end}
                    {event.courseId ? t("workspace.link.elsewhereSuffix") : event.importLabel ? ` · ${event.importLabel}` : ""}
                  </div>
                </div>
                <ChevronRight size={16} color="var(--text-dim)" />
              </Tap>
            ))}
          </div>
        )}
      </div>
      <CourseStyles />
    </Sheet>
  );
}

function MergeCandidatesSheet({
  open,
  onClose,
  course,
  candidates,
  onMerge,
  onSkip,
}: {
  open: boolean;
  onClose: () => void;
  course: Course;
  candidates: MergeCandidate[];
  onMerge: (candidate: MergeCandidate) => void;
  onSkip: (candidate: MergeCandidate) => void;
}) {
  const t = useT();
  return (
    <Sheet open={open} onClose={onClose} title={t("workspace.merge.title", { course: course.code || course.name })}>
      <div className="space-y-3 pb-2">
        <div className="rounded-2xl p-3 text-[12.5px] leading-snug" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
          {t("workspace.merge.explainer")}
        </div>
        {candidates.map((candidate) => (
          <div key={`${candidate.item.id}:${candidate.event.id}`} className="glass rounded-2xl p-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${course.color}22`, color: course.color }}>
                <GitMerge size={16} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-bold truncate">{candidate.item.title}</div>
                <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>
                  {candidate.item.date ? dayjs(candidate.item.date).format("ddd, MMM D") : t("workspace.noDate")}
                  {candidate.item.start ? ` · ${candidate.item.start}${candidate.item.end ? `-${candidate.item.end}` : ""}` : ""}
                </div>
                <div className="mt-2 rounded-xl p-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                  <div className="text-[12.5px] font-semibold truncate">{candidate.event.title}</div>
                  <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>
                    {dayjs(candidate.event.date).format("ddd, MMM D")} · {candidate.event.start}-{candidate.event.end}
                    {candidate.event.location ? ` · ${candidate.event.location}` : ""}
                  </div>
                </div>
                <div className="text-[10.5px] mt-2 font-semibold" style={{ color: "var(--accent-soft)" }}>
                  {candidate.reason}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <Tap haptic="medium" onClick={() => onMerge(candidate)} className="py-2 rounded-xl text-[12px] font-bold flex items-center justify-center gap-1.5" style={{ background: "var(--grad)", color: "#fff" }}>
                <GitMerge size={13} /> {t("workspace.merge.action")}
              </Tap>
              <Tap haptic="selection" onClick={() => onSkip(candidate)} className="py-2 rounded-xl text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                {t("pomodoro.skip")}
              </Tap>
            </div>
          </div>
        ))}
      </div>
      <CourseStyles />
    </Sheet>
  );
}

function CourseItemRow({
  item,
  onClick,
  onApprove,
  onDismiss,
  onToggleDone,
  xpGain,
}: {
  item: CourseItem;
  onClick: () => void;
  onApprove?: () => void;
  onDismiss?: () => void;
  onToggleDone?: () => void;
  xpGain?: number;
}) {
  const t = useT();
  const tone = item.status === "done" ? "#22c55e" : item.status === "approved" ? "#4ade80" : item.status === "dismissed" ? "#ff6b6b" : "var(--accent-soft)";
  return (
    <motion.div
      role="button"
      tabIndex={0}
      whileTap={{ scale: 0.985 }}
      transition={spring}
      onClick={() => {
        haptics.impact("light");
        onClick();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        haptics.impact("light");
        onClick();
      }}
      className="w-full text-left glass rounded-2xl p-3 flex gap-3 items-center"
    >
      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)", color: tone }}>
        {item.type === "grading" ? <Layers size={17} /> : item.status === "approved" || item.status === "done" ? <ClipboardCheck size={17} /> : <FileText size={17} />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13.5px] font-bold truncate">{item.title}</span>
          <span className="text-[10px] rounded-full px-2 py-0.5 shrink-0" style={{ background: "var(--fill)", color: tone }}>{itemTypeLabel(t, item.type)}</span>
          {parseWeightPercent(item.weight) != null && (
            <span className="text-[10px] font-bold rounded-full px-2 py-0.5 shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }} title={t("workspace.item.gradeShareTitle")}>
              {t("workspace.item.gradeShare", { weight: Math.round(parseWeightPercent(item.weight)!) })}
            </span>
          )}
        </div>
        <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
          {item.date ? dayjs(item.date).format("ddd, MMM D") : t("workspace.noDateYet")}
          {item.start ? ` · ${item.start}${item.end ? `-${item.end}` : ""}` : ""}
          {` · ${Math.round(item.confidence * 100)}%`}
        </div>
      </div>
      {(item.status === "approved" || item.status === "done") && onToggleDone && (
        <div className="relative shrink-0" onClick={(event) => event.stopPropagation()}>
          <Tap
            haptic="medium"
            onClick={onToggleDone}
            aria-label={item.status === "done" ? t("workspace.item.markNotDoneAria", { title: item.title }) : t("workspace.item.markDoneAria", { title: item.title })}
            className="w-9 h-9 rounded-full flex items-center justify-center"
            style={{ background: item.status === "done" ? "var(--grad)" : "var(--fill-2)", border: "1px solid var(--card-border)" }}
          >
            <motion.span animate={item.status === "done" ? { scale: [0.7, 1.18, 1] } : { scale: 1 }} transition={spring}>
              <Check size={16} color={item.status === "done" ? "#fff" : "var(--text-dim)"} />
            </motion.span>
          </Tap>
          <AnimatePresence>
            {xpGain != null && xpGain > 0 && (
              <motion.span
                key={xpGain}
                initial={{ opacity: 0, y: 8, scale: 0.45 }}
                animate={{ opacity: 1, y: -24, scale: 1 }}
                exit={{ opacity: 0, y: -42, scale: 0.88 }}
                transition={{ ...spring, opacity: { duration: 0.22 } }}
                className="absolute left-1/2 -translate-x-1/2 top-0 whitespace-nowrap pointer-events-none px-2 py-1 rounded-full text-[11px] font-black"
                style={{ background: "var(--grad)", color: "#fff", boxShadow: "0 8px 24px -10px var(--accent)" }}
              >
                +{xpGain} {t("workspace.xp")}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      )}
      {item.status === "needsReview" && (onApprove || onDismiss) && (
        <div className="flex gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          <Tap haptic="selection" onClick={onApprove} aria-label={t("workspace.item.approveAria", { title: item.title })} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(74,222,128,0.15)" }}>
            <Check size={15} color="#4ade80" />
          </Tap>
          <Tap haptic="selection" onClick={onDismiss} aria-label={t("workspace.item.dismissAria", { title: item.title })} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(255,80,80,0.12)" }}>
            <X size={15} color="#ff6b6b" />
          </Tap>
        </div>
      )}
    </motion.div>
  );
}

function ImportedBadge() {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold tracking-wide shrink-0"
      style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>
      <Layers size={9} /> {t("workspace.imported")}
    </span>
  );
}

const PRESSURE_TONE: Record<CourseStudyBrief["pressure"]["level"], string> = {
  unknown: "var(--accent-soft)",
  steady: "#25c6b8",
  attention: "#f5b942",
  high: "#ff8a4c",
  critical: "#ff6678",
  secured: "#4ade80",
};

function durationLabel(t: Translator, minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return t("workspace.duration.minutes", { minutes });
  if (!remainder) return t("workspace.duration.hours", { hours });
  return t("workspace.duration.hoursMinutes", { hours, minutes: remainder });
}

function dueLabel(t: Translator, recommendation: StudyRecommendation) {
  if (recommendation.daysLeft === 0) return t("home.today");
  if (recommendation.daysLeft === 1) return t("home.tomorrow");
  return dayjs(recommendation.dueDate).format("MMM D");
}

function AcademicPlanPanel({
  brief,
  color,
  onBuild,
  onOpenGrades,
  onOpenItem,
}: {
  brief: CourseStudyBrief;
  color: string;
  onBuild: () => void;
  onOpenGrades: () => void;
  onOpenItem: (itemId: string) => void;
}) {
  const t = useT();
  const top = brief.recommendations[0];
  const pressureTone = PRESSURE_TONE[brief.pressure.level];
  const [expanded, setExpanded] = useState(true);
  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="glass rounded-3xl overflow-hidden"
      style={{ borderColor: `color-mix(in srgb, ${color} 40%, var(--card-border))` }}
    >
      <Tap
        haptic="selection"
        onClick={() => setExpanded((value) => !value)}
        className="w-full p-4 flex items-start gap-3 text-left"
        style={{ background: `color-mix(in srgb, ${pressureTone} 9%, transparent)` }}
        aria-expanded={expanded}
        aria-label={expanded ? t("workspace.plan.collapseAria") : t("workspace.plan.expandAria")}
      >
        <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${pressureTone} 18%, var(--fill))` }}>
          <Gauge size={18} color={pressureTone} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[10.5px] uppercase tracking-wide font-bold" style={{ color: pressureTone }}>{t("workspace.plan.gradePressure")}</div>
          <div className="text-[15px] font-bold mt-0.5">{brief.pressure.headline}</div>
          {expanded && <div className="text-[11.5px] mt-1 leading-relaxed" style={{ color: "var(--text-dim)" }}>{brief.pressure.detail}</div>}
        </div>
        <div className="h-8 px-2.5 rounded-xl flex items-center gap-1 text-[10.5px] font-bold shrink-0" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
          {expanded ? t("workspace.less") : t("workspace.more")}
          <ChevronDown size={14} style={{ transform: expanded ? "rotate(180deg)" : undefined, transition: "transform 180ms ease" }} />
        </div>
      </Tap>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="academic-plan-details"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            style={{ overflow: "hidden" }}
          >
            <div className="h-px" style={{ background: "var(--card-border)" }} />
            {top ? (
        <div className="p-4">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide font-bold" style={{ color }}>
              <Target size={14} /> {t("workspace.plan.studyFirst")}
            </div>
            <span className="text-[10.5px] font-bold px-2 py-1 rounded-full tabular-nums" style={{ background: `color-mix(in srgb, ${color} 16%, var(--fill))`, color }}>
              {t("workspace.plan.priorityScore", { score: top.score })}
            </span>
          </div>
          <Tap haptic="light" onClick={() => onOpenItem(top.courseItemId)} className="w-full text-left">
            <div className="flex items-start gap-3">
              <div className="w-1 self-stretch min-h-16 rounded-full shrink-0" style={{ background: color }} />
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[16px] font-bold truncate">{top.title}</div>
                    <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>
                      {t("workspace.plan.itemSummary", { due: dueLabel(t, top), duration: durationLabel(t, top.estimatedMinutes), confidence: top.masteryKnown ? t("workspace.plan.confidence", { percent: top.mastery }) : t("workspace.plan.confidenceUnset") })}
                    </div>
                  </div>
                  <ChevronRight size={17} color="var(--text-dim)" className="shrink-0 mt-1" />
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {top.reasons.slice(0, 4).map((reason) => (
                    <span key={reason} className="text-[10px] font-semibold px-2 py-1 rounded-full" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{reason}</span>
                  ))}
                </div>
              </div>
            </div>
          </Tap>

          <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--card-border)" }}>
            <div className="flex items-center gap-2 text-[11px] font-bold mb-2" style={{ color: "var(--text-dim)" }}>
              <BookMarked size={13} color={color} /> {t("workspace.plan.guidedFocus")}
            </div>
            <div className="text-[12.5px] font-semibold">{top.topics.slice(0, 3).join(" · ")}</div>
            {top.practicePrompts[0] && (
              <div className="mt-2 text-[11.5px] leading-relaxed flex items-start gap-2" style={{ color: "var(--text-dim)" }}>
                <span className="shrink-0 font-bold" style={{ color }}>{t("workspace.plan.practice")}</span>
                <span>{top.practicePrompts[0]}</span>
              </div>
            )}
          </div>

          {brief.recommendations.length > 1 && (
            <div className="mt-4 pt-3 space-y-1" style={{ borderTop: "1px solid var(--card-border)" }}>
              <div className="text-[10.5px] uppercase tracking-wide font-bold mb-1.5" style={{ color: "var(--text-dim)" }}>{t("workspace.plan.then")}</div>
              {brief.recommendations.slice(1, 4).map((recommendation) => (
                <Tap key={recommendation.courseItemId} haptic="light" onClick={() => onOpenItem(recommendation.courseItemId)}
                  className="w-full min-h-11 py-2 flex items-center gap-3 text-left">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color, opacity: 0.75 }} />
                  <span className="text-[12.5px] font-semibold truncate flex-1">{recommendation.title}</span>
                  <span className="text-[10.5px] shrink-0" style={{ color: "var(--text-dim)" }}>{dueLabel(t, recommendation)}</span>
                  <ChevronRight size={14} color="var(--text-dim)" />
                </Tap>
              ))}
            </div>
          )}
        </div>
            ) : (
        <div className="p-4 text-[12.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
          {t("workspace.plan.empty")}
        </div>
            )}

            <div className="grid grid-cols-2 gap-2 p-3 pt-0">
              <Tap haptic="light" onClick={onOpenGrades} className="h-11 rounded-2xl flex items-center justify-center gap-2 text-[12px] font-bold"
                style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                <GraduationCap size={15} color={pressureTone} /> {t("grades.tab.grades")}
              </Tap>
              <Tap haptic="medium" onClick={onBuild} className="h-11 rounded-2xl flex items-center justify-center gap-2 text-[12px] font-bold"
                style={{ background: "var(--grad)", color: "#fff", opacity: top ? 1 : 0.55 }}>
                <CalendarPlus size={15} /> {t("workspace.plan.scheduleOpenTime")}
              </Tap>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}

function WorkspaceStudyQueue({
  recommendations,
  courses,
  onOpenCourse,
}: {
  recommendations: StudyRecommendation[];
  courses: Course[];
  onOpenCourse: (courseId: string) => void;
}) {
  const t = useT();
  return (
    <Section title={t("workspace.plan.whatFirst")} count={recommendations.length}>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={spring}
        className="glass rounded-3xl overflow-hidden"
      >
        <ExpandableList initialCount={3} noun={t("workspace.noun.studyPriorities")} buttonInset>
          {recommendations.map((recommendation, index) => {
            const course = courses.find((candidate) => candidate.id === recommendation.courseId);
            const color = course?.color || "var(--accent-soft)";
            return (
              <Tap
                key={`${recommendation.courseId}:${recommendation.courseItemId}`}
                haptic="light"
                onClick={() => onOpenCourse(recommendation.courseId)}
                className="w-full text-left px-4 py-3.5 flex items-center gap-3"
                style={{ borderTop: index ? "1px solid var(--card-border)" : undefined }}
              >
                <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-[12px] font-bold tabular-nums"
                  style={{ background: `color-mix(in srgb, ${color} 17%, var(--fill))`, color }}>
                  {recommendation.score}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-bold shrink-0" style={{ color }}>{recommendation.courseLabel}</span>
                    <span className="text-[13px] font-bold truncate">{recommendation.title}</span>
                  </div>
                  <div className="text-[10.5px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>
                    {dueLabel(t, recommendation)} · {recommendation.reasons.slice(1, 3).join(" · ") || t("workspace.plan.durationPlanned", { duration: durationLabel(t, recommendation.estimatedMinutes) })}
                  </div>
                </div>
                {index === 0 && <span className="text-[9.5px] font-bold px-2 py-1 rounded-full shrink-0" style={{ background: `color-mix(in srgb, ${color} 14%, var(--fill))`, color }}>{t("workspace.plan.start")}</span>}
                <ChevronRight size={16} color="var(--text-dim)" className="shrink-0" />
              </Tap>
            );
          })}
        </ExpandableList>
      </motion.div>
    </Section>
  );
}

/**
 * Post-import semester confirmation.
 *
 * An import assigns a term by inferring it from the earliest class date. That guess is
 * usually right but is never universally right (summer intensives, year-long courses,
 * schools whose "Winter" starts in November), so it gets surfaced once for confirmation
 * rather than silently defining how the student's whole year is filed.
 *
 * Both buttons resolve it permanently — there is no dismiss-without-answering, because a
 * card that can be swiped away without a decision would just come back on the next import.
 */
function TermSuggestionCard({
  suggestion,
  termOptions,
  onResolve,
}: {
  suggestion: { term: string; courseIds: string[] };
  termOptions: string[];
  onResolve: (chosenTerm: string) => void;
}) {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(suggestion.term);
  const choices = useMemo(() => {
    const merged = new Set<string>([suggestion.term, ...termOptions, ...suggestedTerms(dayjs().format("YYYY-MM-DD"))]);
    return knownTerms([...merged].map((value) => ({ term: value }) as Course));
  }, [suggestion.term, termOptions]);

  return (
    <motion.div
      // Keyframes on entry: this card sits inside an AnimatePresence initial={false}, which
      // suppresses a plain `initial` prop. `exit` is unaffected and still animates out.
      animate={reduceMotion ? { opacity: 1, y: 0, scale: 1 } : { opacity: [0, 1], y: [-8, 0], scale: [0.98, 1] }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.97 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="glass rounded-3xl p-4"
      style={{ border: "1px solid color-mix(in srgb, var(--accent) 32%, var(--card-border))" }}
    >
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
          <GraduationCap size={17} color="var(--accent-soft)" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold">{t("workspace.term.suggest.title")}</div>
          <div className="text-[12.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>
            {t("workspace.term.suggest.body", { term: suggestion.term, n: suggestion.courseIds.length })}
          </div>
        </div>
      </div>

      {editing && (
        <motion.select
          value={draft}
          onChange={(event) => { setDraft(event.target.value); haptics.selection(); }}
          className="course-input mt-3"
          aria-label={t("workspace.form.termAria")}
          animate={reduceMotion ? { opacity: 1, y: 0 } : { opacity: [0, 1], y: [-6, 0] }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          {choices.map((option) => <option key={option} value={option}>{option}</option>)}
        </motion.select>
      )}

      {/* The keys are load-bearing, not decoration. Without them React reconciles these two
          branches by POSITION and reuses the same <button> DOM nodes, so flipping `editing`
          swaps the handler on the element the pointer is already down on — pressing "Change"
          released onto "Save" and silently resolved the suggestion. Distinct keys force a
          remount so each button keeps the handler it was pressed with. */}
      <div className="grid grid-cols-2 gap-2 mt-3">
        {editing ? (
          <Fragment key="editing">
            <Tap key="cancel" haptic="light" onClick={() => { setDraft(suggestion.term); setEditing(false); }}
              className="py-2.5 rounded-xl text-[12.5px] font-bold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
              {t("common.cancel")}
            </Tap>
            <Tap key="save" haptic="medium" onClick={() => onResolve(draft)}
              className="py-2.5 rounded-xl text-[12.5px] font-bold" style={{ background: "var(--grad)", color: "#fff" }}>
              {t("workspace.term.suggest.save")}
            </Tap>
          </Fragment>
        ) : (
          <Fragment key="idle">
            <Tap key="change" haptic="light" onClick={() => { setEditing(true); haptics.selection(); }}
              className="py-2.5 rounded-xl text-[12.5px] font-bold" style={{ background: "var(--fill)", color: "var(--text)" }}>
              {t("workspace.term.suggest.change")}
            </Tap>
            <Tap key="confirm" haptic="medium" onClick={() => onResolve(suggestion.term)}
              className="py-2.5 rounded-xl text-[12.5px] font-bold" style={{ background: "var(--grad)", color: "#fff" }}>
              {t("workspace.term.suggest.confirm")}
            </Tap>
          </Fragment>
        )}
      </div>
    </motion.div>
  );
}

/**
 * Semester scope for the workspace. Collapsed it is a single row naming the current term;
 * expanded it lists every term the user has ever had, newest first, plus "All semesters".
 *
 * Terms are free text of unbounded length ("Fall 2026 — Exchange"), which is exactly why
 * this is a collapsing list and not a chip row: each option gets its own full-width line
 * instead of being clipped mid-word.
 */
function TermPicker({
  terms,
  activeTerm,
  onSelect,
  onCreate,
}: {
  terms: string[];
  activeTerm: string;
  onSelect: (term: string) => void;
  onCreate: (term: string) => void;
}) {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const label = activeTerm === ALL_TERMS ? t("workspace.term.all") : activeTerm;
  const options: string[] = [ALL_TERMS, ...terms];
  // Offer the calendar-derived semesters the user does not have yet, so adding next term is
  // a tap rather than remembering the exact spelling of "Winter 2027".
  const createSuggestions = useMemo(
    () => suggestedTerms(dayjs().format("YYYY-MM-DD")).filter((option) => !terms.includes(option)),
    [terms],
  );
  const submitNew = () => {
    const clean = draft.trim();
    if (!clean) return;
    onCreate(clean);
    setDraft("");
    setCreating(false);
    setOpen(false);
  };
  return (
    <div className="glass rounded-3xl p-3">
      <Tap
        haptic="selection"
        onClick={() => { setOpen((value) => !value); haptics.selection(); }}
        ariaExpanded={open}
        ariaControls="workspace-term-list"
        // Distinguishes this control from a course card that happens to show the same term
        // as its own text (e.g. "Fall 2026") — without this, an accessibility tool or a
        // text-matching UI script has no unambiguous way to find "open the semester picker"
        // versus "open this specific course".
        ariaLabel={`${t("workspace.term.label")}: ${label}`}
        className="w-full flex items-center gap-2.5 text-left"
      >
        <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
          <GraduationCap size={17} color="var(--accent-soft)" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>
            {t("workspace.term.label")}
          </span>
          <span className="block text-[13.5px] font-bold truncate">{label}</span>
        </span>
        <motion.span className="shrink-0 flex" animate={{ rotate: open ? 180 : 0 }} transition={spring}>
          <ChevronDown size={16} color="var(--text-dim)" />
        </motion.span>
      </Tap>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id="workspace-term-list"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="grid gap-1 pt-2">
              {options.map((term, i) => {
                const selected = term === activeTerm;
                return (
                  // Keyframe arrays, not initial→animate: this list lives inside the
                  // AnimatePresence above, and that context suppresses descendants' mount
                  // animations, so an `initial` prop here would silently never run.
                  <motion.div
                    key={term || "__all__"}
                    animate={reduceMotion ? { opacity: 1, y: 0 } : { opacity: [0, 1], y: [6, 0] }}
                    transition={reduceMotion ? { duration: 0 } : { duration: 0.24, delay: i * 0.03, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <Tap
                      haptic="selection"
                      onClick={() => { onSelect(term); setOpen(false); }}
                      ariaPressed={selected}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-[12px] font-bold"
                      style={{
                        background: selected ? "var(--grad)" : "var(--fill)",
                        color: selected ? "#fff" : "var(--text-dim)",
                      }}
                    >
                      <span className="flex-1 min-w-0 truncate">{term === ALL_TERMS ? t("workspace.term.all") : term}</span>
                      {selected && (
                        <motion.span
                          className="shrink-0 flex"
                          animate={reduceMotion ? { scale: 1 } : { scale: [0.5, 1] }}
                          transition={playfulSpring}
                        >
                          <Check size={13} color="#fff" strokeWidth={3} />
                        </motion.span>
                      )}
                    </Tap>
                  </motion.div>
                );
              })}

              {/* Add a semester without leaving the picker. */}
              {creating ? (
                <motion.div
                  className="grid gap-1.5 pt-1"
                  animate={reduceMotion ? { opacity: 1, y: 0 } : { opacity: [0, 1], y: [-4, 0] }}
                  transition={reduceMotion ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  {createSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {createSuggestions.map((option, i) => (
                        <motion.div
                          key={option}
                          animate={reduceMotion ? { opacity: 1, scale: 1 } : { opacity: [0, 1], scale: [0.9, 1] }}
                          transition={reduceMotion ? { duration: 0 } : { ...playfulSpring, delay: 0.04 + i * 0.04 }}
                        >
                          <Tap haptic="selection" onClick={() => { onCreate(option); setCreating(false); setOpen(false); }}
                            className="px-2.5 py-1.5 rounded-lg text-[11.5px] font-bold"
                            style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--fill))", color: "var(--accent-soft)" }}>
                            {option}
                          </Tap>
                        </motion.div>
                      ))}
                    </div>
                  )}
                  <input
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") submitNew(); }}
                    placeholder={t("workspace.term.newPlaceholder")}
                    aria-label={t("workspace.term.new")}
                    className="course-input"
                    autoFocus
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Tap key="cancel-new" haptic="light" onClick={() => { setCreating(false); setDraft(""); }}
                      className="py-2 rounded-xl text-[12px] font-bold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                      {t("common.cancel")}
                    </Tap>
                    <Tap key="save-new" haptic="medium" onClick={submitNew} disabled={!draft.trim()}
                      className="py-2 rounded-xl text-[12px] font-bold disabled:opacity-45"
                      style={{ background: "var(--grad)", color: "#fff" }}>
                      {t("workspace.term.suggest.save")}
                    </Tap>
                  </div>
                </motion.div>
              ) : (
                <Tap key="open-new" haptic="light" onClick={() => { setCreating(true); haptics.selection(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-[11.5px] font-bold"
                  style={{ background: "var(--fill)", color: "var(--accent-soft)", border: "1px dashed var(--card-border)" }}>
                  <Plus size={13} className="shrink-0" />
                  <span className="flex-1 min-w-0 truncate">{t("workspace.term.new")}</span>
                </Tap>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function WorkspaceTabBar({
  active,
  onSelectView,
  onOpenGrades,
  onOpenPomodoro,
  onOpenMoney,
}: {
  active: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onOpenGrades: () => void;
  onOpenPomodoro: () => void;
  onOpenMoney: () => void;
}) {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const icons = {
    courses: BookOpen,
    grades: GraduationCap,
    milestones: Trophy,
    leaderboard: Users2,
    pomodoro: TimerReset,
    performance: TrendingUp,
    money: WalletCards,
  } as const;
  // Each destination carries its own identity color, like an iOS Health/App Store
  // feature tile — the color is a constant identity signal, not a selection state.
  const tint = {
    courses: "#0A84FF",
    grades: "#5E5CE6",
    milestones: "#FF9F0A",
    leaderboard: "#FF375F",
    pomodoro: "#FF453A",
    performance: "#30D158",
    money: "#00C7BE",
  } as const;
  const activate = (item: (typeof WORKSPACE_NAV_ITEMS)[number]) => {
    if (item.target.kind === "workspaceView") onSelectView(item.target.value);
    else if (item.target.value === "grades") onOpenGrades();
    else if (item.target.value === "pomodoro") onOpenPomodoro();
    else onOpenMoney();
  };
  // No card, no border, no fill — a bold colored icon on the page itself with a
  // label underneath, the way Health/Fitness present their category shortcuts.
  // This bar only ever renders on the Courses page itself, so "Courses" is
  // omitted — it would just point at the page already on screen.
  const navItems = WORKSPACE_NAV_ITEMS.filter((item) => item.id !== "courses");
  return (
    <nav className="grid grid-cols-4 gap-x-1 gap-y-4" aria-label={t("nav.courses")} data-workspace-navigation>
      {navItems.map((item, i) => {
        const Icon = icons[item.id];
        const color = tint[item.id];
        const itemActive = item.target.kind === "workspaceView" && item.target.value === active;
        return (
          // Per-item initial/animate with a manual delay — deliberately NOT parent-variant
          // orchestration, which silently fails to fire in iOS WKWebView and would leave the
          // whole nav invisible (same reasoning as Stagger in components/ui.tsx).
          <motion.div
            key={item.id}
            // Keyframe arrays, NOT an initial→animate pair. This nav renders inside the
            // page-level <AnimatePresence initial={false}>, and that flag propagates through
            // context to suppress descendants' mount animations — an `initial` prop here is
            // silently ignored (verified: opacity/transform sat at their resting values from
            // the first frame). Declaring the start state as a keyframe runs the entrance
            // regardless. Do not add a static `style` for these properties either: pinning a
            // value that is also animated cancels the animation.
            animate={reduceMotion
              ? { opacity: 1, y: 0, scale: 1 }
              : { opacity: [0, 1], y: [10, 0], scale: [0.92, 1] }}
            transition={reduceMotion
              ? { duration: 0 }
              : { duration: 0.34, delay: i * 0.035, ease: [0.22, 1, 0.36, 1] }}
            className="min-w-0"
          >
            <Tap
              haptic="selection"
              onClick={() => activate(item)}
              aria-current={itemActive ? "page" : undefined}
              data-workspace-nav={item.id}
              data-tour={`tour-workspace-nav-${item.id}`}
              className="relative w-full min-w-0 flex flex-col items-center gap-1.5 text-center"
            >
              <motion.div
                className="w-14 h-14 rounded-[16px] flex items-center justify-center shrink-0"
                style={{ background: color }}
                // Only transform/opacity/box-shadow animate here — no layout properties —
                // so the active-state change stays on the compositor and cannot cause a
                // reflow of the surrounding grid.
                animate={{
                  scale: itemActive && !reduceMotion ? 1.06 : 1,
                  boxShadow: itemActive
                    ? `0 0 0 2.5px var(--fill), 0 0 0 4.5px ${color}`
                    : `0 0 0 0px var(--fill), 0 0 0 0px ${color}`,
                }}
                transition={playfulSpring}
              >
                <Icon size={25} color="#fff" strokeWidth={2} />
              </motion.div>
              <span className="text-[11.5px] font-semibold leading-tight" style={{ color: "var(--text)" }}>{t(item.labelKey)}</span>
            </Tap>
          </motion.div>
        );
      })}
    </nav>
  );
}

function ActionCard({ icon: Icon, title, sub, onClick, tour }: { icon: LucideIcon; title: string; sub: string; onClick: () => void; tour?: string }) {
  return (
    <Tap haptic="light" data-tour={tour} onClick={onClick} className="glass rounded-3xl p-4 text-left">
      <div className="w-10 h-10 rounded-2xl flex items-center justify-center mb-3" style={{ background: "var(--fill)" }}>
        <Icon size={18} color="var(--accent-soft)" />
      </div>
      <div className="text-[14px] font-bold">{title}</div>
      <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{sub}</div>
    </Tap>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="glass rounded-2xl p-3 min-w-0">
      <div className="text-[20px] font-bold tabular-nums">{value}</div>
      <div className="text-[10.5px] uppercase tracking-wide font-semibold truncate" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

function ExpandableList({
  children,
  initialCount,
  noun,
  className = "",
  buttonInset = false,
}: {
  children: React.ReactNode;
  initialCount: number;
  noun: string;
  className?: string;
  buttonInset?: boolean;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const items = Children.toArray(children);
  const visibleItems = expanded ? items : items.slice(0, initialCount);
  const hiddenCount = Math.max(0, items.length - initialCount);

  return (
    <>
      <div className={className}>
        <AnimatePresence initial={false}>
          {visibleItems.map((child, index) => (
            <motion.div
              key={(child as { key?: string | number | null }).key ?? index}
              layout
              initial={index >= initialCount ? { opacity: 0, y: -5 } : false}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
            >
              {child}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      {hiddenCount > 0 && (
        <Tap
          haptic="selection"
          onClick={() => setExpanded((value) => !value)}
          className={`h-10 rounded-xl flex items-center justify-center gap-1.5 text-[11.5px] font-bold ${buttonInset ? "mx-3 mt-2 mb-3" : "w-full mt-2"}`}
          style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}
          aria-expanded={expanded}
        >
          {expanded ? t("workspace.showLess") : t("workspace.showMore", { count: hiddenCount, noun })}
          <ChevronDown size={14} style={{ transform: expanded ? "rotate(180deg)" : undefined, transition: "transform 180ms ease" }} />
        </Tap>
      )}
    </>
  );
}

function Section({
  title,
  children,
  count,
  defaultOpen = true,
}: {
  title: string;
  children: React.ReactNode;
  count?: number;
  defaultOpen?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section>
      <Tap
        haptic="selection"
        onClick={() => setOpen((value) => !value)}
        className="w-full min-h-9 mb-2 px-1 flex items-center gap-2 text-left"
        aria-expanded={open}
        aria-label={open ? t("workspace.section.collapseAria", { title }) : t("workspace.section.expandAria", { title })}
      >
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{title}</span>
        {count != null && (
          <span className="min-w-5 h-5 px-1.5 rounded-full inline-flex items-center justify-center text-[10px] font-bold tabular-nums"
            style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
            {count}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1 text-[10.5px] font-bold" style={{ color: "var(--text-dim)" }}>
          {open ? t("workspace.hide") : t("workspace.show")}
          <ChevronDown size={14} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 180ms ease" }} />
        </span>
      </Tap>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="section-content"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.19, ease: "easeOut" }}
            style={{ overflow: "hidden" }}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function EmptyCard({ text }: { text: string }) {
  return <div className="glass rounded-3xl p-5 text-[13px] text-center" style={{ color: "var(--text-dim)" }}>{text}</div>;
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tap haptic="selection" onClick={onClick} className="py-2.5 px-2 rounded-xl text-[12px] font-semibold min-w-0"
      style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
      <span className="block truncate capitalize">{children}</span>
    </Tap>
  );
}

function localizedBadgeLabel(t: Translator, badge: Badge, courses: readonly Course[]): string {
  if (badge.kind.startsWith("course_")) {
    const tier = badge.kind.slice("course_".length);
    const course = courses.find((candidate) => candidate.id === badge.courseId);
    const courseName = course?.code || course?.name || t("workspace.courseFallback");
    return tier === "100"
      ? t("workspace.badge.syllabusCleared", { course: courseName })
      : t("workspace.badge.courseComplete", { course: courseName, percent: tier });
  }
  if (badge.kind === "no_late_month") return t("workspace.badge.noLate", { month: dayjs(`${badge.month}-01`).format("MMMM YYYY") });
  if (badge.kind.startsWith("streak_")) return t("workspace.badge.streak", { days: badge.kind.slice("streak_".length) });
  return t("workspace.badge.fallback", { kind: badge.kind });
}

function xpWindowLabel(t: Translator, window: XpWindow): string {
  if (window === "week") return t("workspace.leaderboard.week");
  if (window === "month") return t("workspace.leaderboard.month");
  if (window === "semester") return t("workspace.leaderboard.semester");
  return t("workspace.leaderboard.allTime");
}

function coursePriorityLabel(t: Translator, priority: CoursePriority): string {
  if (priority === "low") return t("workspace.priority.low");
  if (priority === "high") return t("workspace.priority.high");
  return t("workspace.priority.normal");
}

function recurrenceLabel(t: Translator, recurrence: Recurrence): string {
  if (recurrence === "weekly") return t("rec.weekly");
  if (recurrence === "monthly") return t("rec.monthly");
  return t("rec.none");
}

function statusLabel(t: Translator, status: CourseItemStatus): string {
  if (status === "needsReview") return t("workspace.status.review");
  if (status === "approved") return t("workspace.status.approved");
  if (status === "done") return t("common.done");
  return t("workspace.status.dismissed");
}

function sourceTypeLabel(t: Translator, type: CourseSourceType): string {
  if (type === "syllabus") return t("import.kind.syllabus");
  if (type === "schedule") return t("import.kind.schedule");
  if (type === "rubric") return t("workspace.source.type.rubric");
  if (type === "readingList") return t("workspace.source.type.readingList");
  return t("workspace.source.type.manual");
}

function sortCourseItems(a: CourseItem, b: CourseItem) {
  const status: Record<CourseItemStatus, number> = { needsReview: 0, approved: 1, done: 2, dismissed: 3 };
  const byStatus = status[a.status] - status[b.status];
  if (byStatus) return byStatus;
  return (a.date || "9999").localeCompare(b.date || "9999");
}

function CourseStyles() {
  return (
    <style>{`
      .course-input {
        width: 100%;
        background: var(--fill);
        border: 1px solid var(--card-border);
        border-radius: 14px;
        padding: 12px 14px;
        color: var(--text);
        font-size: 14px;
        outline: none;
        min-width: 0;
      }
      .course-input:focus { border-color: var(--accent); }
      .course-input::placeholder { color: var(--text-dim); opacity: .72; }
      .course-label {
        font-size: 12px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: .04em;
        color: var(--text-dim);
        margin-bottom: 8px;
      }
    `}</style>
  );
}
