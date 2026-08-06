// End-to-end simulation of a realistic user session across the whole sharing
// surface built this session: connect, chat back-and-forth, a reschedule
// proposal negotiated inside that conversation, a group formed and shared
// with, and a share link handed to a friend who hasn't installed yet.
// This isn't testing one function in isolation — it's walking the same story
// a real pair (and later trio) of users would live through, to catch any
// cross-feature interaction bug unit tests miss.
import assert from "node:assert/strict";
import type { SchedEvent, SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyChatPlannerResultInMemory,
  applyChatReactInMemory,
  applyChatSendInMemory,
  applyGroupCreateInMemory,
  applyGroupInviteInMemory,
  applyGroupJoinInMemory,
  applyShareCreateInMemory,
  applyShareLinkCreateInMemory,
  applyShareMutateInMemory,
  applyShareProposalRespondInMemory,
  applyShareProposeInMemory,
  applyShareReprojectInMemory,
  applyShareRespondInMemory,
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  claimShareLinkInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createProposalMemoryState,
  createShareLinkMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  listChatMessagesInMemory,
  listChatThreadsInMemory,
  listMyGroupsInMemory,
  previewShareLinkInMemory,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: false, icsFeed: true },
  limits: { maxRecipientsPerShare: 50, maxEventsPerShare: 2000, maxActiveSharesFree: 1 },
};

const social = createSocialMemoryState();
const shares = createShareMemoryState();
const chat = createChatMemoryState();
const proposals = createProposalMemoryState();
const groups = createGroupMemoryState();
const links = createShareLinkMemoryState();

// ── Act 1: Maya and Jordan meet, connect, and Maya shares her work calendar ──
for (const [uid, displayName] of [["maya", "Maya Chen"], ["jordan", "Jordan Lee"], ["priya", "Priya Patel"]] as const) {
  upsertSocialProfileInMemory(social, uid, { displayName, handle: uid });
}
assert.equal(applySocialConnectInMemory(social, "maya", "jordan").httpStatus, 200, "Maya sends Jordan a connection request");
assert.equal(applySocialConnectInMemory(social, "jordan", "maya").httpStatus, 200, "Jordan accepts");

const workShift: SchedEvent = { id: "shift-mon", title: "Retail shift", category: "work", date: "2026-07-13", start: "09:00", end: "17:00" };
const created = applyShareCreateInMemory(shares, social, { uid: "maya", tier: "plus" }, {
  audience: { uids: ["jordan"] }, filter: { categories: ["work"] }, permissions: { edit: false, del: false }, autoSync: true,
}, config, { shareId: "maya-work" });
assert.equal(created.status, 200, "Maya creates a work-schedule share for Jordan");
assert.equal(applyShareRespondInMemory(shares, social, { uid: "jordan" }, { shareId: "maya-work", action: "accept" }).status, 200, "Jordan accepts the share");
shares.ownerEvents.set("maya", [workShift]);
applyShareReprojectInMemory(shares, { uid: "maya", tier: "plus" }, { shareId: "maya-work", events: [workShift] }, config, { skipDebounce: true, nowMs: 1 });
assert.ok(shares.events.get("maya-work__shift-mon")?.recipientUids.includes("jordan"), "Jordan's projection includes the shift");

// ── Act 2: they chat about it, react, and Jordan proposes a different time ──
const hey = applyChatSendInMemory(social, chat, groups, { uid: "jordan", tier: "plus" }, { toUid: "maya", text: "hey! saw you added your work shifts", clientMsgId: "m1" }, { now: "2026-07-11T09:00:00.000Z" });
assert.equal(hey.status, 200, "Jordan opens the conversation");
const reply = applyChatSendInMemory(social, chat, groups, { uid: "maya", tier: "plus" }, { toUid: "jordan", text: "yep! monday's a long one", replyToId: hey.body.message.id, clientMsgId: "m2" }, { now: "2026-07-11T09:01:00.000Z" });
assert.equal(reply.body.message.replyPreview.text, "hey! saw you added your work shifts", "reply preview is attached correctly");
assert.equal(applyChatReactInMemory(chat, { uid: "jordan", tier: "plus" }, { messageId: reply.body.message.id, emoji: "❤️" }).status, 200, "Jordan reacts to Maya's reply");

const threadId = hey.body.thread.chatId;
const proposeResult = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "jordan", tier: "plus" }, {
  shareId: "maya-work", eventId: "shift-mon", proposed: { date: "2026-07-13", start: "12:00", end: "20:00" }, note: "can we push it later? I have an appointment",
}, { now: "2026-07-11T09:02:00.000Z" });
assert.equal(proposeResult.status, 200, "Jordan proposes a new time for the shift, right from the chat");
const proposalId = proposeResult.body.proposal.id;

const messagesForMaya = listChatMessagesInMemory(chat, { uid: "maya", tier: "plus" }, { chatId: threadId });
assert.equal(messagesForMaya.status, 200);
const proposalCard = messagesForMaya.body.messages.find((m: any) => m.type === "proposal");
assert.ok(proposalCard, "the proposal shows up as a card in Maya's chat feed");
assert.equal(proposalCard.card.proposalId, proposalId);
assert.equal(proposalCard.card.proposed.start, "12:00", "the card carries the full proposed time inline — no extra round trip needed to render it");
assert.equal(proposalCard.card.status, "pending");

const accepted = applyShareProposalRespondInMemory(
  shares,
  social,
  proposals,
  chat,
  { uid: "maya", tier: "plus" },
  { pid: proposalId, action: "accept" },
  config,
  { now: "2026-07-11T09:03:00.000Z" },
);
assert.equal(accepted.status, 200, "Maya accepts Jordan's proposed time");
assert.equal(shares.ownerEvents.get("maya")?.[0].start, "12:00", "the canonical event actually moved");
const cardAfterAccept = listChatMessagesInMemory(chat, { uid: "jordan", tier: "plus" }, { chatId: threadId }).body.messages.find((m: any) => m.type === "proposal");
assert.equal(cardAfterAccept.card.status, "accepted", "the chat card reflects the resolved status for the other participant too");

// ── Act 2.5: Maya (Pro) uses the in-chat planner to coordinate. Its output is
// routed as canned here (the AI itself is exercised in chat-planner-self-test);
// this proves planner-in-chat composes with the live thread + proposal system. ──
const plannerRun = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: "maya", tier: "pro" }, {
  chatId: threadId,
  reply: "Here's a plan to shift your Monday shift back to the morning.",
  proposals: [{ shareId: "maya-work", eventId: "shift-mon", proposed: { date: "2026-07-13", start: "08:00", end: "16:00" }, note: "planner: earlier start" }],
}, { now: "2026-07-11T09:05:00.000Z" });
assert.equal(plannerRun.status, 200, "Maya's Pro planner-in-chat run succeeds");
assert.equal(plannerRun.body.message.type, "planner", "it posts a planner summary card");
assert.equal(plannerRun.body.proposals.length, 1, "and turns its suggestion into a real, confirm-gated proposal");
const plannerProposalId = plannerRun.body.proposals[0].id;
assert.equal(proposals.proposals.get(plannerProposalId)?.status, "pending", "the planner-generated proposal awaits the other side's confirm — no silent write");
assert.equal(shares.ownerEvents.get("maya")?.[0].start, "12:00", "Maya's calendar is unchanged until Jordan accepts");
// Jordan confirms it, and only THEN does the event move.
const plannerAccept = applyShareProposalRespondInMemory(
  shares,
  social,
  proposals,
  chat,
  { uid: "jordan", tier: "plus" },
  { pid: plannerProposalId, action: "accept" },
  config,
  { now: "2026-07-11T09:06:00.000Z" },
);
assert.equal(plannerAccept.status, 200, "Jordan accepts the planner's proposal");
assert.equal(shares.ownerEvents.get("maya")?.[0].start, "08:00", "planner-in-chat → proposal → accept moves the real event, dual-confirmed");

// ── Act 3: Maya starts a study group, invites Priya, and shares a group calendar ──
const groupCreate = applyGroupCreateInMemory(groups, { uid: "maya", tier: "plus" }, { name: "Weekend Study Group" });
assert.equal(groupCreate.status, 200, "Maya creates a group");
const groupId = groupCreate.body.group.groupId;
const invite = applyGroupInviteInMemory(groups, { uid: "maya", tier: "plus" }, { groupId, maxUses: 10 });
assert.equal(invite.status, 200);
// Priya has never 1:1-connected with Maya at all — proving groups don't require it.
const joined = applyGroupJoinInMemory(groups, shares, social, { uid: "priya", tier: "free" }, { token: invite.body.invite.token });
assert.equal(joined.status, 200, "Priya joins via the invite link despite never having connected with Maya");

const studySession: SchedEvent = { id: "study-1", title: "Library session", category: "school", date: "2026-07-14", start: "14:00", end: "17:00" };
const groupShare = applyShareCreateInMemory(shares, social, { uid: "maya", tier: "plus" }, {
  audience: { groupId, uids: [joined.body.group.memberUids.find((u: string) => u !== "maya")] },
  filter: { categories: ["school"] }, permissions: { edit: true, del: false }, autoSync: true,
}, config, { shareId: "study-share" });
assert.equal(groupShare.status, 200, "REGRESSION CHECK: group share creation must not require prior 1:1 connection with each member");
shares.ownerEvents.set("maya", [...shares.ownerEvents.get("maya")!, studySession]);
applyShareReprojectInMemory(shares, { uid: "maya", tier: "plus" }, { shareId: "study-share", events: shares.ownerEvents.get("maya")! }, config, { skipDebounce: true, nowMs: 2 });
assert.ok(shares.events.get("study-share__study-1")?.recipientUids.includes("priya"), "Priya receives the group study session in her projection");

const mayaGroups = listMyGroupsInMemory(groups, social, "maya");
assert.equal(mayaGroups.body.groups.length, 1);
assert.equal(mayaGroups.body.groups[0].members.length, 2, "the group roster shows both Maya and Priya");

// ── Act 4: Maya generates a share link for Devon, a friend who hasn't installed Fasti yet ──
const shareLink = applyShareLinkCreateInMemory(links, shares, { uid: "maya", tier: "plus" }, { shareId: "maya-work", kind: "invite" });
assert.equal(shareLink.status, 200, "Maya generates an invite link for the work-share to hand to Devon over text");
const linkPreview = previewShareLinkInMemory(links, shares, social, shareLink.body.token);
assert.equal(linkPreview.status, 200);
assert.equal(linkPreview.body.eventCount, 1, "the public preview shows the share's event count with no auth required");
upsertSocialProfileInMemory(social, "devon", { displayName: "Devon Ray", handle: "devon" });
const claimed = claimShareLinkInMemory(links, shares, social, { uid: "devon", tier: "free" }, { tokenOrCode: shareLink.body.claimCode });
assert.equal(claimed.status, 200, "Devon installs Fasti later, opens the link, and claims the share");
assert.ok(shares.grants.get("maya-work")?.audience.uids.includes("devon"), "Devon is now a recipient of Maya's work share");
assert.ok(social.connections.get(socialPairId("maya", "devon")), "claiming a link also establishes the social connection, so Devon shows up in Maya's People hub");

// ── Act 5: a falling-out — Jordan blocks Maya mid-conversation; everything must stop cleanly, with no leak ──
assert.equal(applySocialConnectionActionInMemory(social, "jordan", socialPairId("maya", "jordan"), "block").httpStatus, 200);
const blockedSend = applyChatSendInMemory(social, chat, groups, { uid: "maya", tier: "plus" }, { toUid: "jordan", text: "hey you there?", clientMsgId: "m3" });
assert.equal(blockedSend.status, 200, "a message into a blocked pair is still success-shaped");
assert.equal(blockedSend.body.skipped, true, "...but is silently dropped, not delivered");
const blockedPropose = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "maya", tier: "plus" }, {
  shareId: "maya-work", eventId: "shift-mon", proposed: { date: "2026-07-14", start: "09:00", end: "17:00" },
}, { now: "2026-07-11T10:00:00.000Z" });
assert.equal(blockedPropose.status, 403, "Maya can no longer propose reschedules to a blocked Jordan");
assert.equal(blockedPropose.body.error, "share_forbidden");
const blockedMutate = applyShareMutateInMemory(shares, social, { uid: "jordan", tier: "plus" }, { shareId: "maya-work", eventId: "shift-mon", op: "edit", patch: { title: "hijacked" } }, config);
assert.equal(blockedMutate.status, 410, "and a blocked Jordan can no longer touch the shared event at all");
assert.notEqual(shares.ownerEvents.get("maya")?.[0].title, "hijacked", "the canonical event was never touched");

console.log("sharing conversation simulation passed — 6 acts (connect, chat+proposal, planner-in-chat, groups, links, block), 4 users, no cross-feature issues found");
process.exit(0);
