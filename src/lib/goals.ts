import dayjs from "dayjs";
import type { Goal } from "./types";

export interface GoalProgress {
  pct: number; // 0..1
  primary: string;
  secondary?: string;
  // a contextual nudge, as an i18n key + vars
  suggestion?: { key: string; vars?: Record<string, string | number> };
}

function fmtMoney(n: number): string {
  return "$" + Math.round(finiteNonNegative(n)).toLocaleString();
}

function finiteNonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function goalProgress(g: Goal, todayISO: string): GoalProgress {
  if (g.kind === "money") {
    const target = finiteNonNegative(g.targetAmount);
    const saved = finiteNonNegative(g.savedAmount);
    const pct = target > 0 ? Math.max(0, Math.min(1, saved / target)) : 0;
    const secondary = g.deadline && dayjs(g.deadline).isValid() && dayjs(todayISO).isValid()
      ? (() => {
          const days = dayjs(g.deadline).diff(dayjs(todayISO), "day");
          return days >= 0 ? `${days}d left` : "overdue";
        })()
      : undefined;
    return { pct, primary: `${fmtMoney(saved)} / ${fmtMoney(target)}`, secondary, suggestion: moneySuggestion(g, pct, todayISO) };
  }
  // event / journey
  const createdAt = typeof g.createdAt === "number" && Number.isFinite(g.createdAt) ? g.createdAt : 0;
  const explicitStart = g.startDate ? dayjs(g.startDate) : null;
  const start = explicitStart?.isValid() ? explicitStart : dayjs(createdAt);
  const today = dayjs(todayISO);
  const days = Math.max(0, today.isValid() && start.isValid() ? today.diff(start, "day") : 0);
  const months = Math.floor(days / 30);
  const primary = months >= 1 ? `${months} mo` : `${days} d`;
  // soft progress toward the next milestone (1, 3, 6, 12 months)
  const milestones = [30, 90, 180, 365];
  const nextM = milestones.find((m) => days < m) || 365;
  const prevM = milestones[milestones.indexOf(nextM) - 1] || 0;
  const pct = Math.min(1, (days - prevM) / (nextM - prevM));
  return { pct, primary, secondary: `${days}d`, suggestion: eventSuggestion(g, days, months) };
}

function dayIndex(todayISO: string, mod: number): number {
  if (!Number.isFinite(mod) || mod <= 0) return 0;
  const value = dayjs(todayISO).valueOf();
  if (!Number.isFinite(value)) return 0;
  const index = Math.floor(value / 86400000) % mod;
  return index < 0 ? index + mod : index;
}

function moneySuggestion(g: Goal, pct: number, todayISO: string): GoalProgress["suggestion"] {
  if (pct >= 1) return { key: "goal.sg.done", vars: { title: g.title } };
  if (pct >= 0.75) return { key: "goal.sg.almost", vars: { title: g.title } };
  if (pct >= 0.5) return { key: "goal.sg.half", vars: { title: g.title } };
  if (g.destination) {
    const opts = ["goal.sg.checklist", "goal.sg.docs", "goal.sg.deals"];
    return { key: opts[dayIndex(todayISO, opts.length)], vars: { dest: g.destination } };
  }
  return { key: "goal.sg.keep", vars: { title: g.title } };
}

function eventSuggestion(g: Goal, days: number, months: number): GoalProgress["suggestion"] {
  if ([30, 90, 180, 365].includes(days)) return { key: "goal.sg.milestone", vars: { n: months || 1, title: g.title } };
  const unit = months >= 1 ? `${months}mo` : `${days}d`;
  return { key: "goal.sg.journey", vars: { n: unit, title: g.title } };
}
