import assert from "node:assert/strict";
import dayjs from "dayjs";
import {
  DEFAULT_INVESTMENT_PROFILE,
  expandMoneyEntries,
  grossPayForEvent,
  isPayEvent,
  payImportLabelCounts,
  projectWealth,
  summarizeMoney,
} from "../src/lib/finance";
import { currentPeriodMoney, periodMoney } from "../src/lib/money";
import { affordability, canAfford, debtSummary, normalizePaySchedule, upcomingPaydays } from "../src/lib/pay";
import { extractMoneyAppChangesFromText } from "../src/lib/plannerAppRepair";
import type { Debt, Expense, InvestmentProfile, SchedEvent } from "../src/lib/types";

const baseProfile: InvestmentProfile = { ...DEFAULT_INVESTMENT_PROFILE };
const date = (iso: string) => dayjs(iso);

function event(patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id: patch.id || "event-1",
    title: patch.title || "Shift",
    category: patch.category || "work",
    date: patch.date || "2026-06-16",
    start: patch.start || "09:00",
    end: patch.end || "13:00",
    ...patch,
  };
}

function expense(patch: Partial<Expense> = {}): Expense {
  return {
    id: patch.id || "expense-1",
    title: patch.title || "Expense",
    amount: patch.amount ?? 100,
    category: patch.category || "other",
    date: patch.date || "2026-06-16",
    recurring: patch.recurring || "none",
    flow: patch.flow || "expense",
    ...patch,
  };
}

function debt(patch: Partial<Debt> = {}): Debt {
  return {
    id: patch.id || "debt-1",
    kind: patch.kind || "credit_card",
    name: patch.name || "Debt",
    balance: patch.balance ?? 1000,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

const futureBiweekly = expense({ id: "biweekly", date: "2026-06-20", recurring: "biweekly", amount: 50 });
assert.deepEqual(
  expandMoneyEntries([futureBiweekly], date("2026-06-01"), date("2026-06-30")).map((e) => e.date),
  ["2026-06-20"],
  "recurring entries must not appear before their start date",
);
assert.deepEqual(
  expandMoneyEntries([futureBiweekly], date("2026-06-20"), date("2026-07-18")).map((e) => e.date),
  ["2026-06-20", "2026-07-04", "2026-07-18"],
  "biweekly entries should repeat every 14 days",
);
assert.deepEqual(
  expandMoneyEntries([expense({ id: "monthly", date: "2026-01-31", recurring: "monthly" })], date("2026-02-01"), date("2026-02-28")).map((e) => e.date),
  ["2026-02-28"],
  "monthly entries on the 31st should land on the last day of shorter months",
);
assert.deepEqual(
  expandMoneyEntries([expense({ id: "daily", date: "2026-06-16", recurring: "daily" })], date("2026-06-14"), date("2026-06-18")).map((e) => e.date),
  ["2026-06-16", "2026-06-17", "2026-06-18"],
  "daily entries should start on their real first date and then repeat every day",
);

const juneMoney = periodMoney(
  [],
  [expense({ id: "july", date: "2026-07-01", amount: 250 })],
  20,
  baseProfile,
  "monthly",
  date("2026-06-15"),
);
assert.equal(juneMoney.expenses, 0, "one-off entries from the next period must not leak into this month");

const badAmounts = periodMoney(
  [],
  [
    expense({ id: "negative", amount: -100 }),
    expense({ id: "nan", amount: Number.NaN }),
    expense({ id: "income", flow: "income", category: "gift", amount: 25 }),
  ],
  20,
  baseProfile,
  "weekly",
  date("2026-06-16"),
);
assert.equal(badAmounts.expenses, 0, "negative and NaN expenses should not reduce expense totals");
assert.equal(badAmounts.takeHome, 25, "valid extra income should still be counted");

const allDayShift = event({ id: "all-day", allDay: true, start: "00:00", end: "23:59" });
const reminderShift = event({ id: "reminder", reminder: true, start: "12:00", end: "12:00" });
assert.equal(isPayEvent(allDayShift, baseProfile), false, "all-day items should not count as paid shifts");
assert.equal(grossPayForEvent(reminderShift, 20, baseProfile), 0, "reminders should not earn shift pay");
const completedShift = event({ id: "completed", done: true, category: "work" });
assert.equal(isPayEvent(completedShift, baseProfile), true, "completed shifts should remain eligible for revenue");
assert.equal(grossPayForEvent(completedShift, 20, baseProfile), 80, "completed shifts should count their full worked hours");
assert.equal(grossPayForEvent(event({ id: "cancelled", cancelled: true, done: false }), 20, baseProfile), 0, "cancelled shifts should not earn revenue");
assert.deepEqual(
  payImportLabelCounts([
    event({ id: "source-reminder", importLabel: "Cafe Import", reminder: true, category: "work" }),
    event({ id: "source-all-day", importLabel: "Cafe Import", allDay: true, category: "work" }),
    event({ id: "source-shift-a", importLabel: " Cafe Import ", category: "work" }),
    event({ id: "source-shift-b", importLabel: "cafe import", category: "work" }),
  ]),
  [{ label: "Cafe Import", category: "work", count: 2 }],
  "pay source labels should ignore reminders/all-day items and merge harmless label casing/spacing",
);

const inactiveProfile: InvestmentProfile = {
  ...baseProfile,
  workProfiles: [{ id: "job-1", name: "Cafe", color: "#5b8cff", wage: 20, sourceLabels: ["Cafe Import"], active: false }],
};
const importedShift = event({ id: "imported", category: "other", importLabel: "Cafe Import", start: "10:00", end: "12:00" });
const spacedImportedShift = event({ id: "imported-spaced", category: "other", importLabel: " cafe import ", start: "10:00", end: "12:00" });
assert.equal(isPayEvent(importedShift, inactiveProfile), false, "inactive imported jobs should not count as pay");
assert.equal(grossPayForEvent(importedShift, 15, inactiveProfile), 0, "inactive jobs should have zero gross pay");
assert.equal(isPayEvent(spacedImportedShift, inactiveProfile), false, "inactive imported jobs should still win over legacy labels after label normalization");

const activeProfile: InvestmentProfile = {
  ...baseProfile,
  workProfiles: [{ id: "job-1", name: "Cafe", color: "#5b8cff", wage: 20, sourceLabels: ["Cafe Import"], active: true }],
};
assert.equal(isPayEvent(importedShift, activeProfile), true, "active imported jobs should count as pay");
assert.equal(grossPayForEvent(importedShift, 15, activeProfile), 40, "job wage should override fallback wage");
assert.equal(grossPayForEvent(spacedImportedShift, 15, activeProfile), 40, "source labels should match imported shifts despite harmless whitespace/case differences");

const actualShift = event({
  id: "actual",
  category: "other",
  importLabel: "Cafe Import",
  start: "09:00",
  end: "14:00",
  actualPayReceived: 80,
});
const learned = summarizeMoney(100, [], activeProfile, [actualShift], 15, date("2026-06-16"));
assert.equal(learned.projectedPayCutPct, 20, "pay cut should learn from actual pay on imported paid jobs");
assert.equal(learned.estimatedTakeHomePay, 80, "learned pay cut should apply to take-home estimates");

const projected = projectWealth(1000, 500, { ...baseProfile, investPayPct: 999, investCommissionPct: 999, annualReturnPct: 999, years: 999, currentWealth: -100 });
assert.ok(Number.isFinite(projected.expectedWealth), "investment projection should stay finite for extreme profile values");
assert.equal(projected.weeklyContribution, 1500, "investment percentages should clamp at 100%");

const schedule = normalizePaySchedule({
  enabled: true,
  frequency: "semimonthly",
  anchorDate: "not-a-date",
  semiDays: [] as unknown as [number, number],
  monthlyDay: 999,
  lagDays: -5,
});
assert.deepEqual(schedule.semiDays, [15, 31], "empty semimonthly schedules should normalize to sensible days");
assert.equal(schedule.monthlyDay, 31, "monthly payday should clamp to day 31");
assert.equal(schedule.lagDays, 0, "negative pay lag should clamp to zero");

const paydays = upcomingPaydays(
  { ...schedule, frequency: "monthly", monthlyDay: 31 },
  [event({ id: "pay-window", date: "2026-06-30", start: "09:00", end: "17:00" })],
  25,
  baseProfile,
  2,
  date("2026-06-01"),
);
assert.equal(paydays.length, 2, "upcoming paydays should honor the requested count");
assert.equal(paydays[0].date, "2026-06-30", "monthly payday day 31 should clamp to month end");
assert.equal(paydays[0].gross, 200, "payday gross should include shifts in its work period");

const laggedMonthly = upcomingPaydays(
  { enabled: true, frequency: "monthly", anchorDate: "2026-06-30", semiDays: [15, 31], monthlyDay: 31, lagDays: 14 },
  [
    event({ id: "before-window", date: "2026-05-17", start: "09:00", end: "13:00" }),
    event({ id: "window-start", date: "2026-05-18", start: "09:00", end: "13:00" }),
    event({ id: "window-end", date: "2026-06-16", start: "09:00", end: "13:00" }),
    event({ id: "after-window", date: "2026-06-17", start: "09:00", end: "13:00" }),
  ],
  25,
  baseProfile,
  1,
  date("2026-06-01"),
);
assert.equal(laggedMonthly[0].periodStart, "2026-05-18", "lagged monthly periods should begin the day after the previous lagged period ended");
assert.equal(laggedMonthly[0].periodEnd, "2026-06-16", "lagged monthly periods should end payDelay days before payday");
assert.equal(laggedMonthly[0].gross, 200, "lagged monthly periods should not drop shifts in the cross-month gap");

const laggedSemi = upcomingPaydays(
  { enabled: true, frequency: "semimonthly", anchorDate: "2026-06-15", semiDays: [15, 31], monthlyDay: 31, lagDays: 7 },
  [],
  25,
  baseProfile,
  2,
  date("2026-06-01"),
);
assert.equal(laggedSemi[0].periodEnd, "2026-06-08", "semimonthly pay delay should move the period end before payday");
assert.equal(laggedSemi[1].periodStart, "2026-06-09", "semimonthly periods should be contiguous even with a pay delay");

const duplicateClampedSemi = upcomingPaydays(
  { enabled: true, frequency: "semimonthly", anchorDate: "2026-02-01", semiDays: [30, 31], monthlyDay: 31, lagDays: 0 },
  [],
  25,
  baseProfile,
  3,
  date("2026-02-01"),
);
assert.deepEqual(
  duplicateClampedSemi.map((p) => p.date),
  ["2026-02-28", "2026-03-30", "2026-03-31"],
  "semimonthly days that both clamp to month-end should produce only one payday",
);

const debts = debtSummary([
  debt({ id: "bad-balance", balance: -250, apr: -10, monthlyBudget: Number.NaN }),
  debt({ id: "card", balance: 1000, apr: 200, minPayment: 25, monthlyBudget: 50 }),
]);
assert.equal(debts.totalOwed, 1000, "negative debt balances should not reduce total owed");
assert.equal(debts.weightedApr, 100, "APR should clamp to a sane upper bound");
assert.equal(debts.monthlyToward, 50, "monthly paydown should use the larger valid budget/minimum");

const aff = affordability({ ...learned, estimatedTakeHomePay: 70, weeklyExpenses: 0 }, 0);
assert.equal(canAfford(140, "biweekly", aff), "tight", "biweekly affordability should spread the amount across 14 days");

const pastedPayments = `Add this: Subscriptions / Payments
Apple Developer: $52.00 - Monthly - due in 4 weeks
Netflix: $30.00 - Monthly - due tomorrow
Excess: $5.00 - Monthly - due in 2 days
Fairstone: $95.00 - Biweekly - due in 13 days
Amazon: $60.00 - Monthly - due in 2 weeks
Fairstone2: $300.00 - Monthly - due in 8 days
Google Play: $35.00 - Monthly - due in 3 weeks
Disney+: $20.00 - Monthly - due in 3 weeks
Bell: $320.00 - Monthly - due in 4 weeks
Transport: $64.00 - Monthly - due in 5 days
Gym: $40.00 - Monthly - due in 4 weeks`;

const paymentExpenses = extractMoneyAppChangesFromText(pastedPayments, "2026-06-27").map((change, idx) => (
  expense({ id: `payment-${idx}`, ...(change.data as Partial<Expense>) })
));
assert.equal(paymentExpenses.length, 11, "the pasted payment prompt should create one expense per listed payment");
assert.equal(
  periodMoney([], paymentExpenses, 0, baseProfile, "weekly", date("2026-06-30")).expenses,
  99,
  "weekly money totals should include the next due Netflix, Excess, and Transport occurrences",
);
assert.equal(
  periodMoney([], paymentExpenses, 0, baseProfile, "monthly", date("2026-07-15")).expenses,
  1116,
  "monthly money totals should include all recurring payment occurrences in July, including both biweekly Fairstone payments",
);

const sharedWeekly = currentPeriodMoney([], paymentExpenses, 0, baseProfile, date("2026-06-30"));
assert.equal(sharedWeekly.period, "weekly", "default headline money period should be weekly");
assert.equal(sharedWeekly.money.expenses, 99, "Today and Money headline helpers should use the same weekly total");

const monthlyProfile: InvestmentProfile = {
  ...baseProfile,
  paySchedule: { enabled: true, frequency: "monthly", anchorDate: "2026-07-31", semiDays: [15, 31], monthlyDay: 31, lagDays: 0 },
};
const sharedMonthly = currentPeriodMoney([], paymentExpenses, 0, monthlyProfile, date("2026-07-15"));
assert.equal(sharedMonthly.period, "monthly", "pay-schedule users should see their configured cadence as the headline period");
assert.equal(sharedMonthly.money.expenses, 1116, "shared headline helper should preserve the monthly payment total");

const biweeklyProfile: InvestmentProfile = {
  ...baseProfile,
  paySchedule: { enabled: true, frequency: "biweekly", anchorDate: "2026-07-03", semiDays: [15, 31], monthlyDay: 31, lagDays: 7 },
};
const sharedBiweekly = currentPeriodMoney([], paymentExpenses, 0, biweeklyProfile, date("2026-06-27"));
assert.equal(sharedBiweekly.period, "biweekly", "Today and Money should use the active biweekly pay-period when pay schedule is biweekly");
assert.equal(
  sharedBiweekly.money.expenses,
  494,
  "active biweekly pay-period expenses should include due payments between Jun 27 and Jul 10 instead of showing $0",
);

console.log("Money self-test passed");
