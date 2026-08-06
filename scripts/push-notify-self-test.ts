import assert from "node:assert/strict";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const { registerPushToken, unregisterPushToken, pushTokenRecordsForUid, pushTokensForUid, sendPushToUid, syncBadgeForUid, shouldDeliverPush, __buildFcmMessageForTests } = await import("../server.ts");
const { buildChatActivityNotification } = await import("../src/lib/pushNotify.ts");

const uid = `test-uid-${Date.now()}`;
const token = `test-token-${Date.now()}-${Math.random().toString(36).slice(2)}`;

{
  const payload = __buildFcmMessageForTests("device-token", { title: "Fasti", body: "New message" }, { kind: "sharing:chat_message", chatId: "chat-1" });
  assert.equal(payload.message.android.priority, "HIGH", "Android pushes use high priority for Doze/locked delivery");
  assert.equal(payload.message.android.notification.channel_id, "fasti_messages", "Android pushes target the visible Fasti channel");
  assert.equal(payload.message.apns.headers["apns-push-type"], "alert", "iOS pushes are alert notifications, not silent data pushes");
  assert.equal(payload.message.apns.headers["apns-priority"], "10", "iOS alerts use immediate APNs priority");
  assert.equal(payload.message.apns.payload.aps.sound, "default", "iOS alerts include a sound for lock-screen delivery");
}

// The OS badge must reflect the real pending/unread total, not a hard-coded 1 — a stuck
// wrong number was the actual reported bug. Every alert push now carries the caller's
// current count.
{
  const payload = __buildFcmMessageForTests("device-token", { title: "Fasti", body: "New message" }, undefined, { badge: 7 });
  assert.equal(payload.message.apns.payload.aps.badge, 7, "the badge on an alert push reflects the real count, not a hard-coded value");
  const noOpts = __buildFcmMessageForTests("device-token", { title: "Fasti", body: "New message" });
  assert.equal(noOpts.message.apns.payload.aps.badge, 1, "omitting an explicit badge keeps a sane default");
  const negative = __buildFcmMessageForTests("device-token", { title: "Fasti", body: "New message" }, undefined, { badge: -4 });
  assert.equal(negative.message.apns.payload.aps.badge, 0, "a badge count is never negative");
}

// A silent badge-only sync (notification=null) must carry no visible alert content — this
// is what corrects a stuck badge after a read/decline action that shouldn't itself notify
// anyone, without popping a banner or playing a sound.
{
  const payload = __buildFcmMessageForTests("device-token", null, undefined, { badge: 0 });
  assert.equal("notification" in payload.message, false, "a silent badge sync carries no visible notification block");
  assert.equal("android" in payload.message, false, "a silent badge sync has no Android alert channel (badge-only is an iOS/APNs concept)");
  assert.equal(payload.message.apns.headers["apns-push-type"], "background", "a silent badge sync is a background push, not an alert");
  assert.equal(payload.message.apns.headers["apns-priority"], "5", "background pushes use APNs' background priority, not immediate delivery");
  assert.equal(payload.message.apns.payload.aps["content-available"], 1, "background pushes must set content-available for iOS to accept them silently");
  assert.equal(payload.message.apns.payload.aps.badge, 0, "the silent sync carries the freshly computed (here: zero) badge count");
  assert.equal("sound" in payload.message.apns.payload.aps, false, "a silent sync never plays a sound");
}

// Register, then look it up.
{
  const res = await registerPushToken(uid, {
    token,
    platform: "ios",
    notificationsEnabled: true,
    sharingEnabled: true,
    chatNotificationsEnabled: false,
    mutedChatIds: ["chat-a", "chat-a", "", " chat-b "],
  });
  assert.equal(res.status, 200, "registering a token succeeds");
  const tokens = await pushTokensForUid(uid);
  assert.ok(tokens.includes(token), "the registered token is returned for that uid");
  const record = (await pushTokenRecordsForUid(uid)).find((item: any) => item.token === token);
  assert.equal(record?.chatNotificationsEnabled, false, "chat delivery preference is persisted with the device token");
  assert.deepEqual(record?.mutedChatIds, ["chat-a", "chat-b"], "muted chat ids are trimmed and de-duplicated");
}

// Re-registering the same token (e.g. app relaunch) doesn't duplicate it.
{
  await registerPushToken(uid, { token, platform: "ios" });
  const tokens = await pushTokensForUid(uid);
  assert.equal(tokens.filter((t) => t === token).length, 1, "re-registering the same token does not duplicate it");
}

// Delivery gates are enforced before FCM, with old records remaining enabled.
{
  assert.equal(shouldDeliverPush({}, { kind: "sharing:chat_message", chatId: "chat-a" }), true, "legacy token records remain deliverable");
  assert.equal(shouldDeliverPush({ notificationsEnabled: false }, { kind: "sharing:share_created" }), false, "global notifications gate every push");
  assert.equal(shouldDeliverPush({ sharingEnabled: false }, { kind: "sharing:share_created" }), false, "sharing rollout gate blocks sharing pushes");
  assert.equal(shouldDeliverPush({ chatNotificationsEnabled: false }, { kind: "sharing:chat_message", chatId: "chat-a" }), false, "chat preference blocks chat and proposal pushes");
  assert.equal(shouldDeliverPush({ mutedChatIds: ["chat-a"] }, { kind: "sharing:proposal", chatId: "chat-a" }), false, "thread mute blocks proposal notifications for that thread");
  assert.equal(shouldDeliverPush({ mutedChatIds: ["chat-a"] }, { kind: "sharing:proposal", chatId: "chat-b" }), true, "thread mute does not block another chat");
  assert.equal(shouldDeliverPush({ chatNotificationsEnabled: false }, { kind: "sharing:connect_request" }), true, "non-chat sharing alerts keep their independent gate");
}

// Remote chat copy uses the same identity and privacy rules as active-app delivery.
{
  const t = (key: string, vars?: Record<string, string | number>): string => ({
    "people.notify.someone": "Someone",
    "people.notify.groupTitle": "New group message",
    "people.notify.groupFrom": `${vars?.name || "Someone"} sent a message`,
    "people.notify.messageTitle": String(vars?.name || "Someone"),
    "people.notify.newActivity": "New activity in Fasti",
  }[key] || key);
  const profile = { uid: "maya-uid", displayName: "opaque_uid_123456789", handle: "maya" };
  const dm = { kind: "dm" as const, profiles: [profile] };
  const group = { kind: "group" as const, groupName: "Study Crew", profiles: [profile] };
  const textMessage = { senderUid: profile.uid, type: "text" as const, text: "Can we meet at 4?" };

  assert.deepEqual(buildChatActivityNotification(dm, textMessage, "viewer-uid", t), {
    title: "@maya",
    body: "Can we meet at 4?",
  }, "1:1 push copy falls back to a username without repeating it in the body");
  assert.deepEqual(buildChatActivityNotification(group, textMessage, "viewer-uid", t), {
    title: "Study Crew",
    body: "@maya: Can we meet at 4?",
  }, "group push copy visibly attributes text to the sender");
  assert.deepEqual(buildChatActivityNotification({ ...group, profiles: [] }, textMessage, "viewer-uid", t), {
    title: "Study Crew",
    body: "Someone: Can we meet at 4?",
  }, "a missing/deleted push profile never falls back to an opaque uid");
  assert.deepEqual(buildChatActivityNotification(group, {
    senderUid: profile.uid,
    type: "planner",
    text: "Private calendar proposal event_01HZK8TQ9MPRIVATE",
  }, "viewer-uid", t), {
    title: "Study Crew",
    body: "@maya sent a message",
  }, "planner push copy attributes the requester without exposing calendar details");
  assert.equal(buildChatActivityNotification(group, { ...textMessage, senderUid: "viewer-uid" }, "viewer-uid", t), null, "self-authored activity does not produce a push copy");
}

// A request with no token is rejected, not silently accepted.
{
  const res = await registerPushToken(uid, {});
  assert.equal(res.status, 400, "registering without a token is rejected");
}

// sendPushToUid never throws, even with no real FCM credentials configured in
// this test environment — a misconfigured/unavailable push backend must never
// take down the route that triggered it (chat send, propose, planner, etc.).
{
  await assert.doesNotReject(async () => {
    await sendPushToUid(uid, { title: "Test", body: "hello" });
  }, "sendPushToUid degrades gracefully instead of throwing when FCM isn't reachable/configured");
}

// A uid with no registered tokens is a silent no-op, not an error.
{
  await assert.doesNotReject(async () => {
    await sendPushToUid(`no-such-uid-${Date.now()}`, { title: "Test", body: "hello" });
  });
}

// The badge-only sync used after read/decline actions degrades gracefully too — a "mark
// read" endpoint must never 500 because the badge correction failed.
{
  await assert.doesNotReject(async () => {
    await syncBadgeForUid(uid);
  }, "syncBadgeForUid degrades gracefully instead of throwing when FCM isn't reachable/configured");
  await assert.doesNotReject(async () => {
    await syncBadgeForUid(`no-such-uid-${Date.now()}`);
  }, "syncBadgeForUid on a uid with no tokens is a silent no-op");
}

// Unregister removes it.
{
  const res = await unregisterPushToken({ token });
  assert.equal(res.status, 200);
  const tokens = await pushTokensForUid(uid);
  assert.ok(!tokens.includes(token), "unregistering removes the token from lookup");
}

// Unregistering a token that was never registered is a harmless no-op.
{
  const res = await unregisterPushToken({ token: "never-registered-token" });
  assert.equal(res.status, 200, "unregistering an unknown token does not error");
}

console.log("push notify self-test passed");
process.exit(0);
