import assert from "node:assert/strict";
import { onboardingResultState, ONBOARDING_FLOW_VERSION, ONBOARDING_PAYWALL_VERSION } from "../src/lib/onboardingFlow";
import { getOnboardingBillingInterval, getOnboardingPaywallRecommendation } from "../src/lib/onboardingPaywall";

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
assert.equal(getOnboardingBillingInterval({ role: "student", areas: ["school"] }), "monthly");
assert.equal(getOnboardingBillingInterval({ role: "studentJob", areas: ["work"] }), "monthly");
assert.equal(getOnboardingBillingInterval({ role: "general", areas: ["school"] }), "monthly");
assert.equal(getOnboardingBillingInterval({ role: "professional", areas: ["work"] }), "yearly");
assert.equal(getOnboardingBillingInterval({ role: "general", areas: ["personal"] }), "yearly");
assert.ok(ONBOARDING_FLOW_VERSION && ONBOARDING_PAYWALL_VERSION);

console.log("onboarding flow self-test passed (result gating, neutral personalization, and version contracts)");
