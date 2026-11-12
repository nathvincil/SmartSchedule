import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const localStoreKit = JSON.parse(fs.readFileSync(path.join(repoRoot, "ios/App/Fasti.storekit"), "utf8"));
const quarterlyStoreKitProduct = localStoreKit.subscriptionGroups?.flatMap((group: any) => group.subscriptions ?? []).find((product: any) => product.productID === "fasti_pro_quarterly");
assert.equal(quarterlyStoreKitProduct?.recurringSubscriptionPeriod, "P3M", "local iOS StoreKit product renews every three months");
assert.equal(quarterlyStoreKitProduct?.introductoryOffer, undefined, "local iOS StoreKit quarterly product has no trial");

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");
const {
  googleTrialDaysFromOption,
  introPriceFromPackage,
  packageForRevenueCatProduct,
  pickSubscriptionPackage,
  productFromRevenueCatPackage,
  pickGoogleTrialOption,
  SUBSCRIPTION_PRODUCT_IDS,
  revenueCatAccountMatches,
  storeEntitlementFromCustomerInfo,
  trialDaysForPaywall,
} = await import("../src/lib/billing");
const {
  ACCOUNT_BILLING_RETRY_DELAYS_MS,
  higherAccountTier,
  shouldContinueAccountBillingRetry,
  shouldFailClosedForAccountBilling,
  shouldPreserveLocalEntitlementWhileIdentityPending,
  shouldRetryAccountBillingSync,
} = await import("../src/lib/accountBilling");
const {
  addPurchasedCreditLot,
  consumePurchasedCredit,
  normalizePurchasedCreditLots,
  refundPurchasedCreditLot,
  refundUntrackedPurchasedCredits,
  restorePurchasedCredit,
  transferPurchasedCreditLots,
} = await import("../src/lib/uploadCreditLedger");

const creditBalance = { purchasedRemaining: 0, purchasedLots: normalizePurchasedCreditLots([], 0) };
addPurchasedCreditLot(creditBalance, "pack-a", 2);
addPurchasedCreditLot(creditBalance, "pack-b", 2);
assert.equal(consumePurchasedCredit(creditBalance), "pack-a", "purchased credits are consumed against a specific pack");
assert.equal(refundPurchasedCreditLot(creditBalance, "pack-a", 2), 1, "refund removes only the unconsumed credit from its own pack");
assert.equal(creditBalance.purchasedRemaining, 2, "refunding one pack preserves the other pack's balance");
assert.equal(creditBalance.purchasedLots.find((lot) => lot.purchaseId === "pack-b")?.remaining, 2, "another pack remains fully refundable");
restorePurchasedCredit(creditBalance, "pack-a");
assert.equal(creditBalance.purchasedLots.find((lot) => lot.purchaseId === "pack-a")?.remaining, 1, "failed uploads restore credit to its originating pack");
assert.equal(refundPurchasedCreditLot(creditBalance, "pack-a", 2), 1, "a later refund claws back the restored credit too");
const fullyUsedPack = { purchasedRemaining: 0, purchasedLots: normalizePurchasedCreditLots([], 0) };
addPurchasedCreditLot(fullyUsedPack, "fully-used-pack", 2);
consumePurchasedCredit(fullyUsedPack);
consumePurchasedCredit(fullyUsedPack);
fullyUsedPack.purchasedRemaining = 2; // credits from a separate, older untracked pack
assert.equal(fullyUsedPack.purchasedLots.find((lot) => lot.purchaseId === "fully-used-pack")?.remaining, 0, "fully consumed packs retain a zero-balance refund marker");
assert.equal(refundPurchasedCreditLot(fullyUsedPack, "fully-used-pack", 2), 0, "a fully consumed pack has no credits left to claw back");
assert.equal(fullyUsedPack.purchasedRemaining, 2, "refund of a consumed pack cannot take credits from another pack");
creditBalance.purchasedRemaining += 2;
assert.equal(refundUntrackedPurchasedCredits(creditBalance, 2), 2, "legacy untracked credits can be refunded without touching tracked packs");
const destinationBalance = { purchasedRemaining: 0, purchasedLots: [] as { purchaseId: string; remaining: number }[] };
const guestRemainingBeforeTransfer = creditBalance.purchasedRemaining;
const guestLotsBeforeTransfer = structuredClone(creditBalance.purchasedLots);
assert.equal(transferPurchasedCreditLots(creditBalance, destinationBalance), guestRemainingBeforeTransfer, "account recovery transfers the aggregate purchased balance");
assert.deepEqual(destinationBalance.purchasedLots, guestLotsBeforeTransfer, "account recovery carries pack ownership for later refunds");
assert.equal(creditBalance.purchasedRemaining, 0, "claiming a guest balance clears the source balance");

assert.equal(revenueCatAccountMatches("firebase-user-A", "firebase-user-A"), true, "the exact Firebase UID is accepted as the RevenueCat account identity");
assert.equal(revenueCatAccountMatches("firebase-user-A", "firebase-user-B"), false, "another Fasti account can never satisfy the purchase identity check");
assert.equal(revenueCatAccountMatches("firebase-user-A", "$RCAnonymousID:legacy"), false, "anonymous RevenueCat IDs can never own a new Fasti purchase");
assert.equal(revenueCatAccountMatches("Firebase-User-A", "firebase-user-a"), false, "Firebase UIDs are compared case-sensitively");
assert.equal(revenueCatAccountMatches("", "firebase-user-A"), false, "a missing expected account fails closed");

function reset() {
  storage.clear();
  useStore.getState().reset();
}

reset();
const future = Date.now() + 7 * 86_400_000;
const futureIso = new Date(future).toISOString();

const googleFreeOption = (days: number, id = `fasti-plus-monthly:trial-${days}d`) => ({
  id,
  productId: "fasti_plus_monthly",
  tags: [`free-trial-${days}d`],
  isBasePlan: false,
  freePhase: {
    billingPeriod: { unit: "DAY", value: days, iso8601: `P${days}D` },
    billingCycleCount: 1,
    price: { amountMicros: 0, formatted: "$0.00", currencyCode: "CAD" },
  },
});
const googleBaseOption = {
  id: "fasti-plus-monthly",
  productId: "fasti_plus_monthly",
  tags: [],
  isBasePlan: true,
  freePhase: null,
};
const androidMonthlyPackage = {
  product: {
    identifier: "fasti_plus_monthly",
    subscriptionOptions: [googleBaseOption, googleFreeOption(14), googleFreeOption(7)],
    defaultOption: googleBaseOption,
    introPrice: null,
  },
};
const monthlyTrial = pickGoogleTrialOption(androidMonthlyPackage.product, "monthly");
assert.equal(monthlyTrial?.id, "fasti-plus-monthly:trial-7d", "Android monthly must select the exact seven-day Play offer");
assert.equal(googleTrialDaysFromOption(monthlyTrial), 7, "Android freePhase should resolve to seven trial days");
assert.equal(introPriceFromPackage(androidMonthlyPackage, "monthly")?.freeTrialDays, 7, "Android monthly pricing exposes the trial to the paywall");
assert.equal(SUBSCRIPTION_PRODUCT_IDS.pro.quarterly, "fasti_pro_quarterly", "quarterly uses its canonical Pro product id");
const quarterlyWithMisconfiguredTrial = {
  product: {
    identifier: "fasti_pro_quarterly",
    subscriptionOptions: [googleFreeOption(7, "fasti-pro-quarterly:trial-7d")],
    introPrice: { price: "Free", period: "P7D", periodUnit: "DAY", periodNumberOfUnits: 7, cycles: 1, freeTrialDays: 7 },
  },
};
assert.equal(pickGoogleTrialOption(quarterlyWithMisconfiguredTrial.product, "quarterly"), null, "quarterly never selects Google Play trial options");
assert.equal(introPriceFromPackage(quarterlyWithMisconfiguredTrial, "quarterly"), null, "quarterly suppresses trial metadata from any store");
assert.equal(trialDaysForPaywall("android", "quarterly", 14), null, "quarterly cannot claim a free trial even when metadata incorrectly contains one");

const androidYearlyPackage = {
  product: {
    identifier: "fasti_pro_yearly",
    subscriptionOptions: [{ ...googleFreeOption(14, "fasti-pro-yearly:trial-14d"), productId: "fasti_pro_yearly" }],
    defaultOption: null,
    introPrice: null,
  },
};
assert.equal(pickGoogleTrialOption(androidYearlyPackage.product, "yearly")?.id, "fasti-pro-yearly:trial-14d", "Android annual must select the exact fourteen-day Play offer");
assert.equal(introPriceFromPackage(androidYearlyPackage, "yearly")?.freeTrialDays, 14, "Android annual pricing exposes the trial to the paywall");

const returningSubscriberPackage = { product: { identifier: "fasti_plus_monthly", subscriptionOptions: [googleBaseOption], defaultOption: googleBaseOption, introPrice: null } };
assert.equal(pickGoogleTrialOption(returningSubscriberPackage.product, "monthly"), null, "returning subscribers without an eligible offer fall back to the base plan");
assert.equal(introPriceFromPackage(returningSubscriberPackage, "monthly"), null, "the paywall must not promise an unavailable trial");
assert.equal(trialDaysForPaywall("android", "monthly", null), 7, "Android paywalls explain the configured monthly trial even when this Play account is ineligible");
assert.equal(trialDaysForPaywall("android", "yearly", null), 14, "Android paywalls explain the configured annual trial even when this Play account is ineligible");
assert.equal(trialDaysForPaywall("android", "monthly", 10), 10, "an eligible offer returned by Play always wins over configured display copy");
assert.equal(trialDaysForPaywall("ios", "monthly", null), null, "other stores must not advertise an unavailable Android trial");

const webMonthlyProduct = {
  identifier: "fasti_plus_monthly",
  price: { formattedPrice: "CA$6.99" },
  freeTrialPhase: {
    period: { number: 7, unit: "DAY" },
    periodDuration: "P7D",
    price: { amountMicros: 0, formattedPrice: "Free" },
    cycleCount: 1,
  },
};
const webMonthlyPackage = { identifier: "web-plus-monthly", webBillingProduct: webMonthlyProduct };
const webThemePackage = {
  identifier: "web-theme-sunset",
  webBillingProduct: { identifier: "fasti_theme_sunset", price: { formattedPrice: "CA$5.99" } },
};
const webOfferings = {
  current: { identifier: "default", availablePackages: [webMonthlyPackage] },
  all: {
    default: { identifier: "default", availablePackages: [webMonthlyPackage] },
    themes: { identifier: "themes", availablePackages: [webThemePackage] },
  },
};
assert.equal(productFromRevenueCatPackage(webMonthlyPackage)?.identifier, "fasti_plus_monthly", "browser packages expose their RevenueCat Billing product through webBillingProduct");
assert.equal(introPriceFromPackage(webMonthlyPackage, "monthly")?.freeTrialDays, 7, "browser trial periods are rendered from RevenueCat Billing product data");
assert.equal(packageForRevenueCatProduct(webOfferings, "fasti_plus_monthly"), webMonthlyPackage, "web subscriptions exact-match the canonical product ID");
assert.equal(packageForRevenueCatProduct(webOfferings, "fasti_theme_sunset"), webThemePackage, "web theme products may live in a dedicated RevenueCat offering");

const canonicalPlanIds = [
  "fasti_pro_monthly", "fasti_pro_yearly", "fasti_pro_quarterly",
  "fasti_plus_monthly", "fasti_plus_yearly",
];
const canonicalPlanPackages = canonicalPlanIds.map((identifier) => ({
  identifier: `misleading-package-name-${identifier.includes("yearly") ? "monthly" : "yearly"}`,
  packageType: identifier.includes("yearly") ? "MONTHLY" : "ANNUAL",
  product: { identifier, priceString: `price-for-${identifier}` },
}));
const deliberatelyMisnamedOfferings = { current: { availablePackages: canonicalPlanPackages }, all: {} };
for (const [tier, interval, identifier] of [
  ["pro", "monthly", "fasti_pro_monthly"],
  ["pro", "yearly", "fasti_pro_yearly"],
  ["pro", "quarterly", "fasti_pro_quarterly"],
  ["plus", "monthly", "fasti_plus_monthly"],
  ["plus", "yearly", "fasti_plus_yearly"],
] as const) {
  assert.equal(
    pickSubscriptionPackage(deliberatelyMisnamedOfferings, tier, interval)?.product.identifier,
    identifier,
    `${tier}/${interval} resolves only to its own canonical SKU despite misleading package names/types`,
  );
}
assert.equal(
  pickSubscriptionPackage({ current: { availablePackages: canonicalPlanPackages.filter((pkg) => pkg.product.identifier !== "fasti_pro_yearly") }, all: {} }, "pro", "yearly"),
  null,
  "missing annual SKU fails closed instead of falling back to another Pro plan",
);
assert.equal(pickSubscriptionPackage(deliberatelyMisnamedOfferings, "plus", "quarterly"), null, "Plus cannot resolve a Pro-only quarterly product");

assert.equal(shouldFailClosedForAccountBilling("revenuecat", "synced"), false, "confirmed RevenueCat identity can read account entitlements");
assert.equal(shouldFailClosedForAccountBilling("revenuecat", "failed"), false, "native RevenueCat identity failure must not destructively downgrade local store access");
assert.equal(shouldFailClosedForAccountBilling("revenuecat", "unavailable"), false, "native RevenueCat unavailable must leave local store access intact while it retries");
assert.equal(shouldFailClosedForAccountBilling("simulated", "unavailable"), false, "simulated billing should not lock local dev");
assert.equal(shouldPreserveLocalEntitlementWhileIdentityPending("revenuecat", "failed"), true, "RevenueCat identity failure keeps local entitlement while the store retries");
assert.equal(shouldPreserveLocalEntitlementWhileIdentityPending("revenuecat", "unavailable"), true, "RevenueCat unavailable keeps local entitlement while the store retries");
assert.equal(shouldPreserveLocalEntitlementWhileIdentityPending("revenuecat", "synced"), false, "confirmed identity should read the real account entitlement");
assert.deepEqual([...ACCOUNT_BILLING_RETRY_DELAYS_MS], [1000, 3000, 8000], "account entitlement recovery uses a short, bounded RevenueCat retry schedule");
assert.equal(shouldContinueAccountBillingRetry("account-a", "account-a"), true, "billing recovery may continue for the active account");
assert.equal(shouldContinueAccountBillingRetry("account-a", "account-b"), false, "billing recovery stops after an account switch");
assert.equal(shouldContinueAccountBillingRetry("account-a", null), false, "billing recovery stops after sign-out");
assert.equal(higherAccountTier("plus", "pro"), "pro", "the strongest verified entitlement must win across account and store sources");
assert.equal(higherAccountTier("pro", "plus"), "pro", "a lower store tier must not replace a stronger account grant");
assert.equal(
  shouldRetryAccountBillingSync({ ok: false, mode: "revenuecat", identity: "unavailable", tier: "free" }),
  true,
  "a cold RevenueCat identity is retried instead of leaving a returning subscriber on the device tier",
);
assert.equal(
  shouldRetryAccountBillingSync({ ok: false, mode: "simulated", identity: "unavailable", tier: "free" }),
  false,
  "simulated local billing does not spin a RevenueCat retry loop",
);

reset();
useStore.getState().applyAccountEntitlement("pro");
assert.equal(useStore.getState().tier, "pro", "a backend-verified Pro account unlocks native features");
assert.equal(useStore.getState().subscription?.source, "account", "server access is tracked separately from a store purchase");
useStore.getState().applyStoreEntitlement({
  tier: "plus",
  productIdentifier: "fasti_plus_monthly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().tier, "pro", "a lower RevenueCat callback cannot downgrade a stronger account grant");
assert.equal(useStore.getState().subscription?.source, "account", "the stronger account grant remains the active source");

useStore.getState().applyAccountEntitlement("free");
assert.equal(useStore.getState().tier, "free", "a verified account revocation clears an account-only grant");
useStore.getState().applyStoreEntitlement({
  tier: "plus",
  productIdentifier: "fasti_plus_monthly",
  renewsAt: future,
  willRenew: true,
});
useStore.getState().applyAccountEntitlement("free");
assert.equal(useStore.getState().tier, "plus", "a free account response cannot revoke an independently valid store purchase");
assert.equal(useStore.getState().subscription?.source, "store");

reset();
useStore.getState().applyAccountEntitlement("pro");
useStore.getState().setAccent("sunset");
assert.equal(useStore.getState().accent, "sunset", "a paid user can keep an eligible selected theme");
useStore.getState().applyAccountEntitlement("free", { preserveThemeUntilStoreVerification: true });
assert.equal(useStore.getState().accent, "sunset", "the account-to-store handoff never flashes an eligible theme to default");
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_monthly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().accent, "sunset", "a confirmed native entitlement preserves the selected theme after reconciliation");

reset();
useStore.getState().applyAccountEntitlement("pro");
useStore.getState().setAccent("sunset");
useStore.getState().applyAccountEntitlement("free", { preserveThemeUntilStoreVerification: true });
useStore.getState().applyStoreEntitlement({ tier: "free", ownedThemes: [] });
assert.equal(useStore.getState().accent, "default", "a definitive store revocation still clears an ineligible theme");

reset();
useStore.getState().applyAccountEntitlement("plus");
useStore.getState().applyAccountEntitlement("free");
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_yearly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().tier, "pro", "an equal-or-stronger store entitlement takes over after account reconciliation");
assert.equal(useStore.getState().subscription?.source, "store");

const androidActiveProductOnly = storeEntitlementFromCustomerInfo({
  entitlements: { active: {} },
  activeSubscriptions: ["fasti_pro_monthly"],
  allExpirationDates: { fasti_pro_monthly: futureIso },
  subscriptionsByProductIdentifier: {
    fasti_pro_monthly: {
      productIdentifier: "fasti_pro_monthly",
      expiresDate: futureIso,
      isActive: true,
      willRenew: true,
    },
  },
});
assert.equal(androidActiveProductOnly.tier, "pro", "Android active Play subscriptions should resolve to Pro even if entitlements.active is empty");
assert.equal(androidActiveProductOnly.productIdentifier, "fasti_pro_monthly", "product fallback should preserve the Play product id");
assert.equal(androidActiveProductOnly.willRenew, true, "product fallback should preserve renewal status");
assert.ok((androidActiveProductOnly.renewsAt || 0) >= future - 1000, "product fallback should preserve expiry");

const webActiveProductOnly = storeEntitlementFromCustomerInfo({
  entitlements: { active: {} },
  activeSubscriptions: new Set(["fasti_plus_yearly"]),
});
assert.equal(webActiveProductOnly.tier, "plus", "RevenueCat Web CustomerInfo activeSubscriptions sets resolve the website plan tier");

const webThemeOwnership = storeEntitlementFromCustomerInfo({
  entitlements: { active: {} },
  activeSubscriptions: new Set(),
  nonSubscriptionTransactions: [{ productIdentifier: "fasti_theme_sunset" }],
});
assert.deepEqual(webThemeOwnership.ownedThemes, ["sunset"], "RevenueCat Web non-subscription transactions unlock permanent themes");

const androidExpiredProductOnly = storeEntitlementFromCustomerInfo({
  entitlements: { active: {} },
  subscriptionsByProductIdentifier: {
    fasti_pro_monthly: {
      productIdentifier: "fasti_pro_monthly",
      expiresDate: new Date(Date.now() - 86_400_000).toISOString(),
      isActive: false,
      willRenew: false,
    },
  },
});
assert.equal(androidExpiredProductOnly.tier, "free", "expired Play subscription records must not grant paid access");

useStore.getState().applyStoreEntitlement({
  tier: "plus",
  productIdentifier: "fasti_plus_monthly",
  renewsAt: future,
  willRenew: false,
});
assert.equal(useStore.getState().tier, "plus", "cancelled store subscription should keep paid access until period end");
assert.equal(useStore.getState().subscription?.status, "cancelled", "store willRenew=false should display as a cancellation");
assert.equal(useStore.getState().subscription?.source, "store");

useStore.getState().reconcileBilling();
assert.equal(useStore.getState().tier, "plus", "reconcile should not downgrade a cancelled store subscription before period end");

useStore.getState().applyStoreEntitlement({ tier: "free" });
assert.equal(useStore.getState().tier, "plus", "free store reads must not clear existing store access");
assert.equal(useStore.getState().subscription?.source, "store", "the store subscription snapshot is preserved");

// Sign-out / account switch: an identity reset MUST drop paid access immediately,
// bypassing the false-downgrade guard above.
useStore.getState().applyStoreEntitlement({ tier: "free", identityReset: true });
assert.equal(useStore.getState().tier, "free", "signing out (identity reset) must drop the account's paid access");
assert.equal(useStore.getState().subscription, null, "signing out must clear the local subscription snapshot");

// A transient empty read after sign-out must NOT do anything surprising (still free).
useStore.getState().applyStoreEntitlement({ tier: "free", transientEmpty: true });
assert.equal(useStore.getState().tier, "free", "transient empty read after sign-out stays free");

// Anonymous purchase made on the device (paid identity reset) is honored.
useStore.getState().applyStoreEntitlement({ tier: "pro", productIdentifier: "fasti_pro_monthly", renewsAt: future, willRenew: true, identityReset: true });
assert.equal(useStore.getState().tier, "pro", "an anonymous customer's own purchase still grants access after reset");

reset();
useStore.getState().applyStoreEntitlement({
  tier: "plus",
  productIdentifier: "fasti_plus_monthly",
  renewsAt: future,
  willRenew: true,
});
const plusStartedAt = useStore.getState().subscription?.startedAt;
assert.equal(useStore.getState().tier, "plus", "plus entitlement should set current plan to Plus");
assert.equal(useStore.getState().subscription?.interval, "monthly", "monthly product should keep the monthly interval");

useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_yearly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().tier, "pro", "upgrade should move the current plan to Pro");
assert.equal(useStore.getState().subscription?.tier, "pro", "store subscription should track the upgraded tier");
assert.equal(useStore.getState().subscription?.interval, "yearly", "yearly upgrade should update the billing interval");
assert.ok((useStore.getState().subscription?.startedAt || 0) >= (plusStartedAt || 0), "tier change should keep a valid active subscription snapshot");

useStore.getState().applyStoreEntitlement({
  tier: "plus",
  productIdentifier: "fasti_plus_yearly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().tier, "plus", "downgrade should move the current plan back to Plus once the store entitlement changes");
assert.equal(useStore.getState().subscription?.tier, "plus", "store subscription should track the downgraded tier");
assert.equal(useStore.getState().subscription?.interval, "yearly", "downgrade should preserve the active billing interval reported by the store");

// Regression: Apple may accept a Plus -> Pro purchase but keep reporting Plus until
// the App Store plan-change date. The confirmed purchase fallback must unlock Pro and
// the next lower-tier RevenueCat refresh must not immediately undo it.
reset();
useStore.getState().applyStoreEntitlement({
  tier: "plus",
  productIdentifier: "fasti_plus_monthly",
  renewsAt: future,
  willRenew: true,
});
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_monthly",
  renewsAt: future,
  willRenew: true,
  pendingStoreUpgrade: {
    fromTier: "plus",
    targetTier: "pro",
    productIdentifier: "fasti_pro_monthly",
    createdAt: Date.now(),
    until: future + 3 * 86_400_000,
  },
});
assert.equal(useStore.getState().tier, "pro", "confirmed pending Plus -> Pro upgrade should unlock Pro immediately");
assert.equal(useStore.getState().subscription?.pendingStoreUpgrade?.targetTier, "pro", "pending store upgrade marker is persisted");
useStore.getState().applyStoreEntitlement({
  tier: "plus",
  productIdentifier: "fasti_plus_monthly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().tier, "pro", "stale lower-tier store refresh must not undo a pending Pro upgrade");
assert.equal(useStore.getState().subscription?.tier, "pro", "subscription snapshot keeps the purchased Pro tier during the pending window");
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_monthly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().subscription?.pendingStoreUpgrade, undefined, "real Pro entitlement clears the pending marker");

// Regression: a stray/empty "free" entitlement read (customerInfo lag after purchase,
// or an RC entitlement not yet attached in the dashboard) must NOT revoke an ACTIVE,
// unexpired subscription — that was the "subscribed but limits don't update" bug.
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_monthly",
  renewsAt: future,
  willRenew: true,
});
assert.equal(useStore.getState().tier, "pro", "active store purchase grants the tier");
useStore.getState().applyStoreEntitlement({ tier: "free" });
assert.equal(useStore.getState().tier, "pro", "an empty 'free' read must not downgrade an active, unexpired subscription");
assert.equal(useStore.getState().subscription?.tier, "pro", "the active subscription is preserved through a transient free read");

// Even after the user turns off renewal, a free read can be stale/noisy while the
// store-owned paid-through period is still locally known.
useStore.getState().cancelSubscription();
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_monthly",
  renewsAt: future,
  willRenew: false,
});
useStore.getState().applyStoreEntitlement({ tier: "free" });
assert.equal(useStore.getState().tier, "pro", "free read must not clear a cancelled store subscription that is still locally known");
assert.equal(useStore.getState().subscription?.source, "store", "cancelled store snapshot survives a free read");

// Regression: a TRANSIENT empty read (no readable customerInfo — the RC listener fired
// on resume before sync finished) must never touch state, even for a cancelled sub. This
// is the "tester loses their plan after a few minutes/hours out of the app" bug.
reset();
useStore.getState().applyStoreEntitlement({ tier: "pro", productIdentifier: "fasti_pro_monthly", renewsAt: future, willRenew: true });
useStore.getState().applyStoreEntitlement({ tier: "free", transientEmpty: true });
assert.equal(useStore.getState().tier, "pro", "a transient empty read must not downgrade an active sub on resume");
useStore.getState().applyStoreEntitlement({ tier: "pro", productIdentifier: "fasti_pro_monthly", renewsAt: future, willRenew: false });
assert.equal(useStore.getState().subscription?.status, "cancelled", "sub is cancelled but in-period");
useStore.getState().applyStoreEntitlement({ tier: "free", transientEmpty: true });
assert.equal(useStore.getState().tier, "pro", "a transient empty read must not clear a cancelled-but-unexpired sub either");
assert.equal(useStore.getState().subscription?.status, "cancelled", "the cancelled sub survives a transient read");

// A stale local renewsAt must not revoke an actively renewing store plan while the
// app was suspended/offline. RevenueCat's next explicit entitlement is authoritative.
reset();
useStore.getState().applyStoreEntitlement({ tier: "plus", productIdentifier: "fasti_plus_monthly", renewsAt: future, willRenew: true });
useStore.setState((state) => ({ subscription: state.subscription ? { ...state.subscription, renewsAt: Date.now() - 1 } : null }));
useStore.getState().reconcileBilling();
assert.equal(useStore.getState().tier, "plus", "active store subscription survives a stale local renewal date");
useStore.getState().applyStoreEntitlement({ tier: "free" });
assert.equal(useStore.getState().tier, "plus", "an explicit store free read does not revoke a locally known store entitlement");

// Regression (the core "loses plan after minutes/hours" bug): a CANCELLED store sub
// (auto-renew off, or sandbox/Play-test willRenew=false) whose cached renewsAt has gone
// stale while suspended must NOT be revoked by reconcileBilling from the local clock.
// A free RevenueCat read is not authoritative enough to erase locally known store
// access; the next positive store entitlement may replace it.
reset();
useStore.getState().applyStoreEntitlement({ tier: "pro", productIdentifier: "fasti_pro_monthly", renewsAt: future, willRenew: false });
assert.equal(useStore.getState().subscription?.status, "cancelled", "willRenew=false marks the store sub cancelled");
useStore.setState((state) => ({ subscription: state.subscription ? { ...state.subscription, renewsAt: Date.now() - 1 } : null }));
useStore.getState().reconcileBilling();
assert.equal(useStore.getState().tier, "pro", "reconcile must NOT downgrade a cancelled STORE sub from a stale local renewsAt");
assert.ok(useStore.getState().subscription, "the store subscription record is preserved for the next RC read");
useStore.getState().applyStoreEntitlement({ tier: "free" });
assert.equal(useStore.getState().tier, "pro", "an explicit RC free read still cannot erase a locally known store plan");

// A cancelled SIMULATED sub (web/debug, not store-owned) DOES still expire at renewsAt —
// reconcile owns its lifecycle since there is no store to consult.
reset();
useStore.getState().subscribe("plus", "monthly");
useStore.getState().cancelSubscription();
useStore.setState((state) => ({ subscription: state.subscription ? { ...state.subscription, renewsAt: Date.now() - 1 } : null }));
useStore.getState().reconcileBilling();
assert.equal(useStore.getState().tier, "free", "reconcile still expires a cancelled non-store sub past its renewsAt");

// Lifecycle: upgrade → cancel keeps access until period end → re-subscribe reactivates.
reset();
useStore.getState().subscribe("plus", "monthly");
assert.equal(useStore.getState().tier, "plus", "subscribe activates the plan");
useStore.getState().subscribe("pro", "yearly");
assert.equal(useStore.getState().tier, "pro", "upgrading plus→pro is immediate");
useStore.getState().cancelSubscription("too pricey");
assert.equal(useStore.getState().tier, "pro", "cancelling keeps paid access until the period ends");
assert.equal(useStore.getState().subscription?.status, "cancelled", "cancel turns auto-renew off");
assert.equal(useStore.getState().subscription?.cancelReason, "too pricey");
useStore.getState().reconcileBilling();
assert.equal(useStore.getState().tier, "pro", "reconcile does not downgrade a cancelled sub before renewsAt");
useStore.getState().subscribe("pro", "yearly");
assert.equal(useStore.getState().subscription?.status, "active", "re-subscribing reactivates auto-renew");

// Regression: switching billing interval must never silently reactivate a cancelled
// subscription (that would re-arm auto-renewal with no new purchase).
useStore.getState().cancelSubscription();
assert.equal(useStore.getState().subscription?.status, "cancelled", "sub is cancelled before interval switch");
useStore.getState().changeInterval("monthly");
assert.equal(useStore.getState().subscription?.status, "cancelled", "changeInterval must not reactivate a cancelled subscription");
assert.equal(useStore.getState().subscription?.interval, "yearly", "changeInterval is a no-op on a cancelled sub (interval unchanged)");

console.log("billing self-test passed");

// Opaque Paddle price IDs must behave like their canonical Fasti products on
// checkout, restore, and one-time fulfillment without changing the SDK package.
const { canonicalBillingProductId, validWebBillingKey, PADDLE_SANDBOX_PUBLIC_KEY } = await import("../src/lib/billingProducts");
const { default: paddleCatalog } = await import("../src/lib/paddleCatalog.json");
for (const catalog of Object.values(paddleCatalog)) {
  for (const [priceId, canonical] of Object.entries(catalog)) {
    assert.equal(canonicalBillingProductId(priceId), canonical);
    const pkg = { identifier: "custom-package", webBillingProduct: { identifier: priceId, currentPrice: { formattedPrice: "CA$6.99" } } };
    const offerings = { current: { availablePackages: [pkg] } };
    assert.equal(packageForRevenueCatProduct(offerings, canonical), pkg, "purchase receives the original Paddle SDK package");
    assert.equal(pkg.webBillingProduct.identifier, priceId, "normalizing presentation never mutates provider identifiers");
    if (/^fasti_(plus|pro)_/.test(canonical)) {
      const tier = canonical.includes("_pro_") ? "pro" : "plus";
      const interval = canonical.endsWith("yearly") ? "yearly" : canonical.endsWith("quarterly") ? "quarterly" : "monthly";
      assert.equal(pickSubscriptionPackage(offerings, tier, interval), pkg);
      const restored = storeEntitlementFromCustomerInfo({ activeSubscriptions: [priceId] });
      assert.equal(restored.tier, tier);
      assert.equal(restored.productIdentifier, canonical, "stored entitlement keeps the correct billing interval for Paddle plans");
    }
    if (canonical.startsWith("fasti_theme_")) {
      const ent = storeEntitlementFromCustomerInfo({ nonSubscriptionTransactions: [{ productIdentifier: priceId }] });
      assert.ok(ent.ownedThemes?.length === 1, "Paddle theme restores permanent ownership");
    }
  }
}
assert.equal(canonicalBillingProductId("pri_unknown"), "pri_unknown", "unknown prices never gain a Fasti mapping");
assert.equal(validWebBillingKey(PADDLE_SANDBOX_PUBLIC_KEY, true, "sandbox"), true);
assert.equal(validWebBillingKey(PADDLE_SANDBOX_PUBLIC_KEY, false, "production"), false, "known sandbox key cannot ship");
assert.equal(validWebBillingKey("pdl_productionPublicKey", false, "production"), true);
assert.equal(validWebBillingKey("pdl_productionPublicKey", false), false, "Paddle requires an explicit environment");
assert.equal(validWebBillingKey("pdl_productionPublicKey", false, "sandbox"), false);
console.log("Paddle mapping and environment checks passed (132 price mappings)");
