// Academic-term scoping.
//
// `Course.term` has always existed as free text ("Fall 2026", "2026", "W25"), auto-inferred
// from the course's dates on import. This module turns it into a scope the user can switch,
// so past semesters stay in the app and can be revisited instead of piling into one endless
// course list.
//
// Scope boundary — deliberately narrow. The active term filters COURSE-SHAPED surfaces only
// (the workspace list, grades, GPA). It must never filter calendar events, XP grants, or
// leaderboard cohorts: those are time-based or server-owned, and silently hiding a real
// event because it sits outside the selected term would look like data loss. Anything that
// answers "what is on my schedule" stays global; only "which courses am I studying" narrows.

import type { Course } from "./types";
import { semesterSortValue } from "./performanceAnalytics";

/** Sentinel for "don't scope — show every term at once". Stored as the empty string. */
export const ALL_TERMS = "";

/**
 * Every distinct non-empty term, most recent first.
 *
 * `extraTerms` carries semesters the user created by hand that have no courses yet. Without
 * them a newly added semester would be unknown the moment it was created — unselectable, and
 * resolved away as stale by resolveActiveTerm.
 */
export function knownTerms(courses: readonly Course[], extraTerms: readonly string[] = []): string[] {
  const terms = new Set<string>();
  for (const course of courses) {
    const term = (course.term || "").trim();
    if (term) terms.add(term);
  }
  for (const extra of extraTerms) {
    const term = (extra || "").trim();
    if (term) terms.add(term);
  }
  return [...terms].sort((left, right) => {
    const [leftYear, leftSeason, leftLabel] = semesterSortValue(left);
    const [rightYear, rightSeason, rightLabel] = semesterSortValue(right);
    // Newest first: descending year, then descending season within the year.
    return rightYear - leftYear || rightSeason - leftSeason || leftLabel.localeCompare(rightLabel);
  });
}

/** The term a fresh install should land on: the most recent one the user actually has. */
export function defaultTerm(courses: readonly Course[], extraTerms: readonly string[] = []): string {
  return knownTerms(courses, extraTerms)[0] ?? ALL_TERMS;
}

/**
 * Resolve the term to actually scope by.
 *
 * A stored term that no longer matches any course (renamed, or its last course was deleted)
 * must NOT silently hide everything — that reads as data loss. Fall back to showing all.
 */
export function resolveActiveTerm(
  activeTerm: string,
  courses: readonly Course[],
  extraTerms: readonly string[] = [],
): string {
  const term = (activeTerm || "").trim();
  if (!term) return ALL_TERMS;
  // A user-created semester stays valid with zero courses — selecting it should show an
  // empty term ready to be filled, not silently bounce back to "all semesters".
  return knownTerms(courses, extraTerms).includes(term) ? term : ALL_TERMS;
}

/**
 * Calendar-derived semester labels around a date: the previous, current, and next one.
 *
 * Seasons match inferTerm() in courseSync.ts exactly (Jan–Apr Winter, May–Aug Summer,
 * Sep–Dec Fall) so a hand-added course lands in the same term an imported one would —
 * previously the manual form defaulted to a bare year ("2026"), which then showed up as its
 * own separate semester alongside the real "Fall 2026".
 */
export function suggestedTerms(todayISO: string): string[] {
  const date = new Date(`${todayISO}T00:00:00`);
  if (Number.isNaN(date.getTime())) return [];
  const seasons = ["Winter", "Summer", "Fall"] as const;
  const year = date.getFullYear();
  const month = date.getMonth(); // 0-11
  const index = month <= 3 ? 0 : month <= 7 ? 1 : 2;
  const out: string[] = [];
  for (const offset of [-1, 0, 1]) {
    const slot = index + offset;
    const wrappedYear = year + Math.floor(slot / seasons.length);
    const season = seasons[((slot % seasons.length) + seasons.length) % seasons.length];
    out.push(`${season} ${wrappedYear}`);
  }
  return out;
}

/**
 * The semester an import silently guessed that the user has never been asked about.
 *
 * Imports auto-assign `term: inferTerm(earliestDate)` when they create courses, so a
 * schedule dropped in during August lands in "Summer 2026" without anyone confirming that is
 * what the student calls it. This surfaces that guess ONCE per term so it can be accepted or
 * corrected, and returns null forever after — which is the "if it wasn't done already" part:
 * a term the user has confirmed, or renamed, is never re-suggested.
 *
 * Only `autoCreated` courses qualify. A course the user typed a term into themselves needs no
 * confirmation — they already made the choice.
 */
export function pendingTermSuggestion(
  courses: readonly Course[],
  confirmedTerms: readonly string[],
): { term: string; courseIds: string[] } | null {
  const confirmed = new Set((confirmedTerms || []).map((value) => value.trim()).filter(Boolean));
  const byTerm = new Map<string, string[]>();
  for (const course of courses) {
    if (!course.autoCreated) continue;
    const term = (course.term || "").trim();
    if (!term || confirmed.has(term)) continue;
    byTerm.set(term, [...(byTerm.get(term) || []), course.id]);
  }
  if (!byTerm.size) return null;
  // Newest unconfirmed term first, so a fresh import is what gets asked about.
  const [term] = knownTerms([...byTerm.keys()].map((value) => ({ term: value }) as Course));
  const courseIds = byTerm.get(term);
  return term && courseIds?.length ? { term, courseIds } : null;
}

/** Courses in the active term. `ALL_TERMS` (or an unknown term) returns everything. */
export function coursesForTerm(
  courses: readonly Course[],
  activeTerm: string,
  extraTerms: readonly string[] = [],
): Course[] {
  const term = resolveActiveTerm(activeTerm, courses, extraTerms);
  if (term === ALL_TERMS) return [...courses];
  return courses.filter((course) => (course.term || "").trim() === term);
}
