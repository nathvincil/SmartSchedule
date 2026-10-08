#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFile(path.join(root, relative), "utf8");

const appleButton = await read("src/components/AppleSignInButton.tsx");
assert.match(appleButton, /apple-sign-in\/\$\{locale\}\.png/, "Apple sign-in must use Apple-generated artwork");
assert.match(appleButton, /aria-label=\{label\}/, "Apple sign-in must keep an accessible label");
assert.doesNotMatch(appleButton, /max-w-\[375px\]/, "Button width must be owned by its provider stack so Apple and Google stay equal");

for (const relative of [
  "src/screens/Onboarding.tsx",
  "src/components/AccountSyncSettings.tsx",
  "src/screens/PeopleScreen.tsx",
]) {
  const source = await read(relative);
  assert.match(source, /AppleSignInButton/, `${relative} must use the shared Apple sign-in control`);
  assert.match(source, /mx-auto w-full max-w-\[375px\] space-y-2/, `${relative} must keep Apple and Google controls the same width on larger screens`);
}

const settings = await read("src/screens/SettingsScreen.tsx");
assert.match(settings, /<AccountSyncSettings\s*\/>/, "Settings must expose the shared account sign-in controls");

const onboarding = await read("src/screens/Onboarding.tsx");
assert.match(onboarding, /setAuthOpen\(false\);\s*setAuthSuccessNotice/, "A successful first sign-in must close the authentication sheet");
assert.match(onboarding, /setStep\(\(current\) => current === STEP\.welcome \? STEP\.import : current\)/, "A first sign-in must advance directly to import instead of trapping the user in auth");
assert.match(onboarding, /appleAvailable=\{Capacitor\.getPlatform\(\) !== "android"\}/, "Apple sign-in must not be offered by the Android onboarding flow");

for (const locale of ["en_US", "es_ES", "fr_FR", "de_DE", "pt_PT"]) {
  const png = await readFile(path.join(root, "public", "apple-sign-in", `${locale}.png`));
  assert.ok(png.length > 4_000, `${locale} Apple button artwork is unexpectedly small`);
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${locale} Apple artwork is not a PNG`);
}

const paywall = await read("src/components/Paywall.tsx");
assert.match(paywall, /scheduleSubscriptionReviewPrompt\(\);/, "a successful native store subscription/trial should enter the existing guarded review flow");
assert.match(paywall, /function scheduleSubscriptionReviewPrompt[\s\S]*?isNativePlatform\(\)[\s\S]*?maybeRequestReviewAfterPositiveOutcome\("subscription_started"\)/, "subscription rating prompt must be native-only and use the frequency/eligibility-guarded review system");
const billedAmountIndex = paywall.indexOf('fullPriceFor(key, "yearly")');
const equivalentIndex = paywall.indexOf('t("paywall.monthlyEquivalent"');
assert.ok(billedAmountIndex >= 0, "Yearly card must display the full billed amount");
assert.ok(equivalentIndex > billedAmountIndex, "Monthly equivalent must be subordinate to the billed yearly amount");
assert.match(paywall, /fullPriceFor\(key, "yearly"\)[\s\S]*?paywall\.perYear/, "Yearly billed amount must be labeled per year");
assert.match(paywall, /paywall\.monthlyEquivalent[\s\S]*?cardPriceFor\(key\)/, "Monthly equivalent must be explicitly labeled");

const translations = await read("src/lib/i18n.ts");
assert.equal((translations.match(/"paywall\.monthlyEquivalent"/g) || []).length, 5, "Monthly-equivalent copy must be localized in every supported language");

console.log("app-review UI self-test passed");
