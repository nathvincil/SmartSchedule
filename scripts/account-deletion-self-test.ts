import assert from "node:assert/strict";
import fs from "node:fs";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyAccountDeletionInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createModerationMemoryState,
  createProposalMemoryState,
  createShareLinkMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  accountDeletionIdentityHashes,
  deleteFirestoreDocumentsByIdentity,
  upsertSocialProfileInMemory,
  validateAccountDeletionConfirmation,
} = await import("../server.ts");

const now = "2026-07-13T15:00:00.000Z";
const social = createSocialMemoryState();
const shares = createShareMemoryState();
const chats = createChatMemoryState();
const proposals = createProposalMemoryState();
const groups = createGroupMemoryState();
const links = createShareLinkMemoryState();
const moderation = createModerationMemoryState();
const pushTokens = new Map<string, any>();
for (const uid of ["delete-me", "friend", "owner"]) upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid.replace("-", "_") });
social.connections.set("delete-me_friend", { pairId: "delete-me_friend", a: "delete-me", b: "friend", requestedBy: "delete-me", status: "accepted", createdAt: now, updatedAt: now });
social.inbox.set("friend", { uid: "friend", pendingRequests: 0, unreadByChat: { "group_owned-group": 2, "friend_owner": 3 }, updatedAt: now });

groups.groups.set("owned-group", {
  groupId: "owned-group", name: "Private owner title", photoRef: "owner-photo", ownerUid: "delete-me",
  memberUids: ["delete-me", "friend"], memberMeta: { "delete-me": { role: "owner", joinedAt: now }, friend: { role: "member", joinedAt: now } }, createdAt: now, updatedAt: now,
});
groups.groups.set("member-group", {
  groupId: "member-group", name: "Keep me", ownerUid: "owner", memberUids: ["owner", "delete-me", "friend"],
  memberMeta: { owner: { role: "owner", joinedAt: now }, "delete-me": { role: "member", joinedAt: now }, friend: { role: "member", joinedAt: now } }, createdAt: now, updatedAt: now,
});
groups.invites.set("owned-invite", { token: "owned-invite", groupId: "owned-group", createdBy: "delete-me", expiresAt: now, maxUses: 20, uses: 0, createdAt: now });
groups.invites.set("keep-invite", { token: "keep-invite", groupId: "member-group", createdBy: "owner", expiresAt: now, maxUses: 20, uses: 0, createdAt: now });

shares.grants.set("owned-share", { shareId: "owned-share", ownerUid: "delete-me", audience: { type: "user", uids: ["friend"] }, filter: {}, permissions: { edit: true, del: true }, autoSync: true, status: "active", rev: 1, eventCount: 1, createdAt: now, updatedAt: now });
shares.grants.set("received-share", { shareId: "received-share", ownerUid: "owner", audience: { type: "user", uids: ["delete-me", "friend"] }, filter: {}, permissions: { edit: false, del: false }, autoSync: true, status: "active", rev: 2, eventCount: 1, createdAt: now, updatedAt: now });
shares.grants.set("owned-group-share", { shareId: "owned-group-share", ownerUid: "owner", audience: { type: "group", groupId: "owned-group", uids: ["delete-me", "friend"] }, filter: {}, permissions: { edit: false, del: false }, autoSync: true, status: "active", rev: 3, eventCount: 1, createdAt: now, updatedAt: now });
shares.events.set("owned-event", { id: "owned-event", shareId: "owned-share", ownerUid: "delete-me", recipientUids: ["friend"], event: { id: "event-a", title: "Delete", category: "other", date: "2026-07-14", start: "10:00", end: "11:00" }, updatedAt: now, rev: 1 });
shares.events.set("received-event", { id: "received-event", shareId: "received-share", ownerUid: "owner", recipientUids: ["delete-me", "friend"], event: { id: "event-b", title: "Keep", category: "other", date: "2026-07-14", start: "11:00", end: "12:00" }, updatedAt: now, rev: 1 });
shares.events.set("owned-group-event", { id: "owned-group-event", shareId: "owned-group-share", ownerUid: "owner", recipientUids: ["delete-me", "friend"], event: { id: "event-c", title: "Terminate", category: "other", date: "2026-07-14", start: "12:00", end: "13:00" }, updatedAt: now, rev: 1 });
shares.offers.set("owned-offer", { id: "owned-offer", shareId: "owned-share", ownerUid: "delete-me", recipientUid: "friend", status: "accepted", createdAt: now, updatedAt: now });
shares.offers.set("received-offer", { id: "received-offer", shareId: "received-share", ownerUid: "owner", recipientUid: "delete-me", status: "accepted", createdAt: now, updatedAt: now });
links.links.set("owned-link", { token: "owned-link", shareId: "owned-share", ownerUid: "delete-me", kind: "invite", claimCode: "ABC123", createdAt: now });
links.links.set("claimed-link", { token: "claimed-link", shareId: "received-share", ownerUid: "owner", kind: "invite", claimCode: "XYZ789", claimedByUid: "delete-me", createdAt: now });

chats.threads.set("group_owned-group", { chatId: "group_owned-group", kind: "group", groupId: "owned-group", memberUids: ["delete-me", "friend"], memberMeta: { "delete-me": { joinedAt: now }, friend: { joinedAt: now } }, lastMessagePreview: "Private authored text", createdAt: now, updatedAt: now });
chats.threads.set("delete-me_owner", { chatId: "delete-me_owner", kind: "dm", memberUids: ["delete-me", "owner"], memberMeta: { "delete-me": { joinedAt: now }, owner: { joinedAt: now } }, lastMessagePreview: "Keep no preview", createdAt: now, updatedAt: now });
chats.messages.set("mine", { id: "mine", chatId: "delete-me_owner", memberUids: ["delete-me", "owner"], senderUid: "delete-me", type: "text", text: "erase my text", ts: now });
chats.messages.set("theirs", { id: "theirs", chatId: "delete-me_owner", memberUids: ["delete-me", "owner"], senderUid: "owner", type: "text", text: "preserve their text", reactions: { "delete-me": "👍", friend: "❤️" }, replyPreview: { senderUid: "delete-me", text: "erase preview" }, card: { fromUid: "delete-me", stable: "keep" }, ts: now });
chats.clientMsgIds.set("delete-me:retry-1", "mine");
chats.clientMsgIds.set("owner:retry-2", "theirs");

proposals.proposals.set("involving-me", { id: "involving-me", kind: "create", shareId: "received-share", eventId: "p1", ownerUid: "owner", fromUid: "delete-me", toUid: "owner", participantUids: ["delete-me", "owner"], current: { date: "2026-07-15", start: "10:00", end: "11:00" }, proposed: { date: "2026-07-15", start: "10:00", end: "11:00" }, status: "pending", chainDepth: 0, ts: now, expiresAt: now });
proposals.proposals.set("unrelated", { id: "unrelated", kind: "create", shareId: "other-share", eventId: "p2", ownerUid: "owner", fromUid: "friend", toUid: "owner", participantUids: ["friend", "owner"], current: { date: "2026-07-15", start: "12:00", end: "13:00" }, proposed: { date: "2026-07-15", start: "12:00", end: "13:00" }, status: "pending", chainDepth: 0, ts: now, expiresAt: now });

moderation.conductByUid.set("delete-me", { version: "2026-07-13", acceptedAt: now });
moderation.reports.set("mine-report", { id: "mine-report", reporterUid: "delete-me", targetType: "user", targetId: "owner", targetUid: "owner", reason: "other", evidence: {}, status: "open", createdAt: now });
moderation.reports.set("about-me", { id: "about-me", reporterUid: "owner", targetType: "user", targetId: "delete-me", targetUid: "delete-me", reason: "other", evidence: { uid: "delete-me" }, status: "open", createdAt: now });
moderation.reports.set("unrelated-report", { id: "unrelated-report", reporterUid: "owner", targetType: "user", targetId: "friend", targetUid: "friend", reason: "other", evidence: { uid: "friend" }, status: "open", createdAt: now });
pushTokens.set("mine-token", { uid: "delete-me", token: "mine-token" });
pushTokens.set("friend-token", { uid: "friend", token: "friend-token" });

assert.equal(validateAccountDeletionConfirmation("delete-me", "wrong")?.status, 400);
assert.equal(validateAccountDeletionConfirmation("delete-me", "delete-me"), null);
const hashes = accountDeletionIdentityHashes("delete-me", "Delete@Example.com");
assert.equal(hashes.subjectHash.length, 24);
assert.equal(hashes.rcUserHash.length, 24);
assert.equal(hashes.emailHash.length, 24);

const bundle = { social, shares, chats, proposals, groups, links, moderation, pushTokens };
const first = applyAccountDeletionInMemory(bundle, "delete-me", now);
assert.ok(first.groupsDisbanded > 0);
assert.equal(groups.groups.get("owned-group")?.disbanded, true);
assert.equal(groups.groups.get("owned-group")?.ownerUid, "deleted_account");
assert.deepEqual(groups.groups.get("owned-group")?.memberUids, []);
assert.equal(groups.groups.get("member-group")?.ownerUid, "owner", "another owner's group survives");
assert.deepEqual(groups.groups.get("member-group")?.memberUids, ["owner", "friend"], "only the deleted membership is removed");
assert.equal(groups.invites.has("owned-invite"), false);
assert.equal(groups.invites.has("keep-invite"), true);

assert.equal(shares.grants.has("owned-share"), false);
assert.deepEqual(shares.grants.get("received-share")?.audience.uids, ["friend"]);
assert.equal(shares.grants.get("owned-group-share")?.status, "revoked", "shares targeting a deleted owner's disbanded group are terminated");
assert.deepEqual(shares.grants.get("owned-group-share")?.audience.uids, []);
assert.equal(shares.events.has("owned-event"), false);
assert.deepEqual(shares.events.get("received-event")?.recipientUids, ["friend"]);
assert.equal(shares.events.has("owned-group-event"), false, "terminated group projections are removed for every former member");
assert.equal(links.links.has("owned-link"), false);
assert.equal(links.links.get("claimed-link")?.claimedByUid, undefined);
assert.equal(proposals.proposals.has("involving-me"), false);
assert.equal(proposals.proposals.has("unrelated"), true);

assert.equal(chats.messages.get("mine")?.senderUid, "deleted_account");
assert.equal(chats.messages.get("mine")?.text, "");
assert.ok(chats.messages.get("mine")?.deletedAt);
assert.equal(chats.messages.get("theirs")?.text, "preserve their text", "another user's authored content is preserved");
assert.deepEqual(chats.messages.get("theirs")?.reactions, { friend: "❤️" });
assert.equal(chats.messages.get("theirs")?.replyPreview?.senderUid, "deleted_account");
assert.equal(chats.clientMsgIds.has("delete-me:retry-1"), false);
assert.equal(chats.clientMsgIds.has("owner:retry-2"), true);
assert.deepEqual(social.inbox.get("friend")?.unreadByChat, { friend_owner: 3 }, "closed chat unread counters are removed without touching unrelated chats");

assert.equal(social.profiles.has("delete-me"), false);
assert.equal(social.profiles.has("friend"), true);
assert.equal(pushTokens.has("mine-token"), false);
assert.equal(pushTokens.has("friend-token"), true);
assert.equal(moderation.conductByUid.has("delete-me"), false);
assert.equal(moderation.reports.has("mine-report"), false);
assert.equal(moderation.reports.has("about-me"), false);
assert.equal(moderation.reports.has("unrelated-report"), true);

const second = applyAccountDeletionInMemory(bundle, "delete-me", "2026-07-13T16:00:00.000Z");
assert.deepEqual(second, {}, "repeating deletion is an idempotent no-op");
assert.equal(chats.messages.get("theirs")?.text, "preserve their text");

// Exercise bounded Firestore deletion with overlapping identities and enough
// owned rows for several pages. Unrelated history must never be downloaded.
const documents = new Map<string, Record<string, string>>();
for (let i = 0; i < 401; i += 1) documents.set(`owned-${i}`, { subjectHash: "mine", rcUserHash: "also-mine" });
documents.set("email-only", { emailHash: "my-email" });
documents.set("revenuecat-only", { rcUserHash: "also-mine" });
for (let i = 0; i < 2500; i += 1) documents.set(`other-${i}`, { subjectHash: "other", emailHash: "" });
let downloaded = 0;
const queriedFields: string[] = [];
const fakeFirestore = {
  collection(name: string) {
    assert.equal(name, "analytics_events");
    return {
      where(field: string, operator: string, value: string) {
        assert.equal(operator, "==");
        assert.ok(value, "empty identities must never match anonymous history");
        queriedFields.push(field);
        return { limit(size: number) {
          assert.ok(size <= 200, "deletion reads stay bounded");
          return { async get() {
            const docs = [...documents].filter(([, data]) => data[field] === value).slice(0, size).map(([id]) => ({ ref: id }));
            downloaded += docs.length;
            return { docs, size: docs.length, empty: !docs.length };
          } };
        } };
      },
    };
  },
  batch() {
    const ids: string[] = [];
    return { delete(id: string) { ids.push(id); }, async commit() { for (const id of ids) documents.delete(id); } };
  },
};
assert.equal(await deleteFirestoreDocumentsByIdentity(fakeFirestore as any, "analytics_events", { subjectHash: "mine", rcUserHash: "also-mine", emailHash: "my-email", missingIdentity: "" }), 403);
assert.equal(downloaded, 403, "only the deleted account's matching documents are read");
assert.equal(documents.size, 2500, "other accounts and anonymous records survive");
assert.ok(!queriedFields.includes("missingIdentity"));
assert.equal(await deleteFirestoreDocumentsByIdentity(fakeFirestore as any, "analytics_events", { subjectHash: "mine", rcUserHash: "also-mine", emailHash: "my-email" }), 0, "Firestore deletion is idempotent");

const source = fs.readFileSync(new URL("../server.ts", import.meta.url), "utf8");
assert.match(source, /app\.post\("\/api\/account\/delete-data",\s*socialLimit,\s*requireAppUser/, "account deletion requires Firebase authentication");
assert.match(source, /validateAccountDeletionConfirmation\(user\.uid, confirmUid\)/, "the endpoint requires confirmUid to equal the authenticated uid");
for (const collection of ["social_profiles", "social_handles", "social_contact_index", "social_connections", "social_inbox", "share_groups", "group_invites", "chat_threads", "chat_messages", "chat_send_dedupe", "share_grants", "share_offers", "share_events", "share_tombstones", "share_audit", "share_links", "share_create_locks", "share_proposals", "push_tokens", "analytics_events", "analytics_test_identities", "moderation_conduct", "moderation_reports"]) {
  assert.match(source, new RegExp(`\\"${collection}\\"`), `${collection} is covered by account deletion`);
}

console.log("account deletion self-test passed");
process.exit(0);
