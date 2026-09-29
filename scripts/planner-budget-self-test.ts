import assert from "node:assert/strict";
import { assistantRequestLooksComplex, assistantRequestTimeoutMs, plannerModelAttemptBudgetMs } from "../src/lib/plannerRequestBudget";

const opts = { fastMs: 15_000, complexMs: 45_000 };

assert.equal(
  assistantRequestTimeoutMs({ message: "what do I have today?" }, opts),
  15_000,
  "simple read-only schedule lookups should stay fast",
);

assert.equal(
  assistantRequestTimeoutMs({ message: "add yoga saturday at 8", allowEdits: true }, opts),
  15_000,
  "single straightforward calendar edits should stay fast",
);

assert.equal(
  assistantRequestTimeoutMs({
    message: "reschedule my whole week and make room for 3 study blocks",
    allowEdits: true,
  }, opts),
  45_000,
  "broad rescheduling needs the quality budget",
);

assert.equal(
  assistantRequestTimeoutMs({
    message: "Add these expenses:\nNetflix: $30 monthly\nBell: $320 monthly\nGym: $40 monthly",
    allowAppChanges: true,
    requestedAppMutation: true,
  }, opts),
  45_000,
  "multi-item app updates should not be cut off at 15 seconds",
);

assert.equal(
  assistantRequestTimeoutMs({ message: "can I afford rent and bills before my next payday?", contextSize: 140_000 }, opts),
  45_000,
  "large financial strategy questions should get the quality budget",
);

assert.equal(
  assistantRequestLooksComplex({ message: "add one reminder tomorrow" }),
  false,
  "small commands should not be over-classified as complex",
);

assert.equal(
  assistantRequestTimeoutMs({ message: "make it 30 minutes earlier", allowEdits: true }, opts),
  45_000,
  "follow-ups need the quality budget because they require reference resolution",
);

assert.equal(plannerModelAttemptBudgetMs(45_000, 3), 22_500, "a slow strong model cannot consume a complex request's entire deadline");
assert.equal(plannerModelAttemptBudgetMs(22_500, 2), 14_625, "the second candidate keeps most of the remaining budget");
assert.equal(plannerModelAttemptBudgetMs(7_500, 1), 7_500, "the last candidate can use all remaining time");
assert.equal(plannerModelAttemptBudgetMs(1_000, 3), 500, "short remaining budgets stay bounded and never exceed the wall-clock deadline");

console.log("planner budget self-test passed");
