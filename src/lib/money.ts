import dayjs from "dayjs";
import type { SchedEvent, Expense, MoneyPeriod, InvestmentProfile } from "./types";
import { expandEvents } from "./date";
import { commissionForEvent, expandMoneyEntries, grossPayForEvent, hourlyPayForEvent, isPayEvent, safeNonNegative, summarizeMoney } from "./finance";
import { payFrequencyToMoneyPeriod, payScheduleRangeForPeriod } from "./pay";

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
  hourlyGross: number;
  commission: number;
  takeHome: number;
  expenses: number;
  net: number;
  cutPct: number;
  items: MoneyItem[];
}

export function preferredMoneyPeriod(profile: InvestmentProfile): MoneyPeriod {
  return profile.paySchedule?.enabled ? payFrequencyToMoneyPeriod(profile.paySchedule.frequency) : "weekly";
}

export function currentPeriodMoney(
  events: SchedEvent[],
  expenses: Expense[],
  wage: number,
  profile: InvestmentProfile,
  anchor = dayjs()
): { period: MoneyPeriod; money: PeriodMoney } {
  const period = preferredMoneyPeriod(profile);
  return { period, money: periodMoney(events, expenses, wage, profile, period, anchor) };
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

  const shifts = expandEvents(events, start, end).filter((e) => inDayRange(e.date, start, end) && isPayEvent(e, profile) && !e.cancelled);
  const items: MoneyItem[] = [];
  let gross = 0;
  let hourlyGross = 0;
  let commission = 0;
  for (const e of shifts) {
    const pay = grossPayForEvent(e, wage, profile);
    const hourly = hourlyPayForEvent(e, wage, profile);
    const shiftCommission = commissionForEvent(e);
    gross += pay;
    hourlyGross += hourly;
    commission += shiftCommission;
    if (pay > 0) {
      const meta = [e.importLabel, e.location].map((v) => v?.trim()).filter(Boolean).join(" · ");
      items.push({ id: `${e.id}:${e.date}:shift`, srcId: e.id, title: e.title, date: e.date, amount: pay, kind: "shift", meta });
    }
  }

  const exp = expandMoneyEntries(expenses, start, end);
  let expenseTotal = 0;
  let extraIncome = 0;
  for (const e of exp) {
    const amount = safeNonNegative(e.amount);
    if (amount <= 0) continue;
    if (e.flow === "income") {
      extraIncome += amount;
      items.push({ id: `${e.id}:${e.date}:income`, srcId: e.id, title: e.title, date: e.date, amount, kind: "income", category: e.category });
    } else {
      expenseTotal += amount;
      items.push({ id: `${e.id}:${e.date}:expense`, srcId: e.id, title: e.title, date: e.date, amount: -amount, kind: "expense", category: e.category });
    }
  }

  items.sort((a, b) => b.date.localeCompare(a.date));
  const takeHome = round(gross * (1 - cutPct / 100) + extraIncome);
  return { gross: round(gross), hourlyGross: round(hourlyGross), commission: round(commission), takeHome, expenses: round(expenseTotal), net: round(takeHome - expenseTotal), cutPct: round(cutPct), items };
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
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function inDayRange(iso: string, start: dayjs.Dayjs, end: dayjs.Dayjs): boolean {
  return iso >= start.format("YYYY-MM-DD") && iso <= end.format("YYYY-MM-DD");
}
