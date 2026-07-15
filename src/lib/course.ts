import dayjs from "dayjs";
import type { Course, CourseItem, CourseItemType, Recurrence, SchedEvent } from "./types";
import type { SyllabusItem } from "./ai";
import { toMin } from "./date";

export const COURSE_COLORS = ["#7c3aed", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#6366f1", "#14b8a6"];

const APPROVE_TYPES = new Set<CourseItemType>(["deadline", "exam", "quiz", "lecture", "lab", "officeHours"]);

/** Map an AI-extracted syllabus item to a reviewable course item. High-confidence
 * dated items are pre-approved so they can be published / planned immediately. */
const MEETING_TYPES = new Set<CourseItemType>(["lecture", "lab", "officeHours"]);
const isBlank = (v?: string) => !v || /^(null|undefined|n\/?a|none|-)$/i.test(v.trim());
const SYLLABUS_RECURRENCES = new Set<Recurrence>(["none", "daily", "weekly", "biweekly", "monthly", "yearly"]);
const COURSE_ITEM_TYPES = new Set<CourseItemType>(["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"]);

function cleanDateValue(value?: string): string | undefined {
  if (isBlank(value)) return undefined;
  const m = value!.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return undefined;
  return safeDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]))?.date;
}

function cleanTimeValue(value?: string): string | undefined {
  if (isBlank(value)) return undefined;
  const m = value!.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return undefined;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return undefined;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function cleanRecurrenceValue(value?: string): Recurrence | undefined {
  const raw = value?.trim().toLowerCase();
  return raw && SYLLABUS_RECURRENCES.has(raw as Recurrence) ? raw as Recurrence : undefined;
}

function cleanCourseItemType(value: unknown): CourseItemType {
  const raw = String(value || "").trim();
  if (raw === "tutorial" || raw === "seminar" || raw === "class") return "lecture";
  return COURSE_ITEM_TYPES.has(raw as CourseItemType) ? raw as CourseItemType : "topic";
}

export function syllabusItemToCourseItem(courseId: string, sourceId: string, it: SyllabusItem): Omit<CourseItem, "id" | "createdAt"> {
  const type = cleanCourseItemType(it.type);
  const date = cleanDateValue(it.date);
  const start = cleanTimeValue(it.start);
  const rawEnd = cleanTimeValue(it.end);
  const end = start && rawEnd && toMin(rawEnd) > toMin(start) ? rawEnd : undefined;
  const weight = isBlank(it.weight) ? "" : it.weight!.trim();
  const notes = [isBlank(it.notes) ? "" : it.notes!.trim(), weight ? `Weight: ${weight}` : ""].filter(Boolean).join("\n") || undefined;
  // a meeting with a time but no explicit cadence is almost always weekly
  const parsedRecurrence = cleanRecurrenceValue(it.recurrence);
  const recurrence = parsedRecurrence && parsedRecurrence !== "none" ? parsedRecurrence : MEETING_TYPES.has(type) && start ? "weekly" : parsedRecurrence;
  const approved = it.confidence >= 0.75 && !!date && APPROVE_TYPES.has(type);
  return {
    courseId,
    sourceId,
    type,
    title: it.title,
    date,
    start,
    end,
    recurrence,
    notes,
    confidence: it.confidence,
    status: approved ? "approved" : "needsReview",
  };
}

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const DATED_TYPES = new Set<CourseItemType>(["deadline", "exam", "quiz", "lecture", "lab", "officeHours"]);

type DraftItem = Omit<CourseItem, "id" | "createdAt">;

export function cleanCourseCode(value: string) {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

export function courseLabel(course?: Course | null) {
  if (!course) return "Course";
  return course.code ? `${course.code} - ${course.name}` : course.name;
}

export function extractCourseItems(courseId: string, sourceId: string, text: string): DraftItem[] {
  const seen = new Set<string>();
  const items: DraftItem[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 4 && line.length <= 260);

  for (const rawLine of lines) {
    const type = classifyCourseLine(rawLine);
    const dateInfo = parseLineDate(rawLine);
    const timeInfo = parseLineTime(rawLine);
    const recurrence = inferRecurrence(rawLine);
    if (!type) continue;
    if (!dateInfo && type !== "grading" && type !== "topic" && !timeInfo) continue;

    const title = buildItemTitle(rawLine, type);
    const key = `${type}|${title.toLowerCase()}|${dateInfo?.date || ""}|${timeInfo?.start || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const confidence = scoreConfidence(rawLine, type, !!dateInfo, !!timeInfo);
    items.push({
      courseId,
      sourceId,
      type,
      title,
      date: dateInfo?.date,
      start: timeInfo?.start,
      end: timeInfo?.end,
      recurrence,
      notes: rawLine,
      confidence,
      status: confidence >= 0.78 && DATED_TYPES.has(type) ? "approved" : "needsReview",
    });
  }

  return items.slice(0, 80);
}

export function courseItemToEvent(course: Course, item: CourseItem): Omit<SchedEvent, "id"> | null {
  const date = cleanDateValue(item.date);
  if (!date) return null;
  const isDeadline = item.type === "deadline" || item.type === "reading";
  const itemStart = cleanTimeValue(item.start);
  const itemEnd = cleanTimeValue(item.end);
  const start = itemStart || (isDeadline ? "23:00" : "09:00");
  const end = itemEnd && toMin(itemEnd) > toMin(start) ? itemEnd : (isDeadline ? "23:59" : addMinutes(start, item.type === "exam" ? 120 : 75));
  const titlePrefix = item.type === "deadline" ? "Due" : labelForItemType(item.type);
  const itemRecurrence = cleanRecurrenceValue(item.recurrence);
  const recurrence = itemRecurrence && itemRecurrence !== "none" ? itemRecurrence : "none";
  return {
    title: `${titlePrefix}: ${course.code || course.name} - ${item.title}`.replace(/\s+-\s+$/, ""),
    category: "school",
    date,
    start,
    end,
    location: course.location,
    notes: [item.notes, `Course: ${courseLabel(course)}`].filter(Boolean).join("\n"),
    importLabel: course.code || course.name,
    importCategory: "school",
    courseId: course.id,
    courseItemId: item.id,
    sourceId: item.sourceId,
    recurrence,
    recurrenceEnd: recurrence !== "none" ? semesterEndFor(date) : undefined,
    reminderLeadMinutes: item.type === "exam" ? 1440 : item.type === "deadline" || item.type === "quiz" ? 720 : undefined,
  };
}

export function buildStudyPlan(course: Course, items: CourseItem[], existingEvents: SchedEvent[]): Omit<SchedEvent, "id">[] {
  return buildStudyPlanForDate(course, items, existingEvents, dayjs().format("YYYY-MM-DD"));
}

/** Deterministic study-plan builder for release tests and date-anchored callers. */
export function buildStudyPlanForDate(course: Course, items: CourseItem[], existingEvents: SchedEvent[], todayISO: string): Omit<SchedEvent, "id">[] {
  const today = dayjs(todayISO).startOf("day");
  if (!today.isValid()) return [];
  const planned: Omit<SchedEvent, "id">[] = [];
  const targets = items
    .filter((item) => item.status === "approved" && item.date && ["deadline", "exam", "quiz"].includes(item.type))
    .filter((item) => dayjs(item.date).isAfter(today))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  for (const item of targets) {
    const existing = existingEvents.some((e) => e.courseItemId === item.id && e.title.toLowerCase().includes("study"));
    if (existing) continue;
    const count = sessionCount(course, item.type);
    const offsets = count >= 4 ? [10, 7, 4, 2] : count === 3 ? [7, 4, 2] : [4, 2];
    const due = dayjs(item.date).startOf("day");

    for (const offset of offsets.slice(0, count)) {
      const day = due.subtract(offset, "day");
      if (!day.isAfter(today)) continue;
      const slot = firstOpenSlot(day.format("YYYY-MM-DD"), [...existingEvents, ...planned]);
      if (!slot) continue;
      planned.push({
        title: `Study ${course.code || course.name}: ${item.title}`,
        category: "school",
        date: day.format("YYYY-MM-DD"),
        start: slot.start,
        end: slot.end,
        notes: `Built from ${labelForItemType(item.type).toLowerCase()}: ${item.title}`,
        importLabel: course.code || course.name,
        importCategory: "school",
        courseId: course.id,
        courseItemId: item.id,
        sourceId: item.sourceId,
        recurrence: "none",
        reminderLeadMinutes: 60,
      });
    }
  }

  return planned;
}

export function labelForItemType(type: CourseItemType) {
  switch (type) {
    case "deadline": return "Deadline";
    case "exam": return "Exam";
    case "quiz": return "Quiz";
    case "lecture": return "Lecture";
    case "lab": return "Lab";
    case "officeHours": return "Office hours";
    case "reading": return "Reading";
    case "grading": return "Grading";
    default: return "Topic";
  }
}

function classifyCourseLine(line: string): CourseItemType | null {
  const l = line.toLowerCase();
  if (/\b(final|midterm|exam|test)\b/.test(l)) return "exam";
  if (/\bquiz(zes)?\b/.test(l)) return "quiz";
  if (/\b(lab|laboratory|studio)\b/.test(l)) return "lab";
  if (/\boffice hours?\b/.test(l)) return "officeHours";
  if (/\b(read|reading|chapter|chapters|pages?)\b/.test(l)) return "reading";
  if (/\b(due|deadline|assignment|homework|project|paper|essay|report|deliverable|submission)\b/.test(l)) return "deadline";
  if (/\b(lecture|class|seminar|tutorial)\b/.test(l)) return "lecture";
  if (/\b(grade|grading|weight|worth|percent|%)\b/.test(l)) return "grading";
  if (/^week\s+\d+\b/i.test(line)) return "topic";
  return null;
}

function parseLineDate(line: string): { date: string } | null {
  const iso = line.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return safeDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  const monthFirst = new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`, "i").exec(line);
  if (monthFirst) {
    const year = monthFirst[3] ? Number(monthFirst[3]) : inferYear(MONTHS[monthFirst[1].toLowerCase().replace(".", "")], Number(monthFirst[2]));
    return safeDate(year, MONTHS[monthFirst[1].toLowerCase().replace(".", "")], Number(monthFirst[2]));
  }

  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?(?:,?\\s+(20\\d{2}))?\\b`, "i").exec(line);
  if (dayFirst) {
    const month = MONTHS[dayFirst[2].toLowerCase().replace(".", "")];
    const year = dayFirst[3] ? Number(dayFirst[3]) : inferYear(month, Number(dayFirst[1]));
    return safeDate(year, month, Number(dayFirst[1]));
  }

  const numeric = line.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (numeric) {
    let a = Number(numeric[1]);
    let b = Number(numeric[2]);
    let year = numeric[3] ? Number(numeric[3]) : undefined;
    if (year && year < 100) year += 2000;
    const month = a > 12 ? b - 1 : a - 1;
    const day = a > 12 ? a : b;
    return safeDate(year ?? inferYear(month, day), month, day);
  }

  return null;
}

function parseLineTime(line: string): { start: string; end: string } | null {
  const range = line.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|\u2013|\u2014|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/i);
  if (range) {
    const endMeridiem = normalizeMeridiem(range[6]);
    const startMeridiem = normalizeMeridiem(range[3]) || endMeridiem;
    const start = normalizeTime(Number(range[1]), Number(range[2] || 0), startMeridiem);
    const end = normalizeTime(Number(range[4]), Number(range[5] || 0), endMeridiem || startMeridiem);
    if (start && end && start !== end) return { start, end };
  }

  const single = line.match(/\b(\d{1,2})(?::(\d{2}))\s*(am|pm|a\.m\.|p\.m\.)\b/i);
  if (single) {
    const start = normalizeTime(Number(single[1]), Number(single[2] || 0), normalizeMeridiem(single[3]));
    if (start) return { start, end: addMinutes(start, 75) };
  }

  return null;
}

function inferRecurrence(line: string): Recurrence {
  const l = line.toLowerCase();
  if (/\b(every|weekly|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/.test(l)) return "weekly";
  return "none";
}

function scoreConfidence(line: string, type: CourseItemType, hasDate: boolean, hasTime: boolean) {
  let score = 0.42;
  if (hasDate) score += 0.28;
  if (hasTime) score += 0.12;
  if (type === "exam" || type === "deadline" || type === "quiz") score += 0.12;
  if (/\b(tbd|tentative|approx|maybe|optional)\b/i.test(line)) score -= 0.18;
  return Math.max(0.2, Math.min(0.96, Math.round(score * 100) / 100));
}

function buildItemTitle(line: string, type: CourseItemType) {
  const cleaned = line
    .replace(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g, "")
    .replace(new RegExp(`\\b(${MONTH_RE})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+20\\d{2})?\\b`, "ig"), "")
    .replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?(?:,?\\s+20\\d{2})?\\b`, "ig"), "")
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, "")
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?\s*(?:-|\u2013|\u2014|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?\b/ig, "")
    .replace(/^\s*[-*:;,.]+|[-*:;,.]+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length >= 4) return cleaned.slice(0, 96);
  return labelForItemType(type);
}

function safeDate(year: number, month: number, day: number): { date: string } | null {
  const d = dayjs(new Date(year, month, day));
  if (!d.isValid() || d.month() !== month || d.date() !== day) return null;
  return { date: d.format("YYYY-MM-DD") };
}

function inferYear(month: number, day: number) {
  const now = dayjs();
  const thisYear = dayjs(new Date(now.year(), month, day));
  return thisYear.isBefore(now.subtract(180, "day")) ? now.year() + 1 : now.year();
}

function semesterEndFor(dateISO: string) {
  const d = dayjs(dateISO);
  const m = d.month();
  const endMonth = m <= 3 ? 3 : m <= 7 ? 7 : 11;
  return d.month(endMonth).endOf("month").format("YYYY-MM-DD");
}

function normalizeMeridiem(value?: string) {
  if (!value) return "";
  return value.toLowerCase().replace(/\./g, "").startsWith("p") ? "pm" : "am";
}

function normalizeTime(hour: number, minute: number, meridiem: string) {
  if (hour < 0 || hour > 24 || minute < 0 || minute > 59) return null;
  let h = hour;
  if (meridiem === "pm" && h < 12) h += 12;
  if (meridiem === "am" && h === 12) h = 0;
  if (!meridiem && h <= 7) h += 12;
  if (h >= 24) return null;
  return `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function addMinutes(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor((total % 1440) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function sessionCount(course: Course, itemType: CourseItem["type"]) {
  const base = itemType === "exam" ? 3 : itemType === "quiz" ? 2 : 2;
  const priority = course.priority === "high" ? 1 : course.priority === "low" ? -1 : 0;
  const load = course.weeklyStudyHours >= 8 ? 1 : course.weeklyStudyHours <= 2 ? -1 : 0;
  return Math.max(1, Math.min(4, base + priority + load));
}

function firstOpenSlot(date: string, events: Pick<SchedEvent, "date" | "start" | "end" | "cancelled">[]) {
  const candidates = [
    { start: "18:00", end: "19:30" },
    { start: "19:30", end: "21:00" },
    { start: "10:00", end: "11:30" },
    { start: "14:00", end: "15:30" },
  ];
  const dayEvents = events.filter((e) => e.date === date && !e.cancelled);
  return candidates.find((slot) => !dayEvents.some((e) => toMin(slot.start) < toMin(e.end) && toMin(e.start) < toMin(slot.end))) || null;
}
