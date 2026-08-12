import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { AnimatePresence, motion, useMotionValue, animate as animateValue } from "motion/react";
import dayjs from "dayjs";
import {
  Activity, AlertTriangle, Moon, BookOpen, DollarSign, Car, CloudRain, CheckCircle2, ClipboardCheck, RefreshCw, Plus, Lock,
  MapPinned, Send, Trash2, MessageCircle, Scale, Target, Backpack,
  TrendingUp, CalendarDays, Wallet, ChevronLeft, ChevronRight,
  X, BellRing, ArrowLeftRight, Sun, Bell, Check, CalendarClock, Repeat, SlidersHorizontal, Flame, Snowflake, Coffee, TimerReset,
} from "lucide-react";
import { useStore, selectVisibleEvents } from "../lib/store";
import { remainingTime } from "../lib/pomodoro";
import { computeWeek } from "../lib/diagnostics";
import { diagnoseWeek, getRecommendations, askAssistant, compactPlannerEventContext, isQuotaError, plannerSyncContext } from "../lib/ai";
import { suggestStops, type StopSuggestion } from "../lib/stops";
import type { Diagnosis, DiagnosisInsight, SchedEvent, Recommendation, Expense, ExpenseCategory, Goal } from "../lib/types";
import { CATEGORY_META, categoryMeta } from "../lib/theme";
import { expandEvents, durationH, fmtTime, fmtMins, toMin, fromMin, overlapMinutes, overlapRatio, isTimedEvent, type EventExpansionOptions } from "../lib/date";
import { compareEventTimes } from "../lib/eventSanitize";
import { canEditShared, isSharedEvent, overlapInvolvesShared } from "../lib/shareSync";
import { shareOwnerAccent } from "../lib/shareScope";
import { proposeSharedEventEdit } from "../lib/proposals";
import { TIERS } from "../lib/tiers";
import { MAX_OVERLAP_TUCK, MotionStack, PrimaryButton, Sheet, Stat, Tap, Spinner, spring } from "../components/ui";
import TimeRing from "../components/TimeRing";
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
import FeatureDiscoveryNudge from "../components/FeatureDiscoveryNudge";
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
import { buildFirstWeekLoop, computeWeekHealth, type FirstWeekAction, type FirstWeekLoop } from "../lib/retention";
import { reportXpEvent } from "../lib/leaderboard";
import { XP_STREAK_DAY } from "../lib/xp";
import { notifPermission } from "../lib/notify";
import { buildWeeklyReviewDiagnosis, semanticScheduleSignature } from "../lib/weeklyReview";
import { detachedRecurringOccurrenceDraft, detachRecurringOccurrencePatch } from "../lib/recurrenceScope";
import type { PaywallContext } from "../lib/paywallContext";
import { buildMultiDaySpanIndex, type MultiDaySpan } from "../lib/multiDay";
import { eventAppearanceStyle } from "../lib/eventAppearance";
import { cycleLabelForDate, rotationCycleWithBreaks } from "../lib/rotation";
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
const REC_ICON: Record<Recommendation["icon"], typeof BookOpen> = {
  study: BookOpen, pay: DollarSign, sleep: Moon, commute: Car, balance: Scale, focus: Target, prep: Backpack, weather: CloudRain,
};
const SEV_COLOR = { high: "#ff6b6b", medium: "#ffb454", low: "#18e0c8" };
const TIP_KEYS = ["tips.1", "tips.2", "tips.3", "tips.4", "tips.5", "tips.6"];
const AI_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function homeEventColor(event: SchedEvent): string {
  if (isSharedEvent(event)) return event.color || shareOwnerAccent(event.shareOwnerUid).border;
  return event.color || categoryMeta(event.category).color;
}

function sharedOwnerInitials(event: SchedEvent): string {
  if (!isSharedEvent(event)) return "";
  return (event.shareOwnerName || event.shareOwnerHandle || "S").trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "S";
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

function readAiCache<T>(key: string): T | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; value?: T };
    if (!parsed.ts || Date.now() - parsed.ts > AI_CACHE_TTL_MS) {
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

// Product-tour spotlight anchors for the toggleable Today cards (see lib/tour/flows).
const TODAY_CARD_TOUR_ANCHOR: Record<string, string> = {
  launch: "tour-home-retention-card",
  ring: "tour-home-time-ring",
  upnext: "tour-home-upnext-carousel",
  money: "tour-home-money-card",
  weekhealth: "tour-home-weekhealth-card",
  pomodoro: "tour-home-pomodoro-card",
};

export default function HomeScreen({ onNavigate, openDay, openWeeklyReview, openCheckin }: { onNavigate?: (t: any) => void; insights?: boolean; openDay?: { date: string; n: number } | null; openWeeklyReview?: number; openCheckin?: number }) {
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
  const ahaPaywallSeen = useStore((s) => !!s.featurePrompts?.["aha-paywall"]);
  const dismissFeaturePrompt = useStore((s) => s.dismissFeaturePrompt);
  const markRetentionAction = useStore((s) => s.markRetentionAction);
  const dismissRetentionAction = useStore((s) => s.dismissRetentionAction);
  const retentionLaunchActionId = useStore((s) => s.retentionLaunchActionId);
  const setRetentionLaunchAction = useStore((s) => s.setRetentionLaunchAction);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const tier = useStore((s) => s.tier);
  const language = useStore((s) => s.language);
  const todayCards = useStore((s) => s.todayCards);
  const setTodayCards = useStore((s) => s.setTodayCards);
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
  const [view, setView] = useState<"today" | "week" | "money" | "widgets">("today");
  // swipe navigation: offset in days (today view) or weeks (week view) from now
  const [periodOffset, setPeriodOffset] = useState(0);
  const swipeDir = useRef<1 | -1>(1);

  // a period is navigable only in the day / week views; reset when leaving them
  const swipeView = view === "today" || view === "week";
  useEffect(() => { setPeriodOffset(0); }, [view]);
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

  // One gentle post-value offer, ever. Give the user time to inspect the imported
  // week first; locked-feature taps remain the user-controlled route back to plans.
  useEffect(() => {
    if (tier !== "free" || ahaPaywallSeen) return;
    if (!importJobs.some((j) => j.accepted)) return;
    const id = window.setTimeout(() => {
      dismissFeaturePrompt("aha-paywall"); // mark shown first, so a re-render can't double-fire
      setPaywallContext(undefined);
      setPaywall(true);
      haptics.impact("light");
    }, 8000);
    return () => window.clearTimeout(id);
  }, [tier, ahaPaywallSeen, importJobs, dismissFeaturePrompt]);

  const focusDay = useMemo(() => dayjs().add(view === "today" ? periodOffset : 0, "day"), [view, periodOffset]);
  const weekAnchor = useMemo(() => dayjs().add(view === "week" ? periodOffset : 0, "week").startOf("week"), [view, periodOffset]);
  const isToday = view === "today" && periodOffset === 0;

  const metrics = useMemo(
    () => computeWeek(events, goals, investmentProfile, weekAnchor, { rotationCycles, breaks }),
    [breaks, events, goals, investmentProfile, rotationCycles, weekAnchor]
  );
  const projection = useMemo(
    () => projectWealth(metrics.estHourlyPay, metrics.estCommission, investmentProfile),
    [metrics.estHourlyPay, metrics.estCommission, investmentProfile]
  );
  const moneySummary = useMemo(() => summarizeMoney(metrics.estPay, expenses, investmentProfile, events, goals.wage), [events, expenses, goals.wage, investmentProfile, metrics.estPay]);
  // Today's money snapshot is deliberately always THIS week (not the user's pay-schedule
  // period like biweekly/monthly) — same window as `metrics` above, so every number on this
  // page agrees. The full Money page is where period switching (weekly/biweekly/monthly) lives.
  const headlineMoney = useMemo(
    () => periodMoney(events, expenses, goals.wage, investmentProfile, "weekly", weekAnchor),
    [events, expenses, goals.wage, investmentProfile, weekAnchor]
  );
  const weekHealth = useMemo(() => {
    const now = dayjs();
    const expanded = expandEvents(events, now.startOf("day"), now.add(7, "day").endOf("day"), { rotationCycles, breaks }).filter((e) => !e.cancelled);
    return computeWeekHealth(metrics, goals, expanded, retention, breaks);
  }, [breaks, events, goals, metrics, retention, rotationCycles]);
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
      return buildFirstWeekLoop({ events, goals, persona, areas, metrics, checkIns, importJobs, onboardedAt, progress: retention, rotationCycles, breaks });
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
  }, [areas, breaks, checkIns, events, goals, importJobs, metrics, onboardedAt, persona, retention, rotationCycles]);

  const [diag, setDiag] = useState<Diagnosis | null>(null);
  const [loading, setLoading] = useState(false);
  const liveDiag = useMemo(
    () => buildWeeklyReviewDiagnosis({ events, goals, metrics, anchor: weekAnchor, now: dayjs() }),
    [events, goals, metrics, weekAnchor]
  );
  const reviewDiag = diag || liveDiag;
  const diagCacheKey = useMemo(
    () => aiCacheKey(
      "diagnosis",
      events,
      language,
      `${weekAnchor.format("YYYY-MM-DD")}:${goals.sleepTarget}:${goals.studyTarget}:${goals.maxWorkHours}:${goals.commuteBuffer}:${goals.wage}:${calendarSync.enabled}:${calendarSync.auto}`,
    ),
    [calendarSync.auto, calendarSync.enabled, events, goals.commuteBuffer, goals.maxWorkHours, goals.sleepTarget, goals.studyTarget, goals.wage, language, weekAnchor]
  );

  // Guards that keep the weekly review from flickering or looping the (paid) analysis:
  // `diagInFlight` prevents stacking concurrent AI calls; `lastRunKey` records the last key we
  // already analyzed (or tried) so a transient key flip during a sync can't trigger an endless
  // re-analyze cycle.
  const diagInFlight = useRef(false);
  const lastRunKey = useRef<string | null>(null);

  const runDiagnosis = async (force = false) => {
    if (events.length === 0) return;
    if (!force) {
      const cached = readAiCache<Diagnosis>(diagCacheKey);
      if (cached) {
        setDiag(cached);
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
      const d = await diagnoseWeek(metrics, events, goals, language, calendarSync);
      setDiag(d);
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
    if (!events.length) {
      setDiag(null);
      lastRunKey.current = null;
      return;
    }
    const cached = readAiCache<Diagnosis>(diagCacheKey);
    if (cached) {
      setDiag(cached);
      lastRunKey.current = diagCacheKey;
      return;
    }
    setDiag(null);
    lastRunKey.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagCacheKey, events.length]);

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

  const allUpcoming = useMemo(() => upcomingEvents(events, 2, { rotationCycles, breaks }), [breaks, events, rotationCycles]);
  const [upNextSelection, setUpNextSelection] = useState<UpNextSourceSelection>(null);
  const [upNextFilterOpen, setUpNextFilterOpen] = useState(false);
  // Filter OPTIONS are built from every currently-shared friend (all of `sharedEvents`), not just
  // the ~2-day Up Next window — otherwise a friend whose next event is further out silently
  // disappears from the filter, and the available-id list churns every time the rolling window
  // shifts, which was also spuriously collapsing an explicit "All" deselection back to null.
  const upNextSourcesAvailable = useMemo(() => upNextSources(Object.values(sharedEvents)), [sharedEvents]);
  const upNextSourceIdsAvailable = useMemo(() => upNextSourceIds(upNextSourcesAvailable), [upNextSourcesAvailable]);
  useEffect(() => {
    setUpNextSelection((current) => normalizeUpNextSelection(current, upNextSourceIdsAvailable));
  }, [upNextSourceIdsAvailable]);
  const upcoming = useMemo(
    () => filterUpNextEvents(allUpcoming, upNextSelection),
    [allUpcoming, upNextSelection],
  );
  const [upNextIndex, setUpNextIndex] = useState(0);
  useEffect(() => {
    setUpNextIndex((idx) => Math.min(idx, Math.max(0, upcoming.length - 1)));
  }, [upcoming.length]);
  const commuteActiveIndex = useMemo(() => {
    const current = upcoming[Math.min(upNextIndex, Math.max(0, upcoming.length - 1))];
    if (!current) return 0;
    const index = allUpcoming.findIndex((event) => event.id === current.id && event.date === current.date && event.start === current.start);
    return index >= 0 ? index : 0;
  }, [allUpcoming, upcoming, upNextIndex]);
  const focusISO = focusDay.format("YYYY-MM-DD");
  // The same local source selection controls both Up Next and the day timeline.
  // Filtering happens after shared visibility has been resolved, so this never
  // changes what is shared or hidden for the rest of the app.
  const dayEvents = useMemo(() => filterUpNextEvents(events, upNextSelection), [events, upNextSelection]);
  // Wide enough to cover swipe range on the day view plus a full max-length span.
  const spanByDay = useMemo(
    () => buildMultiDaySpanIndex(dayEvents, dayjs().subtract(75, "day").format("YYYY-MM-DD"), dayjs().add(75, "day").format("YYYY-MM-DD")),
    [dayEvents],
  );
  const focusSpan = spanByDay.get(focusISO);
  const todaySpan = spanByDay.get(todayISO());
  const focusDayEvents = useMemo(() => {
    return expandEvents(dayEvents, focusDay.startOf("day"), focusDay.endOf("day"), { rotationCycles, breaks })
      .filter((e) => e.date === focusISO)
      .sort((a, b) => compareEventTimes(a.start, b.start));
  }, [breaks, dayEvents, focusDay, focusISO, rotationCycles]);
  const focusCycleLabels = useMemo(
    () => rotationCycles.map((cycle) => cycleLabelForDate(rotationCycleWithBreaks(cycle, breaks), focusISO)).filter((label): label is string => !!label),
    [breaks, focusISO, rotationCycles],
  );
  // Split the day: timed blocks go in the list/Up-Next; all-day events & reminders
  // ride in the header bar above (the way Apple/Google calendars surface them).
  const focusDayTimed = useMemo(() => focusDayEvents.filter(isTimedEvent), [focusDayEvents]);
  const focusDayHeader = useMemo(() => focusDayEvents.filter((e) => !isTimedEvent(e) && !e.cancelled), [focusDayEvents]);
  // All-day events / reminders aren't timeline blocks, so they don't add to the day's load.
  const focusLoad = useMemo(() => focusDayEvents.filter((e) => !e.cancelled && !e.allDay && !e.reminder).reduce((h, e) => h + durationH(e), 0), [focusDayEvents]);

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
    if (action.intent === "fixConflict" && action.target?.eventIds?.length === 2) {
      const expanded = expandEvents(events, dayjs().startOf("day"), dayjs().add(7, "day").endOf("day"), { rotationCycles, breaks });
      const first = expanded.find((e) => e.id === action.target?.eventIds?.[0]);
      const second = expanded.find((e) => e.id === action.target?.eventIds?.[1]);
      if (first && second) setFixPair({ first, second });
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
  }, [breaks, events, markRetentionAction, onNavigate, rotationCycles, tryAdd]);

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
  // `todayCards` (customized in the Widgets tab). Structural cards (header, reminder
  // bar, the day's timeline list) are always shown and live outside this map.
  const renderTodayCard = (id: string) => {
    switch (id) {
      case "launch":
        return <FirstWeekLoopCard loop={firstWeekLoop} streakXpGain={streakXpGain} onAction={runRetentionAction} onComplete={markRetentionAction} onDismiss={dismissRetentionAction} onLocate={locateRetentionAction} />;
      case "ring":
        return <TimeRing />;
      case "upnext":
        return allUpcoming.length > 0 ? (
          <div>
            <UpNextFilterControl
              selection={upNextSelection}
              sources={upNextSourcesAvailable}
              onOpen={() => setUpNextFilterOpen(true)}
            />
            {upcoming.length > 0 ? (
              <UpNextCarousel events={upcoming} activeIndex={upNextIndex} onActiveIndexChange={setUpNextIndex} onEdit={setDetailEvent} />
            ) : (
              <UpNextFilterEmpty onOpen={() => setUpNextFilterOpen(true)} />
            )}
          </div>
        ) : null;
      case "commute":
        return <CommuteCheck upcoming={allUpcoming} activeIndex={commuteActiveIndex} />;
      case "money":
        return <MoneyTodayCard money={headlineMoney} onOpen={() => setView("money")} />;
      case "weekhealth":
        return <WeekHealthCard health={weekHealth} onOpen={() => setView("week")} />;
      case "pay":
        return <PayTodayCard metrics={metrics} locked={!limits.payForecast} onUpgrade={() => { haptics.warning(); setPaywallContext("moneyForecast"); setPaywall(true); }} onOpen={() => setView("money")} />;
      case "study":
        return <StudyTodayCard required={metrics.requiredStudy} target={goals.studyTarget} />;
      case "tips":
        return <RollingCard onAdd={tryAdd} />;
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
            <PomodoroRingButton onOpen={() => setPomodoroOpen(true)} size={40} />
          </div>
          <Tap ariaLabel={view === "money" ? "Show schedule" : "Show money"} haptic="selection" onClick={() => setView(view === "money" ? "today" : "money")} className="relative w-10 h-10 rounded-full flex items-center justify-center overflow-hidden"
            style={{ background: view === "money" ? "var(--grad)" : "var(--fill)", border: "1px solid var(--card-border)" }}>
            <AnimatePresence mode="wait">
              <motion.span key={view === "money" ? "calendar" : "money"} initial={{ rotate: -90, opacity: 0, scale: 0.7 }} animate={{ rotate: 0, opacity: 1, scale: 1 }} exit={{ rotate: 90, opacity: 0, scale: 0.7 }} transition={spring} className="flex">
                {view === "money" ? <CalendarDays size={18} color="#fff" strokeWidth={2.5} /> : <DollarSign size={18} color="var(--accent-soft)" strokeWidth={2.5} />}
              </motion.span>
            </AnimatePresence>
          </Tap>
          <Tap ariaLabel="Refresh week" haptic="light" onClick={() => runDiagnosis(true)} className="glass w-10 h-10 rounded-full flex items-center justify-center">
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
        <Tap ariaLabel={t("widget.edit")} haptic="selection" onClick={() => setView("widgets")} className="relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 overflow-hidden"
          style={{ background: view === "widgets" ? "var(--grad)" : "var(--fill)", border: "1px solid var(--card-border)" }}>
          <SlidersHorizontal size={18} color={view === "widgets" ? "#fff" : "var(--accent-soft)"} strokeWidth={2.5} />
        </Tap>
      </div>

      {/* day / week period navigator — swipe or tap the chevrons */}
      {swipeView && (
        <div className="grid grid-cols-[36px_minmax(0,1fr)_36px] items-center gap-2 px-1">
          <Tap haptic="light" onClick={() => shiftPeriod(-1)} className="glass w-9 h-9 rounded-full flex items-center justify-center shrink-0">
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
          <Tap haptic="light" onClick={() => shiftPeriod(1)} className="glass w-9 h-9 rounded-full flex items-center justify-center shrink-0">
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
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.18}
          dragMomentum={false}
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
                years={investmentProfile.years}
                locked={!limits.payForecast}
                onUpgrade={() => { haptics.warning(); setPaywallContext("moneyForecast"); setPaywall(true); }}
                onEditShift={setEditingEvent}
                onNavigate={onNavigate}
              />
            ) : view === "today" ? (
              isToday ? (
                <MotionStack className="space-y-4">
                  <DailyHeader events={events} />
                  {!notifPrefs.enabled && !reminderPromptDismissed && events.length > 0 && (
                    <SmartReminderPrompt
                      onEnable={async () => {
                        const ok = await notifPermission();
                        setNotifPrefs({ enabled: ok, eventReminders: true, dailyCheckin: true, morningSummary: true });
                        ok ? haptics.success() : haptics.warning();
                      }}
                      onDismiss={() => dismissFeaturePrompt("smart-reminders-after-value")}
                    />
                  )}
                  <FeatureDiscoveryNudge onNavigate={onNavigate} />
                  <MultiDaySpanBanner span={focusSpan} />
                  <AllDayReminderBar items={focusDayHeader} onOpen={setDetailEvent} />
                  {todayCards.map((id) => {
                    const card = renderTodayCard(id);
                    if (!card) return null;
                    const anchor = TODAY_CARD_TOUR_ANCHOR[id];
                    return anchor ? <div key={id} data-tour={anchor}>{card}</div> : <Fragment key={id}>{card}</Fragment>;
                  })}
                  <TodayList events={focusDayTimed} onEdit={setDetailEvent} onInsert={onInsert} onFix={(first, second) => setFixPair({ first, second })} />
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
                  <TimeRing dateISO={focusISO} />
                  <TodayList events={focusDayTimed} onEdit={setDetailEvent} onInsert={onInsert} onFix={(first, second) => setFixPair({ first, second })} />
                </MotionStack>
              )
            ) : (
              <MotionStack className="space-y-4">
                {periodOffset === 0 && todayCards.includes("launch") && <FirstWeekLoopCard loop={firstWeekLoop} streakXpGain={streakXpGain} onAction={runRetentionAction} onComplete={markRetentionAction} onDismiss={dismissRetentionAction} onLocate={locateRetentionAction} compact />}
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
          if (fixPair) markRetentionAction(`ret:conflict:${fixPair.first.id}:${fixPair.second.id}:${fixPair.first.date}`);
        }}
      />
      <EventDetailSheet event={detailEvent} onClose={() => setDetailEvent(null)} onEdit={(e) => { setDetailEvent(null); setEditingEvent(e); }} />
      <PomodoroTimer open={pomodoroOpen} onClose={() => setPomodoroOpen(false)} />
      <UpNextFilterSheet
        open={upNextFilterOpen}
        onClose={() => setUpNextFilterOpen(false)}
        sources={upNextSourcesAvailable}
        selection={upNextSelection}
        onSelectAll={() => setUpNextSelection(null)}
        onToggleSource={(sourceId) => setUpNextSelection((current) => toggleUpNextSource(current, sourceId, upNextSourceIdsAvailable))}
        title={view === "today" ? t("cal.filter") : undefined}
        sub={view === "today" ? t("cal.filter.peopleHint") : undefined}
        allHint={view === "today" ? t("cal.filter.showAll") : undefined}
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

function FirstWeekLoopCard({
  loop,
  streakXpGain,
  onAction,
  onComplete,
  onDismiss,
  onLocate,
  compact = false,
}: {
  loop: FirstWeekLoop;
  streakXpGain?: { amount: number; nonce: number } | null;
  onAction: (action: FirstWeekAction) => void;
  onComplete: (id: string) => void;
  onDismiss: (id: string) => void;
  onLocate?: (action: FirstWeekAction) => void;
  compact?: boolean;
}) {
  const t = useT();
  const main = loop.actions[0];
  const rest = loop.actions.slice(1, compact ? 2 : 4);
  const phase = retentionPhase(loop);
  const [pendingDone, setPendingDone] = useState<Record<string, boolean>>({});
  const doneTimers = useRef<Record<string, number>>({});
  const actionIdsKey = [main?.id, ...rest.map((a) => a.id)].filter(Boolean).join("\u001f");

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

  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={spring}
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
          <div className="text-[20px] font-bold leading-tight mt-3">{loop.health.label}</div>
          <div className="text-[13px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>{loop.health.summary}</div>
        </div>
        <div className="relative w-16 h-16 shrink-0" aria-label={`${loop.health.score} out of 100 week health score`}>
          <motion.div
            aria-hidden
            className="absolute -inset-1 rounded-full"
            animate={{ scale: [1, 1.07, 1], opacity: [0.15, 0.34, 0.15] }}
            transition={{ repeat: Infinity, duration: 2.8, ease: "easeInOut" }}
            style={{ background: `color-mix(in srgb, ${loop.health.color} 28%, transparent)` }}
          />
          <motion.div
            className="absolute inset-0 rounded-full"
            initial={{ rotate: -90 }}
            animate={{ rotate: 270 }}
            transition={{ duration: 0.9, ease: "easeOut" }}
            style={{
              background: `conic-gradient(${loop.health.color} ${loop.health.score * 3.6}deg, var(--fill-2) 0deg)`,
            }}
          />
          <div className="absolute inset-[5px] rounded-full flex flex-col items-center justify-center" style={{ background: "var(--bg)" }}>
            <div className="text-[18px] font-bold tabular-nums" style={{ color: loop.health.color }}>{loop.health.score}</div>
            <div className="text-[9px] uppercase font-bold" style={{ color: "var(--text-dim)" }}>score</div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1 mt-4">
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
      </div>

      {main ? (
        <motion.div
          whileHover={{ y: -2 }}
          animate={pendingDone[main.id] ? { scale: [1, 1.018, 1] } : { scale: 1 }}
          transition={pendingDone[main.id] ? { duration: 0.42, ease: "easeOut" } : spring}
          className="mt-4 rounded-2xl p-3"
          style={{ background: pendingDone[main.id] ? `color-mix(in srgb, ${main.accent} 12%, var(--fill))` : "var(--fill)", border: pendingDone[main.id] ? `1px solid color-mix(in srgb, ${main.accent} 48%, var(--card-border))` : "1px solid var(--card-border)", boxShadow: pendingDone[main.id] ? `0 10px 28px -18px ${main.accent}` : "none" }}
        >
          <div className="flex items-start gap-3">
            <RetentionActionCheckbox
              checked={!!pendingDone[main.id]}
              accent={main.accent}
              label={pendingDone[main.id] ? "Undo completion" : `Mark ${main.title} done`}
              onToggle={() => toggleDone(main)}
            />
            <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${main.accent} 20%, transparent)` }}>
              <RetentionIcon action={main} />
            </div>
            <div className="flex-1 min-w-0">
              {onLocate && main.intent === "fixConflict" ? (
                <Tap haptic="light" onClick={() => onLocate(main)} className="w-full text-left">
                  <div className="text-[14px] font-bold leading-snug">{main.title}</div>
                  <div className="text-[12.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{main.body}</div>
                  <div className="text-[11px] font-bold mt-1 flex items-center gap-0.5" style={{ color: main.accent }}>Show me <ChevronRight size={12} /></div>
                </Tap>
              ) : (
                <>
                <div className="text-[14px] font-bold leading-snug">{main.title}</div>
                <div className="text-[12.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{main.body}</div>
                </>
              )}
              <PendingCompletionStatus visible={!!pendingDone[main.id]} accent={main.accent} />
            </div>
            <Tap haptic="light" onClick={() => onDismiss(main.id)} className="w-7 h-7 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
              <X size={13} />
            </Tap>
          </div>
          <Tap
            haptic="medium"
            onClick={() => onAction(main)}
            className="mt-3 w-full py-2.5 rounded-xl text-[13px] font-bold flex items-center justify-center gap-2 text-white overflow-hidden relative"
            style={{ background: "var(--grad)" }}
          >
            <motion.span
              aria-hidden
              className="absolute inset-y-0 w-16"
              animate={{ x: ["-130%", "520%"] }}
              transition={{ repeat: Infinity, repeatDelay: 1.4, duration: 1.2, ease: "easeInOut" }}
              style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.34), transparent)" }}
            />
            <span className="relative z-10">{main.cta}</span>
            <ChevronRight className="relative z-10" size={15} />
          </Tap>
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
            animate={{ scale: [1, 1.12, 1] }}
            transition={{ repeat: Infinity, duration: 2.6, ease: "easeInOut" }}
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

      {rest.length > 0 && (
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
          <motion.span aria-hidden animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: "linear" }} className="flex">
            <RefreshCw size={11} />
          </motion.span>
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
      <motion.span aria-hidden className="absolute inset-y-0 w-20" animate={{ x: ["-130%", "520%"] }} transition={{ repeat: Infinity, repeatDelay: 2, duration: 1.5, ease: "easeInOut" }} style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.2), transparent)" }} />
      <div className="relative z-10 flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb,#38bdf8 20%,transparent)" }}>
          <BellRing size={18} color="#38bdf8" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-bold">{t("home.smartReminders")}</div>
          <div className="text-[12.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>
            Now that your week has data, Fasti can remind you only when there is a real next action.
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            <Tap haptic="medium" disabled={busy} onClick={enable} className="px-4 py-2 rounded-xl text-[12.5px] font-bold text-white flex items-center gap-2" style={{ background: "var(--grad)" }}>
              {busy ? <Spinner size={13} /> : <BellRing size={13} />} Enable
            </Tap>
            <Tap haptic="light" onClick={() => { onDismiss(); haptics.selection(); }} className="px-4 py-2 rounded-xl text-[12.5px] font-bold" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              Later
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
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (timer.status !== "running") return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [timer.status]);

  const active = timer.status === "running" || timer.status === "paused";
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
  const events = useStore(selectVisibleEvents);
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
  | { kind: "rec"; rec: Recommendation }
  | { kind: "tip"; tipKey: string };

function RollingCard({ onAdd }: { onAdd: (e: Omit<SchedEvent, "id">) => void }) {
  const t = useT();
  const events = useStore(selectVisibleEvents);
  const goals = useStore((s) => s.goals);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const language = useStore((s) => s.language);
  const calendarSync = useStore((s) => s.calendarSync);
  const addEvent = useStore((s) => s.addEvent);
  const addLink = useStore((s) => s.addLink);
  const metrics = useMemo(() => computeWeek(events, goals, investmentProfile, undefined, { rotationCycles, breaks }), [breaks, events, goals, investmentProfile, rotationCycles]);
  const recCacheKey = useMemo(
    () => aiCacheKey(
      "recommendations",
      events,
      language,
      `${goals.sleepTarget}:${goals.studyTarget}:${goals.maxWorkHours}:${goals.commuteBuffer}:${goals.wage}:${investmentProfile.updatedAt || 0}:${calendarSync.enabled}:${calendarSync.auto}`,
    ),
    [calendarSync.auto, calendarSync.enabled, events, goals.commuteBuffer, goals.maxWorkHours, goals.sleepTarget, goals.studyTarget, goals.wage, investmentProfile.updatedAt, language]
  );

  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [idx, setIdx] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stops = useMemo(() => suggestStops(events).filter((s) => !dismissed.has(s.id)), [events, dismissed]);
  const lastRecKey = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!events.length) {
      setRecs([]);
      lastRecKey.current = null;
      return () => { cancelled = true; };
    }
    const cached = readAiCache<Recommendation[]>(recCacheKey);
    if (cached) {
      setRecs(cached);
      lastRecKey.current = recCacheKey;
      return () => { cancelled = true; };
    }
    // Don't re-request for a state we've already fetched/attempted (guards against a transient
    // sync key flip looping the call). Debounce so rapid sync churn coalesces.
    if (lastRecKey.current === recCacheKey) return () => { cancelled = true; };
    const id = window.setTimeout(() => {
      lastRecKey.current = recCacheKey;
      getRecommendations(metrics, events, goals, language, calendarSync).then((r) => {
        if (!cancelled) {
          setRecs(r);
          writeAiCache(recCacheKey, r);
        }
      }).catch(() => {});
    }, 1500);
    return () => { cancelled = true; window.clearTimeout(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.length, recCacheKey]);

  const items: RollItem[] = useMemo(() => [
    ...stops.map((s) => ({ kind: "stop", stop: s }) as RollItem),
    ...recs.map((r) => ({ kind: "rec", rec: r }) as RollItem),
    ...TIP_KEYS.map((k) => ({ kind: "tip", tipKey: k }) as RollItem),
  ], [stops, recs]);

  useEffect(() => {
    if (items.length <= 1) return;
    timer.current = setInterval(() => setIdx((i) => (i + 1) % items.length), 6500);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [items.length]);

  useEffect(() => { if (idx >= items.length) setIdx(0); }, [items.length, idx]);

  const goto = (i: number) => {
    haptics.selection();
    setIdx((i + items.length) % items.length);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setIdx((p) => (p + 1) % items.length), 6500);
  };

  const addStop = (s: StopSuggestion) => {
    const id = addEvent({ title: s.label, category: s.category, date: s.date, start: s.start, end: s.end, location: s.place || "", recurrence: "none" });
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
              : item.kind === "rec" ? <RecCard rec={item.rec} />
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

function RecCard({ rec }: { rec: Recommendation }) {
  const Icon = REC_ICON[rec.icon] || Target;
  return (
    <div className="glass rounded-3xl p-5 flex gap-3">
      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 18%, transparent)" }}>
        <Icon size={18} color="var(--accent-soft)" />
      </div>
      <div className="min-w-0">
        <div className="text-[14px] font-semibold">{rec.title}</div>
        <div className="text-[13px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{rec.body}</div>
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
                      <Tap haptic="light" aria-label={t("home.cancelDeleteNoteAria")} onClick={() => setPendingDeleteCommentId(null)} className="px-2 py-1 rounded-lg text-[10px] font-semibold" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>Cancel</Tap>
                      <Tap haptic="heavy" aria-label={t("home.confirmDeleteNoteAria")} onClick={() => { deleteComment(c.id); setPendingDeleteCommentId(null); haptics.warning(); }} className="px-2 py-1 rounded-lg text-[10px] font-semibold" style={{ background: "rgba(255,107,107,0.14)", color: "#ff8f8f" }}>Delete</Tap>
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
        <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>Live</span>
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
        <span className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("cal.filter.people")}</span>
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

/** Small, plain-language entry point above Up Next. It intentionally says what
 * is being shown, rather than presenting a cryptic icon-only filter. */
function UpNextFilterControl({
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
    <div className="flex items-center justify-between mb-1.5 px-0.5">
      <span className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{t("home.upNext")}</span>
      <Tap
        haptic="selection"
        onClick={onOpen}
        ariaLabel={t("home.upNextFilter.title")}
        className="min-h-8 max-w-[72%] inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-left"
        style={{
          background: custom ? "color-mix(in srgb, var(--accent) 15%, var(--fill))" : "var(--fill)",
          border: `1px solid ${custom ? "color-mix(in srgb, var(--accent) 36%, var(--card-border))" : "var(--card-border)"}`,
        }}
      >
        <SlidersHorizontal size={13} className="shrink-0" style={{ color: custom ? "var(--accent-soft)" : "var(--text-dim)" }} />
        <span className="text-[11px] font-semibold shrink-0" style={{ color: "var(--text-dim)" }}>{t("home.upNextFilter")}</span>
        <span className="text-[11px] font-semibold truncate" style={{ color: custom ? "var(--accent-soft)" : "var(--text)" }}>{summary}</span>
        <ChevronRight size={13} className="shrink-0" style={{ color: "var(--text-dim)" }} />
      </Tap>
    </div>
  );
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
      <span className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center" style={{ background: checked ? "var(--accent)" : "var(--fill)", border: checked ? "none" : "1px solid var(--card-border)" }}>
        {checked && <Check size={12} color="#fff" strokeWidth={3} />}
      </span>
    </Tap>
  );
}

function NextEventCard({ ev, onEdit }: { ev: SchedEvent; onEdit?: (e: SchedEvent) => void }) {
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
      {ev.location && <div className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }} onClick={(e) => e.stopPropagation()}><LocationLink location={ev.location} /></div>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div className="text-[13px]" style={{ color: "var(--text-dim)" }}>{fmtTime(ev.start)} – {fmtTime(ev.end)} · {Math.round(durationH(ev) * 10) / 10}h</div>
        <WeatherChip dateISO={ev.date} time={ev.start} location={ev.location} eventTitle={ev.title} variant="mini" interactive={false} />
      </div>
    </motion.div>
  );
}

/** Up Next as a vertical card stack — the current event sits on top with slivers
 *  of the previous/next peeking behind it. Swipe up/down to move (next event →
 *  +2 days). A vertical position rail on the right fades in only while you scrub.
 *  No arrows, no bottom dots. */
const UP_NEXT_PEEK = 22;
function UpNextCarousel({
  events,
  activeIndex,
  onActiveIndexChange,
  onEdit,
}: {
  events: SchedEvent[];
  activeIndex?: number;
  onActiveIndexChange?: (index: number) => void;
  onEdit?: (e: SchedEvent) => void;
}) {
  const [internalIndex, setInternalIndex] = useState(0);
  const [active, setActive] = useState(false);
  const hideTimer = useRef<number | null>(null);
  const selectedIndex = activeIndex ?? internalIndex;
  const safe = Math.min(selectedIndex, events.length - 1);
  const setSelectedIndex = onActiveIndexChange ?? setInternalIndex;

  const showRail = () => { if (hideTimer.current) window.clearTimeout(hideTimer.current); setActive(true); };
  const scheduleHide = () => { if (hideTimer.current) window.clearTimeout(hideTimer.current); hideTimer.current = window.setTimeout(() => setActive(false), 1000); };
  useEffect(() => () => { if (hideTimer.current) window.clearTimeout(hideTimer.current); }, []);
  useEffect(() => {
    if (activeIndex == null) setInternalIndex((idx) => Math.min(idx, Math.max(0, events.length - 1)));
  }, [activeIndex, events.length]);

  const go = (delta: number) => {
    const ni = Math.min(events.length - 1, Math.max(0, safe + delta));
    if (ni !== safe) { setSelectedIndex(ni); haptics.selection(); }
  };

  // Manual, HARD-CLAMPED scrub. The card follows the finger by at most ±12px, so
  // it can physically never reach the header or the list below — no escape, ever.
  const NUDGE_MAX = 12;
  const SWIPE_TRIGGER = 38;
  const nudge = useMotionValue(0);
  const swipe = useRef<{ y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const onScrubStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!multi) return;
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
    // We captured the pointer, so the inner card's own click won't fire — drive
    // tap-to-edit from here, and suppress any synthesized click either way.
    suppressClick.current = true;
    window.setTimeout(() => { suppressClick.current = false; }, 320);
    if (dy < -SWIPE_TRIGGER) go(1);
    else if (dy > SWIPE_TRIGGER) go(-1);
    else if (!sw.moved) onEdit?.(current); // a clean tap → open the editor
    scheduleHide();
  };
  const handleEdit = onEdit ? (ev: SchedEvent) => { if (suppressClick.current) return; onEdit(ev); } : undefined;

  const current = events[safe];
  if (!current) return null;
  const multi = events.length > 1;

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
      style={{
        // symmetric peek room top/bottom (matches the absolute layer insets), plus
        // a little extra at the bottom for the current card's drop shadow. The box
        // clips so a scrub or peek can't bleed onto the header or the list below.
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
                animate={{ opacity: s.opacity, scale: s.scale, y: s.y }}
                exit={{ opacity: 0, scale: 0.88 }}
                transition={spring}
                style={{
                  zIndex: s.z,
                  pointerEvents: rel === 0 ? "auto" : "none",
                  borderRadius: 24,
                  filter: rel === 0 ? "none" : "brightness(0.72) saturate(0.9)",
                  touchAction: rel === 0 && multi ? "none" : "auto",
                  overscrollBehavior: "contain",
                }}
                onPointerDown={rel === 0 ? onScrubStart : undefined}
                onPointerMove={rel === 0 ? onScrubMove : undefined}
                onPointerUp={rel === 0 ? onScrubEnd : undefined}
                onPointerCancel={rel === 0 ? onScrubEnd : undefined}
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
                  <NextEventCard ev={ev} onEdit={rel === 0 ? handleEdit : undefined} />
                </motion.div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* vertical position rail — appears only while the carousel is in use */}
      {multi && (
        <motion.div
          className="absolute right-1 flex flex-col items-center gap-1.5"
          style={{ top: "50%", translateY: "-50%", zIndex: 30 }}
          initial={false}
          animate={{ opacity: active ? 1 : 0 }}
          transition={{ duration: 0.2 }}
        >
          {events.slice(0, 8).map((e, i) => (
            <span key={e.id} className="rounded-full transition-all duration-200"
              style={{ width: 4, height: i === safe ? 14 : 4, background: i === safe ? "var(--accent)" : "var(--card-border)" }} />
          ))}
        </motion.div>
      )}
    </div>
  );
}

/** Names the multi-day span the shown day falls inside (a trip, a conference) — the
 *  Today tab's counterpart to the day/week/month tinting in CalendarScreen, since a
 *  span's own event object only lives on its first day and would otherwise be
 *  invisible on every other day of the trip. */
function MultiDaySpanBanner({ span }: { span?: MultiDaySpan }) {
  if (!span) return null;
  return (
    <div className="rounded-2xl px-3.5 py-2.5 flex items-center gap-2.5" style={{ background: `color-mix(in srgb, ${span.color || "var(--accent)"} 16%, var(--bg-soft))`, border: `1px solid color-mix(in srgb, ${span.color || "var(--accent)"} 40%, transparent)` }}>
      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: span.color || "var(--accent)" }} />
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
  if (events.length === 0) return <div className="glass rounded-3xl p-6 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div>;
  const rows: React.ReactNode[] = [];
  events.forEach((e, i) => {
    const m = categoryMeta(e.category);
    const eventColor = homeEventColor(e);
    const shared = isSharedEvent(e);
    const prev = events[i - 1];
    const prevOv = prev ? overlapMinutes(prev.start, prev.end, e.start, e.end) : 0; // overlap with card above
    const overlapping = prevOv > 0;
    // Same split as the calendar day list: a shared event overlapping the user's own
    // isn't something they can unilaterally fix, so it blends proportionally instead of
    // getting the amber "conflict" treatment. Only own-vs-own is a real conflict.
    const sharedOverlap = overlapping && !!prev && overlapInvolvesShared(prev, e);
    const ownOverlap = overlapping && !sharedOverlap;
    const overlapRatioValue = prev ? overlapRatio(prev.start, prev.end, e.start, e.end) : 0;
    rows.push(
      <motion.div key={e.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.04 }}
        className="relative"
        // Cards are translucent, so a stacked card previously let the card beneath show
        // straight through it and neither was readable. Back the stacked card with the
        // opaque page colour so it composites exactly like a normal card and each row in
        // the stack stays legible. Applied here rather than on the card so per-event
        // appearance colours survive.
        style={{
          marginTop: ownOverlap
            ? -Math.min(MAX_OVERLAP_TUCK, Math.round(prevOv * 0.7))
            : sharedOverlap
              ? -Math.round(overlapRatioValue * MAX_OVERLAP_TUCK)
              : undefined,
          zIndex: overlapping ? 20 + i : 1,
          ...(overlapping ? { background: "var(--bg-soft)", borderRadius: 16 } : {}),
        }}>
        {ownOverlap && onFix && prev && (
          <Tap haptic="light" onClick={() => onFix(prev, e)}
            className="absolute -top-2.5 right-3 z-30 flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold"
            style={{ background: "#ffb454", color: "#1a1206", boxShadow: "0 4px 12px -3px rgba(0,0,0,0.5)" }}>
            <AlertTriangle size={11} /> {fmtMins(prevOv)} · {t("overlap.fix")}
          </Tap>
        )}
        <Tap haptic="light" onClick={() => onEdit?.(e)} disabled={!onEdit}
          className="w-full text-left glass rounded-2xl p-3.5 flex items-center gap-3"
          style={{ ...eventAppearanceStyle(e, eventColor), opacity: e.cancelled ? 0.5 : e.done ? 0.72 : 1, ...(ownOverlap ? { boxShadow: "0 10px 28px -12px rgba(0,0,0,0.7)", borderLeft: "3px solid #ffb454" } : sharedOverlap ? { boxShadow: "0 6px 18px -10px rgba(0,0,0,0.45)" } : {}) }}>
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
          </div>
          <WeatherChip dateISO={e.date} time={e.start} location={e.location} eventTitle={e.title} variant="mini" interactive={false} />
          <span className="text-[12px] tabular-nums shrink-0 self-start mt-0.5" style={{ color: "var(--text-dim)" }}>{fmtTime(e.start)}–{fmtTime(e.end)}</span>
          {onEdit && <ChevronRight size={15} color="var(--text-dim)" className="shrink-0 self-start mt-0.5" />}
        </Tap>
      </motion.div>
    );
    // "+" slot after each event (covers between-events and after-last). Hidden where this
    // event overlaps the next — that clash must be fixed before you can insert into the gap.
    const next = events[i + 1];
    const overlapsNext = !!next && overlapMinutes(e.start, e.end, next.start, next.end) > 0;
    if (onInsert && !overlapsNext) rows.push(<InsertSlot key={`ins-${e.id}`} onClick={() => onInsert(e, next)} />);
  });
  return <div className="space-y-2">{rows}</div>;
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
  const addEvent = useStore((s) => s.addEvent);
  const updateEvent = useStore((s) => s.updateEvent);
  const [cancelScopeEvent, setCancelScopeEvent] = useState<SchedEvent | null>(null);
  const dayEvents = useMemo(() => {
    if (!date) return [] as SchedEvent[];
    return expandEvents(events, dayjs(date).startOf("day"), dayjs(date).endOf("day"), { rotationCycles, breaks })
      .filter((e) => e.date === date)
      .sort((a, b) => compareEventTimes(a.start, b.start));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [breaks, events, date, rotationCycles]);
  const load = dayEvents.filter((e) => !e.cancelled && !e.allDay && !e.reminder).reduce((h, e) => h + durationH(e), 0);
  const busy = load >= 10;
  const isRecurringEvent = (event: SchedEvent) => (!!event.recurrence && event.recurrence !== "none") || (!!event.rotationCycleId && Number.isInteger(event.rotationDayIndex));
  const cancelPatch = (event: SchedEvent): Partial<SchedEvent> => ({
    cancelled: !event.cancelled,
    ...(!event.cancelled ? { done: false } : {}),
  });
  const requestCancelToggle = (event: SchedEvent) => {
    if (isRecurringEvent(event)) {
      haptics.warning();
      setCancelScopeEvent(event);
      return;
    }
    updateEvent(event.id, cancelPatch(event));
    haptics.impact("light");
  };
  const applyCancelScope = (scope: "this" | "series") => {
    if (!cancelScopeEvent) return;
    const patch = cancelPatch(cancelScopeEvent);
    if (scope === "this" && isRecurringEvent(cancelScopeEvent)) {
      const base = events.find((event) => event.id === cancelScopeEvent.id) || cancelScopeEvent;
      addEvent(detachedRecurringOccurrenceDraft(cancelScopeEvent, patch));
      updateEvent(cancelScopeEvent.id, detachRecurringOccurrencePatch(base, cancelScopeEvent.date));
    } else {
      updateEvent(cancelScopeEvent.id, patch);
    }
    setCancelScopeEvent(null);
    haptics.impact("light");
  };

  useEffect(() => {
    if (!date) setCancelScopeEvent(null);
  }, [date]);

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
                const eventColor = e.color || m.color;
                return (
                  <div key={e.id} className="glass rounded-2xl p-3 flex items-center gap-3" style={{ ...eventAppearanceStyle(e, eventColor), opacity: e.cancelled ? 0.5 : e.done ? 0.72 : 1 }}>
                    <div className="w-1 self-stretch rounded-full" style={{ background: eventColor }} />
                    <Tap haptic="light" onClick={() => onEditEvent(e)} className="flex-1 min-w-0 text-left">
                      <div className="font-semibold text-[14px] truncate" style={{ textDecoration: e.cancelled || e.done ? "line-through" : "none" }}>{priorityMark(e) ? `${priorityMark(e)} ` : ""}{m.emoji} {e.title}</div>
                      <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{fmtTime(e.start)}–{fmtTime(e.end)} · {Math.round(durationH(e) * 10) / 10}h{e.location ? ` · ${e.location}` : ""}</div>
                      <EventMetaLine event={e} dayEvents={dayEvents} />
                    </Tap>
                    <Tap haptic="medium" onClick={() => requestCancelToggle(e)}
                      className="px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold shrink-0"
                      style={{ background: e.cancelled ? "color-mix(in srgb, var(--accent) 16%, transparent)" : "var(--fill-2)", color: e.cancelled ? "var(--accent-soft)" : "var(--text-dim)" }}>
                      {e.cancelled ? t("event.restore") : t("event.cancel")}
                    </Tap>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Sheet>
      <Sheet open={!!cancelScopeEvent} onClose={() => setCancelScopeEvent(null)} title={t("recur.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
        <div className="space-y-2.5 pb-1">
          <DayScopeOption icon={CalendarClock} title={t("recur.thisOnly")} sub={t("recur.thisSub")} onClick={() => applyCancelScope("this")} />
          <DayScopeOption icon={Repeat} title={t("recur.all")} sub={t("recur.allSub")} grad onClick={() => applyCancelScope("series")} />
          <Tap haptic="light" onClick={() => setCancelScopeEvent(null)} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
            {t("common.cancel")}
          </Tap>
        </div>
      </Sheet>
    </>
  );
}

function DayScopeOption({
  icon: Icon,
  title,
  sub,
  onClick,
  grad,
}: {
  icon: typeof AlertTriangle;
  title: string;
  sub: string;
  onClick: () => void;
  grad?: boolean;
}) {
  return (
    <Tap haptic="medium" onClick={onClick} className="w-full rounded-2xl p-3.5 flex items-center gap-3 text-left"
      style={{ background: grad ? "var(--grad)" : "var(--fill)", color: grad ? "#fff" : "var(--text)", border: "1px solid var(--card-border)" }}>
      <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: grad ? "rgba(255,255,255,0.18)" : "var(--fill-2)" }}>
        <Icon size={18} color={grad ? "#fff" : "var(--accent-soft)"} />
      </div>
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold">{title}</div>
        <div className="text-[12px] leading-snug" style={{ color: grad ? "rgba(255,255,255,0.74)" : "var(--text-dim)" }}>{sub}</div>
      </div>
    </Tap>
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

/** Upcoming events from now through the next 2 days (occurrences expanded), soonest first. */
function upcomingEvents(events: SchedEvent[], untilDays = 2, options: EventExpansionOptions = {}): SchedEvent[] {
  const now = dayjs();
  const until = now.add(untilDays, "day");
  return expandEvents(events, now.subtract(1, "day"), until, options)
    .filter((e) => {
      if (!isTimedEvent(e)) return false; // all-day / reminders live in the header bar
      const start = dayjs(`${e.date}T${e.start}`);
      return !e.cancelled && start.isAfter(now) && start.isBefore(until);
    })
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
}
