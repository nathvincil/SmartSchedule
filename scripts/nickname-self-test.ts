import assert from "node:assert/strict";
import {
  MAX_CONTACT_NICKNAME_LENGTH,
  normalizeContactNickname,
  sharedSourceNameForViewer,
  socialProfileNameForViewer,
} from "../src/lib/userFacingText";
import { buildChatActivityNotification, chatMessageSenderLabel } from "../src/lib/notify";
import type { SocialChatMessage, SocialChatThread, SocialProfile } from "../src/lib/types";

const maya: SocialProfile = { uid: "maya-uid", displayName: "Maya Chen", handle: "mayac" };
const alex: SocialProfile = { uid: "alex-uid", displayName: "Alex Rivera", handle: "alexr" };

assert.equal(normalizeContactNickname("  Maya\n  ❤️  "), "Maya ❤️", "nicknames collapse whitespace and remove line breaks");
assert.equal(normalizeContactNickname("a\u0000b\u007Fc"), "abc", "nicknames remove control characters");
assert.equal(Array.from(normalizeContactNickname("x".repeat(100))).length, MAX_CONTACT_NICKNAME_LENGTH, "nicknames have a bounded display length");
assert.equal(normalizeContactNickname("   \n\t"), "", "blank nicknames reset instead of rendering whitespace");
assert.equal(normalizeContactNickname({ toString: () => "not a nickname" }), "", "malformed persisted values never render object coercions");

assert.equal(socialProfileNameForViewer(maya, { [maya.uid]: "Bae" }), "Bae", "a nickname wins for its viewer");
assert.equal(socialProfileNameForViewer(maya, {}), "Maya Chen", "missing nickname falls back to canonical display name");
assert.equal(socialProfileNameForViewer({ uid: maya.uid, handle: "mayac" }, {}), "mayac", "profile changes still fall back to the stable handle");
assert.equal(sharedSourceNameForViewer({ shareOwnerUid: maya.uid, shareOwnerName: maya.displayName, shareOwnerHandle: maya.handle }, { [maya.uid]: "Bae" }), "Bae", "person shares use the viewer nickname");
assert.equal(sharedSourceNameForViewer({ shareOwnerUid: maya.uid, shareOwnerName: maya.displayName, shareOwnerHandle: maya.handle, shareGroupName: "Study Crew" }, { [maya.uid]: "Bae" }), "Study Crew", "group shares use the group name instead of the owner");
assert.equal(sharedSourceNameForViewer({ shareOwnerUid: "missing" }, {}), "Shared calendar", "missing identities use a safe shared fallback");

const message = (senderUid: string): SocialChatMessage => ({
  id: "message-1",
  chatId: "group-1",
  senderUid,
  type: "text",
  text: "See you at 6",
  ts: "2026-07-19T12:00:00.000Z",
});
const thread: SocialChatThread = {
  chatId: "group-1",
  kind: "group",
  memberUids: [maya.uid, alex.uid],
  groupName: "Study Crew",
  profiles: [maya, alex],
  unread: 1,
};
const t = (key: string, vars?: Record<string, string | number>): string => {
  if (key === "people.notify.someone") return "Someone";
  if (key === "people.notify.groupTitle") return "New group message";
  if (key === "people.notify.groupFrom") return `${vars?.name || "Someone"} sent a message`;
  if (key === "people.notify.messageTitle") return String(vars?.name || "Someone");
  if (key === "people.notify.newActivity") return "New activity in Fasti";
  return key;
};

assert.equal(chatMessageSenderLabel("group", maya.uid, thread.profiles, "Someone", { [maya.uid]: "Bae" }), "Bae", "group attribution uses the viewer nickname");
assert.deepEqual(
  buildChatActivityNotification(thread, message(maya.uid), alex.uid, t, { [maya.uid]: "Bae" }),
  { title: "Study Crew", body: "Bae: See you at 6" },
  "group notifications use the viewer nickname retroactively",
);

console.log("nickname self-test passed");
