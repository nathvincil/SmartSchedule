// Deterministic test of the planner-in-chat ROUTER (applyChatPlannerResultInMemory)
// and its candidate helper. The AI call itself is not exercised here — the router
// is the security-critical part: it must turn a canned planner result into real,
// confirm-gated proposals, drop anything outside the pair's shared events, and
// never touch a calendar directly.
import assert from "node:assert/strict";
import type { SchedEvent, SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyChatPlannerResultInMemory,
  applyChatSendInMemory,
  applyShareCreateInMemory,
  applyShareProposalRespondInMemory,
  applyShareReprojectInMemory,
  applyShareRespondInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createProposalMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  sharedEventsForPairInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: false, proposals: true, plannerChat: true, icsFeed: false },
  limits: { maxRecipientsPerShare: 10, maxEventsPerShare: 20, maxActiveSharesFree: 1 },
};

function seed() {
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  const proposals = createProposalMemoryState();
  const chat = createChatMemoryState();
  const groups = createGroupMemoryState();
  for (const uid of ["maya", "jordan"]) upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid });
  applySocialConnectInMemory(social, "maya", "jordan");
  applySocialConnectInMemory(social, "jordan", "maya");
  const shift: SchedEvent = { id: "shift", title: "Shift", category: "work", date: "2026-07-13", start: "09:00", end: "17:00" };
  applyShareCreateInMemory(shares, social, { uid: "maya", tier: "plus" }, { audience: { uids: ["jordan"] }, filter: { categories: ["work"] }, permissions: { edit: false, del: false }, autoSync: true }, config, { shareId: "s1" });
  applyShareRespondInMemory(shares, social, { uid: "jordan" }, { shareId: "s1", action: "accept" });
  shares.ownerEvents.set("maya", [shift]);
  applyShareReprojectInMemory(shares, { uid: "maya", tier: "plus" }, { shareId: "s1", events: [shift] }, config, { skipDebounce: true, nowMs: 1 });
  // Warm the DM thread so the planner card has somewhere to land.
  const warm = applyChatSendInMemory(social, chat, groups, { uid: "jordan", tier: "pro" }, { toUid: "maya", text: "hi", clientMsgId: "w1" }, { now: "2026-07-11T08:00:00.000Z" });
  return { social, shares, proposals, chat, groups, chatId: warm.body.thread.chatId };
}

// sharedEventsForPairInMemory sees the shared shift from BOTH directions.
{
  const { shares } = seed();
  const fromMaya = sharedEventsForPairInMemory(shares, "maya", "jordan");
  const fromJordan = sharedEventsForPairInMemory(shares, "jordan", "maya");
  assert.equal(fromMaya.length, 1, "the shared shift is a coordination candidate");
  assert.equal(fromMaya[0].ownerUid, "maya");
  assert.equal(fromJordan.length, 1, "candidate set is symmetric regardless of arg order");
}

// Happy path: one valid proposal + one target OUTSIDE the pair's shares → the
// second is dropped, and only the valid one becomes a real proposal.
{
  const { social, shares, proposals, chat, chatId } = seed();
  const routed = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: "jordan", tier: "pro" }, {
    chatId,
    reply: "Here's a plan to push your Monday shift later.",
    proposals: [
      { shareId: "s1", eventId: "shift", proposed: { date: "2026-07-13", start: "12:00", end: "20:00" }, note: "push later" },
      { shareId: "s1", eventId: "not-a-real-event", proposed: { date: "2026-07-13", start: "10:00", end: "11:00" } },
    ],
  }, { now: "2026-07-11T09:00:00.000Z" });
  assert.equal(routed.status, 200);
  assert.equal(routed.body.proposals.length, 1, "only the in-share target became a proposal");
  assert.equal(routed.body.skipped.length, 1, "the out-of-share target was skipped");
  assert.equal(routed.body.message.type, "planner", "a planner summary card is posted");
  assert.equal(routed.body.message.card.kind, "planner");
  assert.equal(routed.body.message.card.created, 1);
  assert.equal(routed.body.message.card.skipped, 1);
  assert.deepEqual(routed.body.message.card.proposalIds, [routed.body.proposals[0].id]);
  // The counterparty (maya, the share owner) gets a pending proposal to accept.
  assert.equal(social.inbox.get("maya")?.pendingProposals, 1, "the owner has one pending reschedule to confirm");
  // The planner summary sits ABOVE the proposal card (earlier ts).
  const proposalCard = [...chat.messages.values()].find((m: any) => m.type === "proposal");
  assert.ok(proposalCard, "the created proposal also has its own actionable card");
  assert.ok(routed.body.message.ts < proposalCard.ts, "planner summary renders above the proposal it generated");

  // And the confirm-gate still works: maya accepting actually moves her event.
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "maya", tier: "plus" }, { pid: routed.body.proposals[0].id, action: "accept" }, config);
  assert.equal(accepted.status, 200);
  assert.equal(shares.ownerEvents.get("maya")?.[0].start, "12:00", "planner-generated proposal, once accepted, moves the real event");
}

// A group thread is rejected — v1 is 1:1 only.
{
  const { social, shares, proposals, chat, groups } = seed();
  // Fabricate a group thread by sending into a group (uses ensureThread with kind group).
  const groupState = createGroupMemoryState();
  const groupCreate = (await import("../server.ts")).applyGroupCreateInMemory(groupState, { uid: "maya", tier: "plus" }, { name: "Squad" });
  const gid = groupCreate.body.group.groupId;
  (await import("../server.ts")).applyGroupJoinInMemory(groupState, shares, { uid: "jordan", tier: "free" }, { token: (await import("../server.ts")).applyGroupInviteInMemory(groupState, { uid: "maya", tier: "plus" }, { groupId: gid }).body.invite.token });
  const gsend = applyChatSendInMemory(social, chat, groupState, { uid: "maya", tier: "plus" }, { groupId: gid, text: "hey team", clientMsgId: "g1" });
  const groupChatId = gsend.body.thread.chatId;
  const routed = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: "maya", tier: "pro" }, { chatId: groupChatId, reply: "x", proposals: [] });
  assert.equal(routed.status, 400);
  assert.equal(routed.body.error, "planner_dm_only", "planner-in-chat is DM-only in v1");
}

// A non-participant cannot drive planning in someone else's thread.
{
  const { social, shares, proposals, chat, chatId } = seed();
  upsertSocialProfileInMemory(social, "stranger", { displayName: "stranger", handle: "stranger" });
  const routed = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: "stranger", tier: "pro" }, { chatId, reply: "x", proposals: [{ shareId: "s1", eventId: "shift", proposed: { date: "2026-07-13", start: "13:00", end: "21:00" } }] });
  assert.equal(routed.status, 404);
  assert.equal(routed.body.error, "chat_not_found");
}

// A block severs it: the proposal is skipped, nothing is created, calendar untouched.
{
  const { social, shares, proposals, chat, chatId } = seed();
  applySocialConnectionActionInMemory(social, "maya", socialPairId("maya", "jordan"), "block");
  const routed = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: "jordan", tier: "pro" }, {
    chatId,
    reply: "trying to move it",
    proposals: [{ shareId: "s1", eventId: "shift", proposed: { date: "2026-07-13", start: "13:00", end: "21:00" } }],
  });
  assert.equal(routed.status, 200);
  assert.equal(routed.body.proposals.length, 0, "a blocked pair gets no proposals created");
  assert.equal(routed.body.skipped.length, 1, "the attempt is recorded as skipped, not applied");
  assert.equal(shares.ownerEvents.get("maya")?.[0].start, "09:00", "the owner's event is untouched");
}

console.log("chat planner self-test passed");
process.exit(0);
