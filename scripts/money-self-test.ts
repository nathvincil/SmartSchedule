import assert from "node:assert/strict";
import dayjs from "dayjs";
import {
  DEFAULT_INVESTMENT_PROFILE,
  expandMoneyEntries,
  grossPayForEvent,
  isPayEvent,
  projectWealth,
  summarizeMoney,
} from "../src/lib/finance";
import { periodMoney } from "../src/lib/money";
import { affordability, canAfford, debtSummary, normalizePaySchedule, upcomingPaydays } from "../src/lib/pay";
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

const inactiveProfile: InvestmentProfile = {
  ...baseProfile,
  workProfiles: [{ id: "job-1", name: "Cafe", color: "#5b8cff", wage: 20, sourceLabels: ["Cafe Import"], active: false }],
};
const importedShift = event({ id: "imported", category: "other", importLabel: "Cafe Import", start: "10:00", end: "12:00" });
assert.equal(isPayEvent(importedShift, inactiveProfile), false, "inactive imported jobs should not count as pay");
assert.equal(grossPayForEvent(importedShift, 15, inactiveProfile), 0, "inactive jobs should have zero gross pay");

const activeProfile: InvestmentProfile = {
  ...baseProfile,
  workProfiles: [{ id: "job-1", name: "Cafe", color: "#5b8cff", wage: 20, sourceLabels: ["Cafe Import"], active: true }],
};
assert.equal(isPayEvent(importedShift, activeProfile), true, "active imported jobs should count as pay");
assert.equal(grossPayForEvent(importedShift, 15, activeProfile), 40, "job wage should override fallback wage");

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

const debts = debtSummary([
  debt({ id: "bad-balance", balance: -250, apr: -10, monthlyBudget: Number.NaN }),
  debt({ id: "card", balance: 1000, apr: 200, minPayment: 25, monthlyBudget: 50 }),
]);
assert.equal(debts.totalOwed, 1000, "negative debt balances should not reduce total owed");
assert.equal(debts.weightedApr, 100, "APR should clamp to a sane upper bound");
assert.equal(debts.monthlyToward, 50, "monthly paydown should use the larger valid budget/minimum");

const aff = affordability({ ...learned, estimatedTakeHomePay: 70, weeklyExpenses: 0 }, 0);
assert.equal(canAfford(140, "biweekly", aff), "tight", "biweekly affordability should spread the amount across 14 days");

console.log("Money self-test passed");
