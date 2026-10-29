import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => storage.clear(),
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");
const {
  ACCENT_META,
  THEME_CATALOG,
  THEME_FALLBACK_PRICES,
  THEME_PRODUCT_IDS,
  PURCHASEABLE_THEMES,
  activeDynamicThemes,
  accentUnlocked,
  themeUpgradeTier,
  themeContrastRatio,
  themeCssVariables,
  themeIsActiveOnDate,
  themeForProductIdentifier,
} = await import("../src/lib/tiers");
const { storeEntitlementFromCustomerInfo } = await import("../src/lib/billing");
const { flagEmojiForRegion, COUNTRY_THEME_REGIONS } = await import("../src/lib/region");
const { themeIconDataUrl } = await import("../src/lib/themeIcon");
const { featuredThemesForShop, filterThemeShopThemes } = await import("../src/lib/themeShop");
const { WHATS_NEW_ITEMS, cofounderThemeWhatsNewItem, dailyThemeWhatsNewItem, seasonForDate, selectFeaturedTheme, shouldShowWhatsNewToday, whatsNewDayKey, whatsNewItemsSince, whatsNewPreviewEnabled } = await import("../src/lib/whatsNew");

assert.equal(accentUnlocked("default", "free"), true, "Aurora remains free");
assert.equal(accentUnlocked("ocean", "free"), false, "a paid theme starts locked for Free");
assert.equal(accentUnlocked("ocean", "free", ["ocean"]), true, "an owned theme unlocks without a subscription");
assert.equal(accentUnlocked("ocean", "free", [THEME_PRODUCT_IDS.ocean]), true, "product ids are accepted in restored ownership lists");
assert.equal(accentUnlocked("ocean", "plus"), true, "Plus unlocks evergreen themes");
assert.equal(accentUnlocked("halloween", "plus"), false, "Plus does not unlock seasonal or event themes");
assert.equal(accentUnlocked("halloween", "pro"), true, "Pro unlocks seasonal and event themes");
assert.equal(accentUnlocked("halloween", "free", [THEME_PRODUCT_IDS.halloween]), true, "a premium event theme can be permanently purchased");
assert.equal(accentUnlocked("cofounder", "pro"), false, "a subscription never impersonates the contributor reward");
assert.equal(accentUnlocked("cofounder", "free", ["cofounder"]), true, "the contributor reward works on the Free tier too");
assert.equal(themeUpgradeTier("ocean", "free"), "plus", "Free members are offered Plus for Plus-included themes");
assert.equal(themeUpgradeTier("halloween", "free"), "pro", "Free members are offered Pro for Pro-included themes");
assert.equal(themeUpgradeTier("ocean", "plus"), null, "Plus members are not upsold for Plus-included themes");
assert.equal(themeUpgradeTier("halloween", "plus"), "pro", "Plus members are offered Pro for Pro-included themes");
assert.equal(themeUpgradeTier("halloween", "pro"), null, "Pro members are not shown a theme upgrade prompt");
assert.equal(themeUpgradeTier("cofounder", "free"), null, "the contributor reward cannot be bought through a subscription prompt");
assert.equal(themeForProductIdentifier(THEME_PRODUCT_IDS.lagoon), "lagoon", "theme products map back to their accent");
assert.equal(themeForProductIdentifier("fasti_theme_missing"), null, "unknown products never unlock a theme");
for (const [theme, product] of Object.entries(THEME_PRODUCT_IDS)) {
  assert.match(product, /^fasti_theme_[a-z][a-z0-9_]*$/, `${theme} has a Google Play-safe store product id`);
  assert.equal(product, product.toLowerCase(), `${theme} product id stays lowercase across Apple and Google Play`);
  assert.match(THEME_FALLBACK_PRICES[theme as keyof typeof THEME_FALLBACK_PRICES], /^CA\$\d+\.\d{2}$/, `${theme} has a fallback price`);
  assert.ok(ACCENT_META[theme as keyof typeof ACCENT_META], `${theme} has visual metadata`);
}
assert.equal(Object.keys(THEME_CATALOG).length, 62, "the catalog contains the evergreen, seasonal, and country themes");
assert.equal(PURCHASEABLE_THEMES.length, 60, "only Aurora and the contributor reward are excluded from one-time products");
const themeShopSource = readFileSync(new URL("../src/components/ThemeShopSheet.tsx", import.meta.url), "utf8");
const themePreviewSource = readFileSync(new URL("../src/components/ThemePreviewSheet.tsx", import.meta.url), "utf8");
const uiSource = readFileSync(new URL("../src/components/ui.tsx", import.meta.url), "utf8");
const themeVisualsSource = readFileSync(new URL("../src/components/ThemeVisuals.tsx", import.meta.url), "utf8");
const settingsThemeSource = readFileSync(new URL("../src/screens/SettingsScreen.tsx", import.meta.url), "utf8");
const billingSource = readFileSync(new URL("../src/lib/billing.ts", import.meta.url), "utf8");
const paywallSource = readFileSync(new URL("../src/components/Paywall.tsx", import.meta.url), "utf8");
const appSource = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
assert.match(themeShopSource, /Switch to \{shopUpgradeLabel\} — themes included/, "the theme shop labels its Plus or Pro upgrade accurately");
assert.match(themeShopSource, /Every theme is included with Pro/, "the theme shop offers the full collection through Pro");
assert.match(themeShopSource, /Game Plan, 300 Planner asks, 200 imports, live traffic, and Exam mode/, "the Pro context names the extra value before an upgrade");
assert.match(themePreviewSource, /Evergreen themes, cloud sync, calendar sync, more Planner asks and imports, grade tracking, and study tools/, "individual evergreen previews still explain the relevant Plus alternative");
assert.doesNotMatch(themeShopSource, /THEME_FALLBACK_PRICES/, "the live theme shop never presents a reference price as a store price");
assert.match(themePreviewSource, /Switch to \{requiredUpgradeLabel\} — this theme is included/, "a locked theme preview names the exact subscription that includes it");
assert.match(settingsThemeSource, /onUpgradeToTier=\{openThemeUpgrade\}/, "both theme surfaces route the exact tier choice to the themed paywall context");
assert.doesNotMatch(settingsThemeSource, /openThemeProUpgrade/, "theme upgrades are never hard-coded to Pro");
assert.doesNotMatch(paywallSource, /Sign in in Settings before checkout/, "the paywall does not show the redundant sign-in notice");
assert.match(settingsThemeSource, /purchaseTheme\(theme, \{ appUserID, pricingRegion \}\)/, "theme checkout carries the initiating Firebase UID and preview region into billing");
assert.match(settingsThemeSource, /const previewThemeRequiresAccount = false/, "theme purchases can start without a Fasti account");
assert.doesNotMatch(settingsThemeSource, /mode === "revenuecat" && !appUserID/, "guest theme checkout is not blocked by account sign-in");
assert.match(settingsThemeSource, /window\.dispatchEvent\(new Event\("fasti-anonymous-purchase-completed"\)\)/, "successful guest theme purchases notify the recovery flow");
assert.match(themePreviewSource, /canPurchase[\s\S]*?`Buy \$\{meta\.label\}/, "signed-out native theme checkout keeps the original Buy label on its one primary action");
assert.match(themePreviewSource, /checkoutStep[\s\S]*?"buy"[\s\S]*?"sign-in"[\s\S]*?"providers"/, "the one checkout control advances from Buy to sign-in to provider choice");
assert.match(themePreviewSource, /key="theme-auth-providers"[\s\S]*?grid-cols-2[\s\S]*?>\s*Apple[\s\S]*?>\s*Google/, "iOS offers Apple and Google as equal choices inside the checkout control footprint");
assert.match(themePreviewSource, /onClick=\{handlePrimaryAction\}/, "the theme purchase stays in one primary checkout control through Buy and sign-in");
assert.match(uiSource, /dragHandleOnly/, "scrollable sheets can reserve dismissal for the grab handle");
assert.match(themeShopSource, /dragHandleOnly/, "the theme shop keeps vertical swipes in its scroll container");
assert.match(themeShopSource, /theme-shop-grid/, "the full catalog uses a paint-contained shop grid");
assert.match(themeShopSource, /theme-shop-card/, "individual shop cards can be skipped while off-screen");
assert.match(themePreviewSource, /dragHandleOnly/, "the theme preview keeps vertical swipes in its scroll container");
assert.doesNotMatch(themePreviewSource, /scrollIntoView\(\{/, "preview page buttons never scroll the sheet's vertical ancestor");
assert.match(themePreviewSource, /theme-preview-sticky-actions/, "preview purchase controls remain reachable while content scrolls");
assert.match(themePreviewSource, /isAndroid[\s\S]*previewMotionEnabled/, "Android disables decorative preview motion");
assert.match(themeVisualsSource, /loading=\{size === "lg" \? "eager" : "lazy"\}/, "theme artwork avoids eager decoding across the shop catalog");
assert.match(settingsThemeSource, /const signInForThemePurchase = async/, "theme checkout owns an inline authentication flow");
assert.match(settingsThemeSource, /hydrateSignedInAccount\(user\)/, "inline theme authentication hydrates the account before purchase");
assert.match(settingsThemeSource, /await buyTheme\(selectedTheme, user\.uid\)/, "the native purchase sheet opens immediately after inline sign-in");
assert.match(settingsThemeSource, /appleSignInAvailable=\{APPLE_SIGN_IN_AVAILABLE\}/, "iOS exposes both supported sign-in choices in the inline checkout control");
assert.match(settingsThemeSource, /onSignIn=\{\(provider\)[\s\S]*?signInForThemePurchase\(provider\)/, "either inline sign-in provider continues through the same purchase flow");
assert.doesNotMatch(settingsThemeSource, /signInForThemePurchase\("google"\)/, "Android guest checkout does not interrupt purchase with a sign-in redirect");
const recoveryPromptSource = readFileSync(new URL("../src/components/PurchaseRecoveryPrompt.tsx", import.meta.url), "utf8");
assert.match(recoveryPromptSource, /addEventListener\("fasti-anonymous-purchase-completed", onPurchase\)/, "the recovery prompt rechecks ownership after a guest purchase");
assert.doesNotMatch(settingsThemeSource, /pendingThemePurchase/, "theme checkout no longer relies on a redirect-era pending purchase effect");
assert.match(paywallSource, /purchaseTier\(picked as "plus" \| "pro", interval\)/, "subscription checkout can proceed without a Fasti account sign-in");
assert.match(paywallSource, /restorePurchases\(\)/, "restore purchases can proceed without a Fasti account sign-in");
assert.match(billingSource, /if \(customerID && isAnonymousAppUserID\(customerID\)\) return \{ ok: true, appUserID: customerID \};/, "native guest checkout uses the verified RevenueCat anonymous customer");
assert.match(billingSource, /const confirmed = await requireNativePurchaseIdentity\(Purchases, identity\.appUserID\);/, "native restore rechecks identity after the store sheet returns");
assert.match(billingSource, /const customerInfo = await readCustomerInfo\(Purchases, true\);/, "native restore applies the refreshed verified customer entitlement");
assert.match(billingSource, /const confirmedIdentity = await requireNativePurchaseIdentity\(Purchases, identity\.appUserID\);/, "native checkout rechecks identity after the store sheet returns");
assert.doesNotMatch(billingSource, /\[\.\.\.purchasedThemes, theme\]/, "a theme is never granted locally until RevenueCat reports it for the verified account");
assert.match(appSource, /syncAccountBillingIdentity\(currentUser\)/, "CustomerInfo callbacks are reconciled through the active Fasti account instead of applied directly");
assert.ok(Object.values(ACCENT_META).every((meta) => meta.backdrop), "every theme has an explicit backdrop identity");
assert.equal(THEME_CATALOG.canadaDay.backdrop, "flag-wind", "Canada Day uses a wind-responsive flag backdrop");
assert.equal(THEME_CATALOG.canadaDay.flagRegion, "CA", "Canada Day carries its country identity");
assert.equal(flagEmojiForRegion("CA"), "🇨🇦", "country themes can render a Canadian flag mark");
assert.equal(flagEmojiForRegion("ZZ"), "🇿🇿", "unknown ISO regions still receive a stable flag mark");
assert.ok(COUNTRY_THEME_REGIONS.every((region) => flagEmojiForRegion(region)), "every launch country has a renderable flag");
assert.equal(themeIconDataUrl("default"), "/app-icon.png", "the default browser mark uses the canonical app icon");
assert.match(themeIconDataUrl("canadaDay"), /^\/theme-icons\/FastiThemeIcon_canadaDay\.png$/, "themed browser marks use generated full-tile artwork");
assert.notEqual(themeIconDataUrl("canadaDay"), themeIconDataUrl("sunset"), "each selected theme has distinct icon artwork");
assert.match(themeVisualsSource, /themeIconDataUrl\(theme\)/, "launch and preview marks render the matching full-tile theme artwork");
assert.doesNotMatch(themeVisualsSource, /theme-brand-glyph/, "themes never replace the Fasti mark with a generated letter or glyph");
assert.match(themePreviewSource, /<ThemeBrandMark theme=\{theme\} size="sm" \/>/, "theme shop cards show the matching full-tile theme artwork");
const generatedThemeIcons = readdirSync(new URL("../ios/App/App/Assets.xcassets", import.meta.url)).filter((name) => /^FastiThemeIcon_.+\.appiconset$/.test(name));
assert.equal(generatedThemeIcons.length, Object.keys(THEME_CATALOG).length - 1, "every non-default theme has a bundled iOS alternate icon");
const generatedWebThemeIcons = readdirSync(new URL("../public/theme-icons", import.meta.url)).filter((name) => /^FastiThemeIcon_.+\.png$/.test(name));
assert.equal(generatedWebThemeIcons.length, Object.keys(THEME_CATALOG).length - 1, "every non-default theme has matching web artwork");
const androidManifest = readFileSync(new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");
assert.equal(androidManifest.match(/<activity-alias/g)?.length, Object.keys(THEME_CATALOG).length, "Android exposes exactly one launcher alias for every catalog theme");
assert.equal(androidManifest.match(/android:enabled="true"/g)?.length, 1, "only the default Android launcher alias starts enabled");
const nativeIconSource = readFileSync(new URL("../src/lib/nativeThemeIcon.ts", import.meta.url), "utf8");
assert.match(nativeIconSource, /registerPlugin<ThemeIconBridgePlugin>\("ThemeIconBridge"\)/, "theme selection reaches the native launcher bridge");
const iconGeneratorSource = readFileSync(new URL("./generate-theme-icons.ts", import.meta.url), "utf8");
assert.match(iconGeneratorSource, /branding\/icon-source\.png/, "native theme icons are always derived from the canonical Fasti artwork");
assert.match(iconGeneratorSource, /canonicalMark/, "theme icons retain the canonical Fasti mark while replacing its original tile");
assert.match(iconGeneratorSource, /removeAlpha\(\)/, "iOS alternates are generated without an alpha channel");
assert.equal(THEME_CATALOG.halloween.kind, "holiday", "holiday themes carry their release kind");
assert.equal(THEME_CATALOG.backToSchool.kind, "event", "event themes carry their release kind");
assert.equal(THEME_CATALOG.halloween.includedTier, "pro", "holiday themes are Pro-included");
assert.equal(THEME_CATALOG.ocean.includedTier, "plus", "evergreen themes are Plus-included");
assert.equal(themeIsActiveOnDate("canadaDay", new Date(2026, 6, 1), "CA"), true, "regional holiday rules activate in the matching region");
assert.equal(themeIsActiveOnDate("canadaDay", new Date(2026, 6, 1), "US"), false, "regional holiday rules stay inactive elsewhere");
assert.ok(activeDynamicThemes({ date: new Date(2026, 9, 31), region: "US" }).includes("halloween"), "dynamic holiday themes are discoverable");
const sunsetVariables = themeCssVariables("sunset");
assert.equal(sunsetVariables["--accent"], "#ff7a45", "decorative surfaces keep the selected theme's primary color");
assert.equal(sunsetVariables["--accent-2"], "#ff4d8d", "decorative surfaces keep the selected theme's secondary color");
for (const theme of Object.keys(THEME_CATALOG) as Array<keyof typeof THEME_CATALOG>) {
  const variables = themeCssVariables(theme);
  assert.ok(themeContrastRatio(variables["--accent-control"], "#ffffff") >= 4.5, `${theme} primary controls keep white labels readable`);
  assert.ok(themeContrastRatio(variables["--accent-2-control"], "#ffffff") >= 4.5, `${theme} secondary controls keep white labels readable`);
  for (const background of ["#eef0f6", "#ffffff"]) {
    assert.ok(themeContrastRatio(variables["--accent-readable-light"], background) >= 4.5, `${theme} accent text is readable in light mode`);
  }
  for (const background of ["#0a0a0f", "#121219"]) {
    assert.ok(themeContrastRatio(variables["--accent-readable-dark"], background) >= 4.5, `${theme} accent text is readable in dark mode`);
  }
}
const themeCssSource = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
const rootThemeBlock = themeCssSource.match(/:root\s*\{([\s\S]*?)\}/)?.[1] ?? "";
const rootThemeVariable = (name: string) => rootThemeBlock.match(new RegExp(`${name}:\\s*(#[\\da-f]{6})`, "i"))?.[1] ?? "";
assert.ok(themeContrastRatio(rootThemeVariable("--accent-control"), "#ffffff") >= 4.5, "the pre-mount primary control fallback keeps white labels readable");
assert.ok(themeContrastRatio(rootThemeVariable("--accent-2-control"), "#ffffff") >= 4.5, "the pre-mount secondary control fallback keeps white labels readable");
assert.ok(themeContrastRatio(rootThemeVariable("--accent-readable-light"), "#eef0f6") >= 4.5, "the pre-mount light-mode accent fallback is readable");
assert.ok(themeContrastRatio(rootThemeVariable("--accent-readable-dark"), "#121219") >= 4.5, "the pre-mount dark-mode accent fallback is readable");

const restored = storeEntitlementFromCustomerInfo({
  entitlements: { active: {} },
  allPurchasedProductIdentifiers: [THEME_PRODUCT_IDS.ocean, THEME_PRODUCT_IDS.ocean, "unknown_product"],
});
assert.equal(restored.tier, "free", "a theme purchase does not silently grant a subscription tier");
assert.deepEqual(restored.ownedThemes, ["ocean"], "theme restores are deduplicated");
assert.equal(restored.transientEmpty, false, "a readable non-subscription customer record is not treated as a transient empty read");

useStore.getState().reset();
useStore.getState().applyStoreEntitlement({ tier: "free", ownedThemes: ["ocean"] });
assert.deepEqual(useStore.getState().ownedThemes, ["ocean"], "store entitlement applies a permanent theme unlock");
assert.equal(useStore.getState().accent, "default", "restoring a theme never changes the selected accent unexpectedly");
useStore.getState().reset();
useStore.getState().setAccent("ocean");
assert.equal(useStore.getState().accent, "default", "a locked theme cannot be applied through the store action");
useStore.getState().setOwnedThemes(["ocean"]);
useStore.getState().setAccent("ocean");
assert.equal(useStore.getState().accent, "ocean", "an owned theme can be applied through the store action");
useStore.getState().setOwnedThemes([]);
assert.equal(useStore.getState().accent, "default", "revoking a theme falls back from the selected accent");
useStore.getState().setOwnedThemes(["cofounder"]);
useStore.getState().setAccent("cofounder");
assert.equal(useStore.getState().accent, "cofounder", "the Founding Contributor theme is selectable after its account reward arrives");
useStore.getState().applyStoreEntitlement({ tier: "free", ownedThemes: [], identityReset: true });
assert.deepEqual(useStore.getState().ownedThemes, [], "account reset removes the previous account's theme ownership");
assert.equal(useStore.getState().accent, "default", "account reset falls back from a theme no longer owned");

// A client may never manufacture the reward from a date or an email. The
// verified server lookup always carries the Firebase uid with the entitlement.
useStore.getState().setCofounderThemeReward(Date.parse("2026-08-22T00:00:00.000Z"));
assert.equal(useStore.getState().ownedThemes.includes("cofounder"), false, "a co-founder reward without a verified account uid is ignored");

// Receipt refreshes happen independently from feedback entitlement refreshes on
// mobile. A legitimate contributor reward must survive that background update,
// then disappear immediately if the account signs out.
useStore.getState().setCofounderThemeReward(Date.parse("2026-08-22T00:00:00.000Z"), "cofounder-test-account");
useStore.getState().setAccent("cofounder");
useStore.getState().applyStoreEntitlement({ tier: "free", ownedThemes: ["ocean"] });
assert.deepEqual(useStore.getState().ownedThemes.sort(), ["cofounder", "ocean"], "a billing refresh cannot erase a verified contributor reward");
assert.equal(useStore.getState().accent, "cofounder", "the selected contributor theme survives a billing refresh");
useStore.getState().setCofounderThemeReward(null);
assert.deepEqual(useStore.getState().ownedThemes, ["ocean"], "sign-out or a failed verified lookup removes only the account-earned theme");
assert.equal(useStore.getState().accent, "default", "removing the contributor entitlement falls back to a safe default accent");

const date = new Date(2026, 7, 21, 23, 59, 59);
assert.equal(whatsNewDayKey(date), "2026-08-21", "once-daily key uses the user's local calendar day");
assert.equal(whatsNewDayKey(new Date(2026, 7, 22)), "2026-08-22", "a new local day gets a new discovery slot");
assert.equal(whatsNewPreviewEnabled({ DEV: true, PROD: false }), true, "local development can preview What's New once per app session");
assert.equal(whatsNewPreviewEnabled({ DEV: false, PROD: true }), false, "production builds always disable the every-launch preview");
assert.equal(whatsNewPreviewEnabled({ DEV: false, PROD: false }), false, "a Capacitor localhost origin cannot impersonate development mode");
assert.equal(shouldShowWhatsNewToday({ preview: false, shownThisSession: false, lastShownDate: "2026-08-21", today: "2026-08-21" }), false, "production never shows the card twice on the same local day");
assert.equal(shouldShowWhatsNewToday({ preview: false, shownThisSession: false, lastShownDate: "2026-08-21", today: "2026-08-22" }), true, "production allows the card again on the next local day");
assert.equal(shouldShowWhatsNewToday({ preview: true, shownThisSession: true, lastShownDate: null, today: "2026-08-21" }), false, "development preview cannot reopen repeatedly during one session");
useStore.getState().setWhatsNewEnabled(false);
assert.equal(useStore.getState().whatsNewEnabled, false, "users can disable future What's New cards without clearing account data");
useStore.getState().setWhatsNewEnabled(true);
assert.equal(useStore.getState().whatsNewEnabled, true, "the discovery preference can be restored later");
useStore.getState().markWhatsNewShown("2026-08-21");
assert.equal(useStore.getState().whatsNewLastShownDate, "2026-08-21", "the discovery card records the local day it was shown");
assert.equal(whatsNewItemsSince(WHATS_NEW_ITEMS, Date.parse("2026-08-20T12:00:00.000Z")).length, 1, "only releases after the previous app open remain");
assert.equal(whatsNewItemsSince(WHATS_NEW_ITEMS, Date.parse("2026-08-22T00:00:00.000Z")).length, 0, "an up-to-date user sees no stale releases");
assert.equal(WHATS_NEW_ITEMS.length, 3, "the daily card stays concise");
assert.ok(WHATS_NEW_ITEMS.every((item) => item.destination.tab), "every card item has a destination");
assert.ok(WHATS_NEW_ITEMS.some((item) => item.kind === "theme"), "the daily card promotes themes");
assert.ok(WHATS_NEW_ITEMS.some((item) => item.kind === "deal"), "the daily card supports offers");
for (const item of WHATS_NEW_ITEMS) {
  if (item.destination.tab === "settings") assert.ok(item.destination.settingsSection, `${item.id} has a Settings destination`);
  else assert.equal(item.destination.settingsSection, undefined, `${item.id} does not carry a stale Settings target`);
}
const themeNews = WHATS_NEW_ITEMS.find((item) => item.kind === "theme");
assert.equal(themeNews?.destination.settingsSection, "appearance", "theme discovery opens Appearance");
assert.equal(themeNews?.destination.settingsFocus, "themes", "theme discovery focuses the Themes drawer");
assert.ok(themeNews?.visualTheme, "theme discovery includes a compact visual preview");
assert.equal(seasonForDate(new Date(2026, 0, 15)), "winter", "January uses the northern winter theme family");
assert.equal(seasonForDate(new Date(2026, 0, 15), "AU"), "summer", "southern-hemisphere regions use their local season");
const rainyPick = selectFeaturedTheme({ date: new Date(2026, 9, 1), weather: { icon: "rain", tempMaxC: 20, tempMinC: 14, precipProb: 80 }, exclude: ["ocean"] });
assert.notEqual(rainyPick.theme, "ocean", "a daily theme avoids an individually owned theme when another paid option exists");
assert.equal(rainyPick.reason, "weather", "available weather refines the daily recommendation");
const dailyTheme = dailyThemeWhatsNewItem({ date: new Date(2026, 7, 22), region: "CA", weather: null });
assert.equal(dailyTheme.kind, "theme", "a theme item is always available for the daily card");
assert.equal(dailyTheme.isDailyTheme, true, "the featured theme is marked separately from release updates");
assert.equal(dailyTheme.destination.settingsFocus, "themes", "the daily theme opens the theme drawer directly");
assert.equal(dailyTheme.destination.settingsTheme, dailyTheme.visualTheme, "the daily theme destination carries the exact preview theme");
assert.ok(dailyTheme.visualTheme && dailyTheme.visualTheme !== "default" && dailyTheme.visualTheme !== "cofounder", "daily picks are premium or individually purchasable themes");
const cofounderNews = cofounderThemeWhatsNewItem(Date.parse("2026-08-22T00:00:00.000Z"));
assert.equal(cofounderNews.destination.settingsSection, "appearance", "the contributor announcement leads directly to the unlocked theme");
assert.equal(cofounderNews.destination.settingsFocus, "themes", "the contributor announcement opens the Themes drawer");
assert.equal(cofounderNews.destination.settingsTheme, "cofounder", "the contributor announcement opens its exact earned theme");
assert.match(cofounderNews.title, /Founding Contributor/, "the account-specific news clearly explains the reward");

const featuredShopThemes = featuredThemesForShop({
  date: new Date(2026, 6, 1),
  region: "CA",
  requestedTheme: "sunset",
  currentTheme: "cofounder",
  limit: 6,
});
assert.equal(featuredShopThemes.length, 6, "Settings keeps a compact six-theme featured shelf");
assert.equal(featuredShopThemes[0], "sunset", "an exact What's New destination is pinned first");
assert.ok(featuredShopThemes.includes("canadaDay"), "active regional drops join the featured shelf");
assert.ok(featuredShopThemes.includes("cofounder"), "the current theme remains discoverable in the featured shelf");
assert.deepEqual(
  filterThemeShopThemes({ featuredThemes: featuredShopThemes, filter: "holiday", query: "canada" }),
  ["canadaDay"],
  "theme shop search and category filters compose predictably",
);
assert.ok(
  filterThemeShopThemes({ featuredThemes: featuredShopThemes, filter: "available", availableThemes: ["default", "sunset"] }).every((theme) => ["default", "sunset"].includes(theme)),
  "the Available filter never advertises a locked result as owned",
);

console.log("theme-and-whats-new self-test passed");
process.exit(0);
