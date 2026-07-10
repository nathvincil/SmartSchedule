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
  createProposalMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  socialPairId,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: false, proposals: true, plannerChat: false, icsFeed: false },
  limits: { maxRecipientsPerShare: 5, maxEventsPerShare: 20, maxActiveSharesFree: 1 },
};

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

{
  const { social, shares, proposals, chat } = seed();
  const made = applyShareProposeInMemory(shares, social, proposals, chat, { uid: "friend", tier: "free" }, {
    shareId: "s1",
    eventId: "e1",
    proposed: { date: "2026-07-11", start: "10:00", end: "18:00" },
    note: "Could this work?",
  }, { now: "2026-07-09T12:00:00.000Z" });
  assert.equal(made.status, 200, "recipient can propose on view-only share");
  assert.equal(social.inbox.get("owner")?.pendingProposals, 1, "owner gets pending proposal counter");
  const proposalId = made.body.proposal.id;
  const cardMessage = [...chat.messages.values()].find((m) => m.type === "proposal" && (m.card as any)?.proposalId === proposalId);
  assert.ok(cardMessage, "proposal creates a chat card");
  assert.equal((cardMessage!.card as any).proposed.date, "2026-07-11", "card carries the proposed time inline");
  assert.equal((cardMessage!.card as any).status, "pending", "card starts pending");
  const accepted = applyShareProposalRespondInMemory(shares, social, proposals, chat, { uid: "owner", tier: "plus" }, { pid: proposalId, action: "accept" }, config);
  assert.equal(accepted.status, 200, "owner can accept recipient proposal");
  assert.equal(shares.ownerEvents.get("owner")?.[0].date, "2026-07-11", "accept mutates owner canonical event");
  assert.equal(proposals.proposals.get(proposalId)?.status, "accepted");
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

console.log("share proposal self-test passed");
process.exit(0);
