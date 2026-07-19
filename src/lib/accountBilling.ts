import type { User } from "firebase/auth";
import { billingMode, currentStoreEntitlement, syncRevenueCatIdentity, type BillingMode, type RevenueCatIdentitySyncResult } from "./billing";
import { useStore } from "./store";
import type { Tier } from "./tiers";
import { fetchWebBillingStatus } from "./webAccess";

type AccountBillingUser = Pick<User, "uid" | "email" | "getIdToken">;

export interface AccountBillingSyncResult {
  ok: boolean;
  mode: BillingMode;
  identity: RevenueCatIdentitySyncResult;
  tier: Tier;
}

/** A native store can be warming up while Firebase finishes restoring a session.
 * Retry in the background instead of treating that short gap as a free account. */
export const ACCOUNT_BILLING_RETRY_DELAYS_MS = [1_000, 3_000, 8_000] as const;
const billingRetryByUser = new Map<string, Promise<AccountBillingSyncResult>>();
const TIER_RANK: Record<Tier, number> = { free: 0, plus: 1, pro: 2 };

export function higherAccountTier(first: Tier, second: Tier): Tier {
  return TIER_RANK[second] > TIER_RANK[first] ? second : first;
}

async function verifiedAccountTier(user: AccountBillingUser): Promise<Tier | null> {
  try {
    const status = await fetchWebBillingStatus(user, { forceRefresh: true });
    return status.authenticated ? status.tier : null;
  } catch {
    return null;
  }
}

export function shouldFailClosedForAccountBilling(_mode: BillingMode, _identity: RevenueCatIdentitySyncResult): boolean {
  return false;
}

export function shouldPreserveLocalEntitlementWhileIdentityPending(mode: BillingMode, identity: RevenueCatIdentitySyncResult): boolean {
  return mode === "revenuecat" && identity !== "synced";
}

export function shouldRetryAccountBillingSync(result: AccountBillingSyncResult): boolean {
  return result.mode === "revenuecat" && !result.ok;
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
  // These are independent trusted sources. Read them together so native and web
  // cannot disagree merely because RevenueCat has no purchase for an account-level
  // grant (owner access, support grant, web subscription, or fresh custom claim).
  const [identity, accountTier] = await Promise.all([
    syncRevenueCatIdentity(user.uid),
    verifiedAccountTier(user),
  ]);

  if (shouldFailClosedForAccountBilling(mode, identity)) {
    const store = useStore.getState();
    store.applyStoreEntitlement({ tier: "free", identityReset: true });
    store.reconcileBilling();
    return { ok: false, mode, identity, tier: useStore.getState().tier };
  }

  if (shouldPreserveLocalEntitlementWhileIdentityPending(mode, identity)) {
    const store = useStore.getState();
    if (accountTier !== null) store.applyAccountEntitlement(accountTier);
    else store.applyStoreEntitlement({ tier: "free", transientEmpty: true });
    store.reconcileBilling();
    return { ok: false, mode, identity, tier: useStore.getState().tier };
  }

  if (mode === "revenuecat") {
    const store = useStore.getState();
    const entitlement = await currentStoreEntitlement({ forceRefresh: true });
    if (!entitlement || entitlement.transientEmpty) {
      // Do not authoritatively apply "free" when RevenueCat has not returned a
      // readable customer record yet. This is the exact launch/account-switch
      // window that used to leave a paid user stuck on the old device tier.
      if (accountTier !== null) store.applyAccountEntitlement(accountTier);
      else store.applyStoreEntitlement({ tier: "free", transientEmpty: true });
      store.reconcileBilling();
      return { ok: accountTier === "plus" || accountTier === "pro", mode, identity, tier: useStore.getState().tier };
    }
    if (accountTier !== null && TIER_RANK[accountTier] > TIER_RANK[entitlement.tier]) {
      store.applyAccountEntitlement(accountTier);
    } else {
      // A successful account lookup tells us an older account grant can be
      // discarded before the equal-or-stronger store entitlement is applied.
      if (accountTier !== null) store.applyAccountEntitlement("free");
      store.applyStoreEntitlement(entitlement);
    }
    store.reconcileBilling();
    return { ok: true, mode, identity, tier: useStore.getState().tier };
  }

  if (accountTier !== null) {
    useStore.getState().applyAccountEntitlement(accountTier);
    useStore.getState().reconcileBilling();
    return { ok: true, mode, identity, tier: useStore.getState().tier };
  }

  const tier = await useStore.getState().syncStoreEntitlement({ force: true });
  return { ok: true, mode, identity, tier };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Coalesced, bounded recovery for a cold native RevenueCat SDK. Callers can let
 * this run after sign-in without blocking the restored account UI. */
export function shouldContinueAccountBillingRetry(requestedUid: string, activeUid: string | null | undefined): boolean {
  return activeUid === requestedUid;
}

export function retryAccountBillingIdentity(
  user: AccountBillingUser,
  isStillActive: () => boolean = () => true,
): Promise<AccountBillingSyncResult> {
  const existing = billingRetryByUser.get(user.uid);
  if (existing) return existing;
  const retry = (async () => {
    let latest: AccountBillingSyncResult = {
      ok: false,
      mode: billingMode(),
      identity: "unavailable",
      tier: useStore.getState().tier,
    };
    for (const delay of ACCOUNT_BILLING_RETRY_DELAYS_MS) {
      await wait(delay);
      // The user may have signed out or switched accounts while RevenueCat was
      // warming up. Never let an old account reclaim the native billing identity.
      if (!isStillActive()) return latest;
      latest = await syncAccountBillingIdentity(user).catch(() => ({
        ok: false,
        mode: billingMode(),
        identity: "failed" as const,
        tier: useStore.getState().tier,
      }));
      if (!shouldRetryAccountBillingSync(latest)) return latest;
    }
    return latest;
  })().finally(() => billingRetryByUser.delete(user.uid));
  billingRetryByUser.set(user.uid, retry);
  return retry;
}
