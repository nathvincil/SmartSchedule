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
  const weeklyContribution =
    weeklyHourlyPay * pct(profile.investPayPct) +
    weeklyCommission * pct(profile.investCommissionPct);
  const annualContribution = weeklyContribution * 52;
  const weeks = Math.max(0, Math.round(profile.years * 52));
  const weeklyReturn = Math.pow(1 + pct(profile.annualReturnPct), 1 / 52) - 1;

  let balance = Math.max(0, profile.currentWealth);
  for (let i = 0; i < weeks; i++) {
    balance = balance * (1 + weeklyReturn) + weeklyContribution;
  }

  const totalContributed = profile.currentWealth + weeklyContribution * weeks;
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
  const expanded = expandExpenses(expenses, start, end);
  const outflow = expanded.filter((e) => e.flow !== "income");
  const inflow = expanded.filter((e) => e.flow === "income");
  const weeklyExpenses = outflow.reduce((sum, e) => sum + e.amount, 0);
  const extraIncome = inflow.reduce((sum, e) => sum + e.amount, 0);
  const topExpense = outflow.reduce<Expense | null>((top, e) => (!top || e.amount > top.amount ? e : top), null);
  const resolvedPayRegion = resolvePayRegion(profile.payRegion);
  const learnedPayCutPct = learnPayCutPct(events, fallbackWage, profile);
  const projectedPayCutPct = learnedPayCutPct ?? profile.customPayCutPct ?? PAY_REGION_CUTS[resolvedPayRegion];
  const estimatedTakeHomePay = weeklyPay * (1 - projectedPayCutPct / 100) + extraIncome;
  const actualPayReceived = events
    .filter((e) => isPayEvent(e, profile) && inRange(dayjs(e.date), start, end))
    .reduce((sum, e) => sum + (e.actualPayReceived ?? 0), 0);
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
  return (
    jobs.find((job) => job.id === e.workProfileId) ||
    jobs.find((job) => !!e.importLabel && (job.sourceLabels || []).includes(e.importLabel)) ||
    null
  );
}

export function grossPayForEvent(e: SchedEvent, fallbackWage: number, profile?: InvestmentProfile): number {
  const job = jobForEvent(e, profile);
  return roundMoney(eventHours(e) * (e.payRate ?? job?.wage ?? fallbackWage) + (e.commission ?? 0));
}

export function isPayEvent(e: SchedEvent, profile?: InvestmentProfile): boolean {
  const job = jobForEvent(e, profile);
  if (job && job.active !== false) return true;
  const labels = profile?.payImportLabels?.map((l) => l.trim()).filter(Boolean) || [];
  if (!labels.length) return e.category === "work";
  if (e.importLabel) return labels.includes(e.importLabel);
  return e.category === "work";
}

export function payImportLabelCounts(events: SchedEvent[]): { label: string; category: SchedEvent["category"]; count: number; jobId?: string }[] {
  const byLabel = new Map<string, { label: string; category: SchedEvent["category"]; count: number }>();
  for (const e of events) {
    const label = e.importLabel?.trim();
    if (!label) continue;
    const prev = byLabel.get(label);
    byLabel.set(label, { label, category: prev?.category || e.importCategory || e.category, count: (prev?.count || 0) + 1 });
  }
  return [...byLabel.values()].sort((a, b) => a.label.localeCompare(b.label));
}

function learnPayCutPct(events: SchedEvent[], fallbackWage: number, profile?: InvestmentProfile): number | null {
  const samples = events
    .filter((e) => e.category === "work" && e.actualPayReceived != null)
    .map((e) => {
      const gross = grossPayForEvent(e, fallbackWage, profile);
      if (gross <= 0 || e.actualPayReceived == null || e.actualPayReceived < 0) return null;
      return Math.max(0, Math.min(60, (1 - e.actualPayReceived / gross) * 100));
    })
    .filter((n): n is number => n != null && Number.isFinite(n));
  if (!samples.length) return null;
  return samples.reduce((sum, n) => sum + n, 0) / samples.length;
}

function eventHours(e: SchedEvent): number {
  const [sh, sm] = e.start.split(":").map(Number);
  const [eh, em] = e.end.split(":").map(Number);
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins < 0) mins += 24 * 60;
  return mins / 60;
}

function expandExpenses(expenses: Expense[], from: dayjs.Dayjs, to: dayjs.Dayjs): Expense[] {
  const out: Expense[] = [];
  for (const e of expenses) {
    const base = dayjs(e.date);
    if (!e.recurring || e.recurring === "none") {
      if (base.isAfter(from.subtract(1, "day")) && base.isBefore(to.add(1, "day"))) out.push(e);
      continue;
    }
    const unit = e.recurring === "weekly" ? "week" : e.recurring === "daily" ? "day" : "month";
    let cur = base;
    while (cur.isAfter(from)) cur = cur.subtract(1, unit);
    while (cur.isBefore(to.add(1, "day"))) {
      if (cur.isAfter(from.subtract(1, "day"))) out.push({ ...e, date: cur.format("YYYY-MM-DD") });
      cur = cur.add(1, unit);
    }
  }
  return out;
}

export function resolvePayRegion(region: InvestmentProfile["payRegion"]): Exclude<PayRegion, "auto"> {
  if (region && region !== "auto") return region;
  try {
    const langs = typeof navigator !== "undefined" ? [navigator.language, ...(navigator.languages || [])].join(" ").toLowerCase() : "";
    const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone.toLowerCase() : "";
    if (langs.includes("fr-ca") || tz.includes("montreal")) return "quebec";
    if (langs.includes("-ca") || tz.includes("toronto") || tz.includes("vancouver") || tz.includes("halifax") || tz.includes("winnipeg") || tz.includes("edmonton")) return "canada";
    if (langs.includes("-us") || tz.startsWith("america/")) return "us";
  } catch {
    /* keep default */
  }
  return "quebec";
}

function inRange(d: dayjs.Dayjs, from: dayjs.Dayjs, to: dayjs.Dayjs) {
  return d.isAfter(from.subtract(1, "day")) && d.isBefore(to.add(1, "day"));
}

function pct(n: number) {
  return Math.max(0, n) / 100;
}

function roundMoney(n: number) {
  return Math.round(n * 100) / 100;
}
