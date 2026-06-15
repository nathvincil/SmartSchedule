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
  return "$" + Math.round(n).toLocaleString();
}

export function goalProgress(g: Goal, todayISO: string): GoalProgress {
  if (g.kind === "money") {
    const target = g.targetAmount || 0;
    const saved = g.savedAmount || 0;
    const pct = target > 0 ? Math.min(1, saved / target) : 0;
    const secondary = g.deadline
      ? (() => {
          const days = dayjs(g.deadline).diff(dayjs(todayISO), "day");
          return days >= 0 ? `${days}d left` : "overdue";
        })()
      : undefined;
    return { pct, primary: `${fmtMoney(saved)} / ${fmtMoney(target)}`, secondary, suggestion: moneySuggestion(g, pct, todayISO) };
  }
  // event / journey
  const start = g.startDate ? dayjs(g.startDate) : dayjs(g.createdAt);
  const days = Math.max(0, dayjs(todayISO).diff(start, "day"));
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
  return Math.floor(dayjs(todayISO).valueOf() / 86400000) % mod;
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
