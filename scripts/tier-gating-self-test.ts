import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANGS, translate } from "../src/lib/i18n";
import { TIERS, activeEventCount, tierAllowsImportKind, tierCanAddEvents, type Tier } from "../src/lib/tiers";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "0";
process.env.ALLOW_IN_MEMORY_QUOTA_FALLBACK = "1";
process.env.SERVER_TIER_OVERRIDE_KEY = "wp16-tier-test-key";

const {
  AI_ROUTE_PATHS,
  SERVER_QUOTAS,
  plannerAssistantTierAccess,
  quotaBucket,
  serverQuotaGuard,
  serverAllowsFreeStudyPreview,
  serverTierFeatureGuard,
} = await import("../server.ts");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative: string) => readFileSync(path.join(root, relative), "utf8");

// Syllabus mode is Plus+, while ordinary schedule mode remains available on Free.
assert.equal(tierAllowsImportKind("free", "schedule"), true, "Free keeps ordinary schedule imports");
assert.equal(tierAllowsImportKind("free", "syllabus"), false, "Free cannot start syllabus-mode extraction");
assert.equal(tierAllowsImportKind("plus", "syllabus"), true, "Plus can start syllabus-mode extraction");
assert.equal(tierAllowsImportKind("pro", "syllabus"), true, "Pro can start syllabus-mode extraction");
const importScreenSource = source("src/screens/ImportScreen.tsx");
assert.match(importScreenSource, /tierAllowsImportKind\(tier, nextKind\)/, "ImportScreen routes its locked syllabus option through the shared tier policy");
const appSource = source("src/App.tsx");
const appSyllabusGuard = appSource.indexOf("tierAllowsImportKind(importTier, input.kind)");
const appExtractionCall = appSource.indexOf("startExtractJobFromFile(input.file");
assert.ok(appSyllabusGuard >= 0 && appSyllabusGuard < appExtractionCall, "App rechecks syllabus access before setting extraction mode");

// Classification consumes the same planner bucket as other explicit course AI.
assert.ok(AI_ROUTE_PATHS.includes("/api/course/classify"), "course classification stays in the guarded AI route list");
assert.equal(quotaBucket("/api/course/classify"), "planner", "course classification is planner-quota metered");
for (const tier of ["free", "plus", "pro"] as Tier[]) {
  assert.ok(SERVER_QUOTAS[tier].planner >= 3, `${tier} keeps an ordinary course-classification allowance`);
}

async function guardedRemaining(pathname: string, tier: Tier): Promise<number> {
  const headers = new Map<string, string>();
  let nextCalls = 0;
  let responseStatus = 200;
  const request = {
    originalUrl: pathname,
    path: pathname,
    method: "POST",
    body: {},
    ip: `198.51.100.${tier === "free" ? 10 : tier === "plus" ? 11 : 12}`,
    get: (name: string) => {
      const key = name.toLowerCase();
      if (key === "x-ss-entitlement-key") return "wp16-tier-test-key";
      if (key === "x-ss-entitlement-tier") return tier;
      return undefined;
    },
  } as any;
  const response = {
    locals: {},
    set: (name: string, value: string) => { headers.set(name, value); return response; },
    status: (value: number) => { responseStatus = value; return response; },
    json: (_value: unknown) => response,
  } as any;
  await serverQuotaGuard(request, response, () => { nextCalls += 1; });
  assert.equal(responseStatus, 200, `${tier} classification request passes below quota`);
  assert.equal(nextCalls, 1, `${tier} classification request reaches its handler once`);
  return Number(headers.get("X-SS-Quota-Remaining"));
}

for (const tier of ["free", "plus", "pro"] as Tier[]) {
  assert.equal(
    await guardedRemaining("/api/course/classify", tier),
    SERVER_QUOTAS[tier].planner - 1,
    `${tier} classification consumes one tier-specific planner unit`,
  );
}

// A client claim never grants calendar or app mutation authority by itself.
assert.deepEqual(
  plannerAssistantTierAccess("free", { allowEdits: true, allowAppChanges: true }),
  { allowEdits: false, allowAppChanges: false },
  "Free cannot claim AI calendar or app edits",
);
assert.deepEqual(
  plannerAssistantTierAccess("plus", { allowEdits: true, allowAppChanges: true }),
  { allowEdits: true, allowAppChanges: false },
  "Plus can claim calendar edits but not Pro app edits",
);
assert.deepEqual(
  plannerAssistantTierAccess("pro", { allowEdits: true, allowAppChanges: true }),
  { allowEdits: true, allowAppChanges: true },
  "Pro can enable both trusted mutation modes",
);

async function featureGate(
  tier: Tier,
  feature: "aiEdits" | "gamePlan" | "studyTools" | "syllabusAi",
  bucket: "planner" | "uploads" = "planner",
) {
  let status = 200;
  let body: any = null;
  const request = {
    ssQuota: { key: `feature-${tier}-${feature}`, bucket, month: "2026-08", tier, limit: SERVER_QUOTAS[tier][bucket] },
  } as any;
  const response = {
    status: (value: number) => { status = value; return response; },
    json: (value: unknown) => { body = value; return response; },
  } as any;
  const allowed = await serverTierFeatureGuard(request, response, feature);
  return { allowed, status, body };
}

assert.deepEqual(await featureGate("free", "aiEdits"), {
  allowed: false, status: 403, body: { ok: false, error: "upgrade_required", tier: "plus" },
}, "Free check-in/calendar editing is rejected server-side even when the client claims allowEdits");
assert.equal((await featureGate("plus", "aiEdits")).allowed, true, "Plus passes the server aiEdits/check-in gate");
assert.deepEqual(await featureGate("plus", "gamePlan"), {
  allowed: false, status: 403, body: { ok: false, error: "upgrade_required", tier: "pro" },
}, "Plus is rejected by the server Game Plan gate");
assert.equal((await featureGate("pro", "gamePlan")).allowed, true, "Pro passes the server Game Plan gate");

assert.deepEqual(await featureGate("free", "syllabusAi", "uploads"), {
  allowed: false, status: 403, body: { ok: false, error: "upgrade_required", tier: "plus" },
}, "Free syllabus extraction is rejected server-side even when the API is called directly");
assert.equal((await featureGate("plus", "syllabusAi", "uploads")).allowed, true, "Plus passes the server syllabus gate");
assert.equal((await featureGate("pro", "syllabusAi", "uploads")).allowed, true, "Pro passes the server syllabus gate");

const serverSource = source("server.ts");
assert.match(serverSource, /app\.post\("\/api\/gameplan"[\s\S]*?serverTierFeatureGuard\(req, res, "gamePlan"\)/, "the Game Plan handler uses the tested server gate");
assert.match(serverSource, /app\.post\("\/api\/checkin"[\s\S]*?serverTierFeatureGuard\(req, res, "aiEdits"\)/, "the check-in handler uses the tested server gate");
assert.match(serverSource, /app\.post\("\/api\/syllabus"[\s\S]*?serverTierFeatureGuard\(req, res, "syllabusAi"\)/, "the dedicated syllabus handler uses the tested server gate");
assert.match(serverSource, /app\.post\("\/api\/extract"[\s\S]*?mode === "syllabus"[\s\S]*?serverTierFeatureGuard\(req, res, "syllabusAi"\)/, "the synchronous extraction handler gates syllabus mode");
assert.match(serverSource, /app\.post\("\/api\/extract\/jobs"[\s\S]*?mode === "syllabus"[\s\S]*?serverTierFeatureGuard\(req, res, "syllabusAi"\)/, "the durable extraction handler gates syllabus mode");

// The new studyTools boundary gates both the client generation path and direct API use.
assert.equal(TIERS.free.limits.studyTools, false, "Free does not include AI study tools");
assert.equal(TIERS.plus.limits.studyTools, true, "Plus includes AI study tools");
assert.equal(TIERS.pro.limits.studyTools, true, "Pro includes AI study tools");
assert.equal(TIERS.free.limits.examMode, false, "Free sees exam mode but cannot start it");
assert.equal(TIERS.plus.limits.examMode, false, "Plus keeps exam mode as a Pro study feature");
assert.equal(TIERS.pro.limits.examMode, true, "Pro includes timed exam mode");
assert.equal(TIERS.pro.perks.includes("perk.examMode"), true, "Pro advertises the localized exam-mode perk");
assert.deepEqual(await featureGate("free", "studyTools"), {
  allowed: false, status: 403, body: { ok: false, error: "upgrade_required", tier: "plus" },
}, "Free flashcard generation is rejected server-side");
assert.equal(serverAllowsFreeStudyPreview("free", true, 3), true, "Free may request exactly the bounded three-card preview");
assert.equal(serverAllowsFreeStudyPreview("free", true, 4), false, "Free cannot enlarge the preview deck");
assert.equal(serverAllowsFreeStudyPreview("plus", true, 3), false, "a client preview flag cannot downgrade or bypass the trusted tier gate");
assert.equal(serverAllowsFreeStudyPreview("free", false, 3), false, "Free cannot bypass studyTools without an explicit sample request");
const courseHubSource = source("src/screens/CourseHubScreen.tsx");
const studyGate = courseHubSource.indexOf("if (!studyTools)");
const flashcardJobStart = courseHubSource.indexOf("startFlashcardGeneration(selectedCourse.id");
assert.ok(studyGate >= 0 && studyGate < flashcardJobStart, "Course Hub blocks Free before starting the background flashcard generation job");
for (const tier of ["plus", "pro"] as const) {
  assert.ok(TIERS[tier].perks.includes("perk.studyTools"), `${tier} advertises the localized study-tools perk`);
}
for (const lang of LANGS) {
  assert.notEqual(translate(lang, "perk.studyTools"), "perk.studyTools", `${lang} has a study-tools translation`);
}

// Client meters and server enforcement share the current starter-credit / 60 / 200 upload policy.
for (const tier of ["free", "plus", "pro"] as Tier[]) {
  assert.equal(TIERS[tier].limits.uploadsPerMonth, SERVER_QUOTAS[tier].uploads, `${tier} upload quota matches client/server`);
  assert.equal(TIERS[tier].limits.aiAsksPerMonth, SERVER_QUOTAS[tier].planner, `${tier} planner quota matches client/server`);
}
assert.equal(TIERS.free.limits.uploadsPerMonth, -1, "Free uses the durable starter-credit upload ledger");
assert.equal(TIERS.plus.limits.uploadsPerMonth, 60, "Plus includes 60 imports per month");
assert.equal(TIERS.pro.limits.uploadsPerMonth, 200, "Pro includes 200 imports per month");

async function freeUploadAttempt() {
  const headers = new Map<string, string>();
  let nextCalls = 0;
  let status = 200;
  let body: any = null;
  const request = {
    originalUrl: "/api/extract",
    path: "/api/extract",
    method: "POST",
    body: {},
    ip: "198.51.100.40",
    get: (name: string) => {
      const key = name.toLowerCase();
      if (key === "x-ss-entitlement-key") return "wp16-tier-test-key";
      if (key === "x-ss-entitlement-tier") return "free";
      return undefined;
    },
  } as any;
  const response = {
    locals: {},
    set: (name: string, value: string) => { headers.set(name, value); return response; },
    status: (value: number) => { status = value; return response; },
    json: (value: unknown) => { body = value; return response; },
  } as any;
  await serverQuotaGuard(request, response, () => { nextCalls += 1; });
  return { status, body, nextCalls, remaining: headers.get("X-SS-Quota-Remaining") };
}

assert.deepEqual(await freeUploadAttempt(), { status: 200, body: null, nextCalls: 1, remaining: "1" }, "Free can start its first starter-credit schedule import");
assert.deepEqual(await freeUploadAttempt(), { status: 200, body: null, nextCalls: 1, remaining: "0" }, "Free can start its second starter-credit schedule import");
assert.deepEqual(await freeUploadAttempt(), {
  status: 429,
  body: { error: "quota_exceeded", quota: "uploads", tier: "free", limit: -1, message: "Free upload credits used. Buy 2 more uploads or upgrade for more." },
  nextCalls: 0,
  remaining: undefined,
}, "The server blocks Free after its two starter credits are used");

for (const lang of LANGS) {
  const importPaywall = translate(lang, "paywall.ctx.import.body");
  assert.match(importPaywall, /2/, `${lang} import paywall states the Free starter allowance`);
  assert.match(importPaywall, /60/, `${lang} import paywall states the Plus limit`);
}
const landingSource = source("web/index.html");
assert.match(landingSource, /2 starter schedule imports/, "public pricing states the Free starter allowance");
assert.match(landingSource, /AI syllabus import is available with Plus or Pro/, "public SEO schema states syllabus availability");

const sixtyFreeEvents = Array.from({ length: 60 }, () => ({}));
assert.equal(activeEventCount([...sixtyFreeEvents, { cancelled: true }]), 60, "cancelled events do not consume active-event capacity");
assert.equal(tierCanAddEvents("free", sixtyFreeEvents), false, "Free cannot add a 61st active event");
assert.equal(tierCanAddEvents("free", sixtyFreeEvents, 0), true, "Free can still add a non-active placeholder event");
assert.equal(tierCanAddEvents("plus", sixtyFreeEvents, 1000), true, "Plus remains unlimited for active events");

const { useStore } = await import("../src/lib/store");
const originalStore = useStore.getState();
useStore.setState({ tier: "free", events: sixtyFreeEvents.map((_, index) => ({ id: `event-${index}`, title: "Event", date: "2026-08-28", start: "09:00", end: "10:00" })) } as any);
assert.equal(
  useStore.getState().addEvent({ title: "blocked", date: "2026-08-28", start: "10:00", end: "11:00" } as any),
  null,
  "The shared store rejects a 61st Free event even when a caller bypasses screen-level guards",
);
useStore.getState().addEvents(
  [{ title: "first-import-overage", date: "2026-08-28", start: "11:00", end: "12:00" }] as any,
  { bypassActiveEventLimit: true },
);
assert.equal(activeEventCount(useStore.getState().events), 61, "The first two imports may intentionally exceed the Free active-event cap");
const overflowEvents = Array.from({ length: 65 }, (_, index) => ({ id: `overflow-${index}`, title: "Event", date: "2026-08-28", start: "09:00", end: "10:00" }));
useStore.setState({ tier: "pro", events: overflowEvents } as any);
useStore.getState().setTier("free");
assert.equal(activeEventCount(useStore.getState().events), overflowEvents.length, "Free downgrade keeps existing active events intact");
assert.equal(useStore.getState().events.filter((event) => event.cancelled).length, 0, "Free downgrade never rewrites existing events as cancelled");
useStore.setState(originalStore, true);

assert.equal("accents" in TIERS.free.limits, false, "dead TierLimits.accents was removed");
assert.equal("eventWeather" in TIERS.free.limits, false, "dead TierLimits.eventWeather was removed");

console.log("tier-gating self-test passed");
process.exit(0);
