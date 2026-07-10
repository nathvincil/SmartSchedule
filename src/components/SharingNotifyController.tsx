import { useEffect, useRef } from "react";
import { useStore } from "../lib/store";
import { fetchChatThreads, getActiveChatId } from "../lib/chat";
import { sendSharingNotification } from "../lib/notify";
import { useT } from "../lib/useT";
import type { SocialChatThread } from "../lib/types";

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
  // Seed watermarks WITHOUT notifying on the very first pass of a session, so a
  // cold start never dumps a banner for every pre-existing unread thread.
  const seededRef = useRef(false);
  const runningRef = useRef(false);

  useEffect(() => {
    if (!sharingEnabled || !notifEnabled) return;
    let disposed = false;
    seededRef.current = false;

    const tick = async () => {
      if (disposed || runningRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      runningRef.current = true;
      try {
        const threads = await fetchChatThreads();
        if (disposed) return;
        const marks = loadWatermarks();
        const activeId = getActiveChatId();
        const firstPass = !seededRef.current;
        for (const thread of threads) {
          const ts = String(thread.lastMessageAt || "");
          if (!ts) continue;
          const prev = marks[thread.chatId] || "";
          const isNew = ts > prev;
          marks[thread.chatId] = ts > prev ? ts : prev;
          // Never notify on the seed pass, for the open thread, or when there's
          // nothing unread (the user has already caught up on that thread).
          if (firstPass || !isNew || thread.chatId === activeId || (thread.unread || 0) <= 0) continue;
          const { title, body } = notificationCopy(thread, t);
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
    const interval = window.setInterval(() => void tick(), POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sharingEnabled, notifEnabled, t]);

  return null;
}

function notificationCopy(thread: SocialChatThread, t: (key: string, vars?: Record<string, string | number>) => string): { title: string; body: string } {
  const preview = (thread.lastMessagePreview || "").trim();
  if (thread.kind === "group") {
    const name = thread.profiles[0]?.displayName || "";
    return {
      title: t("people.notify.groupTitle"),
      body: preview || (name ? t("people.notify.groupFrom", { name }) : t("people.notify.newActivity")),
    };
  }
  const name = thread.profiles[0]?.displayName || thread.profiles[0]?.handle || t("people.notify.someone");
  return {
    title: t("people.notify.messageTitle", { name }),
    body: preview || t("people.notify.newActivity"),
  };
}
