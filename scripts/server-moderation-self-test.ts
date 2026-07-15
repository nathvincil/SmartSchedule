import assert from "node:assert/strict";
import fs from "node:fs";
import type { SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  SERVER_COMMUNITY_CONDUCT_VERSION,
  acceptModerationConductInMemory,
  applyChatSendInMemory,
  applyShareCreateInMemory,
  applyShareRespondInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  blockModerationUserInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createModerationMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  listSharesMineInMemory,
  listSocialConnectionsInMemory,
  moderateSocialPostText,
  moderationConductAcceptedInMemory,
  socialPairId,
  severBlockedSharesInMemory,
  submitModerationReportInMemory,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const sharingConfig: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: true, icsFeed: false },
  limits: { maxRecipientsPerShare: 10, maxEventsPerShare: 100, maxActiveSharesFree: 1 },
};

const moderation = createModerationMemoryState();
assert.equal(moderationConductAcceptedInMemory(moderation, "alice"), false);
assert.equal(acceptModerationConductInMemory(moderation, "alice", "stale-version").status, 400);
const accepted = acceptModerationConductInMemory(moderation, "alice", SERVER_COMMUNITY_CONDUCT_VERSION, "2026-07-13T10:00:00.000Z");
assert.equal(accepted.status, 200);
assert.equal(accepted.body.acceptedVersion, SERVER_COMMUNITY_CONDUCT_VERSION);
assert.equal(moderationConductAcceptedInMemory(moderation, "alice"), true);
const acceptedAgain = acceptModerationConductInMemory(moderation, "alice", SERVER_COMMUNITY_CONDUCT_VERSION, "2026-07-13T11:00:00.000Z");
assert.equal(acceptedAgain.body.acceptedAt, accepted.body.acceptedAt, "conduct acceptance is idempotent for one policy version");

assert.deepEqual(moderateSocialPostText("chat_message", " hello "), { allowed: true, text: "hello", surface: "chat_message" });
assert.equal(moderateSocialPostText("chat_reaction", "👍").allowed, true);
assert.equal(moderateSocialPostText("chat_message", "kys").allowed, false, "unambiguously unsafe content is blocked");
assert.equal(moderateSocialPostText("unknown", "hello").error, "invalid_moderation_surface");
assert.equal(moderateSocialPostText("group_name", "x".repeat(4001)).error, "invalid_social_post");

const social = createSocialMemoryState();
const groups = createGroupMemoryState();
const chats = createChatMemoryState();
for (const uid of ["alice", "bob", "carol", "hidden"]) {
  upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid === "hidden" ? "hidden_user" : uid, ...(uid === "hidden" ? { discoverableByHandle: false } : {}) });
}
applySocialConnectInMemory(social, "alice", "bob");
applySocialConnectInMemory(social, "bob", "alice");
const sent = applyChatSendInMemory(social, chats, groups, { uid: "alice", tier: "pro" }, { toUid: "bob", text: "Visible evidence", clientMsgId: "moderation-1" });
assert.equal(sent.status, 200);
const messageId = sent.body.message.id;

const messageReport = submitModerationReportInMemory(moderation, social, groups, chats, "bob", {
  targetType: "message",
  targetId: messageId,
  reason: "harassment",
  details: "Please review this message",
});
assert.equal(messageReport.status, 200);
const storedMessageReport = moderation.reports.get(messageReport.body.reportId)!;
assert.equal(storedMessageReport.evidence.text, "Visible evidence", "message evidence is captured server-side");
assert.equal(storedMessageReport.reporterUid, "bob");

assert.equal(submitModerationReportInMemory(moderation, social, groups, chats, "carol", {
  targetType: "message",
  targetId: messageId,
  reason: "other",
}).status, 404, "non-members cannot report or probe an arbitrary message");
assert.equal(submitModerationReportInMemory(moderation, social, groups, chats, "alice", {
  targetType: "user",
  targetId: "hidden",
  reason: "other",
}).status, 404, "a hidden unrelated profile is not reportable by uid probing");

groups.groups.set("group-visible", {
  groupId: "group-visible",
  name: "Visible group",
  ownerUid: "alice",
  memberUids: ["alice", "carol", "hidden"],
  memberMeta: {
    alice: { role: "owner", joinedAt: "2026-07-13T10:00:00.000Z" },
    carol: { role: "member", joinedAt: "2026-07-13T10:00:00.000Z" },
    hidden: { role: "member", joinedAt: "2026-07-13T10:00:00.000Z" },
  },
  createdAt: "2026-07-13T10:00:00.000Z",
  updatedAt: "2026-07-13T10:00:00.000Z",
});
assert.equal(submitModerationReportInMemory(moderation, social, groups, chats, "carol", {
  targetType: "group",
  targetId: "group-visible",
  reason: "spam_or_scam",
}).status, 200, "a current member can report their group");
assert.equal(submitModerationReportInMemory(moderation, social, groups, chats, "carol", {
  targetType: "user",
  targetId: "hidden",
  reason: "privacy_or_impersonation",
}).status, 200, "shared group membership establishes strict user visibility");

const blocked = blockModerationUserInMemory(social, groups, chats, "bob", "alice", "2026-07-13T12:00:00.000Z");
assert.equal(blocked.status, 200);
assert.equal(listSocialConnectionsInMemory(social, "bob").length, 0);
const unblocked = applySocialConnectionActionInMemory(social, "bob", socialPairId("alice", "bob"), "unblock");
assert.equal(unblocked.httpStatus, 200, "moderation block uses the existing social pair and existing unblock action");

// Blocking is also a calendar-access revocation. Active grants in either direction must
// disappear and create the same recipient tombstones as an explicit leave/revoke.
const shareSocial = createSocialMemoryState();
const shares = createShareMemoryState();
for (const uid of ["owner", "recipient"]) upsertSocialProfileInMemory(shareSocial, uid, { displayName: uid, handle: uid });
applySocialConnectInMemory(shareSocial, "owner", "recipient");
applySocialConnectInMemory(shareSocial, "recipient", "owner");
assert.equal(applyShareCreateInMemory(shares, shareSocial, { uid: "owner", tier: "plus" }, {
  audience: { uids: ["recipient"] },
  filter: { categories: ["work"] },
  events: [{ id: "blocked-event", title: "Shared shift", category: "work", date: "2026-07-15", start: "09:00", end: "10:00" }],
}, sharingConfig, { shareId: "block-share" }).status, 200);
assert.equal(applyShareRespondInMemory(shares, shareSocial, { uid: "recipient" }, { shareId: "block-share", action: "accept" }).status, 200);
assert.equal(listSharesMineInMemory(shares, shareSocial, "recipient").received.length, 1);
blockModerationUserInMemory(shareSocial, createGroupMemoryState(), createChatMemoryState(), "recipient", "owner");
assert.equal(severBlockedSharesInMemory(shares, shareSocial, "recipient", "owner"), 1, "block severs the active share grant");
assert.equal(listSharesMineInMemory(shares, shareSocial, "recipient").received.length, 0, "blocked owner no longer appears in the recipient share hub");
assert.equal([...shares.tombstones.values()].some((item) => item.recipientUids.includes("recipient")), true, "block emits a projection tombstone for native cleanup");

const source = fs.readFileSync(new URL("../server.ts", import.meta.url), "utf8");
for (const path of [
  "/api/moderation/conduct/accept",
  "/api/moderation/report",
  "/api/moderation/block",
]) {
  assert.match(source, new RegExp(`app\\.post\\(\\"${path.replaceAll("/", "\\/")}\\",\\s*socialLimit,\\s*requireAppUser`), `${path} is authenticated`);
}
assert.match(source, /app\.post\("\/api\/moderation\/preflight",\s*requireAppUser,\s*moderationLimit/, "preflight authenticates before applying its per-user limiter");
assert.match(source, /const moderationLimit = rateLimit\([\s\S]{0,500}uid:\$\{uid\}/, "moderation traffic is isolated by signed-in user rather than shared IP");
assert.match(source, /screened\.error === "content_not_allowed"[\s\S]{0,120}allowed: false/, "policy rejections use the stable preflight response contract");
assert.match(source, /\/api\/chat\/send[\s\S]{0,700}enforceModeratedMutation\(user, "chat_message"/, "chat sends enforce conduct and content preflight");
assert.match(source, /\/api\/chat\/react[\s\S]{0,900}enforceModerationConduct\(user\)[\s\S]{0,500}enforceModeratedMutation\(user, "chat_reaction"/, "chat reactions enforce conduct and content preflight");
assert.match(source, /\/api\/group\/create[\s\S]{0,700}enforceGroupModeration/, "group creation is moderated authoritatively");
assert.match(source, /\/api\/group\/update[\s\S]{0,700}enforceGroupModeration/, "group updates are moderated authoritatively");

console.log("server moderation self-test passed");
process.exit(0);
