import { peopleHubApi } from "./peopleHub";
import { computeCourseGPA } from "./academicPlan";
import { leaderboardCategoryKeyForCourse } from "./courseCategory";
import { auth } from "./firebase";
import { leaderboardCohortKey, normalizeSemesterKey, semesterKeyForCourse } from "./leaderboardCohort";
import type { Badge, Course, CourseItem } from "./types";
import type { XpSource, XpWindow } from "./xp";

export { semesterKeyForCourse };

export interface LeaderboardAcademicDetail {
  avgGrade: number | null;
  gpa: number | null;
  topCategory: string;
  badges: Badge[];
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  handle: string;
  totalXp: number;
  synthetic?: boolean;
  detail?: LeaderboardAcademicDetail;
}

export interface LeaderboardProfilePreferences {
  optedOutOfLeaderboard: boolean;
  revealAcademicDetail: boolean;
  categoryKeys: string[];
  cohortKeys: string[];
}

export interface XpSummary {
  totalXp: number;
}

export const XP_TOTAL_CHANGED_EVENT = "fasti:xp-total-changed";

export async function reportXpEvent(input: {
  source: XpSource;
  action: "completion" | "completed" | "continuation";
  itemId: string;
  timestamp: string | number;
  amount: number;
  categoryKey?: string;
  semesterKey?: string;
  semesterStart?: string;
  semesterEnd?: string;
}): Promise<{ grantedXp: number; dailyTotal?: number; duplicate?: boolean }> {
  const result = await peopleHubApi<{ grantedXp: number; dailyTotal?: number; duplicate?: boolean }>("/api/xp/event", {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (result.grantedXp > 0 && typeof window !== "undefined") window.dispatchEvent(new Event(XP_TOTAL_CHANGED_EVENT));
  return result;
}

export async function fetchLeaderboard(categoryKey: string, window: XpWindow, semesterKey = ""): Promise<LeaderboardEntry[]> {
  const query = new URLSearchParams({ window, ...(normalizeSemesterKey(semesterKey) ? { semester: normalizeSemesterKey(semesterKey) } : {}) });
  const result = await peopleHubApi<{ ok: true; entries: LeaderboardEntry[] }>(`/api/xp/leaderboard/${encodeURIComponent(categoryKey)}?${query.toString()}`);
  return result.entries || [];
}

export async function fetchXpSummary(): Promise<XpSummary> {
  const result = await peopleHubApi<{ ok: true; window: "allTime"; totalXp: number }>("/api/xp/me?window=allTime");
  return { totalXp: Number.isFinite(result.totalXp) ? Math.max(0, result.totalXp) : 0 };
}

export async function fetchLeaderboardProfile(): Promise<LeaderboardProfilePreferences> {
  const result = await peopleHubApi<{ ok: true; profile: LeaderboardProfilePreferences }>("/api/xp/profile");
  return result.profile;
}

export async function saveLeaderboardProfile(input: Partial<Pick<LeaderboardProfilePreferences, "optedOutOfLeaderboard" | "revealAcademicDetail">> & {
  categoryKeys?: string[];
  cohortKeys?: string[];
  academicDetail?: { gpa: number | null; avgGrade: number | null; badges: Badge[] };
}): Promise<LeaderboardProfilePreferences> {
  const result = await peopleHubApi<{ ok: true; profile: LeaderboardProfilePreferences }>("/api/xp/profile", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return result.profile;
}

let lastAcademicSync = "";

export async function syncLeaderboardAcademicProfile(courses: readonly Course[], items: readonly CourseItem[], badges: readonly Badge[]): Promise<void> {
  const categoryKeys = [...new Set(courses.map((course) => leaderboardCategoryKeyForCourse(course)).filter((key): key is string => !!key))].sort();
  const cohortKeys = [...new Set(courses.flatMap((course) => {
    const categoryKey = leaderboardCategoryKeyForCourse(course);
    const semesterKey = semesterKeyForCourse(course);
    if (!categoryKey || !semesterKey) return [];
    return [leaderboardCohortKey(categoryKey, semesterKey)];
  }))].sort();
  const academic = computeCourseGPA(courses, items);
  const payload = {
    categoryKeys,
    cohortKeys,
    academicDetail: { gpa: academic.gpa, avgGrade: academic.avgGrade, badges: badges.map((badge) => ({ ...badge })) },
  };
  // Keep the de-duplication account-scoped so signing into another account in
  // the same browser can never suppress that account's first private sync.
  const signature = `${auth?.currentUser?.uid || "signed-out"}:${JSON.stringify(payload)}`;
  if (signature === lastAcademicSync) return;
  await saveLeaderboardProfile(payload);
  lastAcademicSync = signature;
}

export function semesterBoundsForItems(courseId: string, items: readonly CourseItem[]): { semesterStart?: string; semesterEnd?: string } {
  const dates = items.filter((item) => item.courseId === courseId && item.date).map((item) => item.date!).sort();
  return dates.length ? { semesterStart: dates[0], semesterEnd: dates[dates.length - 1] } : {};
}
