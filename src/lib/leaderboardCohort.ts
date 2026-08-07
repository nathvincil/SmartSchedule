import type { Course } from "./types";

/**
 * Semester identity is deliberately based on the user's normalized term label.
 * Course.term is the shared academic identity already used by imports and the workspace
 * semester picker (for example, "Fall 2026"), so the leaderboard must use that same value.
 */
export function normalizeSemesterKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .slice(0, 64);
}

export function leaderboardCohortKey(categoryKey: string, semesterKey: string): string {
  const normalizedSemester = normalizeSemesterKey(semesterKey);
  return categoryKey && normalizedSemester ? `${categoryKey}::${normalizedSemester}` : "";
}

export function semesterKeyForCourse(course?: Pick<Course, "term"> | null): string | undefined {
  const key = normalizeSemesterKey(course?.term);
  return key || undefined;
}

export function academicSemesterBoundsForKey(value: unknown): { start: string; end: string } | null {
  const key = normalizeSemesterKey(value);
  const match = /^(winter|summer|fall) (\d{4})$/.exec(key);
  if (!match) return null;
  const year = Number(match[2]);
  if (match[1] === "winter") return { start: `${year}-01-01`, end: `${year}-04-30` };
  if (match[1] === "summer") return { start: `${year}-05-01`, end: `${year}-08-31` };
  return { start: `${year}-09-01`, end: `${year}-12-31` };
}

/**
 * The academic labels used by imports are Winter (Jan-Apr), Summer (May-Aug), and Fall
 * (Sep-Dec). Synthetic leaderboard activity uses this only to stay in the same cohort as
 * users whose current term was inferred from the calendar date.
 */
export function academicSemesterForDate(input: Date | string = new Date()): {
  key: string;
  start: string;
  end: string;
} {
  const date = input instanceof Date ? new Date(input) : new Date(input);
  const safeDate = Number.isFinite(date.valueOf()) ? date : new Date();
  const year = safeDate.getUTCFullYear();
  const month = safeDate.getUTCMonth();
  if (month <= 3) return { key: `winter ${year}`, start: `${year}-01-01`, end: `${year}-04-30` };
  if (month <= 7) return { key: `summer ${year}`, start: `${year}-05-01`, end: `${year}-08-31` };
  return { key: `fall ${year}`, start: `${year}-09-01`, end: `${year}-12-31` };
}
