import dayjs from "dayjs";
import type { SchedEvent, Expense, MoneyPeriod, InvestmentProfile } from "./types";
import { expandEvents } from "./date";
import { grossPayForEvent, isPayEvent, summarizeMoney } from "./finance";
import { payScheduleRangeForPeriod } from "./pay";

export function periodRange(period: MoneyPeriod, anchor = dayjs(), profile?: InvestmentProfile): { start: dayjs.Dayjs; end: dayjs.Dayjs; payDate?: string } {
  const scheduled = profile ? payScheduleRangeForPeriod(period, profile, anchor) : null;
  if (scheduled) return scheduled;
  if (period === "monthly") return { start: anchor.startOf("month"), end: anchor.endOf("month") };
  if (period === "semimonthly") {
    const start = anchor.date() > 15 ? anchor.date(16).startOf("day") : anchor.startOf("month");
    const end = anchor.date() > 15 ? anchor.endOf("month") : anchor.date(15).endOf("day");
    return { start, end };
  }
  if (period === "biweekly") {
    const start = anchor.startOf("week");
    return { start, end: start.add(13, "day").endOf("day") };
  }
  return { start: anchor.startOf("week"), end: anchor.endOf("week") };
}

export interface MoneyItem {
  id: string;
  srcId: string; // base event/expense id (for editing)
  title: string;
  date: string;
  amount: number; // signed: + income, − expense
  kind: "shift" | "income" | "expense";
  meta?: string;
  category?: string;
}

export interface PeriodMoney {
  gross: number;
  takeHome: number;
  expenses: number;
  net: number;
  cutPct: number;
  items: MoneyItem[];
}

function expandExpenses(expenses: Expense[], from: dayjs.Dayjs, to: dayjs.Dayjs): Expense[] {
  const out: Expense[] = [];
  for (const e of expenses) {
    const base = dayjs(e.date);
    // `to` is already the end-of-period instant (e.g. last day 23:59), so compare
    // against it directly — adding a day would leak the 1st of the next period in.
    if (!e.recurring || e.recurring === "none") {
      if (base.isAfter(from.subtract(1, "day")) && base.isBefore(to)) out.push(e);
      continue;
    }
    const unit = e.recurring === "weekly" || e.recurring === "biweekly" ? "week" : e.recurring === "daily" ? "day" : "month";
    const step = e.recurring === "biweekly" ? 2 : 1; // biweekly = every 2 weeks, anchored to the entry's date
    let cur = base;
    while (cur.isAfter(from)) cur = cur.subtract(step, unit);
    while (cur.isBefore(to)) {
      if (cur.isAfter(from.subtract(1, "day"))) out.push({ ...e, date: cur.format("YYYY-MM-DD") });
      cur = cur.add(step, unit);
    }
  }
  return out;
}

export function periodMoney(
  events: SchedEvent[],
  expenses: Expense[],
  wage: number,
  profile: InvestmentProfile,
  period: MoneyPeriod,
  anchor = dayjs()
): PeriodMoney {
  const { start, end } = periodRange(period, anchor, profile);
  // pay-cut % is period-independent — borrow it from the weekly summary
  const cutPct = summarizeMoney(0, [], profile, events, wage, anchor).projectedPayCutPct;

  const shifts = expandEvents(events, start, end).filter((e) => isPayEvent(e, profile) && !e.cancelled);
  const items: MoneyItem[] = [];
  let gross = 0;
  for (const e of shifts) {
    const pay = grossPayForEvent(e, wage, profile);
    gross += pay;
    items.push({ id: e.id + e.date, srcId: e.id, title: e.title, date: e.date, amount: pay, kind: "shift", meta: e.location });
  }

  const exp = expandExpenses(expenses, start, end);
  let expenseTotal = 0;
  let extraIncome = 0;
  for (const e of exp) {
    if (e.flow === "income") {
      extraIncome += e.amount;
      items.push({ id: e.id + e.date, srcId: e.id, title: e.title, date: e.date, amount: e.amount, kind: "income" });
    } else {
      expenseTotal += e.amount;
      items.push({ id: e.id + e.date, srcId: e.id, title: e.title, date: e.date, amount: -e.amount, kind: "expense", category: e.category });
    }
  }

  items.sort((a, b) => b.date.localeCompare(a.date));
  const takeHome = round(gross * (1 - cutPct / 100) + extraIncome);
  return { gross: round(gross), takeHome, expenses: round(expenseTotal), net: round(takeHome - expenseTotal), cutPct: round(cutPct), items };
}

export interface SeriesPoint {
  key: string;
  label: string;
  revenue: number;
  expenses: number;
  net: number;
}

/** Revenue / expenses / net for the last `count` periods up to the anchor (actuals, incl. punctual). */
export function periodSeries(
  events: SchedEvent[],
  expenses: Expense[],
  wage: number,
  profile: InvestmentProfile,
  period: MoneyPeriod,
  count: number,
  anchor = dayjs()
): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const a = period === "monthly"
      ? anchor.subtract(i, "month")
      : period === "semimonthly"
        ? anchor.subtract(i * 15, "day")
        : anchor.subtract(i * (period === "biweekly" ? 2 : 1), "week");
    const m = periodMoney(events, expenses, wage, profile, period, a);
    const label = period === "monthly" ? a.format("MMM") : periodRange(period, a, profile).start.format("M/D");
    out.push({ key: a.format("YYYY-MM-DD"), label, revenue: m.takeHome, expenses: m.expenses, net: m.net });
  }
  return out;
}

export interface Projection {
  revenue: number;
  expenses: number;
  net: number;
}
export interface MoneyProjection {
  weekly: Projection;
  biweekly: Projection;
  semimonthly: Projection;
  monthly: Projection;
  yearly: Projection;
}

/**
 * Expected revenue & expenses projected to each horizon.
 * Robust to one-off (non-recurring) shifts: estimate a typical WEEK from the
 * trailing 4 weeks of actuals (recurring + one-off pay) blended with the next 4
 * scheduled weeks (already-booked future shifts + recurring patterns), taking the
 * stronger signal per stream so irregular workers never project $0.
 */
export function projectMoney(events: SchedEvent[], expenses: Expense[], wage: number, profile: InvestmentProfile, anchor = dayjs()): MoneyProjection {
  const WINDOW = 4;
  let pastRev = 0, pastExp = 0, fwdRev = 0, fwdExp = 0;
  for (let i = 0; i < WINDOW; i++) {
    const past = periodMoney(events, expenses, wage, profile, "weekly", anchor.subtract(i, "week"));
    const fwd = periodMoney(events, expenses, wage, profile, "weekly", anchor.add(i + 1, "week"));
    pastRev += past.takeHome; pastExp += past.expenses;
    fwdRev += fwd.takeHome; fwdExp += fwd.expenses;
  }
  const weeklyRev = Math.max(pastRev / WINDOW, fwdRev / WINDOW);
  const weeklyExp = Math.max(pastExp / WINDOW, fwdExp / WINDOW);
  const mk = (weeks: number): Projection => ({
    revenue: round(weeklyRev * weeks),
    expenses: round(weeklyExp * weeks),
    net: round((weeklyRev - weeklyExp) * weeks),
  });
  return { weekly: mk(1), biweekly: mk(2), semimonthly: mk(52 / 24), monthly: mk(4.33), yearly: mk(52) };
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}
