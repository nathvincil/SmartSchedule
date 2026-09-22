/**
 * Lets a chat acknowledge an unread item without waiting for the next polling
 * interval or a Firestore delivery before the People badge is recalculated.
 */
import type { ShareGrantSummary, SocialChatMessage, SocialChatThread } from "./types";

export const PEOPLE_ACTIVITY_REFRESH_EVENT = "fasti:people-activity-refresh";

export type PeopleActivityRefreshDetail = {
  chatRead?: { chatId: string; lastMessageAt: string };
  chatReadFailed?: string;
};

// Shared by PeopleScreen and the global badge controller so a stale server
// unread count cannot immediately resurrect a badge the user just cleared.
const localReadWatermarks = new Map<string, string>();

export function noteChatRead(chatId: string, lastMessageAt: string): void {
  if (chatId && lastMessageAt) localReadWatermarks.set(chatId, lastMessageAt);
}

export function clearChatRead(chatId: string): void {
  if (chatId) localReadWatermarks.delete(chatId);
}

export function effectiveChatUnread(thread: Pick<SocialChatThread, "chatId" | "unread" | "lastMessageAt">): number {
  const unread = Math.max(0, Math.trunc(thread.unread || 0));
  if (!unread) {
    // A zero can be an older snapshot arriving after a newer read/new-message
    // transition. Keep the local cursor until a newer message timestamp proves
    // that the watermark is stale.
    return 0;
  }
  const watermark = localReadWatermarks.get(thread.chatId);
  const lastMessageAt = String(thread.lastMessageAt || "");
  if (watermark && (!lastMessageAt || lastMessageAt <= watermark)) return 0;
  if (watermark && lastMessageAt > watermark) clearChatRead(thread.chatId);
  return unread;
}

export function requestPeopleActivityRefresh(detail?: PeopleActivityRefreshDetail): void {
  if (typeof window === "undefined") return;
  if (detail?.chatRead) noteChatRead(detail.chatRead.chatId, detail.chatRead.lastMessageAt);
  if (detail?.chatReadFailed) clearChatRead(detail.chatReadFailed);
  window.dispatchEvent(detail
    ? new CustomEvent<PeopleActivityRefreshDetail>(PEOPLE_ACTIVITY_REFRESH_EVENT, { detail })
    : new Event(PEOPLE_ACTIVITY_REFRESH_EVENT));
}

export type PeopleActivityKind = "message" | "proposal" | "planner" | "share";

export type PeopleChatActivity = {
  chatId: string;
  kind: Exclude<PeopleActivityKind, "share">;
  unread: number;
  preview: string;
  lastMessageAt: string;
};

export type PeopleShareActivity = {
  kind: "share";
  shareIds: string[];
  count: number;
  latestAt: string;
};

export function classifyPeopleChatActivity(
  thread: SocialChatThread,
  latestMessage?: SocialChatMessage | null,
): PeopleChatActivity {
  const kind: PeopleChatActivity["kind"] = latestMessage?.type === "proposal"
    ? "proposal"
    : latestMessage?.type === "planner"
      ? "planner"
      : "message";
  return {
    chatId: thread.chatId,
    kind,
    unread: effectiveChatUnread(thread),
    preview: String(latestMessage?.text || thread.lastMessagePreview || "").trim(),
    lastMessageAt: String(latestMessage?.ts || thread.lastMessageAt || ""),
  };
}

export function buildPeopleChatActivityMaps(
  threads: SocialChatThread[],
  latestByChatId: Map<string, SocialChatMessage | null>,
  myUid: string,
): {
  byUid: Map<string, PeopleChatActivity>;
  byGroupId: Map<string, PeopleChatActivity>;
} {
  const byUid = new Map<string, PeopleChatActivity>();
  const byGroupId = new Map<string, PeopleChatActivity>();
  for (const thread of threads) {
    if (effectiveChatUnread(thread) <= 0) continue;
    const activity = classifyPeopleChatActivity(thread, latestByChatId.get(thread.chatId));
    if (thread.kind === "group" && thread.groupId) {
      byGroupId.set(thread.groupId, activity);
      continue;
    }
    const otherUid = thread.memberUids.find((uid) => uid && uid !== myUid);
    if (otherUid) byUid.set(otherUid, activity);
  }
  return { byUid, byGroupId };
}

export function legacyReceivedSharesNeedingBaseline(shares: ShareGrantSummary[]): ShareGrantSummary[] {
  return shares.filter((grant) =>
    grant.status === "active"
    && grant.offerStatus === "accepted"
    && grant.seenRev == null,
  );
}

export function unseenReceivedShareUpdates(shares: ShareGrantSummary[]): ShareGrantSummary[] {
  return shares.filter((grant) =>
    grant.status === "active"
    && grant.offerStatus === "accepted"
    && grant.seenRev != null
    && grant.rev > grant.seenRev,
  );
}

export function groupUnseenShareUpdatesByOwner(shares: ShareGrantSummary[]): Map<string, PeopleShareActivity> {
  const grouped = new Map<string, PeopleShareActivity>();
  for (const grant of unseenReceivedShareUpdates(shares)) {
    const current = grouped.get(grant.ownerUid);
    const latestAt = current && current.latestAt > grant.updatedAt ? current.latestAt : grant.updatedAt;
    grouped.set(grant.ownerUid, {
      kind: "share",
      shareIds: [...(current?.shareIds || []), grant.shareId],
      count: (current?.count || 0) + 1,
      latestAt,
    });
  }
  return grouped;
}
