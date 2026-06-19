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

function reset() {
  storage.clear();
  useStore.getState().reset();
}

reset();
const future = Date.now() + 7 * 86_400_000;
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
assert.equal(useStore.getState().tier, "free", "free restore should clear stale store access");
assert.equal(useStore.getState().subscription, null);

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

// But once that subscription is cancelled, an explicit free read clears the stale access.
useStore.getState().cancelSubscription();
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_monthly",
  renewsAt: future,
  willRenew: false,
});
useStore.getState().applyStoreEntitlement({ tier: "free" });
assert.equal(useStore.getState().tier, "free", "free read clears a cancelled (lapsing) subscription");

// Lifecycle: upgrade → cancel keeps access until period end → re-subscribe reactivates.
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
