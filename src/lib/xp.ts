import dayjs from "dayjs";
import { parseWeightPercent } from "./academicPlan";
import type { CourseItem, PomodoroSession } from "./types";

export const XP_BASE_PER_TEN_WEIGHT = 10;
export const XP_EARLY_MULTIPLIER = 1.5;
export const XP_ON_TIME_MULTIPLIER = 1;
export const XP_LATE_MULTIPLIER = 0;
export const XP_MANUAL_MULTIPLIER = 0.25;
export const XP_POMODORO = 5;
export const XP_POMODORO_DAILY_SESSION_CAP = 6;
export const XP_POMODORO_DAILY_CAP = 30;
export const XP_STREAK_DAY = 3;
export const XP_DAILY_CAP = 150;
export const XP_DAILY_CHECKIN = 5;
export const XP_FLASHCARD_SESSION_MAX = 20;

export type XpWindow = "week" | "month" | "semester" | "allTime";
export type XpSource = "courseItem" | "manualItem" | "pomodoro" | "streak" | "checkIn" | "flashcardSession";

export interface XpEvent {
  id: string;
  grantKey: string;
  source: XpSource;
  occurredAt: string | number;
  amount: number;
  itemId?: string;
  courseId?: string;
  categoryKey?: string;
  semesterKey?: string;
  semesterStart?: string;
  semesterEnd?: string;
}

export interface XpGrantLedger {
  events: XpEvent[];
  xpGrantedFor: Set<string>;
}

export interface XpGrantResult {
  ledger: XpGrantLedger;
  granted: number;
  reason?: "duplicate" | "daily_cap" | "pomodoro_cap" | "invalid";
}

export interface XpLevelProgress {
  level: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
}

function cleanXp(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 1000) / 1000;
}

/** Level L starts at 100 × (L - 1) × L XP, so each level needs 200 × L more XP. */
export function levelForXp(totalXp: number): XpLevelProgress {
  const xp = Number.isFinite(totalXp) ? Math.max(0, totalXp) : 0;
  const level = Math.max(1, Math.floor((1 + Math.sqrt(1 + xp / 25)) / 2));
  const levelStartXp = 100 * (level - 1) * level;
  return {
    level,
    xpIntoLevel: Math.max(0, xp - levelStartXp),
    xpForNextLevel: 200 * level,
  };
}

function dayKey(value: string | number): string {
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format("YYYY-MM-DD") : "";
}

export function completionTimingMultiplier(dueDate: string | undefined, completedAt: string | number): number {
  if (!dueDate) return XP_ON_TIME_MULTIPLIER;
  const completed = dayjs(completedAt).startOf("day");
  const due = dayjs(dueDate).startOf("day");
  if (!completed.isValid() || !due.isValid()) return XP_LATE_MULTIPLIER;
  if (completed.isBefore(due)) return XP_EARLY_MULTIPLIER;
  if (completed.isSame(due, "day")) return XP_ON_TIME_MULTIPLIER;
  return XP_LATE_MULTIPLIER;
}

export function completionXp(input: {
  weight?: string | number;
  dueDate?: string;
  completedAt: string | number;
  createdAt?: string | number;
  manual?: boolean;
}): number {
  const due = input.dueDate ? dayjs(input.dueDate).startOf("day") : null;
  if (due && (!due.isValid() || input.createdAt == null || !dayjs(input.createdAt).isBefore(due))) return 0;
  const weightPercent = parseWeightPercent(input.weight);
  const base = Math.max(1, XP_BASE_PER_TEN_WEIGHT * ((weightPercent ?? 0) / 10));
  const timing = completionTimingMultiplier(input.dueDate, input.completedAt);
  const manual = input.manual ? XP_MANUAL_MULTIPLIER : 1;
  return cleanXp(base * timing * manual);
}

export function xpForCourseItemCompletion(item: Pick<CourseItem, "weight" | "date" | "createdAt">, completedAt: string | number, manual = false): number {
  return completionXp({
    weight: item.weight,
    dueDate: item.date,
    completedAt,
    createdAt: item.createdAt,
    manual,
  });
}

export function xpForPomodoroSessions(sessions: readonly Pick<PomodoroSession, "completedAt">[]): number {
  const perDay = new Map<string, number>();
  for (const session of sessions) {
    const key = dayKey(session.completedAt);
    if (key) perDay.set(key, (perDay.get(key) || 0) + 1);
  }
  let total = 0;
  for (const count of perDay.values()) total += Math.min(count, XP_POMODORO_DAILY_SESSION_CAP) * XP_POMODORO;
  return total;
}

export function dailyXp(events: readonly Pick<XpEvent, "occurredAt" | "amount">[], date: string): number {
  return cleanXp(events.reduce((sum, event) => dayKey(event.occurredAt) === date ? sum + cleanXp(event.amount) : sum, 0));
}

/** Pure grant guard mirroring the authoritative server transaction in §4. */
export function grantXpEvent(ledger: XpGrantLedger, event: XpEvent): XpGrantResult {
  const key = event.grantKey.trim();
  const date = dayKey(event.occurredAt);
  const requested = cleanXp(event.amount);
  if (!key || !date || !requested) return { ledger, granted: 0, reason: "invalid" };
  if (ledger.xpGrantedFor.has(key)) return { ledger, granted: 0, reason: "duplicate" };
  if (event.source === "pomodoro") {
    const sessionsToday = ledger.events.filter((candidate) => candidate.source === "pomodoro" && dayKey(candidate.occurredAt) === date).length;
    if (sessionsToday >= XP_POMODORO_DAILY_SESSION_CAP) return { ledger, granted: 0, reason: "pomodoro_cap" };
  }
  const remaining = Math.max(0, XP_DAILY_CAP - dailyXp(ledger.events, date));
  if (!remaining) return { ledger, granted: 0, reason: "daily_cap" };
  const granted = cleanXp(Math.min(requested, remaining));
  const saved = { ...event, amount: granted };
  return {
    ledger: {
      events: [...ledger.events, saved],
      xpGrantedFor: new Set([...ledger.xpGrantedFor, key]),
    },
    granted,
  };
}

function mondayStart(anchor: dayjs.Dayjs): dayjs.Dayjs {
  const daysSinceMonday = (anchor.day() + 6) % 7;
  return anchor.startOf("day").subtract(daysSinceMonday, "day");
}

export function xpForWindow(events: readonly XpEvent[], window: XpWindow, anchor: string | number | Date): number {
  if (window === "allTime") return cleanXp(events.reduce((sum, event) => sum + cleanXp(event.amount), 0));
  const at = dayjs(anchor);
  if (!at.isValid()) return 0;
  let filtered: readonly XpEvent[];
  if (window === "week") {
    const start = mondayStart(at);
    const end = start.add(7, "day");
    filtered = events.filter((event) => {
      const occurred = dayjs(event.occurredAt);
      return occurred.isValid() && !occurred.isBefore(start) && occurred.isBefore(end);
    });
  } else if (window === "month") {
    const start = at.startOf("month");
    const end = start.add(1, "month");
    filtered = events.filter((event) => {
      const occurred = dayjs(event.occurredAt);
      return occurred.isValid() && !occurred.isBefore(start) && occurred.isBefore(end);
    });
  } else {
    filtered = events.filter((event) => {
      if (!event.semesterStart || !event.semesterEnd) return false;
      const start = dayjs(event.semesterStart).startOf("day");
      const end = dayjs(event.semesterEnd).endOf("day");
      const occurred = dayjs(event.occurredAt);
      return start.isValid() && end.isValid() && !at.isBefore(start) && !at.isAfter(end)
        && occurred.isValid() && !occurred.isBefore(start) && !occurred.isAfter(end);
    });
  }
  return cleanXp(filtered.reduce((sum, event) => sum + cleanXp(event.amount), 0));
}
