import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowUp, CalendarClock, Copy, Pencil, Reply, Sparkles, Trash2, UserRound, X } from "lucide-react";
import {
  CHAT_REACTION_EMOJI,
  chatDayKey,
  deleteChatMessage,
  editChatMessage,
  fetchChatMessages,
  fetchChatThreads,
  isWithinChatEditWindow,
  markChatRead,
  nextClientMsgId,
  reactToChatMessage,
  sendChatMessage,
  setActiveChatId,
} from "../lib/chat";
import { runChatPlanner } from "../lib/plannerChat";
import { auth } from "../lib/firebase";
import { haptics } from "../lib/haptics";
import { useStore } from "../lib/store";
import type { SocialChatMessage, SocialProfile } from "../lib/types";
import type { ProposalCard as ProposalCardData } from "../lib/proposals";
import { respondToProposal } from "../lib/proposals";
import { useT } from "../lib/useT";
import { spring, playfulSpring, Spinner, Tap } from "./ui";

const POLL_MS = 3000;

function initials(profile: SocialProfile): string {
  const source = profile.displayName || profile.handle || "F";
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

export default function ChatScreen({ profile, onClose }: { profile: SocialProfile; onClose: () => void }) {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const sharingConfig = useStore((s) => s.sharingConfig);
  const plannerChatAvailable = tier === "pro" && sharingConfig?.sharing.plannerChat === true;
  const [messages, setMessages] = useState<PendingMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [plannerMode, setPlannerMode] = useState(false);
  const [replyTo, setReplyTo] = useState<SocialChatMessage | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const pollRef = useRef<number | null>(null);
  // The signed-in Firebase uid — resolved directly from auth, never guessed
  // from thread membership (which doesn't exist until the first message).
  const myUidRef = useRef<string>(auth?.currentUser?.uid || "");
  const chatIdRef = useRef<string | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const lastTapRef = useRef<{ id: string; at: number } | null>(null);

  const load = async (initial = false) => {
    try {
      let id = chatIdRef.current;
      if (!id) {
        // No known thread yet — look it up rather than guess an id format.
        // A brand-new conversation legitimately has none yet; that's not an error.
        const threads = await fetchChatThreads();
        const existing = threads.find((th) => th.kind === "dm" && th.memberUids.includes(profile.uid));
        if (!existing) { if (initial) setLoading(false); return; }
        id = existing.chatId;
      }
      const res = await fetchChatMessages(id, {});
      chatIdRef.current = res.thread.chatId;
      setActiveChatId(res.thread.chatId);
      setMessages((prev) => {
        const fresh = [...res.messages].reverse();
        if (initial) return fresh;
        // merge: keep local optimistic/pending entries, let the server copy win on conflicts
        const merged = [...prev.filter((m) => m.pending), ...fresh];
        const byId = new Map<string, PendingMessage>();
        for (const m of merged) byId.set(m.id, m);
        return [...byId.values()].sort((a, b) => a.ts.localeCompare(b.ts));
      });
      if (res.thread.chatId) void markChatRead(res.thread.chatId).catch(() => {});
    } catch (err) {
      if (initial) setError(err instanceof Error ? err.message : t("people.chat.loadFailed"));
    } finally {
      if (initial) setLoading(false);
    }
  };

  useEffect(() => {
    void load(true);
    pollRef.current = window.setInterval(() => void load(false), POLL_MS);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
      setActiveChatId(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.uid]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length]);

  const runPlanner = async (text: string) => {
    const chatId = chatIdRef.current;
    if (!chatId) { setError(t("people.plannerChat.noThread")); return; }
    setInput("");
    setSending(true);
    haptics.impact("light");
    try {
      await runChatPlanner(chatId, text);
      await load(false);
      haptics.success();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("people.plannerChat.failed"));
      haptics.warning();
    } finally {
      setSending(false);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    if (editingId) {
      try {
        const updated = await editChatMessage(editingId, text);
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
      } catch (err) {
        setError(err instanceof Error ? err.message : t("people.chat.actionFailed"));
      }
      setEditingId(null);
      setInput("");
      return;
    }
    if (plannerMode) { await runPlanner(text); return; }
    const clientMsgId = nextClientMsgId();
    const optimistic: PendingMessage = {
      id: `pending:${clientMsgId}`,
      chatId: chatIdRef.current || "",
      senderUid: myUidRef.current || "me",
      type: "text",
      text,
      ts: new Date().toISOString(),
      pending: true,
      ...(replyTo ? { replyToId: replyTo.id, replyPreview: { senderUid: replyTo.senderUid, text: replyTo.text.slice(0, 120) } } : {}),
    };
    setMessages((prev) => [...prev, optimistic]);
    setInput("");
    const wasReplyTo = replyTo;
    setReplyTo(null);
    setSending(true);
    haptics.impact("light");
    try {
      const res = await sendChatMessage({ toUid: profile.uid, text, clientMsgId, ...(wasReplyTo ? { replyToId: wasReplyTo.id } : {}) });
      setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? (res.message ? { ...res.message } : { ...m, pending: false, failed: res.skipped }) : m)));
      if (res.message?.chatId) chatIdRef.current = res.message.chatId;
    } catch (err) {
      setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? { ...m, pending: false, failed: true } : m)));
      setError(err instanceof Error ? err.message : t("people.chat.actionFailed"));
      haptics.warning();
    } finally {
      setSending(false);
    }
  };

  const react = async (message: SocialChatMessage, emoji: string) => {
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
      setError(err instanceof Error ? err.message : t("people.chat.actionFailed"));
      haptics.warning();
    }
  };

  const respondProposal = async (message: PendingMessage, action: "accept" | "decline") => {
    const card = message.card as unknown as ProposalCardData | undefined;
    if (!card) return;
    setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, card: { ...m.card, status: action === "accept" ? "accepted" : "declined" } } : m)));
    haptics.impact("light");
    try {
      const res = await respondToProposal(card.proposalId, action);
      setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, card: { ...m.card, status: res.proposal.status } } : m)));
      haptics.success();
    } catch (err) {
      setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, card: { ...m.card, status: "pending" } } : m)));
      setError(err instanceof Error ? err.message : t("people.chat.actionFailed"));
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

  return (
    <motion.div
      initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={spring}
      className="fixed inset-0 z-50 flex flex-col" style={{ background: "var(--bg)" }}
    >
      <div className="flex items-center gap-3 px-4 pt-[calc(var(--safe-top)+8px)] pb-3" style={{ borderBottom: "1px solid var(--card-border)" }}>
        <Tap haptic="light" onClick={onClose} ariaLabel={t("common.back")} className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}>
          <ArrowLeft size={18} />
        </Tap>
        <div className="w-9 h-9 rounded-2xl flex items-center justify-center text-white font-black shrink-0" style={{ background: "var(--grad)" }}>
          {profile ? initials(profile) : <UserRound size={16} />}
        </div>
        <div className="min-w-0">
          <div className="text-[15px] font-bold truncate">{profile.displayName || profile.handle}</div>
          {profile.handle && <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>@{profile.handle}</div>}
        </div>
      </div>

      <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-1" onClick={() => setMenuFor(null)}>
        {loading ? (
          <div className="h-full flex items-center justify-center"><Spinner /></div>
        ) : timeline.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <div className="text-[14px] font-bold">{t("people.chat.emptyTitle")}</div>
            <div className="text-[12.5px] mt-1" style={{ color: "var(--text-dim)" }}>{t("people.chat.emptyBody", { name: profile.displayName || profile.handle || "" })}</div>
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
                <span className="text-[11px] font-bold uppercase tracking-wide px-2.5 py-1 rounded-full" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{dayLabel(day)}</span>
              </div>
            );
            if (item.kind === "planner") {
              return (
                <div key={item.message.id}>
                  {dayHeader}
                  <PlannerCardView message={item.message} />
                </div>
              );
            }
            if (item.kind === "proposal") {
              return (
                <div key={item.message.id}>
                  {dayHeader}
                  <ProposalCardView message={item.message} myUid={myUidRef.current} onAccept={() => void respondProposal(item.message, "accept")} onDecline={() => void respondProposal(item.message, "decline")} />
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
                      myUid={myUidRef.current}
                      menuOpen={menuFor === m.id}
                      onTap={() => handleDoubleTap(m)}
                      onPressStart={() => startLongPress(m)}
                      onPressEnd={cancelLongPress}
                      onReact={(emoji) => react(m, emoji)}
                      onReply={() => { setMenuFor(null); setReplyTo(m); haptics.selection(); }}
                      onCopy={() => { setMenuFor(null); navigator.clipboard?.writeText(m.text).catch(() => {}); haptics.success(); }}
                      onEdit={() => { setMenuFor(null); setEditingId(m.id); setInput(m.text); }}
                      onDeleteMe={() => deleteMessage(m, "me")}
                      onDeleteEveryone={() => deleteMessage(m, "everyone")}
                      onCloseMenu={() => setMenuFor(null)}
                    />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {error && (
        <div className="px-4 pb-1 text-[12px] font-semibold text-center" style={{ color: "#ff8f9b" }} onAnimationEnd={() => window.setTimeout(() => setError(""), 3000)}>
          {error}
        </div>
      )}

      <div className="px-3 pb-[calc(var(--safe-bottom)+10px)] pt-2 shrink-0">
        {replyTo && (
          <div className="flex items-center gap-2 rounded-2xl px-3 py-2 mb-2" style={{ background: "var(--fill)" }}>
            <Reply size={14} style={{ color: "var(--text-dim)" }} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[12.5px] truncate" style={{ color: "var(--text-dim)" }}>{replyTo.text}</div>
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
            <Sparkles size={14} style={{ color: "var(--accent-soft)" }} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[12px] leading-snug" style={{ color: "var(--accent-soft)" }}>{t("people.plannerChat.hint")}</div>
            <Tap haptic="light" onClick={() => setPlannerMode(false)} className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"><X size={13} /></Tap>
          </div>
        )}
        <div className="glass rounded-[24px] flex items-end gap-2 p-2 pl-2">
          {plannerChatAvailable && !editingId && (
            <Tap haptic="selection" onClick={() => { setPlannerMode((v) => !v); haptics.selection(); }} ariaLabel={t("people.plannerChat.toggle")}
              className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
              style={{ background: plannerMode ? "var(--grad)" : "var(--fill-2)" }}>
              <Sparkles size={17} color={plannerMode ? "#fff" : "var(--accent-soft)"} />
            </Tap>
          )}
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
            placeholder={plannerMode ? t("people.plannerChat.placeholder") : t("people.chat.placeholder")}
            rows={1}
            maxLength={4000}
            className="flex-1 min-w-0 bg-transparent outline-none resize-none text-[15px] py-2 max-h-28 pl-1"
            style={{ color: "var(--text)" }}
          />
          <Tap haptic="medium" disabled={!input.trim() || sending} onClick={() => void send()}
            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
            style={{ background: input.trim() && !sending ? "var(--grad)" : "var(--fill-2)" }}>
            {sending ? <Spinner size={16} /> : plannerMode ? <Sparkles size={17} color="#fff" /> : <ArrowUp size={18} color="#fff" />}
          </Tap>
        </div>
      </div>
    </motion.div>
  );
}

function ChatBubble({
  message, isMine, isLast, myUid, menuOpen, onTap, onPressStart, onPressEnd, onReact, onReply, onCopy, onEdit, onDeleteMe, onDeleteEveryone, onCloseMenu,
}: {
  message: PendingMessage;
  isMine: boolean;
  isLast: boolean;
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
  onCloseMenu: () => void;
}) {
  const t = useT();
  const deleted = !!message.deletedAt;
  const reactions = message.reactions || {};
  const reactionEntries = Object.entries(reactions);
  const canEditDelete = isMine && !deleted && isWithinChatEditWindow(message.ts);

  return (
    <div className="relative max-w-[85%]" style={{ opacity: message.pending ? 0.65 : 1 }}>
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={playfulSpring}
        onClick={(e) => { e.stopPropagation(); onTap(); }}
        onPointerDown={(e) => { e.stopPropagation(); onPressStart(); }}
        onPointerUp={(e) => { e.stopPropagation(); onPressEnd(); }}
        onPointerLeave={onPressEnd}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        className="rounded-3xl px-4 py-2.5 text-[14.5px] leading-relaxed select-none"
        style={isMine
          ? { background: "var(--grad)", color: "#fff", borderBottomRightRadius: isLast ? 8 : 22 }
          : { background: "var(--card)", border: "1px solid var(--card-border)", borderBottomLeftRadius: isLast ? 8 : 22 }}
      >
        {message.replyPreview && (
          <div className="text-[12px] mb-1 px-2 py-1 rounded-lg truncate" style={{ background: isMine ? "rgba(255,255,255,0.16)" : "var(--fill-2)", color: isMine ? "rgba(255,255,255,0.85)" : "var(--text-dim)" }}>
            {message.replyPreview.text}
          </div>
        )}
        {deleted ? (
          <span className="italic" style={{ opacity: 0.7 }}>{t("people.chat.deleted")}</span>
        ) : (
          <span style={{ whiteSpace: "pre-wrap" }}>{message.text}</span>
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

      <AnimatePresence>
        {menuOpen && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-40" onClick={onCloseMenu} />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }} transition={playfulSpring}
              className={`absolute z-50 top-full mt-1 ${isMine ? "right-0" : "left-0"} rounded-2xl p-1.5 flex flex-col gap-0.5`}
              style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 10px 30px -8px rgba(0,0,0,0.5)", minWidth: 180 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex gap-1 px-1 py-1">
                {CHAT_REACTION_EMOJI.map((emoji) => (
                  <Tap key={emoji} haptic="selection" onClick={() => { onReact(emoji); onCloseMenu(); }} className="w-8 h-8 rounded-full flex items-center justify-center text-[16px]" style={{ background: "var(--fill)" }}>
                    {emoji}
                  </Tap>
                ))}
              </div>
              <MenuRow icon={Reply} label={t("people.chat.reply")} onClick={onReply} />
              <MenuRow icon={Copy} label={t("common.copy")} onClick={onCopy} />
              {canEditDelete && <MenuRow icon={Pencil} label={t("common.edit")} onClick={onEdit} />}
              {isMine && !deleted && <MenuRow icon={Trash2} label={t("people.chat.deleteMe")} onClick={onDeleteMe} danger />}
              {canEditDelete && <MenuRow icon={Trash2} label={t("people.chat.deleteEveryone")} onClick={onDeleteEveryone} danger />}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

function proposalTimeLabel(time: { date: string; start: string; end: string }): string {
  const d = new Date(`${time.date}T12:00:00`);
  const dateLabel = Number.isFinite(d.getTime()) ? d.toLocaleDateString([], { month: "short", day: "numeric" }) : time.date;
  return `${dateLabel}, ${time.start}–${time.end}`;
}

function ProposalCardView({ message, myUid, onAccept, onDecline }: { message: PendingMessage; myUid: string; onAccept: () => void; onDecline: () => void }) {
  const t = useT();
  const card = message.card as unknown as ProposalCardData | undefined;
  if (!card) return null;
  const isMine = card.fromUid === myUid;
  const isActionable = !isMine && card.status === "pending";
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
      className={`max-w-[85%] rounded-3xl p-3.5 ${isMine ? "ml-auto" : ""}`}
      style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}>
        <CalendarClock size={13} />
        {t("people.chat.proposal.title")}
      </div>
      <div className="mt-2 text-[13.5px] leading-snug">
        <div style={{ color: "var(--text-dim)", textDecoration: "line-through", opacity: 0.7 }}>{proposalTimeLabel(card.current)}</div>
        <div className="font-bold mt-0.5">{proposalTimeLabel(card.proposed)}</div>
      </div>
      {card.note && <div className="mt-2 text-[12.5px] italic" style={{ color: "var(--text-dim)" }}>"{card.note}"</div>}
      {isActionable ? (
        <div className="grid grid-cols-2 gap-2 mt-3">
          <Tap haptic="light" onClick={onDecline} className="py-2 rounded-2xl text-[12.5px] font-bold text-center" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
            {t("people.chat.proposal.decline")}
          </Tap>
          <Tap haptic="medium" onClick={onAccept} className="py-2 rounded-2xl text-[12.5px] font-bold text-center" style={{ background: "var(--grad)", color: "#fff" }}>
            {t("people.chat.proposal.accept")}
          </Tap>
        </div>
      ) : (
        <div className="mt-3 text-[12px] font-bold" style={{ color: card.status === "accepted" ? "var(--accent-soft)" : "var(--text-dim)" }}>
          {statusLabel[card.status] || card.status}
        </div>
      )}
    </motion.div>
  );
}

function PlannerCardView({ message }: { message: PendingMessage }) {
  const t = useT();
  const card = (message.card || {}) as { created?: number; skipped?: number };
  const created = Number(card.created) || 0;
  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={playfulSpring}
      className="max-w-[88%] rounded-3xl p-3.5"
      style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 30%, var(--card-border))" }}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}>
        <Sparkles size={13} />
        {t("people.plannerChat.cardTitle")}
      </div>
      <div className="mt-1.5 text-[13.5px] leading-snug" style={{ whiteSpace: "pre-wrap" }}>{message.text}</div>
      {created > 0 && (
        <div className="mt-2 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("people.plannerChat.proposalsSent", { n: created })}</div>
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
