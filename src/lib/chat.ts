import { peopleHubApi } from "./peopleHub";
import type { ProposalCard } from "./proposals";
import type { SocialChatMessage, SocialChatThread } from "./types";

const CLIENT_MSG_PREFIX = (() => {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}_${Math.random().toString(36).slice(2)}`; }
})();
let clientMsgSeq = 0;
/** Stable per-send id so a retried send never double-posts (server dedupes on it). */
export function nextClientMsgId(): string {
  clientMsgSeq += 1;
  return `${CLIENT_MSG_PREFIX}:${clientMsgSeq}`;
}

/** Deterministic DM thread id — mirrors server socialPairId / dmChatId. */
export function dmChatId(uidA: string, uidB: string): string {
  return [uidA, uidB].filter(Boolean).sort().join("_");
}

/** Deterministic group thread id — mirrors the server's groupChatId helper. */
export function groupChatId(groupId: string): string {
  return `group_${groupId.trim().slice(0, 160)}`;
}

export async function fetchChatThreads(): Promise<SocialChatThread[]> {
  const res = await peopleHubApi<{ ok: true; threads: SocialChatThread[] }>("/api/chat/threads");
  return res.threads || [];
}

// The chat the user currently has open, so the activity-notifier never fires a
// banner for a conversation they're actively reading. Module-level (single open
// chat at a time); ChatScreen sets it on load and clears it on unmount.
let activeChatId: string | null = null;
export function setActiveChatId(id: string | null): void { activeChatId = id; }
export function getActiveChatId(): string | null { return activeChatId; }

export async function fetchChatMessages(chatId: string, opts: { before?: string; limit?: number } = {}): Promise<{ messages: SocialChatMessage[]; hasMore: boolean; thread: SocialChatThread }> {
  const params = new URLSearchParams({ chatId });
  if (opts.before) params.set("before", opts.before);
  if (opts.limit) params.set("limit", String(opts.limit));
  const res = await peopleHubApi<{ ok: true; messages: SocialChatMessage[]; hasMore: boolean; thread: SocialChatThread }>(`/api/chat/messages?${params.toString()}`);
  return { messages: res.messages || [], hasMore: !!res.hasMore, thread: res.thread };
}

export async function pingTyping(chatId: string): Promise<void> {
  await peopleHubApi("/api/chat/typing", { method: "POST", body: JSON.stringify({ chatId }) }).catch(() => {});
}

export async function fetchTyping(chatId: string): Promise<string[]> {
  const res = await peopleHubApi<{ ok: true; typing: string[] }>(`/api/chat/typing?chatId=${encodeURIComponent(chatId)}`);
  return res.typing || [];
}

export async function sendChatMessage(args: { toUid?: string; groupId?: string; text: string; replyToId?: string; clientMsgId: string }): Promise<{ message: SocialChatMessage | null; skipped: boolean }> {
  const res = await peopleHubApi<{ ok: true; message?: SocialChatMessage; skipped?: boolean; idempotent?: boolean }>("/api/chat/send", {
    method: "POST",
    body: JSON.stringify(args),
  });
  return { message: res.message || null, skipped: !!res.skipped };
}

export async function reactToChatMessage(messageId: string, emoji: string | null): Promise<SocialChatMessage> {
  const res = await peopleHubApi<{ ok: true; message: SocialChatMessage }>("/api/chat/react", {
    method: "POST",
    body: JSON.stringify({ messageId, emoji }),
  });
  return res.message;
}

export async function editChatMessage(messageId: string, text: string): Promise<SocialChatMessage> {
  const res = await peopleHubApi<{ ok: true; message: SocialChatMessage }>("/api/chat/edit", {
    method: "POST",
    body: JSON.stringify({ messageId, text }),
  });
  return res.message;
}

export async function deleteChatMessage(messageId: string, scope: "me" | "everyone"): Promise<SocialChatMessage> {
  const res = await peopleHubApi<{ ok: true; message: SocialChatMessage }>("/api/chat/delete", {
    method: "POST",
    body: JSON.stringify({ messageId, scope }),
  });
  return res.message;
}

export async function decidePlannerSelfActions(messageId: string, action: "accept" | "decline" | "revert" | "restore"): Promise<SocialChatMessage> {
  const res = await peopleHubApi<{ ok: true; message: SocialChatMessage }>("/api/chat/planner/self-actions", {
    method: "POST",
    body: JSON.stringify({ messageId, action }),
  });
  return res.message;
}

/** Personalizes a shared group proposal card without changing its persisted
 * broadcast payload. Existing card UIs can keep using toUid as the action gate,
 * while the requester gets an explicit canFinalize flag. */
export function proposalMessageForViewer(message: SocialChatMessage, uid: string): SocialChatMessage {
  if (message.type !== "proposal" || !message.card) return message;
  const card = message.card as unknown as ProposalCard;
  if (!card.masterUid || !card.participantUids?.includes(uid)) return message;
  const participantDecision = card.responseByUid?.[uid] || "pending";
  const canFinalize = card.status === "pending" && card.masterUid === uid;
  return {
    ...message,
    card: {
      ...message.card,
      participantDecision,
      toUid: card.status === "pending" && (participantDecision === "pending" || canFinalize) ? uid : "",
      canFinalize,
      ...(canFinalize ? { acceptAction: "finalize" } : {}),
    },
  };
}

export async function markChatRead(chatId: string, readThroughAt?: string): Promise<void> {
  await peopleHubApi("/api/chat/read", {
    method: "POST",
    body: JSON.stringify({ chatId, ...(readThroughAt ? { ts: readThroughAt } : {}) }),
  });
}

export const CHAT_REACTION_EMOJI = ["❤️", "👍", "👎", "😂", "😮", "😢", "🎉"] as const;

/** 15-minute edit/delete-for-everyone window, mirrors the server's CHAT_EDIT_WINDOW_MS. */
export const CHAT_EDIT_WINDOW_MS = 15 * 60 * 1000;
export function isWithinChatEditWindow(ts: string): boolean {
  return Date.now() - Date.parse(ts) <= CHAT_EDIT_WINDOW_MS;
}

/** Group consecutive same-sender messages sent within 60s into one visual cluster. */
export function clusterChatMessages(messages: SocialChatMessage[]): SocialChatMessage[][] {
  const clusters: SocialChatMessage[][] = [];
  for (const m of messages) {
    const last = clusters[clusters.length - 1];
    const prev = last?.[last.length - 1];
    if (prev && prev.senderUid === m.senderUid && prev.type === "text" && m.type === "text" && Date.parse(m.ts) - Date.parse(prev.ts) < 60_000) {
      last.push(m);
    } else {
      clusters.push([m]);
    }
  }
  return clusters;
}

/** YYYY-MM-DD day-key for grouping day separators, in the viewer's local time. */
export function chatDayKey(ts: string): string {
  const d = new Date(ts);
  return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "";
}
