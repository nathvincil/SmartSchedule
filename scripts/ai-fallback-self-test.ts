import assert from "node:assert/strict";
import { withModelFallback } from "../src/server/aiFallback";
import { aiRemainingMs, aiSignal, observeAiTelemetry, runAiCall, withAiDeadline } from "../src/server/aiExecution";

const telemetry: any[] = [];
const stop = observeAiTelemetry(event => telemetry.push(event));
const never = () => new Promise<any>(() => {});
let slowSignal: AbortSignal | undefined;
const calls: string[] = [];
const started = Date.now();
const result = await withModelFallback(["slow", "slow", "backup", "last"], async model => {
  calls.push(model);
  if (model === "slow") { slowSignal = aiSignal(); return never(); }
  return "valid";
}, { totalTimeoutMs: 120, attempts: 2 });
assert.equal(result, "valid");
assert.deepEqual(calls, ["slow", "backup"], "a stalled/duplicate model must not starve the backup");
assert.equal(slowSignal?.aborted, true, "cancel the losing provider transport");
assert.ok(Date.now() - started < 300);

const errors: string[] = [];
await assert.rejects(withModelFallback(["one", "two"], async model => {
  errors.push(model); throw new Error("503 unavailable");
}, { totalTimeoutMs: 300, attempts: 2 }), /503/);
assert.deepEqual(errors, ["one", "two", "one", "two"], "distinct models before same-model retry");

const timedOut: string[] = [];
await assert.rejects(withModelFallback(["one", "two"], async model => {
  timedOut.push(model); return never();
}, { timeoutMs: 10, totalTimeoutMs: 150, attempts: 2 }), /timeout/);
assert.deepEqual(timedOut, ["one", "two"], "timed-out models are not retried in the same chain");

await withAiDeadline(async () => {
  assert.ok(aiRemainingMs() <= 200);
  const budgets: number[] = [];
  const value = await withModelFallback(["bad-json", "valid-json"], async (_model, budget) => {
    budgets.push(budget);
    if (budgets.length === 1) throw new Error("invalid model json");
    return { events: [] };
  }, { totalTimeoutMs: 50_000 });
  assert.deepEqual(value, { events: [] });
  assert.ok(budgets.every(budget => budget <= 200), "respect an enclosing operation deadline");
  assert.ok(budgets[0] < 150, "reserve time inside the parent deadline");
}, 200, "parent");

let resolveLate!: (value: any) => void;
const late = new Promise<any>(resolve => { resolveLate = resolve; });
const winner = await withModelFallback(["late", "good"], (model, budget) => runAiCall({ model }, budget,
  () => model === "late" ? late : Promise.resolve({ text: "winner" })), { timeoutMs: 20, totalTimeoutMs: 200 });
assert.equal(winner.text, "winner");
resolveLate({ text: "stale", usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(winner.text, "winner");
assert.ok(telemetry.some(event => event.phase === "late_response" && event.usageKnown));
assert.ok(telemetry.some(event => event.kind === "ai_model_fallback" && event.reason === "timeout"));

let callsAfterAbort = 0;
await assert.rejects(withAiDeadline(async () => {
  await new Promise(resolve => setTimeout(resolve, 20));
  return withModelFallback(["unused"], async () => { callsAfterAbort++; return "bad"; });
}, 2, "cancelled"), /timeout/);
await new Promise(resolve => setTimeout(resolve, 30));
assert.equal(callsAfterAbort, 0);
stop();
console.log("AI fallback self-test passed: stalls, deduplication, parent deadlines, failover, cancellation, late usage.");
