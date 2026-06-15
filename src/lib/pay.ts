import dayjs from "dayjs";
import type { Debt, Expense, InvestmentProfile, MoneyPeriod, PayFrequency, PaySchedule, SchedEvent } from "./types";
import { grossPayForEvent, isPayEvent, safeNonNegative, summarizeMoney, type MoneySummary } from "./finance";
import { expandEvents } from "./date";

function round(n: number) { return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; }

export function defaultPaySchedule(): PaySchedule {
  return { enabled: false, frequency: "biweekly", anchorDate: dayjs().format("YYYY-MM-DD"), semiDays: [15, 31], monthlyDay: 1, lagDays: 0 };
}

/** A day-of-month clamped to the real month length (31 → last day of a short month). */
function domDate(monthStart: dayjs.Dayjs, dom: number): dayjs.Dayjs {
  return monthStart.date(Math.min(Math.max(1, dom), monthStart.daysInMonth()));
}

function uniqueDays(days: dayjs.Dayjs[]): dayjs.Dayjs[] {
  const seen = new Set<string>();
  const out: dayjs.Dayjs[] = [];
  for (const d of days.sort((a, b) => a.valueOf() - b.valueOf())) {
    const key = d.format("YYYY-MM-DD");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

function validDate(value?: string): dayjs.Dayjs {
  const d = dayjs(value);
  return d.isValid() ? d : dayjs();
}

function clampDay(value: number | undefined): number {
  return Math.max(1, Math.min(31, Math.round(Number(value) || 1)));
}

export function normalizePaySchedule(schedule?: PaySchedule | null): PaySchedule {
  const base = defaultPaySchedule();
  const s = { ...base, ...(schedule || {}) };
  const frequency: PayFrequency = (["weekly", "biweekly", "semimonthly", "monthly"] as const).includes(s.frequency)
    ? s.frequency
    : "biweekly";
  const rawSemiDays = Array.isArray(s.semiDays) ? s.semiDays : base.semiDays;
  const sortedSemiDays = rawSemiDays.map(clampDay).sort((a, b) => a - b);
  const firstSemiDay = sortedSemiDays[0] ?? base.semiDays[0];
  let secondSemiDay = sortedSemiDays[1] ?? (firstSemiDay === 31 ? 15 : 31);
  if (firstSemiDay === secondSemiDay) secondSemiDay = firstSemiDay === 31 ? 30 : Math.min(31, firstSemiDay + 1);
  const semiDays = [Math.min(firstSemiDay, secondSemiDay), Math.max(firstSemiDay, secondSemiDay)] as [number, number];
  return {
    enabled: !!s.enabled,
    frequency,
    anchorDate: validDate(s.anchorDate).format("YYYY-MM-DD"),
    semiDays: [semiDays[0], semiDays[1]],
    monthlyDay: clampDay(s.monthlyDay),
    lagDays: Math.max(0, Math.min(62, Math.round(Number(s.lagDays) || 0))),
  };
}

export function payFrequencyToMoneyPeriod(frequency: PayFrequency): MoneyPeriod {
  return frequency;
}

export function moneyPeriodToPayFrequency(period: MoneyPeriod): PayFrequency {
  return period;
}

export interface Payday {
  date: string; // YYYY-MM-DD the money lands
  periodStart: string; // first day of the work period it pays for
  periodEnd: string; // last day of the work period it pays for
  gross: number;
  takeHome: number;
  shifts: number;
}

export interface PayPeriodWindow {
  payDate: string;
  periodStart: string;
  periodEnd: string;
}

function payPeriodForPayday(scheduleInput: PaySchedule, pay: dayjs.Dayjs): PayPeriodWindow {
  const schedule = normalizePaySchedule(scheduleInput);
  const periodEnd = pay.startOf("day").subtract(schedule.lagDays, "day");
  const previousEnd = previousPayday(schedule, pay).startOf("day").subtract(schedule.lagDays, "day");
  const periodStart = previousEnd.add(1, "day");
  return {
    payDate: pay.format("YYYY-MM-DD"),
    periodStart: periodStart.format("YYYY-MM-DD"),
    periodEnd: periodEnd.format("YYYY-MM-DD"),
  };
}

function previousPayday(scheduleInput: PaySchedule, pay: dayjs.Dayjs): dayjs.Dayjs {
  const schedule = normalizePaySchedule(scheduleInput);
  const payday = pay.startOf("day");
  if (schedule.frequency === "weekly" || schedule.frequency === "biweekly") {
    return payday.subtract(schedule.frequency === "weekly" ? 7 : 14, "day");
  }
  if (schedule.frequency === "monthly") {
    return domDate(payday.startOf("month").subtract(1, "month"), schedule.monthlyDay);
  }

  const candidates: dayjs.Dayjs[] = [];
  const days = [...schedule.semiDays].sort((a, b) => a - b);
  for (let i = -2; i <= 0; i++) {
    const month = payday.startOf("month").add(i, "month");
    for (const dom of days) {
      const d = domDate(month, dom);
      if (d.isBefore(payday, "day")) candidates.push(d);
    }
  }
  return uniqueDays(candidates).at(-1) || payday.subtract(15, "day");
}

function paydaysBetween(scheduleInput: PaySchedule, start: dayjs.Dayjs, end: dayjs.Dayjs): dayjs.Dayjs[] {
  const schedule = normalizePaySchedule(scheduleInput);
  const out: dayjs.Dayjs[] = [];
  const push = (d: dayjs.Dayjs) => {
    if (!d.isBefore(start) && !d.isAfter(end)) out.push(d.startOf("day"));
  };
  if (schedule.frequency === "weekly" || schedule.frequency === "biweekly") {
    const step = schedule.frequency === "weekly" ? 7 : 14;
    let d = dayjs(schedule.anchorDate).startOf("day");
    while (d.isAfter(start)) d = d.subtract(step, "day");
    while (d.isBefore(start)) d = d.add(step, "day");
    while (!d.isAfter(end)) {
      push(d);
      d = d.add(step, "day");
    }
  } else if (schedule.frequency === "semimonthly") {
    const days = [...schedule.semiDays].sort((a, b) => a - b);
    let cursor = start.startOf("month");
    const last = end.endOf("month");
    while (!cursor.isAfter(last)) {
      for (const dom of days) {
        push(domDate(cursor, dom));
      }
      cursor = cursor.add(1, "month");
    }
  } else {
    let cursor = start.startOf("month");
    const last = end.endOf("month");
    while (!cursor.isAfter(last)) {
      push(domDate(cursor, schedule.monthlyDay));
      cursor = cursor.add(1, "month");
    }
  }
  return uniqueDays(out);
}

export function payPeriodContaining(scheduleInput: PaySchedule, anchor = dayjs()): PayPeriodWindow {
  const schedule = normalizePaySchedule(scheduleInput);
  const start = anchor.subtract(180, "day").startOf("day");
  const end = anchor.add(240, "day").endOf("day");
  const windows = paydaysBetween(schedule, start, end).map((pay) => payPeriodForPayday(schedule, pay));
  const hit = windows.find((w) => {
    const a = dayjs(w.periodStart);
    const b = dayjs(w.periodEnd);
    return !anchor.isBefore(a, "day") && !anchor.isAfter(b, "day");
  });
  if (hit) return hit;
  const next = windows.find((w) => !dayjs(w.periodEnd).isBefore(anchor, "day")) || windows[0];
  return next || payPeriodForPayday(schedule, anchor);
}

export function payScheduleRangeForPeriod(
  period: MoneyPeriod,
  profile: InvestmentProfile,
  anchor = dayjs()
): { start: dayjs.Dayjs; end: dayjs.Dayjs; payDate?: string } | null {
  const schedule = profile.paySchedule?.enabled ? normalizePaySchedule(profile.paySchedule) : null;
  if (!schedule || payFrequencyToMoneyPeriod(schedule.frequency) !== period) return null;
  const hit = payPeriodContaining(schedule, anchor);
  return { start: dayjs(hit.periodStart).startOf("day"), end: dayjs(hit.periodEnd).endOf("day"), payDate: hit.payDate };
}

/**
 * The next `count` paydays for the user's schedule, each with the work period it
 * covers and the pay (from real shifts in that window). Supports weekly, biweekly,
 * semimonthly and monthly cadences, with an optional lag between work and payday.
 */
export function upcomingPaydays(
  scheduleInput: PaySchedule,
  events: SchedEvent[],
  wage: number,
  profile: InvestmentProfile,
  count = 6,
  anchor = dayjs()
): Payday[] {
  const schedule = normalizePaySchedule(scheduleInput);
  const requestedCount = Math.max(0, Math.min(24, Math.round(Number(count) || 0)));
  const start = anchor.startOf("day");
  const searchEnd = anchor.add(schedule.frequency === "monthly" ? Math.max(18, requestedCount + 4) : Math.max(12, requestedCount * 3), "month");
  const pays = paydaysBetween(schedule, start, searchEnd).slice(0, requestedCount);
  const cutPct = summarizeMoney(0, [], profile, events, wage, anchor).projectedPayCutPct;

  const out: Payday[] = [];
  for (const pay of pays) {
    const period = payPeriodForPayday(schedule, pay);
    const periodStart = dayjs(period.periodStart);
    const periodEnd = dayjs(period.periodEnd);
    const shifts = expandEvents(events, periodStart.startOf("day"), periodEnd.endOf("day")).filter((e) => inDayRange(e.date, periodStart, periodEnd) && isPayEvent(e, profile) && !e.cancelled);
    const gross = shifts.reduce((s, e) => s + grossPayForEvent(e, wage, profile), 0);
    out.push({
      date: period.payDate,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      gross: round(gross),
      takeHome: round(gross * (1 - cutPct / 100)),
      shifts: shifts.length,
    });
  }
  return out;
}

// ── Debts ────────────────────────────────────────────────────────────────────
export interface DebtSummary {
  totalOwed: number;
  totalMonthlyBudget: number; // what the user plans to pay monthly across debts
  totalMinPayment: number;
  monthlyToward: number; // effective monthly paydown (max of budget vs minimums)
  weightedApr: number;
  payoffMonths: number | null; // rough, interest-aware
  byKind: { kind: Debt["kind"]; total: number }[];
}

export function debtSummary(debts: Debt[]): DebtSummary {
  const totalOwed = round(debts.reduce((s, d) => s + safeNonNegative(d.balance), 0));
  const totalMonthlyBudget = round(debts.reduce((s, d) => s + safeNonNegative(d.monthlyBudget), 0));
  const totalMinPayment = round(debts.reduce((s, d) => s + safeNonNegative(d.minPayment), 0));
  const monthlyToward = Math.max(totalMonthlyBudget, totalMinPayment);
  const weightedApr = totalOwed > 0 ? round(debts.reduce((s, d) => s + safeNonNegative(d.balance) * clampApr(d.apr), 0) / totalOwed) : 0;

  // interest-aware payoff estimate (cap at 600 months)
  let payoffMonths: number | null = null;
  if (monthlyToward > 0 && totalOwed > 0) {
    const r = weightedApr / 100 / 12;
    let bal = totalOwed, m = 0;
    while (bal > 0 && m < 600) { bal = bal * (1 + r) - monthlyToward; m++; if (m > 1 && bal >= totalOwed) { m = -1; break; } }
    payoffMonths = m < 0 ? null : m; // null = budget never outpaces interest
  }

  const kinds = new Map<Debt["kind"], number>();
  for (const d of debts) kinds.set(d.kind, (kinds.get(d.kind) || 0) + safeNonNegative(d.balance));
  return {
    totalOwed, totalMonthlyBudget, totalMinPayment, monthlyToward, weightedApr, payoffMonths,
    byKind: [...kinds.entries()].map(([kind, total]) => ({ kind, total: round(total) })),
  };
}

// ── Recurring-expense recognition + affordability ─────────────────────────────
const RECURRING_HINTS: { re: RegExp; label: string; cadence: "daily" | "weekly" | "monthly"; essential: boolean }[] = [
  { re: /coffee|caf[ée]|latte|starbucks|tim ?hortons?|dunkin|espresso/i, label: "Coffee", cadence: "daily", essential: false },
  { re: /breakfast|d[ée]jeuner|brunch|bagel|croissant/i, label: "Breakfast", cadence: "daily", essential: false },
  { re: /lunch|d[ií]ner|midi|sandwich|cafeteria|caf[ée]t[ée]ria/i, label: "Lunch", cadence: "daily", essential: false },
  { re: /snack|vending/i, label: "Snacks", cadence: "daily", essential: false },
  { re: /transit|m[ée]tro|bus|opus|stm|monthly pass|abonnement transport|uber|lyft|taxi|gas|essence/i, label: "Transit", cadence: "weekly", essential: true },
  { re: /groceries|grocery|[ée]picerie|supermarket|metro inc|iga|walmart/i, label: "Groceries", cadence: "weekly", essential: true },
  { re: /rent|loyer|mortgage|hypoth[èe]que/i, label: "Rent", cadence: "monthly", essential: true },
  { re: /netflix|spotify|disney|prime|subscription|abonnement|membership|gym|icloud|youtube/i, label: "Subscription", cadence: "monthly", essential: false },
  { re: /phone|forfait|mobile|cell|internet|hydro|electric|[ée]lectricit/i, label: "Bills", cadence: "monthly", essential: true },
];

export interface RecurringInsight {
  type: string; // recognized label e.g. "Coffee"
  cadence: "daily" | "weekly" | "monthly";
  essential: boolean;
}

/** Recognize what a recurring item usually is (coffee, transit, rent…) from its title. */
export function classifyRecurring(title: string): RecurringInsight | null {
  for (const h of RECURRING_HINTS) if (h.re.test(title)) return { type: h.label, cadence: h.cadence, essential: h.essential };
  return null;
}

export interface Affordability {
  weeklyLeftover: number; // take-home − committed weekly expenses − weekly debt paydown
  dailyLeftover: number;
}

/** Discretionary cash after committed expenses and debt paydown. */
export function affordability(summary: MoneySummary, monthlyDebtPaydown: number): Affordability {
  const weeklyDebt = safeNonNegative(monthlyDebtPaydown) / 4.33;
  const weeklyLeftover = round(summary.estimatedTakeHomePay - summary.weeklyExpenses - weeklyDebt);
  return { weeklyLeftover, dailyLeftover: round(weeklyLeftover / 7) };
}

export type AffordVerdict = "yes" | "tight" | "no";

/** Can the user afford a recurring item right now, given their discretionary cash? */
export function canAfford(amount: number, cadence: "daily" | "weekly" | "biweekly" | "monthly", aff: Affordability): AffordVerdict {
  const safeAmount = safeNonNegative(amount);
  const need = cadence === "daily" ? safeAmount : cadence === "weekly" ? safeAmount / 7 : cadence === "biweekly" ? safeAmount / 14 : safeAmount / 30;
  const have = Number.isFinite(aff.dailyLeftover) ? aff.dailyLeftover : 0;
  if (have >= need * 1.5) return "yes";
  if (have >= need) return "tight";
  return "no";
}

// ── Overall money health (heuristic, instant — no AI call) ────────────────────
export interface MoneyHealth {
  verdict: "good" | "tight" | "behind";
  monthlyNet: number; // take-home − expenses − debt paydown, per month
  weeklyLeftover: number;
  dailyRoom: number;
  debtPayoffMonths: number | null;
  canAffordWeekOff: boolean; // skipping a week of work still leaves the month non-negative
}

export function moneyHealth(summary: MoneySummary, debts: DebtSummary, aff: Affordability): MoneyHealth {
  const monthlyNet = round(summary.estimatedTakeHomePay * 4.33 - summary.weeklyExpenses * 4.33 - safeNonNegative(debts.monthlyToward));
  const verdict: MoneyHealth["verdict"] = monthlyNet > 200 ? "good" : monthlyNet >= -50 ? "tight" : "behind";
  return {
    verdict,
    monthlyNet,
    weeklyLeftover: aff.weeklyLeftover,
    dailyRoom: aff.dailyLeftover,
    debtPayoffMonths: debts.payoffMonths,
    canAffordWeekOff: monthlyNet >= summary.estimatedTakeHomePay,
  };
}

function clampApr(value: number | null | undefined): number {
  return Math.max(0, Math.min(100, safeNonNegative(value)));
}

function inDayRange(iso: string, start: dayjs.Dayjs, end: dayjs.Dayjs): boolean {
  return iso >= start.format("YYYY-MM-DD") && iso <= end.format("YYYY-MM-DD");
}

/** Compact, labeled financial picture handed to the assistant so it can reason
 * about real money questions (will I make it, can I afford a week off, debts…). */
export function financialSnapshot(
  summary: MoneySummary,
  debts: DebtSummary,
  aff: Affordability,
  paydays: Payday[],
  recurring: { title: string; amount: number; cadence: string; type: string | null; verdict: AffordVerdict }[],
  health: MoneyHealth,
  profile?: InvestmentProfile
) {
  const schedule = profile?.paySchedule?.enabled ? normalizePaySchedule(profile.paySchedule) : null;
  const next = paydays[0] || null;
  const currentPayPeriod = schedule ? payPeriodContaining(schedule, dayjs()) : null;
  return {
    weeklyTakeHome: summary.estimatedTakeHomePay,
    weeklyExpenses: summary.weeklyExpenses,
    netWeeklyCash: summary.netWeeklyCash,
    payCutPct: summary.projectedPayCutPct,
    paySchedule: schedule ? {
      enabled: true,
      frequency: schedule.frequency,
      anchorDate: schedule.anchorDate,
      semiDays: schedule.semiDays,
      monthlyDay: schedule.monthlyDay,
      payDelayDays: schedule.lagDays,
      currentWorkPeriod: currentPayPeriod ? { start: currentPayPeriod.periodStart, end: currentPayPeriod.periodEnd, paidOn: currentPayPeriod.payDate } : null,
      nextPayday: next ? {
        date: next.date,
        amount: next.takeHome,
        gross: next.gross,
        shifts: next.shifts,
        periodStart: next.periodStart,
        periodEnd: next.periodEnd,
        daysUntil: Math.max(0, dayjs(next.date).startOf("day").diff(dayjs().startOf("day"), "day")),
      } : null,
    } : { enabled: false },
    discretionary: { weekly: aff.weeklyLeftover, daily: aff.dailyLeftover },
    health: { verdict: health.verdict, monthlyNet: health.monthlyNet, canAffordWeekOff: health.canAffordWeekOff },
    upcomingPaydays: paydays.slice(0, 3).map((p) => ({ date: p.date, amount: p.takeHome, shifts: p.shifts })),
    debts: { totalOwed: debts.totalOwed, monthlyPaydown: debts.monthlyToward, weightedApr: debts.weightedApr, payoffMonths: debts.payoffMonths, byKind: debts.byKind },
    recurringExpenses: recurring,
  };
}
