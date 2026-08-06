import dayjs from "dayjs";
import type { Badge, Course, CourseItem, CourseItemType } from "./types";

export interface MilestoneGrade {
  itemId: string;
  title: string;
  type: CourseItemType;
  score: string;
}

export interface CourseMilestone {
  courseId: string;
  courseLabel: string;
  done: number;
  total: number;
  percent: number;
  allExamsComplete: boolean;
  examCount: number;
  byType: Partial<Record<CourseItemType, { done: number; total: number }>>;
  grades: MilestoneGrade[];
}

export interface MilestoneSummary {
  done: number;
  total: number;
  byType: Partial<Record<CourseItemType, { done: number; total: number }>>;
  courses: CourseMilestone[];
}

const COURSE_BADGE_TIERS = [25, 50, 75, 100] as const;
const STREAK_BADGE_TIERS = [7, 30, 100] as const;

function progressItems(items: readonly CourseItem[]): CourseItem[] {
  return items.filter((item) => item.status !== "dismissed" && item.type !== "grading");
}

function addTypeCount(
  target: Partial<Record<CourseItemType, { done: number; total: number }>>,
  item: CourseItem,
) {
  const current = target[item.type] || { done: 0, total: 0 };
  target[item.type] = { total: current.total + 1, done: current.done + Number(item.status === "done") };
}

/** Owner-only derivation: no uid/viewer argument exists, so cross-user lookup is structurally impossible. */
export function deriveMilestones(courses: readonly Course[], items: readonly CourseItem[]): MilestoneSummary {
  const byType: MilestoneSummary["byType"] = {};
  const courseMilestones = courses.map((course): CourseMilestone => {
    const own = progressItems(items.filter((item) => item.courseId === course.id));
    const ownByType: CourseMilestone["byType"] = {};
    for (const item of own) {
      addTypeCount(ownByType, item);
      addTypeCount(byType, item);
    }
    const done = own.filter((item) => item.status === "done").length;
    const exams = own.filter((item) => item.type === "exam");
    return {
      courseId: course.id,
      courseLabel: course.code || course.name,
      done,
      total: own.length,
      percent: own.length ? Math.round((done / own.length) * 1000) / 10 : 0,
      allExamsComplete: exams.length > 0 && exams.every((item) => item.status === "done"),
      examCount: exams.length,
      byType: ownByType,
      grades: own.filter((item) => !!item.score).map((item) => ({
        itemId: item.id,
        title: item.title,
        type: item.type,
        score: item.score!,
      })),
    };
  });
  return {
    done: courseMilestones.reduce((sum, course) => sum + course.done, 0),
    total: courseMilestones.reduce((sum, course) => sum + course.total, 0),
    byType,
    courses: courseMilestones,
  };
}

function noLateMonths(items: readonly CourseItem[], now: dayjs.Dayjs): string[] {
  const eligible = progressItems(items).filter((item) => !!item.date);
  const months = [...new Set(eligible.map((item) => dayjs(item.date).format("YYYY-MM")))];
  return months.filter((month) => {
    const end = dayjs(`${month}-01`).endOf("month");
    if (!end.isBefore(now)) return false;
    const due = eligible.filter((item) => dayjs(item.date).format("YYYY-MM") === month);
    return due.length > 0 && due.every((item) => {
      if (item.status !== "done" || !item.completedAt) return false;
      return !dayjs(item.completedAt).startOf("day").isAfter(dayjs(item.date).startOf("day"));
    });
  });
}

export function reconcileEarnedBadges(input: {
  existing: readonly Badge[];
  courses: readonly Course[];
  items: readonly CourseItem[];
  streak: number;
  now?: string | number | Date;
}): { badges: Badge[]; newlyEarned: Badge[] } {
  const now = dayjs(input.now ?? Date.now());
  const earnedAt = now.valueOf();
  const badges = input.existing.map((badge) => ({ ...badge }));
  const ids = new Set(badges.map((badge) => badge.id));
  const newlyEarned: Badge[] = [];
  const add = (badge: Badge) => {
    if (ids.has(badge.id)) return;
    ids.add(badge.id);
    badges.push(badge);
    newlyEarned.push(badge);
  };

  const summary = deriveMilestones(input.courses, input.items);
  for (const course of summary.courses) {
    if (!course.total) continue;
    for (const tier of COURSE_BADGE_TIERS) {
      if (course.percent + Number.EPSILON < tier) continue;
      add({ id: `course:${course.courseId}:${tier}`, kind: `course_${tier}`, courseId: course.courseId, earnedAt });
    }
  }
  for (const month of noLateMonths(input.items, now)) {
    add({ id: `no_late:${month}`, kind: "no_late_month", month, earnedAt });
  }
  for (const tier of STREAK_BADGE_TIERS) {
    if (input.streak >= tier) add({ id: `streak:${tier}`, kind: `streak_${tier}`, earnedAt });
  }
  return { badges: badges.sort((a, b) => b.earnedAt - a.earnedAt || a.id.localeCompare(b.id)), newlyEarned };
}

export function badgeLabel(badge: Badge, courses: readonly Course[] = []): string {
  if (badge.kind.startsWith("course_")) {
    const tier = badge.kind.slice("course_".length);
    const course = courses.find((candidate) => candidate.id === badge.courseId);
    return tier === "100"
      ? `${course?.code || course?.name || "Course"}: Syllabus cleared`
      : `${course?.code || course?.name || "Course"}: ${tier}% complete`;
  }
  if (badge.kind === "no_late_month") return `No late items · ${dayjs(`${badge.month}-01`).format("MMMM YYYY")}`;
  if (badge.kind.startsWith("streak_")) return `${badge.kind.slice("streak_".length)}-day streak`;
  return badge.kind;
}
