// Deterministic test of the planner-in-chat ROUTER (applyChatPlannerResultInMemory)
// and its candidate helper. The AI call itself is not exercised here — the router
// is the security-critical part: it must turn a canned planner result into real,
// confirm-gated proposals, drop anything outside the pair's shared events, and
// never touch a calendar directly.
import assert from "node:assert/strict";
import type { SchedEvent, SharingConfig } from "../src/lib/types";
import { proposalMessageForViewer } from "../src/lib/chat";
import { looksLikeFastiScheduleText, sanitizePlannerChatDisplayText, safeEventTitleForDisplay, safePersonNameForDisplay } from "../src/lib/userFacingText";
import { PLANNER_CHAT_CLIENT_TIMEOUT_MS } from "../src/lib/plannerChat";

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
  acceptedProposalCreateEvent,
  addDaysToISODate,
  acceptedGroupPlanEventsForSubmittedIds,
  buildPlannerChatConversationContents,
  chatPushSenderLabel,
  createChatMemoryState,
  createGroupMemoryState,
  createProposalMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  eventBusyIntervals,
  findPlannerOverlapConflict,
  findCommonFreeSlots,
  inferAcceptedGroupPlanDurationEdits,
  listChatMessagesInMemory,
  plannerChatHistoryTurnsFromMessages,
  plannerMessageNeedsConversationContext,
  plannerMessageScopesOnlyToSelf,
  proposalChatMessageForViewer,
  recoverPlannerOverlapOverride,
  sharedEventsForPairInMemory,
  socialPairId,
  sanitizePlannerChatReplyText,
  upsertSocialProfileInMemory,
  withPlannerCreateProposalBackfill,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: false, proposals: true, plannerChat: true, icsFeed: false },
  limits: { maxRecipientsPerShare: 10, maxEventsPerShare: 20, maxActiveSharesFree: 1 },
};

assert.ok(PLANNER_CHAT_CLIENT_TIMEOUT_MS >= 60_000, "conversation Planner client must outlive the bounded complex AI request window");

{
  const groupEvents = [
    { eventId: "gym-sat", title: "Gym Session", category: "fitness", date: "2026-07-18", start: "19:00", end: "20:00", sharedPlanId: "plan_gym", sourceProposalId: "proposal_gym" },
    { eventId: "gym-sun", title: "Gym Session", category: "fitness", date: "2026-07-19", start: "09:00", end: "10:00", sharedPlanId: "plan_gym", sourceProposalId: "proposal_gym" },
    { eventId: "gym-mon", title: "Gym Session", category: "fitness", date: "2026-07-20", start: "09:00", end: "10:00", sharedPlanId: "plan_gym", sourceProposalId: "proposal_gym" },
  ];
  const edits = inferAcceptedGroupPlanDurationEdits("Make them 1h15 instead", [
    { role: "assistant", speaker: "Fasti", text: "I proposed three group gym sessions for Saturday, Sunday, and Monday." },
  ], groupEvents);
  assert.deepEqual(edits, [
    { eventId: "gym-sat", end: "20:15" },
    { eventId: "gym-sun", end: "10:15" },
    { eventId: "gym-mon", end: "10:15" },
  ], "an unambiguous group duration follow-up becomes exact edit targets, never a text-only success");
  assert.deepEqual(inferAcceptedGroupPlanDurationEdits("make them 1h15", [], [
    { ...groupEvents[0], allDay: true, start: "00:00", end: "23:59" },
  ]), [], "all-day group headers are never converted into timed duration edits");

  // Existing released clients send planner context without the internal
  // sourceProposalId/sharedPlanId markers. The server looks up that event id in
  // cloud sync, which must restore the group identity without a native build.
  const resolved = acceptedGroupPlanEventsForSubmittedIds([
    { id: "gym-sat", title: "Gym Session", category: "fitness", date: "2026-07-18", start: "19:00", end: "20:00", sharedPlanId: "plan_gym", sourceProposalId: "proposal_gym" },
  ], [{ id: "gym-sat", title: "Gym Session", date: "2026-07-18", start: "19:00", end: "20:00" }].map((event) => event.id));
  assert.equal(resolved.length, 1, "server sync restores group-plan identity from an older client's event id");
  assert.deepEqual(inferAcceptedGroupPlanDurationEdits("Make them 1h15", [], resolved), [{ eventId: "gym-sat", end: "20:15" }]);
}

assert.equal(chatPushSenderLabel({ uid: "opaque_uid_123456", displayName: "Maya Chen", handle: "mayac" }), "Maya Chen", "FCM chat copy prefers the sender display name");
assert.equal(chatPushSenderLabel({ uid: "opaque_uid_123456", displayName: "opaque_uid_123456", handle: "mayac" }), "@mayac", "FCM chat copy falls back to an attributed handle");
assert.equal(chatPushSenderLabel({ uid: "opaque_uid_123456", displayName: "opaque_uid_123456" }), "Someone", "FCM chat copy never exposes an opaque uid");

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

// Own-calendar planner actions belong to the requester. The full action is
// returned only to that requester; no private detail is persisted in the chat.
{
  const { social, shares, proposals, chat, chatId } = seed();
  const routed = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: "jordan", tier: "pro" }, {
    chatId,
    reply: "I've added Hangout.",
    selfActions: [{ kind: "create", event: {
      title: "Hangout", category: "social", date: "2026-07-13", start: "10:00", end: "13:30",
      location: "Private home address", notes: "Bring the spare key",
      tasks: [{ id: "t1", text: "Pick a snack", done: false }], priority: "high",
    } }],
    proposals: [],
  }, { now: "2026-07-11T09:30:00.000Z" });
  assert.equal(routed.status, 200);
  assert.match(routed.body.message.text, /Private calendar details stay only/i);
  assert.equal(routed.body.message.card.selfActions, undefined, "requester-local actions are absent from the shared card");
  assert.equal(routed.body.selfActions[0].event.title, "Hangout", "the requester-only response keeps the action needed for local apply/undo");
  assert.equal(routed.body.selfActions[0].event.location, "Private home address");
  const persisted = JSON.stringify(chat.messages.get(routed.body.message.id));
  for (const secret of ["Hangout", "Private home address", "Bring the spare key", "Pick a snack", "2026-07-13", "10:00", "13:30"]) {
    assert.equal(persisted.includes(secret), false, `shared storage excludes private value: ${secret}`);
  }
  const recipientRead = listChatMessagesInMemory(chat, { uid: "maya", tier: "plus" }, { chatId });
  assert.equal(recipientRead.status, 200);
  assert.equal(JSON.stringify(recipientRead.body.messages).includes("Private home address"), false, "recipient history cannot reveal private action fields");
  assert.equal([...chat.messages.values()].some((message: any) => message.type === "system" && /calendar change/i.test(message.text)), false, "local undo state never creates a shared system notice");
}

// Planner copy must not speak as "we/us"; Fasti is one assistant talking to users.
{
  const clean = sanitizePlannerChatReplyText("Next week, we're both free Tuesday. We have availability and our calendars are clear.");
  assert.equal(clean.includes("we're"), false);
  assert.equal(clean.includes("We have"), false);
  assert.match(clean, /you're both free/i);
  assert.match(clean, /you both have availability/i);
}

// Historical messages may have been written before the server sanitizer existed.
// The client must still render them cleanly and never expose raw ids/i18n keys.
{
  const clean = sanitizePlannerChatDisplayText("Next week, we are both free Tuesday. We have availability in our shared calendar. I can coordinate this with us. Proposed a new time for zwwtx4quwy4n. people.plannerChat.selfDelete");
  assert.equal(clean.includes("we are both"), false);
  assert.equal(clean.includes("We have"), false);
  assert.equal(clean.includes("our shared calendar"), false);
  assert.equal(clean.includes("with us"), false);
  assert.equal(clean.includes("zwwtx4quwy4n"), false);
  assert.equal(clean.includes("people.plannerChat.selfDelete"), false);
  assert.match(clean, /you are both free/i);
  assert.match(clean, /Proposed a new time for an event/i);
  assert.match(clean, /Removed event/i);
  assert.equal(safeEventTitleForDisplay("umeafjblwy4n"), "an event");
  assert.equal(safePersonNameForDisplay("ddrdrtdjyugfyu"), "someone");
  assert.equal(looksLikeFastiScheduleText("I can only propose new times for existing shared events. I cannot tell you when we are both free in general."), true);
  assert.equal(looksLikeFastiScheduleText("When are we both free next week"), false);
}

// Deterministic overlap guard: the model/server must not create an 8-2 hangout
// when the target calendar visibly has BX286 from 10:45-18:15.
{
  const blocked = findPlannerOverlapConflict({
    message: "Okay put a event called hangout on Tuesday July 14th from 8 to 2pm",
    userUid: "jordan",
    selfActions: [{ kind: "create", event: { title: "hangout", category: "social", date: "2026-07-14", start: "08:00", end: "14:00" } }],
    proposals: [{ kind: "create", shareId: "s1", toUid: "maya", event: { title: "hangout", category: "social", date: "2026-07-14", start: "08:00", end: "14:00" } }],
    myEvents: [],
    sharedEvents: [{ shareId: "s1", eventId: "bx", ownerUid: "maya", ownerName: "Maya", title: "BX286", date: "2026-07-14", start: "10:45", end: "18:15" }],
    defaultCreateToUid: "maya",
  });
  assert.ok(blocked, "overlapping shared event is blocked");
  assert.match(blocked!.reply, /other calendar/i, "the requester learns only that the other calendar is unavailable");
  assert.equal(/BX286|Maya|2026-07-14|10:45|18:15/i.test(blocked!.reply), false, "a shared-calendar conflict never leaks another person's event details");
  const forced = findPlannerOverlapConflict({
    message: "Add it anyway, allow the overlap",
    userUid: "jordan",
    selfActions: [{ kind: "create", event: { title: "hangout", category: "social", date: "2026-07-14", start: "08:00", end: "14:00" } }],
    proposals: [{ kind: "create", shareId: "s1", toUid: "maya", event: { title: "hangout", category: "social", date: "2026-07-14", start: "08:00", end: "14:00" } }],
    myEvents: [],
    sharedEvents: [{ shareId: "s1", eventId: "bx", ownerUid: "maya", ownerName: "Maya", title: "BX286", date: "2026-07-14", start: "10:45", end: "18:15" }],
    defaultCreateToUid: "maya",
  });
  assert.equal(forced, null, "explicit overlap override is allowed");
  const forcedFollowup = findPlannerOverlapConflict({
    message: "no put it still",
    userUid: "jordan",
    selfActions: [{ kind: "create", event: { title: "bell", category: "social", date: "2026-07-14", start: "08:00", end: "14:00" } }],
    proposals: [{ kind: "create", shareId: "s1", toUid: "maya", event: { title: "bell", category: "social", date: "2026-07-14", start: "08:00", end: "14:00" } }],
    myEvents: [],
    sharedEvents: [{ shareId: "s1", eventId: "bx", ownerUid: "maya", ownerName: "Maya", title: "BX286", date: "2026-07-14", start: "10:45", end: "18:15" }],
    defaultCreateToUid: "maya",
  });
  assert.equal(forcedFollowup, null, "short follow-up overlap override is allowed");

  const recovered = recoverPlannerOverlapOverride([
    { role: "user", text: "add us bell from 2pm to 4pm today" },
    { role: "assistant", text: "I didn't add bell because that time isn't available on the other calendar. Pick another time or tell me to allow the overlap." },
  ], "no put it still", "2026-07-13");
  assert.deepEqual(recovered, { title: "bell", category: "social", date: "2026-07-13", start: "14:00", end: "16:00" }, "a short explicit override reconstructs the blocked request without exposing private conflict details");
}

// Conversation history sent to the AI must preserve Fasti's own planner turns and
// de-duplicate the current bubble the client already posted before calling the endpoint.
{
  const messages = [
    { id: "m1", chatId: "c1", memberUids: ["jordan", "maya"], senderUid: "jordan", type: "text", text: "add us an event from 2pm to 4pm today", ts: "2026-07-13T12:00:00.000Z" },
    { id: "m2", chatId: "c1", memberUids: ["jordan", "maya"], senderUid: "jordan", type: "planner", text: "What should we call this event?", ts: "2026-07-13T12:00:01.000Z" },
    { id: "m3", chatId: "c1", memberUids: ["jordan", "maya"], senderUid: "jordan", type: "text", text: "bell", ts: "2026-07-13T12:00:02.000Z" },
  ];
  const turns = plannerChatHistoryTurnsFromMessages(messages as any, "jordan");
  assert.equal(turns[1].role, "assistant", "planner card text is model history, even though senderUid is the asker");
  assert.equal(turns[1].speaker, "Fasti");
  const contents = buildPlannerChatConversationContents(turns, "bell");
  const text = contents.map((c: any) => c.parts[0].text).join("\n");
  assert.match(text, /You: add us an event from 2pm to 4pm today/);
  assert.match(text, /Fasti: What should we call this event\?/);
  assert.equal((text.match(/You: bell/g) || []).length, 1, "current short reply is not duplicated");
  assert.equal(plannerMessageNeedsConversationContext("bell"), true, "one-word title replies go through conversation-aware planner path");
  assert.equal(plannerMessageNeedsConversationContext("no put it still"), true, "pronoun override replies go through conversation-aware planner path");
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
  const accepted = applyShareProposalRespondInMemory(
    shares,
    social,
    proposals,
    chat,
    { uid: "maya", tier: "plus" },
    { pid: routed.body.proposals[0].id, action: "accept" },
    config,
    { now: "2026-07-11T09:01:00.000Z" },
  );
  assert.equal(accepted.status, 200);
  assert.equal(shares.ownerEvents.get("maya")?.[0].start, "12:00", "planner-generated proposal, once accepted, moves the real event");
}

// A group thread creates one requester-master proposal. Member decisions do not
// apply anything until the requester finalizes the accepted set.
{
  const { social, shares, proposals, chat, groups } = seed();
  // Fabricate a group thread by sending into a group (uses ensureThread with kind group).
  const groupState = createGroupMemoryState();
  const groupCreate = (await import("../server.ts")).applyGroupCreateInMemory(groupState, { uid: "maya", tier: "plus" }, { name: "Squad" });
  const gid = groupCreate.body.group.groupId;
  (await import("../server.ts")).applyGroupJoinInMemory(groupState, shares, social, { uid: "jordan", tier: "free" }, { token: (await import("../server.ts")).applyGroupInviteInMemory(groupState, { uid: "maya", tier: "plus" }, { groupId: gid }).body.invite.token });
  const gsend = applyChatSendInMemory(social, chat, groupState, { uid: "maya", tier: "plus" }, { groupId: gid, text: "hey team", clientMsgId: "g1" });
  const groupChatId = gsend.body.thread.chatId;
  const event = { title: "Squad dinner", category: "social", date: "2026-07-15", start: "18:00", end: "20:00" };
  const routed = applyChatPlannerResultInMemory(shares, social, proposals, chat, { uid: "maya", tier: "pro" }, {
    chatId: groupChatId,
    reply: "I prepared the group plan.",
    selfActions: [{ kind: "create", event }],
    proposals: [{ kind: "create", shareId: `group:${gid}`, event }],
  });
  assert.equal(routed.status, 200);
  assert.equal(routed.body.proposals.length, 1, "one shared proposal is broadcast instead of one proposal per member");
  assert.equal(routed.body.selfActions.length, 0, "the requester copy is held until master finalization");
  assert.equal(routed.body.requesterIsMaster, true);
  const proposal = routed.body.proposals[0];
  assert.equal(proposal.masterUid, "maya");
  const broadcast = [...chat.messages.values()].find((message: any) => message.type === "proposal" && message.card?.proposalId === proposal.id)!;
  const memberView = proposalChatMessageForViewer(broadcast, "jordan");
  const masterView = proposalChatMessageForViewer(broadcast, "maya");
  assert.equal((memberView.card as any).toUid, "jordan", "one broadcast card personalizes the response gate for each member");
  assert.equal((masterView.card as any).toUid, "maya");
  assert.equal((masterView.card as any).canFinalize, true);
  assert.equal((proposalMessageForViewer(broadcast as any, "maya").card as any).acceptAction, "finalize", "the client marks the requester's existing accept control as finalization");
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "jordan", tier: "free" }, { pid: proposal.id, action: "accept" }, config, { groupState }).status, 200);
  const respondedBroadcast = [...chat.messages.values()].find((message: any) => message.type === "proposal" && message.card?.proposalId === proposal.id)!;
  assert.equal((proposalMessageForViewer(respondedBroadcast as any, "jordan").card as any).toUid, "", "an accepted member cannot act on a stale personalized card");
  assert.equal(shares.ownerEvents.get("jordan")?.length || 0, 0, "member acceptance is consent only");
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "jordan", tier: "free" }, { pid: proposal.id, action: "finalize" }, config, { groupState }).status, 403);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "maya", tier: "pro" }, { pid: proposal.id, action: "finalize" }, config, { groupState }).status, 200);
  assert.equal(shares.ownerEvents.get("maya")?.filter((item) => item.title === event.title).length, 1);
  assert.equal(shares.ownerEvents.get("jordan")?.filter((item) => item.title === event.title).length, 1);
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

// Creating a shared plan should never silently add only the asker's copy. If the
// model forgets the other person's create proposal, the server backfills it.
{
  const event = { title: "Hangout", category: "social", date: "2026-07-13", start: "10:00", end: "13:30" };
  const backfilled = withPlannerCreateProposalBackfill({
    userUid: "maya",
    message: "create a hangout with Jordan",
    threadMemberUids: ["maya", "jordan"],
    grants: [{ shareId: "s_jordan", ownerUid: "jordan", audienceUids: ["maya"] }],
    selfActions: [{ kind: "create", event }],
    proposals: [],
  });
  assert.equal(backfilled.length, 1, "a missing create proposal is added");
  assert.equal((backfilled[0] as any).kind, "create");
  assert.equal((backfilled[0] as any).shareId, "s_jordan");
  assert.equal((backfilled[0] as any).toUid, "jordan");
  assert.deepEqual((backfilled[0] as any).event, event);
}
{
  const event = { title: "Solo focus", category: "project", date: "2026-07-13", start: "10:00", end: "11:00" };
  const backfilled = withPlannerCreateProposalBackfill({
    userUid: "maya",
    message: "create this just for me",
    threadMemberUids: ["maya", "jordan"],
    grants: [{ shareId: "s_jordan", ownerUid: "jordan", audienceUids: ["maya"] }],
    selfActions: [{ kind: "create", event }],
    proposals: [],
  });
  assert.equal(plannerMessageScopesOnlyToSelf("put this only on my calendar"), true);
  assert.equal(backfilled.length, 0, "explicitly self-scoped creates stay private");
}
{
  const event = { title: "Hangout", category: "social", date: "2026-07-13", start: "10:00", end: "13:30" };
  const backfilled = withPlannerCreateProposalBackfill({
    userUid: "maya",
    message: "create a hangout with Jordan",
    threadMemberUids: ["maya", "jordan"],
    grants: [
      { shareId: "mine", ownerUid: "maya", audienceUids: ["jordan"] },
      { shareId: "theirs", ownerUid: "jordan", audienceUids: ["maya"] },
    ],
    selfActions: [{ kind: "create", event }],
    proposals: [{ kind: "create", shareId: "theirs", toUid: "jordan", event }],
  });
  assert.equal(backfilled.length, 1, "an existing matching create proposal is not duplicated");
  assert.equal((backfilled[0] as any).shareId, "theirs", "the target-owned share is preferred");
}
{
  const richEvent = {
    title: "QA Shared Preview",
    category: "social",
    date: "2026-08-21",
    start: "10:00",
    end: "11:00",
    color: "#34c759",
    location: "QA Cafe",
    notes: "Manual proposal preview",
    tasks: [{ id: "confirm-location", text: "Confirm location", done: false }],
    priority: "important",
    reminderLeadMinutes: 20,
  };
  const enriched = withPlannerCreateProposalBackfill({
    userUid: "maya",
    message: "create this for both calendars",
    threadMemberUids: ["maya", "jordan"],
    grants: [{ shareId: "theirs", ownerUid: "jordan", audienceUids: ["maya"] }],
    selfActions: [{ kind: "create", event: richEvent }],
    proposals: [{ kind: "create", shareId: "theirs", toUid: "jordan", event: {
      title: richEvent.title,
      category: richEvent.category,
      date: richEvent.date,
      start: richEvent.start,
      end: richEvent.end,
    } }],
  });
  assert.equal(enriched.length, 1, "enriching a minimal model proposal does not duplicate it");
  assert.deepEqual((enriched[0] as any).event, richEvent, "recipient proposal keeps every shared-safe field from the matching local create");

  const accepted = acceptedProposalCreateEvent({
    id: "proposal-rich-1",
    plannerMessageId: "planner-rich-1",
    current: { date: richEvent.date, start: richEvent.start, end: richEvent.end },
    newEvent: richEvent,
  });
  assert.ok(accepted, "accepted rich proposal creates an owner event");
  assert.equal(accepted?.color, richEvent.color);
  assert.equal(accepted?.location, richEvent.location);
  assert.equal(accepted?.notes, richEvent.notes);
  assert.deepEqual(accepted?.tasks, richEvent.tasks);
  assert.equal(accepted?.priority, richEvent.priority);
  assert.equal(accepted?.reminderLeadMinutes, richEvent.reminderLeadMinutes);
  assert.equal(accepted?.sourceProposalId, "proposal-rich-1", "server-created copy keeps proposal identity");
  assert.match(accepted?.sharedPlanId || "", /^plan_/, "server-created copy shares the planner collaboration identity");
}
{
  const event = { title: "Study block", category: "school", date: "2026-07-14", start: "15:00", end: "16:00" };
  const backfilled = withPlannerCreateProposalBackfill({
    userUid: "maya",
    message: "create a group study block",
    threadMemberUids: ["maya", "jordan", "zoe"],
    grants: [{ shareId: "maya_group", ownerUid: "maya", audienceUids: ["jordan", "zoe"] }],
    groupId: "group-placeholder",
    selfActions: [{ kind: "create", event }],
    proposals: [],
  });
  assert.equal(backfilled.length, 1, "a group create becomes one shared proposal");
  assert.equal((backfilled[0] as any).shareId, "group:group-placeholder", "group creates use their shared proposal scope");
}
{
  const event = { title: "Group invite", category: "social", date: "2026-08-25", start: "15:00", end: "16:30" };
  const backfilled = withPlannerCreateProposalBackfill({
    userUid: "maya",
    message: "create this for the group",
    threadMemberUids: ["maya", "jordan", "zoe"],
    grants: [],
    groupId: "group-qa",
    selfActions: [{ kind: "create", event }],
    proposals: [],
  });
  assert.equal(backfilled.length, 1, "group membership creates one shared confirmation gate even without a calendar grant");
  assert.equal((backfilled[0] as any).shareId, "group:group-qa", "membership invitations use a non-calendar synthetic scope");
  assert.equal((backfilled[0] as any).toUid || "", "", "the group record, not a single recipient, owns participant routing");
}

// ── Free/busy engine ─────────────────────────────────────────────────────────
{
  assert.equal(addDaysToISODate("2026-07-13", 1), "2026-07-14");
  assert.equal(addDaysToISODate("2026-07-31", 1), "2026-08-01", "month rollover");
  assert.equal(addDaysToISODate("2026-12-31", 1), "2027-01-01", "year rollover");
}
{
  const intervals = eventBusyIntervals([
    { date: "2026-07-13", start: "09:00", end: "10:00" },
    { date: "2026-07-13", start: "00:00", end: "23:59", allDay: true }, // all-day reserves the whole day for availability
    { date: "2026-07-13", start: "00:00", end: "23:59", reminder: true }, // inferred full-day reminder is still non-blocking
    { date: "2026-07-13", start: "11:00", end: "12:00", cancelled: true }, // cancelled records never reserve time
    { date: "", start: "09:00", end: "10:00" }, // missing date dropped
    { date: "2026-07-13", start: "10:00", end: "09:00" }, // defensive overnight split
  ]);
  assert.equal(intervals.length, 4);
  assert.deepEqual(intervals[0], { date: "2026-07-13", start: "09:00", end: "10:00" });
  assert.deepEqual(intervals[1], { date: "2026-07-13", start: "00:00", end: "24:00" });
  assert.deepEqual(intervals[2], { date: "2026-07-13", start: "10:00", end: "24:00" });
  assert.deepEqual(intervals[3], { date: "2026-07-14", start: "00:00", end: "09:00" });
}

{
  // Availability expands a recurring class for every occurrence in the search
  // window and explicitly preserves the tail of the day through midnight.
  const recurring = eventBusyIntervals([
    { date: "2026-07-13", start: "09:00", end: "10:00", recurrence: "weekly", recurrenceEnd: "2026-07-31" },
  ], { fromDate: "2026-07-13", days: 14 });
  assert.deepEqual(recurring.map((item) => item.date), ["2026-07-13", "2026-07-20"]);
  const slots = findCommonFreeSlots(recurring, {
    fromDate: "2026-07-13", days: 1, workStart: "08:00", workEnd: "24:00", minDurationMin: 30, maxSlots: 10,
  });
  assert.deepEqual(slots, [
    { date: "2026-07-13", start: "08:00", end: "09:00" },
    { date: "2026-07-13", start: "10:00", end: "24:00", untilNextDay: true },
  ], "the final availability window reaches the next-day boundary");
}

{
  // The asker contributes every own event; the other calendar contributes only
  // the events that were shared. Reversing the asker/counterparty roles changes
  // the source sets, not the intersection algorithm.
  const ownFullCalendar = [
    { date: "2026-07-13", start: "08:00", end: "09:00" },
    { date: "2026-07-13", start: "18:30", end: "19:30" },
  ];
  const friendSharedClassSchedule = [{ date: "2026-07-13", start: "10:00", end: "12:00" }];
  const slots = findCommonFreeSlots(eventBusyIntervals([...ownFullCalendar, ...friendSharedClassSchedule]), {
    fromDate: "2026-07-13", days: 1, workStart: "08:00", workEnd: "24:00", minDurationMin: 30, maxSlots: 10,
  });
  assert.deepEqual(slots, [
    { date: "2026-07-13", start: "09:00", end: "10:00" },
    { date: "2026-07-13", start: "12:00", end: "18:30" },
    { date: "2026-07-13", start: "19:30", end: "24:00", untilNextDay: true },
  ], "full asker calendar plus authorized friend schedule produces the precise intersection");
}

// Header items use normalized clock values for storage, but they must never
// masquerade as a 24-hour conflict in chat planning. Timed blocks still do.
{
  const base = {
    message: "schedule lunch from 12 to 1",
    userUid: "jordan",
    selfActions: [{ kind: "create", event: { title: "Lunch", date: "2026-07-13", start: "12:00", end: "13:00" } }],
    proposals: [],
    sharedEvents: [],
  };
  assert.equal(findPlannerOverlapConflict({
    ...base,
    myEvents: [
      { eventId: "all-day", title: "Holiday", date: "2026-07-13", start: "00:00", end: "23:59", allDay: true },
      { eventId: "reminder", title: "Call", date: "2026-07-13", start: "00:00", end: "23:59", reminder: true },
      { eventId: "cancelled", title: "Old", date: "2026-07-13", start: "12:00", end: "13:00", cancelled: true },
    ],
  }), null, "all-day, reminder, and cancelled items do not block a timed plan");
  assert.ok(findPlannerOverlapConflict({
    ...base,
    myEvents: [{ eventId: "timed", title: "Class", date: "2026-07-13", start: "12:30", end: "13:30" }],
  }), "a real timed overlap remains blocked");
}

// Backfilling a shared create must retain the header kind exactly; otherwise a
// counterpart could receive an accidental 24-hour timed event.
{
  const backfilled = withPlannerCreateProposalBackfill({
    userUid: "maya",
    message: "add this to both calendars",
    threadMemberUids: ["maya", "jordan"],
    grants: [{ shareId: "s1", ownerUid: "maya", audienceUids: ["jordan"] }],
    selfActions: [{ kind: "create", event: { title: "Pay rent", category: "personal", date: "2026-07-13", start: "00:00", end: "23:59", allDay: true } }],
    proposals: [],
  });
  assert.equal((backfilled[0] as any)?.event?.allDay, true, "all-day flag survives chat backfill");
  assert.equal((backfilled[0] as any)?.event?.reminder, undefined, "all-day is not converted to reminder");
}
{
  // Two overlapping/adjacent busy blocks merge into one gap either side of them.
  const busy = eventBusyIntervals([
    { date: "2026-07-13", start: "09:00", end: "10:30" },
    { date: "2026-07-13", start: "10:00", end: "11:00" }, // overlaps the first — must merge
  ]);
  const slots = findCommonFreeSlots(busy, { fromDate: "2026-07-13", days: 1, workStart: "08:00", workEnd: "18:00", minDurationMin: 30, maxSlots: 10 });
  assert.equal(slots.length, 2, "one gap before the merged block, one after");
  assert.deepEqual(slots[0], { date: "2026-07-13", start: "08:00", end: "09:00" });
  assert.deepEqual(slots[1], { date: "2026-07-13", start: "11:00", end: "18:00" });
}
{
  // A gap shorter than the minimum duration is dropped, not returned as a slot.
  const busy = eventBusyIntervals([
    { date: "2026-07-13", start: "08:00", end: "09:45" },
    { date: "2026-07-13", start: "10:00", end: "18:00" },
  ]);
  const slots = findCommonFreeSlots(busy, { fromDate: "2026-07-13", days: 1, workStart: "08:00", workEnd: "18:00", minDurationMin: 30, maxSlots: 10 });
  assert.equal(slots.length, 0, "the 15-minute gap doesn't meet the 30-minute minimum");
}
{
  // A day with no busy events at all is fully free.
  const slots = findCommonFreeSlots([], { fromDate: "2026-07-13", days: 1, workStart: "08:00", workEnd: "18:00", minDurationMin: 30, maxSlots: 10 });
  assert.equal(slots.length, 1);
  assert.deepEqual(slots[0], { date: "2026-07-13", start: "08:00", end: "18:00" });
}
{
  // Busy blocks on other days don't leak into today's free slots.
  const busy = eventBusyIntervals([{ date: "2026-07-14", start: "08:00", end: "18:00" }]);
  const slots = findCommonFreeSlots(busy, { fromDate: "2026-07-13", days: 2, workStart: "08:00", workEnd: "18:00", minDurationMin: 30, maxSlots: 10 });
  assert.equal(slots.filter((s) => s.date === "2026-07-13").length, 1, "day 1 fully free");
  assert.equal(slots.filter((s) => s.date === "2026-07-14").length, 0, "day 2 fully busy");
}
{
  // A busy block that runs PAST workEnd must never yield an inverted slot (start
  // after end) or a slot shorter than minDuration for the sliver before the next
  // block. Regression for the free-slot loop not clamping the gap to workEnd.
  const busy = eventBusyIntervals([
    { date: "2026-07-13", start: "08:00", end: "22:30" }, // runs past workEnd 22:00
    { date: "2026-07-13", start: "23:15", end: "23:59" },
  ]);
  const slots = findCommonFreeSlots(busy, { fromDate: "2026-07-13", days: 1, workStart: "08:00", workEnd: "22:00", minDurationMin: 30, maxSlots: 10 });
  assert.equal(slots.length, 0, "no free slot once the working window is fully consumed");
  for (const s of slots) assert.ok(s.end > s.start, "no inverted slot");
}
{
  // The last gap before a past-window block still yields a valid, correctly-capped
  // slot when there is genuine free time left below workEnd.
  const busy = eventBusyIntervals([{ date: "2026-07-13", start: "20:00", end: "23:00" }]);
  const slots = findCommonFreeSlots(busy, { fromDate: "2026-07-13", days: 1, workStart: "08:00", workEnd: "22:00", minDurationMin: 30, maxSlots: 10 });
  assert.equal(slots.length, 1);
  assert.deepEqual(slots[0], { date: "2026-07-13", start: "08:00", end: "20:00" }, "free until the block starts, capped correctly");
}

console.log("chat planner self-test passed");
process.exit(0);
