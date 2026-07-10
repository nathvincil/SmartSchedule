import assert from "node:assert/strict";
import type { SchedEvent, SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyGroupCreateInMemory,
  applyGroupDisbandInMemory,
  applyGroupInviteInMemory,
  applyGroupJoinInMemory,
  applyGroupKickInMemory,
  applyGroupLeaveInMemory,
  applyShareCreateInMemory,
  applyShareMutateInMemory,
  applyShareReprojectInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  createGroupMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  listMyGroupsInMemory,
  previewGroupInviteInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: false, icsFeed: false },
  limits: { maxRecipientsPerShare: 20, maxEventsPerShare: 20, maxActiveSharesFree: 1 },
};

const social = createSocialMemoryState();
const shares = createShareMemoryState();
const groups = createGroupMemoryState();
for (const uid of ["owner", "friend", "third"]) upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid });
applySocialConnectInMemory(social, "owner", "friend");
applySocialConnectInMemory(social, "friend", "owner");

assert.equal(applyGroupCreateInMemory(groups, { uid: "owner", tier: "free" }, { name: "Team" }).body.error, "upgrade_required", "free cannot create groups");
const created = applyGroupCreateInMemory(groups, { uid: "owner", tier: "plus" }, { name: "Team" });
assert.equal(created.status, 200);
const groupId = created.body.group.groupId;

const invite = applyGroupInviteInMemory(groups, { uid: "owner", tier: "plus" }, { groupId, maxUses: 2 });
assert.equal(invite.status, 200);
assert.match(invite.body.url, /\/g\//, "group invite returns web URL");
const preview = previewGroupInviteInMemory(groups, social, invite.body.url);
assert.equal(preview.status, 200);
assert.deepEqual(Object.keys(preview.body).sort(), ["expiresAt", "groupName", "memberCount", "ok", "ownerName", "usesLeft"].sort(), "group preview exposes only public invite metadata");

const joined = applyGroupJoinInMemory(groups, shares, { uid: "friend", tier: "free" }, { token: invite.body.invite.token });
assert.equal(joined.status, 200);
assert.ok(groups.groups.get(groupId)?.memberUids.includes("friend"), "join adds member without requiring all-member connections");

const ownerGroups = listMyGroupsInMemory(groups, social, "owner");
assert.equal(ownerGroups.status, 200);
assert.equal(ownerGroups.body.groups.length, 1, "owner sees the group they created");
assert.equal(ownerGroups.body.groups[0].isOwner, true);
assert.equal(ownerGroups.body.groups[0].members.length, 2, "member list includes owner + joined friend");
const friendGroups = listMyGroupsInMemory(groups, social, "friend");
assert.equal(friendGroups.body.groups[0].isOwner, false, "joined member is not flagged as owner");
const strangerGroups = listMyGroupsInMemory(groups, social, "third");
assert.equal(strangerGroups.body.groups.length, 0, "a non-member sees no groups");

const event: SchedEvent = { id: "shift", title: "Shift", category: "work", date: "2026-07-12", start: "09:00", end: "17:00" };
const share = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, {
  audience: { groupId, uids: groups.groups.get(groupId)?.memberUids.filter((uid: string) => uid !== "owner") },
  filter: { categories: ["work"] },
  permissions: { edit: false, del: false },
  autoSync: true,
}, config, { shareId: "group_share" });
assert.equal(share.status, 200);
shares.ownerEvents.set("owner", [event]);
applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, { shareId: "group_share", events: [event] }, config, { skipDebounce: true, nowMs: 1 });
assert.ok(shares.events.get("group_share__shift")?.recipientUids.includes("friend"), "group share projection includes joined member");

const kicked = applyGroupKickInMemory(groups, shares, { uid: "owner", tier: "plus" }, { groupId, uid: "friend" });
assert.equal(kicked.status, 200);
assert.equal(groups.groups.get(groupId)?.memberUids.includes("friend"), false, "kick removes member");
assert.equal(shares.events.get("group_share__shift")?.recipientUids.includes("friend"), false, "kick removes recipient from projections");
assert.ok(shares.tombstones.get("group_share__shift"), "kick writes tombstone for removed member");

assert.equal(applyGroupLeaveInMemory(groups, shares, { uid: "owner", tier: "plus" }, { groupId }).status, 200, "owner can leave/disband when alone");
const group2 = applyGroupCreateInMemory(groups, { uid: "owner", tier: "pro" }, { name: "Project" }).body.group.groupId;
assert.equal(applyGroupDisbandInMemory(groups, shares, social, { uid: "owner", tier: "pro" }, { groupId: group2 }).status, 200, "owner can disband");
assert.equal(listMyGroupsInMemory(groups, social, "owner").body.groups.some((g: any) => g.groupId === group2), false, "a disbanded group is excluded from the list");

// Regression: group members never go through 1:1 connect/accept (plan: "those
// invites don't need all users to follow each other or be added"). A group
// share/mutate/propose must work for a member who has NO prior connection
// record with the owner at all — only an EXPLICIT block should exclude them.
{
  const social2 = createSocialMemoryState();
  const shares2 = createShareMemoryState();
  const groups2 = createGroupMemoryState();
  for (const uid of ["owner", "stranger"]) upsertSocialProfileInMemory(social2, uid, { displayName: uid, handle: uid });
  // Deliberately NO applySocialConnectInMemory between owner and stranger.

  const group2 = applyGroupCreateInMemory(groups2, { uid: "owner", tier: "plus" }, { name: "Study group" }).body.group.groupId;
  const invite2 = applyGroupInviteInMemory(groups2, { uid: "owner", tier: "plus" }, { groupId: group2, maxUses: 5 });
  const joinedStranger = applyGroupJoinInMemory(groups2, shares2, { uid: "stranger", tier: "free" }, { token: invite2.body.invite.token });
  assert.equal(joinedStranger.status, 200, "a never-connected user can still join via invite token");

  const event2: SchedEvent = { id: "lecture", title: "Lecture", category: "school", date: "2026-07-12", start: "10:00", end: "11:00" };
  const groupShare = applyShareCreateInMemory(shares2, social2, { uid: "owner", tier: "plus" }, {
    audience: { groupId: group2, uids: ["stranger"] },
    filter: { categories: ["school"] },
    permissions: { edit: true, del: false },
    autoSync: true,
  }, config, { shareId: "group_share_2" });
  assert.equal(groupShare.status, 200, "REGRESSION: creating a group share must NOT require a prior 1:1 connection with each member");

  shares2.ownerEvents.set("owner", [event2]);
  applyShareReprojectInMemory(shares2, { uid: "owner", tier: "plus" }, { shareId: "group_share_2", events: [event2] }, config, { skipDebounce: true, nowMs: 1 });
  assert.ok(shares2.events.get("group_share_2__lecture")?.recipientUids.includes("stranger"), "never-connected group member still receives the projection");

  // Now an explicit block between them must still cut the member off, even
  // though they were never "accepted" in the first place.
  applySocialConnectionActionInMemory(social2, "owner", socialPairId("owner", "stranger"), "block");
  const blockedMutate = applyShareMutateInMemory(shares2, social2, { uid: "stranger", tier: "free" }, { shareId: "group_share_2", eventId: "lecture", op: "edit", patch: { title: "Hijacked" } }, config);
  assert.equal(blockedMutate.status, 410, "an explicit block still cuts off a never-connected group member");
}

console.log("share group self-test passed");
process.exit(0);
