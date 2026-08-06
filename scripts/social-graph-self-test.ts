import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  applySocialContactOperationInMemory,
  acknowledgeSocialInboxActivityInMemory,
  createSocialMemoryState,
  listBlockedSocialUsersInMemory,
  listSocialConnectionsInMemory,
  lookupSocialProfileInMemory,
  previewSocialProfileInviteInMemory,
  resolveSocialProfileInMemory,
  socialContactEmailHash,
  socialHandleBaseFromName,
  socialInboxPendingRequestsInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

function hexHash(n: number): string {
  return n.toString(16).padStart(64, "0");
}

const state = createSocialMemoryState();

assert.equal(socialHandleBaseFromName("Anais D'Avila"), "anais_d_avila", "onboarding names become readable ASCII handle bases");
const alexOne = upsertSocialProfileInMemory(state, "alex_one", {
  onboardingName: "Alex Johnson",
  ensureDefaultHandle: true,
});
assert.equal(alexOne.ok, true, "first onboarding profile bootstraps");
assert.equal(alexOne.profile.displayName, "Alex Johnson", "onboarding name becomes the default public name");
assert.equal(alexOne.profile.handle, "alex_johnson", "onboarding name becomes the default username");
const alexTwo = upsertSocialProfileInMemory(state, "alex_two", {
  onboardingName: "Alex Johnson",
  ensureDefaultHandle: true,
});
assert.equal(alexTwo.ok, true, "colliding onboarding profile bootstraps");
assert.equal(alexTwo.profile.handle, "alex_johnson_2", "same onboarding name receives a readable numeric suffix");

const legacyAuto = upsertSocialProfileInMemory(state, "legacy_auto", { displayName: "legacy", handle: "legacy" }, { email: "legacy@example.com" });
assert.equal(legacyAuto.ok, true, "legacy automatic profile fixture creates");
const repairedLegacy = upsertSocialProfileInMemory(state, "legacy_auto", {
  onboardingName: "Taylor Jordan",
  ensureDefaultHandle: true,
}, { email: "legacy@example.com" });
assert.equal(repairedLegacy.ok, true, "legacy profile repairs with onboarding identity");
assert.equal(repairedLegacy.profile.displayName, "Taylor Jordan", "legacy automatic display name is repaired retroactively");
assert.equal(repairedLegacy.profile.handle, "taylor_jordan", "legacy profile receives an onboarding-derived username");
assert.equal(resolveSocialProfileInMemory(state, "legacy"), null, "an automatic legacy username is released after migration");

const migratedCollisionFixture = upsertSocialProfileInMemory(state, "migrated_collision", { displayName: "migrated", handle: "migrated" }, { email: "migrated@example.com" });
assert.equal(migratedCollisionFixture.ok, true, "automatic profile collision fixture creates");
const migratedCollision = upsertSocialProfileInMemory(state, "migrated_collision", {
  onboardingName: "Alex Johnson",
  ensureDefaultHandle: true,
}, { email: "migrated@example.com" });
assert.equal(migratedCollision.ok, true, "automatic profile migrates through an occupied name safely");
assert.equal(migratedCollision.profile.handle, "alex_johnson_3", "retroactive migration receives the next readable suffix");

const manualProfile = upsertSocialProfileInMemory(state, "manual_profile", { displayName: "Ren", handle: "ren_custom" }, { email: "ren@example.com" });
assert.equal(manualProfile.ok, true, "manual profile fixture creates");
const preservedManual = upsertSocialProfileInMemory(state, "manual_profile", {
  onboardingName: "Renee Harper",
  ensureDefaultHandle: true,
}, { email: "ren@example.com" });
assert.equal(preservedManual.ok, true, "existing manual profile can bootstrap safely");
assert.equal(preservedManual.profile.displayName, "Ren", "bootstrap never replaces a deliberately chosen display name");
assert.equal(preservedManual.profile.handle, "ren_custom", "bootstrap never replaces a deliberately chosen username");

assert.equal(socialPairId("bob", "alice"), "alice_bob", "pairId is sorted and deterministic");
assert.equal(socialPairId("alice", "bob"), "alice_bob", "pairId is stable regardless of caller order");

const longName = "A".repeat(90);
const longPhoto = "p".repeat(260);
const aliceProfile = upsertSocialProfileInMemory(state, "alice", {
  displayName: longName,
  handle: "alice_1",
  photoRef: longPhoto,
});
assert.equal(aliceProfile.ok, true, "alice profile upserts");
assert.equal(aliceProfile.profile.displayName.length, 60, "displayName is clipped");
assert.equal(aliceProfile.profile.photoRef?.length, 200, "photoRef is clipped");
assert.equal(aliceProfile.profile.handle, "alice_1", "handle is normalized");

const bobProfile = upsertSocialProfileInMemory(state, "bob", { displayName: "Bob", handle: "bob" });
assert.equal(bobProfile.ok, true, "bob profile upserts");
const takenHandle = upsertSocialProfileInMemory(state, "bob", { displayName: "Bob", handle: "alice_1" });
assert.equal(takenHandle.ok, false, "duplicate handle is rejected");
assert.equal(takenHandle.status, 409, "duplicate handle returns conflict");

const aliceRename = upsertSocialProfileInMemory(state, "alice", { displayName: "Alice", handle: "alice_2" });
assert.equal(aliceRename.ok, true, "owner can rename handle");
const bobClaimsReleased = upsertSocialProfileInMemory(state, "bob", { displayName: "Bob", handle: "alice_1" });
assert.equal(bobClaimsReleased.ok, true, "old handle is released on rename");
assert.equal(resolveSocialProfileInMemory(state, "alice_2")?.uid, "alice", "new handle resolves");
assert.equal(resolveSocialProfileInMemory(state, "alice_1")?.uid, "bob", "released handle resolves to new owner");

const invalidHandle = upsertSocialProfileInMemory(state, "carol", { displayName: "Carol", handle: "no-dash" });
assert.equal(invalidHandle.ok, false, "invalid handle is rejected");
upsertSocialProfileInMemory(state, "carol", { displayName: "Carol", handle: "carol" });

const selfConnect = applySocialConnectInMemory(state, "alice", "alice");
assert.equal(selfConnect.httpStatus, 400, "self-connect is rejected");

const pending = applySocialConnectInMemory(state, "alice", "bob", "2026-07-22T10:00:00.000Z");
assert.equal(pending.httpStatus, 200, "connect succeeds");
assert.equal(pending.connection?.status, "pending_out", "caller sees outgoing pending request");
assert.equal(listSocialConnectionsInMemory(state, "bob")[0]?.status, "pending_in", "recipient sees incoming pending request");
assert.equal(socialInboxPendingRequestsInMemory(state, "bob"), 1, "pending inbox counter increments");
assert.equal(state.inbox.get("bob")?.activityUpdatedAt, "2026-07-22T10:00:00.000Z", "new connection request marks People activity unseen");
acknowledgeSocialInboxActivityInMemory(state, "bob", "2026-07-22T10:00:01.000Z");
assert.equal(state.inbox.get("bob")?.activitySeenAt, "2026-07-22T10:00:01.000Z", "opening People records the activity as seen");
assert.equal(socialInboxPendingRequestsInMemory(state, "bob"), 1, "seeing a request never auto-resolves it");

const accepted = applySocialConnectInMemory(state, "bob", "alice");
assert.equal(accepted.httpStatus, 200, "reverse connect succeeds");
assert.equal(accepted.connection?.status, "accepted", "reverse pending auto-accepts");
assert.equal(listSocialConnectionsInMemory(state, "alice")[0]?.status, "accepted", "sender sees accepted connection");
assert.equal(socialInboxPendingRequestsInMemory(state, "bob"), 0, "auto-accept clears pending inbox counter");

const block = applySocialConnectionActionInMemory(state, "bob", socialPairId("alice", "bob"), "block");
assert.equal(block.httpStatus, 200, "block succeeds");
assert.deepEqual(listSocialConnectionsInMemory(state, "alice"), [], "blocked_by_other is hidden from blocked user");
assert.deepEqual(listSocialConnectionsInMemory(state, "bob"), [], "blocked connections are not in the client-facing list");
assert.equal(listBlockedSocialUsersInMemory(state, "bob")[0]?.profile.uid, "alice", "the blocker can manage the blocked user after a fresh list");
assert.deepEqual(listBlockedSocialUsersInMemory(state, "alice"), [], "the blocked peer cannot infer who blocked them");

const blockedConnect = applySocialConnectInMemory(state, "alice", "bob");
assert.equal(blockedConnect.httpStatus, 200, "blocked connect returns 200 — a 403 would leak the block via status code");
assert.equal(blockedConnect.ok, true, "blocked connect keeps success-shaped body");
assert.equal(blockedConnect.connection?.status, "pending_out", "blocked connect body looks like pending_out");
assert.equal(socialInboxPendingRequestsInMemory(state, "bob"), 0, "blocked connect does not create a request");

const unblock = applySocialConnectionActionInMemory(state, "bob", socialPairId("alice", "bob"), "unblock");
assert.equal(unblock.httpStatus, 200, "unblock succeeds");
assert.deepEqual(listBlockedSocialUsersInMemory(state, "bob"), [], "unblock removes the persistent blocked-list entry");
assert.deepEqual(listSocialConnectionsInMemory(state, "alice"), [], "unblock does not restore the old accepted connection");
const afterUnblock = applySocialConnectInMemory(state, "alice", "bob");
assert.equal(afterUnblock.connection?.status, "pending_out", "new connect after unblock starts pending");
assert.equal(listSocialConnectionsInMemory(state, "bob")[0]?.status, "pending_in", "unblock did not auto-accept");

applySocialConnectInMemory(state, "bob", "alice");
assert.equal(listSocialConnectionsInMemory(state, "alice")[0]?.status, "accepted", "connection can be accepted again");
const remove = applySocialConnectionActionInMemory(state, "alice", socialPairId("alice", "bob"), "remove");
assert.equal(remove.httpStatus, 200, "remove succeeds");
assert.deepEqual(listSocialConnectionsInMemory(state, "alice"), [], "remove deletes the connection");
assert.deepEqual(listSocialConnectionsInMemory(state, "bob"), [], "remove deletes for both parties");

const declinePending = applySocialConnectInMemory(state, "alice", "carol");
assert.equal(declinePending.connection?.status, "pending_out", "decline fixture starts pending");
assert.equal(socialInboxPendingRequestsInMemory(state, "carol"), 1, "decline fixture increments inbox");
const decline = applySocialConnectionActionInMemory(state, "carol", socialPairId("alice", "carol"), "decline");
assert.equal(decline.httpStatus, 200, "decline succeeds");
assert.deepEqual(listSocialConnectionsInMemory(state, "alice"), [], "decline deletes pending request");
assert.equal(socialInboxPendingRequestsInMemory(state, "carol"), 0, "decline clears inbox counter");

const contactHash = hexHash(10);
const contactResult = applySocialContactOperationInMemory(state, "alice", { registerHashes: [contactHash] });
assert.equal(contactResult.registered, 1, "contact hash registers");
const contactMatch = applySocialContactOperationInMemory(state, "bob", { queryHashes: [contactHash] });
assert.equal(contactMatch.matches.length, 1, "registered contact hash matches");
assert.equal(contactMatch.matches[0].uid, "alice", "match returns registered owner uid");
assert.equal(contactMatch.matches[0].profile.displayName, "Alice", "match includes public profile");

const manyHashes = Array.from({ length: 501 }, (_, index) => hexHash(index + 100));
const cappedRegister = applySocialContactOperationInMemory(state, "alice", { registerHashes: manyHashes });
assert.equal(cappedRegister.registered, 500, "register caps at 500 hashes");
const cappedQuery = applySocialContactOperationInMemory(state, "bob", { queryHashes: manyHashes });
assert.equal(cappedQuery.matches.length, 500, "query caps at 500 hashes");

const daveEmail = "dave@example.com";
const daveProfile = upsertSocialProfileInMemory(state, "user_dave", {
  displayName: "Dave",
  handle: "dave",
}, { email: daveEmail });
assert.equal(daveProfile.ok, true, "dave profile upserts");
const emailHash = socialContactEmailHash(daveEmail);
assert.equal(emailHash.length, 64, "email hash is sha256 hex");
const eveLookupBeforeOptIn = lookupSocialProfileInMemory(state, "eve", daveEmail, "eve@example.com");
assert.equal(eveLookupBeforeOptIn, null, "email lookup fails when target has not opted in");
upsertSocialProfileInMemory(state, "user_dave", { discoverableByEmail: true }, { email: daveEmail });
const eveFindsDave = lookupSocialProfileInMemory(state, "eve", daveEmail, "eve@example.com");
assert.equal(eveFindsDave?.uid, "user_dave", "email lookup finds opted-in user");
const daveSelfEmail = lookupSocialProfileInMemory(state, "user_dave", daveEmail, daveEmail);
assert.equal(daveSelfEmail, null, "self email lookup is hidden");
const eveFindsDaveHandle = lookupSocialProfileInMemory(state, "eve", "dave", "eve@example.com");
assert.equal(eveFindsDaveHandle?.uid, "user_dave", "handle lookup still works");
upsertSocialProfileInMemory(state, "user_dave", { discoverableByHandle: false });
assert.equal(lookupSocialProfileInMemory(state, "eve", "dave", "eve@example.com"), null, "handle lookup respects discoverableByHandle=false");
assert.equal(lookupSocialProfileInMemory(state, "eve", daveEmail, "eve@example.com")?.uid, "user_dave", "email lookup still works when handle discovery is off");
upsertSocialProfileInMemory(state, "user_dave", { discoverableByEmail: false }, { email: daveEmail });
assert.equal(lookupSocialProfileInMemory(state, "eve", daveEmail, "eve@example.com"), null, "email lookup fails after opt-out");
const reserved = upsertSocialProfileInMemory(state, "frank", { displayName: "Frank", handle: "admin" });
assert.equal(reserved.ok, false, "reserved handle is rejected");
assert.equal(reserved.error, "invalid_handle", "reserved handle returns invalid_handle");
applySocialConnectInMemory(state, "eve", "user_dave");
applySocialConnectionActionInMemory(state, "user_dave", socialPairId("eve", "user_dave"), "block");
upsertSocialProfileInMemory(state, "user_dave", { discoverableByEmail: true }, { email: daveEmail });
assert.equal(lookupSocialProfileInMemory(state, "eve", daveEmail, "eve@example.com"), null, "blocked email lookup returns null without leaking block");
upsertSocialProfileInMemory(state, "user_dave", { discoverableByHandle: true });
assert.equal(lookupSocialProfileInMemory(state, "eve", "dave", "eve@example.com"), null, "blocked handle lookup returns null without leaking block");

const previewHandle = previewSocialProfileInviteInMemory(state, "handle", "dave");
assert.equal(previewHandle?.uid, "user_dave", "public handle preview resolves discoverable profile");
const previewUid = previewSocialProfileInviteInMemory(state, "uid", "user_dave");
assert.equal(previewUid?.uid, "user_dave", "public uid preview resolves profile");
upsertSocialProfileInMemory(state, "user_dave", { discoverableByHandle: false });
assert.equal(previewSocialProfileInviteInMemory(state, "handle", "dave"), null, "handle preview hides non-discoverable handle");

console.log("social graph self-test passed");
process.exit(0);
