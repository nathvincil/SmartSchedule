import type { User } from "firebase/auth";
import { billingMode, syncRevenueCatIdentity, type BillingMode, type RevenueCatIdentitySyncResult } from "./billing";
import { useStore } from "./store";
import type { Tier } from "./tiers";

type AccountBillingUser = Pick<User, "uid">;

export interface AccountBillingSyncResult {
  ok: boolean;
  mode: BillingMode;
  identity: RevenueCatIdentitySyncResult;
  tier: Tier;
}

export function shouldFailClosedForAccountBilling(_mode: BillingMode, _identity: RevenueCatIdentitySyncResult): boolean {
  return false;
}

export function shouldPreserveLocalEntitlementWhileIdentityPending(mode: BillingMode, identity: RevenueCatIdentitySyncResult): boolean {
  return mode === "revenuecat" && identity !== "synced";
}

/**
 * Align paid access with the signed-in Firebase account before reading
 * entitlements. A temporary RevenueCat identity failure must never authoritatively
 * downgrade the local account: that "free" patch detaches device calendar links
 * and stops cloud sync, so a real subscriber can lose freshly-added tasks while
 * the store SDK is still warming up. Deliberate sign-out/delete still clears
 * access via revenueCatLogOut(identityReset).
 */
export async function syncAccountBillingIdentity(user: AccountBillingUser): Promise<AccountBillingSyncResult> {
  const mode = billingMode();
  const identity = await syncRevenueCatIdentity(user.uid);

  if (shouldFailClosedForAccountBilling(mode, identity)) {
    const store = useStore.getState();
    store.applyStoreEntitlement({ tier: "free", identityReset: true });
    store.reconcileBilling();
    return { ok: false, mode, identity, tier: useStore.getState().tier };
  }

  if (shouldPreserveLocalEntitlementWhileIdentityPending(mode, identity)) {
    const store = useStore.getState();
    store.applyStoreEntitlement({ tier: "free", transientEmpty: true });
    store.reconcileBilling();
    return { ok: false, mode, identity, tier: useStore.getState().tier };
  }

  const tier = await useStore.getState().syncStoreEntitlement({ force: true });
  return { ok: true, mode, identity, tier };
}
