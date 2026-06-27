import assert from "node:assert/strict";
import type { PlannerAppChange } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");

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

const promptListChanges: PlannerAppChange[] = [
  ["Apple Developer", 52, "2026-07-25", "monthly", "subscription"],
  ["Netflix", 30, "2026-06-28", "monthly", "subscription"],
  ["Excess", 5, "2026-06-29", "monthly", "subscription"],
  ["Fairstone", 95, "2026-07-10", "biweekly", "bills"],
  ["Amazon", 60, "2026-07-11", "monthly", "subscription"],
  ["Fairstone2", 300, "2026-07-05", "monthly", "bills"],
  ["Google Play", 35, "2026-07-18", "monthly", "subscription"],
  ["Disney+", 20, "2026-07-18", "monthly", "subscription"],
  ["Bell", 320, "2026-07-25", "monthly", "bills"],
  ["Transport", 64, "2026-07-02", "monthly", "transport"],
  ["Gym", 40, "2026-07-25", "monthly", "health"],
].map(([title, amount, date, recurring, category]) => ({
  domain: "expense",
  op: "add",
  data: { title, amount, date, recurring, category, flow: "expense" },
}));

reset();
let blocked = useStore.getState().applyAppChanges(promptListChanges.slice(0, 1), "Planner test");
assert.equal(blocked.set, null, "planner app mutations must stay Pro-only");
assert.equal(useStore.getState().expenses.length, 0, "free users must not receive app-wide planner mutations");

setPro();
const result = useStore.getState().applyAppChanges(promptListChanges, "Planner test");
assert.ok(result.set, "planner should create an undoable app change set");
assert.deepEqual(result.failures, [], "well-formed planner money changes should not silently fail");
assert.equal(useStore.getState().expenses.length, promptListChanges.length, "every pasted payment line should become an expense");
assert.equal(result.set?.summaries.length, promptListChanges.length, "history should include every pasted payment line");

const byTitle = new Map(useStore.getState().expenses.map((e) => [e.title, e]));
assert.equal(byTitle.get("Apple Developer")?.amount, 52);
assert.equal(byTitle.get("Apple Developer")?.date, "2026-07-25");
assert.equal(byTitle.get("Apple Developer")?.category, "subscription");
assert.equal(byTitle.get("Netflix")?.date, "2026-06-28");
assert.equal(byTitle.get("Fairstone")?.recurring, "biweekly");
assert.equal(byTitle.get("Bell")?.amount, 320);
assert.equal(byTitle.get("Transport")?.category, "transport");
assert.equal(byTitle.get("Gym")?.category, "health");

const failed = useStore.getState().applyAppChanges([
  { domain: "expense", op: "add", data: { title: "No amount", category: "other", date: "2026-06-28", flow: "expense" } },
], "Planner test");
assert.equal(failed.set, null, "invalid money changes should not create history");
assert.ok(failed.failures.some((msg) => msg.includes("no amount")), "missing amounts should be reported to the user");

console.log("planner app-change self-test passed");
