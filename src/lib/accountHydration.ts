import type { User } from "firebase/auth";
import { auth } from "./firebase";
import {
  retryAccountBillingIdentity,
  shouldRetryAccountBillingSync,
  syncAccountBillingIdentity,
  type AccountBillingSyncResult,
} from "./accountBilling";
import { clearCloudSyncSessionMetadata, restoreCloudStateAfterSignIn } from "./cloudSync";
import { useStore } from "./store";
import { TIERS } from "./tiers";
import { isOwnerDebugEmail } from "./debugEntitlement";

const LAST_ACCOUNT_UID_KEY = "smartschedule-last-account-uid-v1";

export interface AccountHydrationResult {
  billing: AccountBillingSyncResult | null;
  cloudRestored: boolean;
  cloudError: unknown | null;
  stale: boolean;
}

export interface AccountHydrationDependencies {
  syncBilling: (user: User) => Promise<AccountBillingSyncResult>;
  shouldRetryBilling: (result: AccountBillingSyncResult) => boolean;
  retryBilling: (user: User, isStillActive: () => boolean) => Promise<unknown>;
  restoreCloud: (user: User, isStillCurrent: () => boolean, options: { writeBack: boolean }) => Promise<boolean>;
  isCurrent: (user: User) => boolean;
  canWriteCloud: (user: User) => boolean;
  prepareLocalState: (user: User) => void;
}

export function isActiveHydrationUser(user: Pick<User, "uid">): boolean {
  return auth?.currentUser?.uid === user.uid;
}

export function shouldClearLocalStateForAccountSwitch(previousUid: string | null, nextUid: string): boolean {
  return !!previousUid && previousUid !== nextUid;
}

function readLastAccountUid(): string | null {
  try {
    const uid = localStorage.getItem(LAST_ACCOUNT_UID_KEY)?.trim();
    return uid || null;
  } catch {
    return null;
  }
}

function rememberAccountUid(uid: string) {
  try {
    localStorage.setItem(LAST_ACCOUNT_UID_KEY, uid);
  } catch {
    /* best-effort account isolation when storage is unavailable */
  }
}

/**
 * Account data is not interchangeable. If this device changes from one signed
 * in Firebase account to another, clear the old account's local snapshot before
 * the new account is restored. Keeping it would let A's calendar, money, or
 * workspace records merge into B's cloud document. Signing back into the same
 * account keeps the local snapshot intact for offline continuity.
 */
export function prepareLocalStateForSignedInAccount(user: Pick<User, "uid">) {
  const previousUid = readLastAccountUid();
  if (shouldClearLocalStateForAccountSwitch(previousUid, user.uid)) {
    useStore.getState().reset();
    clearCloudSyncSessionMetadata();
  }
  rememberAccountUid(user.uid);
}

/**
 * The single post-authentication path for the app. It deliberately keeps cloud
 * restoration and entitlement lookup together: a successful Firebase login is
 * not treated as complete until the account data has been reconciled and the
 * native store has been asked for that account's current entitlement.
 *
 * Calls for the same account coalesce so a direct sign-in, Firebase's auth
 * listener, and a redirect completion cannot race each other or apply data
 * twice. A later sign-out/account switch makes the stale task a no-op before it
 * can write anything for the previous user.
 */
export function createAccountHydrator(dependencies: AccountHydrationDependencies) {
  const hydrationByUser = new Map<string, Promise<AccountHydrationResult>>();

  return function hydrateSignedInAccount(user: User): Promise<AccountHydrationResult> {
    const existing = hydrationByUser.get(user.uid);
    if (existing) return existing;

    const hydration = (async (): Promise<AccountHydrationResult> => {
      if (!dependencies.isCurrent(user)) {
        return { billing: null, cloudRestored: false, cloudError: null, stale: true };
      }
      dependencies.prepareLocalState(user);

      let billing: AccountBillingSyncResult | null = null;
      try {
        billing = await dependencies.syncBilling(user);
        if (dependencies.shouldRetryBilling(billing)) {
          void dependencies.retryBilling(user, () => dependencies.isCurrent(user)).catch(() => {});
        }
      } catch {
        // Cloud data restoration is still useful when a store SDK is temporarily
        // unavailable. The bounded billing retry above covers the native warm-up
        // case whenever an initial result was returned.
      }

      if (!dependencies.isCurrent(user)) {
        return { billing, cloudRestored: false, cloudError: null, stale: true };
      }

      try {
        const cloudRestored = await dependencies.restoreCloud(
          user,
          () => dependencies.isCurrent(user),
          { writeBack: dependencies.canWriteCloud(user) },
        );
        return { billing, cloudRestored, cloudError: null, stale: !dependencies.isCurrent(user) };
      } catch (cloudError) {
        return { billing, cloudRestored: false, cloudError, stale: !dependencies.isCurrent(user) };
      }
    })().finally(() => {
      hydrationByUser.delete(user.uid);
    });

    hydrationByUser.set(user.uid, hydration);
    return hydration;
  };
}

export const hydrateSignedInAccount = createAccountHydrator({
  syncBilling: syncAccountBillingIdentity,
  shouldRetryBilling: shouldRetryAccountBillingSync,
  retryBilling: retryAccountBillingIdentity,
  restoreCloud: restoreCloudStateAfterSignIn,
  isCurrent: isActiveHydrationUser,
  prepareLocalState: prepareLocalStateForSignedInAccount,
  canWriteCloud: (user) => {
    const state = useStore.getState();
    const knownStoreCloudSync =
      !!state.subscription &&
      state.subscription.source === "store" &&
      (state.subscription.status === "active" || state.subscription.status === "cancelled");
    return TIERS[state.tier].limits.cloudSync || knownStoreCloudSync || isOwnerDebugEmail(user.email);
  },
});
