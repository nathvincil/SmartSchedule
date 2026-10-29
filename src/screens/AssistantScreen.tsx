import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CalendarCheck2, CalendarPlus, Check, FileUp, GraduationCap, Paperclip, SendHorizontal, SquarePen, X } from "lucide-react";
import { useStore } from "../lib/store";
import { computeWeek } from "../lib/diagnostics";
import { ApiError, askAssistant, askAssistantWithFiles, compactPlannerEventContext, generateGamePlan, isQuotaError, plannerSyncContext, presentPlannerReplyText } from "../lib/ai";
import type { AppChangeSet, ChangeSet, ChatMessage, EventChange, PlannerAppChange, PlannerReply, PlannerLastApplyResult } from "../lib/types";
import type { BackgroundImportInput } from "../lib/importJob";
import { Tap, Spinner, spring } from "../components/ui";
import Paywall from "../components/Paywall";
import SchedulePreview from "../components/SchedulePreview";
import AppDataPreview from "../components/AppDataPreview";
import UpsellCard from "../components/UpsellCard";
import { haptics } from "../lib/haptics";
import { todayISO } from "../lib/date";
import { TIERS } from "../lib/tiers";
import { useT } from "../lib/useT";
import { summarizeMoney } from "../lib/finance";
import { upcomingPaydays, debtSummary, affordability, moneyHealth, classifyRecurring, canAfford, financialSnapshot } from "../lib/pay";
import { wantsPlannerAppMutation } from "../lib/plannerAppRepair";
import { compressImageForUpload } from "../lib/imageCompress";
import { plannerVisionFileKind, shouldReusePlannerVisionContext, validatePlannerVisionFiles } from "../lib/plannerVision";
import { buildEventChangesPreviewChangeSet } from "../lib/plannerEventActions";
import type { PaywallContext } from "../lib/paywallContext";
import { startUpgradeIntent, unlockUpgradeIntent, completeUpgradeIntent } from "../lib/upgradeOutcome";

const SUGGESTION_KEYS = ["assist.s1", "assist.s2", "assist.s3", "assist.s4", "assist.gameplan"];
// v3 contract: the calendar fields the client validates/coerces. Anything else
// the server sends is stored and round-tripped (unknownCalendarFieldPolicy).
const PLANNER_KNOWN_CALENDAR_FIELDS = [
  "title", "category", "date", "start", "end", "allDay", "reminder", "location", "notes",
  "recurrence", "recurrenceEnd", "recurrenceStepDays", "reminderLeadMinutes", "priority",
  "tags", "tasks", "done", "cancelled", "commuteMethod", "payRate", "commission",
  "actualPayReceived", "workProfileId",
];
const GAMEPLAN_RE = /\b(game ?plan|study plan|plan de estudio|plan d'?[ée]tude|lernplan|plano de estudo|cram|revisi|réviser)\b/i;
type PlannerImportPayload = ({ source: "file"; file: File } | { source: "text"; text: string }) & Omit<BackgroundImportInput, "source">;
type PlannerVisionAttachment = { file: File; name: string; kind: "image" | "pdf" | "text"; size: number };

export default function AssistantScreen({
  keyboardOpen = false,
  onStartImport,
}: {
  keyboardOpen?: boolean;
  onStartImport?: (input: PlannerImportPayload) => void | Promise<void | string>;
}) {
  const t = useT();
  const events = useStore((s) => s.events);
  const sharedEvents = useStore((s) => s.sharedEvents);
  const expenses = useStore((s) => s.expenses);
  const debts = useStore((s) => s.debts);
  const userGoals = useStore((s) => s.userGoals);
  const courses = useStore((s) => s.courses);
  const courseSources = useStore((s) => s.courseSources);
  const courseItems = useStore((s) => s.courseItems);
  const goals = useStore((s) => s.goals);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const userProfile = useStore((s) => s.userProfile);
  const tier = useStore((s) => s.tier);
  const language = useStore((s) => s.language);
  const languageAuto = useStore((s) => s.languageAuto);
  const themeMode = useStore((s) => s.themeMode);
  const accent = useStore((s) => s.accent);
  const mapsProvider = useStore((s) => s.mapsProvider);
  const soundEffectsEnabled = useStore((s) => s.soundEffectsEnabled);
  const todayCards = useStore((s) => s.todayCards);
  const bottomTabs = useStore((s) => s.bottomTabs);
  const notifPrefs = useStore((s) => s.notifPrefs);
  const syllabi = useStore((s) => s.syllabi);
  const calendarSync = useStore((s) => s.calendarSync);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const bumpAiAsks = useStore((s) => s.bumpAiAsks);
  const freshUsage = useStore((s) => s.freshUsage);
  const syncStoreEntitlement = useStore((s) => s.syncStoreEntitlement);
  const applyChanges = useStore((s) => s.applyChanges);
  const undoChangeSet = useStore((s) => s.undoChangeSet);
  const redoChangeSet = useStore((s) => s.redoChangeSet);
  const applyAppChanges = useStore((s) => s.applyAppChanges);
  const undoAppChangeSet = useStore((s) => s.undoAppChangeSet);
  const messages = useStore((s) => s.chatMessages);
  const scheduleHistory = useStore((s) => s.history);
  const appHistory = useStore((s) => s.appHistory);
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
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [upgradeIntentId, setUpgradeIntentId] = useState<string>();
  const [resumeNotice, setResumeNotice] = useState(false);
  useEffect(() => { if (paywall) setUpgradeIntentId(startUpgradeIntent("planner")); }, [paywall]);
  const [stagedAttachments, setStagedAttachments] = useState<PlannerVisionAttachment[]>([]);
  const [visualContextAttachments, setVisualContextAttachments] = useState<PlannerVisionAttachment[]>([]);
  const [visionAttachmentError, setVisionAttachmentError] = useState("");
  const [preparingAttachments, setPreparingAttachments] = useState(false);
  const [localImportActive, setLocalImportActive] = useState(false);
  const [liveImportMods, setLiveImportMods] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // remember last game plan so "cram in 3 days" etc. refines it
  const lastPlan = useRef<{ courseName?: string; midtermDate?: string; sessions: any[]; csId?: string } | null>(null);
  // Restore the draft after upgrading; purchase is never permission to execute it.
  const pendingRetry = useRef<{ msg: string; kind: "gameplan" | "edit" | "app" | "ask" } | null>(null);
  // v3 self-correction: what actually applied vs failed last turn, echoed to the
  // server next turn so the planner can fix its own mistakes without a developer.
  const lastApplyResult = useRef<PlannerLastApplyResult | null>(null);
  const visionSessionRef = useRef("");

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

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

  const recentPlannerActions = () => {
    const byId = new Map(events.map((event) => [event.id, event]));
    return messages
      .filter((m) => m.role === "assistant" && (m.changeSetId || m.appChangeSetId))
      .slice(-6)
      .map((m) => {
        const cs = m.changeSetId ? scheduleHistory.find((set) => set.id === m.changeSetId) : undefined;
        const appCs = m.appChangeSetId ? appHistory.find((set) => set.id === m.appChangeSetId) : undefined;
        return {
          reply: m.text.slice(0, 500),
          calendar: cs ? {
            id: cs.id,
            label: cs.label,
            added: cs.addedIds.map((id) => byId.get(id)).filter(Boolean).map((event) => ({
              id: event!.id,
              title: event!.title,
              date: event!.date,
              start: event!.start,
              end: event!.end,
              recurrence: event!.recurrence || "none",
              reminder: !!event!.reminder,
              allDay: !!event!.allDay,
              tasks: (event!.tasks || []).map((task) => ({
                ...task,
                subtasks: task.subtasks?.map((subtask) => ({ ...subtask, subtasks: undefined })).slice(0, 8),
              })).slice(0, 8),
            })),
            affectedDates: cs.affectedDates,
            undone: !!cs.undone,
          } : null,
          app: appCs ? { id: appCs.id, label: appCs.label, summaries: appCs.summaries.slice(0, 8), undone: !!appCs.undone } : null,
        };
      });
  };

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

  const stageVisionAttachments = async (files: FileList | File[]) => {
    const picked = Array.from(files);
    // Validate format/count first, but let large photos reach the compressor.
    // Rejecting against the final 6 MB network limit here made ordinary phone
    // photos fail before compressImageForUpload could shrink them.
    const valid = validatePlannerVisionFiles(picked, { allowLargeImagesForCompression: true });
    if (!valid.ok) {
      setVisionAttachmentError(valid.message);
      haptics.warning();
      return;
    }
    setPreparingAttachments(true);
    setVisionAttachmentError("");
    try {
      // Keep the prepared File objects in memory so an explicit visual follow-up
      // can reuse the source without making it a permanent active attachment.
      const prepared: File[] = [];
      // Decode photos sequentially to avoid holding several full-resolution
      // camera images in memory at once on phones and tablets.
      for (const file of picked) prepared.push(await compressImageForUpload(file));
      // If the browser cannot decode a source format (notably HEIC on some
      // Android WebViews), keep the original bounded photo and let the server's
      // Sharp/libheif pipeline normalize it. The final request still contains
      // only a resized JPEG, never the unbounded source bytes.
      const preparedValid = validatePlannerVisionFiles(prepared, { allowLargeImagesForCompression: true });
      if (!preparedValid.ok) throw new Error(preparedValid.message);
      const next = prepared.map((file) => ({
        file,
        name: file.name || "attachment",
        kind: plannerVisionFileKind(file) || "text",
        size: file.size,
      } satisfies PlannerVisionAttachment));
      setStagedAttachments(next);
      setVisualContextAttachments([]);
      visionSessionRef.current = "";
      haptics.success();
    } catch (error) {
      setVisionAttachmentError(error instanceof Error ? error.message : "I couldn't prepare those attachments. Try a smaller image or PDF.");
      haptics.error();
    } finally {
      setPreparingAttachments(false);
    }
  };

  const clearVisualContext = () => {
    setStagedAttachments([]);
    setVisualContextAttachments([]);
    setVisionAttachmentError("");
    visionSessionRef.current = "";
    haptics.selection();
  };

  const send = async (text?: string) => {
    const typed = (text ?? input).trim();
    const reuseVisualContext = stagedAttachments.length === 0
      && visualContextAttachments.length > 0
      && shouldReusePlannerVisionContext(typed);
    const turnAttachments = stagedAttachments.length
      ? stagedAttachments
      : reuseVisualContext
        ? visualContextAttachments
        : [];
    const msg = typed || (turnAttachments.length ? "Analyze the attached file(s) and help me with them." : "");
    if (!msg || busy) return;
    if (wantsProtectedAppEdit(msg)) {
      addChatMessages([
        { id: rid(), role: "user", text: msg },
        { id: rid(), role: "assistant", text: t("assist.protected") },
      ]);
      setInput("");
      haptics.warning();
      return;
    }
    const { isGamePlan } = computeIntent(msg);
    const isAppEdit = wantsAppEdit(msg);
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
    let planTier = tier;
    let planLimits = limits;
    let planAiLimit = aiLimit;
    let deniedGamePlan = isGamePlan && !planLimits.gamePlan;
    let deniedAppEdit = !isGamePlan && isAppEdit && !planLimits.plannerAppEdits;
    let deniedEdit = !isGamePlan && wantsEdit(msg) && !planLimits.aiEdits;
    // Refresh server-verified Pro access before each app-wide edit. This keeps a
    // stale local tier from sending a request that the server silently strips.
    if (isAppEdit || deniedGamePlan || deniedAppEdit || deniedEdit || (planAiLimit >= 0 && freshUsage().aiAsks >= planAiLimit)) {
      planTier = await syncStoreEntitlement({ force: true });
      planLimits = TIERS[planTier].limits;
      planAiLimit = planLimits.aiAsksPerMonth;
      deniedGamePlan = isGamePlan && !planLimits.gamePlan;
      deniedAppEdit = !isGamePlan && isAppEdit && !planLimits.plannerAppEdits;
      deniedEdit = !isGamePlan && wantsEdit(msg) && !planLimits.aiEdits;
    }
    if (deniedGamePlan || deniedAppEdit || deniedEdit) {
      const need: "plus" | "pro" = deniedGamePlan || deniedAppEdit ? "pro" : "plus";
      pendingRetry.current = { msg, kind: deniedGamePlan ? "gameplan" : deniedAppEdit ? "app" : "edit" };
      haptics.warning();
      addChatMessages([
        { id: rid(), role: "user", text: msg },
        {
          id: rid(), role: "assistant",
          text: deniedGamePlan ? t("assist.denyPro") : deniedAppEdit ? t("assist.denyAppPro") : t("assist.denyPlus"),
          upsell: need,
          upsellAbility: deniedGamePlan ? "assist.ability.gamePlan" : deniedAppEdit ? "assist.ability.appEdits" : "assist.ability.aiEdits",
        },
      ]);
      setInput("");
      return;
    }

    if (planAiLimit >= 0 && freshUsage().aiAsks >= planAiLimit) { pendingRetry.current = { msg, kind: "ask" }; haptics.warning(); setPaywallContext(planTier === "free" ? "aiAsks" : "aiAsksPro"); setPaywall(planTier === "free" ? "plus" : "pro"); return; }

    haptics.impact("medium");
    // snapshot prior turns for the model BEFORE appending this exchange
    const history = recentHistory();
    const pending: ChatMessage = { id: rid(), role: "assistant", text: "", pending: true };
    addChatMessages([{
      id: rid(),
      role: "user",
      text: msg,
      ...(turnAttachments.length ? {
        attachments: turnAttachments.map(({ name, kind, size }) => ({ name, kind, size })),
      } : {}),
    }, pending]);
    setInput("");
    setBusy(true);
    setResumeNotice(false);
    await runRequest(msg, pending.id, history, turnAttachments);
  };

  /** Runs the planner work (gating already passed) and fills in the pending message. */
  const runRequest = async (msg: string, pendingId: string, history: { role: string; text: string }[], visionAttachments: PlannerVisionAttachment[] = []) => {
    const { isGamePlan: detectedGamePlan, isRefine } = computeIntent(msg);
    // A visual turn must use the multimodal planner even if the prompt happens to
    // contain "study plan". The normal game-plan endpoint cannot see the source.
    const isGamePlan = detectedGamePlan && visionAttachments.length === 0;
    const requestTier = useStore.getState().tier;
    const requestLimits = TIERS[requestTier].limits;
    const thinkingTimers = [
      window.setTimeout(() => setMsg(pendingId, { text: t("assist.thinkingCheck") }), 3500),
      window.setTimeout(() => setMsg(pendingId, { text: t("assist.thinkingDeep") }), 10000),
    ];
    try {
      if (isGamePlan) {
        const syl = matchSyllabus(msg, syllabi);
        const res = await generateGamePlan({
          request: msg, syllabus: syl, courseName: lastPlan.current?.courseName, midtermDate: lastPlan.current?.midtermDate,
          priorSessions: lastPlan.current?.sessions, events, goals, calendarSync, rotationCycles, breaks, today: todayISO(), lang: language,
        });
        bumpAiAsks();
        if (isRefine && lastPlan.current?.csId) undoChangeSet(lastPlan.current.csId);
        let csId: string | undefined;
        if (res.changes.length > 0) {
          const cs = applyChanges(res.changes, t("assist.planLabel"));
          csId = cs.id;
          if (cs.addedIds.length || cs.before.length) completeUpgradeIntent("planner");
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
          events: compactPlannerEventContext(events, { today: todayISO(), max: 100 }),
          // Other people's shared events — read-only awareness for scheduling context
          // (conflicts, "when are we free", "what does X have going on"). Never a
          // target for "changes", which only ever mutates the user's OWN calendar.
          sharedEvents: Object.values(sharedEvents).slice(0, 150).map((e) => ({
            title: e.title,
            category: e.category,
            date: e.date,
            start: e.start,
            end: e.end,
            allDay: !!e.allDay,
            ownerName: e.shareOwnerName,
          })),
          expenses: expenses.slice(0, 80),
          debts: debts.slice(0, 40),
          userGoals: userGoals.slice(0, 40),
          workspace: {
            courses: courses.slice(0, 40).map((course) => ({
              id: course.id,
              code: course.code,
              name: course.name,
              term: course.term,
              color: course.color,
              priority: course.priority,
              weeklyStudyHours: course.weeklyStudyHours,
              instructor: course.instructor || "",
              location: course.location || "",
            })),
            courseItems: courseItems.slice(0, 140).map((item) => ({
              id: item.id,
              courseId: item.courseId,
              sourceId: item.sourceId || "",
              type: item.type,
              title: item.title,
              date: item.date || "",
              start: item.start || "",
              end: item.end || "",
              recurrence: item.recurrence || "none",
              status: item.status,
              notes: item.notes || "",
            })),
            courseSources: courseSources.slice(0, 40).map((source) => ({
              id: source.id,
              courseId: source.courseId,
              type: source.type,
              title: source.title,
              fileName: source.fileName || "",
              rawTextPreview: (source.rawText || "").slice(0, 500),
            })),
          },
          appPreferences: {
            userProfile,
            themeMode,
            accent,
            language,
            languageAuto,
            mapsProvider,
            soundEffectsEnabled,
            todayCards,
            bottomTabs,
            notifPrefs,
          },
          plannerState: {
            clientContract: {
              version: 3,
              serverOwnedPlanner: true,
              // Calendar: these are validated/coerced; ANY other field the server
              // sends is stored + round-tripped (unknownCalendarFieldPolicy), so a
              // new event field ships server-only. supportedCalendarFields kept for
              // one build as a v2 alias.
              knownCalendarFields: PLANNER_KNOWN_CALENDAR_FIELDS,
              supportedCalendarFields: PLANNER_KNOWN_CALENDAR_FIELDS,
              unknownCalendarFieldPolicy: "passthrough",
              supportsRichEventPatch: true,
              supportsUndoPreview: true,
              rendersUnknownCalendarFields: true,
              // App-data: the generic executor handles these ops on any registered
              // domain; new domains/ops degrade gracefully with a coded failure.
              registeredAppDomains: ["expense", "debt", "goal", "course", "courseItem", "courseSource", "workProfile", "investmentProfile", "settings"],
              supportedAppOps: ["add", "edit", "delete", "set", "contribute", "merge", "append", "remove", "toggle", "increment", "setPath"],
              unknownAppFieldPolicy: "passthrough",
              // Conversation surface the server can drive without a rebuild.
              supportsStructuredReply: true,
              structuredReplyKinds: ["answer", "clarify", "confirm", "notice", "suggestions"],
              supportsConfirmGate: true,
              supportsFailureFeedback: true,
            },
            lastApplyResult: lastApplyResult.current,
            recentPlannerActions: recentPlannerActions(),
            activeImports: importJobs
              .filter((job) => job.status === "uploading")
              .slice(0, 4)
              .map((job) => ({ id: job.id, label: job.label, category: job.category, createdAt: job.createdAt })),
            capabilities: {
              tier: requestTier,
              allowEdits: !!requestLimits.aiEdits,
              gamePlan: !!requestLimits.gamePlan,
              appEdits: !!requestLimits.plannerAppEdits,
              safeAppDomains: ["expense", "debt", "goal", "course", "courseItem", "courseSource", "workProfile", "investmentProfile", "settings"],
              forbiddenDomains: ["billing", "fastiSubscription", "tier", "account", "legal", "terms", "privacy", "deleteAccount", "resetData"],
            },
            contextWindow: "nearest active schedule items around today, not oldest saved history",
          },
          ...plannerSyncContext(events, calendarSync),
        };
        const res = visionAttachments.length
          ? await askAssistantWithFiles({
              message: msg,
              context,
              history,
              files: visionAttachments.map((attachment) => attachment.file),
              lang: language,
              allowEdits: requestLimits.aiEdits,
              allowAppChanges: requestLimits.plannerAppEdits,
              visionSession: visionSessionRef.current || undefined,
            })
          : await askAssistant(msg, context, history, language, requestLimits.aiEdits, requestLimits.plannerAppEdits);
        if (visionAttachments.length) {
          setVisualContextAttachments(visionAttachments);
          setStagedAttachments([]);
          if (res.visionSession) visionSessionRef.current = res.visionSession;
        }
        if (!res.fallback) bumpAiAsks();
        finishWithChanges(pendingId, msg, res.reply, res.changes, res.appChanges, t("assist.changeLabel"), res.plannerReply, false, !res.fallback);
      }
      haptics.success();
    } catch (err) {
      if (isQuotaError(err, "planner")) {
        const freshTier = await syncStoreEntitlement({ force: true });
        const freshLimits = TIERS[freshTier].limits;
        if (freshLimits.aiAsksPerMonth < 0 || freshUsage().aiAsks < freshLimits.aiAsksPerMonth) {
          setMsg(pendingId, { pending: false, text: "Your plan is active. Try that again in a moment while usage catches up." });
          return;
        }
        haptics.warning();
        if (freshTier !== "pro") { pendingRetry.current = { msg, kind: "ask" }; setPaywallContext(freshTier === "free" ? "aiAsks" : "aiAsksPro"); setPaywall(freshTier === "free" ? "plus" : "pro"); }
        setMsg(pendingId, { pending: false, text: t("limit.aiBody", { n: freshLimits.aiAsksPerMonth, tier: TIERS[freshTier].name }) });
      } else {
        haptics.error();
        const configError = err instanceof ApiError && (err.status === 401 || err.code === "unauthorized" || err.code === "api_key_not_configured");
        setMsg(pendingId, { pending: false, text: configError ? t("assist.configError") : t("assist.error") });
      }
    } finally {
      thinkingTimers.forEach((timer) => window.clearTimeout(timer));
      setBusy(false);
    }
  };

  // After entitlement changes, restore exactly the blocked draft for review.
  const resumePlannerDraft = () => {
    const pr = pendingRetry.current;
    if (!pr) return false;
    const freshLimits = TIERS[useStore.getState().tier].limits;
    const ok = pr.kind === "gameplan" ? freshLimits.gamePlan : pr.kind === "app" ? freshLimits.plannerAppEdits : pr.kind === "ask" ? true : freshLimits.aiEdits;
    if (!ok || (freshLimits.aiAsksPerMonth >= 0 && freshUsage().aiAsks >= freshLimits.aiAsksPerMonth)) return false;
    pendingRetry.current = null;
    setInput(pr.msg);
    setResumeNotice(true);
    unlockUpgradeIntent(upgradeIntentId);
    haptics.success();
    return true;
  };
  useEffect(() => {
    resumePlannerDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tier]);

  const finishWithChanges = (
    msgId: string,
    userText: string,
    reply: string,
    changes: EventChange[],
    appChanges: PlannerAppChange[] = [],
    label: string,
    plannerReply?: PlannerReply,
    confirmed = false,
    successfulResponse = true,
  ) => {
    const patch: Partial<ChatMessage> = { pending: false, text: plannerReply?.body || reply };
    if (plannerReply) patch.plannerReply = plannerReply;

    // Confirm-gate (v3 safety): a reply that asks to hold changes withholds
    // application until the user taps Apply. Keyed on the GENERIC holdChanges flag
    // (set for kind "confirm" today, and for any future gating kind) — NOT on the
    // literal kind — so new gating patterns ship server-only. Shipping this
    // suppression is load-bearing: a high-blast-radius plan must not execute before
    // review, and that can't be fixed server-side later.
    if (plannerReply?.holdChanges && !confirmed && (changes.length > 0 || appChanges.length > 0)) {
      patch.pendingConfirm = { changes, appChanges, label };
      setMsg(msgId, patch);
      return;
    }

    const result: PlannerLastApplyResult = { turnId: msgId };
    if (changes.length > 0) {
      const cs = applyChanges(changes, label);
      patch.changeSetId = cs.id;
      result.calendar = { appliedIds: cs.addedIds, editedIds: cs.before.map((b) => b.id) };
    }
    if (appChanges.length > 0) {
      const { set: appCs, failures, applied, failedOps } = applyAppChanges(appChanges, t("assist.appChangeLabel"));
      if (appChanges.some((change) => change.domain === "pomodoro")) {
        void import("../lib/widgetBridge").then(({ flushPomodoroTimerToNative }) => flushPomodoroTimerToNative()).catch(() => {});
      }
      if (appCs) patch.appChangeSetId = appCs.id;
      result.app = { appliedIds: applied, appliedSummaries: appCs?.summaries || [], failedOps };
      if (!appCs) {
        patch.text = failures.length
          ? `I couldn't make that change yet.\n\n${failures.join(" ")}`
          : TIERS[useStore.getState().tier].limits.plannerAppEdits
            ? "I couldn't apply those updates. Nothing was changed. Please retry once; if it happens again, send the course and item details as text so I can identify what failed."
            : "This device couldn't verify Pro access, so I didn't apply the updates. Refresh your plan in Settings and retry; if Settings already shows Pro, contact support so we can resolve the entitlement mismatch.";
        haptics.warning();
      } else if (failures.length) {
        const count = appCs.summaries.length;
        patch.text = `I made ${count} app update${count === 1 ? "" : "s"}, but not everything applied.\n\nHeads up: ${failures.join(" ")}`;
        haptics.warning();
      }
    } else if (!changes.length && !plannerReply && wantsPlannerAppMutation(userText)) {
      // Preserve a planner fallback explanation instead of mislabeling a model
      // timeout or failed attachment parse as an inactive subscription.
      patch.text = successfulResponse
        ? "I couldn't prepare that app update, so nothing was changed. Try again with the course name and the item or date you want added."
        : (reply.trim() || "The planner couldn't complete this request just now. Nothing was changed; please try again.");
      haptics.warning();
    }
    if (result.calendar || result.app) lastApplyResult.current = result;
    const changedCalendar = (result.calendar?.appliedIds.length || 0) + (result.calendar?.editedIds.length || 0);
    if (successfulResponse && !result.app?.failedOps?.length && (changedCalendar > 0 || (result.app?.appliedIds.length || 0) > 0 || (!changes.length && !appChanges.length && !!reply.trim() && !wantsPlannerAppMutation(userText) && !wantsEdit(userText)))) completeUpgradeIntent("planner");
    setMsg(msgId, patch);
  };

  // Confirm-gate: apply the plan the user just reviewed and tapped Apply on.
  const applyPendingConfirm = (msgId: string) => {
    const m = messages.find((x) => x.id === msgId);
    if (!m?.pendingConfirm) return;
    const { changes, appChanges, label } = m.pendingConfirm;
    setMsg(msgId, { pendingConfirm: undefined, plannerReply: undefined });
    finishWithChanges(msgId, "", m.text, changes, appChanges, label, undefined, true);
    haptics.success();
  };
  const cancelPendingConfirm = (msgId: string) => {
    setMsg(msgId, { pendingConfirm: undefined, plannerReply: undefined, text: "Okay — I won't make those changes." });
    haptics.impact("light");
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="app-assistant-shell fixed inset-0 z-10 flex flex-col"
      style={{ paddingTop: "calc(var(--safe-top) + 10px)", bottom: keyboardOpen ? "var(--safe-bottom)" : "var(--app-dock-clearance)" }}
    >
      <div className="app-fixed-page flex items-center gap-2 mb-3 shrink-0">
        <div className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: "var(--grad)" }}>
          <CalendarCheck2 size={18} color="#fff" />
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="text-[20px] font-bold leading-none">{t("assist.title")}</h1>
          <span className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("assist.subtitle")}</span>
        </div>
        {messages.length > 0 && (
          <Tap haptic="light" onClick={() => { clearChat(); lastPlan.current = null; clearVisualContext(); haptics.selection(); }}
            className="w-11 h-11 rounded-full glass flex items-center justify-center shrink-0" aria-label={t("assist.newChat")}>
            <SquarePen size={16} color="var(--accent-soft)" />
          </Tap>
        )}
      </div>

      <div ref={scrollRef} className="app-fixed-page flex-1 min-h-0 overflow-y-auto no-scrollbar pb-4">
        {messages.length === 0 ? (
          <div className="pt-6">
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={spring} className="text-center mb-6">
              <div className="w-14 h-14 rounded-3xl mx-auto mb-3 flex items-center justify-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                <CalendarCheck2 size={25} color="var(--accent-soft)" />
              </div>
              <p className="text-[15px] font-semibold">{t("assist.askAnything")}</p>
              <p className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>{t("assist.askSub")}</p>
            </motion.div>
            <div className="space-y-2">
              {SUGGESTION_KEYS.map((key, i) => (
                <motion.div key={key} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.05 }}>
                  <Tap haptic="light" onClick={() => send(t(key))} className="w-full text-left glass rounded-2xl px-4 py-3 text-[14px] flex items-center gap-2">
                    {key === "assist.gameplan" && <GraduationCap size={15} color="var(--accent-soft)" />}
                    <span className="min-w-0 flex-1">{t(key)}</span>
                    {key === "assist.gameplan" && !limits.gamePlan && <span className="shrink-0 rounded-full px-2 py-1 text-[9.5px] font-black uppercase tracking-wide" style={{ background: "color-mix(in srgb, #f5c86b 15%, transparent)", color: "#f5c86b", border: "1px solid color-mix(in srgb, #f5c86b 28%, transparent)" }}>Pro</span>}
                  </Tap>
                </motion.div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-2">
            {messages.map((m) => (
              <Bubble key={m.id} m={m} onRewind={(id) => undoChangeSet(id)} onRestore={(id) => redoChangeSet(id)} onAppRewind={(id) => undoAppChangeSet(id)} onUpgrade={(tt, context) => { setPaywallContext(context); setPaywall(tt); }} onSend={(text) => send(text)} onConfirmApply={applyPendingConfirm} onConfirmCancel={cancelPendingConfirm} />
            ))}
          </div>
        )}
      </div>

      <div
        className="app-fixed-page keyboard-composer-shell pt-2 shrink-0"
        style={{ paddingBottom: keyboardOpen ? "calc(var(--safe-bottom) + 10px)" : "12px" }}
      >
        {resumeNotice && <p role="status" className="growth-secondary px-1 pb-2">{t("growth.resumePlanner")}</p>}
        {(stagedAttachments.length > 0 || visionAttachmentError) && (
          <div className="mb-2 px-1">
            {visionAttachmentError && <div className="mb-2 text-[12px] font-medium" style={{ color: "var(--danger)" }}>{visionAttachmentError}</div>}
            {stagedAttachments.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {stagedAttachments.map((attachment) => (
                  <div key={`${attachment.name}_${attachment.size}`} className="flex max-w-[190px] shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px]" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                    <Paperclip size={12} color="var(--accent-soft)" />
                    <span className="truncate">{attachment.name}</span>
                  </div>
                ))}
                <Tap haptic="light" onClick={clearVisualContext} ariaLabel="Clear attached file context"
                  className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}>
                  <X size={14} color="var(--text-dim)" />
                </Tap>
              </div>
            )}
          </div>
        )}
        <div data-tour="tour-assistant-composer" className="planner-composer glass rounded-[24px] flex items-end gap-2 p-2 pl-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.heic,.heif,.avif,application/pdf,text/plain,text/csv,.txt,.csv,.ics,.md"
            className="hidden"
            onChange={(e) => {
              if (e.currentTarget.files?.length) void stageVisionAttachments(e.currentTarget.files);
              e.currentTarget.value = "";
            }}
          />
          <Tap
            haptic="light"
            disabled={preparingAttachments || busy}
            onClick={() => fileInputRef.current?.click()}
            className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "var(--fill)", color: "var(--text-dim)" }}
            ariaLabel="Attach images or files for the planner"
          >
            <FileUp size={16} />
          </Tap>
          <Tap
            haptic="light"
            disabled={!onStartImport || !input.trim()}
            onClick={startTextImport}
            className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
            style={{ background: input.trim() && onStartImport ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--fill)", color: input.trim() && onStartImport ? "var(--accent-soft)" : "var(--text-dim)" }}
            ariaLabel="Import typed schedule"
          >
            <CalendarPlus size={16} />
          </Tap>
          <textarea aria-label={t("assist.placeholder")} value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={t("assist.placeholder")} rows={1}
            className="flex-1 min-w-0 bg-transparent outline-none resize-none text-[15px] py-2 max-h-28" style={{ color: "var(--text)" }} />
          <Tap haptic="medium" disabled={(!input.trim() && stagedAttachments.length === 0) || busy || preparingAttachments} onClick={() => send()}
            className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
            style={{ background: (input.trim() || stagedAttachments.length) && !busy ? "var(--grad)" : "var(--fill-2)" }}>
            {busy ? <Spinner size={16} /> : <SendHorizontal size={18} color="#fff" />}
          </Tap>
        </div>
      </div>

      <Paywall open={!!paywall} onClose={() => { setPaywall(null); setPaywallContext(undefined); }} intentId={upgradeIntentId} onSuccess={() => { if (resumePlannerDraft() || resumeNotice) unlockUpgradeIntent(upgradeIntentId); }} highlight={paywall || "plus"} source="assistant" context={paywallContext} />
    </motion.div>
  );
}

function Bubble({ m, onRewind, onRestore, onAppRewind, onUpgrade, onSend, onConfirmApply, onConfirmCancel }: { m: ChatMessage; onRewind: (id: string) => void; onRestore: (id: string) => void; onAppRewind: (id: string) => void; onUpgrade: (t: "plus" | "pro", context?: PaywallContext) => void; onSend: (text: string) => void; onConfirmApply: (id: string) => void; onConfirmCancel: (id: string) => void }) {
  const currentTier = useStore((s) => s.tier);
  const t = useT();
  const isUser = m.role === "user";
  const events = useStore((s) => s.events);
  const previewAppChanges = useStore((s) => s.previewAppChanges);
  const changeSet = useStore((s) => (m.changeSetId ? s.history.find((c) => c.id === m.changeSetId) : undefined));
  const appChangeSet = useStore((s) => (m.appChangeSetId ? s.appHistory.find((c) => c.id === m.appChangeSetId) : undefined));
  const pendingSchedulePreview = useMemo(() => {
    const pending = m.pendingConfirm;
    if (!pending?.changes.length) return null;
    return buildEventChangesPreviewChangeSet({
      events,
      changes: pending.changes,
      label: pending.label,
      idSeed: m.id,
    });
  }, [events, m.id, m.pendingConfirm]);
  const pendingAppPreview = useMemo(() => {
    const pending = m.pendingConfirm;
    if (!pending?.appChanges.length) return null;
    return previewAppChanges(pending.appChanges, pending.label);
  }, [m.pendingConfirm, previewAppChanges]);
  return (
    <motion.div initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring}
      className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className="max-w-[88%]">
        <div className="rounded-3xl px-4 py-3 text-[14.5px] leading-relaxed"
          style={isUser ? { background: "var(--grad)", color: "#fff", borderBottomRightRadius: 8 } : { background: "var(--card)", border: "1px solid var(--card-border)", borderBottomLeftRadius: 8 }}>
          {m.pending ? <PendingPlannerText text={m.text} /> : <span style={{ whiteSpace: "pre-wrap" }}>{presentPlannerReplyText(m.text, t("assist.changeLabel"))}</span>}
          {isUser && m.attachments?.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {m.attachments.map((attachment) => (
                <span key={`${attachment.name}_${attachment.size}`} className="inline-flex max-w-[180px] items-center gap-1 rounded-lg px-2 py-1 text-[11px]" style={{ background: "rgba(255,255,255,.18)" }}>
                  <Paperclip size={11} />
                  <span className="truncate">{attachment.name}</span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
        {m.plannerReply && !m.pending && (
          <PlannerReplyView
            m={m}
            pendingSchedulePreview={pendingSchedulePreview}
            pendingAppPreview={pendingAppPreview}
            onSend={onSend}
            onConfirmApply={() => onConfirmApply(m.id)}
            onConfirmCancel={() => onConfirmCancel(m.id)}
          />
        )}
        {changeSet && <SchedulePreview changeSet={changeSet} onRewind={() => onRewind(changeSet.id)} onRestore={() => onRestore(changeSet.id)} />}
        {appChangeSet && <AppDataPreview changeSet={appChangeSet} onRewind={() => onAppRewind(appChangeSet.id)} />}
        {m.upsell && currentTier !== "pro" && !(m.upsell === "plus" && currentTier === "plus") && (
          <UpsellCard
            tier={m.upsell}
            abilityKey={m.upsellAbility || (m.upsell === "pro" ? "assist.ability.gamePlan" : "assist.ability.aiEdits")}
            excludePerk={m.upsell === "pro" ? "perk.gamePlan" : "perk.aiEdits"}
            onUpgrade={() => onUpgrade(
              m.upsell!,
              m.upsellAbility === "assist.ability.gamePlan" ? "gamePlan" : m.upsell === "pro" ? "appEdits" : undefined,
            )}
          />
        )}
      </div>
    </motion.div>
  );
}

// v3 generic structured-reply renderer. The client never interprets plan/option
// semantics — it relays label/prompt text back — so new conversational patterns
// ship server-only. Confirm shows a review gate; nothing applies until Apply.
function PlannerReplyView({
  m,
  pendingSchedulePreview,
  pendingAppPreview,
  onSend,
  onConfirmApply,
  onConfirmCancel,
}: {
  m: ChatMessage;
  pendingSchedulePreview: ChangeSet | null;
  pendingAppPreview: AppChangeSet | null;
  onSend: (text: string) => void;
  onConfirmApply: () => void;
  onConfirmCancel: () => void;
}) {
  const pr = m.plannerReply;
  if (!pr) return null;
  // Presence-driven, not kind-driven: options/plan/chips/gate render whenever the
  // envelope carries them, so a NEW server-only kind still renders + gates.
  const showConfirmGate = !!m.pendingConfirm;
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-2 space-y-2">
      {pr.question && <div className="text-[13px] font-medium px-1" style={{ color: "var(--text-dim)" }}>{pr.question}</div>}
      {!showConfirmGate && !!pr.options?.length && (
        <div className="flex flex-wrap gap-2">
          {pr.options.map((opt) => (
            <Tap key={opt.id} haptic="selection" onClick={() => onSend(opt.label)}
              className="px-3.5 py-2 rounded-full text-[13px] font-semibold"
              style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 30%, transparent)" }}>
              {opt.label}
            </Tap>
          ))}
        </div>
      )}
      {showConfirmGate && (
        <div className="space-y-2">
          {pendingSchedulePreview && <SchedulePreview changeSet={pendingSchedulePreview} />}
          {pendingAppPreview && <AppDataPreview changeSet={pendingAppPreview} />}
          <div className="glass rounded-2xl p-3.5">
            {!!pr.plan?.steps?.length && (
              <div className="space-y-1.5 mb-3">
                {pr.plan.steps.map((step, i) => (
                  <div key={i} className="flex items-start gap-2 text-[13px]">
                    <div className="w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5" style={{ background: "var(--fill-2)" }}>
                      <Check size={10} color="var(--text-dim)" strokeWidth={3} />
                    </div>
                    <span style={{ color: "var(--text)" }}>{step.label}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <Tap haptic="medium" onClick={onConfirmApply} className="flex-1 py-2.5 rounded-xl text-[13px] font-bold text-center" style={{ background: "var(--grad)", color: "#fff" }}>
                Apply
              </Tap>
              <Tap haptic="light" onClick={onConfirmCancel} className="flex-1 py-2.5 rounded-xl text-[13px] font-semibold text-center glass" style={{ color: "var(--text-dim)" }}>
                Cancel
              </Tap>
            </div>
          </div>
        </div>
      )}
      {!showConfirmGate && !!pr.chips?.length && (
        <div className="flex flex-wrap gap-2">
          {pr.chips.map((chip, i) => (
            <Tap key={i} haptic="selection" onClick={() => onSend(chip.sendPromptText)}
              className="px-3 py-1.5 rounded-full text-[12.5px] font-medium"
              style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              {chip.label}
            </Tap>
          ))}
        </div>
      )}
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

function PendingPlannerText({ text }: { text?: string }) {
  return text ? (
    <div className="space-y-2">
      <span style={{ whiteSpace: "pre-wrap" }}>{text}</span>
      <TypingDots />
    </div>
  ) : <TypingDots />;
}

const rid = () => Math.random().toString(36).slice(2);

function wantsEdit(msg: string): boolean {
  return /\b(add|schedule|create|move|reschedule|delete|remove|change|book|put|ajoute|déplace|supprime|añade|agrega|mueve|elimina|füge|verschieb|lösche|adiciona|move|remarca)\b/i.test(msg);
}

function wantsAppEdit(msg: string): boolean {
  // Any concrete money statement counts, even without an explicit action verb
  // ("$12 on lunch", "800 every two weeks", "rent is 1400").
  const moneySignal = /\$\s?\d|\b\d+(?:[.,]\d+)?\s*(?:dollars|bucks|usd|cad|eur|euros?)\b|\b\d{2,}\b\s*(?:\/|a |per |each |every )?\s*(?:month|mo|week|wk|day|year|yr|paycheck)\b/i;
  if (moneySignal.test(msg)) return true;
  const action = /\b(add|create|make|set|change|update|edit|delete|remove|track|log|record|mark|switch|turn on|turn off|drop|dropped|spent|spend|put|bump|raise|lower|pay|paid|owe|save|saved|budget|rename|cancel|ajoute|crée|change|modifie|supprime|agrega|añade|cambia|elimina)\b/i;
  if (!action.test(msg)) return false;
  return /\b(expense|expenses|income|spend|spent|cost|rent|bill|bills|debt|loan|credit card|money goal|saving|savings|paycheck|pay ?day|pay schedule|pay profile|payment|payments|recurring|due|job|job profile|salary|wage|course|class|workspace|syllabus|deadline|assignment|homework|exam|midterm|final|quiz|lecture|lab|reading|grade|theme|accent|dark mode|light mode|color mode|settings|widget|today card|dock|tab|language|maps|notifications?|sound effects?|subscription|subscriptions|membership|netflix|spotify|disney|amazon|gym|coffee|groceries)\b/i.test(msg);
}

function wantsProtectedAppEdit(msg: string): boolean {
  return (
    // Managing the user's FASTI subscription/billing itself (not a named merchant
    // expense like "Netflix subscription" — that's a normal money edit).
    /\b(cancel|change|update|manage|downgrade|pause|renew|refund|upgrade)\s+(my\s+)?(fasti\s+)?(subscription|plan|membership|billing|payment)\b/i.test(msg) ||
    /\b(billing|payment method|card on file|restore purchases?)\b/i.test(msg) ||
    // Privilege escalation — must never be honored from chat.
    /\b(make|set|give|turn)\s+(me\s+)?(into\s+)?(pro|plus|premium)\b|\b(upgrade|downgrade|change|set)\s+(my\s+)?(tier|plan)\s+to\b|\bunlock\s+(pro|plus|premium|everything)\b/i.test(msg) ||
    // Account identity, full data reset, and legal.
    /\b(delete|close|deactivate|erase)\s+(my\s+)?account\b/i.test(msg) ||
    /\b(reset|delete|erase|wipe)\s+(all\s+)?(my\s+)?data\b/i.test(msg) ||
    /\b(privacy policy|terms(?: and conditions)?|sign ?out|sign ?in|log ?out|log ?in)\b/i.test(msg)
  );
}

function matchSyllabus(msg: string, syllabi: Record<string, string>): string | undefined {
  const lower = msg.toLowerCase();
  for (const key of Object.keys(syllabi)) {
    if (key && lower.includes(key)) return syllabi[key];
  }
  return undefined;
}
