import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AnalyticsEventCache } from "../src/server/analyticsEventCache";
import { createAuthReadBackoff } from "../src/lib/authRetry";
import { AiResultCache, normalizedAiUsage, estimateAiTokenCost, observeAiTelemetry,
  runAiCall, withAiContext, withAiDeadline } from "../src/server/aiExecution";
import { summarizeAiUsage } from "../src/server/aiUsageSummary";

const usage = normalizedAiUsage({ promptTokenCount: 1000, candidatesTokenCount: 200,
  thoughtsTokenCount: 300, cachedContentTokenCount: 100, totalTokenCount: 1500,
  promptTokensDetails: [{ modality: "TEXT", tokenCount: 1000 }], secret: "must not escape" });
assert.equal(estimateAiTokenCost("gemini-3.6-flash", usage, new Date("2026-09-14"), "global"), 0.0025575);
assert.equal(estimateAiTokenCost("gemini-3.6-flash", usage, new Date("2027-01-01"), "global"), 0.005115);
assert.equal(estimateAiTokenCost("gemini-3.8-flash", usage, new Date("2026-09-14"), "global"), 0.0025575);
assert.equal(estimateAiTokenCost("gemini-3.7-flash", usage, new Date("2027-01-01"), "global"), 0.005115);
assert.equal(estimateAiTokenCost("unknown", usage, new Date()), null);
assert.equal(estimateAiTokenCost("gemini-3.6-flash", null, new Date()), null);
assert.ok(!JSON.stringify(usage).includes("secret"));

const events: Record<string, any>[] = [];
const stop = observeAiTelemetry(e => events.push(e));
await withAiContext("/api/syllabus", "private-user@example.com", async () => {
  await runAiCall({ model: "gemini-3.6-flash", contents: "private source" }, 1000,
    async () => ({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20 } }));
  await assert.rejects(runAiCall({ model: "gemini-3.5-flash" }, 1000, async () => { throw Error("private provider error"); }));
  let resolveLate!: (value: any) => void;
  const late = new Promise<any>(resolve => { resolveLate = resolve; });
  await assert.rejects(runAiCall({ model: "gemini-3.6-flash" }, 5, () => late), /timeout/);
  resolveLate({ usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 40 } });
  await new Promise(resolve => setTimeout(resolve, 0));
  await assert.rejects(withAiDeadline(async () => {
    await new Promise(resolve => setTimeout(resolve, 10));
    await runAiCall({ model: "gemini-3.6-flash" }, 1000, async () => { throw Error("should not start"); });
  }, 1, "parent"), /timeout/);
});
stop();
const calls = events.filter(e => e.kind === "ai_usage");
assert.equal(new Set(calls.map(e => e.requestId)).size, 1);
assert.equal(calls.length, 4, "one late usage replacement plus three attempted calls");
assert.equal(calls.at(-1)?.phase, "late_response");
assert.ok(!JSON.stringify(events).includes("private"), "telemetry must not leak prompts, identity, or error text");
assert.ok(calls.every(e => e.subject && e.subject !== "private-user@example.com"));
const summary = summarizeAiUsage([...events].reverse());
assert.equal(summary.calls, 3, "late usage must not double-charge, regardless of log order");
assert.equal(summary.groups.reduce((n,g) => n+g.unknownUsage, 0), 1);

const cache = new AiResultCache();
let generations = 0;
await Promise.all([1, 2, 3].map(() => cache.run("account-a", 1000, async () => { generations++; return { ok: true }; }, r => r.ok)));
assert.equal(generations, 1);
await cache.run("account-b", 1000, async () => { generations++; return { ok: true }; }, r => r.ok);
assert.equal(generations, 2, "private results must not cross account keys");

let now = Date.parse("2026-09-14T12:00:00Z");
const history = [{ id: "old", createdAt: "2026-09-01T00:00:00Z" }, { id: "recent", createdAt: "2026-09-14T11:59:00Z" }];
const queries: string[] = [];
const historyCache = new AnalyticsEventCache<typeof history[number]>(() => now);
const fetchHistory = async (since: string) => { queries.push(since); return history.filter(e => e.createdAt >= since); };
const read = (force = false) => historyCache.read("30:100", "2026-08-15T00:00:00Z", 100, fetchHistory, force);
await Promise.all([read(), read()]);
assert.equal(queries.length, 1);
now += 61_000;
history.push({ id: "new", createdAt: "2026-09-14T12:00:30Z" });
assert.equal((await read()).length, 3);
assert.equal(queries[1], "2026-09-14T11:58:00.000Z", "refresh reads just the overlapping delta");
history.splice(0, 1);
await read(true);
assert.equal((await read()).length, 2, "manual rebuild reconciles deleted history");
assert.equal(queries.at(-1), "2026-08-15T00:00:00Z");

const backoff = createAuthReadBackoff(() => now);
backoff.failed("a");
assert.equal(backoff.allows("a"), false);
assert.equal(backoff.allows("b"), true);
now += 60_000;
assert.equal(backoff.allows("a"), true);

// Direct provider calls would bypass billing telemetry. Protect the architectural
// boundary, rather than relying on monkey-patching the SDK prototype.
const serverSource = readFileSync(new URL("../server.ts", import.meta.url), "utf8");
assert.equal((serverSource.match(/\.models\.generateContent\(/g) || []).length, 1);
process.env.PORT = "0";
process.env.ENABLE_AUTOMATIC_AI_EXTRAS = "0";
process.env.ENABLE_SYNTHETIC_XP = "0";
process.env.EXTRACT_WORKER_KEY = "local-cost-test";
const { app } = await import("../server");
for (const path of ["/api/recommend", "/api/links", "/api/internal/xp/topup"]) {
  const route = app._router.stack.find((layer: any) => layer.route?.path === path)?.route;
  const req: any = { body: {}, path, get: () => "local-cost-test" };
  let body: any;
  const res: any = { json: (data: any) => { body = data; return res; }, status: () => res };
  await route.stack.at(-1).handle(req, res);
  assert.deepEqual(body, path.endsWith("topup") ? { ok: true, disabled: true, profilesTouched: 0, written: 0 }
    : path.endsWith("links") ? { links: [] } : { recommendations: [] });
}
console.log("Cost controls self-test passed: telemetry, late billing, privacy, replay, incremental analytics, auth backoff, and zero-call routes.");
