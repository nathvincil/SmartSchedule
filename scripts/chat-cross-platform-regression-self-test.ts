import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const { selectSchedulePreviewWorkProfiles } = await import("../src/lib/storeSelectors.ts");
const { __cloudSyncInternalsForTests: sync } = await import("../src/lib/cloudSync.ts");
const {
  applyChatSendInMemory,
  applySocialConnectInMemory,
  createChatMemoryState,
  createGroupMemoryState,
  createSocialMemoryState,
  listChatMessagesInMemory,
  upsertSocialProfileInMemory,
} = await import("../server.ts");

const legacyState = { investmentProfile: {} };
assert.equal(
  selectSchedulePreviewWorkProfiles(legacyState),
  selectSchedulePreviewWorkProfiles(legacyState),
  "the missing-workProfiles selector fallback must keep a stable identity",
);

const legacyProfile = {
  currentWealth: 120,
  investPayPct: 10,
  investCommissionPct: 5,
  annualReturnPct: 6,
  years: 4,
};
const parsed = sync.parsePayload(JSON.stringify({ state: { investmentProfile: legacyProfile } }));
assert.ok(
  Array.isArray((parsed.state.investmentProfile as { workProfiles?: unknown[] }).workProfiles),
  "legacy cloud profiles are normalized before they reach Zustand",
);
const merged = JSON.parse(sync.mergePayloads(
  JSON.stringify({ state: { investmentProfile: { ...legacyProfile, currentWealth: 200, updatedAt: 2 } } }),
  JSON.stringify({ state: { investmentProfile: { ...legacyProfile, currentWealth: 100, updatedAt: 1 } } }),
));
assert.ok(Array.isArray(merged.state.investmentProfile.workProfiles), "cloud merges preserve the normalized array");
assert.equal(merged.state.investmentProfile.currentWealth, 200, "the newer profile still wins scalar conflicts");

const chatSource = await readFile(new URL("../src/components/ChatScreen.tsx", import.meta.url), "utf8");
assert.match(chatSource, /doc\(firestore, "social_inbox", uid\)/, "open chats use the owner-only realtime signal");
assert.doesNotMatch(chatSource, /collection\(firestore, "chat_messages"\)/, "open chats do not depend on a denied collection listener");

const social = createSocialMemoryState();
const chat = createChatMemoryState();
const groups = createGroupMemoryState();
const platforms = ["web", "ios", "android"];
for (const platform of platforms) upsertSocialProfileInMemory(social, platform, { displayName: platform, handle: platform });
for (let i = 0; i < platforms.length; i += 1) {
  for (let j = i + 1; j < platforms.length; j += 1) {
    applySocialConnectInMemory(social, platforms[i], platforms[j]);
    applySocialConnectInMemory(social, platforms[j], platforms[i]);
  }
}
for (const sender of platforms) {
  for (const recipient of platforms) {
    if (sender === recipient) continue;
    const result = applyChatSendInMemory(
      social,
      chat,
      groups,
      { uid: sender, tier: "pro" },
      { toUid: recipient, text: `${sender} to ${recipient}`, clientMsgId: `${sender}_${recipient}` },
    );
    assert.equal(result.status, 200, `${sender} can message ${recipient}`);
    const received = listChatMessagesInMemory(chat, { uid: recipient, tier: "pro" }, { chatId: result.body.thread.chatId });
    assert.equal(received.status, 200, `${recipient} can read the shared thread`);
    assert.ok(received.body.messages.some((message: { text: string }) => message.text === `${sender} to ${recipient}`));
  }
}

console.log("chat cross-platform regression self-test: ok");
process.exit(0);
