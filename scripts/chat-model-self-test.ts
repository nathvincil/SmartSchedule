import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  applyChatDeleteInMemory,
  applyChatEditInMemory,
  applyChatReadInMemory,
  applyChatReactInMemory,
  applyChatSendInMemory,
  applySocialConnectInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createSocialMemoryState,
  listChatMessagesInMemory,
  listChatThreadsInMemory,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const social = createSocialMemoryState();
const chat = createChatMemoryState();
const groups = createGroupMemoryState();
for (const uid of ["a", "b", "blocked"]) upsertSocialProfileInMemory(social, uid, { displayName: uid, handle: uid });
applySocialConnectInMemory(social, "a", "b");
applySocialConnectInMemory(social, "b", "a");

const now = new Date().toISOString();
const sent = applyChatSendInMemory(social, chat, groups, { uid: "a", tier: "plus" }, { toUid: "b", text: " hello ", clientMsgId: "c1" }, { now });
assert.equal(sent.status, 200);
assert.equal(chat.messages.size, 1, "message is stored");
assert.equal(social.inbox.get("b")?.unreadByChat?.a_b, 1, "recipient unread increments");

const dupe = applyChatSendInMemory(social, chat, groups, { uid: "a", tier: "plus" }, { toUid: "b", text: " hello again ", clientMsgId: "c1" });
assert.equal(dupe.body.idempotent, true, "clientMsgId dedupes retries");
assert.equal(chat.messages.size, 1, "duplicate retry creates no second message");

const reply = applyChatSendInMemory(social, chat, groups, { uid: "b", tier: "plus" }, { toUid: "a", text: "reply", replyToId: sent.body.message.id, clientMsgId: "c2" });
assert.equal(reply.body.message.replyPreview.text, "hello", "reply preview is stripped and attached");

assert.equal(applyChatReactInMemory(chat, { uid: "a", tier: "plus" }, { messageId: sent.body.message.id, emoji: "❤️" }).status, 200);
assert.equal(chat.messages.get(sent.body.message.id)?.reactions?.a, "❤️", "reaction is written");
assert.equal(applyChatReactInMemory(chat, { uid: "a", tier: "plus" }, { messageId: sent.body.message.id, emoji: null }).status, 200);
assert.equal(chat.messages.get(sent.body.message.id)?.reactions?.a, undefined, "null clears reaction");

assert.equal(applyChatEditInMemory(chat, { uid: "a", tier: "plus" }, { messageId: sent.body.message.id, text: "edited" }).status, 200);
assert.equal(chat.messages.get(sent.body.message.id)?.text, "edited", "owner can edit within window");
assert.equal(applyChatDeleteInMemory(chat, { uid: "b", tier: "plus" }, { messageId: sent.body.message.id, scope: "me" }).status, 200);
assert.ok(chat.messages.get(sent.body.message.id)?.deletedForUids?.includes("b"), "delete-for-me is per-user");
assert.equal(applyChatDeleteInMemory(chat, { uid: "a", tier: "plus" }, { messageId: sent.body.message.id, scope: "everyone" }).status, 200);
assert.equal(chat.messages.get(sent.body.message.id)?.deletedAt != null, true, "delete-for-everyone tombstones own message");
assert.equal(chat.messages.get(reply.body.message.id)?.replyPreview?.text, "Message deleted", "delete-for-everyone redacts copied reply preview text");

const latestSecret = applyChatSendInMemory(social, chat, groups, { uid: "a", tier: "plus" }, { toUid: "b", text: "secret latest", clientMsgId: "c3" }, { now: new Date(Date.now() + 1_000).toISOString() });
assert.equal(chat.threads.get("a_b")?.lastMessagePreview, "secret latest", "latest secret is visible before deletion");
assert.equal(applyChatDeleteInMemory(chat, { uid: "a", tier: "plus" }, { messageId: latestSecret.body.message.id, scope: "everyone" }).status, 200);
assert.notEqual(chat.threads.get("a_b")?.lastMessagePreview, "secret latest", "deleting the latest message redacts the thread preview");

assert.equal(applyChatReadInMemory(social, chat, { uid: "b", tier: "plus" }, { chatId: "a_b" }).status, 200);
assert.equal(social.inbox.get("b")?.unreadByChat?.a_b, undefined, "read clears unread counter");
const readThreadUpdatedAt = chat.threads.get("a_b")?.updatedAt;
const repeatedRead = applyChatReadInMemory(social, chat, { uid: "b", tier: "plus" }, { chatId: "a_b" }, "2026-07-18T12:00:00.000Z");
assert.equal(repeatedRead.body.idempotent, true, "a repeated read acknowledgement is explicitly idempotent");
assert.equal(chat.threads.get("a_b")?.updatedAt, readThreadUpdatedAt, "a repeated read does not rewrite the thread or retrigger listeners");
assert.equal(listChatThreadsInMemory(social, chat, "a").threads.length, 1, "thread list includes dm");

const blockedShape = applyChatSendInMemory(social, chat, groups, { uid: "a", tier: "plus" }, { toUid: "blocked", text: "probe" });
assert.equal(blockedShape.status, 200);
assert.equal(blockedShape.body.skipped, true, "missing/blocked connection is success-shaped and writes nothing");

// A read acknowledgement is a timestamped cursor, not a blanket clear. If a
// newer message arrives while the reader is opening the thread, that delivery
// must remain unread until the reader actually reaches it.
{
  const social3 = createSocialMemoryState();
  const chat3 = createChatMemoryState();
  const groups3 = createGroupMemoryState();
  for (const uid of ["a", "b"]) upsertSocialProfileInMemory(social3, uid, { displayName: uid, handle: uid });
  applySocialConnectInMemory(social3, "a", "b");
  applySocialConnectInMemory(social3, "b", "a");
  const first = applyChatSendInMemory(social3, chat3, groups3, { uid: "a", tier: "plus" }, { toUid: "b", text: "first", clientMsgId: "cursor-1" }, { now: "2026-07-09T10:00:00.000Z" });
  applyChatSendInMemory(social3, chat3, groups3, { uid: "a", tier: "plus" }, { toUid: "b", text: "second", clientMsgId: "cursor-2" }, { now: "2026-07-09T10:01:00.000Z" });
  applyChatReadInMemory(social3, chat3, { uid: "b", tier: "plus" }, { chatId: first.body.thread.chatId, ts: "2026-07-09T10:00:00.000Z" });
  assert.equal(social3.inbox.get("b")?.unreadByChat?.a_b, 1, "timestamped read preserves newer delivery");
  applyChatReadInMemory(social3, chat3, { uid: "b", tier: "plus" }, { chatId: first.body.thread.chatId, ts: "2026-07-09T10:01:00.000Z" });
  assert.equal(social3.inbox.get("b")?.unreadByChat?.a_b, undefined, "second cursor clears the remaining delivery");
}

// ── listChatMessagesInMemory: the actual read path the UI renders ────────────
{
  const social2 = createSocialMemoryState();
  const chat2 = createChatMemoryState();
  const groups2 = createGroupMemoryState();
  for (const uid of ["a", "b", "stranger"]) upsertSocialProfileInMemory(social2, uid, { displayName: uid, handle: uid });
  applySocialConnectInMemory(social2, "a", "b");
  applySocialConnectInMemory(social2, "b", "a");
  const m1 = applyChatSendInMemory(social2, chat2, groups2, { uid: "a", tier: "plus" }, { toUid: "b", text: "one", clientMsgId: "m1" }, { now: "2026-07-09T10:00:00.000Z" });
  applyChatSendInMemory(social2, chat2, groups2, { uid: "b", tier: "plus" }, { toUid: "a", text: "two", clientMsgId: "m2" }, { now: "2026-07-09T10:01:00.000Z" });
  applyChatSendInMemory(social2, chat2, groups2, { uid: "a", tier: "plus" }, { toUid: "b", text: "three", clientMsgId: "m3" }, { now: "2026-07-09T10:02:00.000Z" });

  const asA = listChatMessagesInMemory(chat2, { uid: "a", tier: "plus" }, { chatId: m1.body.thread.chatId });
  assert.equal(asA.status, 200, "participant can list messages");
  assert.deepEqual(asA.body.messages.map((m: any) => m.text), ["three", "two", "one"], "newest-first order");

  const stranger = listChatMessagesInMemory(chat2, { uid: "stranger", tier: "free" }, { chatId: m1.body.thread.chatId });
  assert.equal(stranger.status, 404, "a non-participant cannot read the thread");
  assert.equal(stranger.body.error, "chat_not_found", "non-participant gets the same shape as an unknown chatId (no probing)");

  const unknownChat = listChatMessagesInMemory(chat2, { uid: "a", tier: "plus" }, { chatId: "nope" });
  assert.equal(unknownChat.status, 404);
  assert.equal(unknownChat.body.error, stranger.body.error, "unknown chatId and forbidden chatId are indistinguishable");

  const paged = listChatMessagesInMemory(chat2, { uid: "a", tier: "plus" }, { chatId: m1.body.thread.chatId, limit: 1 });
  assert.equal(paged.body.messages.length, 1, "limit caps page size");
  assert.equal(paged.body.hasMore, true, "hasMore reflects remaining messages");
  const nextPage = listChatMessagesInMemory(chat2, { uid: "a", tier: "plus" }, { chatId: m1.body.thread.chatId, limit: 1, before: paged.body.messages[0].id });
  assert.equal(nextPage.body.messages[0].text, "two", "before-cursor pagination advances correctly");

  applyChatDeleteInMemory(chat2, { uid: "b", tier: "plus" }, { messageId: m1.body.message.id, scope: "me" });
  const afterDeleteForMe = listChatMessagesInMemory(chat2, { uid: "b", tier: "plus" }, { chatId: m1.body.thread.chatId });
  assert.equal(afterDeleteForMe.body.messages.some((m: any) => m.id === m1.body.message.id), false, "delete-for-me hides the message for that user only");
  const stillThereForA = listChatMessagesInMemory(chat2, { uid: "a", tier: "plus" }, { chatId: m1.body.thread.chatId });
  assert.equal(stillThereForA.body.messages.some((m: any) => m.id === m1.body.message.id), true, "delete-for-me does not affect the other participant");
}

console.log("chat model self-test passed");
process.exit(0);
