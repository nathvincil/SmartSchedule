import type { Course, CourseCategory } from "./types";

export const COURSE_SUBJECTS = [
  "Math",
  "Computer Science",
  "Physics",
  "Chemistry",
  "Biology",
  "Engineering",
  "Economics",
  "Business",
  "Psychology",
  "Political Science",
  "History",
  "English & Literature",
  "Languages",
  "Art & Design",
  "Music",
  "Philosophy",
  "Nursing & Health Sciences",
  "Other",
] as const;

export const COURSE_LEVELS = ["Intro", "Intermediate", "Advanced", "Graduate"] as const;

export type CourseSubject = (typeof COURSE_SUBJECTS)[number];
export type CourseLevel = (typeof COURSE_LEVELS)[number];

const SUBJECT_SET = new Set<string>(COURSE_SUBJECTS);
const LEVEL_SET = new Set<string>(COURSE_LEVELS);

export interface CourseClassificationInput {
  code?: string;
  name?: string;
  topics?: string[];
}

export function validateCourseCategoryResponse(value: unknown): CourseCategory | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const subject = typeof candidate.subject === "string" ? candidate.subject.trim() : "";
  const level = typeof candidate.level === "string" ? candidate.level.trim() : "";
  if (!SUBJECT_SET.has(subject) || !LEVEL_SET.has(level)) return null;
  return { subject, level };
}

export function courseClassificationPrompt(input: CourseClassificationInput): string {
  const topics = (input.topics || []).map((topic) => topic.trim()).filter(Boolean).slice(0, 30);
  return `Classify one course for a privacy-preserving, cross-school leaderboard cohort.
Return JSON with exactly {"subject":"...","level":"..."}.
subject MUST be exactly one of: ${COURSE_SUBJECTS.join(", ")}.
level MUST be exactly one of: ${COURSE_LEVELS.join(", ")}.
Use course numbering as a default heuristic: 100-level = Intro, 200-level = Intermediate, 300+ = Advanced, 500+ or a graduate prefix = Graduate. Course naming conventions vary, so use the title and topics as supporting evidence.
Never return a raw school name or raw course code as either value.

Course code: ${(input.code || "").trim() || "not provided"}
Course name: ${(input.name || "").trim() || "not provided"}
Topics: ${topics.length ? topics.join("; ") : "not provided"}`;
}

/** Applies automatic classification only while the category remains AI-owned/unset. */
export function applyAutomaticCourseCategory(course: Course, category: CourseCategory): Course {
  if (course.categorySource === "manual") return course;
  const validated = validateCourseCategoryResponse(category);
  if (!validated) return course;
  return { ...course, category: validated, categorySource: "ai" };
}

export function courseCategoryKey(category?: CourseCategory): string | null {
  const validated = validateCourseCategoryResponse(category);
  return validated ? `${validated.subject}|${validated.level}` : null;
}

export function parseCourseCategoryKey(value: unknown): CourseCategory | null {
  const [subject, level, extra] = String(value || "").split("|");
  if (extra !== undefined) return null;
  return validateCourseCategoryResponse({ subject, level });
}

/** Unclassified courses deliberately have no cohort key and cannot enter a leaderboard. */
export function courseBelongsToCohort(course: Course, categoryKey: string): boolean {
  const ownKey = courseCategoryKey(course.category);
  return ownKey !== null && ownKey === categoryKey;
}
