import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { AccountBillingSyncResult } from "../src/lib/accountBilling";

const originalWarn = console.warn.bind(console);
const originalError = console.error.bind(console);
const isFirebaseNodeHarnessMessage = (args: unknown[]) =>
  args.join(" ").includes("@firebase/auth") && args.join(" ").includes("Expected a class definition");
console.warn = (...args: unknown[]) => {
  if (isFirebaseNodeHarnessMessage(args)) return;
  originalWarn(...args);
};
console.error = (...args: unknown[]) => {
  if (isFirebaseNodeHarnessMessage(args)) return;
  originalError(...args);
};
const { createAccountHydrator, shouldClearLocalStateForAccountSwitch } = await import("../src/lib/accountHydration");
console.warn = originalWarn;
console.error = originalError;

type TestUser = { uid: string };
const user = (uid: string) => ({ uid } as TestUser);
const paid: AccountBillingSyncResult = { ok: true, mode: "simulated", identity: "synced", tier: "pro" };
const warming: AccountBillingSyncResult = { ok: false, mode: "revenuecat", identity: "unavailable", tier: "free" };

function testHydrator(options: {
  current?: () => string | null;
  billing?: () => Promise<AccountBillingSyncResult>;
  restore?: (user: TestUser, isCurrent: () => boolean, options: { writeBack: boolean }) => Promise<boolean>;
  shouldRetry?: (result: AccountBillingSyncResult) => boolean;
  onRetry?: () => void;
  canWriteCloud?: () => boolean;
  onPrepare?: () => void;
} = {}) {
  let billingCalls = 0;
  let restoreCalls = 0;
  const hydrate = createAccountHydrator({
    syncBilling: async () => {
      billingCalls += 1;
      return options.billing ? options.billing() : paid;
    },
    shouldRetryBilling: options.shouldRetry || (() => false),
    retryBilling: async () => { options.onRetry?.(); },
    restoreCloud: async (account, isCurrent, restoreOptions) => {
      restoreCalls += 1;
      return options.restore ? options.restore(account as unknown as TestUser, isCurrent, restoreOptions) : true;
    },
    isCurrent: (account) => (options.current ? options.current() : account.uid) === account.uid,
    canWriteCloud: () => options.canWriteCloud ? options.canWriteCloud() : true,
    prepareLocalState: () => { options.onPrepare?.(); },
  });
  return { hydrate: (account: TestUser) => hydrate(account as never), calls: () => ({ billingCalls, restoreCalls }) };
}

// A free account can restore an existing schedule but must not silently write a
// new account snapshot until cloud sync is entitled.
{
  let writeBack: boolean | null = null;
  const test = testHydrator({
    canWriteCloud: () => false,
    restore: async (_account, _isCurrent, options) => {
      writeBack = options.writeBack;
      return true;
    },
  });
  await test.hydrate(user("account-free"));
  assert.equal(writeBack, false, "free account restore must not become a cloud write");
}

// A direct sign-in and Firebase's auth-state callback fire together. They must
// share one operation, not restore/push the account twice.
{
  let prepareCalls = 0;
  const test = testHydrator({ onPrepare: () => { prepareCalls += 1; } });
  const first = test.hydrate(user("account-a"));
  const second = test.hydrate(user("account-a"));
  assert.strictEqual(first, second, "same account hydration should coalesce");
  const result = await first;
  assert.equal(result.cloudRestored, true);
  assert.deepEqual(test.calls(), { billingCalls: 1, restoreCalls: 1 });
  assert.equal(prepareCalls, 1, "same account coalescing must prepare local state once");
}

// An old account must never apply cloud data after a sign-out/account switch.
{
  let activeUid: string | null = "account-a";
  const test = testHydrator({
    current: () => activeUid,
    billing: async () => {
      activeUid = "account-b";
      return paid;
    },
  });
  const result = await test.hydrate(user("account-a"));
  assert.equal(result.stale, true, "switched account result is marked stale");
  assert.equal(result.cloudRestored, false, "switched account never restores the old cloud state");
  assert.equal(test.calls().restoreCalls, 0, "old account must not reach the cloud restore");
}

// A cloud failure is surfaced to the sign-in UI while preserving the resolved
// entitlement result, so users do not appear to lose a paid plan.
{
  const failure = new Error("offline");
  const test = testHydrator({ restore: async () => { throw failure; } });
  const result = await test.hydrate(user("account-a"));
  assert.strictEqual(result.cloudError, failure);
  assert.equal(result.billing?.tier, "pro");
}

// Native store warm-up retries remain attached to the same signed-in account.
{
  let retryCalls = 0;
  const test = testHydrator({
    billing: async () => warming,
    shouldRetry: (result) => result === warming,
    onRetry: () => { retryCalls += 1; },
  });
  await test.hydrate(user("account-a"));
  await Promise.resolve();
  assert.equal(retryCalls, 1, "transient RevenueCat identity should schedule one bounded retry");
}

// Account A's cached app state must not bleed into Account B when both use the
// same physical device. Returning to A leaves A's local continuity intact.
{
  assert.equal(shouldClearLocalStateForAccountSwitch("account-a", "account-a"), false, "same-account sign-in keeps local continuity");
  assert.equal(shouldClearLocalStateForAccountSwitch("account-a", "account-b"), true, "account switch clears the prior account's local snapshot");
  assert.equal(shouldClearLocalStateForAccountSwitch(null, "account-b"), false, "a first account sign-in should not erase its local setup");
}

// Guard the integration boundary itself: every direct sign-in surface and the
// app-wide Firebase session listener must use the common hydrator.
//
// App.tsx contributes only the app-wide session listener now. It used to own a
// sign-in surface too (the Pro-only web access gate), but the web app is an open
// free-tier trial and no longer gates on sign-in, so that component is gone —
// AccountSyncSettings is the web sign-in surface and is asserted below.
for (const [file, expected] of [
  ["src/App.tsx", ["void hydrateSignedInAccount(user)"]],
  ["src/screens/Onboarding.tsx", ["hydrateSignedInAccount(user)"]],
  ["src/screens/PeopleScreen.tsx", ["hydrateSignedInAccount(user)"]],
  ["src/components/AccountSyncSettings.tsx", ["hydrateSignedInAccount(user)"]],
] as const) {
  const source = await readFile(resolve(process.cwd(), file), "utf8");
  for (const marker of expected) assert.ok(source.includes(marker), `${file} must route ${marker} through account hydration`);
}

console.log("Account hydration self-test passed");
