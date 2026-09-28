import dayjs from "dayjs";
import type { Course, CourseComponent, SchedEvent } from "./types";
import { COURSE_COLORS } from "./course";

// ── Title parsing ───────────────────────────────────────────────────────────

// Department code: 2–4 letters + 3–4 digits (PHYS 101, MATH-204, COMP250, BIOL 2010)
const CODE_RE = /\b([A-Za-z]{2,4})\s?-?\s?(\d{3,4}[A-Za-z]?)\b/;
// Letter prefixes that look like codes but aren't departments
const CODE_STOP = new Set(["room", "rm", "hall", "bldg", "fall", "week", "unit", "grp", "sect", "sept", "apt"]);

// Component keywords — whole-word, multilingual (EN / FR incl. Québec / ES / DE / PT).
// Order = match priority (more specific before lecture).
const COMPONENT_WORDS: [CourseComponent, string[]][] = [
  ["lab", ["lab", "labo", "laboratory", "laboratoire", "laboratorio", "praktikum", "tp", "travaux pratiques", "practica", "práctica"]],
  ["tutorial", ["tutorial", "tutorat", "td", "travaux diriges", "travaux dirigés", "recitation", "discussion", "tutoria", "tutoría", "ubung", "übung", "dgd"]],
  ["seminar", ["seminar", "seminaire", "séminaire", "seminario"]],
  ["conference", ["conference", "conférence", "conf", "conferencia", "konferenz"]],
  ["workshop", ["workshop", "atelier", "taller", "werkstatt"]],
  ["exam", ["exam", "examen", "midterm", "mid-term", "final", "prufung", "prüfung", "klausur", "prova", "parcial", "test"]],
  ["lecture", ["lecture", "lec", "class", "cours magistral", "magistral", "cours", "cm", "clase", "vorlesung", "aula", "lezione"]],
];

export interface ParsedCourseTitle {
  code: string | null; // normalized display form, e.g. "PHYS 101"
  name: string; // human course name with code/component/section stripped
  component: CourseComponent;
  section: string | null; // e.g. "L01", "A", "2"
}

function hasWord(haystack: string, word: string): boolean {
  // whole-word/phrase match; escape regex specials
  const w = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-zà-ú0-9])${w}([^a-zà-ú0-9]|$)`, "i").test(haystack);
}

function detectComponent(lower: string, recurring: boolean): CourseComponent {
  for (const [comp, words] of COMPONENT_WORDS) {
    if (words.some((w) => hasWord(lower, w))) return comp;
  }
  return recurring ? "lecture" : "other";
}

function detectSection(text: string): string | null {
  // "Section A", "sec 02", "group 3"
  const labelled = text.match(/\b(?:sec(?:tion)?|grp|group|sect|gr)\.?\s*([A-Za-z]?\d{1,3}|[A-Za-z])\b/i);
  if (labelled) return labelled[1].toUpperCase();
  // trailing "(B)" / "(A1)"
  const paren = text.match(/\(([A-Za-z]{0,3}\d{0,3})\)\s*$/);
  if (paren && paren[1]) return paren[1].toUpperCase();
  // standalone token like "L01", "T2", "LEC001" (letters then digits)
  const token = text.match(/\b([A-Za-z]{1,3}\d{1,3})\b/);
  if (token) return token[1].toUpperCase();
  return null;
}

export function parseCourseTitle(title: string, recurring = false): ParsedCourseTitle {
  const raw = (title || "").trim();
  const lower = raw.toLowerCase();

  // course code
  let code: string | null = null;
  const cm = CODE_RE.exec(raw);
  if (cm && !CODE_STOP.has(cm[1].toLowerCase())) {
    code = `${cm[1].toUpperCase()} ${cm[2].toUpperCase()}`;
  }

  const component = detectComponent(lower, recurring);
  let section = detectSection(code ? raw.replace(cm![0], " ") : raw);

  // build the human name: strip code, component words, section markers, noise
  let name = raw;
  if (cm) name = name.replace(cm[0], " ");
  // strip the matched component word(s)
  for (const [, words] of COMPONENT_WORDS) {
    for (const w of words) {
      name = name.replace(new RegExp(`(^|[^a-zà-ú0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-zà-ú0-9]|$)`, "ig"), " ");
    }
  }
  name = name
    .replace(/\b(?:sec(?:tion)?|grp|group|sect|gr)\.?\s*(?:[A-Za-z]?\d{1,3}|[A-Za-z])\b/gi, " ")
    .replace(/\([A-Za-z]{0,3}\d{0,3}\)/g, " ")
    .replace(/\b[A-Za-z]{1,3}\d{1,3}\b/g, " ")
    .replace(/[–—•|]+/g, " ")
    .replace(/^[\s\-:;,.]+|[\s\-:;,.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // a bare leftover number/letter is a section, not a name
  if (/^[A-Za-z]?\d{1,3}$/.test(name) || name.length < 2) {
    if (!section && /\d/.test(name)) section = name.toUpperCase();
    name = "";
  }
  if (!name) name = code || raw || "Course";
  return { code, name, component, section };
}

// ── Identity & dedup keys ────────────────────────────────────────────────────

export function courseKey(parsed: Pick<ParsedCourseTitle, "code" | "name">): string {
  if (parsed.code) return "c:" + parsed.code.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return "n:" + parsed.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function courseKeyForCourse(c: Course): string {
  if (c.code && c.code.trim()) return "c:" + c.code.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return "n:" + c.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

/** A meeting's identity for duplicate detection. Includes section + exact times +
 * weekday + location, so two *distinct* sections never collapse — only an exact
 * re-import of the same meeting does. */
export function meetingKey(e: Pick<SchedEvent, "title" | "date" | "start" | "end" | "location" | "room" | "recurrence">): string {
  const p = parseCourseTitle(e.title, isRecurring(e.recurrence));
  const slot = isRecurring(e.recurrence) ? "w" + dayjs(e.date).day() : e.date;
  const loc = (e.location || "").replace(/\s+/g, " ").trim().toLowerCase();
  return [courseKey(p), p.component, p.section || "", slot, e.start, e.end, loc, ...(e.room ? [e.room.trim().toLowerCase()] : [])].join("|");
}

function isRecurring(r?: string): boolean {
  return !!r && r !== "none";
}

/** Class meeting = anything carrying a course code, or any recurring school event. */
function isClassMeeting(parsed: ParsedCourseTitle, e: Pick<SchedEvent, "recurrence">): boolean {
  return !!parsed.code || isRecurring(e.recurrence);
}

// ── Derivation ───────────────────────────────────────────────────────────────

export interface CourseGroup {
  key: string;
  existingCourseId: string | null; // matched course to reuse, else null → create new
  code: string;
  name: string;
  earliestDate: string | null;
  members: { eventId: string; component: CourseComponent; section: string | null; clearStaleLinks?: boolean }[];
}

/**
 * Group unlinked school class-meetings into courses, reusing any existing course
 * with the same identity (lab/tutorial fold into their parent course; no dupes).
 * Returns only groups that have at least one event to link.
 */
export function deriveCourseGroups(events: SchedEvent[], courses: Course[]): CourseGroup[] {
  const existingByKey = new Map<string, string>();
  for (const c of courses) existingByKey.set(courseKeyForCourse(c), c.id);
  const courseIds = new Set(courses.map((c) => c.id));

  // events already linked anchor their key → courseId (so siblings attach to the same course)
  const groups = new Map<string, CourseGroup>();
  for (const e of events) {
    if (e.category !== "school") continue;
    if (e.courseAutoLinkSuppressed) continue;
    const parsed = parseCourseTitle(e.title, isRecurring(e.recurrence));
    if (!isClassMeeting(parsed, e)) continue;
    const key = courseKey(parsed);
    const liveCourseId = e.courseId && courseIds.has(e.courseId) ? e.courseId : null;
    if (liveCourseId) {
      if (!existingByKey.has(key)) existingByKey.set(key, liveCourseId);
      continue; // already linked — nothing to do
    }
    let g = groups.get(key);
    if (!g) {
      g = { key, existingCourseId: existingByKey.get(key) ?? null, code: parsed.code || "", name: parsed.name, earliestDate: null, members: [] };
      groups.set(key, g);
    }
    if (!g.code && parsed.code) g.code = parsed.code;
    // prefer a lecture's name as the canonical course name
    if (parsed.component === "lecture" && parsed.name) g.name = parsed.name;
    if (e.date && (!g.earliestDate || e.date < g.earliestDate)) g.earliestDate = e.date;
    g.members.push({ eventId: e.id, component: parsed.component, section: parsed.section, clearStaleLinks: !!e.courseId });
  }

  // re-resolve existing matches now that linked events may have registered keys
  for (const g of groups.values()) {
    if (!g.existingCourseId) g.existingCourseId = existingByKey.get(g.key) ?? null;
  }

  return [...groups.values()].filter((g) => g.members.length > 0);
}

export function inferTerm(date: string | null): string {
  if (!date) return "";
  const d = dayjs(date);
  const m = d.month(); // 0-11
  const season = m <= 3 ? "Winter" : m <= 7 ? "Summer" : "Fall";
  return `${season} ${d.year()}`;
}

export function pickCourseColor(index: number): string {
  return COURSE_COLORS[index % COURSE_COLORS.length];
}

// ── Import-time meeting dedup ─────────────────────────────────────────────────

/**
 * Drop incoming school meetings that exactly match an existing scheduled meeting
 * (same course + component + section + weekday + times + location). Distinct
 * sections survive because their section/time differ. Returns kept events + how
 * many were skipped as duplicates.
 */
export function filterDuplicateMeetings<T extends Pick<SchedEvent, "title" | "category" | "date" | "start" | "end" | "location" | "recurrence">>(
  incoming: T[],
  existing: SchedEvent[]
): { kept: T[]; skipped: number } {
  const seen = new Set<string>();
  for (const e of existing) {
    if (e.category !== "school" || e.cancelled) continue;
    const p = parseCourseTitle(e.title, isRecurring(e.recurrence));
    if (!isClassMeeting(p, e)) continue;
    seen.add(meetingKey(e));
  }
  const kept: T[] = [];
  let skipped = 0;
  for (const e of incoming) {
    if (e.category !== "school") { kept.push(e); continue; }
    const p = parseCourseTitle(e.title, isRecurring(e.recurrence));
    if (!isClassMeeting(p, e)) { kept.push(e); continue; }
    const k = meetingKey(e);
    if (seen.has(k)) { skipped++; continue; }
    seen.add(k);
    kept.push(e);
  }
  return { kept, skipped };
}
