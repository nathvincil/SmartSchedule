import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { doc, onSnapshot } from "firebase/firestore";
import { ArrowLeft, Bell, BellOff, CalendarCheck2, CalendarClock, CalendarDays, Check, Circle, Copy, Flag, Mail, Pencil, Reply, RotateCcw, SendHorizontal, ShieldCheck, Sparkles, Swords, Trash2, UserRound, UsersRound, X } from "lucide-react";
import { auth, authenticatedFirestoreSubscription, db } from "../lib/firebase";
import {
  CHAT_REACTION_EMOJI,
  chatDayKey,
  deleteChatMessage,
  decidePlannerSelfActions,
  dmChatId,
  editChatMessage,
  fetchChatMessages,
  fetchChatThreads,
  fetchTyping,
  groupChatId,
  isWithinChatEditWindow,
  markChatRead,
  nextClientMsgId,
  pingTyping,
  proposalMessageForViewer,
  reactToChatMessage,
  sendChatMessage,
  setActiveChatId,
} from "../lib/chat";
import {
  acceptPlannerChatSelfActions,
  declinePlannerChatSelfActions,
  plannerSelfActionsWithSharedPlanIdentity,
  runChatPlanner,
  type PlannerChatSelfActionStatus,
} from "../lib/plannerChat";
import {
  buildPlannerPreviewChangeSet,
  buildPlannerProposalCreatePreviewChangeSet,
  type PlannerEventAction,
} from "../lib/plannerEventActions";
import SchedulePreview from "./SchedulePreview";
import ShareScheduleFlow from "./ShareScheduleFlow";
import { isMarketingDemo, MARKETING_DEMO_UID } from "../lib/marketingDemo";
import Paywall from "./Paywall";
import { haptics } from "../lib/haptics";
import { copyTextToClipboard } from "../lib/clipboard";
import { useStore } from "../lib/store";
import { friendlyApiError, upgradeTierFromError } from "../lib/apiErrors";
import type { ChangeSet, SchedEvent, SocialChatMessage, SocialProfile } from "../lib/types";
import type { ProposalCard as ProposalCardData } from "../lib/proposals";
import { respondToProposal } from "../lib/proposals";
import { fetchChallenge, respondToChallenge, type ChallengeProgress } from "../lib/challenges";
import { parseCourseCategoryKey } from "../lib/courseCategory";
import { looksLikeFastiScheduleText, safeEventTitleForDisplay, safePersonNameForDisplay, sanitizePlannerChatDisplayText, socialProfileNameForViewer } from "../lib/userFacingText";
import { chatMessageSenderLabel } from "../lib/notify";
import { requestPeopleActivityRefresh } from "../lib/peopleActivity";
import { startVisiblePolling } from "../lib/visiblePolling";
import { typingPollDelay } from "../lib/shareRefreshPolicy";
import { useT } from "../lib/useT";
import { spring, playfulSpring, Spinner, Tap } from "./ui";
import type { Group } from "../lib/groups";
import {
  MAX_REPORT_DETAILS_LENGTH,
  REPORT_REASON_OPTIONS,
  acceptCommunityConduct,
  blockModerationUser,
  hasAcceptedCommunityConduct,
  moderationContactHref,
  preflightSocialPost,
  submitModerationReport,
  type ModerationReportReason,
  type ModerationReportTarget,
} from "../lib/moderation";

const FALLBACK_POLL_MS = 30_000; // Firestore remains the immediate delivery path
const PLANNER_PREVIEW_MAP_KEY = "fasti.chatPlanner.previewMap.v1";
const MAX_PLANNER_PREVIEW_MAP = 200;
const celebratedChallengeIds = new Set<string>();

function loadPlannerPreviewMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PLANNER_PREVIEW_MAP_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

function savePlannerPreviewMap(map: Record<string, string>): void {
  try {
    const entries = Object.entries(map).slice(-MAX_PLANNER_PREVIEW_MAP);
    localStorage.setItem(PLANNER_PREVIEW_MAP_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* local storage can be unavailable; previews still work for this session */
  }
}

function initials(profile: SocialProfile, nicknames: Record<string, string> = {}): string {
  const source = socialProfileNameForViewer(profile, nicknames, "F");
  return source.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "F";
}

function timeLabel(ts: string): string {
  const d = new Date(ts);
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
}

function dayLabel(dayKey: string): string {
  const today = chatDayKey(new Date().toISOString());
  const yesterday = chatDayKey(new Date(Date.now() - 86_400_000).toISOString());
  if (dayKey === today) return "Today";
  if (dayKey === yesterday) return "Yesterday";
  const d = new Date(`${dayKey}T12:00:00`);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString([], { month: "short", day: "numeric" }) : dayKey;
}

type PendingMessage = SocialChatMessage & { pending?: boolean; failed?: boolean };
type ActiveChatReport = { target: ModerationReportTarget; senderUid?: string; title: string };

function sameMessageTimeline(current: PendingMessage[], next: PendingMessage[]): boolean {
  if (current.length !== next.length) return false;
  try {
    return current.every((message, index) => JSON.stringify(message) === JSON.stringify(next[index]));
  } catch {
    return false;
  }
}

type ChatScreenProps =
  | { profile: SocialProfile; group?: never; onClose: () => void }
  | { group: Group; profile?: never; onClose: () => void };

export default function ChatScreen(props: ChatScreenProps) {
  const { onClose } = props;
  const profile = props.profile || null;
  const group = props.group || null;
  const t = useT();
  const tier = useStore((s) => s.tier);
  const sharingConfig = useStore((s) => s.sharingConfig);
  // The feature flag decides whether planner-in-chat exists at all (dark-ships when
  // off); the Pro tier decides whether THIS user can use it. Show the toggle whenever
  // the feature is enabled so a non-Pro user gets the coherent Pro paywall on tap,
  // instead of never discovering the feature exists.
  const plannerChatEnabled = sharingConfig?.sharing.plannerChat === true;
  const [signedInUid, setSignedInUid] = useState(auth?.currentUser?.uid || "");
  const myUid0 = signedInUid || (isMarketingDemo() ? MARKETING_DEMO_UID : "");
  const contactNicknames = useStore((s) => s.contactNicknames);
  const targetChatId = useMemo(() => {
    if (group) return groupChatId(group.groupId);
    return myUid0 && profile ? dmChatId(myUid0, profile.uid) : null;
  }, [group, myUid0, profile]);
  const targetKey = `${myUid0}:${group ? `group:${group.groupId}` : `dm:${profile?.uid || ""}`}`;
  const targetName = group?.name || socialProfileNameForViewer(profile, contactNicknames, t("people.profile.shareNameFallback"));
  const messageTarget = group ? { groupId: group.groupId } : { toUid: profile?.uid };
  const groupProfiles = useMemo(
    () => group?.members.map((member) => ({ ...member.profile, uid: member.uid })) || [],
    [group],
  );
  const muted = useStore((s) => (targetChatId ? s.mutedChatIds.includes(targetChatId) : false));
  const toggleChatMute = useStore((s) => s.toggleChatMute);
  const [messages, setMessages] = useState<PendingMessage[]>([]);
  const [plannerPreviewMap, setPlannerPreviewMap] = useState<Record<string, string>>(() => loadPlannerPreviewMap());
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [plannerMode, setPlannerMode] = useState(false);
  const [paywall, setPaywall] = useState<null | "plus" | "pro">(null);
  const [replyTo, setReplyTo] = useState<SocialChatMessage | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ message: SocialChatMessage; scope: "me" | "everyone" } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [screeningPost, setScreeningPost] = useState(false);
  const [shareFlowOpen, setShareFlowOpen] = useState(false);
  const [othersTyping, setOthersTyping] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [conductOpen, setConductOpen] = useState(false);
  const [conductChecked, setConductChecked] = useState(false);
  const [conductBusy, setConductBusy] = useState(false);
  const [conductError, setConductError] = useState("");
  const [activeReport, setActiveReport] = useState<ActiveChatReport | null>(null);
  const [reportReason, setReportReason] = useState<ModerationReportReason>("harassment");
  const [reportDetails, setReportDetails] = useState("");
  const [reportAlsoBlock, setReportAlsoBlock] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportResult, setReportResult] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const pollRef = useRef<ReturnType<typeof startVisiblePolling> | null>(null);
  const typingPollRef = useRef<ReturnType<typeof startVisiblePolling> | null>(null);
  const lastTypingActivityRef = useRef(Date.now());
  const othersTypingRef = useRef(false);
  const activeTargetRef = useRef(targetKey);
  const loadSequenceRef = useRef(0);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const lastTypingPingRef = useRef(0);
  // The signed-in Firebase uid — resolved directly from auth, never guessed
  // from thread membership (which doesn't exist until the first message).
  const myUidRef = useRef<string>(myUid0);
  const chatIdRef = useRef<string | null>(null);
  const readAcknowledgedMessageRef = useRef("");
  const readInFlightMessageRef = useRef("");
  const longPressTimer = useRef<number | null>(null);
  const lastTapRef = useRef<{ id: string; at: number } | null>(null);
  const appliedPlannerSelfActionMessagesRef = useRef<Set<string>>(new Set());
  const loadingOlderRef = useRef(false);
  const historyAnchorRef = useRef<{ height: number; top: number } | null>(null);
  const followBottomRef = useRef(true);
  const conductAcceptedRef = useRef(hasAcceptedCommunityConduct(myUid0));
  const pendingConductActionRef = useRef<(() => void) | null>(null);

  // The composer is fixed above the native keyboard. When the keyboard opens,
  // the list viewport shrinks after the textarea receives focus, so a normal
  // focus scroll can leave the conversation parked on older messages. Always
  // re-anchor the list to its true bottom after the resize settles.
  const scrollConversationToLatest = () => {
    const scroll = () => {
      const list = listRef.current;
      if (!list) return;
      list.scrollTo({ top: list.scrollHeight, behavior: "auto" });
    };
    window.requestAnimationFrame(scroll);
    window.setTimeout(scroll, 120);
    window.setTimeout(scroll, 260);
  };

  const rememberPlannerPreview = (messageId: string, changeSetId: string) => {
    if (!messageId || !changeSetId) return;
    setPlannerPreviewMap((prev) => {
      const next = { ...prev, [messageId]: changeSetId };
      savePlannerPreviewMap(next);
      return next;
    });
  };

  const applyOwnPlannerSelfActionsFromMessages = (items: SocialChatMessage[]) => {
    const myUid = myUidRef.current;
    if (!myUid) return;
    for (const message of items) {
      if (message.type !== "planner" || message.senderUid !== myUid || appliedPlannerSelfActionMessagesRef.current.has(message.id)) continue;
      const card = (message.card || {}) as { selfActions?: PlannerCardSelfAction[] };
      const actions = plannerSelfActionsWithSharedPlanIdentity(
        Array.isArray(card.selfActions) ? card.selfActions : [],
        message.id,
      ).filter((action) => action.status === "accepted" || !action.status);
      if (!actions.length) continue;
      const applied = acceptPlannerChatSelfActions(actions, "Planner chat request");
      if (applied.changeSet) rememberPlannerPreview(message.id, applied.changeSet.id);
      appliedPlannerSelfActionMessagesRef.current.add(message.id);
    }
  };

  const load = async (initial = false) => {
    const uid = myUid0;
    const sequence = ++loadSequenceRef.current;
    const current = () => activeTargetRef.current === targetKey && sequence === loadSequenceRef.current
      && (auth?.currentUser?.uid || (isMarketingDemo() ? MARKETING_DEMO_UID : "")) === uid;
    if (!uid || !current()) return;
    try {
      let id = chatIdRef.current;
      if (!id) {
        const myUid = auth?.currentUser?.uid || myUidRef.current;
        if (group) id = groupChatId(group.groupId);
        else if (myUid && profile) id = dmChatId(myUid, profile.uid);
        if (!id) {
          const threads = await fetchChatThreads();
          if (!current()) return;
          const existing = profile ? threads.find((th) => th.kind === "dm" && th.memberUids.includes(profile.uid)) : null;
          if (!existing) { if (initial) setLoading(false); return; }
          id = existing.chatId;
        }
      }
      try {
        const res = await fetchChatMessages(id, {});
        if (!current()) return;
        const freshMessages = [...res.messages].reverse();
        const list = listRef.current;
        followBottomRef.current = !list || list.scrollHeight - list.clientHeight - list.scrollTop < 140;
        const changed = !sameMessageTimeline(messagesRef.current.filter((message) => !message.pending), freshMessages);
        if (changed) lastTypingActivityRef.current = Date.now();
        chatIdRef.current = res.thread.chatId;
        setActiveChatId(res.thread.chatId);
        setChatId(res.thread.chatId);
        applyOwnPlannerSelfActionsFromMessages(res.messages);
        setMessages((prev) => {
          const fresh = [...res.messages].reverse() as PendingMessage[];
          if (initial) return sameMessageTimeline(prev, fresh) ? prev : fresh;
          // Refreshes add the newest page to the already loaded history. This
          // prevents a polling tick from discarding messages loaded above.
          // Keep local pending/failed rows visible until the request is resolved.
          // A polling refresh must not make a failed send disappear, and a late
          // server response must be able to replace the optimistic row by its
          // durable clientMsgId.
          const merged = [...fresh, ...prev.filter((m) => m.pending || m.failed), ...prev.filter((m) => !m.pending && !m.failed)];
          const byId = new Map<string, PendingMessage>();
          for (const m of merged) {
            const key = m.clientMsgId || m.id;
            const existing = byId.get(key);
            if (existing?.pending && !m.pending) byId.set(key, m);
            else if (!existing || !m.pending) byId.set(key, m);
          }
          const next = [...byId.values()].sort((a, b) => a.ts.localeCompare(b.ts));
          return sameMessageTimeline(prev, next) ? prev : next;
        });
        setHasMoreHistory((current) => initial ? res.hasMore : current);
        // A sender can delete the newest message before the recipient opens the
        // thread. The thread watermark still identifies that unread delivery, so
        // acknowledge it even when the filtered message list is empty.
        const newestMessageId = res.messages[0]?.id || String(res.thread.lastMessageAt || "thread");
        const lastMessageAt = String(res.thread.lastMessageAt || newestMessageId);
        if (
          res.thread.chatId
          && (res.thread.unread || 0) > 0
          && newestMessageId
          && newestMessageId !== readAcknowledgedMessageRef.current
          && newestMessageId !== readInFlightMessageRef.current
        ) {
          readInFlightMessageRef.current = newestMessageId;
          requestPeopleActivityRefresh({
            chatRead: {
              chatId: res.thread.chatId,
              lastMessageAt,
            },
          });
          void markChatRead(res.thread.chatId, lastMessageAt)
            .then(() => {
              if (!current()) return;
              if (readInFlightMessageRef.current !== newestMessageId) return;
              readAcknowledgedMessageRef.current = newestMessageId;
              readInFlightMessageRef.current = "";
              requestPeopleActivityRefresh({ chatRead: { chatId: res.thread.chatId, lastMessageAt } });
            })
            .catch(() => {
              if (!current()) return;
              if (readInFlightMessageRef.current === newestMessageId) {
                readInFlightMessageRef.current = "";
                requestPeopleActivityRefresh({ chatReadFailed: res.thread.chatId });
              }
            });
        }
        return changed;
      } catch (err) {
        if (!current()) return;
        // Thread may not exist yet before the first message — that's normal.
        if (initial && err instanceof Error && /chat_not_found|404/i.test(err.message)) {
          if (id) {
            chatIdRef.current = id;
            setActiveChatId(id);
            setChatId(id);
          }
        } else if (initial) {
          throw err;
        }
      }
    } catch (err) {
      if (initial && current()) setError(friendlyApiError(err, t));
    } finally {
      if (initial && current()) setLoading(false);
    }
  };

  useEffect(() => {
    const unsub = auth?.onAuthStateChanged?.((user) => {
      setSignedInUid(user?.uid || "");
      myUidRef.current = user?.uid || "";
      if (user?.uid) {
        myUidRef.current = user.uid;
        conductAcceptedRef.current = hasAcceptedCommunityConduct(user.uid);
      }
    });
    return () => unsub?.();
  }, []);

  const requireConductAcceptance = (action: () => void): boolean => {
    const uid = auth?.currentUser?.uid || myUidRef.current;
    if (uid && (conductAcceptedRef.current || hasAcceptedCommunityConduct(uid))) {
      conductAcceptedRef.current = true;
      return true;
    }
    pendingConductActionRef.current = action;
    setConductChecked(false);
    setConductError("");
    setConductOpen(true);
    return false;
  };

  const confirmConduct = async () => {
    if (!conductChecked || conductBusy) return;
    const uid = auth?.currentUser?.uid || myUidRef.current;
    setConductBusy(true);
    setConductError("");
    try {
      await acceptCommunityConduct(uid);
      conductAcceptedRef.current = true;
      const next = pendingConductActionRef.current;
      pendingConductActionRef.current = null;
      setConductOpen(false);
      next?.();
    } catch {
      setConductError("We couldn't record your agreement. Check your connection and try again.");
    } finally {
      setConductBusy(false);
    }
  };

  const screenPost = async (surface: "chat_message" | "chat_reaction", text: string): Promise<boolean> => {
    setError("");
    setScreeningPost(true);
    try {
      const result = await preflightSocialPost({ surface, text });
      if (result.allowed) return true;
      setError("That post may break the Community Rules. Please revise it before posting.");
      haptics.warning();
      return false;
    } catch (error) {
      // Sending, editing, and reacting all run the same moderation check on the
      // server. A transient preflight failure must not strand the composer.
      console.warn("[moderation] preflight unavailable; deferring to mutation check", error);
      return true;
    } finally {
      setScreeningPost(false);
    }
  };

  const maybePingTyping = () => {
    if (!targetChatId || document.visibilityState === "hidden") return;
    const now = Date.now();
    const wasIdle = now - lastTypingActivityRef.current >= 15_000;
    lastTypingActivityRef.current = now;
    if (wasIdle) typingPollRef.current?.trigger();
    if (now - lastTypingPingRef.current < 2500) return;
    lastTypingPingRef.current = now;
    void pingTyping(targetChatId);
  };

  const refreshTyping = async () => {
    if (!targetChatId || document.visibilityState === "hidden") return;
    try {
      const typing = await fetchTyping(targetChatId);
      if (activeTargetRef.current !== targetKey || document.hidden) return;
      const active = group
        ? typing.some((uid) => uid !== myUidRef.current)
        : !!profile && typing.includes(profile.uid);
      othersTypingRef.current = active;
      setOthersTyping(active);
      if (active) lastTypingActivityRef.current = Date.now();
      return active;
    } catch {
      if (activeTargetRef.current === targetKey && Date.now() - lastTypingActivityRef.current > 8_000) {
        othersTypingRef.current = false;
        setOthersTyping(false);
      }
      /* best-effort — a missed tick just means the indicator lags one poll */
    }
  };

  useEffect(() => {
    activeTargetRef.current = targetKey;
    loadSequenceRef.current++;
    chatIdRef.current = null;
    readAcknowledgedMessageRef.current = "";
    readInFlightMessageRef.current = "";
    setChatId(null);
    setHasMoreHistory(false);
    setMessages([]);
    setOthersTyping(false);
    othersTypingRef.current = false;
    lastTypingActivityRef.current = Date.now();
    setLoading(true);
    // Opening the conversation is the read action. A user should not have to
    // send a reply before its badge disappears. Optimistically clear the local
    // People/Hub indicator immediately, then confirm the same watermark on the
    // server; a failure lets the normal thread refresh restore the badge.
    if (targetChatId) {
      setActiveChatId(targetChatId);
    }
    let first = true;
    pollRef.current = startVisiblePolling(async () => {
      const changed = await load(first);
      first = false;
      return changed;
    }, { minMs: FALLBACK_POLL_MS, maxMs: 120_000 });
    typingPollRef.current = startVisiblePolling(refreshTyping, {
      minMs: 1_500, maxMs: 8_000,
      delay: () => typingPollDelay(othersTypingRef.current, lastTypingActivityRef.current),
    });
    return () => {
      activeTargetRef.current = "";
      loadSequenceRef.current++;
      pollRef.current?.stop();
      typingPollRef.current?.stop();
      setActiveChatId(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  // The private inbox is the cross-platform realtime signal; history still comes
  // from the authenticated paginated API. The server bumps this owner-only document
  // for every incoming message, avoiding chat collection queries that can be rejected
  // by Firestore rules while a thread is being created or membership is changing.
  useEffect(() => {
    const firestore = db;
    if (!firestore || !chatId) return;
    const uid = auth?.currentUser?.uid || myUidRef.current;
    if (!uid) return;
    return authenticatedFirestoreSubscription(uid, () => {
      return onSnapshot(doc(firestore, "social_inbox", uid), () => { pollRef.current?.trigger(); }, (err) => {
        console.warn("[chat] inbox listener error", err);
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, signedInUid]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const anchor = historyAnchorRef.current;
    if (anchor) {
      historyAnchorRef.current = null;
      window.requestAnimationFrame(() => {
        const delta = list.scrollHeight - anchor.height;
        list.scrollTop = anchor.top + delta;
      });
      return;
    }
    if (followBottomRef.current) list.scrollTo({ top: list.scrollHeight, behavior: "auto" });
  }, [messages.length, othersTyping]);

  const loadOlderHistory = async () => {
    if (loadingOlderRef.current || !hasMoreHistory || !chatIdRef.current) return;
    const list = listRef.current;
    const oldest = messagesRef.current.find((message) => !message.pending);
    if (!list || !oldest) return;
    loadingOlderRef.current = true;
    historyAnchorRef.current = { height: list.scrollHeight, top: list.scrollTop };
    try {
      const res = await fetchChatMessages(chatIdRef.current, { before: oldest.id });
      const older = [...res.messages].reverse();
      setMessages((current) => {
        const byId = new Map<string, PendingMessage>();
        for (const message of [...older, ...current]) byId.set(message.id, message);
        return [...byId.values()].sort((a, b) => a.ts.localeCompare(b.ts));
      });
      setHasMoreHistory(res.hasMore);
    } catch {
      historyAnchorRef.current = null;
    } finally {
      loadingOlderRef.current = false;
    }
  };

  const runPlanner = async (text: string) => {
    const chatId = chatIdRef.current;
    if (!chatId) { setError(t("people.plannerChat.noThread")); return; }
    setInput("");
    setSending(true);
    haptics.impact("light");
    try {
      // Post the actual question as a normal message first — otherwise everyone in
      // the thread sees Fasti's reply with no idea what was asked.
      await sendChatMessage({ ...messageTarget, text, clientMsgId: nextClientMsgId() }).catch(() => {});
      const planned = await runChatPlanner(chatId, text);
      if (planned.selfActionChangeSet) rememberPlannerPreview(planned.message.id, planned.selfActionChangeSet.id);
      await load(false);
      haptics.success();
    } catch (err) {
      const upgrade = upgradeTierFromError(err);
      if (upgrade) { setPlannerMode(false); setPaywall(upgrade); haptics.warning(); return; }
      setError(friendlyApiError(err, t));
      haptics.warning();
    } finally {
      setSending(false);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending || screeningPost) return;
    if (!editingId && !requireConductAcceptance(() => void send())) return;
    if (!(await screenPost("chat_message", text))) return;
    if (editingId) {
      try {
        const updated = await editChatMessage(editingId, text);
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
      } catch (err) {
        setError(friendlyApiError(err, t));
      }
      setEditingId(null);
      setInput("");
      return;
    }
    if (plannerMode) { await runPlanner(text); return; }
    const clientMsgId = nextClientMsgId();
    const optimistic: PendingMessage = {
      id: `pending:${clientMsgId}`,
      clientMsgId,
      chatId: chatIdRef.current || "",
      senderUid: myUidRef.current || "me",
      type: "text",
      text,
      ts: new Date().toISOString(),
      pending: true,
      ...(replyTo ? { replyToId: replyTo.id, replyPreview: { senderUid: replyTo.senderUid, text: replyTo.text.slice(0, 120) } } : {}),
    };
    followBottomRef.current = true;
    setMessages((prev) => [...prev, optimistic]);
    setInput("");
    const wasReplyTo = replyTo;
    setReplyTo(null);
    setSending(true);
    haptics.impact("light");
    try {
      const res = await sendChatMessage({ ...messageTarget, text, clientMsgId, ...(wasReplyTo ? { replyToId: wasReplyTo.id } : {}) });
      setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? (res.message ? { ...res.message } : { ...m, pending: false, failed: res.skipped }) : m)));
      if (res.message?.chatId) chatIdRef.current = res.message.chatId;
    } catch (err) {
      setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? { ...m, pending: false, failed: true } : m)));
      setError(friendlyApiError(err, t));
      haptics.warning();
    } finally {
      setSending(false);
    }
  };

  const retryFailedMessage = async (message: PendingMessage) => {
    if (!message.failed || message.pending || sending || !message.clientMsgId) return;
    setMessages((prev) => prev.map((item) => item.id === message.id ? { ...item, pending: true, failed: false } : item));
    setSending(true);
    try {
      const res = await sendChatMessage({
        ...messageTarget,
        text: message.text,
        clientMsgId: message.clientMsgId,
        ...(message.replyToId ? { replyToId: message.replyToId } : {}),
      });
      setMessages((prev) => prev.map((item) => (
        item.id === message.id || item.clientMsgId === message.clientMsgId
          ? (res.message ? { ...res.message } : { ...item, pending: false, failed: res.skipped })
          : item
      )));
      if (res.message?.chatId) chatIdRef.current = res.message.chatId;
    } catch (err) {
      setMessages((prev) => prev.map((item) => item.id === message.id ? { ...item, pending: false, failed: true } : item));
      setError(friendlyApiError(err, t));
      haptics.warning();
    } finally {
      setSending(false);
    }
  };

  const react = async (message: SocialChatMessage, emoji: string) => {
    if (!requireConductAcceptance(() => void react(message, emoji))) return;
    if (!(await screenPost("chat_reaction", emoji))) return;
    const current = message.reactions?.[myUidRef.current];
    const next = current === emoji ? null : emoji;
    haptics.selection();
    setMessages((prev) => prev.map((m) => {
      if (m.id !== message.id) return m;
      const reactions = { ...(m.reactions || {}) };
      if (next) reactions[myUidRef.current] = next; else delete reactions[myUidRef.current];
      return { ...m, reactions };
    }));
    try {
      await reactToChatMessage(message.id, next);
    } catch {
      void load(false);
    }
  };

  const handleDoubleTap = (message: SocialChatMessage) => {
    const now = Date.now();
    const last = lastTapRef.current;
    if (last && last.id === message.id && now - last.at < 300) {
      void react(message, "❤️");
      lastTapRef.current = null;
    } else {
      lastTapRef.current = { id: message.id, at: now };
    }
  };

  const startLongPress = (message: SocialChatMessage) => {
    longPressTimer.current = window.setTimeout(() => {
      haptics.impact("medium");
      setMenuFor(message.id);
    }, 420);
  };
  const cancelLongPress = () => { if (longPressTimer.current) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; } };

  const deleteMessage = async (message: SocialChatMessage, scope: "me" | "everyone") => {
    setMenuFor(null);
    try {
      const updated = await deleteChatMessage(message.id, scope);
      if (scope === "me") setMessages((prev) => prev.filter((m) => m.id !== message.id));
      else setMessages((prev) => prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
      haptics.success();
    } catch (err) {
      setError(friendlyApiError(err, t));
      haptics.warning();
    }
  };

  const openMessageReport = (message: SocialChatMessage, title?: string) => {
    setMenuFor(null);
    const reportableSender = message.senderUid !== myUidRef.current && (
      profile?.uid === message.senderUid || groupProfiles.some((member) => member.uid === message.senderUid)
    );
    setActiveReport({
      target: { type: "message", messageId: message.id },
      ...(reportableSender ? { senderUid: message.senderUid } : {}),
      title: title || t("chat.reportMessage"),
    });
    setReportReason("harassment");
    setReportDetails("");
    setReportAlsoBlock(false);
    setReportResult("");
  };

  const submitReport = async () => {
    if (!activeReport || reportBusy) return;
    setReportBusy(true);
    setReportResult("");
    try {
      await submitModerationReport(activeReport.target, reportReason, reportDetails);
      if (reportAlsoBlock && activeReport.senderUid) {
        try {
          await blockModerationUser(activeReport.senderUid);
          setReportResult(t("ui.reportSent"));
        } catch {
          setReportResult(t("ui.reportSent"));
        }
      } else {
        setReportResult(t("ui.reportSent"));
      }
      haptics.success();
    } catch {
      setReportResult(t("ui.reportFailed"));
      haptics.error();
    } finally {
      setReportBusy(false);
    }
  };

  const respondProposal = async (message: PendingMessage, action: "accept" | "decline" | "cancel") => {
    const card = message.card as unknown as ProposalCardData | undefined;
    if (!card) return;
    const displayCard = card as DisplayProposalCard;
    const responseAction = action === "accept" && displayCard.acceptAction === "finalize" ? "finalize" : action;
    const originalCard = message.card;
    setMessages((prev) => prev.map((m) => {
      if (m.id !== message.id) return m;
      if (action === "cancel") return { ...m, card: { ...m.card, status: "void" } };
      if (!card.masterUid) return { ...m, card: { ...m.card, status: action === "accept" ? "accepted" : "declined" } };
      if (responseAction === "finalize") return { ...m, card: { ...m.card, status: "accepted" } };
      return {
        ...m,
        card: {
          ...m.card,
          participantDecision: action === "accept" ? "accepted" : "declined",
          toUid: "",
        },
      };
    }));
    haptics.impact("light");
    try {
      const res = await respondToProposal(card.proposalId, responseAction);
      setMessages((prev) => prev.map((m) => {
        if (m.id !== message.id) return m;
        return proposalMessageForViewer({
          ...m,
          card: { ...(m.card || {}), ...res.proposal },
        }, myUidRef.current) as PendingMessage;
      }));
      haptics.success();
      if (action === "accept") void import("../lib/referralPrompt").then((m) => m.maybeShowReferralPrompt("proposal_accepted"));
    } catch (err) {
      setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, card: originalCard } : m)));
      setError(friendlyApiError(err, t));
      haptics.warning();
    }
  };

  const respondChallengeCard = async (message: PendingMessage, action: "accept" | "decline") => {
    const card = message.card as unknown as DisplayChallengeCard | undefined;
    const challengeId = card?.challengeId || card?.id;
    if (!card || !challengeId) return;
    const originalCard = message.card;
    setMessages((prev) => prev.map((item) => item.id === message.id
      ? { ...item, card: { ...(item.card || {}), status: action === "accept" ? "active" : "declined" } }
      : item));
    haptics.impact("light");
    try {
      const result = await respondToChallenge(challengeId, action);
      setMessages((prev) => prev.map((item) => item.id === message.id
        ? { ...item, card: { ...(item.card || {}), kind: "challenge", challengeId, ...result.challenge } }
        : item));
      haptics.success();
      window.setTimeout(() => void load(false), 500);
    } catch (err) {
      setMessages((prev) => prev.map((item) => item.id === message.id ? { ...item, card: originalCard } : item));
      setError(friendlyApiError(err, t));
      haptics.warning();
    }
  };

  const decideSelfActions = async (message: PendingMessage, action: "accept" | "decline") => {
    const card = (message.card || {}) as { selfActions?: PlannerCardSelfAction[] };
    const actions = plannerSelfActionsWithSharedPlanIdentity(
      Array.isArray(card.selfActions) ? card.selfActions : [],
      message.id,
    ).filter((a) => !a.status || a.status === "pending");
    if (!actions.length || message.senderUid !== myUidRef.current) return;
    const nextStatus: PlannerChatSelfActionStatus = action === "accept" ? "accepted" : "declined";
    const patchMessage = (m: PendingMessage): PendingMessage => {
      if (m.id !== message.id) return m;
      const nextCard = { ...(m.card || {}) } as { selfActions?: PlannerCardSelfAction[] };
      nextCard.selfActions = (nextCard.selfActions || []).map((selfAction) => {
        const status = !selfAction.status || selfAction.status === "pending" ? nextStatus : selfAction.status;
        return { ...selfAction, status };
      });
      return { ...m, card: nextCard };
    };
    setMessages((prev) => prev.map(patchMessage));
    haptics.impact("light");
    try {
      if (action === "accept") {
        const applied = acceptPlannerChatSelfActions(actions, "Planner chat request");
        if (applied.changeSet) rememberPlannerPreview(message.id, applied.changeSet.id);
      }
      else declinePlannerChatSelfActions(actions, "Declined planner chat request");
      const updated = await decidePlannerSelfActions(message.id, action);
      setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, ...updated } : m)));
      haptics.success();
    } catch (err) {
      setMessages((prev) => prev.map((m) => (m.id === message.id ? message : m)));
      setError(friendlyApiError(err, t));
      haptics.warning();
    }
  };

  const reviseAppliedSelfActions = async (message: PendingMessage, action: "revert" | "restore") => {
    if (message.senderUid !== myUidRef.current) return;
    const changeSetId = plannerPreviewMap[message.id];
    const current = changeSetId ? useStore.getState().history.find((change) => change.id === changeSetId) : undefined;
    if (!current) {
      setError("This change is no longer available on this device.");
      return;
    }
    const locallyChanged = action === "revert"
      ? (!current.undone && (useStore.getState().undoChangeSet(changeSetId), true))
      : (current.undone && useStore.getState().redoChangeSet(changeSetId));
    if (!locallyChanged) {
      setError(action === "restore" ? "This change was edited after it was reverted, so it cannot be restored safely." : "This change has already been reverted.");
      return;
    }
    const patchMessage = (item: PendingMessage): PendingMessage => {
      if (item.id !== message.id) return item;
      const card = { ...(item.card || {}) } as { selfActions?: PlannerCardSelfAction[] };
      card.selfActions = (card.selfActions || []).map((selfAction) => {
        if (action === "revert" && selfAction.status === "accepted") return { ...selfAction, status: "reverted" as const };
        if (action === "restore" && selfAction.status === "reverted") return { ...selfAction, status: "accepted" as const };
        return selfAction;
      });
      return { ...item, card };
    };
    setMessages((items) => items.map(patchMessage));
    haptics.impact("medium");
    const sharedCardActions = Array.isArray((message.card as { selfActions?: unknown[] } | undefined)?.selfActions)
      ? (message.card as { selfActions: unknown[] }).selfActions
      : [];
    // Current planner cards deliberately keep own-calendar actions off the shared
    // record. Their undo/redo history belongs to the requester and stays local too.
    if (!sharedCardActions.length) {
      haptics.success();
      return;
    }
    try {
      const updated = await decidePlannerSelfActions(message.id, action);
      setMessages((items) => items.map((item) => (item.id === message.id ? { ...item, ...updated } : item)));
      haptics.success();
    } catch (err) {
      if (action === "revert") useStore.getState().redoChangeSet(changeSetId);
      else useStore.getState().undoChangeSet(changeSetId);
      setMessages((items) => items.map((item) => (item.id === message.id ? message : item)));
      setError(friendlyApiError(err, t));
      haptics.warning();
    }
  };

  type TimelineItem = { kind: "cluster"; messages: PendingMessage[] } | { kind: "proposal"; message: PendingMessage } | { kind: "planner"; message: PendingMessage };
  const timeline = useMemo(() => {
    const items: TimelineItem[] = [];
    for (const m of messages) {
      if (m.type === "proposal") { items.push({ kind: "proposal", message: m }); continue; }
      if (m.type === "planner") { items.push({ kind: "planner", message: m }); continue; }
      if (m.type !== "text" && m.type !== "system") continue;
      const last = items[items.length - 1];
      if (last?.kind === "cluster") {
        const prevMsg = last.messages[last.messages.length - 1];
        if (prevMsg.senderUid === m.senderUid && Date.parse(m.ts) - Date.parse(prevMsg.ts) < 60_000) {
          last.messages.push(m);
          continue;
        }
      }
      items.push({ kind: "cluster", messages: [m] });
    }
    return items;
  }, [messages]);
  const senderLabelFor = (message: Pick<SocialChatMessage, "senderUid">) => chatMessageSenderLabel(
    group ? "group" : "dm",
    message.senderUid,
    groupProfiles,
    t("people.notify.someone"),
    contactNicknames,
  );

  const chatSurface = (
    <motion.div
      initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={spring}
      className="fixed inset-0 z-50 flex flex-col" style={{ background: "var(--bg)" }}
    >
      <div className="flex items-center gap-3 px-4 pt-[calc(var(--safe-top)+8px)] pb-3" style={{ borderBottom: "1px solid var(--card-border)" }}>
        <Tap haptic="light" onClick={onClose} ariaLabel={t("common.back")} className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}>
          <ArrowLeft size={18} />
        </Tap>
        <div className="w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-semibold shrink-0 overflow-hidden" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}>
          {(group?.photoRef || profile?.photoRef) ? <img src={group?.photoRef || profile?.photoRef} alt="" className="w-full h-full object-cover" /> : group ? <UsersRound size={16} /> : profile ? initials(profile, contactNicknames) : <UserRound size={16} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-bold truncate">{targetName}</div>
          {group ? (
            <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>{t("people.groups.memberCount", { n: group.members.length })}</div>
          ) : profile?.handle ? (
            <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>@{profile.handle}</div>
          ) : null}
        </div>
        {targetChatId && (
          <Tap
            haptic="light"
            onClick={() => { toggleChatMute(targetChatId); haptics.selection(); }}
            ariaLabel={muted ? t("people.chat.unmute") : t("people.chat.mute")}
            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "var(--fill)" }}
          >
            {muted ? <BellOff size={16} color="var(--text-dim)" /> : <Bell size={16} />}
          </Tap>
        )}
      </div>

      <div
        ref={listRef}
        className="flex-1 overflow-y-auto px-4 py-3 space-y-1"
        style={{ paddingBottom: "calc(var(--safe-bottom) + 112px)" }}
        onScroll={(event) => {
          const list = event.currentTarget;
          followBottomRef.current = list.scrollHeight - list.clientHeight - list.scrollTop < 140;
          if (list.scrollTop < 72) void loadOlderHistory();
        }}
        onClick={() => setMenuFor(null)}
      >
        {loading ? (
          <div className="h-full flex items-center justify-center"><Spinner /></div>
        ) : timeline.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <div className="text-[14px] font-bold">{t("people.chat.emptyTitle")}</div>
            <div className="text-[12.5px] mt-1" style={{ color: "var(--text-dim)" }}>{t("people.chat.emptyBody", { name: targetName })}</div>
          </div>
        ) : (
          timeline.map((item, i) => {
            const anchor = item.kind === "cluster" ? item.messages[0] : item.message;
            const day = chatDayKey(anchor.ts);
            const prev = i > 0 ? timeline[i - 1] : null;
            const prevAnchor = prev ? (prev.kind === "cluster" ? prev.messages.at(-1)! : prev.message) : null;
            const prevDay = prevAnchor ? chatDayKey(prevAnchor.ts) : null;
            const dayHeader = day !== prevDay && (
              <div className="text-center my-3">
                <span className="text-[11px] font-medium uppercase tracking-[0.08em]" style={{ color: "var(--text-dim)" }}>{dayLabel(day)}</span>
              </div>
            );
            if (item.kind === "planner") {
              return (
                <div key={item.message.id}>
                  {dayHeader}
                  <PlannerCardView
                    message={item.message}
                    myUid={myUidRef.current}
                    senderLabel={senderLabelFor(item.message)}
                    localChangeSetId={plannerPreviewMap[item.message.id]}
                    onSelfActionAccept={() => void decideSelfActions(item.message, "accept")}
                    onSelfActionDecline={() => void decideSelfActions(item.message, "decline")}
                    onSelfActionRevert={() => void reviseAppliedSelfActions(item.message, "revert")}
                    onSelfActionRestore={() => void reviseAppliedSelfActions(item.message, "restore")}
                  />
                  <ReportMessageButton onClick={() => openMessageReport(item.message)} alignRight={item.message.senderUid === myUidRef.current} />
                </div>
              );
            }
            if (item.kind === "proposal") {
              const isChallenge = item.message.card?.kind === "challenge";
              return (
                <div key={item.message.id}>
                  {dayHeader}
                  {isChallenge ? (
                    <ChallengeCardView
                      message={item.message}
                      myUid={myUidRef.current}
                      senderLabel={senderLabelFor(item.message)}
                      onAccept={() => void respondChallengeCard(item.message, "accept")}
                      onDecline={() => void respondChallengeCard(item.message, "decline")}
                    />
                  ) : (
                    <ProposalCardView message={item.message} myUid={myUidRef.current} senderLabel={senderLabelFor(item.message)} onAccept={() => void respondProposal(item.message, "accept")} onDecline={() => void respondProposal(item.message, "decline")} onCancel={() => void respondProposal(item.message, "cancel")} />
                  )}
                  {item.message.senderUid !== myUidRef.current && <ReportMessageButton onClick={() => openMessageReport(item.message)} />}
                </div>
              );
            }
            const cluster = item.messages;
            const first = cluster[0];
            const isMine = first.senderUid === myUidRef.current;
            return (
              <div key={first.id}>
                {dayHeader}
                <div className={`flex flex-col gap-1 ${isMine ? "items-end" : "items-start"}`}>
                  {cluster.map((m, idx) => (
                    <ChatBubble
                      key={m.id}
                      message={m}
                      isMine={m.senderUid === myUidRef.current}
                      isLast={idx === cluster.length - 1}
                      senderLabel={idx === 0 ? senderLabelFor(m) : undefined}
                      myUid={myUidRef.current}
                      menuOpen={menuFor === m.id}
                      onTap={() => handleDoubleTap(m)}
                      onPressStart={() => startLongPress(m)}
                      onPressEnd={cancelLongPress}
                      onReact={(emoji) => react(m, emoji)}
                      onReply={() => { setMenuFor(null); setReplyTo(m); haptics.selection(); }}
                      onCopy={() => {
                        setMenuFor(null);
                        void copyTextToClipboard(m.text).then(() => haptics.success()).catch(() => haptics.error());
                      }}
                      onEdit={() => { setMenuFor(null); setEditingId(m.id); setInput(m.text); }}
                      onDeleteMe={() => { setMenuFor(null); setPendingDelete({ message: m, scope: "me" }); haptics.warning(); }}
                      onDeleteEveryone={() => { setMenuFor(null); setPendingDelete({ message: m, scope: "everyone" }); haptics.warning(); }}
                      onReport={() => openMessageReport(m)}
                      onRetry={() => void retryFailedMessage(m)}
                      onCloseMenu={() => setMenuFor(null)}
                    />
                  ))}
                </div>
              </div>
            );
          })
        )}
        <AnimatePresence>
          {othersTyping && (
            <motion.div
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={spring}
              className="flex items-center gap-1.5 rounded-[16px] px-3.5 py-3 w-fit mt-1"
              style={{ background: "var(--fill)" }}
            >
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: "var(--text-dim)" }}
                  animate={{ opacity: [0.3, 1, 0.3], y: [0, -3, 0] }}
                  transition={{ duration: 1, repeat: Infinity, delay: i * 0.15, ease: "easeInOut" }}
                />
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {error && (
        <div className="px-4 pb-1 text-[12px] font-semibold text-center" style={{ color: "#ff8f9b" }} onAnimationEnd={() => window.setTimeout(() => setError(""), 3000)}>
          {error}
        </div>
      )}

      {/* Keep the composer visually anchored above the dock. The dock's action
          button is taller than the tab rail, so the clearance follows the
          tallest control on compact devices. */}
      <div
        className="keyboard-composer-shell fixed left-0 right-0 z-[60] px-3 pt-2"
        style={{
          bottom: "var(--safe-bottom)",
          // ChatScreen is portaled above the app dock. It must sit on the real
          // bottom safe-area edge; lifting it by the dock height left a large
          // dead band below the composer and let the last bubble appear behind it.
          transform: "translate3d(0, 0, 0)",
          paddingBottom: "10px",
        }}
      >
        {replyTo && (
          <div className="flex items-center gap-2 rounded-2xl px-3 py-2 mb-2" style={{ background: "var(--fill)" }}>
            <Reply size={14} style={{ color: "var(--text-dim)" }} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[12.5px] truncate" style={{ color: "var(--text-dim)" }}>{visibleChatText(replyTo, myUidRef.current)}</div>
            <Tap haptic="light" onClick={() => setReplyTo(null)} className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"><X size={13} /></Tap>
          </div>
        )}
        {editingId && (
          <div className="flex items-center gap-2 rounded-2xl px-3 py-2 mb-2" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)" }}>
            <Pencil size={14} style={{ color: "var(--accent-soft)" }} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[12.5px]" style={{ color: "var(--accent-soft)" }}>{t("people.chat.editing")}</div>
            <Tap haptic="light" onClick={() => { setEditingId(null); setInput(""); }} className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"><X size={13} /></Tap>
          </div>
        )}
        {plannerMode && !editingId && (
          <div className="flex items-center gap-2 rounded-2xl px-3 py-2 mb-2" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)" }}>
            <CalendarCheck2 size={14} style={{ color: "var(--accent-soft)" }} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[12px] leading-snug" style={{ color: "var(--accent-soft)" }}>{t("people.plannerChat.hint")}</div>
            <Tap haptic="light" onClick={() => setPlannerMode(false)} className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"><X size={13} /></Tap>
          </div>
        )}
        <div className="chat-composer rounded-[20px] flex items-end gap-1.5 p-1.5" style={{ background: "var(--fill)" }}>
          {profile && sharingConfig?.sharing.enabled && !editingId && (
            <Tap haptic="selection" onClick={() => { setShareFlowOpen(true); haptics.selection(); }} ariaLabel={t("people.chat.shareCalendar")}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0">
              <CalendarDays size={18} color="var(--accent-soft)" />
            </Tap>
          )}
          {plannerChatEnabled && !editingId && (
            <Tap haptic="selection" onClick={() => { if (tier !== "pro") { haptics.warning(); setPaywall("pro"); return; } setPlannerMode((v) => !v); haptics.selection(); }} ariaLabel={t("people.plannerChat.toggle")}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
              style={{ background: plannerMode ? "var(--accent-control)" : "transparent" }}>
              <CalendarCheck2 size={18} color={plannerMode ? "#fff" : "var(--accent-soft)"} />
            </Tap>
          )}
          <textarea
            data-chat-composer="true"
            value={input}
            onChange={(e) => { setInput(e.target.value); maybePingTyping(); }}
            onFocus={scrollConversationToLatest}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
            placeholder={plannerMode ? t("people.plannerChat.placeholder") : t("people.chat.placeholder")}
            rows={1}
            maxLength={4000}
            className="flex-1 min-w-0 bg-transparent outline-none resize-none text-[15px] py-2 max-h-28 pl-2"
            style={{ color: "var(--text)" }}
          />
          <Tap haptic="medium" disabled={!input.trim() || sending || screeningPost} onClick={() => void send()}
            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors"
            style={{ background: input.trim() && !sending && !screeningPost ? "var(--accent-control)" : "var(--fill-2)" }}>
            {sending || screeningPost ? <Spinner size={16} /> : <SendHorizontal size={18} color={input.trim() ? "#fff" : "var(--text-dim)"} />}
          </Tap>
        </div>
      </div>
      {profile && (
        <ShareScheduleFlow
          open={shareFlowOpen}
          onClose={() => setShareFlowOpen(false)}
          target={profile}
          chatNotifyToUid={profile.uid}
          onDone={() => void load(false)}
        />
      )}
      <Paywall open={!!paywall} onClose={() => setPaywall(null)} highlight={paywall || "pro"} source="people_planner_chat" context="plannerChat" />
      {pendingDelete && (
        <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-3" style={{ paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }} role="dialog" aria-modal="true" aria-labelledby="delete-message-title">
          <button type="button" className="absolute inset-0" aria-label={t("chat.cancelDeleteAria")} style={{ background: "rgba(0,0,0,0.58)" }} onClick={() => setPendingDelete(null)} />
          <div className="relative w-full max-w-[420px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[18px] p-4 space-y-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 20px 60px rgba(0,0,0,0.42)" }}>
            <h2 id="delete-message-title" className="text-[17px] font-semibold">{t("chat.deleteMessageQ")}</h2>
            <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
              {pendingDelete.scope === "everyone"
                ? "This removes the message for everyone and redacts it from replies."
                : "This hides the message only for you."}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Tap haptic="light" onClick={() => setPendingDelete(null)} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ border: "1px solid var(--card-border)" }}>{t("common.cancel")}</Tap>
            <Tap haptic="heavy" onClick={() => { const pending = pendingDelete; setPendingDelete(null); void deleteMessage(pending.message, pending.scope); }} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ background: "rgba(255,92,92,0.14)", color: "#ff8f9b", border: "1px solid rgba(255,92,92,0.28)" }}>{t("common.delete")}</Tap>
            </div>
          </div>
        </div>
      )}
      {conductOpen && (
        <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-3" style={{ paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }} role="dialog" aria-modal="true" aria-labelledby="conduct-title">
          <button type="button" className="absolute inset-0" aria-label={t("common.close")} style={{ background: "rgba(0,0,0,0.58)" }} onClick={() => { pendingConductActionRef.current = null; setConductOpen(false); }} />
          <div className="relative w-full max-w-[420px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[18px] p-4 space-y-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 20px 60px rgba(0,0,0,0.42)" }}>
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 13%, transparent)" }}><ShieldCheck size={18} color="var(--accent-soft)" /></div>
              <div className="min-w-0 flex-1">
                <h2 id="conduct-title" className="text-[17px] font-semibold">{t("safety.beforePost")}</h2>
                <p className="text-[12.5px] mt-1 leading-relaxed" style={{ color: "var(--text-dim)" }}>{t("safety.rules")}</p>
              </div>
            </div>
            <label className="flex items-start gap-2.5 rounded-[13px] p-3 text-[12.5px] leading-snug" style={{ background: "var(--fill)" }}>
              <input type="checkbox" checked={conductChecked} onChange={(event) => setConductChecked(event.target.checked)} className="mt-0.5 w-4 h-4 accent-[var(--accent)]" />
              <span>{t("safety.agreeTo")} <a href="https://getfasti.com/terms" target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent-soft)" }}>{t("safety.termsLink")}</a>{t("safety.agreeAfter")}</span>
            </label>
            <div className="text-[11.5px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("safety.seeThe")} <a href="https://getfasti.com/privacy" target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent-soft)" }}>{t("safety.privacyPolicy")}</a> {t("safety.recordsNote")}</div>
            {conductError && <div className="text-[12px] font-semibold" style={{ color: "#ff8f9b" }}>{conductError}</div>}
            <div className="grid grid-cols-2 gap-2">
            <Tap haptic="light" onClick={() => { pendingConductActionRef.current = null; setConductOpen(false); }} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ border: "1px solid var(--card-border)" }}>{t("common.cancel")}</Tap>
            <Tap haptic="medium" disabled={!conductChecked || conductBusy} onClick={() => void confirmConduct()} className="py-2.5 rounded-[13px] text-[13px] font-semibold text-center" style={{ background: conductChecked ? "var(--accent-control)" : "var(--fill)", color: conductChecked ? "#fff" : "var(--text-dim)" }}>{conductBusy ? <Spinner size={14} /> : t("common.agreeContinue")}</Tap>
            </div>
          </div>
        </div>
      )}
      {activeReport && (
        <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-3" style={{ paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }} role="dialog" aria-modal="true" aria-labelledby="report-title">
          <button type="button" className="absolute inset-0" aria-label={t("chat.closeReportAria")} style={{ background: "rgba(0,0,0,0.58)" }} onClick={() => setActiveReport(null)} />
          <div className="relative w-full max-w-[420px] max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[18px] p-4 space-y-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 20px 60px rgba(0,0,0,0.42)" }}>
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, #ff5c5c 12%, transparent)" }}><Flag size={17} color="#ff8f9b" /></div>
              <div className="min-w-0 flex-1">
                <h2 id="report-title" className="text-[17px] font-semibold">{activeReport.title}</h2>
                <p className="text-[12px] mt-1 leading-relaxed" style={{ color: "var(--text-dim)" }}>{t("chat.reportNote")}</p>
              </div>
            </div>
            <label className="block text-[11.5px] font-semibold" style={{ color: "var(--text-dim)" }}>Reason
              <select value={reportReason} onChange={(event) => setReportReason(event.target.value as ModerationReportReason)} className="mt-1.5 w-full rounded-[13px] px-3 py-2.5 text-[13px] outline-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }}>
                {REPORT_REASON_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="block text-[11.5px] font-semibold" style={{ color: "var(--text-dim)" }}>Optional details
              <textarea value={reportDetails} onChange={(event) => setReportDetails(event.target.value)} maxLength={MAX_REPORT_DETAILS_LENGTH} rows={3} placeholder={t("chat.reportContextPh")} className="mt-1.5 w-full rounded-[13px] px-3 py-2.5 text-[13px] outline-none resize-none" style={{ background: "var(--fill)", color: "var(--text)", border: "1px solid var(--card-border)" }} />
            </label>
            {activeReport.senderUid && (
              <label className="flex items-center gap-2.5 text-[12.5px] rounded-[13px] p-3" style={{ background: "var(--fill)" }}><input type="checkbox" checked={reportAlsoBlock} onChange={(event) => setReportAlsoBlock(event.target.checked)} className="w-4 h-4 accent-[var(--accent)]" /><span>{t("chat.alsoBlock")}</span></label>
            )}
            {reportResult && <div className="text-[12px] font-semibold" style={{ color: reportResult === t("ui.reportSent") ? "var(--accent-soft)" : "#ff8f9b" }}>{reportResult}</div>}
            <div className="flex items-center justify-between gap-2">
              <a href={moderationContactHref()} className="min-h-10 px-2 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}><Mail size={14} /> {t("ui.safetySupport")}</a>
              <div className="flex gap-2">
                <Tap haptic="light" onClick={() => setActiveReport(null)} className="px-3 py-2.5 rounded-[13px] text-[13px] font-semibold" style={{ border: "1px solid var(--card-border)" }}>{reportResult === t("ui.reportSent") ? t("common.done") : t("common.cancel")}</Tap>
                {reportResult !== t("ui.reportSent") && <Tap haptic="medium" disabled={reportBusy} onClick={() => void submitReport()} className="px-3 py-2.5 rounded-[13px] text-[13px] font-semibold" style={{ background: "var(--accent-control)", color: "#fff" }}>{reportBusy ? <Spinner size={14} /> : t("common.sendReport")}</Tap>}
              </div>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
  return typeof document === "undefined" ? chatSurface : createPortal(chatSurface, document.body);
}

function ChatBubble({
  message, isMine, isLast, senderLabel, myUid, menuOpen, onTap, onPressStart, onPressEnd, onReact, onReply, onCopy, onEdit, onDeleteMe, onDeleteEveryone, onReport, onRetry, onCloseMenu,
}: {
  message: PendingMessage;
  isMine: boolean;
  isLast: boolean;
  senderLabel?: string;
  myUid: string;
  menuOpen: boolean;
  onTap: () => void;
  onPressStart: () => void;
  onPressEnd: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onDeleteMe: () => void;
  onDeleteEveryone: () => void;
  onReport: () => void;
  onRetry: () => void;
  onCloseMenu: () => void;
}) {
  const t = useT();
  const deleted = !!message.deletedAt;
  const reactions = message.reactions || {};
  const reactionEntries = Object.entries(reactions);
  const canEditDelete = isMine && !deleted && isWithinChatEditWindow(message.ts);
  const displayText = visibleChatText(message, myUid);
  const replyPreviewText = message.replyPreview
    ? (message.replyPreview.senderUid === myUid ? message.replyPreview.text : sanitizePlannerChatDisplayText(message.replyPreview.text))
    : "";

  return (
    <div className="relative max-w-[85%]" style={{ opacity: message.pending ? 0.65 : 1 }}>
      {senderLabel && <div className="text-[11px] font-semibold px-2 mb-0.5" style={{ color: "var(--text-dim)" }}>{senderLabel}</div>}
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={playfulSpring}
        onClick={(e) => { e.stopPropagation(); onTap(); }}
        onPointerDown={(e) => { e.stopPropagation(); onPressStart(); }}
        onPointerUp={(e) => { e.stopPropagation(); onPressEnd(); }}
        onPointerLeave={onPressEnd}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        className="px-3.5 py-2.5 text-[14.5px] leading-relaxed select-none"
        style={isMine
          ? { background: "var(--accent-control)", color: "#fff", borderRadius: 19, borderBottomRightRadius: isLast ? 7 : 19 }
          : { background: "var(--fill)", color: "var(--text)", borderRadius: 19, borderBottomLeftRadius: isLast ? 7 : 19 }}
      >
        {message.replyPreview && (
          <div className="text-[12px] mb-1 px-2 py-1 rounded-lg truncate" style={{ background: isMine ? "rgba(255,255,255,0.16)" : "var(--fill-2)", color: isMine ? "rgba(255,255,255,0.85)" : "var(--text-dim)" }}>
            {replyPreviewText}
          </div>
        )}
        {deleted ? (
          <span className="italic" style={{ opacity: 0.7 }}>{t("people.chat.deleted")}</span>
        ) : (
          <span style={{ whiteSpace: "pre-wrap" }}>{displayText}</span>
        )}
        {message.editedAt && !deleted && <span className="text-[10.5px] ml-1.5" style={{ opacity: 0.65 }}>{t("people.chat.edited")}</span>}
      </motion.div>

      {reactionEntries.length > 0 && (
        <div className={`flex gap-0.5 mt-0.5 ${isMine ? "justify-end" : "justify-start"}`}>
          {[...new Set(reactionEntries.map(([, emoji]) => emoji))].map((emoji) => (
            <span key={emoji} className="text-[11px] px-1.5 py-0.5 rounded-full" style={{ background: "var(--fill)" }}>
              {emoji} {reactionEntries.filter(([, e]) => e === emoji).length}
            </span>
          ))}
        </div>
      )}

      {message.failed && (
        <Tap haptic="light" onClick={onRetry} className="mt-1 px-1.5 py-1 text-[10.5px] font-semibold" style={{ color: "#ff8f9b" }}>
          Failed to send · Retry
        </Tap>
      )}

      {!isMine && (
        <Tap haptic="light" onClick={onReport} className="mt-0.5 px-1.5 py-1 flex items-center gap-1 text-[10.5px] font-semibold" style={{ color: "var(--text-dim)" }}>
          <Flag size={10} /> Report
        </Tap>
      )}

      {menuOpen && <ChatMessageActionMenu
        canEditDelete={canEditDelete}
        deleted={deleted}
        isMine={isMine}
        onReact={onReact}
        onReply={onReply}
        onCopy={onCopy}
        onEdit={onEdit}
        onDeleteMe={onDeleteMe}
        onDeleteEveryone={onDeleteEveryone}
        onReport={onReport}
        onClose={onCloseMenu}
      />}
    </div>
  );
}

/** Render outside the scroll container so the full action set is never clipped
 * by a bubble, the composer, or a short mobile viewport. */
function ChatMessageActionMenu({
  canEditDelete,
  deleted,
  isMine,
  onReact,
  onReply,
  onCopy,
  onEdit,
  onDeleteMe,
  onDeleteEveryone,
  onReport,
  onClose,
}: {
  canEditDelete: boolean;
  deleted: boolean;
  isMine: boolean;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onDeleteMe: () => void;
  onDeleteEveryone: () => void;
  onReport: () => void;
  onClose: () => void;
}) {
  const t = useT();
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[90]" onClick={onClose} />
      <motion.div
        role="menu"
        aria-label={t("chat.messageActionsAria")}
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={playfulSpring}
        className="fixed z-[100] left-3 right-3 mx-auto max-w-[360px] rounded-2xl p-1.5 flex flex-col gap-0.5 overflow-y-auto"
        style={{ bottom: "calc(var(--safe-bottom, 0px) + 76px)", maxHeight: "calc(100dvh - 104px)", background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 16px 40px -12px rgba(0,0,0,0.56)" }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex flex-wrap justify-center gap-1 px-1 py-1">
          {CHAT_REACTION_EMOJI.map((emoji) => (
            <Tap key={emoji} haptic="selection" onClick={() => { onReact(emoji); onClose(); }} className="w-9 h-9 rounded-full flex items-center justify-center text-[17px]" style={{ background: "var(--fill)" }}>
              {emoji}
            </Tap>
          ))}
        </div>
        <MenuRow icon={Reply} label={t("people.chat.reply")} onClick={onReply} />
        <MenuRow icon={Copy} label={t("common.copy")} onClick={onCopy} />
        {canEditDelete && <MenuRow icon={Pencil} label={t("common.edit")} onClick={onEdit} />}
        {!isMine && <MenuRow icon={Flag} label={t("chat.reportMessage")} onClick={onReport} danger />}
        {isMine && !deleted && <MenuRow icon={Trash2} label={t("people.chat.deleteMe")} onClick={onDeleteMe} danger />}
        {canEditDelete && <MenuRow icon={Trash2} label={t("people.chat.deleteEveryone")} onClick={onDeleteEveryone} danger />}
      </motion.div>
    </AnimatePresence>,
    document.body,
  );
}

function ReportMessageButton({ onClick, alignRight = false }: { onClick: () => void; alignRight?: boolean }) {
  return (
    <Tap haptic="light" onClick={onClick} className={`mt-0.5 px-1.5 py-1 flex items-center gap-1 text-[10.5px] font-semibold ${alignRight ? "ml-auto" : ""}`} style={{ color: "var(--text-dim)" }}>
      <Flag size={10} /> Report
    </Tap>
  );
}

function proposalTimeLabel(time: { date: string; start: string; end: string; allDay?: boolean; reminder?: boolean }): string {
  const d = new Date(`${time.date}T12:00:00`);
  const dateLabel = Number.isFinite(d.getTime()) ? d.toLocaleDateString([], { month: "short", day: "numeric" }) : time.date;
  if (time.allDay) return `${dateLabel}, all day`;
  if (time.reminder) return `${dateLabel}, reminder at ${time.start}`;
  return `${dateLabel}, ${time.start}–${time.end}`;
}

function plannerActionTimeLabel(action: PlannerEventAction): string | null {
  const event: Partial<SchedEvent> = action.event ?? {
    date: action.date,
    start: action.start,
    end: action.end,
  };
  const date = typeof event.date === "string" ? event.date : "";
  const start = typeof event.start === "string" ? event.start : "";
  const end = typeof event.end === "string" ? event.end : "";
  if (!date || !start || !end) return null;
  return proposalTimeLabel({
    date,
    start,
    end,
    allDay: event.allDay === true,
    reminder: event.reminder === true,
  });
}

function visibleChatText(message: Pick<SocialChatMessage, "senderUid" | "text" | "type">, myUid: string): string {
  if (message.senderUid === myUid && message.type === "text" && !looksLikeFastiScheduleText(message.text)) return message.text;
  return sanitizePlannerChatDisplayText(message.text);
}

/** Unmistakable "this came from Fasti, not a person" marker — reused on every
 *  schedule action card so it reads the same in a DM or a group with several people. */
function FastiBadge() {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold shrink-0" style={{ color: "var(--accent-soft)" }}>
      <CalendarCheck2 size={11} />
      Fasti
    </span>
  );
}

/** Checked = accepted, X = declined/void/expired, gray dot = still pending/countered. */
function ProposalStatusDot({ status }: { status: string }) {
  if (status === "accepted") {
    return (
      <span className="w-4 h-4 rounded-full flex items-center justify-center shrink-0" style={{ background: "#2fbf6f" }}>
        <Check size={11} color="#fff" strokeWidth={3} />
      </span>
    );
  }
  if (status === "declined" || status === "void" || status === "expired") {
    return (
      <span className="w-4 h-4 rounded-full flex items-center justify-center shrink-0" style={{ background: "#ff7b8a" }}>
        <X size={11} color="#fff" strokeWidth={3} />
      </span>
    );
  }
  if (status === "reverted") {
    return (
      <span className="w-4 h-4 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}>
        <RotateCcw size={10} color="var(--text-dim)" strokeWidth={2.5} />
      </span>
    );
  }
  return (
    <span className="w-4 h-4 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}>
      <Circle size={7} color="var(--text-dim)" fill="var(--text-dim)" />
    </span>
  );
}

type DisplayChallengeCard = ChallengeProgress & {
  kind?: "challenge";
  challengeId?: string;
};

function challengeCategoryLabel(categoryKey: string | undefined, fallback: string): string {
  const category = parseCourseCategoryKey(categoryKey);
  return category ? `${category.subject} · ${category.level}` : fallback;
}

function challengeRemainingLabel(
  endsAt: string | undefined,
  nowMs: number,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const remainingMs = endsAt ? Math.max(0, Date.parse(endsAt) - nowMs) : 0;
  if (!endsAt || remainingMs <= 0) return t("people.challenge.ended");
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const time = days > 0
    ? t("people.challenge.remainingDays", { d: days, h: hours })
    : hours > 0
      ? t("people.challenge.remainingHours", { h: hours, m: minutes })
      : t("people.challenge.remainingMinutes", { m: minutes });
  return t("people.challenge.timeLeft", { time });
}

function ChallengeCardView({
  message,
  myUid,
  senderLabel,
  onAccept,
  onDecline,
}: {
  message: PendingMessage;
  myUid: string;
  senderLabel?: string;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const t = useT();
  const incoming = message.card as unknown as DisplayChallengeCard | undefined;
  const [card, setCard] = useState<DisplayChallengeCard | null>(incoming || null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [celebrate, setCelebrate] = useState(false);
  const challengeId = card?.challengeId || card?.id || incoming?.challengeId || incoming?.id || "";

  useEffect(() => {
    if (incoming) setCard((current) => ({ ...(current || {} as DisplayChallengeCard), ...incoming }));
  }, [incoming]);

  useEffect(() => {
    if (!challengeId) return;
    let cancelled = false;
    let timer: number | null = null;
    const refresh = async () => {
      try {
        const challenge = await fetchChallenge(challengeId);
        if (cancelled) return;
        setCard((current) => ({ ...(current || {} as DisplayChallengeCard), kind: "challenge", challengeId, ...challenge }));
        if (!["pending", "active"].includes(challenge.status) && timer) {
          window.clearInterval(timer);
          timer = null;
        }
      } catch {
        // The embedded server-enriched card remains usable during a transient poll miss.
      }
    };
    void refresh();
    timer = window.setInterval(() => void refresh(), 15_000);
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [challengeId]);

  useEffect(() => {
    if (card?.status !== "active" || !card.endsAt) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [card?.endsAt, card?.status]);

  useEffect(() => {
    if (!card || card.status !== "completed" || card.winnerUid !== myUid || celebratedChallengeIds.has(card.id)) return;
    celebratedChallengeIds.add(card.id);
    setCelebrate(true);
    const timer = window.setTimeout(() => setCelebrate(false), 2_800);
    return () => window.clearTimeout(timer);
  }, [card, myUid]);

  if (!card) return null;
  const isMine = card.fromUid === myUid;
  const actionable = card.status === "pending" && card.toUid === myUid;
  const myDelta = isMine ? card.fromDeltaXp || 0 : card.toDeltaXp || 0;
  const rivalDelta = isMine ? card.toDeltaXp || 0 : card.fromDeltaXp || 0;
  const totalDelta = myDelta + rivalDelta;
  const myPercent = totalDelta > 0 ? (myDelta / totalDelta) * 100 : 50;
  const rivalPercent = 100 - myPercent;
  const statusLabel: Record<string, string> = {
    pending: t("people.challenge.pending"),
    active: t("people.challenge.active"),
    completed: t("people.challenge.completed"),
    declined: t("people.challenge.declined"),
    expired: t("people.challenge.expired"),
    cancelled: t("people.challenge.cancelled"),
  };
  const resultLabel = card.status === "completed"
    ? !card.winnerUid
      ? t("people.challenge.tie")
      : card.winnerUid === myUid ? t("people.challenge.winnerYou") : t("people.challenge.winnerRival")
    : "";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={playfulSpring}
      className={`relative max-w-[88%] rounded-[18px] p-3.5 ${isMine ? "ml-auto" : ""}`}
      style={{ background: "color-mix(in srgb, #8b5cf6 9%, var(--bg-soft))", border: "1px solid color-mix(in srgb, #8b5cf6 30%, var(--card-border))" }}
    >
      <AnimatePresence>
        {celebrate && (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: 10, scale: 0.85 }}
            animate={{ opacity: 1, y: -8, scale: 1 }}
            exit={{ opacity: 0, y: -18, scale: 0.94 }}
            transition={playfulSpring}
            className="absolute left-2 right-2 -top-10 z-10 rounded-[14px] px-3 py-2 flex items-center justify-center gap-2 text-[12px] font-bold text-center"
            style={{ background: "linear-gradient(135deg, #7c3aed, #ec4899)", color: "#fff", boxShadow: "0 12px 28px rgba(124,58,237,0.34)" }}
          >
            <Sparkles size={15} /> {t("people.challenge.celebration")}
          </motion.div>
        )}
      </AnimatePresence>
      {senderLabel && <div className="text-[11px] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>{senderLabel}</div>}
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em]" style={{ color: "#a78bfa" }}>
        <Swords size={14} />
        {t("people.challenge.cardTitle")}
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-[12px]">
        <span className="font-semibold">{t("people.challenge.days", { n: card.windowDays })}</span>
        <span style={{ color: "var(--text-dim)" }}>·</span>
        <span className="truncate" style={{ color: "var(--text-dim)" }}>{challengeCategoryLabel(card.categoryKey, t("people.challenge.allSources"))}</span>
      </div>

      {(card.status === "active" || card.status === "completed") && (
        <div className="mt-3">
          <div className="flex items-end justify-between gap-3 mb-1.5">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("people.challenge.you")}</div>
              <motion.div key={myDelta} initial={{ scale: 1.16 }} animate={{ scale: 1 }} className="text-[18px] font-bold tabular-nums">{myDelta} XP</motion.div>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("people.challenge.rival")}</div>
              <motion.div key={rivalDelta} initial={{ scale: 1.16 }} animate={{ scale: 1 }} className="text-[18px] font-bold tabular-nums">{rivalDelta} XP</motion.div>
            </div>
          </div>
          <div className="h-3 rounded-full overflow-hidden flex" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)" }}>
            <motion.div
              initial={{ width: "50%" }}
              animate={{ width: `${myPercent}%` }}
              transition={playfulSpring}
              style={{ background: "linear-gradient(90deg, #7c3aed, #a78bfa)" }}
            />
            <motion.div
              initial={{ width: "50%" }}
              animate={{ width: `${rivalPercent}%` }}
              transition={playfulSpring}
              style={{ background: "linear-gradient(90deg, #f59e0b, #fb7185)" }}
            />
          </div>
        </div>
      )}

      {card.status === "pending" ? (
        <div className="mt-3 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("people.challenge.startsOnAccept")}</div>
      ) : card.status === "active" ? (
        <div className="mt-2 text-[11.5px] font-semibold" style={{ color: "#a78bfa" }}>{challengeRemainingLabel(card.endsAt, nowMs, t)}</div>
      ) : resultLabel ? (
        <div className="mt-2 text-[12px] font-bold" style={{ color: card.winnerUid === myUid ? "#a78bfa" : "var(--text-dim)" }}>{resultLabel}</div>
      ) : null}

      {actionable ? (
        <div className="grid grid-cols-2 gap-2 mt-3">
          <Tap haptic="light" onClick={onDecline} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
            {t("people.challenge.decline")}
          </Tap>
          <Tap haptic="medium" onClick={onAccept} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "#7c3aed", color: "#fff" }}>
            {t("people.challenge.accept")}
          </Tap>
        </div>
      ) : card.status !== "active" && card.status !== "completed" ? (
        <div className="mt-3 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>
          <ProposalStatusDot status={card.status} />
          {statusLabel[card.status] || card.status}
        </div>
      ) : null}
    </motion.div>
  );
}

function findLocalEventByProposal(card: ProposalCardData, events: SchedEvent[]): SchedEvent | undefined {
  if (card.eventId) {
    const byId = events.find((event) => event.id === card.eventId && !event.cancelled);
    if (byId) return byId;
  }
  const title = safeEventTitleForDisplay(card.eventTitle, "");
  return events.find((event) =>
    !event.cancelled
    && event.date === card.current.date
    && event.start === card.current.start
    && event.end === card.current.end
    && !!event.allDay === !!card.current.allDay
    && !!event.reminder === !!card.current.reminder
    && (!title || event.title === title));
}

type ProposalPreviewData = Pick<ProposalCardData,
  "proposalId" | "kind" | "eventId" | "current" | "proposed" | "patch" | "base" | "previewEvent" | "newEvent" | "eventTitle"
>;

function proposalBeforeEvent(card: ProposalPreviewData, events: SchedEvent[]): SchedEvent | undefined {
  const local = findLocalEventByProposal(card as ProposalCardData, events);
  const preview = card.previewEvent || {};
  const base = Object.fromEntries(Object.entries(card.base || {}).map(([key, value]) => [key, value === null ? undefined : value])) as Partial<SchedEvent>;
  const title = safeEventTitleForDisplay(preview.title || card.eventTitle || local?.title, "Shared event");
  const category = (preview.category || local?.category || card.patch?.category || "other") as SchedEvent["category"];
  if (!card.current?.date || !card.current.start || !card.current.end) return undefined;
  return {
    ...(local || {}),
    ...preview,
    ...base,
    id: card.eventId || local?.id || `proposal_${card.proposalId}`,
    title,
    category,
    date: card.current.date,
    start: card.current.start,
    end: card.current.end,
    allDay: card.current.allDay === true,
    reminder: card.current.reminder === true,
  };
}

function proposalNoteForDisplay(value: unknown): string {
  const note = sanitizePlannerChatDisplayText(String(value || "")).trim();
  if (!note) return "";
  // Older planner cards sometimes persisted only the field heading as their
  // note. The detailed preview is authoritative; a bare heading adds no context.
  if (/^(tasks?|tags?|colou?r|name|title|status|category|location|notes?|reminder|pay|money)[.!:]?$/i.test(note)) return "";
  return note;
}

function buildProposalPreviewChangeSet(card: ProposalPreviewData, events: SchedEvent[], label: string): ChangeSet | null {
  if (card.kind === "create") {
    if (!card.newEvent?.title) return null;
    return buildPlannerProposalCreatePreviewChangeSet({
      events,
      label,
      idSeed: `proposal_${card.proposalId}`,
      action: {
        kind: "create",
        title: card.newEvent.title,
        category: card.newEvent.category,
        date: card.current.date,
        start: card.current.start,
        end: card.current.end,
        event: {
          ...card.newEvent,
          allDay: card.current.allDay,
          reminder: card.current.reminder,
        },
      },
    });
  }
  const target = proposalBeforeEvent(card, events);
  if (!target) return null;
  if (card.kind === "delete") {
    return buildPlannerPreviewChangeSet({
      events: [target],
      label,
      idSeed: `proposal_${card.proposalId}`,
      actions: [{
        kind: "delete",
        eventId: target.id,
        title: target.title,
        date: target.date,
        start: target.start,
        end: target.end,
      }],
    });
  }
  const patch = card.kind === "edit" && card.patch ? card.patch : {};
  return buildPlannerPreviewChangeSet({
    events: [target],
    label,
    idSeed: `proposal_${card.proposalId}`,
      actions: [{
        kind: "edit",
        eventId: target.id,
        event: {
          ...patch,
          date: typeof patch.date === "string" ? patch.date : card.proposed.date,
          start: typeof patch.start === "string" ? patch.start : card.proposed.start,
          end: typeof patch.end === "string" ? patch.end : card.proposed.end,
          allDay: typeof patch.allDay === "boolean" ? patch.allDay : card.proposed.allDay,
          reminder: typeof patch.reminder === "boolean" ? patch.reminder : card.proposed.reminder,
        },
        title: typeof patch.title === "string" ? patch.title : target.title,
      category: typeof patch.category === "string" ? patch.category : target.category,
      date: typeof patch.date === "string" ? patch.date : card.proposed.date,
      start: typeof patch.start === "string" ? patch.start : card.proposed.start,
      end: typeof patch.end === "string" ? patch.end : card.proposed.end,
    }],
  });
}

type DisplayProposalCard = ProposalCardData & {
  participantDecision?: "pending" | "accepted" | "declined";
  canFinalize?: boolean;
  acceptAction?: "accept" | "finalize";
};

function ProposalCardView({ message, myUid, senderLabel, onAccept, onDecline, onCancel }: { message: PendingMessage; myUid: string; senderLabel?: string; onAccept: () => void; onDecline: () => void; onCancel: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const card = message.card as unknown as DisplayProposalCard | undefined;
  if (!card) return null;
  const isMine = card.fromUid === myUid;
  const isPending = card.status === "pending";
  // The card's own creator (a DM sender, or a group's master) can only ever withdraw
  // their own request — "declining" it made no sense (it's not theirs to decline) and
  // silently did nothing. Everyone else gets the normal accept/decline pair below.
  const isOwnPending = isMine && isPending;
  const isActionable = !isMine && card.toUid === myUid && isPending;
  const proposalPreview = buildProposalPreviewChangeSet(card, events, safeT(t, "people.plannerChat.selfUpdate", "Calendar update"));
  const proposalNote = proposalNoteForDisplay(card.note);
  const eventTitle = safeEventTitleForDisplay(card.eventTitle, "");
  const newEventTitle = safeEventTitleForDisplay(card.newEvent?.title, t("people.plannerChat.selfCreate"));
  const statusLabel: Record<string, string> = {
    pending: t("people.chat.proposal.pending"),
    accepted: t("people.chat.proposal.accepted"),
    declined: t("people.chat.proposal.declined"),
    countered: t("people.chat.proposal.countered"),
    expired: t("people.chat.proposal.expired"),
    void: t("people.chat.proposal.void"),
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={playfulSpring}
      className={`max-w-[85%] rounded-[18px] p-3.5 ${isMine ? "ml-auto" : ""}`}
      style={{ background: "color-mix(in srgb, var(--accent) 7%, var(--bg-soft))", border: "1px solid color-mix(in srgb, var(--accent) 20%, var(--card-border))" }}
    >
      {senderLabel && <div className="text-[11px] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>{senderLabel}</div>}
      <div className="flex items-center gap-1.5">
        <FastiBadge />
      </div>
      <div className="flex items-center gap-1.5 mt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em]" style={{ color: "var(--accent-soft)" }}>
        <CalendarClock size={13} />
        {card.kind === "delete" ? t("people.chat.proposal.titleDelete") : card.kind === "create" ? t("people.chat.proposal.titleCreate") : card.kind === "edit" ? t("people.chat.proposal.titleEdit") : t("people.chat.proposal.title")}
      </div>
      {card.kind === "create" ? (
        <div className="mt-2 text-[13.5px] leading-snug">
          <div className="font-semibold">{newEventTitle}</div>
          <div style={{ color: "var(--text-dim)" }}>{proposalTimeLabel(card.current)}</div>
        </div>
      ) : card.kind === "delete" ? (
        <div className="mt-2 text-[13.5px] leading-snug">
          {eventTitle && <div className="font-semibold">{eventTitle}</div>}
          <div style={{ color: "var(--text-dim)", textDecoration: "line-through", opacity: 0.7 }}>{proposalTimeLabel(card.current)}</div>
        </div>
      ) : card.kind === "edit" ? (
        <div className="mt-2 text-[13.5px] leading-snug">
          {eventTitle && <div className="font-semibold">{eventTitle}</div>}
          <div style={{ color: "var(--text-dim)" }}>{proposalTimeLabel(card.current)}</div>
          {proposalTimeLabel(card.current) !== proposalTimeLabel(card.proposed) && (
            <div className="font-semibold mt-0.5">{proposalTimeLabel(card.proposed)}</div>
          )}
        </div>
      ) : (
        <div className="mt-2 text-[13.5px] leading-snug">
          {eventTitle && <div className="font-semibold">{eventTitle}</div>}
          <div style={{ color: "var(--text-dim)", textDecoration: "line-through", opacity: 0.7 }}>{proposalTimeLabel(card.current)}</div>
          <div className="font-semibold mt-0.5">{proposalTimeLabel(card.proposed)}</div>
        </div>
      )}
      {proposalPreview && <SchedulePreview changeSet={proposalPreview} />}
      {proposalNote && <div className="mt-2 text-[12.5px] italic" style={{ color: "var(--text-dim)" }}>"{proposalNote}"</div>}
      {!proposalPreview && card.kind === "edit" && (
        <div className="mt-2 rounded-lg px-2.5 py-2 text-[11.5px] leading-snug" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
          {safeT(t, "people.chat.proposal.legacyDetailsUnavailable", "Exact edit details are unavailable for this older request.")}
        </div>
      )}
      {isOwnPending ? (
        <div className={card.canFinalize ? "grid grid-cols-2 gap-2 mt-3" : "mt-3"}>
          <Tap haptic="light" onClick={onCancel} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
            {safeT(t, "people.chat.proposal.cancel", "Cancel request")}
          </Tap>
          {card.canFinalize && (
            <Tap haptic="medium" onClick={onAccept} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--accent-control)", color: "#fff" }}>
              Finalize
            </Tap>
          )}
        </div>
      ) : isActionable ? (
        <div className="grid grid-cols-2 gap-2 mt-3">
          <Tap haptic="light" onClick={onDecline} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
            {t("people.chat.proposal.decline")}
          </Tap>
          <Tap haptic="medium" onClick={onAccept} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--accent-control)", color: "#fff" }}>
            {card.acceptAction === "finalize" ? "Finalize" : t("people.chat.proposal.accept")}
          </Tap>
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: card.status === "accepted" ? "var(--accent-soft)" : "var(--text-dim)" }}>
          <ProposalStatusDot status={card.status} />
          {statusLabel[card.status] || card.status}
        </div>
      )}
    </motion.div>
  );
}

type PlannerCardProposal = {
  id: string;
  kind?: "reschedule" | "delete" | "create" | "edit";
  eventId: string;
  ownerUid?: string;
  ownerName?: string;
  current: { date: string; start: string; end: string; allDay?: boolean; reminder?: boolean };
  proposed: { date: string; start: string; end: string; allDay?: boolean; reminder?: boolean };
  patch?: Partial<SchedEvent>;
  base?: Partial<SchedEvent>;
  previewEvent?: Partial<SchedEvent>;
  newEvent?: Partial<SchedEvent> & { title: string; category: string };
  eventTitle?: string;
  status: string;
};

type PlannerCardSelfAction = PlannerEventAction & {
  status?: PlannerChatSelfActionStatus;
};

function safeT(t: (key: string, vars?: Record<string, string | number>) => string, key: string, fallback: string, vars?: Record<string, string | number>): string {
  const value = t(key, vars);
  return value === key ? fallback : value;
}

function safeSelfActionTitle(action: PlannerCardSelfAction, t: (key: string, vars?: Record<string, string | number>) => string): string {
  const title = String(action.title || "").trim();
  const eventId = String(action.eventId || "").trim();
  if (title && title !== eventId && safeEventTitleForDisplay(title, "") === title) return title;
  if (action.kind === "create") return safeT(t, "people.plannerChat.selfCreate", "New event");
  if (action.kind === "delete") return safeT(t, "people.plannerChat.selfDelete", "Removed event");
  if (action.kind === "edit") return safeT(t, "people.plannerChat.selfEdit", "Updated event");
  return safeT(t, "people.plannerChat.selfUpdate", "Calendar update");
}

function selfActionStatusForDisplay(action: PlannerCardSelfAction): PlannerChatSelfActionStatus {
  if (action.status === "pending" || action.status === "accepted" || action.status === "declined" || action.status === "reverted") return action.status;
  return "accepted"; // legacy planner cards were applied immediately
}

function PlannerCardView({
  message,
  myUid,
  senderLabel,
  localChangeSetId,
  onSelfActionAccept,
  onSelfActionDecline,
  onSelfActionRevert,
  onSelfActionRestore,
}: {
  message: PendingMessage;
  myUid: string;
  senderLabel?: string;
  localChangeSetId?: string;
  onSelfActionAccept: () => void;
  onSelfActionDecline: () => void;
  onSelfActionRevert: () => void;
  onSelfActionRestore: () => void;
}) {
  const t = useT();
  const events = useStore((s) => s.events);
  const changeSet = useStore((s) => (localChangeSetId ? s.history.find((set) => set.id === localChangeSetId) : undefined));
  const card = (message.card || {}) as { created?: number; skipped?: number; proposals?: PlannerCardProposal[]; selfActions?: PlannerCardSelfAction[] };
  const created = Number(card.created) || 0;
  const proposals = Array.isArray(card.proposals) ? card.proposals : [];
  const selfActions = Array.isArray(card.selfActions) ? card.selfActions : [];
  const selfActionRows = selfActions.map((action) => ({ action, title: safeSelfActionTitle(action, t), status: selfActionStatusForDisplay(action) }));
  const pendingSelfActions = selfActionRows.filter((row) => row.status === "pending");
  const acceptedSelfActions = selfActionRows.filter((row) => row.status === "accepted");
  const declinedSelfActions = selfActionRows.filter((row) => row.status === "declined");
  const revertedSelfActions = selfActionRows.filter((row) => row.status === "reverted");
  const bodyText = sanitizePlannerChatDisplayText(message.text);
  const total = proposals.length;
  const [expanded, setExpanded] = useState(total <= 1);
  const accepted = proposals.filter((p) => p.status === "accepted").length;
  const declined = proposals.filter((p) => p.status === "declined" || p.status === "void" || p.status === "expired").length;
  const showTally = total > 1;
  const showSelfPreview = message.senderUid === myUid && selfActions.length > 0;
  const pendingPreview = showSelfPreview && pendingSelfActions.length > 0
    ? buildPlannerPreviewChangeSet({
      events,
      actions: pendingSelfActions.map((row) => row.action),
      label: safeT(t, "people.plannerChat.selfUpdate", "Calendar update"),
      idSeed: `planner_${message.id}`,
    })
    : null;
  const previewChangeSet = changeSet || pendingPreview;
  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={playfulSpring}
      className="max-w-[88%] rounded-[18px] p-3.5"
      style={{ background: "color-mix(in srgb, var(--accent) 9%, var(--bg-soft))", border: "1px solid color-mix(in srgb, var(--accent) 24%, var(--card-border))" }}
    >
      {senderLabel && <div className="text-[11px] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>{senderLabel}</div>}
      <div className="flex items-center gap-1.5">
        <FastiBadge />
      </div>
      <div className="flex items-center gap-1.5 mt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em]" style={{ color: "var(--accent-soft)" }}>
        <CalendarCheck2 size={13} />
        {safeT(t, "people.plannerChat.cardTitle", "Schedule request")}
      </div>
      <div className="mt-1.5 text-[13.5px] leading-snug" style={{ whiteSpace: "pre-wrap" }}>{bodyText}</div>
      {created > 0 && (
        <div className="mt-2 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>{safeT(t, "people.plannerChat.proposalsSent", "Sent {n} proposal(s) to confirm", { n: created })}</div>
      )}
      {showTally && (
        <Tap
          haptic="selection"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 flex items-center gap-3 text-[12px] font-semibold w-full"
        >
          <span className="flex items-center gap-1" style={{ color: "#2fbf6f" }}>
            <ProposalStatusDot status="accepted" /> {accepted}/{total} {t("people.chat.proposal.accepted")}
          </span>
          {declined > 0 && (
            <span className="flex items-center gap-1" style={{ color: "#ff7b8a" }}>
              <ProposalStatusDot status="declined" /> {declined}/{total} {t("people.chat.proposal.declined")}
            </span>
          )}
          <span className="ml-auto text-[11px]" style={{ color: "var(--text-dim)" }}>
            {expanded ? "▲" : "▼"}
          </span>
        </Tap>
      )}
      {expanded && proposals.length > 0 && (
        <div className="mt-2.5 space-y-3">
          {proposals.map((p) => {
            const proposalPreview = buildProposalPreviewChangeSet({ ...p, proposalId: p.id }, events, safeT(t, "people.plannerChat.selfUpdate", "Calendar update"));
            return (
              <div key={p.id}>
                <div className="flex items-center gap-2 text-[12px]" style={{ color: "var(--text-dim)" }}>
                  <ProposalStatusDot status={p.status} />
                  {p.ownerName && <span className="font-semibold" style={{ color: "var(--text)" }}>{safePersonNameForDisplay(p.ownerName)}</span>}
                  <span>{p.status}</span>
                </div>
                {proposalPreview && <SchedulePreview changeSet={proposalPreview} />}
              </div>
            );
          })}
        </div>
      )}
      {previewChangeSet && (
        <SchedulePreview
          changeSet={previewChangeSet}
          onRewind={changeSet && !changeSet.undone && message.senderUid === myUid ? onSelfActionRevert : undefined}
          onRestore={changeSet?.undone && message.senderUid === myUid ? onSelfActionRestore : undefined}
        />
      )}
      {selfActionRows.length > 0 && (
        <div className="mt-2.5 pt-2.5 space-y-1.5" style={{ borderTop: "1px solid color-mix(in srgb, var(--accent) 20%, var(--card-border))" }}>
          <div className="text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--text-dim)" }}>
            {pendingSelfActions.length > 0
              ? safeT(t, "people.plannerChat.pendingForYou", "Review before applying")
              : acceptedSelfActions.length > 0
                ? safeT(t, "people.plannerChat.appliedToYours", "Applied to your calendar")
                : revertedSelfActions.length > 0
                  ? safeT(t, "preview.reverted", "Reverted")
                : safeT(t, "people.plannerChat.declinedForYours", "Declined")}
          </div>
          {selfActionRows.map(({ action: a, title, status }, i) => {
            const timeLabel = plannerActionTimeLabel(a);
            return (
              <div key={`${a.eventId || a.title || i}`} className="flex items-center gap-2 text-[12px]" style={{ color: "var(--text-dim)" }}>
                <ProposalStatusDot status={status} />
                <span style={{ opacity: 0.75 }}>{a.kind === "create" ? "+" : a.kind === "delete" ? "−" : "✎"}</span>
                <span className="font-semibold" style={{ color: "var(--text)" }}>{title}</span>
                {timeLabel && <span>{timeLabel}</span>}
              </div>
            );
          })}
          {declinedSelfActions.length > 0 && (
            <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>
              <ProposalStatusDot status="declined" />
              {safeT(t, "people.chat.proposal.declined", "Declined")}
            </div>
          )}
          {revertedSelfActions.length > 0 && (
            <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>
              <ProposalStatusDot status="reverted" />
              {safeT(t, "preview.reverted", "Reverted")}
            </div>
          )}
          {pendingSelfActions.length > 0 && message.senderUid === myUid && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <Tap haptic="light" onClick={onSelfActionDecline} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                {safeT(t, "people.chat.proposal.decline", "Decline")}
              </Tap>
              <Tap haptic="medium" onClick={onSelfActionAccept} className="py-2 rounded-[11px] text-[12.5px] font-semibold text-center" style={{ background: "var(--accent-control)", color: "#fff" }}>
                {safeT(t, "people.chat.proposal.accept", "Accept")}
              </Tap>
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}

function MenuRow({ icon: Icon, label, onClick, danger }: { icon: typeof Reply; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <Tap haptic="light" onClick={onClick} className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13.5px] font-semibold text-left" style={{ color: danger ? "#ff7b8a" : "var(--text)" }}>
      <Icon size={15} />
      {label}
    </Tap>
  );
}
