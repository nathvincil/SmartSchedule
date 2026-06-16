import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, GraduationCap, Mic, MessageCircle, Paperclip, SquarePen, UploadCloud, Volume2, X } from "lucide-react";
import { useStore } from "../lib/store";
import { computeWeek } from "../lib/diagnostics";
import { askAssistant, generateGamePlan, isQuotaError, plannerEventSummary, plannerSyncContext, transcribePlannerAudio } from "../lib/ai";
import { speak, cancelSpeech, speechSupported } from "../lib/speech";
import type { ChatMessage, EventChange } from "../lib/types";
import type { BackgroundImportInput } from "../lib/importJob";
import { Tap, Spinner, spring } from "../components/ui";
import Paywall from "../components/Paywall";
import SchedulePreview from "../components/SchedulePreview";
import UpsellCard from "../components/UpsellCard";
import { haptics } from "../lib/haptics";
import { todayISO } from "../lib/date";
import { TIERS } from "../lib/tiers";
import { useT } from "../lib/useT";
import { summarizeMoney } from "../lib/finance";
import { upcomingPaydays, debtSummary, affordability, moneyHealth, classifyRecurring, canAfford, financialSnapshot } from "../lib/pay";

const SUGGESTION_KEYS = ["assist.s1", "assist.s2", "assist.s3", "assist.s4", "assist.gameplan"];
const GAMEPLAN_RE = /\b(game ?plan|study plan|plan de estudio|plan d'?[ée]tude|lernplan|plano de estudo|cram|revisi|réviser)\b/i;
type PlannerImportPayload = ({ source: "file"; file: File } | { source: "text"; text: string }) & Omit<BackgroundImportInput, "source">;

export default function AssistantScreen({
  keyboardOpen = false,
  onStartImport,
}: {
  keyboardOpen?: boolean;
  onStartImport?: (input: PlannerImportPayload) => void | Promise<void | string>;
}) {
  const t = useT();
  const events = useStore((s) => s.events);
  const expenses = useStore((s) => s.expenses);
  const debts = useStore((s) => s.debts);
  const goals = useStore((s) => s.goals);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const tier = useStore((s) => s.tier);
  const language = useStore((s) => s.language);
  const syllabi = useStore((s) => s.syllabi);
  const calendarSync = useStore((s) => s.calendarSync);
  const bumpAiAsks = useStore((s) => s.bumpAiAsks);
  const freshUsage = useStore((s) => s.freshUsage);
  const applyChanges = useStore((s) => s.applyChanges);
  const undoChangeSet = useStore((s) => s.undoChangeSet);
  const messages = useStore((s) => s.chatMessages);
  const addChatMessages = useStore((s) => s.addChatMessages);
  const updateChatMessage = useStore((s) => s.updateChatMessage);
  const clearChat = useStore((s) => s.clearChat);
  const importJobs = useStore((s) => s.importJobs);
  const metrics = useMemo(() => computeWeek(events, goals, investmentProfile), [events, goals, investmentProfile]);
  const moneySummary = useMemo(() => summarizeMoney(metrics.estPay, expenses, investmentProfile, events, goals.wage), [events, expenses, goals.wage, investmentProfile, metrics.estPay]);
  const financial = useMemo(() => {
    const dsum = debtSummary(debts);
    const aff = affordability(moneySummary, dsum.monthlyToward);
    const health = moneyHealth(moneySummary, dsum, aff);
    const paydays = investmentProfile.paySchedule?.enabled ? upcomingPaydays(investmentProfile.paySchedule, events, goals.wage, investmentProfile, 4) : [];
    const recurring = expenses
      .filter((e) => e.flow !== "income" && (e.recurring && e.recurring !== "none" || classifyRecurring(e.title)))
      .slice(0, 12)
      .map((e) => {
        const ins = classifyRecurring(e.title);
        const cadence = (e.recurring && e.recurring !== "none" ? (e.recurring === "daily" ? "daily" : e.recurring === "monthly" ? "monthly" : "weekly") : ins?.cadence || "monthly") as "daily" | "weekly" | "monthly";
        return { title: e.title, amount: e.amount, cadence, type: ins?.type ?? null, verdict: canAfford(e.amount, cadence, aff) };
      });
    return financialSnapshot(moneySummary, dsum, aff, paydays, recurring, health, investmentProfile);
  }, [debts, moneySummary, investmentProfile, events, goals.wage, expenses]);
  const limits = TIERS[tier].limits;
  const aiLimit = limits.aiAsksPerMonth;

  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [paywall, setPaywall] = useState<null | "plus" | "pro">(null);
  const [localImportActive, setLocalImportActive] = useState(false);
  const [liveImportMods, setLiveImportMods] = useState(0);
  const [recording, setRecording] = useState(false);
  // Hands-free voice conversation: the planner speaks its replies aloud and re-opens the mic
  // after each turn, so you talk back and forth instead of typing. `voiceModeRef` mirrors the
  // state for use inside async callbacks (speech end, recorder stop).
  const [voiceMode, setVoiceMode] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const voiceModeRef = useRef(false);
  voiceModeRef.current = voiceMode;
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  // remember last game plan so "cram in 3 days" etc. refines it
  const lastPlan = useRef<{ courseName?: string; midtermDate?: string; sessions: any[]; csId?: string } | null>(null);
  // a request blocked by tier — auto-fulfilled once the user upgrades
  const pendingRetry = useRef<{ msg: string; kind: "gameplan" | "edit" } | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  // Never let the planner keep talking after the user leaves the planner.
  useEffect(() => () => { cancelSpeech(); }, []);

  const activePlannerImports = useMemo(
    () => importJobs.filter((job) => job.status === "uploading" && /^Planner/i.test(job.label)),
    [importJobs]
  );
  const plannerImportActive = localImportActive || activePlannerImports.length > 0;

  useEffect(() => {
    if (activePlannerImports.length === 0) setLocalImportActive(false);
    if (activePlannerImports.length === 0) setLiveImportMods(0);
  }, [activePlannerImports.length]);

  const setMsg = (id: string, patch: Partial<ChatMessage>) => updateChatMessage(id, patch);

  /** Settled turns to give the model conversational memory (excludes the in-flight turn). */
  const recentHistory = () =>
    useStore.getState().chatMessages
      .filter((m) => !m.pending && m.text.trim())
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

  const computeIntent = (msg: string) => {
    const REFINE_RE = /(cram|day|jour|d[ií]a|tag|weekend|week-end|finde|fin de semana|hour|heure|hora|stunde|monday|tuesday|wednesday|thursday|friday|saturday|sunday|lundi|mardi|lunes|montag|segunda|topic|sujet|tema|thema|more time|less time|instead|spread|move|earlier|later)/i;
    const isPlanIntent = GAMEPLAN_RE.test(msg) || (!!lastPlan.current && REFINE_RE.test(msg));
    return { isGamePlan: isPlanIntent, isRefine: isPlanIntent && !!lastPlan.current };
  };

  const queuePlannerImport = (payload: PlannerImportPayload, userText: string) => {
    if (!onStartImport) return;
    setLocalImportActive(true);
    setLiveImportMods(0);
    addChatMessages([
      { id: rid(), role: "user", text: userText },
      {
        id: rid(),
        role: "assistant",
        text: "I’m importing this in the background. It can take a little while; you can keep chatting, leave the planner, or navigate the app, and I’ll notify you when it’s ready. While it uploads, I can handle up to 2 live modification requests.",
      },
    ]);
    void Promise.resolve(onStartImport(payload)).catch(() => {
      setLocalImportActive(false);
      addChatMessages([{ id: rid(), role: "assistant", text: "I couldn’t start that import. Try again with a smaller file or a clearer schedule text." }]);
      haptics.error();
    });
    haptics.success();
  };

  const startTextImport = () => {
    const text = input.trim();
    if (!text || !onStartImport) return;
    queuePlannerImport({
      source: "text",
      text,
      label: "Planner text import",
      category: "other",
      recurrence: "none",
      kind: "schedule",
      variation: "a",
    }, text.length > 120 ? `${text.slice(0, 120)}...` : text);
    setInput("");
  };

  const startFileImports = (files: FileList | File[]) => {
    if (!onStartImport) return;
    Array.from(files).forEach((file) => {
      const isAudio = file.type.startsWith("audio/");
      queuePlannerImport({
        source: "file",
        file,
        label: `Planner ${isAudio ? "voice" : "file"} import · ${file.name}`,
        category: "other",
        recurrence: "none",
        kind: "schedule",
        variation: "a",
      }, isAudio ? `Voice schedule import: ${file.name}` : `Schedule import: ${file.name}`);
    });
  };

  // Voice CONVERSATION: the mic transcribes what you say into a chat message, the planner
  // replies (and speaks the reply aloud), then re-opens the mic — a back-and-forth, not a
  // one-shot "voice schedule import". (Importing a schedule from audio still works via the
  // attach button.)
  const handleVoiceMessage = async (file: File) => {
    if (busy || transcribingAudio) { haptics.warning(); return; }
    if (aiLimit >= 0 && freshUsage().aiAsks + 2 > aiLimit) { haptics.warning(); setPaywall(tier === "free" ? "plus" : "pro"); return; }
    setTranscribingAudio(true);
    try {
      const transcript = await transcribePlannerAudio(file, todayISO());
      bumpAiAsks();
      if (!transcript) {
        addChatMessages([{ id: rid(), role: "assistant", text: "I couldn't hear that clearly. Try again a bit closer to the mic." }]);
        haptics.warning();
        return;
      }
      await send(transcript, { spoken: voiceModeRef.current });
    } catch (err) {
      if (isQuotaError(err, "planner")) setPaywall(tier === "free" ? "plus" : "pro");
      else addChatMessages([{ id: rid(), role: "assistant", text: "I couldn't transcribe that. Try again, or type it in." }]);
      haptics.warning();
    } finally {
      setTranscribingAudio(false);
    }
  };

  // Leave the hands-free conversation entirely: stop speaking, stop recording, clear the flag.
  const endVoiceMode = () => {
    setVoiceMode(false);
    voiceModeRef.current = false;
    cancelSpeech();
    setSpeaking(false);
    if (recording) { try { recorderRef.current?.stop(); } catch { setRecording(false); } }
    haptics.selection();
  };

  const toggleRecording = async () => {
    if (recording) { try { recorderRef.current?.stop(); } catch { setRecording(false); } return; }
    if (speaking) { cancelSpeech(); setSpeaking(false); void beginRecording(); return; } // barge-in
    await beginRecording();
  };

  const beginRecording = async () => {
    if (recording || busy || transcribingAudio) { haptics.warning(); return; }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      addChatMessages([{ id: rid(), role: "assistant", text: "Voice isn’t available here — type to me, or attach an audio file to import a schedule." }]);
      haptics.warning();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data.size > 0) recordChunksRef.current.push(event.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        if (!recordChunksRef.current.length) return;
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const file = new File([blob], `planner-voice-${Date.now()}.webm`, { type: blob.type || "audio/webm" });
        void handleVoiceMessage(file);
      };
      recorder.start();
      setRecording(true);
      setVoiceMode(true);
      voiceModeRef.current = true;
      haptics.impact("medium");
    } catch {
      setRecording(false);
      addChatMessages([{ id: rid(), role: "assistant", text: "I couldn’t access the microphone. You can still type, or attach a voice memo to import a schedule." }]);
      haptics.warning();
    }
  };

  const send = async (text?: string, opts?: { spoken?: boolean }) => {
    const msg = (text ?? input).trim();
    if (!msg || busy) return;
    const { isGamePlan } = computeIntent(msg);
    if (plannerImportActive && wantsEdit(msg)) {
      if (liveImportMods >= 2) {
        addChatMessages([
          { id: rid(), role: "user", text: msg },
          { id: rid(), role: "assistant", text: "I’ve got the background import running. To avoid overloading it, wait for the import to finish before sending more live schedule modifications." },
        ]);
        setInput("");
        haptics.warning();
        return;
      }
      setLiveImportMods((n) => n + 1);
    }

    // ── Tiered gating: tell them it's a Plus/Pro feature (no planner ask consumed)
    const deniedGamePlan = isGamePlan && !limits.gamePlan;
    const deniedEdit = !isGamePlan && wantsEdit(msg) && !limits.aiEdits;
    if (deniedGamePlan || deniedEdit) {
      const need: "plus" | "pro" = deniedGamePlan ? "pro" : "plus";
      pendingRetry.current = { msg, kind: deniedGamePlan ? "gameplan" : "edit" };
      haptics.warning();
      addChatMessages([
        { id: rid(), role: "user", text: msg },
        {
          id: rid(), role: "assistant",
          text: deniedGamePlan ? t("assist.denyPro") : t("assist.denyPlus"),
          upsell: need,
          upsellAbility: deniedGamePlan ? "assist.ability.gamePlan" : "assist.ability.aiEdits",
        },
      ]);
      setInput("");
      return;
    }

    if (aiLimit >= 0 && freshUsage().aiAsks >= aiLimit) { haptics.warning(); setPaywall(tier === "free" ? "plus" : "pro"); return; }

    haptics.impact("medium");
    // snapshot prior turns for the model BEFORE appending this exchange
    const history = recentHistory();
    const pending: ChatMessage = { id: rid(), role: "assistant", text: "", pending: true };
    addChatMessages([{ id: rid(), role: "user", text: msg }, pending]);
    setInput("");
    setBusy(true);
    await runRequest(msg, pending.id, history);
    if (opts?.spoken) await speakReplyAndContinue(pending.id);
  };

  /** Speak the planner's reply aloud, then — if still in voice mode — re-open the mic so the
   *  conversation keeps flowing hands-free. TTS is on-device (free); each new listen still
   *  needs the user to actually talk + stop, so it can't loop on its own. */
  const speakReplyAndContinue = async (pendingId: string) => {
    if (!voiceModeRef.current || !speechSupported()) return;
    const reply = useStore.getState().chatMessages.find((m) => m.id === pendingId)?.text?.trim();
    if (!reply) return;
    setSpeaking(true);
    try { await speak(reply, language); } finally { setSpeaking(false); }
    if (voiceModeRef.current && !busy && !recording && !transcribingAudio && document.visibilityState === "visible") {
      void beginRecording();
    }
  };

  /** Runs the planner work (gating already passed) and fills in the pending message. */
  const runRequest = async (msg: string, pendingId: string, history: { role: string; text: string }[]) => {
    const { isGamePlan, isRefine } = computeIntent(msg);
    try {
      if (isGamePlan) {
        const syl = matchSyllabus(msg, syllabi);
        const res = await generateGamePlan({
          request: msg, syllabus: syl, courseName: lastPlan.current?.courseName, midtermDate: lastPlan.current?.midtermDate,
          priorSessions: lastPlan.current?.sessions, events, goals, calendarSync, today: todayISO(), lang: language,
        });
        bumpAiAsks();
        if (isRefine && lastPlan.current?.csId) undoChangeSet(lastPlan.current.csId);
        let csId: string | undefined;
        if (res.changes.length > 0) {
          const cs = applyChanges(res.changes, t("assist.planLabel"));
          csId = cs.id;
          setMsg(pendingId, { pending: false, text: res.reply, changeSetId: cs.id });
        } else {
          setMsg(pendingId, { pending: false, text: res.reply });
        }
        lastPlan.current = {
          courseName: res.courseName || lastPlan.current?.courseName,
          midtermDate: res.midtermDate || lastPlan.current?.midtermDate,
          sessions: res.changes.filter((c) => c.type === "add").map((c: any) => c.event),
          csId,
        };
      } else {
        const context = {
          today: todayISO(),
          goals,
          metrics,
          moneySummary,
          financial,
          payProfile: investmentProfile,
          events: events.slice(0, 80).map(plannerEventSummary),
          expenses: expenses.slice(0, 80),
          ...plannerSyncContext(events, calendarSync),
        };
        const res = await askAssistant(msg, context, history, language, limits.aiEdits);
        bumpAiAsks();
        finishWithChanges(pendingId, res.reply, res.changes, t("assist.changeLabel"));
      }
      haptics.success();
    } catch (err) {
      if (isQuotaError(err, "planner")) {
        haptics.warning();
        setPaywall(tier === "free" ? "plus" : "pro");
        setMsg(pendingId, { pending: false, text: t("limit.aiBody", { n: aiLimit, tier: TIERS[tier].name }) });
      } else {
        haptics.error();
        setMsg(pendingId, { pending: false, text: t("assist.error") });
      }
    } finally {
      setBusy(false);
    }
  };

  // ── Seamless: after an upgrade, auto-fulfill the request that was blocked.
  useEffect(() => {
    const pr = pendingRetry.current;
    if (!pr) return;
    const ok = pr.kind === "gameplan" ? limits.gamePlan : limits.aiEdits;
    if (!ok) return;
    pendingRetry.current = null;
    if (aiLimit >= 0 && freshUsage().aiAsks >= aiLimit) {
      setPaywall(tier === "free" ? "plus" : "pro");
      return;
    }
    const history = recentHistory();
    const pending: ChatMessage = { id: rid(), role: "assistant", text: "", pending: true };
    addChatMessages([{ id: rid(), role: "assistant", text: t("upsell.unlocked", { tier: TIERS[tier].name }) }, pending]);
    setBusy(true);
    haptics.success();
    runRequest(pr.msg, pending.id, history);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tier]);

  const finishWithChanges = (msgId: string, reply: string, changes: EventChange[], label: string) => {
    if (changes.length > 0) {
      const cs = applyChanges(changes, label);
      setMsg(msgId, { pending: false, text: reply, changeSetId: cs.id });
    } else {
      setMsg(msgId, { pending: false, text: reply });
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-10 flex flex-col"
      style={{ paddingTop: "calc(var(--safe-top) + 10px)" }}
    >
      <div className="px-5 flex items-center gap-2 mb-3 shrink-0">
        <div className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: "var(--grad)" }}>
          <MessageCircle size={18} color="#fff" />
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="text-[20px] font-bold leading-none">{t("assist.title")}</h1>
          <span className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("assist.subtitle")}</span>
        </div>
        {messages.length > 0 && (
          <Tap haptic="light" onClick={() => { clearChat(); lastPlan.current = null; haptics.selection(); }}
            className="w-9 h-9 rounded-full glass flex items-center justify-center shrink-0" aria-label={t("assist.newChat")}>
            <SquarePen size={16} color="var(--accent-soft)" />
          </Tap>
        )}
      </div>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-4">
        {messages.length === 0 ? (
          <div className="pt-6">
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={spring} className="text-center mb-6">
              <div className="w-14 h-14 rounded-3xl mx-auto mb-3 flex items-center justify-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                <GraduationCap size={25} color="var(--accent-soft)" />
              </div>
              <p className="text-[15px] font-semibold">{t("assist.askAnything")}</p>
              <p className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>{t("assist.askSub")}</p>
            </motion.div>
            <div className="space-y-2">
              {SUGGESTION_KEYS.map((key, i) => (
                <motion.div key={key} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.05 }}>
                  <Tap haptic="light" onClick={() => send(t(key))} className="w-full text-left glass rounded-2xl px-4 py-3 text-[14px] flex items-center gap-2">
                    {key === "assist.gameplan" && <GraduationCap size={15} color="var(--accent-soft)" />}
                    {t(key)}
                  </Tap>
                </motion.div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-2">
            {messages.map((m) => (
              <Bubble key={m.id} m={m} onRewind={(id) => undoChangeSet(id)} onUpgrade={(tt) => setPaywall(tt)} />
            ))}
          </div>
        )}
      </div>

      <div
        className="px-4 pt-2 shrink-0"
        style={{ paddingBottom: keyboardOpen ? "calc(var(--safe-bottom) + 10px)" : "calc(var(--safe-bottom) + 100px)" }}
      >
        {voiceMode && (
          <div className="flex items-center justify-center gap-2 mb-2 text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>
            <motion.span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--accent-soft)" }}
              animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1.2, repeat: Infinity }} />
            {recording ? t("assist.voiceListening") : transcribingAudio ? t("assist.voiceThinking") : speaking ? t("assist.voiceSpeaking") : t("assist.voiceTapToTalk")}
          </div>
        )}
        <div className="glass rounded-[24px] flex items-end gap-2 p-2 pl-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,application/pdf,text/*,.txt,.csv,.ics,audio/*"
            className="hidden"
            onChange={(e) => {
              if (e.currentTarget.files?.length) startFileImports(e.currentTarget.files);
              e.currentTarget.value = "";
            }}
          />
          <Tap
            haptic="light"
            disabled={!onStartImport}
            onClick={() => fileInputRef.current?.click()}
            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "var(--fill)", color: "var(--text-dim)" }}
            ariaLabel="Attach schedule file"
          >
            <Paperclip size={16} />
          </Tap>
          <Tap
            haptic="light"
            disabled={!onStartImport || !input.trim()}
            onClick={startTextImport}
            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
            style={{ background: input.trim() && onStartImport ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--fill)", color: input.trim() && onStartImport ? "var(--accent-soft)" : "var(--text-dim)" }}
            ariaLabel="Import typed schedule"
          >
            <UploadCloud size={16} />
          </Tap>
          {voiceMode && (
            <Tap
              haptic="light"
              onClick={endVoiceMode}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
              style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}
              ariaLabel="End voice conversation"
            >
              <X size={16} />
            </Tap>
          )}
          <Tap
            haptic="medium"
            disabled={transcribingAudio || (busy && !recording)}
            onClick={toggleRecording}
            className="relative w-9 h-9 rounded-full flex items-center justify-center shrink-0"
            style={{
              background: recording ? "rgba(255,107,107,0.18)" : speaking ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)",
              color: recording ? "#ff6b6b" : speaking ? "var(--accent-soft)" : "var(--text-dim)",
            }}
            ariaLabel={recording ? "Stop and send" : speaking ? "Tap to interrupt and talk" : transcribingAudio ? "Transcribing" : "Talk to Planner"}
          >
            {(recording || speaking) && (
              <motion.span className="absolute inset-0 rounded-full"
                style={{ border: `1px solid ${recording ? "rgba(255,107,107,0.6)" : "color-mix(in srgb, var(--accent) 60%, transparent)"}` }}
                animate={{ scale: [1, 1.28], opacity: [0.8, 0] }} transition={{ repeat: Infinity, duration: 1.1, ease: "easeOut" }} />
            )}
            {transcribingAudio ? <Spinner size={16} /> : speaking ? <Volume2 size={16} /> : <Mic size={16} />}
          </Tap>
          <textarea value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={t("assist.placeholder")} rows={1}
            className="flex-1 min-w-0 bg-transparent outline-none resize-none text-[15px] py-2 max-h-28" style={{ color: "var(--text)" }} />
          <Tap haptic="medium" disabled={!input.trim() || busy} onClick={() => send()}
            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
            style={{ background: input.trim() && !busy ? "var(--grad)" : "var(--fill-2)" }}>
            {busy ? <Spinner size={16} /> : <ArrowUp size={18} color="#fff" />}
          </Tap>
        </div>
      </div>

      <Paywall open={!!paywall} onClose={() => setPaywall(null)} highlight={paywall || "plus"} />
    </motion.div>
  );
}

function Bubble({ m, onRewind, onUpgrade }: { m: ChatMessage; onRewind: (id: string) => void; onUpgrade: (t: "plus" | "pro") => void }) {
  const t = useT();
  const isUser = m.role === "user";
  const changeSet = useStore((s) => (m.changeSetId ? s.history.find((c) => c.id === m.changeSetId) : undefined));
  return (
    <motion.div initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring}
      className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className="max-w-[88%]">
        <div className="rounded-3xl px-4 py-3 text-[14.5px] leading-relaxed"
          style={isUser ? { background: "var(--grad)", color: "#fff", borderBottomRightRadius: 8 } : { background: "var(--card)", border: "1px solid var(--card-border)", borderBottomLeftRadius: 8 }}>
          {m.pending ? <TypingDots /> : <span style={{ whiteSpace: "pre-wrap" }}>{m.text}</span>}
        </div>
        {changeSet && <SchedulePreview changeSet={changeSet} onRewind={() => onRewind(changeSet.id)} />}
        {m.upsell && (
          <UpsellCard
            tier={m.upsell}
            abilityKey={m.upsellAbility || (m.upsell === "pro" ? "assist.ability.gamePlan" : "assist.ability.aiEdits")}
            excludePerk={m.upsell === "pro" ? "perk.gamePlan" : "perk.aiEdits"}
            onUpgrade={() => onUpgrade(m.upsell!)}
          />
        )}
      </div>
    </motion.div>
  );
}

function TypingDots() {
  return (
    <div className="flex gap-1 py-1">
      {[0, 1, 2].map((i) => (
        <motion.span key={i} className="w-2 h-2 rounded-full" style={{ background: "var(--text-dim)" }}
          animate={{ opacity: [0.3, 1, 0.3], y: [0, -3, 0] }} transition={{ repeat: Infinity, duration: 1, delay: i * 0.15 }} />
      ))}
    </div>
  );
}

const rid = () => Math.random().toString(36).slice(2);

function wantsEdit(msg: string): boolean {
  return /\b(add|schedule|create|move|reschedule|delete|remove|change|book|put|ajoute|déplace|supprime|añade|agrega|mueve|elimina|füge|verschieb|lösche|adiciona|move|remarca)\b/i.test(msg);
}

function matchSyllabus(msg: string, syllabi: Record<string, string>): string | undefined {
  const lower = msg.toLowerCase();
  for (const key of Object.keys(syllabi)) {
    if (key && lower.includes(key)) return syllabi[key];
  }
  return undefined;
}
