import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeCourseGPA } from "../src/lib/academicPlan";
import { courseGradeWithContract } from "../src/lib/grades";
import { LANGS, translate } from "../src/lib/i18n";
import {
  academicYearForCourse,
  courseGradeTrend,
  gpaBySemester,
  gpaByYear,
  performanceAnalyticsForTier,
  performanceInsightsBlock,
  type PerformanceInsightsPayload,
} from "../src/lib/performanceAnalytics";
import { useStore } from "../src/lib/store";
import { TIERS, type Tier } from "../src/lib/tiers";
import type { Course, CourseItem } from "../src/lib/types";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative: string) => readFileSync(path.join(root, relative), "utf8");
const now = Date.UTC(2026, 7, 3);

function course(id: string, term: string, credits = 1): Course {
  return {
    id,
    code: id.toUpperCase(),
    name: `${id} course`,
    term,
    color: "#7c5cff",
    priority: "normal",
    weeklyStudyHours: 3,
    credits,
    createdAt: now,
    updatedAt: now,
  };
}

function item(id: string, courseId: string, date: string, score: string, weight = "25%"): CourseItem {
  return {
    id,
    courseId,
    type: "exam",
    title: id,
    date,
    score,
    weight,
    confidence: 1,
    status: "approved",
    createdAt: now + Number(id.replace(/\D/g, "") || 0),
  };
}

// Every cumulative trend point must be the grades.ts result for that exact prefix.
const trendCourse = course("chem101", "Fall 2025", 3);
const trendItems = [
  item("exam1", trendCourse.id, "2025-09-15", "80%", "20%"),
  item("exam2", trendCourse.id, "2025-10-20", "90%", "30%"),
  { ...item("dismissed3", trendCourse.id, "2025-11-01", "100%", "10%"), status: "dismissed" as const },
];
const trend = courseGradeTrend(trendCourse, trendItems);
assert.equal(trend.length, 2, "the trend includes only dated, graded, non-dismissed work");
assert.equal(trend[0].percent, courseGradeWithContract([trendItems[0]], trendCourse.gradingContract).percent, "first trend point uses grades.ts math");
assert.equal(trend[1].percent, courseGradeWithContract(trendItems.slice(0, 2), trendCourse.gradingContract).percent, "second trend point uses grades.ts math for the cumulative prefix");
assert.equal(trend[1].delta, 6, "trend delta is computed from the already-computed cumulative percentages");

// Semester labels stay as stored; GPA values delegate to computeCourseGPA.
const fall2025B = course("hist200", "Fall 2025", 1);
const winter2026 = course("math220", "Winter 2026", 3);
const fall2026 = course("bio110", "Fall 2026", 3);
const dateFallback = course("independent", "Independent study", 1);
const courses = [trendCourse, fall2025B, winter2026, fall2026, dateFallback];
const items = [
  ...trendItems,
  item("hist1", fall2025B.id, "2025-11-10", "80%", "100%"),
  item("math1", winter2026.id, "2026-02-10", "70%", "100%"),
  item("bio1", fall2026.id, "2026-10-10", "95%", "100%"),
  item("ind1", dateFallback.id, "2024-03-10", "85%", "50%"),
  item("ind2", dateFallback.id, "2024-04-10", "87%", "50%"),
  item("ind-stray", dateFallback.id, "2023-12-01", "84%", "10%"),
];
const semesters = gpaBySemester(courses, items);
assert.deepEqual(semesters.map((group) => group.label), ["Independent study", "Fall 2025", "Winter 2026", "Fall 2026"], "semester grouping preserves the free-text term labels");
const expectedFall = computeCourseGPA([trendCourse, fall2025B], items);
const fall = semesters.find((group) => group.key === "Fall 2025")!;
assert.equal(fall.gpa, expectedFall.gpa, "semester GPA uses academicPlan.computeCourseGPA");
assert.equal(fall.avgGrade, expectedFall.avgGrade, "semester average grade uses academicPlan.computeCourseGPA");

assert.equal(academicYearForCourse(trendCourse, items), 2025, "a trailing term year is authoritative");
assert.equal(academicYearForCourse(dateFallback, items), 2024, "an unparseable term falls back to the dominant dated-item year");
const years = gpaByYear(courses, items);
assert.deepEqual(years.map((group) => group.year), [2024, 2025, 2026], "year grouping combines multiple terms and the date-derived fallback");
assert.equal(years.find((group) => group.year === 2026)?.courseCount, 2, "multiple 2026 terms share one yearly group");
assert.equal(years.find((group) => group.year === 2026)?.gpa, computeCourseGPA([winter2026, fall2026], items).gpa, "year GPA uses academicPlan.computeCourseGPA");

// The tier-first boundary must not even iterate chart inputs for Free.
const unreadable = new Proxy([], {
  get() { throw new Error("locked analytics data was read"); },
}) as unknown as Course[];
assert.equal(performanceAnalyticsForTier("free", unreadable, unreadable as unknown as CourseItem[]), null, "Free returns before chart data is read or computed");
const componentSource = source("src/components/PerformanceAnalytics.tsx");
assert.match(componentSource, /if \(!TIERS\[tier\]\.limits\.studyTools\) return <LockedTeaser/, "Free renders the locked teaser at the component boundary");
assert.ok(componentSource.indexOf("return <LockedTeaser") < componentSource.indexOf("function UnlockedPerformanceAnalytics"), "the locked boundary precedes store reads and chart computation");

const plusAiLimit = TIERS.plus.limits.aiAsksPerMonth;
const plusInsightsLimit = TIERS.plus.limits.performanceInsightsPerMonth;
const proInsightsLimit = TIERS.pro.limits.performanceInsightsPerMonth;
assert.deepEqual(
  {
    free: TIERS.free.limits.performanceInsightsPerMonth,
    plus: plusInsightsLimit,
    pro: proInsightsLimit,
  },
  { free: 0, plus: 5, pro: 30 },
  "the dedicated tier allowance is explicit for Free, Plus, and Pro",
);
assert.equal(performanceInsightsBlock("free", 0, 0), "studyTools", "Free is blocked by studyTools before either quota check");
assert.equal(performanceInsightsBlock("plus", plusAiLimit - 1, plusInsightsLimit - 1), null, "Plus can generate below both monthly allowances");
assert.equal(performanceInsightsBlock("plus", plusAiLimit, 0), "quota", "the shared AI allowance remains independently enforced");
assert.equal(performanceInsightsBlock("plus", plusAiLimit - 1, plusInsightsLimit), "performanceInsights", "Plus is blocked after 5 performance insights even with AI allowance remaining");
assert.equal(performanceInsightsBlock("pro", TIERS.pro.limits.aiAsksPerMonth - 1, proInsightsLimit), "performanceInsights", "Pro is blocked after 30 performance insights");
const clientQuotaCheck = componentSource.indexOf("const block = performanceInsightsBlock");
const clientInsightsCall = componentSource.indexOf("const generated = await generatePerformanceInsights");
assert.ok(clientQuotaCheck >= 0 && clientQuotaCheck < clientInsightsCall, "the client quota check runs before the insights request");
assert.match(componentSource, /onClick=\{generateInsights\}/, "insights generation requires an explicit button click");
assert.match(componentSource, /workspace\.performance\.insightsRemaining/, "the dedicated remaining count is visible beside the generate button");
assert.match(componentSource, /workspace\.performance\.insightsAllowancePlus/, "Plus gets dedicated-cap upgrade copy");
assert.match(componentSource, /workspace\.performance\.insightsAllowancePro/, "Pro gets dedicated-cap next-month copy");

assert.ok(TIERS.pro.perks.includes("perk.performanceInsights30"), "Pro advertises its 30/month performance-insights perk");
assert.equal(TIERS.plus.perks.includes("perk.performanceInsights30"), false, "the 30/month perk is Pro-only");
for (const lang of LANGS) {
  assert.notEqual(translate(lang, "perk.performanceInsights30"), "perk.performanceInsights30", `${lang} localizes the Pro performance-insights perk`);
  assert.notEqual(translate(lang, "workspace.performance.insightsRemaining"), "workspace.performance.insightsRemaining", `${lang} localizes the remaining counter`);
  assert.match(translate(lang, "workspace.performance.insightsAllowancePlus", { limit: 5 }), /5.*30|30.*5/, `${lang} cites the Plus-to-Pro 5→30 jump`);
}

// The dedicated client counter uses the same month field and rollover function as
// usage.aiAsks, and both counters increment only after a successful generation.
const currentUsageMonth = useStore.getState().freshUsage().month;
useStore.setState({ usage: { month: currentUsageMonth, uploads: 0, aiAsks: 0, performanceInsights: 0 } });
useStore.getState().bumpAiAsks();
useStore.getState().bumpPerformanceInsights();
assert.deepEqual(
  useStore.getState().freshUsage(),
  { month: currentUsageMonth, uploads: 0, aiAsks: 1, performanceInsights: 1 },
  "a successful performance generation consumes both local counters",
);
useStore.setState({ usage: { month: "2000-01", uploads: 9, aiAsks: 9, performanceInsights: 9 } });
assert.deepEqual(
  useStore.getState().freshUsage(),
  { month: currentUsageMonth, uploads: 0, aiAsks: 0, performanceInsights: 0 },
  "performance-insights usage resets through the same monthly rollover as usage.aiAsks",
);

// Exercise the actual guarded route. Middleware keeps charging the shared planner
// bucket; the handler reserves the existing multi-bucket helper's second unit.
process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "0";
process.env.ALLOW_IN_MEMORY_QUOTA_FALLBACK = "1";
process.env.SERVER_TIER_OVERRIDE_KEY = "wp18-tier-test-key";
const { AI_ROUTE_PATHS, SERVER_QUOTAS, handleCourseInsightsRequest, quotaBucket, serverQuotaGuard } = await import("../server.ts");
assert.ok(AI_ROUTE_PATHS.includes("/api/course/insights"), "the insights route is registered in the guarded AI route list");
assert.equal(quotaBucket("/api/course/insights"), "planner", "performance insights consume the shared planner/AI-ask bucket");
assert.deepEqual(
  {
    free: SERVER_QUOTAS.free.performanceInsights,
    plus: SERVER_QUOTAS.plus.performanceInsights,
    pro: SERVER_QUOTAS.pro.performanceInsights,
  },
  { free: 0, plus: 5, pro: 30 },
  "the dedicated server bucket matches the tier limits",
);

function requestForInsights(tier: Tier, ipSuffix: number) {
  return {
    originalUrl: "/api/course/insights",
    path: "/api/course/insights",
    method: "POST",
    body: {},
    ip: `198.51.100.${ipSuffix}`,
    get: (name: string) => {
      const key = name.toLowerCase();
      if (key === "x-ss-entitlement-key") return "wp18-tier-test-key";
      if (key === "x-ss-entitlement-tier") return tier;
      return undefined;
    },
  } as any;
}

async function charge(req: any): Promise<number> {
  const headers = new Map<string, string>();
  let nextCalls = 0;
  const response = {
    locals: {},
    set: (name: string, value: string) => { headers.set(name, value); return response; },
    status: (_value: number) => response,
    json: (_value: unknown) => response,
  } as any;
  await serverQuotaGuard(req, response, () => { nextCalls += 1; });
  assert.equal(nextCalls, 1, "the below-limit insights request reaches its handler");
  return Number(headers.get("X-SS-Quota-Remaining"));
}

const payload: PerformanceInsightsPayload = {
  scope: "course",
  selectionLabel: "CHEM 101",
  language: "en",
  trend: [
    { label: "Midterm", date: "2026-03-01", percent: 88, delta: null },
    { label: "Problem set", date: "2026-03-20", percent: 82, delta: -6 },
  ],
  gpaSeries: [],
  courses: [{ label: "CHEM 101", term: "Winter 2026", percent: 82, target: 87, neededForTarget: 91 }],
};

async function invokeInsights(
  tier: Tier,
  ipSuffix: number,
  generateInsights: (input: PerformanceInsightsPayload) => Promise<string[]> = async () => [
    "Your cumulative grade declined six points across the two dated assessments.",
    "Focus on the next weighted assessment to close the five-point gap to your target.",
  ],
) {
  const request = requestForInsights(tier, ipSuffix);
  const plannerRemaining = await charge(request);
  request.body = payload;
  let status = 200;
  let body: any = null;
  const headers = new Map<string, string>();
  const response = {
    set: (name: string, value: string) => { headers.set(name, value); return response; },
    status: (value: number) => { status = value; return response; },
    json: (value: unknown) => { body = value; return response; },
  } as any;
  await handleCourseInsightsRequest(request, response, generateInsights);
  return { status, body, headers, plannerRemaining };
}

async function assertDedicatedServerCap(tier: "plus" | "pro", ipSuffix: number) {
  const limit = SERVER_QUOTAS[tier].performanceInsights;
  assert.ok(SERVER_QUOTAS[tier].planner > limit, `${tier} has shared planner room beyond its dedicated cap`);
  for (let used = 0; used < limit; used += 1) {
    const result = await invokeInsights(tier, ipSuffix);
    assert.equal(result.status, 200, `${tier} performance insight ${used + 1} of ${limit} succeeds`);
  }
  const blocked = await invokeInsights(tier, ipSuffix);
  assert.equal(blocked.status, 429, `${tier} is blocked after ${limit} performance insights`);
  assert.deepEqual(
    { error: blocked.body?.error, quota: blocked.body?.quota, tier: blocked.body?.tier, limit: blocked.body?.limit },
    { error: "quota_exceeded", quota: "performanceInsights", tier, limit },
    `${tier} receives the dedicated quota response while planner capacity remains`,
  );
}

await assertDedicatedServerCap("plus", 118);
await assertDedicatedServerCap("pro", 119);

// A failed generation refunds both reservations. The next successful call sees
// the same planner remaining value, and all five Plus dedicated units remain.
const failed = await invokeInsights("plus", 120, async () => { throw new Error("forced_model_failure"); });
assert.equal(failed.status, 502, "a failed insights generation returns a retryable server error");
assert.equal(failed.body.error, "performance_insights_failed", "the failed route reports the performance error code");
let firstAfterFailure: Awaited<ReturnType<typeof invokeInsights>> | null = null;
for (let used = 0; used < SERVER_QUOTAS.plus.performanceInsights; used += 1) {
  const result = await invokeInsights("plus", 120);
  firstAfterFailure ||= result;
  assert.equal(result.status, 200, `refunded Plus dedicated unit remains available (${used + 1}/5)`);
}
assert.equal(firstAfterFailure?.plannerRemaining, failed.plannerRemaining, "a failed generation refunds the shared planner bucket");
assert.equal((await invokeInsights("plus", 120)).status, 429, "the refunded dedicated unit allows exactly five later successes");

// Free's planner unit is refunded by the earlier studyTools gate, and its zero
// dedicated allowance is never consulted.
let freeGeneratorCalls = 0;
const freeAttempt = await invokeInsights("free", 121, async () => { freeGeneratorCalls += 1; return ["unused", "unused"]; });
assert.equal(freeAttempt.status, 403, "Free is rejected by studyTools before the dedicated bucket");
assert.equal(freeAttempt.body.error, "upgrade_required", "Free receives the feature gate response, not a dedicated quota response");
assert.equal(freeGeneratorCalls, 0, "Free never reaches insight generation");
const secondFreeAttempt = await invokeInsights("free", 121, async () => { freeGeneratorCalls += 1; return ["unused", "unused"]; });
assert.equal(secondFreeAttempt.plannerRemaining, freeAttempt.plannerRemaining, "Free's early feature rejection refunds the middleware planner unit");

console.log("performance analytics self-test passed");
process.exit(0);
