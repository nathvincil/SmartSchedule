import assert from "node:assert/strict";
import type { SchedEvent, SharingConfig } from "../src/lib/types";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyChatSendInMemory,
  applyShareCreateInMemory,
  applyShareProposeInMemory,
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
  proposalCreatedPushCopy,
  proposalOutcomePushCopy,
  proposalPingTarget,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

assert.deepEqual(proposalPingTarget("group-123", "member"), { groupId: "group-123" }, "group proposals publish their card in the group thread");
assert.deepEqual(proposalPingTarget("", "member"), { toUid: "member" }, "direct proposals keep their one-to-one thread");
assert.deepEqual(proposalPingTarget("group-123", "member", { toUid: "override" }), { toUid: "override" }, "planner routing can explicitly override the proposal thread");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: false, proposals: true, plannerChat: false, icsFeed: false },
  limits: { maxRecipientsPerShare: 5, maxEventsPerShare: 20, maxActiveSharesFree: 1 },
};
const TEST_NOW = new Date(Date.now() - 60_000).toISOString();

assert.deepEqual(
  proposalCreatedPushCopy({ kind: "edit", eventTitle: "Study session" }),
  { title: "Edit request", body: "Someone proposed changes to Study session." },
  "edit proposals have edit-specific push copy instead of looking like reschedules",
);
assert.deepEqual(
  proposalOutcomePushCopy({ kind: "edit", status: "accepted" }),
  { title: "Shared calendar update", body: "Your edit request was accepted." },
);
assert.deepEqual(
  proposalOutcomePushCopy({ kind: "reschedule", status: "void" }),
  { title: "Request no longer available", body: "Your reschedule request could not be applied because the event changed." },
);
assert.equal(proposalOutcomePushCopy({ kind: "delete", status: "pending" }), null, "pending requests do not emit outcome notifications");

function seed() {
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  const proposals = createProposalMemoryState();
  const chat = createChatMemoryState();
  for (const uid of ["owner", "friend"]) upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid });
  applySocialConnectInMemory(social, "owner", "friend");
  applySocialConnectInMemory(social, "friend", "owner");
  const event: SchedEvent = { id: "e1", title: "Work", category: "work", date: "2026-07-10", start: "09:00", end: "17:00" };
  const created = applyShareCreateInMemory(shares, social, { uid: "owner", tier: "plus" }, { audience: { uids: ["friend"] }, filter: { categories: ["work"] }, permissions: { edit: false, del: false }, autoSync: true }, config, { shareId: "s1" });
  assert.equal(created.status, 200);
  assert.equal(applyShareRespondInMemory(shares, social, { uid: "friend" }, { shareId: "s1", action: "accept" }).status, 200);
  shares.ownerEvents.set("owner", [event]);
  applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, { shareId: "s1", events: [event] }, config, { skipDebounce: true, nowMs: 10 });
  // Warm a chat thread so proposal card insertion has a place to land.
  applyChatSendInMemory(social, chat, { groups: new Map(), invites: new Map(), nextId: 1 } as any, { uid: "friend", tier: "plus" }, { toUid: "owner", text: "hi" });
  return { social, shares, proposals, chat };
}

function seedWithEvent(event: SchedEvent) {
  const seeded = seed();
  seeded.shares.ownerEvents.set("owner", [event]);
  applyShareReprojectInMemory(seeded.shares, { uid: "owner", tier: "plus" }, { shareId: "s1", events: [event] }, config, { skipDebounce: true, nowMs: 11 });
  return seeded;
}

function seedGroupProposal() {
  const social = createSocialMemoryState();
  const shares = createShareMemoryState();
  const proposals = createProposalMemoryState();
  const chat = createChatMemoryState();
  const groups = createGroupMemoryState();
  const memberUids = ["master", "acceptor", "decliner"];
  for (const uid of [...memberUids, "outsider"]) upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid });
  groups.groups.set("group-proposals", {
    groupId: "group-proposals",
    name: "Proposal Group",
    ownerUid: "master",
    memberUids,
    memberMeta: Object.fromEntries(memberUids.map((uid) => [uid, { role: uid === "master" ? "owner" : "member", joinedAt: "2026-07-09T00:00:00.000Z" }])),
    createdAt: "2026-07-09T00:00:00.000Z",
    updatedAt: "2026-07-09T00:00:00.000Z",
  } as any);
  const event: SchedEvent = {
    id: "group-event-master",
    title: "Group shift",
    category: "work",
    date: "2026-07-10",
    start: "09:00",
    end: "17:00",
    sharedPlanId: "plan_group_shared",
    tasks: [{ id: "pack", text: "Pack laptop", done: false }],
    tags: ["original"],
    done: false,
    cancelled: false,
    payRate: 45,
  };
  const created = applyShareCreateInMemory(shares, social, { uid: "master", tier: "plus" }, {
    audience: { groupId: "group-proposals", uids: ["acceptor", "decliner"] },
    filter: { includeTasks: true, includeCompletion: true },
    permissions: { edit: true, del: true },
    autoSync: true,
  }, config, { shareId: "group-share" });
  assert.equal(created.status, 200);
  shares.ownerEvents.set("master", [event]);
  shares.ownerEvents.set("acceptor", [{ ...event, id: "group-event-acceptor", payRate: 30 }]);
  shares.ownerEvents.set("decliner", [{ ...event, id: "group-event-decliner", payRate: 60 }]);
  applyShareReprojectInMemory(shares, { uid: "master", tier: "plus" }, { shareId: "group-share", events: [event] }, config, { skipDebounce: true, nowMs: 20 });
  return { social, shares, proposals, chat, groups, memberUids };
}

{
  const { social, shares, proposals, chat } = seed();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
    note: "Could this work?",
  }, { now: TEST_NOW });
  assert.equal(made.status, 200, "recipient can propose on view-only share");
  assert.equal(social.inbox.get("owner")?.pendingProposals, 1, "owner gets pending proposal counter");
  const proposalId = made.body.proposal.id;
  const cardMessage = [...chat.messages.values()].find((m) => m.type === "proposal" && (m.card as any)?.proposalId === proposalId);
  assert.ok(cardMessage, "proposal creates a chat card");
  assert.equal((cardMessage!.card as any).proposed.date, "2026-07-11", "card carries the proposed time inline");
  assert.equal((cardMessage!.card as any).status, "pending", "card starts pending");
  assert.equal((cardMessage!.card as any).base.date, "2026-07-10", "card carries the immutable before-time snapshot");
  assert.equal((cardMessage!.card as any).previewEvent.title, "Work", "card carries a privacy-filtered event snapshot for every viewer's preview");
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: proposalId, action: "accept" }, config);
  assert.equal(accepted.status, 200, "owner can accept recipient proposal");
  assert.equal(shares.ownerEvents.get("owner")?.[0].date, "2026-07-11", "accept mutates owner canonical event");
  assert.equal(proposals.proposals.get(proposalId)?.status, "accepted");
}

// Room follows the location privacy grant and the same owner approval gate.
{
  const roomEvent: SchedEvent = { id: "e1", title: "Work", category: "work", date: "2026-07-10", start: "09:00", end: "17:00", room: "H-820", location: "Hall Building" };
  const { social, shares, proposals, chat } = seedWithEvent(roomEvent);
  const grant = shares.grants.get("s1")!;
  shares.grants.set("s1", { ...grant, filter: { ...grant.filter, includeLocation: true }, permissions: { ...grant.permissions, edit: true } });
  applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, { shareId: "s1", events: [roomEvent] }, config, { skipDebounce: true, nowMs: 12 });
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    kind: "edit", shareId: "s1", eventId: "e1", patch: { room: "H-920" },
  });
  assert.equal(made.status, 200);
  assert.equal(made.body.proposal.patch.room, "H-920", "server accepts a room-only proposal");
  assert.equal(shares.ownerEvents.get("owner")?.[0].room, "H-820", "proposal is not applied without approval");
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config);
  assert.equal(accepted.status, 200);
  assert.equal(shares.ownerEvents.get("owner")?.[0].room, "H-920");
  assert.equal(shares.ownerEvents.get("owner")?.[0].location, "Hall Building");
}

// Event checklist sharing is opt-in. When enabled, a recipient with edit
// access can request a check-off; it is applied only after owner approval.
{
  const taskEvent: SchedEvent = {
    id: "e1", title: "Work", category: "work", date: "2026-07-10", start: "09:00", end: "17:00",
    tasks: [{ id: "pack", text: "Pack laptop", done: false }],
  };
  const { social, shares, proposals, chat } = seedWithEvent(taskEvent);
  const grant = shares.grants.get("s1");
  assert.ok(grant);
  shares.grants.set("s1", { ...grant, filter: { ...grant.filter, includeTasks: true }, permissions: { ...grant.permissions, edit: true } });
  applyShareReprojectInMemory(shares, { uid: "owner", tier: "plus" }, { shareId: "s1", events: [taskEvent] }, config, { skipDebounce: true, nowMs: 12 });
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    kind: "edit", shareId: "s1", eventId: "e1", patch: { tasks: [{ id: "pack", text: "Pack laptop", done: true }] },
  });
  assert.equal(made.status, 200, "an editable recipient can propose a shared task check-off");
  const taskCard = [...chat.messages.values()].find((m) => m.type === "proposal" && (m.card as any)?.proposalId === made.body.proposal.id);
  assert.equal((taskCard?.card as any)?.previewEvent?.tasks?.[0]?.text, "Pack laptop", "proposal preview names the exact shared task");
  assert.equal((taskCard?.card as any)?.previewEvent?.tasks?.[0]?.done, false, "proposal preview preserves the task's before-state");
  assert.equal((taskCard?.card as any)?.patch?.tasks?.[0]?.done, true, "proposal preview preserves the proposed task after-state");
  assert.equal(shares.ownerEvents.get("owner")?.[0].tasks?.[0].done, false, "the task stays unchanged until approval");
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config);
  assert.equal(accepted.status, 200, "owner can accept the shared task update");
  assert.equal(shares.ownerEvents.get("owner")?.[0].tasks?.[0].done, true, "accepted task proposal updates the owner checklist");
}

{
  const taskEvent: SchedEvent = {
    id: "e1", title: "Work", category: "work", date: "2026-07-10", start: "09:00", end: "17:00",
    tasks: [{ id: "private", text: "Private task", done: false }],
  };
  const { social, shares, proposals, chat } = seedWithEvent(taskEvent);
  const grant = shares.grants.get("s1");
  assert.ok(grant);
  shares.grants.set("s1", { ...grant, permissions: { ...grant.permissions, edit: true } });
  const blocked = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    kind: "edit", shareId: "s1", eventId: "e1", patch: { tasks: [{ id: "private", text: "Private task", done: true }] },
  });
  assert.equal(blocked.status, 400, "private tasks cannot be changed through a shared event");
  assert.equal(blocked.body.error, "empty_patch");
  assert.equal(shares.ownerEvents.get("owner")?.[0].tasks?.[0].done, false, "private task remains private and unchanged");
}

{
  const { social, shares, proposals, chat } = seed();
  const grant = shares.grants.get("s1");
  assert.ok(grant);
  shares.grants.set("s1", { ...grant, permissions: { ...grant.permissions, edit: true } });
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    kind: "edit",
    shareId: "s1",
    eventId: "e1",
    patch: { title: "Work + lab", start: "10:00", end: "18:00" },
    note: "Could we rename this and start later?",
  }, { now: TEST_NOW });
  assert.equal(made.status, 200, "recipient edit creates a proposal when edit permission is enabled");
  assert.equal(shares.ownerEvents.get("owner")?.[0].title, "Work", "edit proposal does not silently mutate owner event before accept");
  const proposalId = made.body.proposal.id;
  const cardMessage = [...chat.messages.values()].find((m) => m.type === "proposal" && (m.card as any)?.proposalId === proposalId);
  assert.ok(cardMessage, "edit proposal creates a chat card");
  assert.equal((cardMessage!.card as any).kind, "edit", "card is explicitly an edit request");
  assert.equal((cardMessage!.card as any).patch.title, "Work + lab", "card carries the sanitized edit patch");
  assert.equal((cardMessage!.card as any).previewEvent.title, "Work", "edit preview carries the exact original name");
  assert.equal((cardMessage!.card as any).base.start, "09:00", "edit preview carries the exact original time");
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: proposalId, action: "accept" }, config);
  assert.equal(accepted.status, 200, "owner can accept shared edit proposal");
  assert.equal(shares.ownerEvents.get("owner")?.[0].title, "Work + lab", "accepted edit changes the canonical owner event");
  assert.equal(shares.ownerEvents.get("owner")?.[0].start, "10:00", "accepted edit can also move time");
  assert.equal(proposals.proposals.get(proposalId)?.status, "accepted");
}

{
  const { social, shares, proposals, chat } = seed();
  const grant = shares.grants.get("s1");
  assert.ok(grant);
  shares.grants.set("s1", { ...grant, permissions: { ...grant.permissions, edit: true } });
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    kind: "edit",
    shareId: "s1",
    eventId: "e1",
    patch: { title: "Friend title" },
  });
  assert.equal(made.status, 200, "stale edit proposal starts pending");
  shares.ownerEvents.set("owner", [{ id: "e1", title: "Owner newer title", category: "work", date: "2026-07-10", start: "09:00", end: "17:00" }]);
  const stale = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config);
  assert.equal(stale.status, 409, "stale edit proposal voids instead of overwriting newer owner fields");
  assert.equal(proposals.proposals.get(made.body.proposal.id)?.status, "void");
  assert.equal(shares.ownerEvents.get("owner")?.[0].title, "Owner newer title", "newer owner edit survives stale proposal");
}

// Opaque event ids/titles must never leak into user-facing proposal text. If the
// source projection carries an id-like title, the ping falls back to "an event".
{
  const { social, shares, proposals, chat } = seedWithEvent({ id: "e1", title: "umeafjblwy4n", category: "work", date: "2026-07-10", start: "09:00", end: "17:00" });
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  });
  assert.equal(made.status, 200);
  const cardMessage = [...chat.messages.values()].find((m) => m.type === "proposal" && (m.card as any)?.proposalId === made.body.proposal.id);
  assert.ok(cardMessage, "proposal creates a chat card");
  assert.equal(cardMessage!.text, "Proposed a new time for an event");
  assert.equal((cardMessage!.card as any).eventTitle, undefined);
}

{
  const { social, shares, proposals, chat } = seed();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  });
  shares.ownerEvents.set("owner", [{ id: "e1", title: "Work", category: "work", date: "2026-07-10", start: "11:00", end: "17:00" }]);
  const stale = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config);
  assert.equal(stale.status, 409, "stale proposal voids instead of overwriting newer owner edit");
  assert.equal(proposals.proposals.get(made.body.proposal.id)?.status, "void");
}

// Expiry is a terminal outcome, not a silent failure. Returning the terminal
// proposal lets the route notify the requester exactly once without exposing
// anything to a blocked/non-participant caller.
{
  const { social, shares, proposals, chat } = seed();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  }, { now: "2020-01-01T00:00:00.000Z" });
  const expired = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config);
  assert.equal(expired.status, 410);
  assert.equal(expired.body.error, "proposal_expired");
  assert.equal(expired.body.proposal.status, "expired", "terminal proposal is returned for the gated expiry notification");
  assert.deepEqual(proposalOutcomePushCopy(expired.body.proposal), {
    title: "Request expired",
    body: "Your reschedule request expired before it was answered.",
  });
}

// A block between owner and recipient after a proposal is already pending must
// sever it — same "block severs everything" rule as chat/mutate. Neither side
// should be able to act on a proposal tied to a blocked relationship.
{
  const { social, shares, proposals, chat } = seed();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  });
  assert.equal(made.status, 200, "proposal created while still connected");
  applySocialConnectionActionInMemory(social, "owner", socialPairId("owner", "friend"), "block");
  const acceptAfterBlock = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config);
  assert.equal(acceptAfterBlock.status, 409, "a block voids the proposal instead of leaking a distinct 'blocked' error");
  assert.equal(acceptAfterBlock.body.error, "proposal_not_pending", "block-voided proposal reads identically to any other resolved proposal");
  assert.equal(proposals.proposals.get(made.body.proposal.id)?.status, "void", "proposal is voided, not silently accepted");
  assert.equal(shares.ownerEvents.get("owner")?.[0].date, "2026-07-10", "owner's canonical event is untouched by a blocked proposal");
}

// REGRESSION (found via sharing-conversation-simulation): participantCanSeeShare()
// short-circuits true for the share owner without checking blocks, since an
// owner always "can see" their own share. applyShareProposeInMemory relied on
// that same helper for its only block check, so an OWNER-initiated proposal
// skipped the block check entirely — the owner could keep pinging a recipient
// with reschedule proposals (and the chat message that comes with each one)
// after that recipient had blocked them. Fixed by re-checking the block
// against the resolved toUid regardless of which side initiates.
{
  const { social, shares, proposals, chat } = seed();
  applySocialConnectionActionInMemory(social, "friend", socialPairId("owner", "friend"), "block");
  const ownerProposes = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  });
  assert.equal(ownerProposes.status, 403, "an owner cannot propose a reschedule to a recipient who has blocked them");
  assert.equal(ownerProposes.body.error, "share_forbidden");
}

// The immutable card snapshot must never turn the richer preview into a privacy
// leak. Pay, private notes, and private tasks are absent unless the grant
// explicitly projects the corresponding field.
{
  const { social, shares, proposals, chat } = seedWithEvent({
    id: "e1", title: "Private shift", category: "work", date: "2026-07-10", start: "09:00", end: "17:00",
    notes: "Personal note", tasks: [{ id: "secret", text: "Private task", done: false }],
    payRate: 99, commission: 50, actualPayReceived: 500, workProfileId: "private-job",
  });
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1", eventId: "e1", proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  });
  assert.equal(made.status, 200);
  const card = [...chat.messages.values()].find((m) => m.type === "proposal" && (m.card as any)?.proposalId === made.body.proposal.id)?.card as any;
  assert.ok(card?.previewEvent, "proposal includes a filtered preview snapshot");
  for (const field of ["notes", "tasks", "payRate", "commission", "actualPayReceived", "workProfileId"]) {
    assert.equal(field in card.previewEvent, false, `proposal preview does not expose private ${field}`);
  }
}

// Group edits are one broadcast proposal with independent decisions. The
// requester is the only finalizer, and only the frozen acceptor set changes.
{
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "edit",
    groupId: "group-proposals",
    shareId: "group-share",
    eventId: "group-event-master",
    patch: {
      done: true,
      cancelled: true,
      tags: ["approved", "group"],
      tasks: [{ id: "pack", text: "Pack laptop", done: true }],
      payRate: 999,
      actualPayReceived: 999,
    },
  }, { groupMemberUids: memberUids, now: TEST_NOW });
  assert.equal(made.status, 200);
  const pid = made.body.proposal.id;
  assert.equal(made.body.proposal.masterUid, "master");
  assert.deepEqual(made.body.proposal.participantUids, memberUids);
  assert.equal(made.body.proposal.responseByUid.master, "accepted", "the request itself records the master's consent");
  assert.equal("payRate" in made.body.proposal.patch, false, "private money values never enter a broadcast proposal");
  assert.equal("actualPayReceived" in made.body.proposal.patch, false);

  const outsider = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "outsider", tier: "pro" }, { pid, action: "accept" }, config, { groupState: groups });
  assert.equal(outsider.status, 403, "nonparticipants cannot answer a group proposal");
  const malformed = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "later" }, config, { groupState: groups });
  assert.equal(malformed.status, 400, "an invalid group response is rejected rather than treated as a decline");
  assert.equal(proposals.proposals.get(pid)?.responseByUid?.acceptor, "pending");
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.proposal.status, "pending", "a participant response never finalizes the group proposal");
  const acceptedAgain = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups });
  assert.equal(acceptedAgain.body.idempotent, true, "repeated acceptance is idempotent");
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "decliner", tier: "plus" }, { pid, action: "decline" }, config, { groupState: groups }).status, 200);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "finalize" }, config, { groupState: groups }).status, 403, "only the requester can finalize");
  assert.equal(shares.ownerEvents.get("master")?.[0].done, false, "nothing applies before master finalization");

  const finalized = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups });
  assert.equal(finalized.status, 200);
  assert.deepEqual(finalized.body.proposal.acceptedParticipantUids, ["master", "acceptor"]);
  for (const uid of ["master", "acceptor"]) {
    const event = shares.ownerEvents.get(uid)?.[0];
    assert.equal(event?.done, true, `${uid} receives the accepted status change`);
    assert.equal(event?.cancelled, true, `${uid} receives the money-linked cancellation state`);
    assert.deepEqual(event?.tags, ["approved", "group"]);
    assert.equal(event?.tasks?.[0].done, true);
  }
  assert.equal(shares.ownerEvents.get("master")?.[0].payRate, 45, "master money stays private and unchanged");
  assert.equal(shares.ownerEvents.get("acceptor")?.[0].payRate, 30, "participant money stays private and unchanged");
  assert.equal(shares.ownerEvents.get("decliner")?.[0].done, false, "decliners are untouched");
  assert.equal(shares.ownerEvents.get("decliner")?.[0].payRate, 60);
  const finalizedAgain = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups });
  assert.equal(finalizedAgain.body.idempotent, true, "repeated finalization does not reapply changes");
}

// Applicability is rechecked when a response arrives, so a former group member
// cannot consent to a proposal that was broadcast before they left.
{
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "reschedule", groupId: "group-proposals", shareId: "group-share", eventId: "group-event-master",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  }, { groupMemberUids: memberUids });
  const group = groups.groups.get("group-proposals")!;
  groups.groups.set(group.groupId, { ...group, memberUids: group.memberUids.filter((uid) => uid !== "acceptor") });
  const departed = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config, { groupState: groups });
  assert.equal(departed.status, 403, "former participants cannot answer a pending group proposal");
}

// Group create uses one shared identity across accepted calendars and cannot
// duplicate under retries. Decliners receive no event.
{
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "create",
    groupId: "group-proposals",
    shareId: "group:group-proposals",
    event: { title: "Group dinner", category: "social", date: "2026-07-12", start: "18:00", end: "20:00", tags: ["friends"] },
  }, { groupMemberUids: memberUids });
  assert.equal(made.status, 200);
  const pid = made.body.proposal.id;
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups }).status, 200);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups }).body.idempotent, true);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "decliner", tier: "plus" }, { pid, action: "decline" }, config, { groupState: groups }).status, 200);
  const finalized = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups });
  assert.equal(finalized.status, 200);
  const masterCopy = shares.ownerEvents.get("master")?.filter((event) => event.sourceProposalId === pid) || [];
  const acceptorCopy = shares.ownerEvents.get("acceptor")?.filter((event) => event.sourceProposalId === pid) || [];
  const declinerCopy = shares.ownerEvents.get("decliner")?.filter((event) => event.sourceProposalId === pid) || [];
  assert.equal(masterCopy.length, 1);
  assert.equal(acceptorCopy.length, 1);
  assert.equal(declinerCopy.length, 0);
  assert.equal(masterCopy[0].sharedPlanId, acceptorCopy[0].sharedPlanId, "all accepted copies share one collaboration identity");
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups }).body.idempotent, true);
  assert.equal(shares.ownerEvents.get("acceptor")?.filter((event) => event.sourceProposalId === pid).length, 1, "finalize retry cannot duplicate a create");
}

// Reschedule and delete target participant copies by sharedPlanId even when
// their local event ids differ from the source owner's id.
for (const kind of ["reschedule", "delete"] as const) {
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind,
    groupId: "group-proposals",
    shareId: "group-share",
    eventId: "group-event-master",
    ...(kind === "reschedule" ? { proposed: { date: "2026-07-11", start: "10:00", end: "18:00" } } : {}),
  }, { groupMemberUids: memberUids });
  assert.equal(made.status, 200);
  const pid = made.body.proposal.id;
  applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups });
  applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "decliner", tier: "plus" }, { pid, action: "decline" }, config, { groupState: groups });
  const finalized = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups });
  assert.equal(finalized.status, 200);
  if (kind === "reschedule") {
    assert.equal(shares.ownerEvents.get("master")?.[0].date, "2026-07-11");
    assert.equal(shares.ownerEvents.get("acceptor")?.[0].date, "2026-07-11");
    assert.equal(shares.ownerEvents.get("decliner")?.[0].date, "2026-07-10");
  } else {
    assert.equal(shares.ownerEvents.get("master")?.length, 0);
    assert.equal(shares.ownerEvents.get("acceptor")?.length, 0);
    assert.equal(shares.ownerEvents.get("decliner")?.length, 1);
  }
}

// Accepted group-plan copies do not live under a regular share grant. Their
// later edits must still be confirm-gated and use the immutable shared plan id
// so every accepter's local copy changes together (regression for duration-only
// follow-ups that previously became a successful-looking no-op).
{
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const created = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "create",
    groupId: "group-proposals",
    shareId: "group:group-proposals",
    event: { title: "Gym Session", category: "fitness", date: "2026-07-12", start: "18:00", end: "19:00" },
  }, { groupMemberUids: memberUids });
  assert.equal(created.status, 200);
  const createPid = created.body.proposal.id;
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid: createPid, action: "accept" }, config, { groupState: groups }).status, 200);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "decliner", tier: "plus" }, { pid: createPid, action: "decline" }, config, { groupState: groups }).status, 200);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid: createPid, action: "finalize" }, config, { groupState: groups }).status, 200);
  const masterEvent = shares.ownerEvents.get("master")!.find((event) => event.sourceProposalId === createPid)!;
  assert.ok(masterEvent.sharedPlanId, "accepted group event has a shared-plan identity");

  const edited = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "edit",
    groupId: "group-proposals",
    shareId: "group:group-proposals",
    eventId: masterEvent.id,
    patch: { end: "19:15" },
  }, { groupMemberUids: memberUids });
  assert.equal(edited.status, 200, "an accepted group event can be edited without a calendar grant");
  const editPid = edited.body.proposal.id;
  assert.equal(edited.body.proposal.patch.end, "19:15", "duration edit retains the exact requested end");
  assert.equal(edited.body.proposal.base.end, "19:00", "preview has the before duration");
  assert.equal(edited.body.proposal.targetSharedPlanId, masterEvent.sharedPlanId, "finalization uses shared identity, not a device-local id");
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid: editPid, action: "accept" }, config, { groupState: groups }).status, 200);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid: editPid, action: "finalize" }, config, { groupState: groups }).status, 200);
  assert.equal(shares.ownerEvents.get("master")!.find((event) => event.sharedPlanId === masterEvent.sharedPlanId)?.end, "19:15");
  assert.equal(shares.ownerEvents.get("acceptor")!.find((event) => event.sharedPlanId === masterEvent.sharedPlanId)?.end, "19:15");
  assert.equal(shares.ownerEvents.get("decliner")!.find((event) => event.sharedPlanId === masterEvent.sharedPlanId), undefined, "a declined original invitation never gains later edits");

  shares.ownerEvents.get("master")!.push({
    ...masterEvent,
    id: "forged-group-event",
    sharedPlanId: "plan_forged",
    sourceProposalId: "missing-proposal",
  });
  const forged = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "edit", groupId: "group-proposals", shareId: "group:group-proposals", eventId: "forged-group-event", patch: { end: "19:30" },
  }, { groupMemberUids: memberUids });
  assert.equal(forged.status, 409, "a fabricated group marker cannot become a group-wide edit");
}

// A stale accepted calendar aborts the whole staged finalization; no other
// accepted participant is partially updated.
{
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "reschedule", groupId: "group-proposals", shareId: "group-share", eventId: "group-event-master",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  }, { groupMemberUids: memberUids });
  const pid = made.body.proposal.id;
  applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups });
  shares.ownerEvents.set("master", [{ ...shares.ownerEvents.get("master")![0], start: "08:30" }]);
  const finalized = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups });
  assert.equal(finalized.status, 409);
  assert.equal(proposals.proposals.get(pid)?.status, "void");
  assert.equal(shares.ownerEvents.get("acceptor")?.[0].date, "2026-07-10", "accepted peer stays unchanged after atomic abort");
}

// Sender-side cancel: the proposer can withdraw their own pending DM proposal.
// They were never offered "decline" (they aren't the recipient) and had no way
// to withdraw a request at all before this.
{
  const { social, shares, proposals, chat } = seed();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  }, { now: TEST_NOW });
  const pid = made.body.proposal.id;
  const forbidden = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid, action: "cancel" }, config);
  assert.equal(forbidden.status, 403, "only the proposal's own sender can cancel it");
  assert.equal(social.inbox.get("owner")?.pendingProposals, 1, "a rejected cancel attempt leaves the recipient's pending count untouched");
  const cancelled = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, { pid, action: "cancel" }, config);
  assert.equal(cancelled.status, 200, "the sender can cancel their own pending proposal");
  assert.equal(cancelled.body.proposal.status, "void");
  assert.equal(social.inbox.get("owner")?.pendingProposals, 0, "cancelling clears the recipient's pending counter");
  const card = [...chat.messages.values()].find((m) => m.type === "proposal" && (m.card as any)?.proposalId === pid);
  assert.equal((card?.card as any)?.status, "void", "the chat card reflects the cancellation");
  const again = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid, action: "accept" }, config);
  assert.equal(again.status, 409, "a cancelled proposal can no longer be accepted");
}

// Sender-side cancel for group proposals: only the master (creator) may cancel,
// and doing so clears every still-pending participant's inbox count without
// disturbing anyone who already responded.
{
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "reschedule", groupId: "group-proposals", shareId: "group-share", eventId: "group-event-master",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
  }, { groupMemberUids: memberUids });
  const pid = made.body.proposal.id;
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups }).status, 200);
  const forbidden = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "cancel" }, config, { groupState: groups });
  assert.equal(forbidden.status, 403, "only the group proposal's master can cancel it");
  const cancelled = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "cancel" }, config, { groupState: groups });
  assert.equal(cancelled.status, 200, "the master can cancel their own pending group proposal");
  assert.equal(cancelled.body.proposal.status, "void");
  assert.equal(social.inbox.get("decliner")?.pendingProposals, 0, "cancelling clears the still-pending decliner's inbox count");
  const finalizeAfterCancel = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups });
  assert.equal(finalizeAfterCancel.status, 409, "a cancelled group proposal can no longer be finalized");
}

// Multi-day spans through the proposal pipeline: reschedule preserves span
// length by default (shifting endDate along with date), an explicit endDate
// in the same reschedule overrides that auto-shift, and edit proposals can
// extend/shorten/clear a span outright.
{
  const tripEvent: SchedEvent = {
    id: "e1", title: "Trip to Miami", category: "work",
    date: "2026-07-10", endDate: "2026-07-14", start: "00:00", end: "23:59", allDay: true,
  };
  const { social, shares, proposals, chat } = seedWithEvent(tripEvent);
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1", eventId: "e1", proposed: { date: "2026-07-12" },
  });
  assert.equal(made.status, 200, "reschedule proposal on a multi-day span is accepted");
  assert.equal(made.body.proposal.proposed.date, "2026-07-12");
  assert.equal(made.body.proposal.proposed.endDate, "2026-07-16", "moving only the start date shifts the whole 5-day span, not just day one");
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: made.body.proposal.id, action: "accept" }, config);
  assert.equal(accepted.status, 200);
  assert.equal(shares.ownerEvents.get("owner")?.[0].date, "2026-07-12");
  assert.equal(shares.ownerEvents.get("owner")?.[0].endDate, "2026-07-16", "accepting the reschedule keeps the span's length on the owner's canonical event");
}

{
  const tripEvent: SchedEvent = {
    id: "e1", title: "Trip to Miami", category: "work",
    date: "2026-07-10", endDate: "2026-07-14", start: "00:00", end: "23:59", allDay: true,
  };
  const { social, shares, proposals, chat } = seedWithEvent(tripEvent);
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1", eventId: "e1", proposed: { date: "2026-07-12", endDate: "2026-07-13" },
  });
  assert.equal(made.status, 200, "an explicit endDate in a reschedule overrides the auto-preserved span length");
  assert.equal(made.body.proposal.proposed.endDate, "2026-07-13", "the caller's own shorter span wins over the auto-shift");
}

{
  const tripEvent: SchedEvent = {
    id: "e1", title: "Trip to Miami", category: "work",
    date: "2026-07-10", endDate: "2026-07-14", start: "00:00", end: "23:59", allDay: true,
  };
  const { social, shares, proposals, chat } = seedWithEvent(tripEvent);
  const grant = shares.grants.get("s1");
  assert.ok(grant);
  shares.grants.set("s1", { ...grant, permissions: { ...grant.permissions, edit: true } });
  const extend = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    kind: "edit", shareId: "s1", eventId: "e1", patch: { endDate: "2026-07-20" },
  });
  assert.equal(extend.status, 200, "an edit proposal can extend a span's endDate");
  assert.equal(extend.body.proposal.proposed.endDate, "2026-07-20");
  assert.equal(extend.body.proposal.proposed.date, "2026-07-10", "extending the span does not touch the start date");
  const extendAccepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: extend.body.proposal.id, action: "accept" }, config);
  assert.equal(extendAccepted.status, 200);
  assert.equal(shares.ownerEvents.get("owner")?.[0].endDate, "2026-07-20", "accepted extension lands on the owner's calendar");

  const clear = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    kind: "edit", shareId: "s1", eventId: "e1", patch: { endDate: null },
  });
  assert.equal(clear.status, 200, "an edit proposal can clear a span back to a single day");
  assert.equal(clear.body.proposal.proposed.endDate, undefined, "clearing endDate removes the span from the proposed time");
  const clearAccepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: clear.body.proposal.id, action: "accept" }, config);
  assert.equal(clearAccepted.status, 200);
  assert.equal(shares.ownerEvents.get("owner")?.[0].endDate, undefined, "accepted clear removes the span from the owner's canonical event");
}

// A group "create" proposal for a brand-new multi-day event must carry endDate
// through to every accepted participant's calendar on finalize — this was a
// live bug in acceptedProposalCreateEvent, which built the finalized event from
// proposal.current but forgot to copy endDate, silently truncating any shared
// multi-day trip down to its first day for every participant who accepted.
{
  const { social, shares, proposals, chat, groups, memberUids } = seedGroupProposal();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, {
    kind: "create",
    groupId: "group-proposals",
    shareId: "group:group-proposals",
    event: { title: "Trip to Miami", category: "personal", date: "2026-07-20", endDate: "2026-07-24", allDay: true },
  }, { groupMemberUids: memberUids });
  assert.equal(made.status, 200);
  assert.equal(made.body.proposal.current.endDate, "2026-07-24", "the proposal itself records the full span");
  const pid = made.body.proposal.id;
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "acceptor", tier: "plus" }, { pid, action: "accept" }, config, { groupState: groups }).status, 200);
  assert.equal(applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "decliner", tier: "plus" }, { pid, action: "decline" }, config, { groupState: groups }).status, 200);
  const finalized = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "master", tier: "pro" }, { pid, action: "finalize" }, config, { groupState: groups });
  assert.equal(finalized.status, 200);
  const masterCopy = shares.ownerEvents.get("master")?.find((event) => event.sourceProposalId === pid);
  const acceptorCopy = shares.ownerEvents.get("acceptor")?.find((event) => event.sourceProposalId === pid);
  assert.equal(masterCopy?.endDate, "2026-07-24", "the requester's own calendar gets the full 5-day span, not just day one");
  assert.equal(acceptorCopy?.endDate, "2026-07-24", "every accepting participant's calendar gets the full span");
  assert.equal(masterCopy?.allDay, true);
}

console.log("share proposal self-test passed");
process.exit(0);
