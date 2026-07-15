import { useEffect, useRef } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useStore } from "../lib/store";
import { fetchChatMessages, fetchChatThreads, getActiveChatId } from "../lib/chat";
import { watchCloudUser } from "../lib/cloudSync";
import { authenticatedFirestoreSubscription, db } from "../lib/firebase";
import { fetchPeopleHubData } from "../lib/peopleHub";
import { buildChatActivityNotification, sendSharingNotification } from "../lib/notify";
import { dedupePendingShareOffers } from "../lib/shareOfferDedupe";
import { useT } from "../lib/useT";

const POLL_MS = 45_000;
const WATERMARK_KEY = "fasti.sharingNotify.v1";
const MAX_WATERMARKS = 300;

type Watermarks = Record<string, string>; // chatId -> last lastMessageAt we've accounted for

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

  useEffect(() => {
    if (!sharingEnabled) return;
    let disposed = false;
    seededRef.current = false;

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
        const unreadChats = threads.reduce((sum, thread) => sum + (thread.unread || 0), 0);
        const pendingIn = hub?.connections.filter((c) => c.status === "pending_in").length || 0;
        const pendingShareOffers = hub ? dedupePendingShareOffers(hub.shares.received).length : 0;
        setPeopleActivityCount(unreadChats + pendingIn + pendingShareOffers);

        if (!notifEnabled || useStore.getState().notifPrefs.chatNotifications === false) return;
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
          if (firstPass || !isNew || thread.chatId === activeId || mutedChatIds.includes(thread.chatId) || (thread.unread || 0) <= 0) continue;
          const latestMessage = await fetchChatMessages(thread.chatId, { limit: 1 })
            .then((result) => result.messages[0] || null)
            .catch(() => null);
          if (disposed) return;
          const copy = buildChatActivityNotification(thread, latestMessage, currentUidRef.current, t);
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
    document.addEventListener("visibilitychange", onVisible);
    let unsubThreads: (() => void) | null = null;
    const unsubUser = watchCloudUser((user) => {
      currentUidRef.current = user?.uid || "";
      unsubThreads?.();
      unsubThreads = null;
      const firestore = db;
      if (!firestore || !user?.uid) return;
      unsubThreads = authenticatedFirestoreSubscription(user.uid, () => {
        // Message delivery bumps this owner-only inbox document. Listening here
        // preserves instant notifications while chat-thread rules can continue to
        // revoke access immediately on leave, kick, block, or disband.
        return onSnapshot(doc(firestore, "social_inbox", user.uid), () => void tick(), (err) => {
          console.warn("[sharingNotify] social_inbox listener error", err);
        });
      });
    });
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      unsubUser();
      unsubThreads?.();
    };
  }, [sharingEnabled, notifEnabled, t, setPeopleActivityCount]);

  return null;
}
