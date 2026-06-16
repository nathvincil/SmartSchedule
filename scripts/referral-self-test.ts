import assert from "node:assert/strict";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { promoGrantsAdmin } = await import("../src/lib/admin");
const { useStore } = await import("../src/lib/store");
const { myReferralCode } = await import("../src/lib/referral");

// ── SECURITY: a referral reward unlocks Pro features but must NEVER grant admin powers.
assert.equal(promoGrantsAdmin({ until: Date.now() + 10_000, kind: "referral" }), false, "referral grant must never confer admin");
assert.equal(promoGrantsAdmin({ until: Date.now() + 10_000, kind: "review" }), true, "the review code confers admin");
assert.equal(promoGrantsAdmin({ until: Date.now() + 10_000 }), true, "legacy promo (no kind) behaves as the review code");
assert.equal(promoGrantsAdmin({ until: Date.now() - 10_000, kind: "review" }), false, "an expired grant confers nothing");
assert.equal(promoGrantsAdmin(null), false, "no promo → no admin");

// ── Applying a referral reward grants Pro but records kind "referral" (so admin stays false).
useStore.setState({ tier: "free", promo: null, subscription: null });
useStore.getState().applyPromoGrant(14, "referral");
assert.equal(useStore.getState().tier, "pro", "referral reward unlocks Pro features");
assert.equal(useStore.getState().promo?.kind, "referral", "the grant is tagged as a referral");
assert.equal(promoGrantsAdmin(useStore.getState().promo), false, "a referred user must never gain admin");

// ── Referral code is stable per install and well-formed.
const c1 = myReferralCode();
const c2 = myReferralCode();
assert.equal(c1, c2, "referral code is stable per install");
assert.match(c1, /^FASTI-[2-9A-HJ-NP-Z]{5}$/, "referral code format is FASTI-XXXXX");

console.log("referral self-test passed");
