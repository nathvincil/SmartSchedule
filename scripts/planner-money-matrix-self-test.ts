import assert from "node:assert/strict";
import type { PlannerAppChange } from "../src/lib/types";
import { extractMoneyAppChangesFromText, wantsPlannerAppMutation } from "../src/lib/plannerAppRepair";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");

const TODAY = "2026-07-06";

type Merchant = { title: string; category: string; essential: boolean };
type Cadence = { text: string; recurring: string; divisor: number };
type Due = { text: string; date: string };

const merchants: Merchant[] = [
  { title: "Netflix", category: "subscription", essential: false },
  { title: "Bell internet", category: "bills", essential: true },
  { title: "Rent", category: "housing", essential: true },
  { title: "Groceries", category: "groceries", essential: false },
  { title: "Uber", category: "transport", essential: true },
  { title: "Gym", category: "health", essential: true },
  { title: "Starbucks", category: "coffee", essential: false },
  { title: "Lunch", category: "food", essential: false },
  { title: "Textbook", category: "school", essential: true },
  { title: "Pharmacy", category: "health", essential: true },
];

const cadences: Cadence[] = [
  { text: "monthly", recurring: "monthly", divisor: 1 },
  { text: "biweekly", recurring: "biweekly", divisor: 1 },
  { text: "weekly", recurring: "weekly", divisor: 1 },
  { text: "daily", recurring: "daily", divisor: 1 },
  { text: "yearly", recurring: "monthly", divisor: 12 },
  { text: "quarterly", recurring: "monthly", divisor: 3 },
];

const dues: Due[] = [
  { text: "due tomorrow", date: "2026-07-07" },
  { text: "due today", date: "2026-07-06" },
  { text: "due yesterday", date: "2026-07-05" },
  { text: "due in 10 days", date: "2026-07-16" },
  { text: "due in 2 weeks", date: "2026-07-20" },
  { text: "due next month", date: "2026-08-06" },
  { text: "due August 15", date: "2026-08-15" },
  { text: "due on the 5th", date: "2026-08-05" },
  { text: "due 2026-09-01", date: "2026-09-01" },
  { text: "due 7/25", date: "2026-07-25" },
];

function reset() {
  storage.clear();
  useStore.getState().reset();
}

function setPro() {
  useStore.getState().applyStoreEntitlement({
    tier: "pro",
    productIdentifier: "fasti_pro_monthly",
    renewsAt: Date.now() + 30 * 86_400_000,
    willRenew: true,
  });
}

function amountFor(index: number) {
  return Math.round((12 + (index % 37) * 4.75) * 100) / 100;
}

function oneChange(message: string): PlannerAppChange {
  const changes = extractMoneyAppChangesFromText(message, TODAY);
  assert.equal(changes.length, 1, message);
  return changes[0];
}

let scenarios = 0;
const batch: PlannerAppChange[] = [];

for (const [mi, merchant] of merchants.entries()) {
  for (const [ci, cadence] of cadences.entries()) {
    for (const [di, due] of dues.entries()) {
      scenarios++;
      const amount = amountFor(mi * cadences.length * dues.length + ci * dues.length + di);
      const verb = ["track", "remember", "log", "add", "record"][scenarios % 5];
      const message = `${verb} ${merchant.title} $${amount.toFixed(2)} ${cadence.text} ${due.text}`;
      assert.equal(wantsPlannerAppMutation(message), true, message);
      const change = oneChange(message);
      const data = change.data || {};
      assert.equal(change.domain, "expense", message);
      assert.equal(change.op, "add", message);
      assert.equal(data.title, merchant.title, message);
      assert.equal(data.amount, Math.round((amount / cadence.divisor) * 100) / 100, message);
      assert.equal(data.recurring, cadence.recurring, message);
      assert.equal(data.date, due.date, message);
      assert.equal(data.category, merchant.category, message);
      assert.equal(data.flow, "expense", message);
      assert.equal(data.essential, merchant.essential, message);
      batch.push(change);
    }
  }
}

const naturalCases: Array<{ message: string; title: string; amount: number; category: string; flow: string; date: string; recurring?: string }> = [
  { message: "I dropped $12 on lunch yesterday", title: "lunch", amount: 12, category: "food", flow: "expense", date: "2026-07-05", recurring: "none" },
  { message: "spent 8 bucks on Starbucks today", title: "Starbucks", amount: 8, category: "coffee", flow: "expense", date: "2026-07-06", recurring: "none" },
  { message: "got a $20 refund from Amazon yesterday", title: "Amazon refund", amount: 20, category: "refund", flow: "income", date: "2026-07-05", recurring: "none" },
  { message: "received $45 tips today", title: "Tips", amount: 45, category: "tips", flow: "income", date: "2026-07-06", recurring: "none" },
  { message: "I sold my old calculator for $80 yesterday", title: "Sold old calculator", amount: 80, category: "sale", flow: "income", date: "2026-07-05", recurring: "none" },
  { message: "rent is $1400 due on the 1st monthly", title: "rent", amount: 1400, category: "housing", flow: "expense", date: "2026-08-01", recurring: "monthly" },
];

for (const expected of naturalCases) {
  scenarios++;
  const change = oneChange(expected.message);
  const data = change.data || {};
  assert.equal(data.title, expected.title, expected.message);
  assert.equal(data.amount, expected.amount, expected.message);
  assert.equal(data.category, expected.category, expected.message);
  assert.equal(data.flow, expected.flow, expected.message);
  assert.equal(data.date, expected.date, expected.message);
  assert.equal(data.recurring, expected.recurring, expected.message);
  batch.push(change);
}

const payScheduleCases = [
  ["I get paid every two weeks", "biweekly"],
  ["set up my paycheck biweekly", "biweekly"],
  ["my salary is paid weekly", "weekly"],
  ["payday is monthly", "monthly"],
  ["I get paid semi monthly", "semimonthly"],
] as const;

for (const [message, frequency] of payScheduleCases) {
  scenarios++;
  const change = oneChange(message);
  assert.equal(change.domain, "investmentProfile", message);
  assert.equal(change.op, "edit", message);
  assert.equal((change.data?.paySchedule as any)?.enabled, true, message);
  assert.equal((change.data?.paySchedule as any)?.frequency, frequency, message);
  batch.push(change);
}

const readonly = [
  "Can I afford $12 lunch today?",
  "How much did I spend on coffee?",
  "Forecast rent and bills before next payday",
  "Should I cancel Netflix?",
];
for (const message of readonly) {
  scenarios++;
  assert.equal(wantsPlannerAppMutation(message), false, message);
  assert.equal(extractMoneyAppChangesFromText(message, TODAY).length, 0, message);
}

reset();
const blocked = useStore.getState().applyAppChanges(batch.slice(0, 5), "money matrix free block");
assert.equal(blocked.set, null, "free users cannot apply planner money changes");
assert.equal(useStore.getState().expenses.length, 0, "free users should not receive money changes");

setPro();
const applied = useStore.getState().applyAppChanges(batch, "money matrix");
assert.equal(applied.failedOps.length, 0, "generated money matrix should apply without structured failures");
assert.ok(applied.set, "money matrix should produce an undoable app change set");
assert.equal(useStore.getState().expenses.length, batch.filter((c) => c.domain === "expense").length, "all money entries should save");
assert.equal(useStore.getState().investmentProfile.paySchedule?.enabled, true, "pay schedule changes should save");

useStore.getState().undoAppChangeSet(applied.set!.id);
assert.equal(useStore.getState().expenses.length, 0, "undo should remove all generated money entries");
assert.ok(scenarios >= 615, `expected at least 615 money scenarios, covered ${scenarios}`);
console.log(`planner money matrix self-test passed (${scenarios} scenarios)`);
