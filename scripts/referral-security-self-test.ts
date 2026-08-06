import assert from "node:assert/strict";

process.env.PORT ||= "0";

const { __referralSecurityForTest } = await import("../server.ts");

const {
  canonicalReferralEmail,
  referralAliasesOverlap,
  referralOwnerIsAccountBacked,
  referralAliasesFromOwner,
  referralUidIdentity,
  referralEmailIdentity,
  referralInstallIdentity,
  referralPendingKeys,
  uniqueReferralKeys,
  extendReferralGrantUntil,
  referralGrantUntilMs,
  referralRedemptionData,
  referralTrackerSummary,
} = __referralSecurityForTest;

const uidA = referralUidIdentity("firebase-user-a");
const uidASecondDevice = referralUidIdentity("firebase-user-a");
const uidB = referralUidIdentity("firebase-user-b");
const emailA = referralEmailIdentity("N.Essoussena+trial@googlemail.com");
const emailAAlias = referralEmailIdentity("nessoussena@gmail.com");
const installOne = referralInstallIdentity("install_one_hash");
const installTwo = referralInstallIdentity("install_two_hash");

assert.equal(canonicalReferralEmail("N.Essoussena+trial@googlemail.com"), "nessoussena@gmail.com", "Gmail aliases collapse to one canonical account");
assert.equal(canonicalReferralEmail("person+tag@example.com"), "person+tag@example.com", "non-Gmail plus tags are not guessed away");

assert.equal(referralAliasesOverlap([uidA, installOne], [uidASecondDevice, installTwo]), true, "same Firebase UID is blocked across devices");
assert.equal(referralAliasesOverlap([emailA, installOne], [emailAAlias, installTwo]), true, "same canonical Gmail address is blocked across devices");
assert.equal(referralAliasesOverlap([uidA, emailA], [uidB, installTwo]), false, "different accounts do not overlap");

assert.equal(referralOwnerIsAccountBacked([installOne]), false, "legacy install-only owners are not redeemable for 14-day grants");
assert.equal(referralOwnerIsAccountBacked([installOne, emailA]), true, "email-backed owners are redeemable");
assert.equal(referralOwnerIsAccountBacked([uidA]), true, "UID-backed owners are redeemable");

const additiveRedemption = referralRedemptionData({
  authenticated: true,
  primary: uidA,
  aliases: [uidA, installOne],
  pendingKeys: [uidA, installOne],
  installHash: "install_one_hash",
  uid: "firebase-user-a",
  canonicalEmail: "student@example.com",
}, "FASTI-ABCDE", "referral");
assert.equal(additiveRedemption.uid, "firebase-user-a", "signed-in redemptions add the stable uid");
assert.equal(additiveRedemption.installHash, "install_one_hash", "uid migration keeps the existing install field");
assert.deepEqual(
  referralTrackerSummary(3),
  { friendsJoined: 3, daysEarned: 42 },
  "tracker summary exposes counts and earned days without redeemer identities",
);
assert.deepEqual(
  referralPendingKeys([uidA, emailA, installOne], "install_one_hash"),
  [uidA, emailA, installOne, "install_one_hash"],
  "UID migration still reads the raw install-id pending document used by older releases",
);

assert.deepEqual(
  referralAliasesFromOwner({ owner: "legacy_install_hash" }),
  [referralInstallIdentity("legacy_install_hash")],
  "legacy owner strings are treated as install aliases only",
);
assert.deepEqual(
  referralAliasesFromOwner({ owner: uidA, ownerAliases: [uidA, emailA, emailA] }),
  [uidA, emailA],
  "stored account aliases are deduped and preserved",
);
assert.deepEqual(uniqueReferralKeys(["a", "", "a", null, "b"]), ["a", "b"], "identity lists are stable and deduped");

const grantNow = Date.UTC(2026, 6, 23);
assert.equal(
  extendReferralGrantUntil(0, grantNow, 14),
  grantNow + 14 * 86_400_000,
  "a new referral grant starts from the server clock",
);
assert.equal(
  extendReferralGrantUntil(grantNow + 5 * 86_400_000, grantNow, 14),
  grantNow + 19 * 86_400_000,
  "a referrer reward extends an existing active grant instead of replacing it",
);
assert.equal(
  referralGrantUntilMs({ expiresAt: "2026-08-06T00:00:00.000Z" }),
  Date.UTC(2026, 7, 6),
  "stored referral grant expiries round-trip exactly",
);

console.log("referral security self-test passed");
process.exit(0);
