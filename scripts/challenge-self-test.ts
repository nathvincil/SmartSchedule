import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applySocialConnectInMemory,
  applySocialConnectionActionInMemory,
  applyXpEventInMemory,
  createChallengeMemoryState,
  createChatMemoryState,
  createSocialMemoryState,
  createXpServerMemoryState,
  proposeChallengeInMemory,
  readChallengeInMemory,
  respondToChallengeInMemory,
  socialPairId,
} = await import("../server.ts");

const user = (uid: string) => ({ uid, tier: "free" as const });

function connect(social: ReturnType<typeof createSocialMemoryState>, a: string, b: string): void {
  assert.equal(applySocialConnectInMemory(social, a, b).httpStatus, 200);
  const accepted = applySocialConnectInMemory(social, b, a);
  assert.equal(accepted.connection?.status, "accepted", `${a}/${b} fixture must be an accepted connection`);
}

function grant(
  xp: ReturnType<typeof createXpServerMemoryState>,
  uid: string,
  itemId: string,
  amount: number,
  timestamp: string,
  now = new Date(timestamp).valueOf() + 60_000,
): void {
  const result = applyXpEventInMemory(xp, uid, {
    source: "courseItem",
    action: "completion",
    itemId,
    timestamp,
    amount,
  }, new Date(now));
  assert.equal(result.status, 200, `${itemId} should be accepted by the real XP policy`);
  assert.equal(result.body.grantedXp, amount, `${itemId} should grant its fixture XP`);
}

// Fair baseline + delta winner: Alice has 400 XP banked before the race while Bob
// has only 50. Bob must still win after earning 60 during the window to Alice's 10.
const social = createSocialMemoryState();
const challenges = createChallengeMemoryState();
const chats = createChatMemoryState();
const xp = createXpServerMemoryState();
connect(social, "alice", "bob");
grant(xp, "alice", "alice-pre-1", 150, "2026-08-01T12:00:00.000Z");
grant(xp, "alice", "alice-pre-2", 150, "2026-08-02T12:00:00.000Z");
grant(xp, "alice", "alice-pre-3", 100, "2026-08-03T12:00:00.000Z");
grant(xp, "bob", "bob-pre-1", 50, "2026-08-01T13:00:00.000Z");

const proposed = proposeChallengeInMemory(social, challenges, chats, user("alice"), {
  toUid: "bob",
  windowDays: 3,
}, "2026-08-10T12:00:00.000Z");
assert.equal(proposed.status, 200, "connected friends can propose a challenge");
assert.equal(proposed.body.challenge.status, "pending");
assert.equal(proposed.body.challenge.startedAt, undefined, "a proposal has no start clock or baseline before acceptance");
assert.equal([...chats.messages.values()].some((message) => message.type === "proposal" && message.card?.kind === "challenge"), true, "proposal reuses the existing inline chat-card path");

const challengeId = String(proposed.body.challenge.id);
const accepted = await respondToChallengeInMemory(
  social,
  challenges,
  xp,
  chats,
  user("bob"),
  { challengeId, action: "accept" },
  "2026-08-10T12:00:00.000Z",
);
assert.equal(accepted.status, 200);
assert.equal(accepted.body.challenge.fromStartXp, 400, "accept snapshots the challenger's real current total");
assert.equal(accepted.body.challenge.toStartXp, 50, "accept snapshots the recipient's real current total");
assert.equal(accepted.body.challenge.fromDeltaXp, 0, "progress starts at zero rather than exposing the 400-XP raw total");
assert.equal(accepted.body.challenge.toDeltaXp, 0, "both racers start from an even zero delta");

grant(xp, "alice", "alice-race", 10, "2026-08-10T13:00:00.000Z");
grant(xp, "bob", "bob-race", 60, "2026-08-10T13:05:00.000Z");
// This post-window XP must not be counted even though the lazy completion read happens later.
grant(xp, "alice", "alice-after-window", 80, "2026-08-14T13:00:00.000Z");
const completed = await readChallengeInMemory(
  social,
  challenges,
  xp,
  chats,
  user("alice"),
  challengeId,
  "2026-08-14T14:00:00.000Z",
);
assert.equal(completed.body.challenge.status, "completed", "reading after endsAt lazily completes the race");
assert.equal(completed.body.challenge.fromDeltaXp, 10, "only XP earned inside the fixed race window counts");
assert.equal(completed.body.challenge.toDeltaXp, 60);
assert.equal(completed.body.challenge.winnerUid, "bob", "the 400-XP pre-challenge leader loses because winner selection uses deltas");

// Decline is terminal, and the sender can never self-approve.
const declineSocial = createSocialMemoryState();
const declineChallenges = createChallengeMemoryState();
const declineChats = createChatMemoryState();
const declineXp = createXpServerMemoryState();
connect(declineSocial, "carol", "dana");
const declineProposal = proposeChallengeInMemory(declineSocial, declineChallenges, declineChats, user("carol"), { toUid: "dana", windowDays: 7 });
const declineId = String(declineProposal.body.challenge.id);
const selfApprove = await respondToChallengeInMemory(declineSocial, declineChallenges, declineXp, declineChats, user("carol"), { challengeId: declineId, action: "accept" });
assert.equal(selfApprove.status, 403, "fromUid cannot self-approve a challenge");
const declined = await respondToChallengeInMemory(declineSocial, declineChallenges, declineXp, declineChats, user("dana"), { challengeId: declineId, action: "decline" });
assert.equal(declined.body.challenge.status, "declined");
const acceptAfterDecline = await respondToChallengeInMemory(declineSocial, declineChallenges, declineXp, declineChats, user("dana"), { challengeId: declineId, action: "accept" });
assert.equal(acceptAfterDecline.status, 409, "decline is terminal and cannot be accepted later");
assert.equal(declineChallenges.challenges.get(declineId)?.status, "declined");

// Non-connected and blocked targets are rejected before either a challenge or chat card exists.
const isolatedSocial = createSocialMemoryState();
const isolatedChallenges = createChallengeMemoryState();
const isolatedChats = createChatMemoryState();
const unconnected = proposeChallengeInMemory(isolatedSocial, isolatedChallenges, isolatedChats, user("erin"), { toUid: "finn", windowDays: 3 });
assert.equal(unconnected.status, 403);
assert.equal(isolatedChallenges.challenges.size, 0, "unconnected proposal creates no challenge document");
assert.equal(isolatedChats.messages.size, 0, "unconnected proposal creates no notification card");
connect(isolatedSocial, "erin", "finn");
applySocialConnectionActionInMemory(isolatedSocial, "finn", socialPairId("erin", "finn"), "block");
const blocked = proposeChallengeInMemory(isolatedSocial, isolatedChallenges, isolatedChats, user("erin"), { toUid: "finn", windowDays: 3 });
assert.equal(blocked.status, 403);
assert.equal(blocked.body.error, "recipient_not_connected", "blocked and unconnected targets have the same non-probing error");
assert.equal(isolatedChallenges.challenges.size, 0, "blocked proposal creates no challenge document");
assert.equal(isolatedChats.messages.size, 0, "blocked proposal creates no notification card");

// Exact-tie lazy completion has no winnerUid and needs no scheduled job.
const tieSocial = createSocialMemoryState();
const tieChallenges = createChallengeMemoryState();
const tieChats = createChatMemoryState();
const tieXp = createXpServerMemoryState();
connect(tieSocial, "gina", "hugo");
const tieProposal = proposeChallengeInMemory(tieSocial, tieChallenges, tieChats, user("gina"), { toUid: "hugo", windowDays: 3 }, "2026-08-20T11:00:00.000Z");
const tieId = String(tieProposal.body.challenge.id);
await respondToChallengeInMemory(tieSocial, tieChallenges, tieXp, tieChats, user("hugo"), { challengeId: tieId, action: "accept" }, "2026-08-20T12:00:00.000Z");
grant(tieXp, "gina", "gina-race", 25, "2026-08-20T13:00:00.000Z");
grant(tieXp, "hugo", "hugo-race", 25, "2026-08-20T13:05:00.000Z");
const tied = await readChallengeInMemory(tieSocial, tieChallenges, tieXp, tieChats, user("hugo"), tieId, "2026-08-24T12:00:00.000Z");
assert.equal(tied.body.challenge.status, "completed");
assert.equal(tied.body.challenge.fromDeltaXp, 25);
assert.equal(tied.body.challenge.toDeltaXp, 25);
assert.equal(tied.body.challenge.winnerUid, undefined, "an exact tie stores no winner");

// Two near-simultaneous accepts serialize through the same transaction boundary:
// one snapshots, the retry observes active and returns the identical baseline.
const raceSocial = createSocialMemoryState();
const raceChallenges = createChallengeMemoryState();
const raceChats = createChatMemoryState();
const raceXp = createXpServerMemoryState();
connect(raceSocial, "ivy", "jules");
grant(raceXp, "ivy", "ivy-pre", 75, "2026-08-25T10:00:00.000Z");
grant(raceXp, "jules", "jules-pre", 30, "2026-08-25T10:05:00.000Z");
const raceProposal = proposeChallengeInMemory(raceSocial, raceChallenges, raceChats, user("ivy"), { toUid: "jules", windowDays: 7 }, "2026-08-26T11:00:00.000Z");
const raceId = String(raceProposal.body.challenge.id);
const [acceptA, acceptB] = await Promise.all([
  respondToChallengeInMemory(raceSocial, raceChallenges, raceXp, raceChats, user("jules"), { challengeId: raceId, action: "accept" }, "2026-08-26T12:00:00.000Z"),
  respondToChallengeInMemory(raceSocial, raceChallenges, raceXp, raceChats, user("jules"), { challengeId: raceId, action: "accept" }, "2026-08-26T12:00:00.000Z"),
]);
assert.deepEqual([acceptA.status, acceptB.status], [200, 200]);
assert.equal(Number(acceptA.body.idempotent === true) + Number(acceptB.body.idempotent === true), 1, "exactly one concurrent accept is the idempotent retry");
assert.equal(acceptA.body.challenge.fromStartXp, 75);
assert.equal(acceptB.body.challenge.fromStartXp, 75, "concurrent retry does not resnapshot the challenger");
assert.equal(acceptA.body.challenge.toStartXp, 30);
assert.equal(acceptB.body.challenge.toStartXp, 30, "concurrent retry does not resnapshot the recipient");
assert.equal(raceChallenges.challenges.get(raceId)?.status, "active");
assert.equal(raceChallenges.challenges.get(raceId)?.startedAt, "2026-08-26T12:00:00.000Z", "double accept produces one consistent start clock");

console.log("challenge server self-test passed");
process.exit(0);
