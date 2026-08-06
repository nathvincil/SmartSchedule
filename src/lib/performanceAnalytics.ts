import { computeCourseGPA } from "./academicPlan";
import {
  courseGradeWithContract,
  neededForTargetWithContract,
  parseScorePercent,
} from "./grades";
import { TIERS, type Tier } from "./tiers";
import type { Course, CourseItem } from "./types";

export type PerformanceScope = "course" | "semester" | "year";

export interface GradeTrendPoint {
  itemId: string;
  label: string;
  date: string;
  percent: number;
  delta: number | null;
}

export interface PerformanceGpaGroup {
  key: string;
  label: string;
  year: number | null;
  gpa: number | null;
  avgGrade: number | null;
  courseCount: number;
  delta: number | null;
}

export interface CoursePerformanceStat {
  courseId: string;
  label: string;
  term: string;
  year: number | null;
  percent: number | null;
  target: number | null;
  neededForTarget: number | null;
}

export interface PerformanceAnalytics {
  courseTrends: Record<string, GradeTrendPoint[]>;
  semesterGroups: PerformanceGpaGroup[];
  yearGroups: PerformanceGpaGroup[];
  courses: CoursePerformanceStat[];
}

export interface PerformanceInsightsPayload {
  scope: PerformanceScope;
  selectionLabel: string;
  language: "en" | "es" | "fr" | "de" | "pt";
  trend: Array<Pick<GradeTrendPoint, "label" | "date" | "percent" | "delta">>;
  gpaSeries: Array<Pick<PerformanceGpaGroup, "label" | "gpa" | "avgGrade" | "courseCount" | "delta">>;
  courses: Array<Pick<CoursePerformanceStat, "label" | "term" | "percent" | "target" | "neededForTarget">>;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function courseLabel(course: Course): string {
  return course.code || course.name;
}

function validItemDate(item: CourseItem): item is CourseItem & { date: string } {
  return typeof item.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.date) && Number.isFinite(Date.parse(`${item.date}T12:00:00Z`));
}

/**
 * Cumulative standing after each dated, graded item. Every point delegates the
 * actual grade calculation to the contract-aware grade engine.
 */
export function courseGradeTrend(course: Course, items: readonly CourseItem[]): GradeTrendPoint[] {
  const chronological = items
    .flatMap((item) => item.courseId === course.id && item.status !== "dismissed" && validItemDate(item) && parseScorePercent(item.score) != null ? [item] : [])
    .slice()
    .sort((left, right) => left.date.localeCompare(right.date) || left.createdAt - right.createdAt || left.id.localeCompare(right.id));
  const seen: CourseItem[] = [];
  const points: GradeTrendPoint[] = [];
  for (const item of chronological) {
    seen.push(item);
    const percent = courseGradeWithContract(seen, course.gradingContract).percent;
    if (percent == null) continue;
    const previous = points[points.length - 1]?.percent;
    points.push({
      itemId: item.id,
      label: item.title,
      date: item.date,
      percent,
      delta: previous == null ? null : round2(percent - previous),
    });
  }
  return points;
}

/**
 * Prefer the stored term's trailing year (`Fall 2026`, `2026`). If a free-text
 * term has no trailing year, use the most common year among that course's dated
 * items; this is more robust than a creation timestamp and tolerates one stray date.
 */
export function academicYearForCourse(course: Course, items: readonly CourseItem[]): number | null {
  const termMatch = course.term.trim().match(/((?:19|20)\d{2})\s*$/);
  if (termMatch) return Number(termMatch[1]);
  const years = items
    .flatMap((item) => item.courseId === course.id && item.status !== "dismissed" && validItemDate(item) ? [item] : [])
    .map((item) => Number(item.date.slice(0, 4)));
  if (!years.length) return null;
  const counts = new Map<number, number>();
  for (const year of years) counts.set(year, (counts.get(year) || 0) + 1);
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0] - right[0])[0][0];
}

export function semesterSortValue(term: string): [number, number, string] {
  const year = Number(term.match(/((?:19|20)\d{2})\s*$/)?.[1] || 0);
  const season = term.toLowerCase();
  const seasonRank = /winter/.test(season) ? 0 : /spring/.test(season) ? 1 : /summer/.test(season) ? 2 : /fall|autumn/.test(season) ? 3 : 4;
  return [year, seasonRank, term];
}

function withGroupDeltas(groups: Omit<PerformanceGpaGroup, "delta">[]): PerformanceGpaGroup[] {
  return groups.map((group, index) => {
    const previous = index > 0 ? groups[index - 1].gpa : null;
    return {
      ...group,
      delta: group.gpa == null || previous == null ? null : round2(group.gpa - previous),
    };
  });
}

/** Group strictly on the stored free-text `course.term` value. */
export function gpaBySemester(courses: readonly Course[], items: readonly CourseItem[]): PerformanceGpaGroup[] {
  const grouped = new Map<string, Course[]>();
  for (const course of courses) {
    const term = course.term;
    const own = grouped.get(term) || [];
    own.push(course);
    grouped.set(term, own);
  }
  const rows = [...grouped.entries()].map(([term, termCourses]) => {
    const result = computeCourseGPA(termCourses, items);
    return {
      key: term,
      label: term,
      year: Number(term.match(/((?:19|20)\d{2})\s*$/)?.[1] || 0) || null,
      gpa: result.gpa,
      avgGrade: result.avgGrade,
      courseCount: termCourses.length,
    };
  });
  rows.sort((left, right) => {
    const a = semesterSortValue(left.label);
    const b = semesterSortValue(right.label);
    return a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]);
  });
  return withGroupDeltas(rows);
}

export function gpaByYear(courses: readonly Course[], items: readonly CourseItem[]): PerformanceGpaGroup[] {
  const grouped = new Map<number, Course[]>();
  for (const course of courses) {
    const year = academicYearForCourse(course, items);
    if (year == null) continue;
    const own = grouped.get(year) || [];
    own.push(course);
    grouped.set(year, own);
  }
  const rows = [...grouped.entries()]
    .sort(([left], [right]) => left - right)
    .map(([year, yearCourses]) => {
      const result = computeCourseGPA(yearCourses, items);
      return {
        key: String(year),
        label: String(year),
        year,
        gpa: result.gpa,
        avgGrade: result.avgGrade,
        courseCount: yearCourses.length,
      };
    });
  return withGroupDeltas(rows);
}

export function coursePerformanceStats(courses: readonly Course[], items: readonly CourseItem[]): CoursePerformanceStat[] {
  return courses.map((course) => {
    const own = items.filter((item) => item.courseId === course.id && item.status !== "dismissed");
    const grade = courseGradeWithContract(own, course.gradingContract);
    const target = parseScorePercent(course.gradeTarget);
    const needed = target == null ? null : neededForTargetWithContract(own, course.gradingContract, target);
    return {
      courseId: course.id,
      label: courseLabel(course),
      term: course.term,
      year: academicYearForCourse(course, items),
      percent: grade.percent,
      target,
      neededForTarget: needed == null || needed.alreadySecured ? null : needed.needed,
    };
  });
}

export function computePerformanceAnalytics(courses: readonly Course[], items: readonly CourseItem[]): PerformanceAnalytics {
  return {
    courseTrends: Object.fromEntries(courses.map((course) => [course.id, courseGradeTrend(course, items)])),
    semesterGroups: gpaBySemester(courses, items),
    yearGroups: gpaByYear(courses, items),
    courses: coursePerformanceStats(courses, items),
  };
}

/** Tier-first entry point: locked tiers return before touching course arrays. */
export function performanceAnalyticsForTier(tier: Tier, courses: readonly Course[], items: readonly CourseItem[]): PerformanceAnalytics | null {
  if (!TIERS[tier].limits.studyTools) return null;
  return computePerformanceAnalytics(courses, items);
}

export function performanceInsightsBlock(
  tier: Tier,
  aiAsksUsed: number,
  performanceInsightsUsed: number,
): "studyTools" | "quota" | "performanceInsights" | null {
  if (!TIERS[tier].limits.studyTools) return "studyTools";
  const limits = TIERS[tier].limits;
  if (limits.aiAsksPerMonth >= 0 && aiAsksUsed >= limits.aiAsksPerMonth) return "quota";
  if (limits.performanceInsightsPerMonth >= 0 && performanceInsightsUsed >= limits.performanceInsightsPerMonth) return "performanceInsights";
  return null;
}

export function buildPerformanceInsightsPayload(input: {
  scope: PerformanceScope;
  selectedKey: string;
  analytics: PerformanceAnalytics;
  language: PerformanceInsightsPayload["language"];
}): PerformanceInsightsPayload | null {
  const { scope, selectedKey, analytics, language } = input;
  if (scope === "course") {
    const course = analytics.courses.find((candidate) => candidate.courseId === selectedKey);
    if (!course) return null;
    const trend = (analytics.courseTrends[selectedKey] || []).slice(-40).map(({ label, date, percent, delta }) => ({ label, date, percent, delta }));
    if (!trend.length && course.percent == null) return null;
    return {
      scope,
      selectionLabel: course.label,
      language,
      trend,
      gpaSeries: [],
      courses: [{ label: course.label, term: course.term, percent: course.percent, target: course.target, neededForTarget: course.neededForTarget }],
    };
  }
  const groups = scope === "semester" ? analytics.semesterGroups : analytics.yearGroups;
  const selected = groups.find((group) => group.key === selectedKey);
  if (!selected) return null;
  const selectedCourses = analytics.courses.filter((course) => scope === "semester" ? course.term === selectedKey : String(course.year ?? "") === selectedKey);
  if (selected.gpa == null && !selectedCourses.some((course) => course.percent != null)) return null;
  return {
    scope,
    selectionLabel: selected.label,
    language,
    trend: [],
    gpaSeries: groups.slice(-20).map(({ label, gpa, avgGrade, courseCount, delta }) => ({ label, gpa, avgGrade, courseCount, delta })),
    courses: selectedCourses.slice(0, 20).map(({ label, term, percent, target, neededForTarget }) => ({ label, term, percent, target, neededForTarget })),
  };
}

function boundedNumber(value: unknown, min: number, max: number): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? round2(parsed) : null;
}

function cleanLabel(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Server-safe boundary for the intentionally small, already-computed request. */
export function normalizePerformanceInsightsPayload(value: unknown): PerformanceInsightsPayload | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const scope = raw.scope === "course" || raw.scope === "semester" || raw.scope === "year" ? raw.scope : null;
  const selectionLabel = cleanLabel(raw.selectionLabel, 100);
  const language = raw.language === "es" || raw.language === "fr" || raw.language === "de" || raw.language === "pt" ? raw.language : "en";
  if (!scope || !selectionLabel) return null;

  const trend = (Array.isArray(raw.trend) ? raw.trend : []).slice(0, 40).flatMap((value) => {
    const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const label = cleanLabel(row.label, 100);
    const date = cleanLabel(row.date, 10);
    const percent = boundedNumber(row.percent, 0, 150);
    const delta = boundedNumber(row.delta, -150, 150);
    return label && /^\d{4}-\d{2}-\d{2}$/.test(date) && percent != null ? [{ label, date, percent, delta }] : [];
  });
  const gpaSeries = (Array.isArray(raw.gpaSeries) ? raw.gpaSeries : []).slice(0, 20).flatMap((value) => {
    const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const label = cleanLabel(row.label, 100);
    const gpa = boundedNumber(row.gpa, 0, 6);
    const avgGrade = boundedNumber(row.avgGrade, 0, 150);
    const courseCount = boundedNumber(row.courseCount, 0, 100);
    const delta = boundedNumber(row.delta, -6, 6);
    return label && courseCount != null ? [{ label, gpa, avgGrade, courseCount, delta }] : [];
  });
  const courses = (Array.isArray(raw.courses) ? raw.courses : []).slice(0, 20).flatMap((value) => {
    const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const label = cleanLabel(row.label, 100);
    if (!label) return [];
    return [{
      label,
      term: cleanLabel(row.term, 80),
      percent: boundedNumber(row.percent, 0, 150),
      target: boundedNumber(row.target, 0, 150),
      neededForTarget: boundedNumber(row.neededForTarget, -150, 300),
    }];
  });
  if (!trend.length && !gpaSeries.some((row) => row.gpa != null || row.avgGrade != null) && !courses.some((row) => row.percent != null)) return null;
  return { scope, selectionLabel, language, trend, gpaSeries, courses };
}
