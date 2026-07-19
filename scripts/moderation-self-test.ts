import assert from "node:assert/strict";
import {
  COMMUNITY_CONDUCT_VERSION,
  MAX_REPORT_DETAILS_LENGTH,
  MODERATION_API_PATHS,
  REPORT_REASON_OPTIONS,
  buildConductAcceptancePayload,
  buildModerationBlockPayload,
  buildModerationReportPayload,
  buildSocialPostPreflightPayload,
  communityConductStorageKey,
  hasAcceptedCommunityConduct,
  moderationContactHref,
  rememberCommunityConductAcceptance,
} from "../src/lib/moderation";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const storage = new MemoryStorage();
assert.equal(hasAcceptedCommunityConduct("user-a", storage), false, "conduct starts unaccepted");
rememberCommunityConductAcceptance("user-a", storage);
assert.equal(hasAcceptedCommunityConduct("user-a", storage), true, "acceptance is remembered for the current policy");
assert.equal(hasAcceptedCommunityConduct("user-b", storage), false, "acceptance never leaks between accounts on one device");
assert.match(communityConductStorageKey("user-a"), new RegExp(COMMUNITY_CONDUCT_VERSION), "storage is version-scoped");
assert.deepEqual(buildConductAcceptancePayload(), { version: COMMUNITY_CONDUCT_VERSION }, "conduct acceptance sends only the current policy version");
assert.deepEqual(buildSocialPostPreflightPayload({ surface: "chat_message", text: "  hello  " }), { surface: "chat_message", text: "hello" }, "preflight sends the surface and trimmed candidate only");
assert.deepEqual(buildModerationBlockPayload(" user-2 "), { targetUid: "user-2" }, "blocking sends only the target account id");
assert.deepEqual(MODERATION_API_PATHS, {
  acceptConduct: "/api/moderation/conduct/accept",
  preflight: "/api/moderation/preflight",
  report: "/api/moderation/report",
  block: "/api/moderation/block",
}, "moderation endpoint paths stay aligned with the backend handoff");

const messageReport = buildModerationReportPayload(
  { type: "message", messageId: " message-1 " },
  "harassment",
  "  repeated insults  ",
);
assert.deepEqual(messageReport, {
  targetType: "message",
  targetId: "message-1",
  reason: "harassment",
  details: "repeated insults",
}, "reports contain only the target id, reason, and optional reporter notes");
assert.deepEqual(
  buildModerationReportPayload({ type: "user", userUid: "user-2" }, "spam_or_scam"),
  { targetType: "user", targetId: "user-2", reason: "spam_or_scam" },
  "empty details are omitted",
);
assert.deepEqual(
  buildModerationReportPayload({ type: "group", groupId: "group-3" }, "other"),
  { targetType: "group", targetId: "group-3", reason: "other" },
  "group reports use the same minimal envelope",
);
assert.throws(
  () => buildModerationReportPayload({ type: "message", messageId: "message-1" }, "other", "x".repeat(MAX_REPORT_DETAILS_LENGTH + 1)),
  /report_details_too_long/,
  "oversized reporter notes are rejected rather than silently truncated",
);
assert.throws(
  () => buildModerationReportPayload({ type: "group", groupId: "" }, "other"),
  /invalid_group_id/,
  "empty report targets cannot reach the API",
);
assert.equal(new Set(REPORT_REASON_OPTIONS.map((option) => option.value)).size, REPORT_REASON_OPTIONS.length, "report reasons are unique");
assert.equal(moderationContactHref().startsWith("mailto:getfasti.support@gmail.com?"), true, "the safety contact is published and actionable");

console.log("moderation self-test passed");
