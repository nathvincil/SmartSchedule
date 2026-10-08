import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { onboardingResultState, ONBOARDING_FLOW_VERSION, ONBOARDING_PAYWALL_VERSION } from "../src/lib/onboardingFlow";
import { getOnboardingBillingInterval, getOnboardingPaywallRecommendation, getPaywallComparisonAudience } from "../src/lib/onboardingPaywall";

assert.equal(onboardingResultState({ step: "questions", hasJob: true, jobStatus: "ready", resultCount: 2, selectedCount: 2, showExample: false }), "questions");
assert.equal(onboardingResultState({ step: "ready", hasJob: true, jobStatus: "uploading", resultCount: 0, selectedCount: 0, showExample: false }), "processing");
assert.equal(onboardingResultState({ step: "ready", hasJob: true, jobStatus: "error", resultCount: 0, selectedCount: 0, showExample: false }), "error");
assert.equal(onboardingResultState({ step: "ready", hasJob: true, jobStatus: "ready", resultCount: 0, selectedCount: 0, showExample: false }), "empty");
assert.equal(onboardingResultState({ step: "ready", hasJob: true, jobStatus: "ready", resultCount: 2, selectedCount: 0, showExample: false }), "unselected");
assert.equal(onboardingResultState({ step: "ready", hasJob: true, jobStatus: "ready", resultCount: 2, selectedCount: 2, showExample: false }), "preview");
assert.equal(onboardingResultState({ step: "ready", hasJob: false, resultCount: 0, selectedCount: 0, showExample: true }), "skipped");

assert.equal(getOnboardingPaywallRecommendation({ role: "general", areas: ["personal", "work"], challenge: "balance", importChoice: "other" }).context, "import", "neutral defaults must not sell money forecasting");
assert.equal(getOnboardingPaywallRecommendation({ role: "professional", areas: ["work"], challenge: "time", importChoice: "other" }).context, "moneyForecast");
assert.equal(getOnboardingPaywallRecommendation({ role: "general", areas: ["personal"], challenge: "money", importChoice: "other" }).context, "moneyForecast");
assert.equal(getOnboardingPaywallRecommendation({ role: "general", areas: ["school"], challenge: "classes", importChoice: "syllabus" }).context, "syllabusAi");
assert.equal(getPaywallComparisonAudience("student", ["school"], "classes"), "student");
assert.equal(getPaywallComparisonAudience("professional", ["work"], "time"), "work");
assert.equal(getPaywallComparisonAudience("freelancer", ["project"], "deadlines"), "project");
assert.equal(getPaywallComparisonAudience("parent", ["family"], "balance"), "family");
assert.equal(getPaywallComparisonAudience("general", ["personal", "work"], "balance"), "general", "neutral default areas should not force a work-specific comparison");
assert.equal(getOnboardingBillingInterval({ role: "student", areas: ["school"], challenge: "classes", importChoice: "syllabus" }), "monthly");
assert.equal(getOnboardingBillingInterval({ role: "studentJob", areas: ["work"], challenge: "balance", importChoice: "schedule" }), "monthly");
assert.equal(getOnboardingBillingInterval({ role: "general", areas: ["school"], challenge: "balance", importChoice: "schedule" }), "monthly");
assert.equal(getOnboardingBillingInterval({ role: "general", areas: ["project"], challenge: "deadlines", importChoice: "other" }), "quarterly", "users with clear Pro intent see the no-trial quarterly alternative first");
assert.equal(getOnboardingBillingInterval({ role: "general", areas: ["personal"], challenge: "balance", importChoice: "other" }), "yearly");
assert.ok(ONBOARDING_FLOW_VERSION && ONBOARDING_PAYWALL_VERSION);

const onboardingSource = await readFile(new URL("../src/screens/Onboarding.tsx", import.meta.url), "utf8");
assert.match(onboardingSource, /if \(!TIERS\[currentTier\]\.limits\.calendarSync\)[\s\S]{0,240}setCalendarPaywallOpen\(true\)/, "calendar sync opens the upgrade offer when the active tier lacks access");
assert.match(onboardingSource, /if \(jb\.accepted\) return true;/, "calendar sync accepts an already accepted onboarding import idempotently");
assert.match(onboardingSource, /enableFullCalendarSync\("onboarding"\)/, "onboarding calendar button enables the native full-sync path");
assert.match(onboardingSource, /onSuccess=\{continueCalendarSetupAfterPurchase\}/, "successful purchase returns to onboarding calendar setup");

console.log("onboarding flow self-test passed (result gating, neutral personalization, and version contracts)");
