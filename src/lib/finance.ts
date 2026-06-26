import dayjs from "dayjs";
import type { Expense, InvestmentProfile, PayRegion, SchedEvent } from "./types";

export interface InvestmentProjection {
  weeklyContribution: number;
  annualContribution: number;
  expectedWealth: number;
  totalContributed: number;
  investmentGain: number;
}

export interface MoneySummary {
  weeklyExpenses: number;
  monthlyExpenses: number;
  netWeeklyCash: number;
  estimatedTakeHomePay: number;
  projectedPayCutPct: number;
  learnedPayCutPct: number | null;
  resolvedPayRegion: Exclude<PayRegion, "auto">;
  actualPayReceived: number;
  topExpense: Expense | null;
}

export const DEFAULT_INVESTMENT_PROFILE: InvestmentProfile = {
  currentWealth: 0,
  payRegion: "auto",
  workProfiles: [],
  investPayPct: 15,
  investCommissionPct: 50,
  annualReturnPct: 6,
  years: 5,
};

export const PAY_REGION_CUTS: Record<Exclude<PayRegion, "auto">, number> = {
  quebec: 28,
  canada: 22,
  us: 18,
  other: 20,
};

export function projectWealth(
  weeklyHourlyPay: number,
  weeklyCommission: number,
  profile: InvestmentProfile
): InvestmentProjection {
  const startingBalance = safeNonNegative(profile.currentWealth);
  const hourlyPay = safeNonNegative(weeklyHourlyPay);
  const commission = safeNonNegative(weeklyCommission);
  const weeklyContribution =
    hourlyPay * pct(profile.investPayPct) +
    commission * pct(profile.investCommissionPct);
  const annualContribution = weeklyContribution * 52;
  const weeks = Math.round(clampNumber(profile.years, 0, 80) * 52);
  const weeklyReturn = Math.pow(1 + pct(profile.annualReturnPct), 1 / 52) - 1;

  let balance = startingBalance;
  for (let i = 0; i < weeks; i++) {
    balance = balance * (1 + weeklyReturn) + weeklyContribution;
  }

  const totalContributed = startingBalance + weeklyContribution * weeks;
  return {
    weeklyContribution: roundMoney(weeklyContribution),
    annualContribution: roundMoney(annualContribution),
    expectedWealth: roundMoney(balance),
    totalContributed: roundMoney(totalContributed),
    investmentGain: roundMoney(balance - totalContributed),
  };
}

export function summarizeMoney(
  weeklyPay: number,
  expenses: Expense[],
  profile: InvestmentProfile,
  events: SchedEvent[] = [],
  fallbackWage = 0,
  anchor = dayjs()
): MoneySummary {
  const start = anchor.startOf("week");
  const end = anchor.endOf("week");
  const expanded = expandMoneyEntries(expenses, start, end);
  const outflow = expanded.filter((e) => e.flow !== "income");
  const inflow = expanded.filter((e) => e.flow === "income");
  const weeklyExpenses = outflow.reduce((sum, e) => sum + safeNonNegative(e.amount), 0);
  const extraIncome = inflow.reduce((sum, e) => sum + safeNonNegative(e.amount), 0);
  const topExpense = outflow.reduce<Expense | null>((top, e) => (!top || e.amount > top.amount ? e : top), null);
  const resolvedPayRegion = resolvePayRegion(profile.payRegion);
  const learnedPayCutPct = learnPayCutPct(events, fallbackWage, profile);
  const projectedPayCutPct = clampPayCut(learnedPayCutPct ?? profile.customPayCutPct ?? PAY_REGION_CUTS[resolvedPayRegion]);
  const estimatedTakeHomePay = safeNonNegative(weeklyPay) * (1 - projectedPayCutPct / 100) + extraIncome;
  const actualPayReceived = events
    .filter((e) => isPayEvent(e, profile) && inRange(dayjs(e.date), start, end))
    .reduce((sum, e) => sum + safeNonNegative(e.actualPayReceived), 0);
  return {
    weeklyExpenses: roundMoney(weeklyExpenses),
    monthlyExpenses: roundMoney(weeklyExpenses * 4.33),
    netWeeklyCash: roundMoney(estimatedTakeHomePay - weeklyExpenses),
    estimatedTakeHomePay: roundMoney(estimatedTakeHomePay),
    projectedPayCutPct: roundMoney(projectedPayCutPct),
    learnedPayCutPct: learnedPayCutPct == null ? null : roundMoney(learnedPayCutPct),
    resolvedPayRegion,
    actualPayReceived: roundMoney(actualPayReceived),
    topExpense,
  };
}

export function jobForEvent(e: SchedEvent, profile?: InvestmentProfile) {
  const jobs = profile?.workProfiles || [];
  if (!jobs.length) return null;
  const importLabel = normalizeLabel(e.importLabel);
  return (
    jobs.find((job) => job.id === e.workProfileId) ||
    jobs.find((job) => !!importLabel && (job.sourceLabels || []).some((label) => normalizeLabel(label) === importLabel)) ||
    null
  );
}

export function grossPayForEvent(e: SchedEvent, fallbackWage: number, profile?: InvestmentProfile): number {
  if (!canBePayEvent(e)) return 0;
  const job = jobForEvent(e, profile);
  if (job?.active === false) return 0;
  return roundMoney(hourlyPayForEvent(e, fallbackWage, profile) + commissionForEvent(e));
}

export function hourlyPayForEvent(e: SchedEvent, fallbackWage: number, profile?: InvestmentProfile): number {
  if (!canBePayEvent(e)) return 0;
  const job = jobForEvent(e, profile);
  if (job?.active === false) return 0;
  const rate = safeNonNegative(e.payRate ?? job?.wage ?? fallbackWage);
  return roundMoney(eventHours(e) * rate);
}

export function commissionForEvent(e: SchedEvent): number {
  if (!canBePayEvent(e)) return 0;
  return roundMoney(safeNonNegative(e.commission));
}

export function isPayEvent(e: SchedEvent, profile?: InvestmentProfile): boolean {
  if (!canBePayEvent(e)) return false;
  const jobs = profile?.workProfiles || [];
  if (e.workProfileId) {
    const explicitJob = jobs.find((job) => job.id === e.workProfileId);
    if (explicitJob) return explicitJob.active !== false;
  }
  const importLabel = normalizeLabel(e.importLabel);
  if (importLabel) {
    const sourceJob = jobs.find((job) => (job.sourceLabels || []).some((label) => normalizeLabel(label) === importLabel));
    if (sourceJob) return sourceJob.active !== false;
  }
  const labels = profile?.payImportLabels?.map(normalizeLabel).filter(Boolean) || [];
  if (!labels.length) return e.category === "work";
  if (importLabel) return labels.includes(importLabel);
  return e.category === "work";
}

export function payImportLabelCounts(events: SchedEvent[]): { label: string; category: SchedEvent["category"]; count: number; jobId?: string }[] {
  const byLabel = new Map<string, { label: string; category: SchedEvent["category"]; count: number }>();
  for (const e of events) {
    if (!canBePayEvent(e)) continue;
    const label = e.importLabel?.trim();
    if (!label) continue;
    const key = normalizeLabel(label);
    if (!key) continue;
    const prev = byLabel.get(key);
    byLabel.set(key, { label: prev?.label || label, category: prev?.category || e.importCategory || e.category, count: (prev?.count || 0) + 1 });
  }
  return [...byLabel.values()].sort((a, b) => a.label.localeCompare(b.label));
}

function learnPayCutPct(events: SchedEvent[], fallbackWage: number, profile?: InvestmentProfile): number | null {
  const samples = events
    .filter((e) => isPayEvent(e, profile) && e.actualPayReceived != null)
    .map((e) => {
      const gross = grossPayForEvent(e, fallbackWage, profile);
      const actual = safeNonNegative(e.actualPayReceived);
      if (gross <= 0 || actual < 0) return null;
      return Math.max(0, Math.min(60, (1 - actual / gross) * 100));
    })
    .filter((n): n is number => n != null && Number.isFinite(n));
  if (!samples.length) return null;
  return samples.reduce((sum, n) => sum + n, 0) / samples.length;
}

function eventHours(e: SchedEvent): number {
  if (!canBePayEvent(e)) return 0;
  const start = timeToMinutes(e.start);
  const end = timeToMinutes(e.end);
  if (start == null || end == null) return 0;
  let mins = end - start;
  if (mins < 0) mins += 24 * 60;
  if (mins <= 0) return 0;
  return Math.min(24, mins / 60);
}

export function expandMoneyEntries(expenses: Expense[], from: dayjs.Dayjs, to: dayjs.Dayjs): Expense[] {
  const out: Expense[] = [];
  const start = from.startOf("day");
  const end = to.endOf("day");
  for (const e of expenses) {
    const base = dayjs(e.date).startOf("day");
    if (!base.isValid()) continue;
    const amount = safeNonNegative(e.amount);
    if (amount <= 0) continue;
    const normalized = { ...e, amount, flow: e.flow || "expense" };
    const recurring = normalizedRecurring(e.recurring);

    if (!recurring) {
      if (inRange(base, start, end)) out.push({ ...normalized, date: base.format("YYYY-MM-DD") });
      continue;
    }

    if (recurring === "monthly") {
      let months = Math.max(0, start.startOf("month").diff(base.startOf("month"), "month"));
      let cur = monthlyOccurrence(base, months);
      if (cur.isBefore(base, "day")) cur = monthlyOccurrence(base, ++months);
      if (cur.isBefore(start, "day")) cur = monthlyOccurrence(base, ++months);
      while (!cur.isAfter(end, "day")) {
        out.push({ ...normalized, date: cur.format("YYYY-MM-DD") });
        cur = monthlyOccurrence(base, ++months);
      }
      continue;
    }

    const stepDays = recurring === "daily" ? 1 : recurring === "weekly" ? 7 : 14;
    const diffDays = Math.max(0, start.diff(base, "day"));
    let periods = Math.floor(diffDays / stepDays);
    let cur = base.add(periods * stepDays, "day");
    if (cur.isBefore(start, "day")) cur = cur.add(stepDays, "day");
    while (!cur.isAfter(end, "day")) {
      out.push({ ...normalized, date: cur.format("YYYY-MM-DD") });
      cur = cur.add(stepDays, "day");
    }
  }
  return out;
}

export function resolvePayRegion(region: InvestmentProfile["payRegion"]): Exclude<PayRegion, "auto"> {
  if (region && region !== "auto" && region in PAY_REGION_CUTS) return region;
  try {
    const rawLocales = typeof navigator !== "undefined" ? [navigator.language, ...(navigator.languages || [])].filter(Boolean) : [];
    const langs = rawLocales.join(" ").toLowerCase();
    const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone.toLowerCase() : "";
    const regions = rawLocales.map((locale) => {
      try { return typeof Intl.Locale === "function" ? new Intl.Locale(locale).region?.toLowerCase() || "" : ""; } catch { return ""; }
    });
    if (langs.includes("fr-ca") || tz.includes("montreal")) return "quebec";
    if (regions.includes("ca") || tz.includes("toronto") || tz.includes("vancouver") || tz.includes("halifax") || tz.includes("winnipeg") || tz.includes("edmonton")) return "canada";
    if (
      regions.includes("us") ||
      ["new_york", "chicago", "denver", "los_angeles", "phoenix", "anchorage", "honolulu", "detroit"].some((city) => tz.includes(city))
    ) return "us";
  } catch {
    /* keep default */
  }
  return "other";
}

function inRange(d: dayjs.Dayjs, from: dayjs.Dayjs, to: dayjs.Dayjs) {
  return !d.isBefore(from, "day") && !d.isAfter(to, "day");
}

function pct(n: number) {
  return clampNumber(n, 0, 100) / 100;
}

export function safeNonNegative(n: number | null | undefined): number {
  const value = Number(n);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function clampPayCut(n: number | null | undefined): number {
  return clampNumber(n, 0, 95);
}

function clampNumber(n: number | null | undefined, min: number, max: number): number {
  const value = Number(n);
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function roundMoney(n: number) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function normalizedRecurring(recurring: Expense["recurring"]): Exclude<Expense["recurring"], "none" | undefined> | null {
  return recurring && recurring !== "none" && ["daily", "weekly", "biweekly", "monthly"].includes(recurring) ? recurring : null;
}

function monthlyOccurrence(base: dayjs.Dayjs, monthsFromBase: number): dayjs.Dayjs {
  const month = base.startOf("month").add(monthsFromBase, "month");
  return month.date(Math.min(base.date(), month.daysInMonth()));
}

function canBePayEvent(e: SchedEvent): boolean {
  return !e.cancelled && !e.allDay && !e.reminder && !e.deviceDeletePending;
}

function normalizeLabel(label?: string): string {
  return (label || "").trim().toLowerCase();
}

function timeToMinutes(value?: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || "");
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}
