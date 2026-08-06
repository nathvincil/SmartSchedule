import { useEffect, useRef } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useStore } from "../lib/store";
import { fetchChatMessages, fetchChatThreads, getActiveChatId } from "../lib/chat";
import { watchCloudUser } from "../lib/cloudSync";
import { authenticatedFirestoreSubscription, db } from "../lib/firebase";
import { acknowledgeShareActivity, fetchPeopleHubData } from "../lib/peopleHub";
import { buildChatActivityNotification, sendSharingNotification } from "../lib/notify";
import { dedupePendingShareOffers } from "../lib/shareOfferDedupe";
import {
  PEOPLE_ACTIVITY_REFRESH_EVENT,
  legacyReceivedSharesNeedingBaseline,
  requestPeopleActivityRefresh,
  unseenReceivedShareUpdates,
  type PeopleActivityRefreshDetail,
} from "../lib/peopleActivity";
import { useT } from "../lib/useT";

const POLL_MS = 45_000;
const WATERMARK_KEY = "fasti.sharingNotify.v1";
const MAX_WATERMARKS = 300;

type Watermarks = Record<string, string>; // chatId -> last lastMessageAt we've accounted for
type InboxActivity = {
  pendingShareOffers: number;
  pendingProposals: number;
  shareUpdates: number;
  activityUpdatedAt: number;
  activitySeenAt: number;
};

function timestampMs(value: unknown): number {
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === "object") {
    const raw = value as { toDate?: () => Date; seconds?: unknown; nanoseconds?: unknown };
    if (typeof raw.toDate === "function") {
      const parsed = raw.toDate().getTime();
      return Number.isFinite(parsed) ? parsed : 0;
    }
    const seconds = Number(raw.seconds);
    const nanoseconds = Number(raw.nanoseconds);
    if (Number.isFinite(seconds)) return (seconds * 1_000) + (Number.isFinite(nanoseconds) ? nanoseconds / 1_000_000 : 0);
  }
  return 0;
}

function inboxActivity(value: unknown): InboxActivity {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const count = (field: string) => {
    const parsed = Number(raw[field]);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(9_999, Math.trunc(parsed))) : 0;
  };
  return {
    pendingShareOffers: count("pendingShareOffers"),
    pendingProposals: count("pendingProposals"),
    shareUpdates: count("shareUpdates"),
    activityUpdatedAt: timestampMs(raw.activityUpdatedAt),
    activitySeenAt: timestampMs(raw.activitySeenAt),
  };
}

function loadWatermarks(): Watermarks {
  try {
    const raw = localStorage.getItem(WATERMARK_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed as Watermarks : {};
  } catch {
    return {};
  }
}

function saveWatermarks(marks: Watermarks): void {
  try {
    const entries = Object.entries(marks).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, MAX_WATERMARKS);
    localStorage.setItem(WATERMARK_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* storage full / disabled — best effort */
  }
}

/** Fires an immediate local notification when a chat thread gets new activity
 *  (message, proposal, or planner card — all post chat messages) while that
 *  thread isn't the one currently open. Reuses Fasti's existing local-notification
 *  pipeline; it's active-app / on-resume delivery, not background remote push. */
export default function SharingNotifyController({ sharingEnabled }: { sharingEnabled: boolean }) {
  const t = useT();
  const notifEnabled = useStore((s) => s.notifPrefs.enabled);
  const setPeopleActivityCount = useStore((s) => s.setPeopleActivityCount);
  // Seed watermarks WITHOUT notifying on the very first pass of a session, so a
  // cold start never dumps a banner for every pre-existing unread thread.
  const seededRef = useRef(false);
  const runningRef = useRef(false);
  const currentUidRef = useRef("");
  const lastActivityCountRef = useRef<number | null>(null);
  // A server read is authoritative, but the UI should behave like a messenger
  // and clear the matching badge as soon as the conversation is opened.
  const locallyReadChatsRef = useRef<Map<string, string>>(new Map());
  const inboxActivityRef = useRef<InboxActivity>({
    pendingShareOffers: 0,
    pendingProposals: 0,
    shareUpdates: 0,
    activityUpdatedAt: 0,
    activitySeenAt: 0,
  });
  const inboxSeededRef = useRef(false);
  const baselineShareKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!sharingEnabled) {
      lastActivityCountRef.current = 0;
      setPeopleActivityCount(0);
      return;
    }
    let disposed = false;
    seededRef.current = false;
    inboxSeededRef.current = false;
    baselineShareKeysRef.current.clear();
    locallyReadChatsRef.current.clear();
    inboxActivityRef.current = {
      pendingShareOffers: 0,
      pendingProposals: 0,
      shareUpdates: 0,
      activityUpdatedAt: 0,
      activitySeenAt: 0,
    };

    const tick = async () => {
      if (disposed || runningRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      runningRef.current = true;
      try {
        const [threads, hub] = await Promise.all([
          fetchChatThreads(),
          fetchPeopleHubData().catch(() => null),
        ]);
        if (disposed) return;
        // Drives the People tab dot regardless of notifEnabled — a muted user still
        // wants to see that something's waiting, just without a banner popping up.
        const unreadChats = threads.reduce((sum, thread) => {
          const locallyReadAt = locallyReadChatsRef.current.get(thread.chatId);
          const lastMessageAt = String(thread.lastMessageAt || "");
          if (locallyReadAt && (!thread.unread || lastMessageAt > locallyReadAt)) {
            locallyReadChatsRef.current.delete(thread.chatId);
          }
          // Hide only the message that was actually opened. A later message in
          // the same conversation immediately becomes unread again.
          if (locallyReadAt && lastMessageAt && lastMessageAt <= locallyReadAt) return sum;
          return sum + (thread.unread || 0);
        }, 0);
        const pendingIn = hub?.connections.filter((c) => c.status === "pending_in").length || 0;
        const pendingShareOffers = hub
          ? dedupePendingShareOffers(hub.shares.received).length
          : inboxActivityRef.current.pendingShareOffers;
        const legacyShares = hub
          ? legacyReceivedSharesNeedingBaseline(hub.shares.received)
            .filter((grant) => !baselineShareKeysRef.current.has(`${grant.shareId}:${grant.rev}`))
          : [];
        if (legacyShares.length) {
          const keys = legacyShares.map((grant) => `${grant.shareId}:${grant.rev}`);
          keys.forEach((key) => baselineShareKeysRef.current.add(key));
          void acknowledgeShareActivity(legacyShares)
            .then(() => requestPeopleActivityRefresh())
            .catch(() => keys.forEach((key) => baselineShareKeysRef.current.delete(key)));
        }
        const unseenShareUpdates = hub ? unseenReceivedShareUpdates(hub.shares.received).length : 0;
        // Requests remain available until the person resolves them, but the tab
        // badge reflects unseen activity rather than pinning itself forever.
        // A legacy inbox without a cursor is treated as unseen until People is
        // opened once, at which point the server anchors both cursors.
        const pendingActions = pendingIn + pendingShareOffers + inboxActivityRef.current.pendingProposals;
        const actionUnseen = pendingActions > 0
          && (!inboxActivityRef.current.activityUpdatedAt
            || inboxActivityRef.current.activityUpdatedAt > inboxActivityRef.current.activitySeenAt)
          ? 1
          : 0;
        const nextActivityCount = unreadChats + actionUnseen + unseenShareUpdates;
        if (lastActivityCountRef.current !== nextActivityCount) {
          lastActivityCountRef.current = nextActivityCount;
          setPeopleActivityCount(nextActivityCount);
        }

        const canNotifyChat = notifEnabled && useStore.getState().notifPrefs.chatNotifications !== false;
        const mutedChatIds = useStore.getState().mutedChatIds;
        const marks = loadWatermarks();
        const activeId = getActiveChatId();
        const firstPass = !seededRef.current;
        for (const thread of threads) {
          const ts = String(thread.lastMessageAt || "");
          if (!ts) continue;
          const prev = marks[thread.chatId] || "";
          const isNew = ts > prev;
          marks[thread.chatId] = ts > prev ? ts : prev;
          // Never notify on the seed pass, for the open thread, a muted thread, or when
          // there's nothing unread (the user has already caught up on that thread).
          if (!canNotifyChat || firstPass || !isNew || thread.chatId === activeId || mutedChatIds.includes(thread.chatId) || (thread.unread || 0) <= 0) continue;
          const latestMessage = await fetchChatMessages(thread.chatId, { limit: 1 })
            .then((result) => result.messages[0] || null)
            .catch(() => null);
          if (disposed) return;
          const copy = buildChatActivityNotification(thread, latestMessage, currentUidRef.current, t, useStore.getState().contactNicknames);
          if (!copy) continue;
          const { title, body } = copy;
          void sendSharingNotification("chat", title, body, `${thread.chatId}:${ts}`);
        }
        saveWatermarks(marks);
        seededRef.current = true;
      } catch {
        /* offline / not signed in — try again next tick */
      } finally {
        runningRef.current = false;
      }
    };

    void tick();
    // Poll stays as a safety net; the onSnapshot listener below is what makes new
    // messages/threads land instantly instead of waiting up to POLL_MS.
    const interval = window.setInterval(() => void tick(), POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void tick(); };
    const onActivityRefresh = (event: Event) => {
      const detail = (event as CustomEvent<PeopleActivityRefreshDetail>).detail;
      if (detail?.chatRead?.chatId) {
        locallyReadChatsRef.current.set(detail.chatRead.chatId, detail.chatRead.lastMessageAt);
      }
      if (detail?.chatReadFailed) locallyReadChatsRef.current.delete(detail.chatReadFailed);
      void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(PEOPLE_ACTIVITY_REFRESH_EVENT, onActivityRefresh);
    let unsubThreads: (() => void) | null = null;
    const unsubUser = watchCloudUser((user) => {
      currentUidRef.current = user?.uid || "";
      unsubThreads?.();
      unsubThreads = null;
      const firestore = db;
      if (!firestore || !user?.uid) {
        if (lastActivityCountRef.current !== 0) {
          lastActivityCountRef.current = 0;
          setPeopleActivityCount(0);
        }
        return;
      }
      unsubThreads = authenticatedFirestoreSubscription(user.uid, () => {
        // Message delivery bumps this owner-only inbox document. Listening here
        // preserves instant notifications while chat-thread rules can continue to
        // revoke access immediately on leave, kick, block, or disband.
        return onSnapshot(doc(firestore, "social_inbox", user.uid), (snapshot) => {
          const next = inboxActivity(snapshot.data());
          const previous = inboxActivityRef.current;
          const firstInboxSnapshot = !inboxSeededRef.current;
          inboxActivityRef.current = next;
          inboxSeededRef.current = true;
          if (!firstInboxSnapshot && (
            next.pendingShareOffers !== previous.pendingShareOffers ||
            next.pendingProposals !== previous.pendingProposals ||
            next.shareUpdates !== previous.shareUpdates ||
            next.activityUpdatedAt !== previous.activityUpdatedAt
          )) {
            requestPeopleActivityRefresh();
          }

          // Remote delivery covers a backgrounded or killed device. This local
          // notification fills the active-app/resume gap without surfacing an
          // old invitation on first load.
          if (!firstInboxSnapshot && notifEnabled && sharingEnabled) {
            if (next.pendingShareOffers > previous.pendingShareOffers) {
              void sendSharingNotification(
                "share",
                t("people.shareOffers"),
                t("people.shareOffer.subtitle", { n: next.pendingShareOffers }),
                `share-offer:${user.uid}:${next.pendingShareOffers}`,
              );
            }
            if (next.shareUpdates > previous.shareUpdates) {
              void sendSharingNotification(
                "share-update",
                t("people.notify.newActivity"),
                t("people.shareOffers"),
                `share-update:${user.uid}:${next.shareUpdates}`,
              );
            }
          }
          void tick();
        }, (err) => {
          console.warn("[sharingNotify] social_inbox listener error", err);
        });
      });
    });
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(PEOPLE_ACTIVITY_REFRESH_EVENT, onActivityRefresh);
      unsubUser();
      unsubThreads?.();
    };
  }, [sharingEnabled, notifEnabled, t, setPeopleActivityCount]);

  return null;
}
