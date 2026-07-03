import assert from "node:assert/strict";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");
const { storeEntitlementFromCustomerInfo } = await import("../src/lib/billing");
const { shouldFailClosedForAccountBilling, shouldPreserveLocalEntitlementWhileIdentityPending } = await import("../src/lib/accountBilling");

function reset() {
  storage.clear();
  useStore.getState().reset();
}

reset();
const future = Date.now() + 7 * 86_400_000;
const futureIso = new Date(future).toISOString();

assert.equal(shouldFailClosedForAccountBilling("revenuecat", "synced"), false, "confirmed RevenueCat identity can read account entitlements");
assert.equal(shouldFailClosedForAccountBilling("revenuecat", "failed"), false, "native RevenueCat identity failure must not destructively downgrade local store access");
assert.equal(shouldFailClosedForAccountBilling("revenuecat", "unavailable"), false, "native RevenueCat unavailable must leave local store access intact while it retries");
assert.equal(shouldFailClosedForAccountBilling("square", "unavailable"), false, "web billing does not depend on native RevenueCat identity");
assert.equal(shouldFailClosedForAccountBilling("simulated", "unavailable"), false, "simulated billing should not lock local dev");
assert.equal(shouldPreserveLocalEntitlementWhileIdentityPending("revenuecat", "failed"), true, "RevenueCat identity failure keeps local entitlement while the store retries");
assert.equal(shouldPreserveLocalEntitlementWhileIdentityPending("revenuecat", "unavailable"), true, "RevenueCat unavailable keeps local entitlement while the store retries");
assert.equal(shouldPreserveLocalEntitlementWhileIdentityPending("revenuecat", "synced"), false, "confirmed identity should read the real account entitlement");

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
