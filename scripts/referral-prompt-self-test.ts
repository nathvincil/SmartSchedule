import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  REFERRAL_PROMPT_GAP_MS,
  REFERRAL_PROMPT_HISTORY_WINDOW_MS,
  REFERRAL_PROMPT_MAX_PER_YEAR,
  REFERRAL_PROMPT_MIN_INSTALL_AGE_MS,
  chooseGrowthPrompt,
  referralPromptSnapshot,
} from "../src/lib/referralPrompt";
import {
  claimAutomaticGrowthPrompt,
  resetAutomaticGrowthPromptForTest,
  REVIEW_PROMPT_MIN_INSTALL_AGE_MS,
  REVIEW_PROMPT_MIN_SESSIONS,
  reviewPromptSnapshotForState,
} from "../src/lib/review";
import { eligibleTrialDaysForPaywall } from "../src/lib/billing";
import { claimReferralExpiryPaywall, referralPromoExpiry } from "../src/lib/referralExpiry";

const now = Date.UTC(2026, 7, 1, 12);
const mature = {
  installAt: now - REFERRAL_PROMPT_MIN_INSTALL_AGE_MS,
  sessions: 5,
  positiveOutcomes: 2,
  promptHistory: [],
};

assert.equal(referralPromptSnapshot({ ...mature, installAt: now }, now).eligible, false, "first launch is never eligible");
assert.equal(referralPromptSnapshot({ ...mature, sessions: 4 }, now).eligible, false, "prompt waits for mature repeat use");
assert.equal(referralPromptSnapshot({ ...mature, positiveOutcomes: 1 }, now).eligible, false, "prompt waits for real success moments");
assert.equal(referralPromptSnapshot(mature, now).eligible, true, "mature repeat use after real successes is eligible");

const reviewReady = {
  installAt: now - REVIEW_PROMPT_MIN_INSTALL_AGE_MS,
  sessions: REVIEW_PROMPT_MIN_SESSIONS,
  positiveOutcomes: 2,
  promptHistory: [],
};
assert.equal(reviewPromptSnapshotForState({ ...reviewReady, installAt: now - 2 * 24 * 60 * 60 * 1000 }, now).eligible, false, "store review waits at least three days after install");
assert.equal(reviewPromptSnapshotForState({ ...reviewReady, sessions: REVIEW_PROMPT_MIN_SESSIONS - 1 }, now).eligible, false, "store review waits for three sessions");
assert.equal(reviewPromptSnapshotForState({ ...reviewReady, positiveOutcomes: 1 }, now).eligible, false, "store review requires two successful value moments");
assert.equal(reviewPromptSnapshotForState(reviewReady, now).eligible, true, "three-day, three-session users with two successes can be asked");
assert.equal(reviewPromptSnapshotForState({ ...reviewReady, promptHistory: [now - 60 * 24 * 60 * 60 * 1000] }, now).eligible, false, "store review keeps the four-month spacing guard");
assert.equal(reviewPromptSnapshotForState({ ...reviewReady, promptHistory: [now - 365 * 24 * 60 * 60 * 1000 + 1, now - 200 * 24 * 60 * 60 * 1000, now - 10 * 24 * 60 * 60 * 1000] }, now).eligible, false, "store review never exceeds three attempts in the rolling year");

const lastPrompt = now - REFERRAL_PROMPT_GAP_MS + 1;
assert.equal(referralPromptSnapshot({ ...mature, promptHistory: [lastPrompt] }, now).eligible, false, "14-day gap blocks an early repeat");
assert.equal(referralPromptSnapshot({ ...mature, promptHistory: [now - REFERRAL_PROMPT_GAP_MS] }, now).eligible, true, "prompt can become eligible at the 14-day boundary");
assert.equal(referralPromptSnapshot({
  ...mature,
  promptHistory: Array.from({ length: REFERRAL_PROMPT_MAX_PER_YEAR }, (_, index) => now - REFERRAL_PROMPT_HISTORY_WINDOW_MS + 1 + index),
}, now).eligible, false, "rolling-year attempt cap is enforced");

const eligible = { eligible: true, lastPromptAt: 0, promptsThisYear: 0 };
const recentlyShown = { eligible: true, lastPromptAt: now - 20_000, promptsThisYear: 1 };
assert.equal(chooseGrowthPrompt(eligible, recentlyShown, "healthy_week"), "referral", "the less recently shown eligible system wins");
assert.equal(chooseGrowthPrompt(recentlyShown, eligible, "healthy_week"), "review", "review wins when referral was shown more recently");
assert.equal(chooseGrowthPrompt(eligible, { ...eligible, eligible: false }, "healthy_week"), "referral", "one eligible system can proceed alone");

resetAutomaticGrowthPromptForTest();
assert.equal(claimAutomaticGrowthPrompt("review"), true, "first automatic ask claims the session");
assert.equal(claimAutomaticGrowthPrompt("referral"), false, "referral cannot stack after review in the same session");
assert.equal(chooseGrowthPrompt(eligible, eligible, "import_accepted", "review"), null, "coordinator returns no second prompt in a claimed session");
resetAutomaticGrowthPromptForTest();
assert.equal(claimAutomaticGrowthPrompt("referral"), true, "referral can claim a fresh session");
assert.equal(claimAutomaticGrowthPrompt("review"), false, "review cannot stack after referral in the same session");

const [importScreen, peopleScreen, chatScreen, homeScreen] = await Promise.all([
  readFile(new URL("../src/screens/ImportScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/screens/PeopleScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/components/ChatScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/screens/HomeScreen.tsx", import.meta.url), "utf8"),
]);
assert.match(importScreen, /maybeShowReferralPrompt\("import_accepted"\)/, "successful import uses the coordinated prompt");
assert.doesNotMatch(importScreen, /maybeRequestReviewAfterPositiveOutcome\("import_accepted"\)/, "import never calls both asks");
assert.match(peopleScreen, /maybeShowReferralPrompt\("share_accepted"\)/, "accepted shared plan uses the coordinated prompt");
assert.match(chatScreen, /maybeShowReferralPrompt\("proposal_accepted"\)/, "accepted proposal uses the coordinated prompt");
assert.match(homeScreen, /weekHealth\.label !== "Healthy week"[\s\S]*?maybeShowReferralPrompt\("healthy_week"\)/, "healthy weekly review uses the coordinated prompt");

const expiredAt = now - 1;
assert.equal(referralPromoExpiry({ until: now + 1, kind: "referral" }, now), null, "active referral promo does not trigger a paywall");
assert.equal(referralPromoExpiry({ until: expiredAt, kind: "review" }, now), null, "non-referral promo expiry does not trigger the referral paywall");
const expiry = referralPromoExpiry({ until: expiredAt, kind: "referral" }, now);
assert.deepEqual(expiry, { expiryId: `referral:${expiredAt}`, expiredAt }, "referral expiry creates one stable event id");
const expiryStorage = new Map<string, string>();
const storage = {
  getItem: (key: string) => expiryStorage.get(key) ?? null,
  setItem: (key: string, value: string) => { expiryStorage.set(key, value); },
};
assert.equal(claimReferralExpiryPaywall(expiry!.expiryId, storage), true, "first handling of an expiry opens the paywall");
assert.equal(claimReferralExpiryPaywall(expiry!.expiryId, storage), false, "the same expiry cannot open twice");
assert.equal(claimReferralExpiryPaywall("referral:next", storage), true, "a later distinct expiry can open once");
assert.equal(claimReferralExpiryPaywall(expiry!.expiryId, storage), false, "an older handled expiry remains blocked after a newer one");
assert.equal(eligibleTrialDaysForPaywall("android", "monthly", 7), 7, "actual seven-day Play eligibility is shown");
assert.equal(eligibleTrialDaysForPaywall("android", "monthly", null), null, "Android configuration alone never promises an ineligible trial after referral expiry");
assert.equal(eligibleTrialDaysForPaywall("ios", "monthly", 7), 7, "an actual iOS introductory offer is respected");
assert.equal(eligibleTrialDaysForPaywall("ios", "monthly", null), null, "iOS without an introductory offer shows no trial promise");

const [storeSource, appSource, paywallSource] = await Promise.all([
  readFile(new URL("../src/lib/store.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/components/Paywall.tsx", import.meta.url), "utf8"),
]);
assert.match(storeSource, /referralExpiry = referralPromoExpiry\(s\.promo, now\)/, "store expiry transition emits only from reconcileBilling");
assert.match(appSource, /openAppPaywall\("referral_expired", "monthly"\)/, "expiry preselects the monthly Plus offer");
assert.match(appSource, /source=\{paywallSource\}/, "expiry source reaches Paywall analytics");
assert.match(paywallSource, /source === "referral_expired" \? eligibleTrialDaysForPaywall : trialDaysForPaywall/, "post-expiry trial copy requires actual platform eligibility");

console.log("referral prompt self-test passed");
