import EventRoom from "../components/EventRoom";
import EventOverlapZone from "../components/EventOverlapZone";
import EventOverlapStack from "../components/EventOverlapStack";
import { eventOverlapAction, eventOverlapZones, eventDisplayStacks, eventStackIdentity, areRelatedCourseEvents, resolveOverlapPair } from "../lib/relatedCourseEvents";
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type PointerEvent as ReactPointerEvent } from "react";
import { AnimatePresence, motion, useDragControls, useMotionValue, animate as animateValue, useReducedMotion, LayoutGroup } from "motion/react";
import dayjs from "dayjs";
import {
  Activity, AlertTriangle, Moon, BookOpen, DollarSign, Car, CloudRain, CheckCircle2, ClipboardCheck, RefreshCw, Plus, Lock, Sparkles,
  MapPinned, Send, Trash2, MessageCircle, Scale, Target, Backpack,
  TrendingUp, CalendarDays, Wallet, ChevronLeft, ChevronRight,
  X, BellRing, ArrowLeftRight, Sun, Bell, Check, Pencil, SlidersHorizontal, Flame, Snowflake, Coffee, TimerReset,
} from "lucide-react";
import { useStore, selectVisibleEvents } from "../lib/store";
import PostImportOffer from "../components/PostImportOffer";
import FlashcardReview from "../components/FlashcardReview";
import { remainingTime } from "../lib/pomodoro";
import { usePomodoroNow } from "../lib/pomodoroClock";
import { isAndroidNative } from "../lib/platform";
import { computeWeek } from "../lib/diagnostics";
import { diagnoseWeek, askAssistant, compactPlannerEventContext, isQuotaError, plannerSyncContext } from "../lib/ai";
import { suggestStops, type StopSuggestion } from "../lib/stops";
import type { Diagnosis, DiagnosisInsight, SchedEvent, Expense, ExpenseCategory, Goal, Flashcard } from "../lib/types";
import { CATEGORY_META, categoryMeta } from "../lib/theme";
import { expandEvents, durationH, fmtTime, fmtMins, toMin, fromMin, overlapMinutes, isTimedEvent, type EventExpansionOptions } from "../lib/date";
import { compareEventTimes } from "../lib/eventSanitize";
import { canEditShared, isSharedEvent, overlapInvolvesShared } from "../lib/shareSync";
import { isReceivedSharedProjection } from "../lib/sharedEventIdentity";
import { shareOwnerAccent } from "../lib/shareScope";
import { proposeSharedEventEdit } from "../lib/proposals";
import { TIERS } from "../lib/tiers";
import { MotionStack, PrimaryButton, Sheet, Stat, Tap, Spinner, spring } from "../components/ui";
import TimeRing from "../components/TimeRing";
import DayTimeRail from "../components/DayTimeRail";
import EventEditor from "../components/EventEditor";
import OverlapFixSheet from "../components/OverlapFixSheet";
import EventDetailSheet from "../components/EventDetailSheet";
import Paywall from "../components/Paywall";
import LocationLink from "../components/LocationLink";
import { DailyHeader } from "../components/YearWrapped";
import CommuteCheck from "../components/CommuteCheck";
import GoalsSection from "../components/GoalsSection";
import ExpenseSheet from "../components/ExpenseSheet";
import GoalEditor from "../components/GoalEditor";
import MoneyCalendar from "../components/MoneyCalendar";
import TodayCustomizer from "../components/TodayCustomizer";
import PomodoroTimer, { PomodoroRingButton } from "../components/PomodoroTimer";
import FeatureInfoPrompt from "../components/FeatureInfoPrompt";
import WeatherChip from "../components/WeatherChip";
import SharedEventIndicator from "../components/SharedEventIndicator";
import { useT } from "../lib/useT";
import { todayISO } from "../lib/date";
import { forgettability, PREDAY_REMINDER_THRESHOLD } from "../lib/reminderScore";
import { haptics } from "../lib/haptics";
import { projectWealth, summarizeMoney } from "../lib/finance";
import { periodMoney, type PeriodMoney } from "../lib/money";
import { upcomingPaydays, debtSummary, affordability, moneyHealth } from "../lib/pay";
import { MoneyHealthCard, PaydaysCard, DebtsCard } from "../components/MoneyExtras";
import { buildFirstWeekLoop, computeWeekHealth, conflictAlertKey, actionableConflicts, enumerateConflicts, isConflictAlertSuppressed, type ConflictPair, type FirstWeekAction, type FirstWeekLoop } from "../lib/retention";
import { reportXpEvent } from "../lib/leaderboard";
import { XP_STREAK_DAY } from "../lib/xp";
import { notifPermission } from "../lib/notify";
import { buildWeeklyReviewDiagnosis, semanticScheduleSignature } from "../lib/weeklyReview";
import { detachedRecurringOccurrenceDraft, detachRecurringOccurrencePatch } from "../lib/recurrenceScope";
import type { PaywallContext } from "../lib/paywallContext";
import { buildMultiDaySpanIndex, type MultiDaySpan } from "../lib/multiDay";
import { eventAppearanceStyle, resolveEventColor } from "../lib/eventAppearance";
import { setSubtaskProgress, setTaskProgress, taskProgress, taskTracksProgress, toggleSubtaskProgress, toggleTaskProgress } from "../lib/taskProgress";
import { cycleLabelForDate, rotationCycleWithBreaks } from "../lib/rotation";
import { completedLessonPrompts, dailyStudySamplerCards, freeDailyLessonPrompts, type CompletedLessonPrompt } from "../lib/studyCompanion";
import type { FlashcardFocus } from "../lib/flashcards";
import { trackAnalyticsEvent } from "../lib/analytics";
import {
  UP_NEXT_ME_SOURCE,
  filterUpNextEvents,
  isUpNextSourceSelected,
  normalizeUpNextSelection,
  toggleUpNextSource,
  upNextSourceIds,
  upNextSources,
  type UpNextSource,
  type UpNextSourceSelection,
} from "../lib/upNextFilter";

const ICON: Record<DiagnosisInsight["icon"], typeof AlertTriangle> = {
  alert: AlertTriangle, sleep: Moon, study: BookOpen, pay: DollarSign,
  commute: Car, weather: CloudRain, ok: CheckCircle2,
};
const SEV_COLOR = { high: "#ff6b6b", medium: "#ffb454", low: "#18e0c8" };
const TIP_KEYS = ["tips.1", "tips.2", "tips.3", "tips.4", "tips.5", "tips.6"];
const AI_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const TODAY_DISMISSALS_STORAGE_KEY = "fasti-today-card-dismissals-v1";

function readTodayDismissals(date: string): string[] {
  try {
    const raw = window.localStorage.getItem(TODAY_DISMISSALS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as { date?: unknown; ids?: unknown } : null;
    return parsed?.date === date && Array.isArray(parsed.ids)
      ? parsed.ids.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function homeEventColor(event: SchedEvent): string {
  return resolveEventColor(event, isSharedEvent(event) ? shareOwnerAccent(event.shareOwnerUid).border : categoryMeta(event.category).color);
}

function sharedOwnerInitials(event: SchedEvent): string {
  if (!isSharedEvent(event)) return "";
  return (event.shareOwnerName || event.shareOwnerHandle || "S").trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "S";
}

function checklistTasks(event: SchedEvent) {
  return (event.tasks || []).filter((task) => task.text.trim());
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function eventSignature(events: SchedEvent[]): string {
  return semanticScheduleSignature(events);
}

function aiCacheKey(kind: string, events: SchedEvent[], language: string, extra = ""): string {
  return `ss-ai-cache-v1:${kind}:${language}:${hashText(`${extra}|${eventSignature(events)}`)}`;
}

function readAiCache<T>(key: string, ttlMs = AI_CACHE_TTL_MS): T | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; value?: T };
    if (!parsed.ts || Date.now() - parsed.ts > ttlMs) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed.value ?? null;
  } catch {
    return null;
  }
}

function writeAiCache<T>(key: string, value: T) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), value }));
    }
  } catch {
    /* caching is only a cost optimization */
  }
}

/**
 * Home contains cards whose answer changes as time passes, even when the store
 * itself is unchanged (for example, Up Next after an event starts). Keep one
 * low-frequency clock for the screen instead of making each card own a timer.
 * Pause it off-screen and refresh immediately when the app becomes visible.
 */
function useHomeClock() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const refreshNow = useCallback(() => setNowMs(Date.now()), []);

  useEffect(() => {
    let interval: number | null = null;
    const stop = () => {
      if (interval !== null) {
        window.clearInterval(interval);
        interval = null;
      }
    };
    const start = () => {
      if (interval === null && document.visibilityState === "visible") {
        interval = window.setInterval(() => setNowMs(Date.now()), 60_000);
      }
    };
    const refresh = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
        start();
      } else {
        stop();
      }
    };

    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return { nowMs, refreshNow };
}

// Product-tour spotlight anchors for the toggleable Today cards (see lib/tour/flows).
const TODAY_CARD_TOUR_ANCHOR: Record<string, string> = {
  launch: "tour-home-retention-card",
  ring: "tour-home-time-ring",
  upnext: "tour-home-upnext-carousel",
  money: "tour-home-money-card",
  weekhealth: "tour-home-weekhealth-card",
  pomodoro: "tour-home-pomodoro-card",
};

interface StudyLessonOpenRequest {
  lesson: CompletedLessonPrompt;
  topics: string[];
  generate: boolean;
  preview: boolean;
  count: number;
}

function StudyCompanionCard({
  lessons,
  dueCards,
  tier,
  reportDay,
  onOpen,
  onOpenDailyMix,
  onDismiss,
}: {
  lessons: CompletedLessonPrompt[];
  dueCards: Flashcard[];
  tier: "free" | "plus" | "pro";
  reportDay: string;
  onOpen: (request: StudyLessonOpenRequest) => void;
  onOpenDailyMix: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const [topicDrafts, setTopicDrafts] = useState<Record<string, string>>({});
  const [askingForTopic, setAskingForTopic] = useState<Record<string, boolean>>({});
  const paid = tier === "plus" || tier === "pro";
  const count = tier === "pro" ? 5 : 3;
  const cardRef = useRef<HTMLDivElement>(null);
  const reportedImpression = useRef("");
  const dueByCourse = new Map<string, Flashcard[]>();
  for (const card of dueCards) {
    const group = dueByCourse.get(card.courseId) || [];
    group.push(card);
    dueByCourse.set(card.courseId, group);
  }
  useEffect(() => {
    if (!lessons.length && !dueByCourse.size) return;
    const courseCount = new Set([...lessons.map((lesson) => lesson.course.id), ...dueByCourse.keys()]).size;
    const impressionKey = `${reportDay}:${lessons.length}:${dueCards.length}`;
    const report = () => {
      if (reportedImpression.current === impressionKey) return;
      reportedImpression.current = impressionKey;
      trackAnalyticsEvent({
        name: "study_companion_impression",
        category: "feature",
        feature: "study_companion",
        screen: "home",
        meta: {
          lessonCount: lessons.length,
          dueCardCount: dueCards.length,
          courseCount,
          missingTopicCount: lessons.filter((lesson) => !lesson.topics.length).length,
        },
      });
    };
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      report();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) {
        report();
        observer.disconnect();
      }
    }, { threshold: 0.5 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [dueCards.length, lessons, reportDay]);

  const openLesson = (lesson: CompletedLessonPrompt, topics: string[], generate: boolean) => {
    trackAnalyticsEvent({
      name: "study_companion_action",
      category: "feature",
      feature: "study_companion",
      screen: "home",
      target: generate ? "generate_lesson" : "review_saved_lesson",
      meta: {
        action: generate ? "generate_lesson" : "review_saved_lesson",
        lessonType: lesson.lessonKey.startsWith("free-sample:") ? "free_daily_sampler" : "after_class",
        topicsAvailable: topics.length > 0,
        topicInputNeeded: !lesson.topics.length,
        requestedCount: generate ? count : Math.min(count, lesson.savedCards.length || 3),
      },
    });
    onOpen({ lesson, topics, generate, preview: !paid && generate, count: generate ? count : Math.min(count, lesson.savedCards.length || 3) });
  };

  if (!lessons.length && !dueByCourse.size) return null;
  return (
    <div ref={cardRef} className="glass rounded-3xl p-4 space-y-3" data-testid="study-companion-card">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>
          <Sparkles size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-bold text-[15px]">{t("studyCompanion.title")}</div>
          <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("studyCompanion.subtitle")}</div>
        </div>
        <Tap haptic="light" ariaLabel={t("common.close")} title={t("common.close")} onClick={onDismiss} className="w-8 h-8 -mt-1 -mr-1 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
          <X size={14} />
        </Tap>
      </div>

      {lessons.map((lesson) => {
        const draft = topicDrafts[lesson.lessonKey] || "";
        const topics = lesson.topics.length ? lesson.topics : draft.split(/[,;\n]/).map((topic) => topic.trim()).filter((topic) => topic.length >= 3).slice(0, 6);
        const missingTopic = !lesson.topics.length;
        const collecting = !!askingForTopic[lesson.lessonKey];
        const groupDueCount = dueByCourse.get(lesson.course.id)?.length || 0;
        return (
          <div key={lesson.lessonKey} className="rounded-2xl px-3.5 py-3 space-y-2.5" style={{ background: "var(--fill)" }}>
            <div className="flex items-center gap-2">
              <BookOpen size={15} color="var(--accent-soft)" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-bold truncate">{lesson.course.code} · {lesson.course.name}</div>
                <div className="text-[11px] truncate" style={{ color: "var(--text-dim)" }}>{lesson.lessonKey.startsWith("free-sample:") ? t("studyCompanion.dailyMix") : `${lesson.event.title} · ${lesson.event.start}–${lesson.event.end}`}</div>
              </div>
              {groupDueCount > 0 && <span className="text-[10px] font-bold px-2 py-1 rounded-full" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}>{t("studyCompanion.due", { count: groupDueCount })}</span>}
            </div>
            {lesson.savedCards.length > 0 ? (
              <div className="flex items-center gap-2">
                <div className="text-[11px] flex-1" style={{ color: "var(--text-dim)" }}>{t("studyCompanion.saved", { count: lesson.savedCards.length })}</div>
                <Tap haptic="light" onClick={() => openLesson(lesson, lesson.topics, false)} className="shrink-0 px-3 py-2 rounded-xl text-[11.5px] font-bold text-white" style={{ background: "var(--grad)" } }>
                  {t("studyCompanion.review")}
                </Tap>
              </div>
            ) : lesson.existingCards.length > 0 ? (
              <div className="text-[11px] font-medium" style={{ color: "var(--text-dim)" }}>{t("studyCompanion.nextReview")}</div>
            ) : collecting || !missingTopic ? (
              <>
                {missingTopic && <label className="block text-[11px] font-medium" style={{ color: "var(--text-dim)" }}>{t("studyCompanion.topicPrompt")}</label>}
                {missingTopic && (
                  <input
                    value={draft}
                    onChange={(event) => setTopicDrafts((current) => ({ ...current, [lesson.lessonKey]: event.target.value }))}
                    placeholder={t("studyCompanion.topicPlaceholder")}
                    className="course-input w-full text-[12px]"
                    maxLength={240}
                  />
                )}
                <Tap
                  haptic="light"
                  disabled={missingTopic && topics.length === 0}
                  onClick={() => openLesson(lesson, topics, true)}
                  className="w-full px-3 py-2.5 rounded-xl text-[12px] font-bold text-white disabled:opacity-40"
                  style={{ background: "var(--grad)" }}
                >
                  {t(paid ? "studyCompanion.makeLessonCards" : "studyCompanion.trySample", { count })}
                </Tap>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <div className="text-[11px] flex-1" style={{ color: "var(--text-dim)" }}>{t("studyCompanion.topicMissing")}</div>
                <Tap haptic="selection" onClick={() => setAskingForTopic((current) => ({ ...current, [lesson.lessonKey]: true }))} className="shrink-0 px-3 py-2 rounded-xl text-[11.5px] font-bold" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}>
                  {t("studyCompanion.addTopic")}
                </Tap>
              </div>
            )}
          </div>
        );
      })}

      {dueByCourse.size > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] uppercase tracking-wide font-bold" style={{ color: "var(--text-dim)" }}>{t("studyCompanion.dueToday")}</div>
          <Tap haptic="light" onClick={() => {
            trackAnalyticsEvent({ name: "study_companion_action", category: "feature", feature: "study_companion", screen: "home", target: "open_daily_mix", meta: { action: "open_daily_mix", dueCardCount: dueCards.length, courseCount: dueByCourse.size } });
            onOpenDailyMix();
          }} className="w-full flex items-center gap-3 rounded-2xl px-3.5 py-3 text-left" style={{ background: "var(--fill)" }}>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-bold">{t("studyCompanion.dailyMix")}</div>
              <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("studyCompanion.mixCount", { count: dueCards.length, courses: dueByCourse.size })}</div>
            </div>
            <ChevronRight size={16} color="var(--accent-soft)" />
          </Tap>
        </div>
      )}
    </div>
  );
}

export default function HomeScreen({ onNavigate, openDay, openWeeklyReview, openCheckin, openPomodoro, openWidgets, onPomodoroOpenHandled }: { onNavigate?: (t: any) => void; insights?: boolean; openDay?: { date: string; n: number } | null; openWeeklyReview?: number; openCheckin?: number; openPomodoro?: number; openWidgets?: number; onPomodoroOpenHandled?: (token: number) => void }) {
  const t = useT();
  const events = useStore(selectVisibleEvents);
  const sharedEvents = useStore((s) => s.sharedEvents);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const expenses = useStore((s) => s.expenses);
  const goals = useStore((s) => s.goals);
  const areas = useStore((s) => s.areas);
  const persona = useStore((s) => s.persona);
  const onboardedAt = useStore((s) => s.onboardedAt);
  const checkIns = useStore((s) => s.checkIns);
  const importJobs = useStore((s) => s.importJobs);
  const retention = useStore((s) => s.retention);
  const notifPrefs = useStore((s) => s.notifPrefs);
  const calendarSync = useStore((s) => s.calendarSync);
  const setNotifPrefs = useStore((s) => s.setNotifPrefs);
  const reminderPromptDismissed = useStore((s) => !!s.featurePrompts?.["smart-reminders-after-value"]);
  const dismissFeaturePrompt = useStore((s) => s.dismissFeaturePrompt);
  const markRetentionAction = useStore((s) => s.markRetentionAction);
  const dismissRetentionAction = useStore((s) => s.dismissRetentionAction);
  const snoozeConflictAlert = useStore((s) => s.snoozeConflictAlert);
  const neverAskConflictAgain = useStore((s) => s.neverAskConflictAgain);
  const retentionLaunchActionId = useStore((s) => s.retentionLaunchActionId);
  const setRetentionLaunchAction = useStore((s) => s.setRetentionLaunchAction);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const tier = useStore((s) => s.tier);
  const courses = useStore((s) => s.courses);
  const courseItems = useStore((s) => s.courseItems);
  const flashcards = useStore((s) => s.flashcards);
  const freshUsage = useStore((s) => s.freshUsage);
  const reviewFlashcard = useStore((s) => s.reviewFlashcard);
  const language = useStore((s) => s.language);
  const todayCards = useStore((s) => s.todayCards);
  const setTodayCards = useStore((s) => s.setTodayCards);
  const upNextSelection = useStore((s) => s.todaySourceSelection);
  const setUpNextSelection = useStore((s) => s.setTodaySourceSelection);
  const addEvent = useStore((s) => s.addEvent);
  const updateEvent = useStore((s) => s.updateEvent);
  const deleteEvent = useStore((s) => s.deleteEvent);
  const limits = TIERS[tier].limits;
  const [editorOpen, setEditorOpen] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [dayDetail, setDayDetail] = useState<string | null>(null);
  const [editingEvent, setEditingEvent] = useState<SchedEvent | null>(null);
  const [insertSeed, setInsertSeed] = useState<Partial<SchedEvent> | null>(null);
  // when the editor was opened from a "Place study block" retention action, this
  // holds that action id so we can mark it complete once the block is saved.
  const pendingStudyActionId = useRef<string | null>(null);
  const [fixPair, setFixPair] = useState<{ first: SchedEvent; second: SchedEvent } | null>(null);
  const [detailEvent, setDetailEvent] = useState<SchedEvent | null>(null);
  const [streakXpGain, setStreakXpGain] = useState<{ amount: number; nonce: number } | null>(null);
  const [pomodoroOpen, setPomodoroOpen] = useState(false);
  const [studyMixOpen, setStudyMixOpen] = useState(false);
  const [view, setView] = useState<"today" | "week" | "money" | "widgets">("today");
  // swipe navigation: offset in days (today view) or weeks (week view) from now
  const [periodOffset, setPeriodOffset] = useState(0);
  const swipeDir = useRef<1 | -1>(1);
  const homeSwipeControls = useDragControls();
  const { nowMs, refreshNow: refreshHomeClock } = useHomeClock();
  const now = useMemo(() => dayjs(nowMs), [nowMs]);
  const todayDateKey = now.format("YYYY-MM-DD");
  const [dismissedTodayCards, setDismissedTodayCards] = useState<string[]>(() => readTodayDismissals(todayDateKey));
  useEffect(() => {
    setDismissedTodayCards(readTodayDismissals(todayDateKey));
  }, [todayDateKey]);
  const dismissTodayCard = useCallback((id: string) => {
    setDismissedTodayCards((current) => {
      const next = current.includes(id) ? current : [...current, id];
      try {
        window.localStorage.setItem(TODAY_DISMISSALS_STORAGE_KEY, JSON.stringify({ date: todayDateKey, ids: next }));
      } catch { /* A dismissal still applies for this screen if storage is unavailable. */ }
      return next;
    });
  }, [todayDateKey]);

  // a period is navigable only in the day / week views; reset when leaving them
  const swipeView = view === "today" || view === "week";
  useEffect(() => { setPeriodOffset(0); }, [view]);
  useEffect(() => {
    if (!openPomodoro) return;
    setView("today");
    setPomodoroOpen(true);
    onPomodoroOpenHandled?.(openPomodoro);
  }, [onPomodoroOpenHandled, openPomodoro]);
  useEffect(() => {
    if (!openWidgets) return;
    setPeriodOffset(0);
    setView("widgets");
  }, [openWidgets]);
  useEffect(() => {
    const onTourView = (event: Event) => {
      const requested = (event as CustomEvent<{ view?: string }>).detail?.view;
      if (requested === "today" || requested === "week" || requested === "widgets") setView(requested);
    };
    window.addEventListener("fasti-tour-home-view", onTourView);
    return () => window.removeEventListener("fasti-tour-home-view", onTourView);
  }, []);
  useEffect(() => {
    useStore.getState().touchRetentionDay();
  }, []);

  useEffect(() => {
    const tick = retention.lastStreakTick;
    if (!tick || tick.date !== dayjs().format("YYYY-MM-DD") || tick.state === "started") return;
    void reportXpEvent({
      source: "streak",
      action: "continuation",
      itemId: tick.date,
      timestamp: Date.now(),
      amount: XP_STREAK_DAY,
    }).then(({ grantedXp }) => {
      if (grantedXp <= 0) return;
      const nonce = Date.now();
      setStreakXpGain({ amount: grantedXp, nonce });
      window.setTimeout(() => setStreakXpGain((current) => current?.nonce === nonce ? null : current), 1700);
    }).catch(() => {});
  }, [retention.lastStreakTick]);

  // A tapped night-before reminder hands us a date → open that day's detail sheet.
  useEffect(() => {
    if (openDay?.date) setDayDetail(openDay.date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDay?.n]);


  const focusDay = useMemo(() => now.add(view === "today" ? periodOffset : 0, "day"), [now, view, periodOffset]);
  const weekAnchor = useMemo(() => now.add(view === "week" ? periodOffset : 0, "week").startOf("week"), [now, view, periodOffset]);
  const isToday = view === "today" && periodOffset === 0;

  // One source filter powers every event-backed widget while Today (or its
  // money view) is visible. Week keeps the complete schedule so moving between
  // tabs never makes a hidden filter silently change the weekly picture.
  const [upNextFilterOpen, setUpNextFilterOpen] = useState(false);
  const upNextSourcesAvailable = useMemo(() => upNextSources(Object.values(sharedEvents)), [sharedEvents]);
  const upNextSourceIdsAvailable = useMemo(() => upNextSourceIds(upNextSourcesAvailable), [upNextSourcesAvailable]);
  useEffect(() => {
    // Keep a restored selection intact while shared calendars are still loading. Once
    // sources are available, prune calendars that genuinely disappeared, but avoid
    // writing an equivalent array on every render.
    if (upNextSelection === null || upNextSourcesAvailable.length === 0) return;
    const normalized = normalizeUpNextSelection(upNextSelection, upNextSourceIdsAvailable);
    const unchanged = Array.isArray(normalized)
      && Array.isArray(upNextSelection)
      && normalized.length === upNextSelection.length
      && normalized.every((id, index) => id === upNextSelection[index]);
    if (!unchanged) setUpNextSelection(normalized);
  }, [setUpNextSelection, upNextSelection, upNextSourceIdsAvailable, upNextSourcesAvailable.length]);
  const todayEvents = useMemo(() => filterUpNextEvents(events, upNextSelection), [events, upNextSelection]);
  const viewEvents = view === "week" ? events : todayEvents;

  const metrics = useMemo(
    () => computeWeek(viewEvents, goals, investmentProfile, weekAnchor, { rotationCycles, breaks }),
    [breaks, goals, investmentProfile, rotationCycles, viewEvents, weekAnchor]
  );
  const projection = useMemo(
    () => projectWealth(metrics.estHourlyPay, metrics.estCommission, investmentProfile),
    [metrics.estHourlyPay, metrics.estCommission, investmentProfile]
  );
  const moneySummary = useMemo(() => summarizeMoney(metrics.estPay, expenses, investmentProfile, viewEvents, goals.wage), [expenses, goals.wage, investmentProfile, metrics.estPay, viewEvents]);
  // Today's money snapshot is deliberately always THIS week (not the user's pay-schedule
  // period like biweekly/monthly) — same window as `metrics` above, so every number on this
  // page agrees. The full Money page is where period switching (weekly/biweekly/monthly) lives.
  const headlineMoney = useMemo(
    () => periodMoney(viewEvents, expenses, goals.wage, investmentProfile, "weekly", weekAnchor),
    [expenses, goals.wage, investmentProfile, viewEvents, weekAnchor]
  );
  const weekHealth = useMemo(() => {
    const expanded = expandEvents(viewEvents, now.startOf("day"), now.add(7, "day").endOf("day"), { rotationCycles, breaks }).filter((e) => !e.cancelled);
    return computeWeekHealth(metrics, goals, expanded, retention, breaks);
  }, [breaks, goals, metrics, now, retention, rotationCycles, viewEvents]);
  const healthyWeekPromptKeyRef = useRef("");
  useEffect(() => {
    if (view !== "week" || weekHealth.label !== "Healthy week") return;
    const key = `${weekAnchor.format("YYYY-MM-DD")}:${weekHealth.score}`;
    if (healthyWeekPromptKeyRef.current === key) return;
    healthyWeekPromptKeyRef.current = key;
    void import("../lib/referralPrompt").then((m) => m.maybeShowReferralPrompt("healthy_week"));
  }, [view, weekAnchor, weekHealth.label, weekHealth.score]);
  const firstWeekLoop = useMemo(() => {
    try {
      return buildFirstWeekLoop({ events: viewEvents, goals, persona, areas, metrics, checkIns, importJobs, onboardedAt, progress: retention, rotationCycles, breaks, now });
    } catch (err) {
      console.error("[HomeScreen] firstWeekLoop failed", err);
      return {
        day: 1,
        health: {
          score: 88,
          label: "Healthy week",
          summary: "Your week has room to breathe.",
          overloadedDays: 0,
          tightTransitions: 0,
          conflicts: 0,
          studyGap: 0,
          payForecast: 0,
          progressCount: 0,
          streak: 0,
          color: "#18e0c8",
        },
        actions: [],
      } satisfies FirstWeekLoop;
    }
  }, [areas, breaks, checkIns, goals, importJobs, metrics, now, onboardedAt, persona, retention, rotationCycles, viewEvents]);
  const launchConflicts = useMemo(() => {
    const launchEvents = expandEvents(viewEvents, now.startOf("day"), now.add(7, "day").endOf("day"), { rotationCycles, breaks })
      .filter((event) => !event.cancelled);
    return actionableConflicts(launchEvents, retention, now.valueOf());
  }, [breaks, now, rotationCycles, viewEvents, retention]);

  const [diag, setDiag] = useState<Diagnosis | null>(null);
  const reviewSignature = semanticScheduleSignature(viewEvents);
  const latestReviewSignature = useRef(reviewSignature);
  latestReviewSignature.current = reviewSignature;
  const [diagSourceSignature, setDiagSourceSignature] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const liveDiag = useMemo(
    () => buildWeeklyReviewDiagnosis({ events: viewEvents, goals, metrics, anchor: weekAnchor, now, retention }),
    [goals, metrics, now, viewEvents, weekAnchor, retention]
  );
  const reviewHasIgnoredOverlap = useMemo(() => enumerateConflicts(expandEvents(viewEvents, weekAnchor.startOf("week"), weekAnchor.endOf("week")))
    .some((pair) => areRelatedCourseEvents(pair.first, pair.second) || isConflictAlertSuppressed(retention, pair.first, pair.second, now.valueOf())), [viewEvents, weekAnchor, retention, now]);
  // A cached/generated prose review cannot reliably retract a specific warning.
  // Use the current, suppression-aware review for weeks with accepted overlaps.
  const reviewDiag = reviewHasIgnoredOverlap || diagSourceSignature !== reviewSignature ? liveDiag : diag || liveDiag;
  const diagCacheKey = useMemo(
    () => aiCacheKey(
      "diagnosis",
      viewEvents,
      language,
      `${weekAnchor.format("YYYY-MM-DD")}:${goals.sleepTarget}:${goals.studyTarget}:${goals.maxWorkHours}:${goals.commuteBuffer}:${goals.wage}:${calendarSync.enabled}:${calendarSync.auto}`,
    ),
    [calendarSync.auto, calendarSync.enabled, goals.commuteBuffer, goals.maxWorkHours, goals.sleepTarget, goals.studyTarget, goals.wage, language, viewEvents, weekAnchor]
  );

  // Guards that keep the weekly review from flickering or looping the (paid) analysis:
  // `diagInFlight` prevents stacking concurrent AI calls; `lastRunKey` records the last key we
  // already analyzed (or tried) so a transient key flip during a sync can't trigger an endless
  // re-analyze cycle.
  const diagInFlight = useRef(false);
  const lastRunKey = useRef<string | null>(null);

  const runDiagnosis = async (force = false) => {
    if (viewEvents.length === 0) return;
    if (reviewHasIgnoredOverlap) { setDiag(null); haptics.success(); return; }
    if (!force) {
      const cached = readAiCache<Diagnosis>(diagCacheKey);
      if (cached) {
        setDiag(cached);
        setDiagSourceSignature(reviewSignature);
        lastRunKey.current = diagCacheKey;
        return;
      }
    }
    if (diagInFlight.current) return; // never run two analyses at once
    diagInFlight.current = true;
    lastRunKey.current = diagCacheKey;
    setLoading(true);
    haptics.impact("medium");
    try {
      const d = await diagnoseWeek(metrics, viewEvents, goals, language, calendarSync);
      if (latestReviewSignature.current === reviewSignature) { setDiag(d); setDiagSourceSignature(reviewSignature); }
      writeAiCache(diagCacheKey, d);
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      setLoading(false);
      diagInFlight.current = false;
    }
  };

  // When the meaningful schedule changes, swap in a cached AI result if we have one. The live
  // review itself is local and deterministic, so syncing, laggy token refreshes, and calendar
  // acknowledgements can never trigger surprise AI spend or blank the card.
  useEffect(() => {
    if (!viewEvents.length) {
      setDiag(null);
      lastRunKey.current = null;
      return;
    }
    const cached = readAiCache<Diagnosis>(diagCacheKey);
    if (cached) {
      setDiag(cached);
      setDiagSourceSignature(reviewSignature);
      lastRunKey.current = diagCacheKey;
      return;
    }
    setDiag(null);
    lastRunKey.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagCacheKey, viewEvents.length]);

  const tryAdd = useCallback((e: Omit<SchedEvent, "id">) => {
    if (limits.activeEvents >= 0 && events.length >= limits.activeEvents) {
      haptics.warning();
      setPaywallContext(undefined);
      setPaywall(true);
      return false;
    }
    addEvent(e);
    // A real schedule item is a positive outcome, but review.ts applies the
    // install-age, session, and spacing guards before any native prompt.
    void import("../lib/review").then((m) => m.maybeRequestReviewAfterPositiveOutcome("event_created"));
    return true;
  }, [addEvent, events.length, limits.activeEvents]);

  const applyUpNextTaskPatch = useCallback((event: SchedEvent, patch: Pick<SchedEvent, "tasks">) => {
    if (!patch.tasks) return;

    if (isSharedEvent(event)) {
      if (!event.shareId || !canEditShared(event) || event.shareCapabilities?.tasks === false) {
        haptics.warning();
        return;
      }
      void proposeSharedEventEdit({ shareId: event.shareId, eventId: event.id, patch })
        .then(() => haptics.success())
        .catch(() => haptics.error());
      haptics.selection();
      return;
    }

    const recurring = (!!event.recurrence && event.recurrence !== "none") || (!!event.rotationCycleId && Number.isInteger(event.rotationDayIndex));
    const series = events.find((candidate) => candidate.id === event.id);
    if (recurring && series) {
      addEvent(detachedRecurringOccurrenceDraft(event, patch));
      updateEvent(series.id, detachRecurringOccurrencePatch(series, event.date));
    } else {
      updateEvent(event.id, patch);
    }
    haptics.selection();
  }, [addEvent, events, updateEvent]);

  const toggleUpNextTask = useCallback((event: SchedEvent, taskId: string, subtaskId?: string) => {
    const tasks = event.tasks || [];
    const nextTasks = tasks.map((task) => task.id === taskId
      ? subtaskId ? toggleSubtaskProgress(task, subtaskId) : toggleTaskProgress(task)
      : task);
    if (nextTasks.every((task, index) => task === tasks[index])) return;
    applyUpNextTaskPatch(event, { tasks: nextTasks });
  }, [applyUpNextTaskPatch]);

  const setUpNextTaskProgress = useCallback((event: SchedEvent, taskId: string, progress: number, subtaskId?: string) => {
    const tasks = (event.tasks || []).map((task) => {
      if (task.id !== taskId) return task;
      return subtaskId ? setSubtaskProgress(task, subtaskId, progress) : setTaskProgress(task, progress);
    });
    applyUpNextTaskPatch(event, { tasks });
  }, [applyUpNextTaskPatch]);

  // Insert a new event into the gap after `prev` (and before `next`, if any).
  // Seeds the editor with sensible times; the editor's conflict banner warns on tight/overlap.
  const onInsert = (prev?: SchedEvent, next?: SchedEvent) => {
    const start = prev?.end || "09:00";
    let endM = toMin(start) + 60;
    if (next?.start && toMin(next.start) > toMin(start)) endM = Math.min(endM, toMin(next.start));
    if (endM <= toMin(start)) endM = toMin(start) + 30;
    haptics.impact("light");
    setInsertSeed({ date: focusDay.format("YYYY-MM-DD"), start, end: fromMin(endM) });
  };

  const allUpcoming = useMemo(() => upcomingEvents(todayEvents, 2, { rotationCycles, breaks }, now), [breaks, now, rotationCycles, todayEvents]);
  const upcoming = useMemo(
    () => allUpcoming,
    [allUpcoming],
  );
  const [upNextIndex, setUpNextIndex] = useState(0);
  useEffect(() => {
    setUpNextIndex((index) => Math.min(index, Math.max(0, upcoming.length - 1)));
  }, [upcoming.length]);
  // When the current event changes (or the active event ends), restart the queue
  // at the event the user actually needs to see rather than leaving the carousel
  // stranded on the old numeric index.
  const upNextHeadKey = upcoming[0] ? `${upcoming[0].id}:${upcoming[0].date}:${upcoming[0].start}` : "empty";
  useEffect(() => setUpNextIndex(0), [upNextHeadKey]);
  const activeUpcomingEvent = upcoming[Math.min(upNextIndex, Math.max(0, upcoming.length - 1))];
  const upNextTaskEvent = activeUpcomingEvent && checklistTasks(activeUpcomingEvent).length ? activeUpcomingEvent : null;
  const commuteActiveIndex = useMemo(() => {
    const current = activeUpcomingEvent;
    if (!current) return 0;
    const index = allUpcoming.findIndex((event) => event.id === current.id && event.date === current.date && event.start === current.start);
    return index >= 0 ? index : 0;
  }, [activeUpcomingEvent, allUpcoming]);
  const focusISO = focusDay.format("YYYY-MM-DD");
  // The same local source selection controls every event-backed Today widget.
  // Filtering happens after shared visibility has been resolved, so this never
  // changes what is shared or hidden for the rest of the app.
  const dayEvents = todayEvents;
  // Wide enough to cover swipe range on the day view plus a full max-length span.
  const spanByDay = useMemo(
    () => buildMultiDaySpanIndex(dayEvents, now.subtract(75, "day").format("YYYY-MM-DD"), now.add(75, "day").format("YYYY-MM-DD")),
    [dayEvents, now],
  );
  const focusSpan = spanByDay.get(focusISO);
  const todaySpan = spanByDay.get(now.format("YYYY-MM-DD"));
  const focusDayEvents = useMemo(() => {
    return expandEvents(dayEvents, focusDay.startOf("day"), focusDay.endOf("day"), { rotationCycles, breaks })
      .filter((e) => e.date === focusISO)
      .sort((a, b) => compareEventTimes(a.start, b.start));
  }, [breaks, dayEvents, focusDay, focusISO, rotationCycles]);
  const classStudyPrompts = useMemo(() => completedLessonPrompts({
    events: focusDayEvents,
    courses,
    courseItems,
    flashcards,
    date: now.format("YYYY-MM-DD"),
    time: now.format("HH:mm"),
    nowMs,
  }), [courseItems, courses, flashcards, focusDayEvents, now, nowMs]);
  const hasUpcomingClass = focusDayEvents.some((event) => event.date === now.format("YYYY-MM-DD")
    && !!event.courseId && !event.cancelled && !event.allDay && !event.reminder
    && event.courseComponent !== "exam" && !event.done && !!event.end && event.end > now.format("HH:mm"));
  const studyPrompts = useMemo(() => {
    if (tier !== "free") return classStudyPrompts;
    if (hasUpcomingClass) return [];
    return freeDailyLessonPrompts(classStudyPrompts, flashcards, now.format("YYYY-MM-DD"), nowMs);
  }, [classStudyPrompts, flashcards, hasUpcomingClass, now, nowMs, tier]);
  const dailySampler = useMemo(() => dailyStudySamplerCards(flashcards, now.format("YYYY-MM-DD"), 3, nowMs), [flashcards, now, nowMs]);
  const focusCycleLabels = useMemo(
    () => rotationCycles.map((cycle) => cycleLabelForDate(rotationCycleWithBreaks(cycle, breaks), focusISO)).filter((label): label is string => !!label),
    [breaks, focusISO, rotationCycles],
  );
  // Split the day: timed blocks go in the list/Up-Next; all-day events & reminders
  // ride in the header bar above (the way Apple/Google calendars surface them).
  const focusDayTimed = useMemo(() => focusDayEvents.filter(isTimedEvent), [focusDayEvents]);
  const focusDayHeader = useMemo(() => focusDayEvents.filter((e) => !isTimedEvent(e) && !e.cancelled), [focusDayEvents]);
  // All-day events / reminders aren't timeline blocks, so they don't add to the day's load.
  const focusLoad = useMemo(() => focusDayEvents
    .filter((e) => !isReceivedSharedProjection(e) && !e.cancelled && !e.allDay && !e.reminder)
    .reduce((h, e) => h + durationH(e), 0), [focusDayEvents]);

  const periodLabel = () => {
    if (view === "week") {
      return periodOffset === 0 ? t("home.thisWeek") : `${weekAnchor.format("MMM D")} – ${weekAnchor.add(6, "day").format("MMM D")}`;
    }
    if (periodOffset === 0) return t("home.today");
    if (periodOffset === 1) return t("home.tomorrow");
    if (periodOffset === -1) return t("home.yesterday");
    return focusDay.format("ddd, MMM D");
  };

  const shiftPeriod = (dir: 1 | -1) => {
    swipeDir.current = dir;
    setPeriodOffset((o) => o + dir);
    haptics.selection();
  };
  const onHomeSwipe = (_: unknown, info: { offset: { x: number; y: number } }) => {
    const { x, y } = info.offset;
    if (Math.abs(x) < 72 || Math.abs(x) < Math.abs(y) * 1.35) return;
    shiftPeriod(x < 0 ? 1 : -1);
  };

  const resolveLaunchOverlap = useCallback((action: FirstWeekAction) => {
    if (action.intent !== "fixConflict" || action.target?.eventIds?.length !== 2 || !action.target.date) return null;
    const date = dayjs(action.target.date);
    const occurrences = expandEvents(viewEvents, date.startOf("day"), date.endOf("day"), { rotationCycles, breaks });
    return resolveOverlapPair(occurrences, action.target);
  }, [viewEvents, rotationCycles, breaks]);
  const discardLaunchAction = (id: string) => {
    const action = firstWeekLoop.actions.find((candidate) => candidate.id === id);
    const pair = action && resolveLaunchOverlap(action);
    if (pair) useStore.getState().discardOverlapSuggestion(pair.first, pair.second);
    else dismissRetentionAction(id);
  };
  const completeLaunchAction = (id: string) => {
    const action = firstWeekLoop.actions.find((candidate) => candidate.id === id);
    if (action?.intent === "fixConflict") discardLaunchAction(id);
    else markRetentionAction(id);
  };
  const runRetentionAction = useCallback((action: FirstWeekAction) => {
    haptics.impact(action.priority === "high" ? "heavy" : "medium");
    let completed = action.intent !== "reviewImport" && action.intent !== "fixConflict";
    if (action.intent === "reviewImport") onNavigate?.("import");
    if (action.intent === "payForecast" || (action.intent === "monthInsight" && action.target?.view === "money")) setView("money");
    if (action.intent === "widgets") setView("widgets");
    if (action.intent === "weeklyReview" || action.intent === "rebalance" || (action.intent === "monthInsight" && action.target?.view !== "money")) {
      setView("week");
      setPeriodOffset(0);
      if (action.target?.date) setDayDetail(action.target.date);
    }
    if (action.intent === "fixConflict") {
      const pair = resolveLaunchOverlap(action);
      if (pair) {
        if (areRelatedCourseEvents(pair.first, pair.second)) useStore.getState().combineEvents([pair.first, pair.second]);
        else setFixPair(pair);
      }
    }

    if (action.intent === "studyBlock" && action.target?.event) {
      // Open the editor pre-filled with the suggested slot so the user can see
      // where it lands and pick their own time before it's added.
      pendingStudyActionId.current = action.id;
      setInsertSeed(action.target.event);
      completed = false;
    } else if (action.intent === "commuteBuffer" && action.target?.event) {
      completed = tryAdd(action.target.event);
    }
    if (action.intent === "confirmToday" || action.intent === "checkIn") {
      setView("today");
      setPeriodOffset(0);
      // The check-in sheet is owned by CheckInCard. Tell it to open — without this
      // the "tune in" button only switched the tab and the user was stuck looking
      // at the card with nothing happening.
      if (action.intent === "checkIn") {
        // Defer so the view switch + CheckInCard mount completes before we tell it
        // to open — otherwise the listener may not be attached yet.
        setTimeout(() => window.dispatchEvent(new CustomEvent("fasti-open-checkin")), 50);
      }
    }
    if (completed) {
      markRetentionAction(action.id);
      haptics.success();
    }
  }, [breaks, events, markRetentionAction, onNavigate, rotationCycles, tryAdd, resolveLaunchOverlap]);

  const openStudyLesson = useCallback((request: StudyLessonOpenRequest) => {
    const { lesson, topics, generate, preview, count } = request;
    const focus: FlashcardFocus = topics.length
      ? { kind: "topics", label: topics.slice(0, 3).join(", "), topics, ...(lesson.lessonKey ? { lessonKey: lesson.lessonKey, lessonDate: lesson.event.date } : {}), ...(preview ? { preview: true } : {}), ...(tier === "pro" ? { detailLevel: "deep" as const } : {}) }
      : { kind: "all", label: t("flashcards.focusAll") };
    onNavigate?.("courses");
    // Course Hub is lazy-loaded. Retry the handoff until its listener confirms
    // receipt, so a slow first load doesn't drop the class-specific action.
    const requestId = `study-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let attempts = 0;
    let opened = false;
    let interval: number | null = null;
    const cleanup = () => {
      if (interval !== null) window.clearInterval(interval);
      window.removeEventListener("fasti-study-session-opened", onOpened);
    };
    const onOpened = (event: Event) => {
      if ((event as CustomEvent<{ requestId?: string }>).detail?.requestId === requestId) {
        opened = true;
        cleanup();
      }
    };
    const dispatch = () => {
      if (opened) return;
      attempts += 1;
      window.dispatchEvent(new CustomEvent("fasti-open-study-session", {
        detail: { requestId, courseId: lesson.course.id, focus, generate, preview, count },
      }));
      if (attempts >= 12) cleanup();
    };
    window.addEventListener("fasti-study-session-opened", onOpened);
    window.setTimeout(() => {
      dispatch();
      if (!opened && attempts < 12) interval = window.setInterval(dispatch, 180);
    }, 150);
  }, [onNavigate, t, tier]);

  // Tapping a conflict card's message (not its Fix button) jumps to where the clash is, so the
  // user can see the two events in context. The Fix button still opens the resolver via onAction.
  const locateRetentionAction = useCallback((action: FirstWeekAction) => {
    if (!action.target?.date) return;
    haptics.selection();
    setView("week");
    setPeriodOffset(0);
    setDayDetail(action.target.date);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ actionId?: string }>).detail;
      if (detail?.actionId) setRetentionLaunchAction(detail.actionId);
    };
    window.addEventListener("fasti-retention-action", handler);
    return () => window.removeEventListener("fasti-retention-action", handler);
  }, [setRetentionLaunchAction]);

  useEffect(() => {
    const handler = () => {
      setView("week");
      setPeriodOffset(0);
    };
    window.addEventListener("fasti-open-weekly-review", handler);
    return () => window.removeEventListener("fasti-open-weekly-review", handler);
  }, []);

  useEffect(() => {
    if (!openWeeklyReview) return;
    setView("week");
    setPeriodOffset(0);
  }, [openWeeklyReview]);

  useEffect(() => {
    if (!openCheckin) return;
    setView("today");
    setPeriodOffset(0);
    const id = window.setTimeout(() => window.dispatchEvent(new CustomEvent("fasti-open-checkin-sheet")), 60);
    return () => window.clearTimeout(id);
  }, [openCheckin]);

  const runRetentionActionRef = useRef(runRetentionAction) as MutableRefObject<typeof runRetentionAction>;
  runRetentionActionRef.current = runRetentionAction;

  useEffect(() => {
    const actionId = retentionLaunchActionId;
    if (!actionId) return;
    setRetentionLaunchAction(null);
    const st = useStore.getState();
    const metricsNow = computeWeek(st.events, st.goals, st.investmentProfile, undefined, { rotationCycles: st.rotationCycles, breaks: st.breaks });
    const loop = buildFirstWeekLoop({
      events: st.events,
      goals: st.goals,
      persona: st.persona,
      areas: st.areas,
      metrics: metricsNow,
      checkIns: st.checkIns,
      importJobs: st.importJobs,
      onboardedAt: st.onboardedAt,
      progress: st.retention,
      rotationCycles: st.rotationCycles,
      breaks: st.breaks,
    });
    const action = loop.actions.find((a) => a.id === actionId);
    if (action) runRetentionActionRef.current(action);
  }, [retentionLaunchActionId, setRetentionLaunchAction]);

  // The Today tab's reorderable / toggleable cards. Order + visibility come from
  // `todayCards` (customized in the Widgets tab). The timeline is structural and
  // always follows the cards, so the default reads Up Next → Launch Week → events.
  const renderTodayCard = (id: string) => {
    switch (id) {
      case "launch":
        return <FirstWeekLoopCard loop={firstWeekLoop} streakXpGain={streakXpGain} conflicts={launchConflicts} onAction={runRetentionAction} onComplete={completeLaunchAction} onDismiss={discardLaunchAction} onDismissCard={() => dismissTodayCard("launch")} onSnoozeConflict={snoozeConflictAlert} onNeverAskConflict={neverAskConflictAgain} onLocate={locateRetentionAction} onEditConflict={setDetailEvent} compact />;
      case "ring":
        return <TimeRing events={todayEvents} />;
      case "upnext": {
        const nextCard = upcoming.length > 0 ? (
          upNextTaskEvent ? (
            <MemoizedUpNextTaskAgenda
              event={upNextTaskEvent}
              events={upcoming}
              activeIndex={upNextIndex}
              onActiveIndexChange={setUpNextIndex}
              onOpen={setDetailEvent}
              onToggleTask={toggleUpNextTask}
              onSetProgress={setUpNextTaskProgress}
              onBoundary={refreshHomeClock}
            />
          ) : (
            <MemoizedUpNextCarousel events={upcoming} activeIndex={upNextIndex} onActiveIndexChange={setUpNextIndex} onEdit={setDetailEvent} onBoundary={refreshHomeClock} />
          )
        ) : (
          <UpNextFilterEmpty onOpen={() => setUpNextFilterOpen(true)} />
        );
        return (
          <div className="space-y-2">
            {nextCard}
            <CommuteCheck upcoming={allUpcoming} activeIndex={commuteActiveIndex} embedded />
          </div>
        );
      }
      case "money":
        return <MoneyTodayCard money={headlineMoney} onOpen={() => setView("money")} />;
      case "weekhealth":
        return <WeekHealthCard health={weekHealth} onOpen={() => setView("week")} />;
      case "pay":
        return <PayTodayCard metrics={metrics} locked={!limits.payForecast} onUpgrade={() => { haptics.warning(); setPaywallContext("moneyForecast"); setPaywall(true); }} onOpen={() => setView("money")} />;
      case "study":
        return <StudyTodayCard required={metrics.requiredStudy} target={goals.studyTarget} />;
      case "tips":
        return <RollingCard onAdd={tryAdd} events={todayEvents} />;
      case "goals":
        return <GoalsSection filter="event" title={t("goal.journeys")} />;
      case "review":
        return <DiagnosisCard diag={reviewDiag} loading={loading} />;
      case "pomodoro":
        return <PomodoroTodayCard onOpen={() => setPomodoroOpen(true)} />;
      default:
        return null;
    }
  };

  return (
    <div className="app-page app-page-home min-w-0 overflow-x-hidden pb-4">
      {/* Header sits in its own stacking layer above the swipeable content. */}
      <div className="relative z-20 mb-4 space-y-3">
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <h1 className="text-[25px] font-bold tracking-tight leading-tight">{t("home.today")}</h1>
          <p className="mt-0.5 text-[14px] font-medium" style={{ color: "var(--text-dim)" }}>{focusDay.format("dddd, MMM D")}</p>
          {focusCycleLabels.length > 0 && <div className="mt-1 flex flex-wrap gap-1.5">{focusCycleLabels.map((label) => <span key={label} className="px-2 py-0.5 rounded-full text-[11px] font-bold" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>{label}</span>)}</div>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div data-tour="tour-home-pomodoro-card">
            <PomodoroRingButton onOpen={() => setPomodoroOpen(true)} size={44} />
          </div>
          <Tap ariaLabel={view === "money" ? "Show schedule" : "Show money"} haptic="selection" onClick={() => setView(view === "money" ? "today" : "money")} className="relative w-11 h-11 rounded-full flex items-center justify-center overflow-hidden"
            style={{ background: view === "money" ? "var(--grad)" : "var(--fill)", border: "1px solid var(--card-border)" }}>
            <AnimatePresence mode="wait">
              <motion.span key={view === "money" ? "calendar" : "money"} initial={{ rotate: -90, opacity: 0, scale: 0.7 }} animate={{ rotate: 0, opacity: 1, scale: 1 }} exit={{ rotate: 90, opacity: 0, scale: 0.7 }} transition={spring} className="flex">
                {view === "money" ? <CalendarDays size={18} color="#fff" strokeWidth={2.5} /> : <DollarSign size={18} color="var(--accent-soft)" strokeWidth={2.5} />}
              </motion.span>
            </AnimatePresence>
          </Tap>
          <Tap ariaLabel="Refresh week" haptic="light" onClick={() => runDiagnosis(true)} className="glass w-11 h-11 rounded-full flex items-center justify-center">
            <motion.div animate={loading ? { rotate: 360 } : {}} transition={{ repeat: loading ? Infinity : 0, duration: 0.8, ease: "linear" }}>
              <RefreshCw size={18} color="var(--accent-soft)" />
            </motion.div>
          </Tap>
        </div>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <div data-tour="tour-home-view-tabs" className="grid grid-cols-2 flex-1 gap-1.5 p-1 rounded-2xl min-w-0" style={{ background: "var(--fill)" }}>
          {(["today", "week"] as const).map((v) => {
            const active = view === v;
            return (
              <Tap key={v} haptic="selection" onClick={() => setView(v)} className="min-w-0 relative py-2 px-1 rounded-xl text-[13px] font-semibold leading-tight overflow-hidden">
                {active && <motion.div layoutId="home-seg" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
                <span className="relative z-10 block truncate" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{v === "today" ? t("home.today") : t("home.week")}</span>
              </Tap>
            );
          })}
        </div>
        <Tap ariaLabel={t("widget.edit")} haptic="selection" onClick={() => setView("widgets")} className="relative w-11 h-11 rounded-full flex items-center justify-center shrink-0 overflow-hidden"
          style={{ background: view === "widgets" ? "var(--grad)" : "var(--fill)", border: "1px solid var(--card-border)" }}>
          <SlidersHorizontal size={18} color={view === "widgets" ? "#fff" : "var(--accent-soft)"} strokeWidth={2.5} />
        </Tap>
      </div>

      {/* day / week period navigator — swipe or tap the chevrons */}
      {swipeView && (
        <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 px-1">
          <Tap ariaLabel={view === "week" ? "Previous week" : "Previous day"} haptic="light" onClick={() => shiftPeriod(-1)} className="glass w-11 h-11 rounded-full flex items-center justify-center shrink-0">
            <ChevronLeft size={18} />
          </Tap>
          <div className="flex-1 flex flex-col items-center min-w-0 px-2">
            <span className="text-[14px] font-semibold truncate max-w-full">{periodLabel()}</span>
            {periodOffset !== 0 && (
              <Tap haptic="selection" onClick={() => { swipeDir.current = periodOffset > 0 ? -1 : 1; setPeriodOffset(0); }} className="text-[11.5px] font-semibold leading-tight" style={{ color: "var(--accent-soft)" }}>
                {view === "week" ? t("home.thisWeek") : t("home.today")}
              </Tap>
            )}
          </div>
          <Tap ariaLabel={view === "week" ? "Next week" : "Next day"} haptic="light" onClick={() => shiftPeriod(1)} className="glass w-11 h-11 rounded-full flex items-center justify-center shrink-0">
            <ChevronRight size={18} />
          </Tap>
        </div>
      )}
      {view === "today" && upNextSourcesAvailable.length > 0 && (
        <TodayEventFilterControl
          selection={upNextSelection}
          sources={upNextSourcesAvailable}
          onOpen={() => setUpNextFilterOpen(true)}
        />
      )}
      </div>

      {events.length === 0 && view !== "widgets" && view !== "money" ? (
        <EmptyState onAdd={() => { haptics.impact("medium"); setEditorOpen(true); }} onImport={() => onNavigate?.("import")} />
      ) : (
        <motion.div
          drag={swipeView ? "x" : false}
          dragControls={homeSwipeControls}
          dragListener={false}
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.18}
          dragMomentum={false}
          onPointerDown={(event) => {
            if (!swipeView) return;
            const target = event.target as HTMLElement;
            if (target.closest('[data-home-swipe-lock="true"], input[type="range"]')) return;
            homeSwipeControls.start(event);
          }}
          onDragEnd={onHomeSwipe}
          className="relative z-0 min-w-0 overflow-x-hidden"
          style={{ touchAction: "pan-y" }}
        >
        <AnimatePresence mode="wait" custom={swipeDir.current}>
          <motion.div
            key={`${view}-${periodOffset}`}
            custom={swipeDir.current}
            initial={false}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={swipeView ? { opacity: 0, x: swipeDir.current * -40 } : { opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
          >
            {view === "widgets" ? (
              <TodayCustomizer onNavigate={onNavigate} />
            ) : view === "money" ? (
              <MoneyView
                metrics={metrics}
                projection={projection}
                summary={moneySummary}
                headline={headlineMoney}
                events={todayEvents}
                years={investmentProfile.years}
                locked={!limits.payForecast}
                onUpgrade={() => { haptics.warning(); setPaywallContext("moneyForecast"); setPaywall(true); }}
                onEditShift={setEditingEvent}
                onNavigate={onNavigate}
              />
            ) : view === "today" ? (
              isToday ? (
                <MotionStack className="home-today-stack space-y-4">
                  <DailyHeader events={todayEvents} />
                  {!dismissedTodayCards.includes("study-review") && <StudyCompanionCard lessons={studyPrompts} dueCards={dailySampler} tier={tier} reportDay={now.format("YYYY-MM-DD")} onOpen={openStudyLesson} onOpenDailyMix={() => setStudyMixOpen(true)} onDismiss={() => {
                    trackAnalyticsEvent({ name: "study_companion_action", category: "feature", feature: "study_companion", screen: "home", target: "dismiss", meta: { action: "dismiss" } });
                    dismissTodayCard("study-review");
                  }} />}
                  {!notifPrefs.enabled && !reminderPromptDismissed && todayEvents.length > 0 ? (
                    <SmartReminderPrompt
                      onEnable={async () => {
                        const ok = await notifPermission();
                        setNotifPrefs({ enabled: ok, eventReminders: true, dailyCheckin: true, morningSummary: true });
                        ok ? haptics.success() : haptics.warning();
                      }}
                      onDismiss={() => dismissFeaturePrompt("smart-reminders-after-value")}
                    />
                  ) : null}
                  <MultiDaySpanBanner span={focusSpan} />
                  <AllDayReminderBar items={focusDayHeader} onOpen={setDetailEvent} />
                  {todayCards.filter((id) => id !== "launch" || !dismissedTodayCards.includes("launch")).map((id) => {
                    const card = renderTodayCard(id);
                    if (!card) return null;
                    const anchor = TODAY_CARD_TOUR_ANCHOR[id];
                    const renderedCard = anchor ? <div data-tour={anchor}>{card}</div> : card;
                    return <Fragment key={id}>{renderedCard}</Fragment>;
                  })}
                  <div className="relative">
                    <DayTimeRail dateISO={focusISO} events={focusDayTimed} />
                    <TodayList events={focusDayTimed} onEdit={setDetailEvent} onInsert={onInsert} onFix={(first, second) => setFixPair({ first, second })} />
                  </div>
                </MotionStack>
              ) : (
                <MotionStack className="space-y-4">
                  <div className="glass rounded-3xl px-5 py-4 flex items-center justify-between">
                    <div>
                      <div className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{focusDay.format("dddd")}</div>
                      <div className="text-[18px] font-bold">{focusDay.format("MMM D")}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[20px] font-bold tabular-nums" style={{ color: "var(--accent-soft)" }}>{focusDayEvents.length}</div>
                      <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{focusLoad > 0 ? t("home.dayLoad", { h: Math.round(focusLoad * 10) / 10 }) : t("cal.nothing")}</div>
                    </div>
                  </div>
                  <div className="-mt-1 flex justify-end px-1">
                    <WeatherChip dateISO={focusISO} variant="chip" />
                  </div>
                  <MultiDaySpanBanner span={focusSpan} />
                  <AllDayReminderBar items={focusDayHeader} onOpen={setDetailEvent} />
                  <TimeRing dateISO={focusISO} events={todayEvents} />
                  <div className="relative">
                    <DayTimeRail dateISO={focusISO} events={focusDayTimed} />
                    <TodayList events={focusDayTimed} onEdit={setDetailEvent} onInsert={onInsert} onFix={(first, second) => setFixPair({ first, second })} />
                  </div>
                </MotionStack>
              )
            ) : (
              <MotionStack className="space-y-4">
                {periodOffset === 0 && todayCards.includes("launch") && <FirstWeekLoopCard loop={firstWeekLoop} streakXpGain={streakXpGain} conflicts={launchConflicts} onAction={runRetentionAction} onComplete={completeLaunchAction} onDismiss={discardLaunchAction} onSnoozeConflict={snoozeConflictAlert} onNeverAskConflict={neverAskConflictAgain} onLocate={locateRetentionAction} onEditConflict={setDetailEvent} compact />}
                {periodOffset === 0 && <MultiDaySpanBanner span={todaySpan} />}
                <div className="glass rounded-3xl p-5 grid grid-cols-3 gap-2">
                  <Stat label={t("home.studyNeeded")} value={metrics.requiredStudy} suffix="h" color="var(--accent-soft)" />
                  <Stat label={t("home.workHours")} value={metrics.workHours} suffix="h" color="#18e0c8" />
                  <Stat label={t("home.weekLoad")} value={metrics.weeklyLoad} suffix="h" color="#ffb454" />
                </div>
                {periodOffset === 0 && <DiagnosisCard diag={reviewDiag} loading={loading} />}
                <WeekBars metrics={metrics} onPick={(d) => { setDayDetail(d); haptics.impact("light"); }} />
                {periodOffset === 0 && <CommentsSection />}
              </MotionStack>
            )}
          </motion.div>
        </AnimatePresence>
        </motion.div>
      )}

      <PostImportOffer onUpgrade={() => { setPaywallContext("calendarSync"); setPaywall(true); }}/>
      <EventEditor open={editorOpen} onClose={() => setEditorOpen(false)} onSave={tryAdd} />
      <EventEditor
        open={!!insertSeed}
        initial={insertSeed || undefined}
        onClose={() => { pendingStudyActionId.current = null; setInsertSeed(null); }}
        onSave={(e) => {
          if (tryAdd(e)) {
            if (pendingStudyActionId.current) {
              markRetentionAction(pendingStudyActionId.current);
              pendingStudyActionId.current = null;
              haptics.success();
            }
            setInsertSeed(null);
          }
        }}
      />
      <OverlapFixSheet
        open={!!fixPair}
        first={fixPair?.first}
        second={fixPair?.second}
        onClose={() => setFixPair(null)}
        onApplied={() => {
          if (fixPair) markRetentionAction(`ret:${conflictAlertKey(fixPair.first, fixPair.second)}`);
        }}
      />
      <EventDetailSheet event={detailEvent} onClose={() => setDetailEvent(null)} onEdit={(e) => { setDetailEvent(null); setEditingEvent(e); }} />
      <FlashcardReview
        open={studyMixOpen}
        courseName={t("studyCompanion.dailyMix")}
        cards={dailySampler}
        canGenerate={false}
        onClose={() => setStudyMixOpen(false)}
        onGenerate={() => undefined}
        onReview={(cardId, correct, reviewedAt) => reviewFlashcard(cardId, correct, reviewedAt)}
        sessionLimit={dailySampler.length}
      />
      <PomodoroTimer open={pomodoroOpen} onClose={() => setPomodoroOpen(false)} />
      <UpNextFilterSheet
        open={upNextFilterOpen}
        onClose={() => setUpNextFilterOpen(false)}
        sources={upNextSourcesAvailable}
        selection={upNextSelection}
        onSelectAll={() => setUpNextSelection(null)}
        onToggleSource={(sourceId) => setUpNextSelection(toggleUpNextSource(upNextSelection, sourceId, upNextSourceIdsAvailable))}
        title={view === "today" ? t("cal.filter") : undefined}
        sub={view === "today" ? t("home.upNextFilter.sub") : undefined}
        allHint={view === "today" ? t("home.upNextFilter.allHint") : undefined}
      />
      <DayDetailSheet date={dayDetail} onClose={() => setDayDetail(null)} onEditEvent={(ev) => { setDayDetail(null); setEditingEvent(ev); }} />
      <EventEditor
        open={!!editingEvent}
        onClose={() => setEditingEvent(null)}
        initial={editingEvent}
        onSave={(patch) => {
          if (editingEvent) {
            if (isSharedEvent(editingEvent)) {
              if (!canEditShared(editingEvent)) haptics.warning();
              else void proposeSharedEventEdit({ shareId: editingEvent.shareId, eventId: editingEvent.id, patch }).then(() => haptics.success()).catch(() => haptics.error());
            } else {
              updateEvent(editingEvent.id, patch);
            }
          }
          setEditingEvent(null);
        }}
        onDelete={editingEvent && !isSharedEvent(editingEvent) ? () => { deleteEvent(editingEvent.id); setEditingEvent(null); } : undefined}
      />
      <Paywall open={paywall} onClose={() => { setPaywall(false); setPaywallContext(undefined); }} highlight="plus" source="home" context={paywallContext} />
    </div>
  );
}

function retentionPhase(loop: FirstWeekLoop) {
  const launch = loop.day <= 7;
  const segmentCount = launch ? 7 : 6;
  const activeSegments = launch
    ? Math.min(loop.day, segmentCount)
    : Math.min(segmentCount, Math.max(1, Math.ceil(((loop.day - 7) / 23) * segmentCount)));
  const doneSegments = Math.min(activeSegments, Math.max(loop.health.progressCount, Math.min(loop.health.streak, activeSegments)));
  return {
    label: launch ? "Launch week" : "Momentum month",
    caption: launch ? `Day ${Math.min(loop.day, 7)} of 7` : `Day ${Math.min(loop.day, 30)} of 30`,
    segmentCount,
    activeSegments,
    doneSegments,
  };
}

export function FirstWeekLoopCard({
  loop,
  streakXpGain,
  onAction,
  onComplete,
  onDismiss,
  onDismissCard,
  onSnoozeConflict,
  onNeverAskConflict,
  onEditConflict,
  onLocate,
  conflicts,
  compact = false,
}: {
  loop: FirstWeekLoop;
  streakXpGain?: { amount: number; nonce: number } | null;
  onAction: (action: FirstWeekAction) => void;
  onComplete: (id: string) => void;
  onDismiss: (id: string) => void;
  onDismissCard?: () => void;
  onSnoozeConflict?: (key: string) => void;
  onNeverAskConflict?: (key: string) => void;
  onEditConflict?: (event: SchedEvent) => void;
  onLocate?: (action: FirstWeekAction) => void;
  conflicts?: ConflictPair[];
  compact?: boolean;
}) {
  const t = useT();
  const main = loop.actions[0];
  const [expanded, setExpanded] = useState(!compact);
  const rest = loop.actions.slice(1, 4);
  const phase = retentionPhase(loop);
  const [pendingDone, setPendingDone] = useState<Record<string, boolean>>({});
  const [removed, setRemoved] = useState(false);
  const [neverAskPromptOpen, setNeverAskPromptOpen] = useState(false);
  const doneTimers = useRef<Record<string, number>>({});
  const actionIdsKey = [main?.id, ...rest.map((a) => a.id)].filter(Boolean).join("\u001f");
  const neverAskKey = main?.target?.date && main.target.eventIds?.length === 2
    ? `conflict:${main.target.date}:${[...main.target.eventIds].sort().join(":")}`
    : "";
  const handleRemindTomorrow = () => {
    if (neverAskKey) onSnoozeConflict?.(neverAskKey);
  };
  const allConflictKeys = Array.from(new Set([...(conflicts || []).map((conflict) => conflict.key), neverAskKey].filter(Boolean)));
  const applyNeverAsk = (all: boolean) => {
    const keys = all ? allConflictKeys : (neverAskKey ? [neverAskKey] : []);
    keys.forEach((key) => onNeverAskConflict?.(key));
    setNeverAskPromptOpen(false);
  };
  const editConflictEvent = (event: SchedEvent) => {
    setNeverAskPromptOpen(false);
    onEditConflict?.(event);
  };

  const clearPendingDone = useCallback((id: string) => {
    const timer = doneTimers.current[id];
    if (timer) window.clearTimeout(timer);
    delete doneTimers.current[id];
    setPendingDone((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const toggleDone = useCallback((action: FirstWeekAction) => {
    if (pendingDone[action.id] || doneTimers.current[action.id]) {
      clearPendingDone(action.id);
      // The second tap is an explicit undo inside the one-second commit window.
      // A lighter impact makes it feel different from the forward completion cue.
      haptics.impact("light");
      return;
    }
    // Give the user immediate confirmation, then add the stronger success cue
    // when the action is actually committed below.
    haptics.impact("medium");
    setPendingDone((prev) => ({ ...prev, [action.id]: true }));
    doneTimers.current[action.id] = window.setTimeout(() => {
      delete doneTimers.current[action.id];
      onComplete(action.id);
      haptics.success();
      setPendingDone((prev) => {
        const next = { ...prev };
        delete next[action.id];
        return next;
      });
    }, 1000);
  }, [clearPendingDone, onComplete, pendingDone]);

  useEffect(() => {
    const visible = new Set(actionIdsKey.split("\u001f").filter(Boolean));
    for (const id of Object.keys(doneTimers.current)) {
      if (!visible.has(id)) clearPendingDone(id);
    }
  }, [actionIdsKey, clearPendingDone]);

  useEffect(() => () => {
    for (const timer of Object.values(doneTimers.current)) window.clearTimeout(timer);
    doneTimers.current = {};
  }, []);

  // Once the launch checklist has no actionable items left, let it leave the
  // Today stack instead of reserving a large block for a redundant "all clear".
  // The short delay gives the final checkmark/XP cue time to land first.
  if (removed) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={main ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: -8, scale: 0.96, height: 0, marginBottom: -16, paddingTop: 0, paddingBottom: 0 }}
      transition={main ? spring : { ...spring, delay: 0.9, duration: 0.5 }}
      onAnimationComplete={() => { if (!main) setRemoved(true); }}
      className="rounded-[24px] p-4 overflow-hidden relative"
      style={{
        background: "var(--card)",
        border: "1px solid var(--card-border)",
        boxShadow: "0 12px 30px -24px color-mix(in srgb, var(--accent) 45%, transparent)",
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 pt-0.5">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
              <Activity size={13} color="var(--accent-soft)" />
            </span>
            <div className="min-w-0 leading-tight">
              <div className="text-[13px] font-semibold">{phase.label}</div>
              {!compact && <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>{phase.caption}</div>}
            </div>
            {loop.health.streak > 0 && (() => {
              const tickedToday = loop.health.streakTickDate === dayjs().format("YYYY-MM-DD");
              const saved = tickedToday && (loop.health.streakState === "freeze" || loop.health.streakState === "break");
              return (
                <motion.span
                  key={`${loop.health.streak}:${loop.health.streakState || "steady"}`}
                  initial={tickedToday ? { opacity: 0, y: 7, scale: 0.55, rotate: saved ? -8 : 0 } : false}
                  animate={{ opacity: 1, y: 0, scale: saved ? [1, 1.12, 1] : 1, rotate: 0 }}
                  transition={saved ? { ...spring, times: [0, 0.55, 1] } : spring}
                  className="relative h-7 px-2 rounded-xl inline-flex items-center gap-1 text-[10.5px] font-black tabular-nums shrink-0"
                  style={{
                    background: saved ? "rgba(96,165,250,0.16)" : "rgba(251,146,60,0.14)",
                    color: saved ? "#60a5fa" : "#fb923c",
                    border: `1px solid ${saved ? "rgba(96,165,250,0.3)" : "rgba(251,146,60,0.26)"}`,
                  }}
                  aria-label={saved ? `${loop.health.streak} day streak saved` : `${loop.health.streak} day streak`}
                >
                  {saved ? <Snowflake size={12} /> : <Flame size={12} />}
                  {loop.health.streak}{saved ? " saved" : " day"}
                  <AnimatePresence>
                    {streakXpGain && (
                      <motion.span
                        key={streakXpGain.nonce}
                        initial={{ opacity: 0, y: 7, scale: 0.4 }}
                        animate={{ opacity: 1, y: -25, scale: 1 }}
                        exit={{ opacity: 0, y: -39, scale: 0.86 }}
                        transition={{ ...spring, opacity: { duration: 0.2 } }}
                        className="absolute left-1/2 -translate-x-1/2 top-0 whitespace-nowrap pointer-events-none px-2 py-1 rounded-full text-[10.5px] font-black"
                        style={{ background: "var(--grad)", color: "#fff", boxShadow: "0 8px 24px -10px var(--accent)" }}
                      >+{streakXpGain.amount} XP</motion.span>
                    )}
                  </AnimatePresence>
                </motion.span>
              );
            })()}
          </div>
          {expanded && <div className="text-[14px] leading-snug mt-2" style={{ color: "var(--text-dim)" }}>{loop.health.summary}</div>}
        </div>
        {onDismissCard && <Tap haptic="light" ariaLabel={t("common.close")} title={t("common.close")} onClick={onDismissCard} className="w-8 h-8 -mt-1 -mr-1 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
          <X size={14} />
        </Tap>}
      </div>
      {expanded && <p className="growth-secondary mt-2">{t("growth.scheduleEstimate", { n: loop.health.score })}</p>}
      {expanded && <div className="flex items-center gap-1 mt-4">
        {Array.from({ length: phase.segmentCount }).map((_, i) => {
          const active = i < phase.activeSegments;
          const done = i < phase.doneSegments;
          return (
            <motion.div
              key={i}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ ...spring, delay: i * 0.035 }}
              className="h-1 rounded-full flex-1 origin-left"
              style={{ background: done ? loop.health.color : active ? "var(--grad)" : "var(--fill-2)" }}
            />
          );
        })}
      </div>}

      {main ? (
        <motion.div
          whileHover={{ y: -2 }}
          animate={pendingDone[main.id] ? { scale: [1, 1.018, 1] } : { scale: 1 }}
          transition={pendingDone[main.id] ? { duration: 0.42, ease: "easeOut" } : spring}
          className="mt-4 border-t pt-4"
          style={{ borderColor: pendingDone[main.id] ? `color-mix(in srgb, ${main.accent} 48%, var(--card-border))` : "var(--card-border)" }}
        >
          <div className="flex items-start gap-3">
            {expanded && <RetentionActionCheckbox
              checked={!!pendingDone[main.id]}
              accent={main.accent}
              label={pendingDone[main.id] ? "Undo completion" : `Mark ${main.title} done`}
              onToggle={() => toggleDone(main)}
            />}
            <div className="w-9 h-9 flex items-center justify-center shrink-0" aria-hidden="true">
              <RetentionIcon action={main} />
            </div>
            <div className="flex-1 min-w-0">
              {onLocate && main.intent === "fixConflict" ? (
                <Tap haptic="light" onClick={() => onLocate(main)} className="w-full text-left">
                  <div className="text-[14px] font-bold leading-snug">{main.title}</div>
                  {expanded && <div className="text-[14px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{main.body}</div>}
                  <div className="text-[11px] font-bold mt-1 flex items-center gap-0.5" style={{ color: main.accent }}>{t("ui.showMe")} <ChevronRight size={12} /></div>
                </Tap>
              ) : (
                <>
                <div className="text-[14px] font-bold leading-snug">{main.title}</div>
                {expanded && <div className="text-[14px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{main.body}</div>}
                </>
              )}
              <PendingCompletionStatus visible={!!pendingDone[main.id]} accent={main.accent} />
            </div>
            {expanded && <Tap haptic="light" ariaLabel={t("common.close")} onClick={() => onDismiss(main.id)} className="w-11 h-11 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
              <X size={13} />
            </Tap>}
          </div>
          <Tap
            haptic="medium"
            onClick={() => onAction(main)}
            data-home-swipe-lock="true"
            className="mt-4 w-full py-2.5 rounded-xl text-[13px] font-bold flex items-center justify-center gap-2 text-white overflow-hidden relative"
            style={{ background: "var(--grad)" }}
          >
            <span className="relative z-10">{main.cta}</span>
            <ChevronRight className="relative z-10" size={15} />
          </Tap>
          {main.intent === "fixConflict" && <Tap haptic="light" onClick={() => onDismiss(main.id)} className="mt-2 w-full min-h-11 text-[12px]" style={{ color: "var(--text-dim)" }}>{t("calendar.discard")}</Tap>}
          {main.intent === "fixConflict" && main.target?.eventIds?.length === 2 && (onSnoozeConflict || onNeverAskConflict) && (
            <div className="mt-2 grid grid-cols-2 gap-2" data-home-swipe-lock="true">
              {onSnoozeConflict && <Tap haptic="light" onClick={handleRemindTomorrow} data-home-swipe-lock="true" className="py-2 rounded-xl text-[11.5px] font-semibold" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>{t("conflict.remindLater")}</Tap>}
              {onNeverAskConflict && <Tap haptic="light" onClick={() => setNeverAskPromptOpen(true)} data-home-swipe-lock="true" className="py-2 rounded-xl text-[11.5px] font-semibold" style={{ background: "transparent", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>{t("conflict.neverAsk")}</Tap>}
            </div>
          )}
        </motion.div>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring}
          className="mt-4 rounded-2xl p-3 flex items-center gap-3"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}
        >
          <motion.span
            aria-hidden
            animate={isAndroidNative ? { scale: 1 } : { scale: [1, 1.12, 1] }}
            transition={isAndroidNative ? { duration: 0 } : { repeat: Infinity, duration: 2.6, ease: "easeInOut" }}
            className="flex"
          >
            <CheckCircle2 size={18} color={loop.health.color} />
          </motion.span>
          <div>
            <div className="text-[14px] font-bold">{t("home.noUrgent")}</div>
            <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("home.openWeekly")}</div>
          </div>
        </motion.div>
      )}

      <Sheet open={neverAskPromptOpen} onClose={() => setNeverAskPromptOpen(false)} title="Never ask again?">
        <div className="space-y-3 pb-2">
          <div className="rounded-2xl p-3.5" style={{ background: "color-mix(in srgb, #60a5fa 10%, var(--bg-soft))", border: "1px solid color-mix(in srgb, #60a5fa 34%, var(--card-border))" }}>
            <div className="flex items-center gap-2 text-[13px] font-bold" style={{ color: "#60a5fa" }}>
              <AlertTriangle size={15} /> Conflict information
            </div>
            <div className="text-[12.5px] leading-relaxed mt-1.5" style={{ color: "var(--text-dim)" }}>
              These events overlap. Review the details below, or edit either event before choosing what to silence.
            </div>
          </div>
          {!!conflicts?.length && <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {conflicts.map((conflict) => (
              <div key={conflict.key} className="rounded-2xl p-3" style={{ background: "color-mix(in srgb, #ffb454 8%, var(--bg-soft))", border: "1px solid color-mix(in srgb, #ffb454 28%, var(--card-border))" }}>
                <div className="text-[12px] font-bold uppercase tracking-wide" style={{ color: "#ffb454" }}>
                  {dayjs(conflict.first.date).format("ddd, MMM D")} · {fmtMins(conflict.minutes)} overlap
                </div>
                <div className="mt-2 space-y-1.5">
                  {[conflict.first, conflict.second].map((event, eventIndex) => (
                    <div key={`${event.id}:${event.date}:${event.start}:${eventIndex}`} className="flex items-center gap-2 rounded-xl px-2.5 py-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-bold leading-snug truncate">{event.title}</div>
                        <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{fmtTime(event.start)}–{fmtTime(event.end)}</div>
                      </div>
                      {onEditConflict && <Tap haptic="light" onClick={() => editConflictEvent(event)} className="shrink-0 flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[11.5px] font-bold" style={{ background: "color-mix(in srgb, #60a5fa 15%, transparent)", border: "1px solid color-mix(in srgb, #60a5fa 38%, transparent)", color: "#60a5fa" }}>
                        <Pencil size={12} /> Edit
                      </Tap>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>}
          <div className="rounded-2xl p-3" style={{ background: "color-mix(in srgb, var(--accent) 7%, var(--bg-soft))", border: "1px solid color-mix(in srgb, var(--accent) 24%, var(--card-border))" }}>
            <div className="text-[11px] font-bold uppercase tracking-wide mb-2" style={{ color: "var(--accent-soft)" }}>Choose what to silence</div>
            <div className="space-y-2">
              <Tap haptic="light" onClick={() => applyNeverAsk(true)} className="w-full rounded-xl p-3 text-left" style={{ background: "color-mix(in srgb, #fb923c 12%, var(--fill))", border: "1px solid color-mix(in srgb, #fb923c 38%, var(--card-border))", color: "#fb923c" }}>
                <div className="text-[14px] font-bold">All found conflicts</div>
                <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>Never show these conflict warnings again.</div>
              </Tap>
              <Tap haptic="light" onClick={() => applyNeverAsk(false)} className="w-full rounded-xl p-3 text-left text-white" style={{ background: "var(--grad)", border: "1px solid color-mix(in srgb, var(--accent) 55%, transparent)" }}>
                <div className="text-[14px] font-bold">Just this conflict</div>
                <div className="text-[12px] mt-0.5" style={{ color: "rgba(255,255,255,0.76)" }}>Continue with the next warning.</div>
              </Tap>
            </div>
          </div>
          <Tap haptic="light" onClick={() => setNeverAskPromptOpen(false)} className="w-full py-2.5 rounded-2xl text-[13px] font-semibold text-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
            {t("common.cancel")}
          </Tap>
        </div>
      </Sheet>

      {expanded && rest.length > 0 && (
        <div className="mt-2 grid gap-2">
          {rest.map((a) => (
            <motion.div
              key={a.id}
              layout
              animate={pendingDone[a.id] ? { scale: [1, 1.012, 1] } : { scale: 1 }}
              transition={pendingDone[a.id] ? { duration: 0.38, ease: "easeOut" } : spring}
              className="w-full rounded-2xl px-3 py-2.5 flex items-center gap-2 text-left"
              style={{ background: pendingDone[a.id] ? `color-mix(in srgb, ${a.accent} 11%, var(--fill))` : "color-mix(in srgb, var(--fill) 72%, transparent)", border: pendingDone[a.id] ? `1px solid color-mix(in srgb, ${a.accent} 42%, var(--card-border))` : "1px solid var(--card-border)", boxShadow: pendingDone[a.id] ? `0 8px 22px -18px ${a.accent}` : "none" }}
            >
              <RetentionActionCheckbox
                checked={!!pendingDone[a.id]}
                accent={a.accent}
                small
                label={pendingDone[a.id] ? "Undo completion" : `Mark ${a.title} done`}
                onToggle={() => toggleDone(a)}
              />
              <Tap
                haptic="light"
                onClick={() => onAction(a)}
                className="flex-1 min-w-0 flex items-center gap-2 text-left"
              >
                <RetentionIcon action={a} size={14} />
                <span
                  className="flex-1 min-w-0 text-[12.5px] font-semibold leading-snug"
                  style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
                >
                  {a.title}
                </span>
                <span className="text-[11px] font-semibold shrink-0" style={{ color: "var(--accent-soft)" }}>{a.cta}</span>
              </Tap>
            </motion.div>
          ))}
        </div>
      )}
      {compact && <Tap className="w-full min-h-11 mt-2 text-sm font-semibold" ariaExpanded={expanded} onClick={() => setExpanded((value) => !value)}>{t(expanded ? "growth.lessDetail" : "growth.moreDetail")}</Tap>}
    </motion.div>
  );
}

function RetentionIcon({ action, size = 18 }: { action: FirstWeekAction; size?: number }) {
  const color = action.accent;
  if (action.icon === "alert") return <AlertTriangle size={size} color={color} />;
  if (action.icon === "car") return <Car size={size} color={color} />;
  if (action.icon === "pay") return <DollarSign size={size} color={color} />;
  if (action.icon === "study") return <BookOpen size={size} color={color} />;
  if (action.icon === "check") return <CheckCircle2 size={size} color={color} />;
  if (action.icon === "widget") return <Target size={size} color={color} />;
  if (action.icon === "calendar") return <CalendarDays size={size} color={color} />;
  return <Target size={size} color={color} />;
}

function PendingCompletionStatus({ visible, accent }: { visible: boolean; accent: string }) {
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div
          key="completion-pending"
          initial={{ opacity: 0, height: 0, y: -4 }}
          animate={{ opacity: 1, height: "auto", y: 0 }}
          exit={{ opacity: 0, height: 0, y: -4 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          className="text-[11px] font-bold mt-1.5 flex items-center gap-1 overflow-hidden"
          style={{ color: accent }}
          aria-live="polite"
        >
          {isAndroidNative ? <RefreshCw size={11} aria-hidden="true" /> : (
            <motion.span aria-hidden animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: "linear" }} className="flex">
              <RefreshCw size={11} />
            </motion.span>
          )}
          Completion pending
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function RetentionActionCheckbox({
  checked,
  accent,
  label,
  onToggle,
  small = false,
}: {
  checked: boolean;
  accent: string;
  label: string;
  onToggle: () => void;
  small?: boolean;
}) {
  return (
    <Tap
      haptic="none"
      onClick={onToggle}
      role="checkbox"
      aria-checked={checked}
      ariaLabel={label}
      animate={checked ? { scale: [1, 1.12, 1], rotate: [0, -3, 2, 0] } : { scale: 1, rotate: 0 }}
      transition={{ duration: 0.42, ease: "easeOut" }}
      className={`${small ? "w-6 h-6 rounded-lg" : "w-8 h-8 rounded-xl mt-1"} shrink-0 flex items-center justify-center relative overflow-hidden`}
      style={{
        background: checked ? `color-mix(in srgb, ${accent} 82%, var(--accent))` : "var(--fill-2)",
        border: checked ? "1px solid transparent" : `1.5px solid color-mix(in srgb, ${accent} 72%, var(--card-border))`,
        color: checked ? "#fff" : accent,
      }}
    >
      {checked && <motion.span aria-hidden className="absolute inset-0 rounded-[inherit]" initial={{ opacity: 0, scale: 0.55 }} animate={{ opacity: [0, 0.7, 0], scale: [0.62, 1.25, 1.42] }} transition={{ duration: 0.62, ease: "easeOut" }} style={{ border: `1.5px solid ${accent}` }} />}
      {checked && <motion.span aria-hidden className="absolute inset-[2px] rounded-[inherit]" initial={{ rotate: -90, opacity: 0.35 }} animate={{ rotate: 270, opacity: [0.35, 0.95, 0.35] }} transition={{ duration: 1, ease: "linear" }} style={{ border: `2px solid transparent`, borderTopColor: "rgba(255,255,255,0.9)", borderRightColor: "rgba(255,255,255,0.35)" }} />}
      <AnimatePresence initial={false} mode="wait">
        {checked && (
          <motion.span key="checked" aria-hidden initial={{ scale: 0.2, opacity: 0, rotate: -18 }} animate={{ scale: [0.2, 1.22, 1], opacity: 1, rotate: 0 }} exit={{ scale: 0.35, opacity: 0, rotate: 18 }} transition={{ duration: 0.34, ease: "easeOut" }} className="flex relative z-10">
            <Check size={small ? 13 : 16} color="#fff" strokeWidth={3.2} />
          </motion.span>
        )}
      </AnimatePresence>
    </Tap>
  );
}

function SmartReminderPrompt({ onEnable, onDismiss }: { onEnable: () => Promise<void>; onDismiss: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const enable = async () => {
    if (busy) return;
    setBusy(true);
    haptics.impact("medium");
    try {
      await onEnable();
    } finally {
      setBusy(false);
    }
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="rounded-3xl p-4 overflow-hidden relative"
      style={{
        background: "linear-gradient(135deg, color-mix(in srgb,#38bdf8 16%,transparent), var(--card))",
        border: "1px solid color-mix(in srgb,#38bdf8 32%,transparent)",
      }}
    >
      {!isAndroidNative && <motion.span aria-hidden className="absolute inset-y-0 w-20" animate={{ x: ["-130%", "520%"] }} transition={{ repeat: Infinity, repeatDelay: 2, duration: 1.5, ease: "easeInOut" }} style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.2), transparent)" }} />}
      <div className="relative z-10 flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb,#38bdf8 20%,transparent)" }}>
          <BellRing size={18} color="#38bdf8" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-bold">{t("home.smartReminders")}</div>
          <div className="text-[12.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>
              {t("home.smartRemindersBody")}
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            <Tap haptic="medium" disabled={busy} onClick={enable} className="px-4 py-2 rounded-xl text-[12.5px] font-bold text-white flex items-center gap-2" style={{ background: "var(--grad)" }}>
              {busy ? <Spinner size={13} /> : <BellRing size={13} />} {t("common.enable")}
            </Tap>
            <Tap haptic="light" onClick={() => { onDismiss(); haptics.selection(); }} className="px-4 py-2 rounded-xl text-[12.5px] font-bold" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              {t("common.later")}
            </Tap>
          </div>
        </div>
        <Tap haptic="light" onClick={() => { onDismiss(); haptics.selection(); }} className="w-7 h-7 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
          <X size={13} />
        </Tap>
      </div>
    </motion.div>
  );
}

// ── Today-tab money / dashboard cards (customizable via the Widgets tab) ──────

function TodayCardFrame({ children, accent, onClick }: { children: React.ReactNode; accent?: string; onClick?: () => void }) {
  return (
    <Tap haptic={onClick ? "light" : "none"} onClick={onClick} className="w-full text-left rounded-3xl p-4 block glass" style={{ border: accent ? `1px solid ${accent}55` : undefined }}>
      {children}
    </Tap>
  );
}
function TodayCardLabel({ icon: Icon, text, color }: { icon: typeof Activity; text: string; color?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <Icon size={13} color={color || "var(--text-dim)"} />
      <span className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: color || "var(--text-dim)" }}>{text}</span>
    </div>
  );
}

function MoneyTodayCard({ money, onOpen }: { money: PeriodMoney; onOpen: () => void }) {
  const t = useT();
  const net = Math.round(money.net);
  return (
    <TodayCardFrame onClick={onOpen}>
      <TodayCardLabel icon={Wallet} text={`${t("money.title")} · ${t("home.thisWeek")}`} />
      <div className="flex items-end gap-5 mt-2">
        <div>
          <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("money.takeHome")}</div>
          <div className="text-[20px] font-bold tabular-nums" style={{ color: "#4ade80" }}>${Math.round(money.takeHome)}</div>
        </div>
        <div>
          <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("money.expenses")}</div>
          <div className="text-[20px] font-bold tabular-nums" style={{ color: "#ff6b6b" }}>${Math.round(money.expenses)}</div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("money.net")}</div>
          <div className="text-[20px] font-bold tabular-nums" style={{ color: net >= 0 ? "var(--accent-soft)" : "#ff6b6b" }}>{net >= 0 ? "+" : "−"}${Math.abs(net)}</div>
        </div>
      </div>
    </TodayCardFrame>
  );
}

function WeekHealthCard({ health, onOpen }: { health: ReturnType<typeof computeWeekHealth>; onOpen: () => void }) {
  return (
    <TodayCardFrame accent={health.color} onClick={onOpen}>
      <div className="flex items-center gap-4">
        <MiniRing pct={health.score} color={health.color} />
        <div className="min-w-0">
          <TodayCardLabel icon={Activity} text="Week health" color={health.color} />
          <div className="text-[16px] font-bold mt-1">{health.label}</div>
          <div className="text-[12.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{health.summary}</div>
        </div>
      </div>
    </TodayCardFrame>
  );
}

function PayTodayCard({ metrics, locked, onUpgrade, onOpen }: { metrics: ReturnType<typeof computeWeek>; locked: boolean; onUpgrade: () => void; onOpen: () => void }) {
  const t = useT();
  if (locked) {
    return (
      <TodayCardFrame onClick={onUpgrade}>
        <TodayCardLabel icon={DollarSign} text={t("widget.pay")} />
        <div className="flex items-center gap-1.5 mt-1 text-[14px] font-semibold" style={{ color: "var(--text-dim)" }}><Lock size={15} /> {t("settings.locked")}</div>
      </TodayCardFrame>
    );
  }
  return (
    <TodayCardFrame onClick={onOpen}>
      <TodayCardLabel icon={DollarSign} text={t("widget.pay")} />
      <div className="flex items-end gap-2 mt-1">
        <span className="text-3xl font-bold" style={{ color: "#4ade80" }}>${Math.round(metrics.estPay)}</span>
        <span className="text-[13px] mb-1" style={{ color: "var(--text-dim)" }}>· {metrics.workHours}h</span>
      </div>
    </TodayCardFrame>
  );
}

function StudyTodayCard({ required, target }: { required: number; target: number }) {
  const t = useT();
  return (
    <TodayCardFrame>
      <TodayCardLabel icon={BookOpen} text={t("widget.study")} />
      <div className="flex items-end gap-2 mt-1">
        <span className="text-3xl font-bold" style={{ color: "var(--accent-soft)" }}>{required}h</span>
        <span className="text-[13px] mb-1" style={{ color: "var(--text-dim)" }}>/ {target}h {t("widget.target")}</span>
      </div>
    </TodayCardFrame>
  );
}

function PomodoroTodayCard({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const timer = useStore((s) => s.pomodoroTimer);
  const active = timer.status === "running" || timer.status === "paused";
  const now = usePomodoroNow(timer.status === "running");
  const isBreak = timer.phase !== "work";
  const remaining = remainingTime(timer, now);
  const progress = active && timer.phaseDurationMs > 0 ? Math.round(Math.max(0, Math.min(1, 1 - remaining / timer.phaseDurationMs)) * 100) : 0;
  const seconds = Math.max(0, Math.ceil(remaining / 1000));
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const phaseLabel = timer.phase === "work" ? t("pomodoro.work") : timer.phase === "shortBreak" ? t("pomodoro.shortBreak") : t("pomodoro.longBreak");

  return (
    <TodayCardFrame accent={active ? (isBreak ? "#34d399" : "var(--accent)") : undefined} onClick={onOpen}>
      <div className="flex items-center gap-4">
        {active ? <MiniRing pct={progress} color={isBreak ? "#34d399" : "var(--accent)"} /> : (
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
            <TimerReset size={24} color="var(--accent-soft)" />
          </div>
        )}
        <div className="min-w-0">
          <TodayCardLabel icon={isBreak && active ? Coffee : TimerReset} text={t("tcard.pomodoro")} color={active ? (isBreak ? "#34d399" : "var(--accent-soft)") : undefined} />
          {active ? (
            <>
              <div className="text-[20px] font-black tabular-nums mt-1">{clock}</div>
              <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{phaseLabel}{timer.status === "paused" ? ` · ${t("pomodoro.pause")}` : ""}</div>
            </>
          ) : (
            <div className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>{t("pomodoro.start")}</div>
          )}
        </div>
      </div>
    </TodayCardFrame>
  );
}

function MiniRing({ pct, color }: { pct: number; color: string }) {
  const size = 56, stroke = 6, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--fill-2)" strokeWidth={stroke} />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c - (c * Math.min(100, pct)) / 100 }} transition={spring} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center text-[13px] font-bold" style={{ color }}>{pct}%</div>
    </div>
  );
}

function MoneyView({
  metrics,
  projection,
  summary,
  headline,
  events: providedEvents,
  years,
  locked,
  onUpgrade,
  onEditShift,
  onNavigate,
}: {
  metrics: ReturnType<typeof computeWeek>;
  projection: ReturnType<typeof projectWealth>;
  summary: ReturnType<typeof summarizeMoney>;
  headline: PeriodMoney;
  events?: SchedEvent[];
  years: number;
  locked: boolean;
  onUpgrade: () => void;
  onEditShift: (event: SchedEvent) => void;
  onNavigate?: (t: any) => void;
}) {
  const t = useT();
  const addExpense = useStore((s) => s.addExpense);
  const updateExpense = useStore((s) => s.updateExpense);
  const deleteExpense = useStore((s) => s.deleteExpense);
  const visibleEvents = useStore(selectVisibleEvents);
  const events = providedEvents ?? visibleEvents;
  const wage = useStore((s) => s.goals.wage);
  const profile = useStore((s) => s.investmentProfile);
  const debts = useStore((s) => s.debts);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseFlow, setExpenseFlow] = useState<"income" | "expense">("expense");
  const [expenseEditing, setExpenseEditing] = useState<Expense | null>(null);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalEditing, setGoalEditing] = useState<Goal | null>(null);
  const [paySettingsOpen, setPaySettingsOpen] = useState(false);

  const openExpense = (flow: "income" | "expense", editing: Expense | null) => {
    setExpenseEditing(editing);
    setExpenseFlow(editing?.flow || flow);
    setExpenseOpen(true);
  };

  const dsum = useMemo(() => debtSummary(debts), [debts]);
  const aff = useMemo(() => affordability(summary, dsum.monthlyToward), [summary, dsum.monthlyToward]);
  const health = useMemo(() => moneyHealth(summary, dsum, aff), [summary, dsum, aff]);
  const paydays = useMemo(
    () => (profile.paySchedule?.enabled ? upcomingPaydays(profile.paySchedule, events, wage, profile, 4) : []),
    [profile, events, wage]
  );
  const takeHomeRate = Math.round(Math.max(0, 100 - summary.projectedPayCutPct));

  return (
    <>
    <MotionStack className="space-y-4">
      <FeatureInfoPrompt active open={paySettingsOpen} onClose={() => setPaySettingsOpen(false)} />
      <div className="flex items-center justify-between gap-3 px-1">
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>
          {t("home.thisWeek")} · {t("money.title")}
        </span>
        {onNavigate && (
          <Tap haptic="light" onClick={() => onNavigate("money")} className="flex items-center gap-1 text-[12px] font-semibold shrink-0" style={{ color: "var(--accent-soft)" }}>
            {t("home.openMoneyPage")} <ChevronRight size={13} />
          </Tap>
        )}
      </div>
      {!locked && <MoneyHealthCard health={health} />}
      <div className="glass rounded-3xl p-5 grid grid-cols-3 gap-2">
        {locked ? (
          <Tap haptic="light" onClick={onUpgrade} className="flex flex-col items-start">
            <span className="text-2xl font-bold flex items-center gap-1" style={{ color: "var(--text-dim)" }}><Lock size={16} /></span>
            <span className="text-xs mt-0.5" style={{ color: "var(--text-dim)" }}>{t("home.estPay")}</span>
          </Tap>
        ) : (
        <Stat label={t("money.takeHome")} value={Math.round(headline.takeHome)} suffix="$" color="#4ade80" />
        )}
        <Stat label={t("money.expenses")} value={Math.round(headline.expenses)} suffix="$" color="#ff6b6b" />
        <Stat label={t("money.net")} value={Math.round(headline.net)} suffix="$" color="var(--accent-soft)" />
      </div>

      {!locked && <PaydaysCard paydays={paydays} schedule={profile.paySchedule} />}
      {!locked && <DebtsCard debts={debts} summary={dsum} />}
      <MoneyCalendar
        events={events}
        locked={locked}
        onUpgrade={onUpgrade}
        onEditShift={(id) => {
          const event = events.find((x) => x.id === id);
          if (event) onEditShift(event);
        }}
        onEditExpense={(id) => {
          const expense = useStore.getState().expenses.find((x) => x.id === id);
          if (!expense) return;
          openExpense(expense.flow || "expense", expense);
        }}
        onAddExpense={() => openExpense("expense", null)}
        onAddIncome={() => openExpense("income", null)}
        onEditGoal={(goal) => {
          setGoalEditing(goal);
          setGoalOpen(true);
        }}
        onAddGoal={() => {
          setGoalEditing(null);
          setGoalOpen(true);
        }}
      />
      <div className="glass rounded-3xl p-4">
        <div className="rounded-2xl p-3 flex items-center justify-between gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div>
            <div className="text-[12px] font-semibold">{t("money.payCut")}</div>
            <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>
              {summary.learnedPayCutPct == null ? t("money.cutProjected") : t("money.cutLearned")}
            </div>
          </div>
          <div className="text-[20px] font-bold tabular-nums" style={{ color: "var(--accent-soft)" }}>~{takeHomeRate}%</div>
        </div>
      </div>
      {locked ? (
        <Tap haptic="light" onClick={onUpgrade} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-white" style={{ background: "var(--grad)" }}>
          {t("common.upgrade")} · {t("perk.payForecast")}
        </Tap>
      ) : (
        <>
          <InvestmentCard projection={projection} years={years} commission={metrics.estCommission} />
          <Tap haptic="light" onClick={() => setPaySettingsOpen(true)} className="w-full py-3 rounded-2xl text-[13px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
            {t("invest.adjust")}
          </Tap>
        </>
      )}
    </MotionStack>
    <ExpenseSheet open={expenseOpen} onClose={() => { setExpenseOpen(false); setExpenseEditing(null); }} initial={expenseEditing} initialFlow={expenseFlow}
      onSave={(e) => { if (expenseEditing) updateExpense(expenseEditing.id, e); else addExpense(e); haptics.success(); }}
      onDelete={expenseEditing ? () => { deleteExpense(expenseEditing.id); haptics.warning(); } : undefined} />
    <GoalEditor open={goalOpen} onClose={() => { setGoalOpen(false); setGoalEditing(null); }} initial={goalEditing} />
    </>
  );
}

function InvestmentCard({
  projection,
  years,
  commission,
}: {
  projection: ReturnType<typeof projectWealth>;
  years: number;
  commission: number;
}) {
  const t = useT();
  return (
    <div className="glass rounded-3xl p-5">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, #4ade80 18%, transparent)" }}>
          <TrendingUp size={20} color="#4ade80" />
        </div>
        <div className="flex-1">
          <div className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("invest.title")}</div>
          <div className="mt-1 text-3xl font-bold tabular-nums" style={{ color: "#4ade80" }}>
            ${Math.round(projection.expectedWealth).toLocaleString()}
          </div>
          <div className="text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>
            {t("invest.expectedIn", { years })}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 mt-4">
        <MiniMoney label={t("invest.weekly")} value={projection.weeklyContribution} />
        <MiniMoney label={t("editor.commission")} value={commission} />
        <MiniMoney label={t("invest.gain")} value={projection.investmentGain} />
      </div>
      <p className="text-[11px] leading-relaxed mt-3" style={{ color: "var(--text-dim)" }}>{t("invest.disclaimer")}</p>
    </div>
  );
}

function MiniMoney({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="text-[15px] font-bold tabular-nums">${Math.round(value).toLocaleString()}</div>
      <div className="text-[10px] mt-0.5" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

/* ─────────────────────────── Rolling suggestions (stops + planner recommendations + tips) */
type RollItem =
  | { kind: "stop"; stop: StopSuggestion }
  | { kind: "tip"; tipKey: string };

function RollingCard({ onAdd, events: providedEvents }: { onAdd: (e: Omit<SchedEvent, "id">) => void; events?: SchedEvent[] }) {
  const t = useT();
  const visibleEvents = useStore(selectVisibleEvents);
  const events = providedEvents ?? visibleEvents;
  const addEvent = useStore((s) => s.addEvent);
  const addLink = useStore((s) => s.addLink);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [idx, setIdx] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stops = useMemo(() => suggestStops(events).filter((s) => !dismissed.has(s.id)), [events, dismissed]);
  // Schedule-aware local stops and translated tips remain available offline.
  // AI coaching is requested explicitly through the planner/weekly review.
  const items: RollItem[] = useMemo(() => [
    ...stops.map((s) => ({ kind: "stop", stop: s }) as RollItem),
    ...TIP_KEYS.map((k) => ({ kind: "tip", tipKey: k }) as RollItem),
  ], [stops]);

  useEffect(() => {
    // The Android WebView already has enough work during gesture-heavy
    // screens. Keep the carousel available, but let Android users advance it
    // deliberately instead of waking React every 6.5 seconds in the Home
    // background.
    if (isAndroidNative || items.length <= 1) return;
    timer.current = setInterval(() => setIdx((i) => (i + 1) % items.length), 6500);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [items.length]);

  useEffect(() => { if (idx >= items.length) setIdx(0); }, [items.length, idx]);

  const goto = (i: number) => {
    haptics.selection();
    setIdx((i + items.length) % items.length);
    if (timer.current) clearInterval(timer.current);
    if (!isAndroidNative) timer.current = setInterval(() => setIdx((p) => (p + 1) % items.length), 6500);
  };

  const addStop = (s: StopSuggestion) => {
    const id = addEvent({ title: s.label, category: s.category, date: s.date, start: s.start, end: s.end, location: s.place || "", recurrence: "none" });
    if (!id) return;
    addLink(s.destId, id, "related", "user", `${s.label} before ${s.destTitle}`);
    haptics.success();
    setDismissed((d) => new Set(d).add(s.id));
  };

  if (items.length === 0) return null;
  const item = items[Math.min(idx, items.length - 1)];

  return (
    <div>
      <div className="flex items-center gap-2 mb-2 px-1">
        <Target size={15} color="var(--accent-soft)" />
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("coach.forYou")}</span>
      </div>
      <div className="relative" style={{ minHeight: 132 }}>
        <AnimatePresence mode="wait">
          <motion.div key={idx} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.28 }}
            drag="x" dragConstraints={{ left: 0, right: 0 }} dragElastic={0.18}
            onDragEnd={(_, info) => { if (info.offset.x < -60) goto(idx + 1); else if (info.offset.x > 60) goto(idx - 1); }}>
            {item.kind === "stop" ? <StopCard s={item.stop} onAdd={() => addStop(item.stop)} onDismiss={() => setDismissed((d) => new Set(d).add(item.stop.id))} />
              : <TipCard tipKey={item.tipKey} />}
          </motion.div>
        </AnimatePresence>
      </div>
      {items.length > 1 && (
        <div className="flex justify-center gap-1.5 mt-2.5">
          {items.map((_, i) => (
            <Tap key={i} haptic="selection" onClick={() => goto(i)} className="p-1">
              <div className="rounded-full transition-all" style={{ width: i === idx ? 16 : 6, height: 6, background: i === idx ? "var(--accent)" : "var(--fill-2)" }} />
            </Tap>
          ))}
        </div>
      )}
    </div>
  );
}

function StopCard({ s, onAdd, onDismiss }: { s: StopSuggestion; onAdd: () => void; onDismiss: () => void }) {
  const t = useT();
  return (
    <div className="rounded-3xl p-5" style={{ background: "linear-gradient(135deg, color-mix(in srgb,var(--accent) 18%,transparent), color-mix(in srgb,var(--accent-2) 12%,transparent))", border: "1px solid color-mix(in srgb,var(--accent) 35%,transparent)" }}>
      <div className="flex items-center gap-2 mb-2">
        <MapPinned size={15} color="var(--accent-soft)" />
        <span className="text-[11px] uppercase tracking-wide font-bold" style={{ color: "var(--accent-soft)" }}>{t("stop.title")}</span>
      </div>
      <div className="text-[15px] font-semibold leading-snug mb-3">
        <span className="text-xl mr-1">{s.emoji}</span>
        {t("stop.reason", { gap: fmtMins(s.gapMin), dest: s.destTitle, label: s.label.toLowerCase() })}
      </div>
      <div className="flex gap-2">
        <Tap haptic="none" onClick={onAdd} className="flex-1 py-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--grad)", color: "#fff" }}>
          <Plus size={14} /> {t("stop.add")}
        </Tap>
        <Tap haptic="light" onClick={onDismiss} className="px-4 py-2.5 rounded-xl text-[13px] font-semibold" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>✕</Tap>
      </div>
    </div>
  );
}

function TipCard({ tipKey }: { tipKey: string }) {
  const t = useT();
  return (
    <div className="rounded-3xl p-5 relative overflow-hidden" style={{ background: "var(--grad)" }}>
      <div className="absolute right-3 top-3 opacity-20"><ClipboardCheck size={54} color="#fff" /></div>
      <div className="text-[11px] uppercase tracking-wide font-bold mb-2" style={{ color: "rgba(255,255,255,0.85)" }}>{t("coach.tips")}</div>
      <div className="text-[16px] font-semibold leading-snug text-white pr-14">{t(tipKey)}</div>
    </div>
  );
}

/* ─────────────────────────── Notes / comments */
function CommentsSection() {
  const t = useT();
  const comments = useStore((s) => s.comments);
  const addComment = useStore((s) => s.addComment);
  const deleteComment = useStore((s) => s.deleteComment);
  const importJobs = useStore((s) => s.importJobs);
  const bumpAiAsks = useStore((s) => s.bumpAiAsks);
  const freshUsage = useStore((s) => s.freshUsage);
  const syncStoreEntitlement = useStore((s) => s.syncStoreEntitlement);
  const tier = useStore((s) => s.tier);
  const events = useStore(selectVisibleEvents);
  const goals = useStore((s) => s.goals);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const language = useStore((s) => s.language);
  const calendarSync = useStore((s) => s.calendarSync);
  const metrics = useMemo(() => computeWeek(events, goals, investmentProfile, undefined, { rotationCycles, breaks }), [breaks, events, goals, investmentProfile, rotationCycles]);
  const limits = TIERS[tier].limits;
  const aiLimit = limits.aiAsksPerMonth;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [pendingDeleteCommentId, setPendingDeleteCommentId] = useState<string | null>(null);

  const post = () => { const v = text.trim(); if (!v) return; addComment(v, "you"); setText(""); haptics.success(); };
  const askAi = async () => {
    if (busy) return;
    let planTier = tier;
    let planLimits = limits;
    let planAiLimit = aiLimit;
    if (planAiLimit >= 0 && freshUsage().aiAsks >= planAiLimit) {
      planTier = await syncStoreEntitlement({ force: true });
      planLimits = TIERS[planTier].limits;
      planAiLimit = planLimits.aiAsksPerMonth;
    }
    if (planAiLimit >= 0 && freshUsage().aiAsks >= planAiLimit) { haptics.warning(); setPaywallContext(planTier === "free" ? "aiAsks" : "aiAsksPro"); setPaywall(true); return; }
    setBusy(true); haptics.impact("medium");
    try {
      const recent = comments.slice(0, 3).map((c) => `${c.author}: ${c.text}`).join("\n");
      const res = await askAssistant(
        `My recent notes:\n${recent || "(none)"}\nGive ONE short, warm, specific comment about my week. 1-2 sentences.`,
        {
          today: todayISO(),
          goals,
          metrics,
          events: compactPlannerEventContext(events, { today: todayISO(), max: 80 }),
          plannerState: {
            activeImports: importJobs
              .filter((job) => job.status === "uploading")
              .slice(0, 4)
              .map((job) => ({ id: job.id, label: job.label, category: job.category, createdAt: job.createdAt })),
            capabilities: { tier: planTier, allowEdits: !!planLimits.aiEdits },
            contextWindow: "nearest active schedule items around today, not oldest saved history",
          },
          ...plannerSyncContext(events, calendarSync),
        },
        [],
        language,
      );
      bumpAiAsks();
      addComment(res.reply, "ai"); haptics.success();
    } catch (err) {
      if (isQuotaError(err, "planner")) {
        const freshTier = await syncStoreEntitlement({ force: true });
        const freshLimits = TIERS[freshTier].limits;
        if (freshLimits.aiAsksPerMonth < 0 || freshUsage().aiAsks < freshLimits.aiAsksPerMonth || freshTier === "pro") return;
        haptics.warning();
        setPaywallContext(freshTier === "free" ? "aiAsks" : "aiAsksPro");
        setPaywall(true);
      } else {
        haptics.error();
      }
    } finally { setBusy(false); }
  };

  return (
    <div>
      <div className="flex items-center gap-2 mb-2 px-1">
        <MessageCircle size={15} color="var(--accent-soft)" />
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("coach.comments")}</span>
      </div>
      <div className="glass rounded-3xl p-2 flex items-end gap-2 mb-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); post(); } }}
          placeholder={t("coach.commentPh")} rows={1} className="flex-1 bg-transparent outline-none resize-none text-[14px] py-2 px-2 max-h-24" style={{ color: "var(--text)" }} />
        <Tap haptic="medium" disabled={!text.trim()} onClick={post} className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: text.trim() ? "var(--grad)" : "var(--fill-2)" }}>
          <Send size={16} color="#fff" />
        </Tap>
      </div>
      <Tap haptic="light" onClick={askAi} disabled={busy} className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl mb-3 text-[13px] font-semibold"
        style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
        {busy ? <Spinner size={15} /> : <MessageCircle size={15} />}{busy ? t("coach.generating") : t("coach.askAi")}
      </Tap>
      {comments.length === 0 ? (
        <div className="text-center text-[13px] py-2" style={{ color: "var(--text-dim)" }}>{t("coach.empty")}</div>
      ) : (
        <div className="space-y-2.5">
          <AnimatePresence mode="popLayout">
            {comments.map((c) => {
              const isAi = c.author === "ai";
              return (
                <motion.div key={c.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} transition={spring}
                  className="rounded-2xl p-3.5 flex gap-3"
                  style={isAi ? { background: "color-mix(in srgb, var(--accent) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 30%, transparent)" } : { background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                  <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-[12px]" style={{ background: isAi ? "var(--grad)" : "var(--fill-2)" }}>
                    {isAi ? <MessageCircle size={14} color="#fff" /> : "🙂"}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="text-[12px] font-semibold" style={{ color: isAi ? "var(--accent-soft)" : "var(--text)" }}>{isAi ? t("coach.ai") : t("coach.you")}</span>
                      <span className="text-[10px]" style={{ color: "var(--text-dim)" }}>{dayjs(c.ts).format("MMM D · HH:mm")}</span>
                    </div>
                    <div className="text-[13.5px] leading-snug" style={{ whiteSpace: "pre-wrap" }}>{c.text}</div>
                  </div>
                  {pendingDeleteCommentId === c.id ? (
                    <div role="alert" className="shrink-0 flex items-center gap-1">
                      <Tap haptic="light" aria-label={t("home.cancelDeleteNoteAria")} onClick={() => setPendingDeleteCommentId(null)} className="px-2 py-1 rounded-lg text-[10px] font-semibold" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t("common.cancel")}</Tap>
                      <Tap haptic="heavy" aria-label={t("home.confirmDeleteNoteAria")} onClick={() => { deleteComment(c.id); setPendingDeleteCommentId(null); haptics.warning(); }} className="px-2 py-1 rounded-lg text-[10px] font-semibold" style={{ background: "rgba(255,107,107,0.14)", color: "#ff8f8f" }}>{t("common.delete")}</Tap>
                    </div>
                  ) : (
                    <Tap haptic="heavy" aria-label={t("home.deleteNoteAria")} onClick={() => { setPendingDeleteCommentId(c.id); haptics.warning(); }} className="shrink-0 self-start p-1"><Trash2 size={14} color="var(--text-dim)" /></Tap>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
      <Paywall open={paywall} onClose={() => { setPaywall(false); setPaywallContext(undefined); }} highlight={tier === "free" ? "plus" : "pro"} source="coach" context={paywallContext} />
    </div>
  );
}

/* ─────────────────────────── shared cards */
function DiagnosisCard({ diag, loading }: { diag: Diagnosis | null; loading: boolean }) {
  const t = useT();
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <ClipboardCheck size={16} color="var(--accent-soft)" />
        <span className="text-sm font-semibold">{t("home.aiDiagnosis")}</span>
        <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>{t("ui.live")}</span>
      </div>
      {loading && !diag ? (
        <div className="glass rounded-3xl p-5 space-y-3">
          <div className="h-5 w-2/3 rounded-lg shimmer" /><div className="h-3 w-full rounded shimmer" /><div className="h-12 w-full rounded-2xl shimmer mt-2" />
        </div>
      ) : diag ? (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="glass rounded-3xl p-5">
          <h3 className="text-lg font-bold leading-tight mb-1.5">{diag.headline}</h3>
          <p className="text-[14px] leading-relaxed mb-4" style={{ color: "var(--text-dim)" }}>{diag.summary}</p>
          <div className="space-y-2.5">
            {diag.insights.map((ins, i) => {
              const Icon = ICON[ins.icon] || CheckCircle2;
              return (
                <motion.div key={i} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring, delay: i * 0.06 }}
                  className="flex items-start gap-3 p-3 rounded-2xl" style={{ background: "var(--fill)" }}>
                  <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${SEV_COLOR[ins.severity]}22` }}>
                    <Icon size={16} color={SEV_COLOR[ins.severity]} />
                  </div>
                  <span className="text-[13.5px] leading-snug pt-1">{ins.text}</span>
                </motion.div>
              );
            })}
          </div>
        </motion.div>
      ) : null}
    </div>
  );
}

function TodayEventFilterControl({
  selection,
  sources,
  onOpen,
}: {
  selection: UpNextSourceSelection;
  sources: readonly UpNextSource[];
  onOpen: () => void;
}) {
  const t = useT();
  const summary = upNextSelectionLabel(selection, sources, t);
  const custom = selection !== null;
  return (
    <div className="flex justify-center px-1 -mt-1">
      <Tap
        haptic="selection"
        onClick={onOpen}
        ariaLabel={t("cal.filter")}
        className="max-w-full min-h-8 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1"
        style={{
          background: custom ? "color-mix(in srgb, var(--accent) 15%, var(--fill))" : "var(--fill)",
          border: `1px solid ${custom ? "color-mix(in srgb, var(--accent) 36%, var(--card-border))" : "var(--card-border)"}`,
        }}
      >
        <SlidersHorizontal size={13} className="shrink-0" style={{ color: custom ? "var(--accent-soft)" : "var(--text-dim)" }} />
        <span className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("cal.filter")}</span>
        <span className="text-[11px] font-semibold truncate" style={{ color: custom ? "var(--accent-soft)" : "var(--text)" }}>{summary}</span>
        <ChevronRight size={13} className="shrink-0" style={{ color: "var(--text-dim)" }} />
      </Tap>
    </div>
  );
}

function upNextSelectionLabel(
  selection: UpNextSourceSelection,
  sources: readonly UpNextSource[],
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  if (selection === null) return t("home.upNextFilter.all");
  const selectedNames = [
    ...(selection.includes(UP_NEXT_ME_SOURCE) ? [t("home.upNextFilter.me")] : []),
    ...sources.filter((source) => selection.includes(source.id)).map((source) => source.name),
  ];
  if (selectedNames.length === 0) return t("home.upNextFilter.none");
  if (selectedNames.length === 1) return selectedNames[0];
  return t("home.upNextFilter.selected", { n: selectedNames.length });
}

function UpNextFilterEmpty({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  return (
    <Tap
      haptic="light"
      onClick={onOpen}
      className="glass rounded-3xl p-5 w-full text-left flex items-center gap-3"
    >
      <span className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
        <SlidersHorizontal size={17} />
      </span>
      <span className="min-w-0 flex-1 text-[13px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("home.upNextFilter.noEvents")}</span>
      <ChevronRight size={16} className="shrink-0" color="var(--text-dim)" />
    </Tap>
  );
}

function UpNextFilterSheet({
  open,
  onClose,
  sources,
  selection,
  onSelectAll,
  onToggleSource,
  title,
  sub,
  allHint,
}: {
  open: boolean;
  onClose: () => void;
  sources: readonly UpNextSource[];
  selection: UpNextSourceSelection;
  onSelectAll: () => void;
  onToggleSource: (sourceId: string) => void;
  title?: string;
  sub?: string;
  allHint?: string;
}) {
  const t = useT();
  return (
    <Sheet open={open} onClose={onClose} title={title || t("home.upNextFilter.title")}>
      <div className="space-y-4 pb-2">
        <p className="text-[13px] leading-relaxed px-0.5" style={{ color: "var(--text-dim)" }}>{sub || t("home.upNextFilter.sub")}</p>
        <div className="rounded-[18px] overflow-hidden" style={{ border: "1px solid var(--card-border)" }}>
          <UpNextFilterRow
            label={t("home.upNextFilter.all")}
            detail={allHint || t("home.upNextFilter.allHint")}
            checked={selection === null}
            onClick={onSelectAll}
            accent="var(--accent-soft)"
          />
          <UpNextFilterRow
            label={t("home.upNextFilter.me")}
            detail={t("home.upNextFilter.meHint")}
            checked={isUpNextSourceSelected(selection, UP_NEXT_ME_SOURCE)}
            onClick={() => onToggleSource(UP_NEXT_ME_SOURCE)}
            accent="var(--accent)"
            bordered
          />
          {sources.map((source) => (
            <UpNextFilterRow
              key={source.id}
              label={source.name}
              detail={source.handle ? `@${source.handle.replace(/^@/, "")}` : t("home.upNextFilter.sharedHint")}
              checked={isUpNextSourceSelected(selection, source.id)}
              onClick={() => onToggleSource(source.id)}
              accent="var(--accent-soft)"
              bordered
            />
          ))}
        </div>
      </div>
    </Sheet>
  );
}

function UpNextFilterRow({
  label,
  detail,
  checked,
  onClick,
  accent,
  bordered = false,
}: {
  label: string;
  detail: string;
  checked: boolean;
  onClick: () => void;
  accent: string;
  bordered?: boolean;
}) {
  return (
    <Tap
      haptic="selection"
      onClick={onClick}
      className="w-full min-h-[60px] px-3.5 py-3 flex items-center gap-3 text-left"
      style={{
        background: checked ? "color-mix(in srgb, var(--accent) 8%, var(--bg-soft))" : "var(--bg-soft)",
        borderTop: bordered ? "1px solid var(--card-border)" : undefined,
      }}
    >
      <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-[12px] font-bold" style={{ background: `color-mix(in srgb, ${accent} 17%, var(--fill))`, color: accent }}>
        {label.trim().slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold truncate">{label}</span>
        <span className="block text-[11.5px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>{detail}</span>
      </span>
      <span className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center" style={{ background: checked ? "var(--accent-control)" : "var(--fill)", border: checked ? "none" : "1px solid var(--card-border)" }}>
        {checked && <Check size={12} color="#fff" strokeWidth={3} />}
      </span>
    </Tap>
  );
}

function formatEventCountdown(ms: number): string {
  const totalMinutes = Math.max(0, Math.ceil(ms / 60_000));
  if (totalMinutes >= 24 * 60) {
    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    return hours ? `${days}d ${hours}h` : `${days}d`;
  }
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

/**
 * A one-card clock: only the visible Up Next card refreshes its minute-level label.
 * The parent is refreshed at the event boundary so an ended/deleted event is
 * removed from the queue immediately instead of waiting for the 30s home tick.
 */
function LiveEventTimer({ ev, onBoundary }: { ev: SchedEvent; onBoundary?: () => void }) {
  const t = useT();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const boundaryReported = useRef(false);
  const startMs = dayjs(`${ev.date}T${ev.start}`).valueOf();
  const endMs = dayjs(`${ev.date}T${ev.end || ev.start}`).valueOf();
  const validRange = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;

  useEffect(() => {
    boundaryReported.current = false;
    const update = () => setNowMs(Date.now());
    update();
    // The label is rounded to whole minutes. A one-second React render loop
    // wastes battery and causes avoidable jank on mid-range Android devices.
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, [ev.id, ev.date, ev.start, ev.end]);

  const hasStarted = validRange && nowMs >= startMs;
  const hasEnded = validRange && nowMs >= endMs;
  useEffect(() => {
    if (!onBoundary || !validRange || !hasEnded || boundaryReported.current) return;
    boundaryReported.current = true;
    onBoundary();
  }, [hasEnded, onBoundary, validRange]);

  if (!validRange || hasEnded) return null;
  const remainingMs = hasStarted ? endMs - nowMs : startMs - nowMs;
  const label = hasStarted ? `${t("ui.live")} · ${formatEventCountdown(remainingMs)}` : `Starts in ${formatEventCountdown(remainingMs)}`;
  const color = hasStarted ? "#18e0c8" : "var(--accent-soft)";
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold tabular-nums" style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 30%, transparent)`, color }} aria-live="polite">
      <TimerReset size={12} /> {label}
    </span>
  );
}

function NextEventCard({ ev, onEdit, live = false, onBoundary }: { ev: SchedEvent; onEdit?: (e: SchedEvent) => void; live?: boolean; onBoundary?: () => void }) {
  const t = useT();
  const m = categoryMeta(ev.category);
  const eventColor = homeEventColor(ev);
  const shared = isSharedEvent(ev);
  const when = dayjs(`${ev.date}T${ev.start}`);
  const dayLabel = when.isSame(dayjs(), "day") ? t("home.today") : when.format("ddd");
  return (
    <motion.div
      whileTap={onEdit ? { scale: 0.98 } : undefined}
      onClick={onEdit ? () => { haptics.impact("light"); onEdit(ev); } : undefined}
      onKeyDown={onEdit ? (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        haptics.impact("light");
        onEdit(ev);
      } : undefined}
      role={onEdit ? "button" : undefined}
      tabIndex={onEdit ? 0 : undefined}
      className="rounded-3xl p-5 relative overflow-hidden"
      style={{
        background: `linear-gradient(145deg, color-mix(in srgb, ${eventColor} 18%, var(--bg-soft)), color-mix(in srgb, ${eventColor} 7%, var(--bg)))`,
        border: `1px solid color-mix(in srgb, ${eventColor} 55%, var(--card-border))`,
        boxShadow: "0 8px 22px -16px color-mix(in srgb, var(--bg) 45%, transparent)",
        cursor: onEdit ? "pointer" : undefined,
        opacity: ev.done ? 0.88 : 1,
      }}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="text-xs uppercase tracking-wide font-semibold flex items-center gap-1.5 min-w-0" style={{ color: eventColor }}>
          {shared && <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[9px] font-black text-white" style={{ background: eventColor }}>{sharedOwnerInitials(ev)}</span>}
          <span className="truncate">{t("home.upNext")} · {dayLabel} · {fmtTime(ev.start)}</span>
        </div>
        {onEdit && <ChevronRight size={16} className="shrink-0 opacity-80" style={{ color: eventColor }} />}
      </div>
      <div className="text-xl font-bold" style={{ textDecoration: ev.done ? "line-through" : "none" }}>{ev.title}</div>
      {shared && <div className="text-[12px] mt-1 font-semibold" style={{ color: "var(--text-dim)" }}>{t("home.sharedBy", { name: ev.shareOwnerName })}</div>}
      {!shared && <SharedEventIndicator event={ev} />}
          <EventRoom room={ev.room} />
      {ev.location && <div className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }} onClick={(e) => e.stopPropagation()}><LocationLink location={ev.location} /></div>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div className="text-[13px]" style={{ color: "var(--text-dim)" }}>{fmtTime(ev.start)} – {fmtTime(ev.end)} · {Math.round(durationH(ev) * 10) / 10}h</div>
        {live && <LiveEventTimer ev={ev} onBoundary={onBoundary} />}
        <WeatherChip dateISO={ev.date} time={ev.start} location={ev.location} eventTitle={ev.title} variant="mini" interactive={false} />
      </div>
    </motion.div>
  );
}

function sameUpNextEvents(previous: SchedEvent[], next: SchedEvent[]) {
  return previous === next || (previous.length === next.length && previous.every((event, index) => {
    const candidate = next[index];
    return event === candidate || JSON.stringify(event) === JSON.stringify(candidate);
  }));
}

const UP_NEXT_TASK_LIMIT = 4;
function UpNextTaskAgenda({ event, events = [event], activeIndex = 0, onActiveIndexChange, onOpen, onToggleTask, onSetProgress, onBoundary }: {
  event: SchedEvent;
  events?: SchedEvent[];
  activeIndex?: number;
  onActiveIndexChange?: (index: number) => void;
  onOpen: (event: SchedEvent) => void;
  onToggleTask: (event: SchedEvent, taskId: string, subtaskId?: string) => void;
  onSetProgress: (event: SchedEvent, taskId: string, progress: number, subtaskId?: string) => void;
  onBoundary?: () => void;
}) {
  const t = useT();
  const eventIndex = Math.min(Math.max(activeIndex, 0), Math.max(0, events.length - 1));
  const activeEvent = events[eventIndex] || event;
  const multi = events.length > 1;
  const nudge = useMotionValue(0);
  const swipe = useRef<{ y: number } | null>(null);
  const [draftProgress, setDraftProgress] = useState<Record<string, number>>({});
  const draftProgressRef = useRef<Record<string, number>>({});
  const activeProgressGestures = useRef<Set<string>>(new Set());
  useEffect(() => {
    draftProgressRef.current = {};
    activeProgressGestures.current.clear();
    setDraftProgress({});
  }, [activeEvent.id, activeEvent.date, activeEvent.start]);
  const tasks = checklistTasks(activeEvent);
  if (!tasks.length) return null;

  const color = homeEventColor(activeEvent);
  const shared = isSharedEvent(activeEvent);
  const progressDisabled = shared && (!canEditShared(activeEvent) || activeEvent.shareCapabilities?.tasks === false);
  const when = dayjs(`${activeEvent.date}T${activeEvent.start}`);
  const dayLabel = when.isSame(dayjs(), "day") ? t("home.today") : when.format("ddd, MMM D");
  const visibleTasks = tasks.slice(0, UP_NEXT_TASK_LIMIT);
  const completedCount = tasks.filter((task) => taskProgress(task) >= 100).length;
  const overallProgress = tasks.length ? Math.round(tasks.reduce((sum, task) => sum + taskProgress(task), 0) / tasks.length) : 0;
  const hasTrackedProgress = tasks.some(taskTracksProgress);
  const draftKey = (taskId: string, subtaskId?: string) => `${taskId}:${subtaskId || "task"}`;
  const setProgressDraft = (taskId: string, subtaskId: string | undefined, progress: number) => {
    const key = draftKey(taskId, subtaskId);
    const safeProgress = Math.max(0, Math.min(100, Math.round(progress / 5) * 5));
    draftProgressRef.current[key] = safeProgress;
    setDraftProgress((current) => ({ ...current, [key]: safeProgress }));
  };
  const commitProgress = (taskId: string, subtaskId?: string, releasedValue?: number) => {
    const key = draftKey(taskId, subtaskId);
    const draft = Number.isFinite(releasedValue) ? Number(releasedValue) : draftProgressRef.current[key];
    if (typeof draft !== "number" || !Number.isFinite(draft)) return;
    delete draftProgressRef.current[key];
    activeProgressGestures.current.delete(key);
    setDraftProgress((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    onSetProgress(activeEvent, taskId, draft, subtaskId);
  };
  const progressInputValue = (target: EventTarget | null) => {
    const value = target instanceof HTMLInputElement ? target.valueAsNumber : Number.NaN;
    return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  };
  const beginProgressGesture = (progress: number, taskId: string, subtaskId?: string) => {
    const key = draftKey(taskId, subtaskId);
    activeProgressGestures.current.add(key);
    // Do not render here. Replacing a controlled range input on pointer-down can
    // cancel WebKit's native drag before it has started.
    draftProgressRef.current[key] = progress;
  };
  const updateProgressDraft = (progress: number, taskId: string, subtaskId?: string) => {
    setProgressDraft(taskId, subtaskId, progress);
  };
  const commitKeyboardProgress = (key: string, progress: number, taskId: string, subtaskId?: string) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(key)) return;
    commitProgress(taskId, subtaskId, progress);
  };
  const finishProgressGesture = (progress: number, taskId: string, subtaskId?: string) => {
    const key = draftKey(taskId, subtaskId);
    if (!activeProgressGestures.current.has(key)) return;
    commitProgress(taskId, subtaskId, progress);
  };
  const cancelProgressGesture = (taskId: string, subtaskId?: string) => {
    const key = draftKey(taskId, subtaskId);
    activeProgressGestures.current.delete(key);
    delete draftProgressRef.current[key];
    setDraftProgress((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };
  const blurProgress = (taskId: string, subtaskId?: string) => {
    const key = draftKey(taskId, subtaskId);
    if (typeof draftProgressRef.current[key] === "number") commitProgress(taskId, subtaskId);
  };

  const go = (delta: number) => {
    const next = Math.min(events.length - 1, Math.max(0, eventIndex + delta));
    if (next !== eventIndex) {
      onActiveIndexChange?.(next);
      haptics.selection();
    }
  };
  const onSwipeStart = (pointer: ReactPointerEvent<HTMLElement>) => {
    if (!multi) return;
    const target = pointer.target instanceof Element ? pointer.target : null;
    if (target?.closest("button, input, textarea, a")) return;
    swipe.current = { y: pointer.clientY };
    try { pointer.currentTarget.setPointerCapture(pointer.pointerId); } catch { /* unsupported */ }
  };
  const onSwipeMove = (pointer: ReactPointerEvent<HTMLElement>) => {
    if (!swipe.current) return;
    const dy = pointer.clientY - swipe.current.y;
    nudge.set(Math.max(-12, Math.min(12, dy * 0.3)));
  };
  const onSwipeEnd = (pointer: ReactPointerEvent<HTMLElement>) => {
    if (!swipe.current) return;
    const start = swipe.current.y;
    swipe.current = null;
    try { pointer.currentTarget.releasePointerCapture(pointer.pointerId); } catch { /* unsupported */ }
    const dy = pointer.clientY - start;
    animateValue(nudge, 0, { type: "spring", stiffness: 520, damping: 34 });
    if (dy < -38) go(1);
    else if (dy > 38) go(-1);
  };
  const onSwipeCancel = () => {
    if (!swipe.current) return;
    swipe.current = null;
    animateValue(nudge, 0, { type: "spring", stiffness: 520, damping: 34 });
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="rounded-[26px] p-4 overflow-hidden"
      data-home-swipe-lock="true"
      style={{
        background: `color-mix(in srgb, ${color} 12%, var(--bg-soft))`,
        border: `1px solid color-mix(in srgb, ${color} 42%, var(--card-border))`,
        boxShadow: "0 12px 28px -24px color-mix(in srgb, var(--bg) 75%, transparent)",
        y: nudge,
        isolation: "isolate",
        touchAction: multi ? "none" : "pan-y",
      }}
      onPointerDown={onSwipeStart}
      onPointerMove={onSwipeMove}
      onPointerUp={onSwipeEnd}
      onPointerCancel={onSwipeCancel}
    >
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          data-home-swipe-lock="true"
          aria-label={`Open ${activeEvent.title}`}
          onClick={() => { haptics.impact("light"); onOpen(activeEvent); }}
          className="min-w-0 truncate text-left text-[10.5px] uppercase tracking-[0.16em] font-bold"
          style={{ color }}
        >
          {t("home.upNext")} · {dayLabel} · {fmtTime(activeEvent.start)}
        </button>
        <LiveEventTimer ev={activeEvent} onBoundary={onBoundary} />
      </div>

      <button
        type="button"
        data-home-swipe-lock="true"
        aria-label={`Open ${activeEvent.title}`}
        onClick={() => { haptics.impact("light"); onOpen(activeEvent); }}
        className="mt-1 w-full flex items-baseline gap-2 min-w-0 text-left"
      >
        <span className="truncate text-[21px] leading-tight font-bold">{activeEvent.title}</span>
        {shared && <span className="w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-[8px] font-black text-white" style={{ background: color }}>{sharedOwnerInitials(activeEvent)}</span>}
      </button>
      <div className="mt-1 text-[12.5px]" style={{ color: "var(--text-dim)" }}>{categoryMeta(activeEvent.category).label} · {completedCount}/{tasks.length} {t("detail.tasks").toLowerCase()}{hasTrackedProgress ? ` · ${overallProgress}%` : ""}</div>
      {hasTrackedProgress && <div className="mt-2 h-1.5 rounded-full overflow-hidden" style={{ background: "color-mix(in srgb, var(--text) 10%, transparent)" }}>
        <motion.div className="h-full rounded-full" initial={{ width: 0 }} animate={{ width: `${overallProgress}%` }} transition={spring} style={{ background: `linear-gradient(90deg, ${color}, var(--accent-2))` }} />
      </div>}
          <EventRoom room={activeEvent.room} />
      {activeEvent.location && (
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[12.5px]" style={{ color: "var(--text-dim)" }}>
          <MapPinned size={14} className="shrink-0" />
          <span className="truncate"><LocationLink location={activeEvent.location} /></span>
        </div>
      )}

      <div className="mt-3">
        {visibleTasks.map((task, index) => {
          const progress = taskProgress(task);
          const displayedProgress = draftProgress[draftKey(task.id)] ?? progress;
          const complete = progress >= 100;
          const tracksProgress = taskTracksProgress(task);
          return (
            <div
              key={task.id}
              className="py-3"
              style={{ borderTop: index === 0 ? "none" : "1px solid color-mix(in srgb, var(--text) 10%, transparent)" }}
            >
              <div className="flex items-center gap-2.5">
                <Tap
                  haptic="selection"
                  onClick={() => onToggleTask(activeEvent, task.id)}
                  ariaLabel={`${complete ? "Mark incomplete" : "Mark complete"}: ${task.text}`}
                  ariaPressed={complete}
                  className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center"
                  style={{ background: complete ? color : `color-mix(in srgb, ${color} 12%, transparent)`, border: complete ? "none" : `1px solid color-mix(in srgb, ${color} 52%, transparent)` }}
                >
                  {complete && <Check size={14} strokeWidth={3} color="#fff" />}
                </Tap>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold" style={{ textDecoration: complete ? "line-through" : undefined, opacity: complete ? 0.68 : 1 }}>{task.text}</span>
                  {!!task.type && <span className="block mt-0.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t(`task.type.${task.type}`)}</span>}
                </span>
              </div>
              {tracksProgress && <div className="mt-2 pl-8">
                <div className="task-progress-shell">
                  <input
                  data-home-swipe-lock="true"
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={displayedProgress}
                  onInput={(input) => { input.stopPropagation(); updateProgressDraft(progressInputValue(input.target), task.id); }}
                  onKeyUp={(input) => { input.stopPropagation(); commitKeyboardProgress(input.key, progressInputValue(input.target), task.id); }}
                  onPointerDown={(input) => { input.stopPropagation(); beginProgressGesture(progressInputValue(input.target), task.id); }}
                  onPointerMove={(input) => input.stopPropagation()}
                  onPointerUp={(input) => { input.stopPropagation(); finishProgressGesture(progressInputValue(input.target), task.id); }}
                  onPointerCancel={(input) => { input.stopPropagation(); cancelProgressGesture(task.id); }}
                  onBlur={() => blurProgress(task.id)}
                  onClick={(input) => input.stopPropagation()}
                  disabled={progressDisabled}
                  className="task-progress-range home-task-progress-range flex-1 min-w-0"
                  style={{ "--task-progress": `${displayedProgress}%`, "--task-progress-color": color } as CSSProperties}
                  aria-label={`Progress: ${task.text}`}
                  />
                  <span className="task-progress-value">{displayedProgress}%</span>
                </div>
              </div>}
              {!!task.subtasks?.length && (
                <div className="mt-2 pl-8">
                  {task.subtasks.map((subtask) => {
                    const subPercent = taskProgress(subtask);
                    const displayedSubProgress = draftProgress[draftKey(task.id, subtask.id)] ?? subPercent;
                    const subComplete = subPercent >= 100;
                    return (
                      <div key={subtask.id} className="py-2" style={{ borderTop: "1px solid color-mix(in srgb, var(--text) 8%, transparent)" }}>
                        <div className="flex items-center gap-2">
                          <Tap
                            haptic="selection"
                            onClick={() => onToggleTask(activeEvent, task.id, subtask.id)}
                            ariaLabel={`${subComplete ? "Mark incomplete" : "Mark complete"}: ${subtask.text}`}
                            ariaPressed={subComplete}
                            className="w-5 h-5 shrink-0 rounded-md flex items-center justify-center"
                            style={{ background: subComplete ? color : `color-mix(in srgb, ${color} 12%, transparent)`, border: subComplete ? "none" : `1px solid color-mix(in srgb, ${color} 42%, transparent)` }}
                          >
                            {subComplete && <Check size={12} strokeWidth={3} color="#fff" />}
                          </Tap>
                          <span className="min-w-0 flex-1 truncate text-[12px]" style={{ textDecoration: subComplete ? "line-through" : undefined, opacity: subComplete ? 0.68 : 1 }}>{subtask.text}</span>
                          {tracksProgress && <span className="shrink-0 text-[9px] tabular-nums" style={{ color: "var(--text-dim)" }}>×{subtask.weight || 1}</span>}
                        </div>
                        {tracksProgress && <div className="task-progress-shell mt-1.5">
                          <input
                            data-home-swipe-lock="true"
                            type="range"
                            min="0"
                            max="100"
                            step="5"
                            value={displayedSubProgress}
                            onInput={(input) => { input.stopPropagation(); updateProgressDraft(progressInputValue(input.target), task.id, subtask.id); }}
                            onKeyUp={(input) => { input.stopPropagation(); commitKeyboardProgress(input.key, progressInputValue(input.target), task.id, subtask.id); }}
                            onPointerDown={(input) => { input.stopPropagation(); beginProgressGesture(progressInputValue(input.target), task.id, subtask.id); }}
                            onPointerMove={(input) => input.stopPropagation()}
                            onPointerUp={(input) => { input.stopPropagation(); finishProgressGesture(progressInputValue(input.target), task.id, subtask.id); }}
                            onPointerCancel={(input) => { input.stopPropagation(); cancelProgressGesture(task.id, subtask.id); }}
                            onBlur={() => blurProgress(task.id, subtask.id)}
                            onClick={(input) => input.stopPropagation()}
                            disabled={progressDisabled}
                            className="task-progress-range home-task-progress-range flex-1 min-w-0"
                            style={{ "--task-progress": `${displayedSubProgress}%`, "--task-progress-color": color } as CSSProperties}
                            aria-label={`Progress: ${subtask.text}`}
                          />
                          <span className="task-progress-value task-progress-value-compact">{displayedSubProgress}%</span>
                        </div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {tasks.length > visibleTasks.length && <div className="mt-2 text-center text-[11.5px] font-semibold" style={{ color: "var(--text-dim)" }}>+{tasks.length - visibleTasks.length}</div>}
    </motion.section>
  );
}

const MemoizedUpNextTaskAgenda = memo(UpNextTaskAgenda, (previous, next) =>
  previous.activeIndex === next.activeIndex
  && sameUpNextEvents([previous.event], [next.event])
  && sameUpNextEvents(previous.events || [previous.event], next.events || [next.event])
  && previous.onActiveIndexChange === next.onActiveIndexChange
  && previous.onOpen === next.onOpen
  && previous.onToggleTask === next.onToggleTask
  && previous.onSetProgress === next.onSetProgress
  && previous.onBoundary === next.onBoundary
);

/** Up Next card deck. Vertical paging keeps stacked upcoming events quick to scan. */
const UP_NEXT_PEEK = 22;
function UpNextCarousel({
  events,
  activeIndex,
  onActiveIndexChange,
  onEdit,
  onBoundary,
}: {
  events: SchedEvent[];
  activeIndex?: number;
  onActiveIndexChange?: (index: number) => void;
  onEdit?: (e: SchedEvent) => void;
  onBoundary?: () => void;
}) {
  const t = useT();
  const [internalIndex, setInternalIndex] = useState(0);
  const hideTimer = useRef<number | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const hintRef = useRef<HTMLDivElement | null>(null);
  const selectedIndex = activeIndex ?? internalIndex;
  const safe = Math.min(selectedIndex, events.length - 1);
  const setSelectedIndex = onActiveIndexChange ?? setInternalIndex;
  const multi = events.length > 1;

  const setSwipeHintVisible = (visible: boolean) => {
    const hint = hintRef.current;
    if (!hint) return;
    hint.style.opacity = visible ? "1" : "0";
    hint.setAttribute("aria-hidden", visible ? "false" : "true");
  };
  const showRail = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    if (railRef.current) railRef.current.style.opacity = "1";
  };
  const scheduleHide = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (railRef.current) railRef.current.style.opacity = "0";
    }, 1000);
  };
  useEffect(() => () => { if (hideTimer.current) window.clearTimeout(hideTimer.current); }, []);
  useEffect(() => {
    if (activeIndex == null) setInternalIndex((index) => Math.min(index, Math.max(0, events.length - 1)));
  }, [activeIndex, events.length]);
  useEffect(() => {
    if (!multi) return;
    setSwipeHintVisible(true);
    if (railRef.current) railRef.current.style.opacity = "0";
    const timer = window.setTimeout(() => setSwipeHintVisible(false), 3200);
    return () => window.clearTimeout(timer);
  }, [multi]);

  const go = (delta: number) => {
    const ni = Math.min(events.length - 1, Math.max(0, safe + delta));
    if (ni !== safe) { setSelectedIndex(ni); haptics.selection(); }
  };

  // Manual, hard-clamped vertical scrub through the stacked upcoming events.
  const NUDGE_MAX = 12;
  const SWIPE_TRIGGER = 38;
  const nudge = useMotionValue(0);
  const swipe = useRef<{ y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const onScrubStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!multi) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest("button, input, textarea, a")) return;
    // Hide the instructional copy imperatively so the first drag does not
    // re-render the full card stack while the pointer is already moving.
    setSwipeHintVisible(false);
    swipe.current = { y: e.clientY, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
    showRail();
  };
  const onScrubMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const sw = swipe.current;
    if (!sw) return;
    const dy = e.clientY - sw.y;
    if (Math.abs(dy) > 6) sw.moved = true;
    nudge.set(Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, dy * 0.3)));
  };
  const onScrubEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const sw = swipe.current;
    if (!sw) return;
    swipe.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    const dy = e.clientY - sw.y;
    animateValue(nudge, 0, { type: "spring", stiffness: 520, damping: 34 });
    // We capture the pointer for vertical paging, so drive clean tap-to-edit
    // here and suppress the browser's synthesized click after the pointer ends.
    suppressClick.current = true;
    window.setTimeout(() => { suppressClick.current = false; }, 320);
    if (dy < -SWIPE_TRIGGER) go(1);
    else if (dy > SWIPE_TRIGGER) go(-1);
    else if (!sw.moved) {
      haptics.impact("light");
      onEdit?.(current);
    }
    scheduleHide();
  };
  const onScrubCancel = () => {
    if (!swipe.current) return;
    swipe.current = null;
    animateValue(nudge, 0, { type: "spring", stiffness: 520, damping: 34 });
    scheduleHide();
  };
  const handleEdit = onEdit ? (ev: SchedEvent) => { if (suppressClick.current) return; onEdit(ev); } : undefined;

  const current = events[safe];
  if (!current) return null;
  // window of up to 3 cards: previous (-1), current (0), next (1)
  const win: { ev: SchedEvent; rel: number }[] = [];
  for (let r = -1; r <= 1; r++) { const i = safe + r; if (i >= 0 && i < events.length) win.push({ ev: events[i], rel: r }); }
  const slot = (rel: number) =>
    rel === 0
      ? { y: 0, scale: 1, opacity: 1, z: 20 }
      : { y: rel < 0 ? -UP_NEXT_PEEK : UP_NEXT_PEEK, scale: 0.965, opacity: 1, z: 10 };

  return (
    <div
      className="relative select-none"
      data-home-swipe-lock="true"
      style={{
        // Keep the vertical deck inside its own box so a gesture pages events
        // without moving the Today page or bleeding into adjacent content.
        paddingTop: UP_NEXT_PEEK,
        paddingBottom: UP_NEXT_PEEK + 14,
        overflow: "hidden",
        overscrollBehavior: "contain",
        touchAction: multi ? "none" : "pan-y",
      }}
    >
      {/* invisible spacer sizes the stack to the current card */}
      <div style={{ visibility: "hidden" }} aria-hidden><NextEventCard ev={current} /></div>
      <div className="absolute inset-x-0" style={{ top: UP_NEXT_PEEK, bottom: UP_NEXT_PEEK }}>
        <AnimatePresence initial={false}>
          {win.map(({ ev, rel }) => {
            const s = slot(rel);
            return (
              <motion.div
                key={ev.id}
                className="absolute inset-x-0 top-0"
                initial={{ opacity: 0, scale: 0.9, y: rel * UP_NEXT_PEEK * 2 }}
                animate={{
                  opacity: s.opacity,
                  scale: s.scale,
                  // Keep the card's layout motion independent from the live
                  // pointer-follow value below.
                  y: s.y,
                }}
                exit={{ opacity: 0, scale: 0.88 }}
                transition={spring}
                style={{ zIndex: s.z, pointerEvents: rel === 0 ? "auto" : "none", borderRadius: 24, touchAction: rel === 0 && multi ? "none" : "auto", overscrollBehavior: "contain" }}
                onPointerDown={rel === 0 ? onScrubStart : undefined}
                onPointerMove={rel === 0 ? onScrubMove : undefined}
                onPointerUp={rel === 0 ? onScrubEnd : undefined}
                onPointerCancel={rel === 0 ? onScrubCancel : undefined}
              >
                {/* clamped follow-the-finger layer (current card only) */}
                <motion.div
                  style={{
                    y: rel === 0 ? nudge : 0,
                    background: "transparent",
                    borderRadius: 24,
                    boxShadow: rel === 0 ? "0 8px 20px -18px color-mix(in srgb, var(--bg) 50%, transparent)" : "none",
                  }}
                >
                  <NextEventCard ev={ev} onEdit={rel === 0 ? handleEdit : undefined} live={rel === 0} onBoundary={rel === 0 ? onBoundary : undefined} />
                </motion.div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* vertical position rail — appears only while the carousel is in use */}
      {multi && (
        <div
          ref={railRef}
          className="absolute right-1 flex flex-col items-center gap-1.5"
          style={{ top: "50%", transform: "translateY(-50%)", zIndex: 30, opacity: 0, transition: "opacity 120ms ease-out", pointerEvents: "none" }}
        >
          {events.slice(0, 8).map((e, i) => (
            <span key={e.id} className="rounded-full transition-all duration-200"
              style={{ width: 4, height: i === safe ? 14 : 4, background: i === safe ? "var(--accent)" : "var(--card-border)" }} />
          ))}
        </div>
      )}

      {multi && (
        <div
          ref={hintRef}
          aria-hidden="false"
          className="absolute bottom-0 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-1 text-[10.5px] font-semibold"
          style={{
            background: "color-mix(in srgb, var(--bg-soft) 90%, var(--accent))",
            color: "var(--text-dim)",
            border: "1px solid var(--card-border)",
            opacity: 1,
            pointerEvents: "none",
            transition: "opacity 140ms ease-out",
          }}
        >
          {t("home.upNextSwipeHint")}
        </div>
      )}
    </div>
  );
}

const MemoizedUpNextCarousel = memo(UpNextCarousel, (previous, next) =>
  previous.activeIndex === next.activeIndex
  && sameUpNextEvents(previous.events, next.events)
  && previous.onActiveIndexChange === next.onActiveIndexChange
  && previous.onEdit === next.onEdit
  && previous.onBoundary === next.onBoundary
);

/** Names the multi-day span the shown day falls inside (a trip, a conference) — the
 *  Today tab's counterpart to the day/week/month tinting in CalendarScreen, since a
 *  span's own event object only lives on its first day and would otherwise be
 *  invisible on every other day of the trip. */
function MultiDaySpanBanner({ span }: { span?: MultiDaySpan }) {
  if (!span) return null;
  return (
    <div className="rounded-2xl px-3.5 py-2.5 flex items-center gap-2.5" style={{ background: `color-mix(in srgb, ${resolveEventColor(span, "var(--accent)")} 16%, var(--bg-soft))`, border: `1px solid color-mix(in srgb, ${resolveEventColor(span, "var(--accent)")} 40%, transparent)` }}>
      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: resolveEventColor(span, "var(--accent)") }} />
      <span className="text-[13px] font-semibold truncate">{span.title}</span>
    </div>
  );
}

/** The header bar above Up Next: all-day events and reminders, the way Apple/Google
 *  calendars surface them. A tappable title flips between "All day" and "Reminders"
 *  (a swap icon signals it's interactive); items scroll horizontally and each opens
 *  like any event. The row caps its width so a busy day still looks tidy. */
function AllDayReminderBar({ items, onOpen }: { items: SchedEvent[]; onOpen: (e: SchedEvent) => void }) {
  const allDay = items.filter((e) => e.allDay && !e.reminder);
  const reminders = items.filter((e) => e.reminder);
  const hasBoth = allDay.length > 0 && reminders.length > 0;
  const [tab, setTab] = useState<"allday" | "reminders">(allDay.length ? "allday" : "reminders");
  if (!allDay.length && !reminders.length) return null;
  // never get stuck on an empty tab
  const effective: "allday" | "reminders" = (tab === "allday" && allDay.length) || (tab === "reminders" && reminders.length)
    ? tab
    : (allDay.length ? "allday" : "reminders");
  const list = effective === "allday" ? allDay : reminders;
  const toggle = () => { if (!hasBoth) return; haptics.selection(); setTab(effective === "allday" ? "reminders" : "allday"); };
  return (
    <div className="glass rounded-2xl px-3 py-2.5">
      <div className="flex items-center gap-2 mb-2 px-0.5">
        <button
          type="button"
          onClick={toggle}
          disabled={!hasBoth}
          className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em]"
          style={{ color: "var(--accent-soft)" }}
          aria-label={hasBoth ? "Switch between all-day events and reminders" : undefined}
        >
          {effective === "allday" ? <Sun size={13} /> : <Bell size={13} />}
          {effective === "allday" ? "All day" : "Reminders"}
          {hasBoth && <ArrowLeftRight size={12} className="opacity-80" />}
        </button>
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{list.length}</span>
      </div>
      <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1" style={{ touchAction: "pan-x" }}>
        {list.map((e) => {
          const color = homeEventColor(e);
          const done = !!e.done;
          const shared = isSharedEvent(e);
          return (
            <Tap
              key={`${e.id}-${e.date}`}
              haptic="light"
              onClick={() => onOpen(e)}
              className="shrink-0 max-w-[190px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl"
              style={{ background: "var(--fill)", border: shared ? `1px solid color-mix(in srgb, ${color} 45%, var(--card-border))` : "1px solid var(--card-border)", opacity: done ? 0.6 : 1 }}
            >
              {shared
                ? <span className="w-4 h-4 rounded-md flex items-center justify-center shrink-0 text-[8px] font-black text-white" style={{ background: color }}>{sharedOwnerInitials(e)}</span>
                : effective === "reminders"
                ? <span className="w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0" style={{ background: done ? "var(--grad)" : "transparent", border: done ? "none" : `1.5px solid ${color}` }}>{done && <Check size={9} color="#fff" strokeWidth={3} />}</span>
                : <span className="w-1.5 self-stretch rounded-full shrink-0" style={{ background: color }} />}
              <span className="text-[12.5px] font-semibold truncate" style={{ textDecoration: done ? "line-through" : "none" }}>{e.title}</span>
              {!shared && <SharedEventIndicator event={e} compact />}
            </Tap>
          );
        })}
      </div>
    </div>
  );
}

/** Compact marker for an event's user-set priority (null for normal). */
function priorityMark(e: SchedEvent): string | null {
  if (e.priority === "urgent") return "!!";
  if (e.priority === "important") return "!";
  return null;
}

/** Tag chips + (for future days) an "easy to forget" hint, shown under an event's title. */
function EventMetaLine({ event, dayEvents }: { event: SchedEvent; dayEvents: SchedEvent[] }) {
  const t = useT();
  const tags = (event.tags || []).slice(0, 3);
  // Only flag forgettable events that are still ahead — no point nagging about today/the past.
  const isFuture = event.date > todayISO();
  const easyToForget = isFuture && !event.done && !event.cancelled && forgettability(event, dayEvents).score >= PREDAY_REMINDER_THRESHOLD;
  if (!tags.length && !easyToForget) return null;
  return (
    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
      {easyToForget && (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold" style={{ color: "#ffb454" }}>
          <Bell size={10} /> {t("home.easyToForget")}
        </span>
      )}
      {tags.map((tag) => (
        <span key={tag} className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>#{tag}</span>
      ))}
    </div>
  );
}

function TodayList({ events, onEdit, onInsert, onFix }: { events: SchedEvent[]; onEdit?: (e: SchedEvent) => void; onInsert?: (prev?: SchedEvent, next?: SchedEvent) => void; onFix?: (first: SchedEvent, second: SchedEvent) => void }) {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const combineEvents = useStore((state) => state.combineEvents);
  if (events.length === 0) return <div className="glass rounded-3xl p-6 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div>;
  const rows: React.ReactNode[] = [];
  const overlapZones = eventOverlapZones(events);
  eventDisplayStacks(events).forEach((stack) => {
    const stackRows: React.ReactNode[] = [];
    stack.events.forEach((e, offset) => {
      const i = stack.startIndex + offset;
      const m = categoryMeta(e.category);
      const eventColor = homeEventColor(e);
      const shared = isSharedEvent(e);
      const prev = events[i - 1];
      const action = eventOverlapAction(e, events);
      const prevOv = prev ? overlapMinutes(prev.start, prev.end, e.start, e.end) : 0; // overlap with card above
      const overlapping = prevOv > 0;
      // Same split as the calendar day list: a shared event overlapping the user's own
      // isn't something they can unilaterally fix, so it blends proportionally instead of
      // getting the amber "conflict" treatment. Only own-vs-own is a real conflict.
      const sharedOverlap = overlapping && !!prev && overlapInvolvesShared(prev, e);
      const ownOverlap = action?.kind === "conflict";
      const relatedOverlap = action?.kind === "related";
      if (onFix) for (const { event, action } of overlapZones.get(i) || []) stackRows.push(<EventOverlapZone key={`zone-${event.id}-${action.peer.id}`} event={event} action={action} onResolve={() => {
        if (action.kind === "related") { combineEvents([event, action.peer]); return; }
        const [first, second] = [event, action.peer].sort((a, b) => a.start.localeCompare(b.start));
        onFix(first, second);
      }} />);
      stackRows.push(
        <motion.div layout={!reduceMotion} key={e.id} exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -12 }} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.04 }}
          className="relative"
          data-time-rail-key={`${e.id}:${e.date}:${e.start}`}
          // Keep the row itself transparent. The old opaque backing made the overlap
          // region look like an unfinished square behind an otherwise rounded card.
          // We strengthen the card surface below instead, preserving both legibility
          // and the card's own rounded silhouette.
          style={{
            zIndex: overlapping ? 20 + i : 1,
            background: "transparent",
          }}>
          <div className="glass rounded-2xl event-stack-surface"
            style={{
              ...eventAppearanceStyle(e, eventColor),
              ...(overlapping ? { backgroundColor: `color-mix(in srgb, ${eventColor} 26%, var(--bg-soft))` } : {}),
              opacity: e.cancelled ? 0.5 : e.done ? 0.72 : 1,
              ...(ownOverlap ? { boxShadow: "0 10px 28px -12px rgba(0,0,0,0.7)", borderLeft: "3px solid #ffb454" } : relatedOverlap ? { boxShadow: "0 0 24px -6px rgba(103,232,249,0.45)", border: "1.5px solid #67e8f9" } : sharedOverlap ? { boxShadow: "0 6px 18px -10px rgba(0,0,0,0.45)" } : {}),
            }}>
          <Tap haptic="light" onClick={() => onEdit?.(e)} disabled={!onEdit}
            className="w-full text-left rounded-2xl p-3.5 flex items-center gap-3">
            <div className="w-1 self-stretch rounded-full" style={{ background: eventColor }} />
            <span className="text-base self-start mt-0.5">{shared ? <span className="inline-flex w-5 h-5 rounded-md items-center justify-center text-[9px] font-black text-white" style={{ background: eventColor }}>{sharedOwnerInitials(e)}</span> : m.emoji}</span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                {priorityMark(e) && <span className="text-[13px] shrink-0">{priorityMark(e)}</span>}
                <span className="font-medium truncate text-[14px]" style={{ textDecoration: e.cancelled || e.done ? "line-through" : "none" }}>{e.title}</span>
              </div>
              {shared && <div className="text-[11px] font-semibold mt-0.5 truncate" style={{ color: "var(--text-dim)" }}>{t("home.sharedBy", { name: e.shareOwnerName })}</div>}
              {!shared && <SharedEventIndicator event={e} />}
              <EventMetaLine event={e} dayEvents={events} />
              <EventRoom room={e.room} />
            </div>
            <WeatherChip dateISO={e.date} time={e.start} location={e.location} eventTitle={e.title} variant="mini" interactive={false} />
            <span className="text-[12px] tabular-nums shrink-0 self-start mt-0.5" style={{ color: "var(--text-dim)" }}>{fmtTime(e.start)}–{fmtTime(e.end)}</span>
            {onEdit && <ChevronRight size={15} color="var(--text-dim)" className="shrink-0 self-start mt-0.5" />}
          </Tap>
          </div>
        </motion.div>
      );
    });
    const last = stack.events[stack.events.length - 1];
    const next = events[stack.startIndex + stack.events.length];
    rows.push(<motion.div layout={!reduceMotion} key={eventStackIdentity(stack.events)} transition={{ layout: { type: "spring", stiffness: 190, damping: 28 } }}>
      <EventOverlapStack events={stack.events}><AnimatePresence initial={false} mode="popLayout">{stackRows}</AnimatePresence></EventOverlapStack>
      {onInsert && (!next || !stack.events.some((event) => overlapMinutes(event.start, event.end, next.start, next.end) > 0)) && <InsertSlot onClick={() => onInsert(last, next)} />}
    </motion.div>);
  });
  return <LayoutGroup><div className="space-y-2"><AnimatePresence initial={false} mode="popLayout">{rows}</AnimatePresence></div></LayoutGroup>;
}

/** Thin "add an event here" affordance between events / after the last. */
function InsertSlot({ onClick }: { onClick: () => void }) {
  return (
    <Tap haptic="light" onClick={onClick} ariaLabel="Add event here"
      className="w-full flex items-center justify-center gap-2 py-0.5">
      <span className="flex-1 h-px" style={{ background: "linear-gradient(90deg, transparent, var(--card-border))" }} />
      <span className="flex items-center justify-center w-5 h-5 rounded-full shrink-0"
        style={{ background: "var(--fill)", border: "1px dashed var(--card-border)", color: "var(--accent-soft)" }}>
        <Plus size={12} />
      </span>
      <span className="flex-1 h-px" style={{ background: "linear-gradient(90deg, var(--card-border), transparent)" }} />
    </Tap>
  );
}

function WeekBars({ metrics, onPick }: { metrics: ReturnType<typeof computeWeek>; onPick: (date: string) => void }) {
  const t = useT();
  const max = Math.max(8, ...metrics.perDay.map((d) => d.load));
  const todayISOv = dayjs().format("YYYY-MM-DD");
  return (
    <div className="glass rounded-3xl p-5">
      <div className="text-sm font-semibold">{t("home.dailyLoad")}</div>
      <div className="text-[11.5px] mb-4" style={{ color: "var(--text-dim)" }}>{t("home.dailyLoadHint")}</div>
      <div className="flex items-end justify-between gap-1.5" style={{ height: 128 }}>
        {metrics.perDay.map((d, i) => {
          const h = (d.load / max) * 100;
          const heavy = d.load >= 10;
          const isToday = d.date === todayISOv;
          return (
            <Tap key={d.date} haptic="selection" onClick={() => onPick(d.date)} className="flex-1 flex flex-col items-center justify-end gap-1.5 h-full rounded-lg" style={{ background: isToday ? "color-mix(in srgb, var(--accent) 8%, transparent)" : "transparent" }}>
              <span className="text-[9px] tabular-nums" style={{ color: heavy ? "#ffb454" : "var(--text-dim)" }}>{d.load ? Math.round(d.load) : ""}</span>
              <motion.div className="w-full rounded-lg" style={{ background: heavy ? "linear-gradient(180deg,#ff6b6b,#ffb454)" : "var(--grad)", minHeight: 4 }}
                initial={{ height: 0 }} animate={{ height: `${Math.max(4, h)}%` }} transition={{ ...spring, delay: i * 0.05 }} />
              <span className="text-[10px] font-semibold" style={{ color: isToday ? "var(--accent-soft)" : "var(--text-dim)" }}>{dayjs(d.date).format("dd")[0]}</span>
            </Tap>
          );
        })}
      </div>
    </div>
  );
}

function DayDetailSheet({ date, onClose, onEditEvent }: { date: string | null; onClose: () => void; onEditEvent: (e: SchedEvent) => void }) {
  const t = useT();
  const events = useStore(selectVisibleEvents);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const dayEvents = useMemo(() => {
    if (!date) return [] as SchedEvent[];
    return expandEvents(events.filter((event) => !isReceivedSharedProjection(event)), dayjs(date).startOf("day"), dayjs(date).endOf("day"), { rotationCycles, breaks })
      .filter((e) => e.date === date)
      .sort((a, b) => compareEventTimes(a.start, b.start));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [breaks, events, date, rotationCycles]);
  const load = dayEvents.filter((e) => !e.cancelled && !e.allDay && !e.reminder).reduce((h, e) => h + durationH(e), 0);
  const busy = load >= 10;
  return (
    <>
      <Sheet open={!!date} onClose={onClose} title={date ? dayjs(date).format("dddd, MMM D") : ""}>
        <div className="pb-2">
          <div className="rounded-2xl px-4 py-3 mb-4 flex items-center justify-between"
            style={busy ? { background: "rgba(255,107,107,0.12)", border: "1px solid rgba(255,107,107,0.3)" } : { background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="text-[13px] font-semibold" style={{ color: busy ? "#ff6b6b" : "var(--text)" }}>
              {busy ? t("home.dayBusy") : t("home.dayOk")}
            </div>
            <div className="text-[15px] font-bold tabular-nums" style={{ color: busy ? "#ff6b6b" : "var(--accent-soft)" }}>{Math.round(load * 10) / 10}h</div>
          </div>
          {date && <WeatherChip dateISO={date} variant="card" className="mb-4" />}

          {dayEvents.length === 0 ? (
            <div className="glass rounded-2xl p-6 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div>
          ) : (
            <div className="space-y-2.5">
              {dayEvents.map((e) => {
                const m = CATEGORY_META[e.category] || CATEGORY_META.other;
                const eventColor = resolveEventColor(e, m.color);
                return (
                  <div key={e.id} className="glass rounded-2xl p-3 flex items-center gap-3" style={{ ...eventAppearanceStyle(e, eventColor), opacity: e.cancelled ? 0.5 : e.done ? 0.72 : 1 }}>
                    <div className="w-1 self-stretch rounded-full" style={{ background: eventColor }} />
                    <Tap haptic="light" onClick={() => onEditEvent(e)} className="flex-1 min-w-0 text-left">
                      <div className="font-semibold text-[14px] truncate" style={{ textDecoration: e.cancelled || e.done ? "line-through" : "none" }}>{priorityMark(e) ? `${priorityMark(e)} ` : ""}{m.emoji} {e.title}</div>
                      <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{fmtTime(e.start)}–{fmtTime(e.end)} · {Math.round(durationH(e) * 10) / 10}h{e.location ? ` · ${e.location}` : ""}</div>
                      <EventMetaLine event={e} dayEvents={dayEvents} />
                    </Tap>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Sheet>
    </>
  );
}

function EmptyState({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  const t = useT();
  return (
    <div className="glass rounded-3xl p-8 text-center">
      <div className="text-5xl mb-3">🗓️</div>
      <div className="font-semibold text-[15px] mb-1">{t("home.noEvents")}</div>
      <p className="text-[13px] mb-5" style={{ color: "var(--text-dim)" }}>{t("home.noEventsSub")}</p>
      <div className="flex gap-3">
        <Tap haptic="medium" onClick={onAdd} className="flex-1 py-3 rounded-2xl font-semibold text-sm" style={{ background: "var(--grad)", color: "#fff" }}>{t("home.addEvent")}</Tap>
        <Tap haptic="light" onClick={onImport} className="flex-1 py-3 rounded-2xl font-semibold text-sm glass">{t("home.import")}</Tap>
      </div>
    </div>
  );
}

/** Current and upcoming events from now through the next 2 days (occurrences expanded), soonest first. */
function upcomingEvents(events: SchedEvent[], untilDays = 2, options: EventExpansionOptions = {}, now = dayjs()): SchedEvent[] {
  const until = now.add(untilDays, "day");
  return expandEvents(events, now.subtract(1, "day"), until, options)
    .filter((e) => {
      if (!isTimedEvent(e)) return false; // all-day / reminders live in the header bar
      const start = dayjs(`${e.date}T${e.start}`);
      const end = e.end ? dayjs(`${e.date}T${e.end}`) : start;
      // Keep an in-progress event at the head of Up Next. This is intentionally
      // based on the event's end, not its start, so a long class remains visible
      // while it is happening and naturally falls away when it finishes.
      return !e.cancelled && end.isAfter(now) && start.isBefore(until);
    })
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
}
