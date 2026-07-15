import { useEffect, useMemo, useRef, useState } from "react";
import dayjs from "dayjs";
import { motion } from "motion/react";
import {
  ArrowLeft,
  BookOpen,
  CalendarPlus,
  Check,
  ChevronRight,
  ClipboardCheck,
  FileText,
  GitMerge,
  GraduationCap,
  Layers,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlink2,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { useStore } from "../lib/store";
import type { Course, CourseComponent, CourseItem, CourseItemStatus, CourseItemType, CoursePriority, CourseSource, CourseSourceType, Recurrence, SchedEvent } from "../lib/types";
import { COURSE_COLORS, cleanCourseCode, courseItemToEvent, courseLabel, extractCourseItems, syllabusItemToCourseItem, buildStudyPlan, labelForItemType } from "../lib/course";
import { extractSyllabus } from "../lib/ai";
import { todayISO } from "../lib/date";
import { notifPermission, sendImportDoneNotification } from "../lib/notify";
import type { CourseImportJob } from "../lib/importJob";
import { PrimaryButton, Sheet, Spinner, Tap, spring } from "../components/ui";
import Paywall from "../components/Paywall";
import EventEditor from "../components/EventEditor";
import { haptics } from "../lib/haptics";
import { TIERS } from "../lib/tiers";
import { trackAnalyticsEvent } from "../lib/analytics";

const ITEM_TYPES: CourseItemType[] = ["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"];
const SOURCE_TYPES: CourseSourceType[] = ["syllabus", "schedule", "rubric", "readingList", "manual"];
const PRIORITIES: CoursePriority[] = ["low", "normal", "high"];

const COMPONENT_LABEL: Record<CourseComponent, string> = {
  lecture: "Lecture", lab: "Lab", tutorial: "Tutorial", seminar: "Seminar",
  conference: "Conference", workshop: "Workshop", exam: "Exam", other: "Class",
};
const COMPONENT_ABBR: Record<CourseComponent, string> = {
  lecture: "LEC", lab: "LAB", tutorial: "TUT", seminar: "SEM",
  conference: "CONF", workshop: "WS", exam: "EXAM", other: "CLS",
};
const COMPONENT_ORDER: CourseComponent[] = ["lecture", "lab", "tutorial", "seminar", "conference", "workshop", "exam", "other"];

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

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function formatDays(days: number[]): string {
  return days.slice().sort((a, b) => a - b).map((d) => DOW[d]).join("/");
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

function findCourseMergeCandidates(course: Course, items: CourseItem[], events: SchedEvent[]): MergeCandidate[] {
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
        ? "In-class item on an existing course meeting"
        : timeScore > 0
          ? "Same date with matching time"
          : event.courseId === course.id
            ? "Same course and same date"
            : "Likely same course and date";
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

function mergedCourseNotes(event: SchedEvent, item: CourseItem): string | undefined {
  const parts = [
    event.notes,
    `${labelForItemType(item.type)}: ${item.title}`,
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
  text: string;
  file?: File;
}) {
  const { jobId, courseId, sourceId, courseLabelStr, fallbackTitle, text, file } = opts;
  const fallbackTopic: Omit<CourseItem, "id" | "createdAt"> = {
    courseId,
    sourceId,
    type: "topic",
    title: fallbackTitle,
    notes: "Add key dates manually.",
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
    const { items, context } = await extractSyllabus({ file, text: text.trim() || undefined }, todayISO(), courseLabelStr);
    const drafts = items.map((it) => syllabusItemToCourseItem(courseId, sourceId, it));
    useStore.getState().addCourseItems(drafts.length ? drafts : [fallbackTopic]);
    trackAnalyticsEvent({ name: "workspace_source_ready", category: "feature", feature: "workspace", screen: "courses", meta: { count: drafts.length, fallback: drafts.length === 0 } });
    // enrich the course from context — only fill blanks, never clobber edits (re-read latest)
    const latest = useStore.getState().courses.find((c) => c.id === courseId);
    if (latest) {
      const patch: Partial<Course> = {};
      if (context.instructor && !latest.instructor) patch.instructor = context.instructor;
      if (context.location && !latest.location) patch.location = context.location;
      if (context.suggestedStudyHours && latest.weeklyStudyHours <= 3) patch.weeklyStudyHours = Math.round(context.suggestedStudyHours);
      if (Object.keys(patch).length) useStore.getState().updateCourse(courseId, patch);
    }
    useStore.getState().updateCourseImport(jobId, { status: "done", count: drafts.length });
    void notifyDone(true);
  } catch {
    // graceful offline/error fallback to the local parser
    const drafts = text.trim() ? extractCourseItems(courseId, sourceId, text) : [];
    useStore.getState().addCourseItems(drafts.length ? drafts : [fallbackTopic]);
    trackAnalyticsEvent({ name: "workspace_source_failed", category: "feature", feature: "workspace", screen: "courses", meta: { count: drafts.length, fallback: drafts.length === 0 } });
    useStore.getState().updateCourseImport(jobId, { status: drafts.length ? "done" : "error", count: drafts.length });
    void notifyDone(false);
  }
}

/** Progress for background syllabus reads — shown in the Workspace so the user can
 *  see/dismiss reads that are running or just finished (they keep going off-screen). */
function CourseImportBanner({ imports, onDismiss }: { imports: CourseImportJob[]; onDismiss: (id: string) => void }) {
  const active = imports.filter((j) => !j.dismissed);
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
                ? `Reading ${j.courseLabel}…`
                : error
                  ? `Couldn't read ${j.courseLabel} — saved for manual review.`
                  : `${j.courseLabel}: added ${count} item${count === 1 ? "" : "s"} to review.`}
            </span>
            {!reading && (
              <button
                onClick={() => onDismiss(j.id)}
                aria-label="Dismiss"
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

export default function CourseHubScreen() {
  const courses = useStore((s) => s.courses);
  const courseSources = useStore((s) => s.courseSources);
  const courseItems = useStore((s) => s.courseItems);
  const events = useStore((s) => s.events);
  const tier = useStore((s) => s.tier);
  const addEvent = useStore((s) => s.addEvent);
  const updateEvent = useStore((s) => s.updateEvent);
  const deleteEvent = useStore((s) => s.deleteEvent);
  const addCourse = useStore((s) => s.addCourse);
  const updateCourse = useStore((s) => s.updateCourse);
  const deleteCourse = useStore((s) => s.deleteCourse);
  const addCourseSource = useStore((s) => s.addCourseSource);
  const addCourseItems = useStore((s) => s.addCourseItems);
  const addCourseImport = useStore((s) => s.addCourseImport);
  const courseImports = useStore((s) => s.courseImports);
  const dismissCourseImport = useStore((s) => s.dismissCourseImport);
  const updateCourseItem = useStore((s) => s.updateCourseItem);
  const deleteCourseItem = useStore((s) => s.deleteCourseItem);
  const linkCourseItemEvents = useStore((s) => s.linkCourseItemEvents);
  const syncCoursesFromSchedule = useStore((s) => s.syncCoursesFromSchedule);

  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [courseSheetOpen, setCourseSheetOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CourseItem | null>(null);
  const [editingEvent, setEditingEvent] = useState<SchedEvent | null>(null);
  const [linkEventOpen, setLinkEventOpen] = useState(false);
  const [mergeCandidates, setMergeCandidates] = useState<MergeCandidate[]>([]);
  const mergeScanKeyRef = useRef("");
  const [notice, setNotice] = useState("");
  const [paywallOpen, setPaywallOpen] = useState(false);
  const syllabusAi = TIERS[tier].limits.syllabusAi;

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;
  const selectedItems = useMemo(
    () => courseItems.filter((item) => item.courseId === selectedCourseId),
    [courseItems, selectedCourseId]
  );
  const selectedSources = useMemo(
    () => courseSources.filter((source) => source.courseId === selectedCourseId),
    [courseSources, selectedCourseId]
  );
  const selectedEvents = useMemo(
    () => events.filter((event) => event.courseId === selectedCourseId),
    [events, selectedCourseId]
  );
  const pendingCount = courseItems.filter((item) => item.status === "needsReview").length;
  const approvedDated = selectedItems.filter((item) => item.status === "approved" && item.date);
  const nextItems = selectedItems
    .filter((item) => item.status !== "dismissed" && item.date && dayjs(item.date).isAfter(dayjs().subtract(1, "day")))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
    .slice(0, 4);

  const openNewCourse = () => {
    setEditingCourse(null);
    setCourseSheetOpen(true);
  };

  const saveCourse = (course: Omit<Course, "id" | "createdAt" | "updatedAt">) => {
    if (editingCourse) {
      updateCourse(editingCourse.id, course);
      setSelectedCourseId(editingCourse.id);
    } else {
      setSelectedCourseId(addCourse(course));
    }
    trackAnalyticsEvent({
      name: "workspace_course_saved",
      category: "feature",
      feature: "workspace",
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
      linkCourseItemEvents(item.id, [id]);
      created += 1;
    }
    setNotice(created ? `Added ${created} workspace date${created === 1 ? "" : "s"} to Calendar.` : "Nothing new to add.");
    trackAnalyticsEvent({ name: "workspace_events_published", category: "feature", feature: "workspace", screen: "courses", meta: { created } });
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
      if (draft.courseItemId) linkCourseItemEvents(draft.courseItemId, [id]);
      created += 1;
    }
    setNotice(created ? `Built ${created} study block${created === 1 ? "" : "s"}.` : "Approve upcoming exams or deadlines first.");
    trackAnalyticsEvent({ name: "workspace_study_plan_published", category: "feature", feature: "workspace", screen: "courses", meta: { created } });
    haptics.success();
  };

  const removeCourse = () => {
    if (!selectedCourse || !confirm(`Delete ${courseLabel(selectedCourse)} from Workspace? Calendar events stay, but workspace links are removed.`)) return;
    deleteCourse(selectedCourse.id);
    setSelectedCourseId(null);
    trackAnalyticsEvent({ name: "workspace_course_deleted", category: "feature", feature: "workspace", screen: "courses" });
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
    setNotice(`Linked ${event.title} to ${courseLabel(selectedCourse)}.`);
    setLinkEventOpen(false);
    trackAnalyticsEvent({ name: "workspace_event_linked", category: "feature", feature: "workspace", screen: "courses" });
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
    setNotice(`Removed ${event.title} from ${courseLabel(selectedCourse)}.`);
    trackAnalyticsEvent({ name: "workspace_event_unlinked", category: "feature", feature: "workspace", screen: "courses" });
    haptics.warning();
  };

  const deleteCourseEvent = (event: SchedEvent) => {
    if (!confirm(`Delete "${event.title}" from Calendar?`)) return;
    deleteEvent(event.id);
    setEditingEvent(null);
    setNotice(`Deleted ${event.title} from Calendar.`);
    trackAnalyticsEvent({ name: "workspace_event_deleted", category: "feature", feature: "workspace", screen: "courses" });
    haptics.warning();
  };

  const saveCourseItemDrafts = (drafts: Omit<CourseItem, "id" | "createdAt">[]): CourseItem[] => {
    const ids = addCourseItems(drafts);
    const now = Date.now();
    const created = drafts.map((draft, index) => ({ ...draft, id: ids[index], createdAt: now }));
    trackAnalyticsEvent({ name: "workspace_item_saved", category: "feature", feature: "workspace", screen: "courses", target: "draft_batch", meta: { count: drafts.length } });
    if (selectedCourse) {
      const candidates = findCourseMergeCandidates(selectedCourse, created, events);
      if (candidates.length) setMergeCandidates(candidates);
    }
    return created;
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
    const candidates = findCourseMergeCandidates(selectedCourse, reviewable, events);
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
      notes: mergedCourseNotes(candidate.event, candidate.item),
    });
    updateCourseItem(candidate.item.id, { status: "approved" });
    linkCourseItemEvents(candidate.item.id, [candidate.event.id]);
    setMergeCandidates((prev) => prev.filter((c) => c.item.id !== candidate.item.id || c.event.id !== candidate.event.id));
    setNotice(`Merged ${candidate.item.title} into ${candidate.event.title}.`);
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
          <Tap haptic="light" onClick={() => setSelectedCourseId(null)} className="w-10 h-10 rounded-full glass flex items-center justify-center shrink-0">
            <ArrowLeft size={18} />
          </Tap>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-[24px] font-bold tracking-tight truncate">{selectedCourse.code || selectedCourse.name}</h1>
              {selectedCourse.autoCreated && <ImportedBadge />}
            </div>
            <div className="text-[12.5px] truncate" style={{ color: "var(--text-dim)" }}>{selectedCourse.name} · {selectedCourse.term}</div>
          </div>
          <Tap haptic="light" onClick={() => { setEditingCourse(selectedCourse); setCourseSheetOpen(true); }} className="w-10 h-10 rounded-full glass flex items-center justify-center">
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

        <div className="grid grid-cols-3 gap-2">
          <Metric label="Review" value={selectedItems.filter((item) => item.status === "needsReview").length} />
          <Metric label="Approved" value={approvedDated.length} />
          <Metric label="Calendar" value={selectedEvents.length} />
        </div>

        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
          <ActionCard icon={Upload} title="Add source" sub="Syllabus, rubric, readings" onClick={() => setSourceOpen(true)} />
          <ActionCard icon={CalendarPlus} title="Publish dates" sub="Approved deadlines and exams" onClick={publishDates} />
          <ActionCard icon={ClipboardCheck} title="Build study plan" sub="Study blocks before due dates" onClick={publishStudyPlan} />
          <ActionCard icon={Link2} title="Link event" sub="Merge a calendar item" onClick={() => setLinkEventOpen(true)} />
        </div>

        <Section title="Next up">
          {nextItems.length === 0 ? (
            <EmptyCard text="No upcoming workspace items yet. Add a source or create one manually." />
          ) : (
            <div className="space-y-2.5">
              {nextItems.map((item) => (
                <CourseItemRow key={item.id} item={item} onClick={() => setEditingItem(item)} />
              ))}
            </div>
          )}
        </Section>

        <Section title="Review board">
          <div className="space-y-2.5">
            {selectedItems.length === 0 ? (
              <EmptyCard text="Add a source, then review what it finds before anything touches the calendar." />
            ) : (
              selectedItems
                .slice()
                .sort(sortCourseItems)
                .map((item) => (
                  <CourseItemRow
                    key={item.id}
                    item={item}
                    onClick={() => setEditingItem(item)}
                    onApprove={() => updateCourseItem(item.id, { status: "approved" })}
                    onDismiss={() => updateCourseItem(item.id, { status: "dismissed" })}
                  />
                ))
            )}
          </div>
        </Section>

        <Section title="Sources">
          {selectedSources.length === 0 ? (
            <EmptyCard text="No syllabus sources yet." />
          ) : (
            <div className="space-y-2">
              {selectedSources.map((source) => (
                <div key={source.id} className="glass rounded-2xl p-3 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
                    <FileText size={16} color="var(--accent-soft)" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[14px] font-semibold truncate">{source.title}</div>
                    <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
                      {sourceTypeLabel(source.type)}{source.fileName ? ` · ${source.fileName}` : ""} · {dayjs(source.createdAt).format("MMM D")}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>

        {(() => {
          const meetings = courseMeetings(selectedEvents);
          if (meetings.length === 0) return null;
          return (
            <Section title="Meetings">
              <div className="space-y-2">
                {meetings.map((mtg, i) => (
                  <Tap key={i} haptic="light" onClick={() => {
                    const event = selectedEvents.find((ev) => mtg.eventIds.includes(ev.id));
                    if (event) setEditingEvent(event);
                  }} className="w-full text-left glass rounded-2xl p-3 flex items-center gap-3">
                    <div className="px-2 py-1 rounded-lg text-[10.5px] font-bold shrink-0" style={{ background: `${selectedCourse.color}22`, color: selectedCourse.color }}>
                      {COMPONENT_ABBR[mtg.component]}{mtg.section ? ` ${mtg.section}` : ""}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-semibold truncate">{COMPONENT_LABEL[mtg.component]}{mtg.section ? ` · Section ${mtg.section}` : ""}</div>
                      <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
                        {formatDays(mtg.days)} · {mtg.start}–{mtg.end}{mtg.location ? ` · ${mtg.location}` : ""}
                      </div>
                    </div>
                    <ChevronRight size={16} color="var(--text-dim)" />
                  </Tap>
                ))}
              </div>
            </Section>
          );
        })()}

        <Section title="Linked calendar events">
          {selectedEvents.length === 0 ? (
            <EmptyCard text="Published workspace events and study sessions will appear here." />
          ) : (
            <div className="space-y-2">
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
                      <Pencil size={13} /> Edit
                    </Tap>
                    <Tap haptic="selection" onClick={() => unlinkCourseEvent(event)} className="py-2 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                      <Unlink2 size={13} /> Unlink
                    </Tap>
                    <Tap haptic="heavy" onClick={() => deleteCourseEvent(event)} className="py-2 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "rgba(255,80,80,0.11)", color: "#ff6b6b" }}>
                      <Trash2 size={13} /> Delete
                    </Tap>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Tap haptic="heavy" onClick={removeCourse} className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2 mb-2"
          style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b" }}>
          <Trash2 size={15} /> Delete workspace
        </Tap>

        <CourseFormSheet open={courseSheetOpen} onClose={() => setCourseSheetOpen(false)} initial={editingCourse} onSave={saveCourse} />
        <SourceSheet
          open={sourceOpen}
          onClose={() => setSourceOpen(false)}
          course={selectedCourse}
          onSave={(source, { text, file }) => {
            if (!syllabusAi) { setSourceOpen(false); setPaywallOpen(true); haptics.warning(); return; }
            const sourceId = addCourseSource(source);
            const courseId = selectedCourse.id;
            const courseLabelStr = courseLabel(selectedCourse);
            const jobId = addCourseImport({ courseId, courseLabel: courseLabelStr });
            trackAnalyticsEvent({
              name: "workspace_source_added",
              category: "feature",
              feature: "workspace",
              screen: "courses",
              target: source.type,
              meta: { hasFile: !!file, hasText: !!text.trim() },
            });
            // Close immediately and read the syllabus in the background — the user can
            // keep using the app (or leave) while it works; results land as review drafts.
            setSourceOpen(false);
            setNotice(`Reading ${courseLabelStr}…`);
            haptics.success();
            void runCourseSyllabusImport({
              jobId,
              courseId,
              sourceId,
              courseLabelStr,
              fallbackTitle: source.fileName ? `Review ${source.fileName}` : "Review workspace source",
              text,
              file,
            });
          }}
        />
        <CourseItemSheet open={!!editingItem} onClose={() => setEditingItem(null)} item={editingItem}
          onSave={(patch) => {
            if (!editingItem) return;
            updateCourseItem(editingItem.id, patch);
            setEditingItem(null);
            trackAnalyticsEvent({
              name: "workspace_item_saved",
              category: "feature",
              feature: "workspace",
              screen: "courses",
              target: "edit",
              meta: { type: patch.type || editingItem.type, status: patch.status || editingItem.status },
            });
            haptics.success();
          }}
          onDelete={() => {
            if (!editingItem) return;
            deleteCourseItem(editingItem.id);
            setEditingItem(null);
            trackAnalyticsEvent({ name: "workspace_item_deleted", category: "feature", feature: "workspace", screen: "courses", target: editingItem.type });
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
        <Paywall open={paywallOpen} onClose={() => setPaywallOpen(false)} highlight="plus" source="courses" context="syllabusAi" />
      </div>
    );
  }

  return (
    <div className="app-page app-page-wide space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-bold tracking-tight">Workspace</h1>
          <p className="text-[13px] mt-1 max-w-[34rem]" style={{ color: "var(--text-dim)" }}>
            Import a schedule or source material and build one organized workspace for classes, projects, deadlines, meetings, and study blocks.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Tap haptic="medium" onClick={() => { syncCoursesFromSchedule(); setNotice("Synced workspace entries from your schedule."); haptics.success(); }}
            className="w-11 h-11 rounded-full glass flex items-center justify-center" aria-label="Sync from schedule">
            <RefreshCw size={18} color="var(--accent-soft)" />
          </Tap>
          <Tap haptic="light" onClick={openNewCourse} className="w-11 h-11 rounded-full flex items-center justify-center"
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

      <div className="grid grid-cols-3 gap-2">
        <Metric label="Workspaces" value={courses.length} />
        <Metric label="Review" value={pendingCount} />
        <Metric label="Sources" value={courseSources.length} />
      </div>

      {courses.length === 0 ? (
        <div className="glass rounded-3xl p-5 text-center">
          <div className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center mb-3" style={{ background: "var(--fill)" }}>
            <GraduationCap size={25} color="var(--accent-soft)" />
          </div>
          <div className="text-[16px] font-bold">Build your first workspace</div>
          <div className="text-[12.5px] mt-1 mb-4" style={{ color: "var(--text-dim)" }}>
            Add a class, project, or track, attach source material, review the extracted items, then publish what matters.
          </div>
          <PrimaryButton onClick={openNewCourse}>Add workspace</PrimaryButton>
        </div>
      ) : (
        <div className="space-y-3">
          {courses.map((course) => {
            const items = courseItems.filter((item) => item.courseId === course.id);
            const next = items
              .filter((item) => item.date && item.status !== "dismissed" && dayjs(item.date).isAfter(dayjs().subtract(1, "day")))
              .sort((a, b) => (a.date || "").localeCompare(b.date || ""))[0];
            return (
              <Tap key={course.id} haptic="light" onClick={() => setSelectedCourseId(course.id)} className="w-full text-left glass rounded-3xl p-4 flex gap-3 items-center">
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
                            {COMPONENT_ABBR[c]}
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                  <div className="text-[11.5px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>
                    {items.filter((item) => item.status === "needsReview").length} to review
                    {next ? ` · Next: ${next.title} ${dayjs(next.date).format("MMM D")}` : ""}
                  </div>
                </div>
                <ChevronRight size={18} color="var(--text-dim)" />
              </Tap>
            );
          })}
        </div>
      )}

      <CourseFormSheet open={courseSheetOpen} onClose={() => setCourseSheetOpen(false)} initial={editingCourse} onSave={saveCourse} />
    </div>
  );
}

function CourseFormSheet({
  open,
  onClose,
  initial,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Course | null;
  onSave: (course: Omit<Course, "id" | "createdAt" | "updatedAt">) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [term, setTerm] = useState("");
  const [color, setColor] = useState(COURSE_COLORS[0]);
  const [priority, setPriority] = useState<CoursePriority>("normal");
  const [weeklyStudyHours, setWeeklyStudyHours] = useState(5);
  const [instructor, setInstructor] = useState("");
  const [location, setLocation] = useState("");

  useEffect(() => {
    if (!open) return;
    setCode(initial?.code || "");
    setName(initial?.name || "");
    setTerm(initial?.term || dayjs().format("YYYY"));
    setColor(initial?.color || COURSE_COLORS[0]);
    setPriority(initial?.priority || "normal");
    setWeeklyStudyHours(initial?.weeklyStudyHours || 5);
    setInstructor(initial?.instructor || "");
    setLocation(initial?.location || "");
  }, [open, initial]);

  const disabled = !name.trim() && !code.trim();
  return (
    <Sheet open={open} onClose={onClose} title={initial ? "Edit workspace" : "New workspace"}>
      <div className="space-y-4 pb-2">
        <div className="grid grid-cols-1 gap-3">
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Short label, ex. COEN 244 or Client A" className="course-input" />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Workspace name" className="course-input" />
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Season, timeframe, or year" className="course-input" />
        </div>
        <div>
          <div className="course-label">Color</div>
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
          <div className="course-label">Priority</div>
          <div className="grid grid-cols-3 gap-2">
            {PRIORITIES.map((p) => (
              <Chip key={p} active={priority === p} onClick={() => setPriority(p)}>{p}</Chip>
            ))}
          </div>
        </div>
        <label className="block">
          <div className="course-label">Study hours per week</div>
          <input type="number" min="0" step="0.5" value={weeklyStudyHours} onChange={(e) => setWeeklyStudyHours(Math.max(0, Number(e.target.value)))} className="course-input" />
        </label>
        <div className="grid grid-cols-1 gap-3">
          <input value={instructor} onChange={(e) => setInstructor(e.target.value)} placeholder="Instructor (optional)" className="course-input" />
          <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Default room or campus (optional)" className="course-input" />
        </div>
        <PrimaryButton disabled={disabled} onClick={() => onSave({
          code: cleanCourseCode(code),
          name: name.trim() || cleanCourseCode(code),
          term: term.trim() || dayjs().format("YYYY"),
          color,
          priority,
          weeklyStudyHours,
          instructor: instructor.trim() || undefined,
          location: location.trim() || undefined,
        })}>
          {initial ? "Save workspace" : "Create workspace"}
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
  const [type, setType] = useState<CourseSourceType>("syllabus");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileNote, setFileNote] = useState("");
  const [fileObj, setFileObj] = useState<File | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setType("syllabus");
    setTitle("");
    setText("");
    setFileName("");
    setFileNote("");
    setFileObj(undefined);
    setBusy(false);
  }, [open]);

  const pickFile = async (file?: File) => {
    if (!file) return;
    setFileName(file.name);
    setTitle((prev) => prev || file.name.replace(/\.[^.]+$/, ""));
    if (file.type.startsWith("text/") || /\.(txt|csv|md|ics)$/i.test(file.name)) {
      setText(await file.text());
      setFileNote("Readable text loaded — the planner will read it.");
      setFileObj(undefined); // we already have the text
    } else {
      setFileObj(file); // image / PDF → send to the AI directly
      setFileNote("The planner will read this file for dates and details.");
    }
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    haptics.impact("medium");
    try {
      await onSave(
        { courseId: course.id, type, title: title.trim() || sourceTypeLabel(type), fileName: fileName || undefined, rawText: text.trim() || undefined },
        { text, file: fileObj }
      );
    } finally {
      setBusy(false);
    }
  };
  const canSubmit = !!fileObj || !!text.trim();

  return (
    <Sheet open={open} onClose={onClose} title={`Add source to ${course.code || course.name}`}>
      <div className="space-y-4 pb-2">
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(112px, 1fr))" }}>
          {SOURCE_TYPES.map((s) => <Chip key={s} active={type === s} onClick={() => setType(s)}>{sourceTypeLabel(s)}</Chip>)}
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Source title" className="course-input" />
        <label className="w-full rounded-2xl p-4 flex items-center gap-3 cursor-pointer" style={{ background: "var(--fill)", border: "1px dashed var(--card-border)" }}>
          <Upload size={18} color="var(--accent-soft)" />
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold truncate">{fileName || "Choose file"}</div>
            <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{fileNote || "Text files load automatically. PDFs can be stored with pasted text."}</div>
          </div>
          <input type="file" accept=".txt,.csv,.md,.ics,.pdf,image/*" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
        </label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Or paste source text — deadlines, exams, grading, office hours, readings, project notes…"
          rows={7}
          className="course-input resize-none"
        />
        <PrimaryButton disabled={!canSubmit || busy} loading={busy} onClick={submit}>
          <span className="inline-flex items-center justify-center gap-2">
            {busy ? <><Spinner size={15} /> Reading source…</> : <><FileText size={15} /> Read my source</>}
          </span>
        </PrimaryButton>
        <div className="text-[11.5px] text-center" style={{ color: "var(--text-dim)" }}>
          The planner finds dates, deadlines and workload, then organizes them for you.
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
  onSave,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  item: CourseItem | null;
  onSave: (patch: Partial<CourseItem>) => void;
  onDelete: () => void;
}) {
  const [type, setType] = useState<CourseItemType>("deadline");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [recurrence, setRecurrence] = useState<Recurrence>("none");
  const [status, setStatus] = useState<CourseItemStatus>("needsReview");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!open || !item) return;
    setType(item.type);
    setTitle(item.title);
    setDate(item.date || "");
    setStart(item.start || "");
    setEnd(item.end || "");
    setRecurrence(item.recurrence || "none");
    setStatus(item.status);
    setNotes(item.notes || "");
  }, [open, item]);

  return (
    <Sheet open={open} onClose={onClose} title="Edit workspace item">
      <div className="space-y-4 pb-2">
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(102px, 1fr))" }}>
          {ITEM_TYPES.map((it) => <Chip key={it} active={type === it} onClick={() => setType(it)}>{labelForItemType(it)}</Chip>)}
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Item title" className="course-input" />
        <div className="grid grid-cols-2 gap-3">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="course-input col-span-2" />
          <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="course-input" />
          <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="course-input" />
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["none", "weekly", "monthly"] as Recurrence[]).map((r) => <Chip key={r} active={recurrence === r} onClick={() => setRecurrence(r)}>{r}</Chip>)}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["needsReview", "approved", "dismissed"] as CourseItemStatus[]).map((s) => <Chip key={s} active={status === s} onClick={() => setStatus(s)}>{statusLabel(s)}</Chip>)}
        </div>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="Notes" className="course-input resize-none" />
        <div className="flex gap-3">
          <Tap haptic="heavy" onClick={onDelete} className="px-4 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,80,80,0.14)", border: "1px solid rgba(255,80,80,0.4)" }}>
            <Trash2 size={18} color="#ff6b6b" />
          </Tap>
          <div className="flex-1">
            <PrimaryButton disabled={!title.trim()} onClick={() => onSave({
              type,
              title: title.trim(),
              date: date || undefined,
              start: start || undefined,
              end: end || undefined,
              recurrence,
              status,
              notes: notes.trim() || undefined,
            })}>
              Save item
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
    <Sheet open={open} onClose={onClose} title={`Link event to ${course.code || course.name}`}>
      <div className="space-y-4 pb-2">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" color="var(--text-dim)" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search calendar events" className="course-input pl-9" />
        </div>
        {candidates.length === 0 ? (
          <EmptyCard text="No unlinked calendar events match that search." />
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
                    {event.courseId ? " · linked elsewhere" : event.importLabel ? ` · ${event.importLabel}` : ""}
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
  return (
    <Sheet open={open} onClose={onClose} title={`Merge with ${course.code || course.name}?`}>
      <div className="space-y-3 pb-2">
        <div className="rounded-2xl p-3 text-[12.5px] leading-snug" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
          These syllabus items look like dates already on your calendar. Merge when they are the same class item so the event keeps both details.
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
                  {candidate.item.date ? dayjs(candidate.item.date).format("ddd, MMM D") : "No date"}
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
                <GitMerge size={13} /> Merge
              </Tap>
              <Tap haptic="selection" onClick={() => onSkip(candidate)} className="py-2 rounded-xl text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                Skip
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
}: {
  item: CourseItem;
  onClick: () => void;
  onApprove?: () => void;
  onDismiss?: () => void;
}) {
  const tone = item.status === "approved" ? "#4ade80" : item.status === "dismissed" ? "#ff6b6b" : "var(--accent-soft)";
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
      className="w-full text-left glass rounded-2xl p-3 flex gap-3 items-center"
    >
      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)", color: tone }}>
        {item.type === "grading" ? <Layers size={17} /> : item.status === "approved" ? <ClipboardCheck size={17} /> : <FileText size={17} />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13.5px] font-bold truncate">{item.title}</span>
          <span className="text-[10px] rounded-full px-2 py-0.5 shrink-0" style={{ background: "var(--fill)", color: tone }}>{labelForItemType(item.type)}</span>
        </div>
        <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
          {item.date ? dayjs(item.date).format("ddd, MMM D") : "No date yet"}
          {item.start ? ` · ${item.start}${item.end ? `-${item.end}` : ""}` : ""}
          {` · ${Math.round(item.confidence * 100)}%`}
        </div>
      </div>
      {item.status === "needsReview" && (onApprove || onDismiss) && (
        <div className="flex gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          <Tap haptic="selection" onClick={onApprove} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(74,222,128,0.15)" }}>
            <Check size={15} color="#4ade80" />
          </Tap>
          <Tap haptic="selection" onClick={onDismiss} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(255,80,80,0.12)" }}>
            <X size={15} color="#ff6b6b" />
          </Tap>
        </div>
      )}
    </motion.div>
  );
}

function ImportedBadge() {
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold tracking-wide shrink-0"
      style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>
      <Layers size={9} /> IMPORTED
    </span>
  );
}

function ActionCard({ icon: Icon, title, sub, onClick }: { icon: LucideIcon; title: string; sub: string; onClick: () => void }) {
  return (
    <Tap haptic="light" onClick={onClick} className="glass rounded-3xl p-4 text-left">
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

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="text-[12px] uppercase tracking-wide font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{title}</div>
      {children}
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

function statusLabel(status: CourseItemStatus) {
  if (status === "needsReview") return "Review";
  if (status === "approved") return "Approved";
  return "Dismissed";
}

function sourceTypeLabel(type: CourseSourceType) {
  if (type === "readingList") return "Reading list";
  if (type === "manual") return "Manual";
  return type;
}

function sortCourseItems(a: CourseItem, b: CourseItem) {
  const status = { needsReview: 0, approved: 1, dismissed: 2 };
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
