/**
 * Regression coverage for People notification state. The same server cursor is
 * consumed by web, iOS, and Android, so this validates the two-user contract
 * without relying on a particular client renderer.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildPeopleChatActivityMaps,
  groupUnseenShareUpdatesByOwner,
  legacyReceivedSharesNeedingBaseline,
  unseenReceivedShareUpdates,
} from "../src/lib/peopleActivity.ts";
import type { SharingConfig, SocialChatMessage, SocialChatThread } from "../src/lib/types.ts";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyShareActivityReadInMemory,
  applyChatReadInMemory,
  applyChatSendInMemory,
  applyShareCreateInMemory,
  applyShareRespondInMemory,
  applyShareUpdateInMemory,
  applySocialConnectInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createShareMemoryState,
  createSocialMemoryState,
  listChatThreadsInMemory,
  listSharesMineInMemory,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const config: SharingConfig = {
  ok: true,
  sharing: { enabled: true, chat: true, groups: true, proposals: true, plannerChat: true, icsFeed: true },
  limits: { maxRecipientsPerShare: 50, maxEventsPerShare: 2000, maxActiveSharesFree: 1 },
};

let passed = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  assert.deepEqual(actual, expected, label);
  passed += 1;
}

// ── Chat state: a person or group shows the exact unread source ─────────────
const dmThread: SocialChatThread = {
  chatId: "dm:alex:blair",
  kind: "dm",
  memberUids: ["alex", "blair"],
  profiles: [],
  unread: 2,
  lastMessageAt: "2026-07-31T12:00:00.000Z",
};
const groupThread: SocialChatThread = {
  chatId: "group:study",
  kind: "group",
  groupId: "study",
  memberUids: ["alex", "blair", "casey"],
  profiles: [],
  unread: 1,
  lastMessageAt: "2026-07-31T12:01:00.000Z",
};
const messages = new Map<string, SocialChatMessage | null>([
  [dmThread.chatId, { id: "m1", chatId: dmThread.chatId, senderUid: "blair", type: "proposal", text: "Can we move it?", ts: "2026-07-31T12:00:00.000Z" }],
  [groupThread.chatId, { id: "m2", chatId: groupThread.chatId, senderUid: "casey", type: "planner", text: "The plan changed", ts: "2026-07-31T12:01:00.000Z" }],
]);
const activities = buildPeopleChatActivityMaps([dmThread, groupThread], messages, "alex");
check("DM proposal is attributed to the other person", activities.byUid.get("blair")?.kind, "proposal");
check("DM unread count is preserved", activities.byUid.get("blair")?.unread, 2);
check("group planner update is attributed to its group", activities.byGroupId.get("study")?.kind, "planner");

// ── Share state: recipient sees updates once and only once ──────────────────
const social = createSocialMemoryState();
const shares = createShareMemoryState();
upsertSocialProfileInMemory(social, "alex", { displayName: "Alex", handle: "alex_test" }, { email: "alex@example.com" });
upsertSocialProfileInMemory(social, "blair", { displayName: "Blair", handle: "blair_test" }, { email: "blair@example.com" });
upsertSocialProfileInMemory(social, "casey", { displayName: "Casey", handle: "casey_test" }, { email: "casey@example.com" });
applySocialConnectInMemory(social, "blair", "alex");
applySocialConnectInMemory(social, "alex", "blair");

// ── Chat read state: opening a conversation clears that exact delivery ──────
const chats = createChatMemoryState();
const groups = createGroupMemoryState();
const sentChat = applyChatSendInMemory(social, chats, groups, { uid: "blair" }, {
  toUid: "alex",
  text: "Can you review the schedule?",
  clientMsgId: "activity-read-1",
}, { now: "2026-07-31T09:30:00.000Z" });
check("connected contact can send Alex a message", sentChat.status, 200);
const unreadBeforeOpen = listChatThreadsInMemory(social, chats, "alex", groups).threads;
check("Alex sees one unread delivery before opening the chat", unreadBeforeOpen[0]?.unread, 1);
const openedChatId = unreadBeforeOpen[0]?.chatId || "";
const readChat = applyChatReadInMemory(social, chats, { uid: "alex" }, { chatId: openedChatId }, "2026-07-31T09:31:00.000Z", groups);
check("opening the conversation acknowledges its delivery", readChat.status, 200);
const unreadAfterOpen = listChatThreadsInMemory(social, chats, "alex", groups).threads;
check("only the opened conversation's badge clears", unreadAfterOpen[0]?.unread, 0);
const activitiesAfterOpen = buildPeopleChatActivityMaps(unreadAfterOpen, new Map(), "alex");
check("a read conversation no longer produces a person-row indicator", activitiesAfterOpen.byUid.has("blair"), false);

// ── UI route: a notification tap must reach the item that caused it ─────────
const peopleScreenSource = await readFile(new URL("../src/screens/PeopleScreen.tsx", import.meta.url), "utf8");
check(
  "an unread person row opens the profile sheet so message, share, challenge, report, and block remain available",
  /const openConnection = \(connection: SocialConnection\)[\s\S]{0,700}setSelected\(connection\);/.test(peopleScreenSource),
  true,
);
check(
  "share-only activity keeps the focused profile preview route",
  /const shareActivity = shareActivityByUid\.get\(uid\);[\s\S]{0,500}setSelected\(connection\);/.test(peopleScreenSource),
  true,
);
check(
  "the profile sheet can explicitly open the conversation",
  /onMessage=\{\(profile\) => \{[\s\S]{0,260}setChatWith\(profile\);/.test(peopleScreenSource),
  true,
);

const created = applyShareCreateInMemory(shares, social, { uid: "alex", tier: "plus" }, {
  audience: { uids: ["blair"] },
  filter: { categories: ["work"] },
  permissions: { edit: false, del: false },
  autoSync: false,
}, config, { shareId: "alex-work", now: "2026-07-31T10:00:00.000Z" });
check("Alex can create a share for Blair", created.status, 200);
const accepted = applyShareRespondInMemory(shares, social, { uid: "blair" }, { shareId: "alex-work", action: "accept" }, { now: "2026-07-31T10:01:00.000Z" });
check("Blair accepts the share", accepted.status, 200);

let received = listSharesMineInMemory(shares, social, "blair").received;
check("acceptance baselines the visible revision", received[0]?.seenRev, received[0]?.rev);
check("accepted shares do not falsely show as new", unseenReceivedShareUpdates(received).length, 0);

const ownerEdit = applyShareUpdateInMemory(shares, { uid: "alex", tier: "plus" }, {
  shareId: "alex-work",
  filter: { categories: ["work", "school"] },
}, config, { now: "2026-07-31T11:00:00.000Z" });
check("owner update succeeds", ownerEdit.status, 200);
received = listSharesMineInMemory(shares, social, "blair").received;
check("owner edit becomes a recipient-visible update", unseenReceivedShareUpdates(received).map((share) => share.shareId), ["alex-work"]);
check("share update groups under the owner", groupUnseenShareUpdatesByOwner(received).get("alex")?.count, 1);

const unauthorized = applyShareActivityReadInMemory(shares, { uid: "casey" }, { shares: [{ shareId: "alex-work", rev: 99 }] });
check("third parties cannot clear another recipient's activity", unauthorized.body.acknowledged, 0);
received = listSharesMineInMemory(shares, social, "blair").received;
check("unauthorized read does not hide the update", unseenReceivedShareUpdates(received).length, 1);

const acknowledged = applyShareActivityReadInMemory(shares, { uid: "blair" }, { shares: [{ shareId: "alex-work", rev: 99 }] });
check("recipient can acknowledge an update", acknowledged.body.acknowledged, 1);
received = listSharesMineInMemory(shares, social, "blair").received;
check("acknowledgement clamps to the current revision", received[0]?.seenRev, received[0]?.rev);
check("opening the share clears only that update", unseenReceivedShareUpdates(received).length, 0);

const lowerCursor = applyShareActivityReadInMemory(shares, { uid: "blair" }, { shares: [{ shareId: "alex-work", rev: 0 }] });
check("older reads are harmless", lowerCursor.body.acknowledged, 0);
received = listSharesMineInMemory(shares, social, "blair").received;
check("cursor never moves backward", received[0]?.seenRev, received[0]?.rev);

const legacy = [{ ...received[0], seenRev: null }];
check("legacy shares are migrated without showing a fake alert", legacyReceivedSharesNeedingBaseline(legacy).length, 1);
check("legacy shares are excluded from new-update dots", unseenReceivedShareUpdates(legacy).length, 0);

console.log(`people activity self-test passed (${passed} checks)`);
// Keep the explicit exit shared by the server-policy self-tests; PORT=0 prevents
// server.ts from binding a socket in this in-process test mode.
process.exit(0);
