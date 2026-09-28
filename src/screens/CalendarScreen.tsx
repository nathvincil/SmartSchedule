import EventRoom from "../components/EventRoom";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject, PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from "react";
import { AnimatePresence, motion, useMotionValue } from "motion/react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Check, ArrowLeftRight, Trash2, CheckSquare, Repeat, AlertTriangle, Tag, DollarSign, CalendarDays, CalendarClock, Pencil, Plus, Layers, Maximize2, Minimize2, Share2, SlidersHorizontal, type LucideIcon } from "lucide-react";
import ShareFilterDrawer from "../components/ShareFilterDrawer";
import { selectVisibleEvents, useStore } from "../lib/store";
import CalendarConnectionStatus from "../components/CalendarConnectionStatus";
import { CATEGORY_META } from "../lib/theme";
import { expandEvents, durationH, fmtTime, fmtMins, toMin, fromMin, overlapMinutes, overlapRatio, isTimedEvent } from "../lib/date";
import type { SchedEvent, Expense, Goal, Category, Recurrence, UserProfile } from "../lib/types";
import { TIERS } from "../lib/tiers";
import { MAX_OVERLAP_TUCK, PrimaryButton, Sheet, Tap, spring } from "../components/ui";
import EventEditor from "../components/EventEditor";
import EventDetailSheet from "../components/EventDetailSheet";
import OverlapFixSheet from "../components/OverlapFixSheet";
import MoneyCalendar from "../components/MoneyCalendar";
import ExpenseSheet from "../components/ExpenseSheet";
import GoalEditor from "../components/GoalEditor";
import AllDayReminderBar from "../components/AllDayReminderBar";
import Paywall from "../components/Paywall";
import LocationLink from "../components/LocationLink";
import WeatherChip from "../components/WeatherChip";
import DayTimeRail from "../components/DayTimeRail";
import SharedEventIndicator from "../components/SharedEventIndicator";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { specialDayLabel } from "../lib/launchGreeting";
import { completionXp, xpForCourseItemCompletion } from "../lib/xp";
import { leaderboardCategoryKeyForCourse } from "../lib/courseCategory";
import { reportXpEvent, semesterBoundsForItems, semesterKeyForCourse } from "../lib/leaderboard";
import { eventTimeSwapPatches, recurringDonePatchForScope, scopedEventDeletePlan, scopedEventMutationPlan } from "../lib/recurrenceScope";
import { canDeleteShared, canEditShared, isSharedEvent, mutateSharedEvent, overlapInvolvesShared } from "../lib/shareSync";
import { shareOwnerAccent } from "../lib/shareScope";
import ShareScheduleFlow from "../components/ShareScheduleFlow";
import { proposeSharedEventEdit } from "../lib/proposals";
import { sharedSourceNameForViewer } from "../lib/userFacingText";
import { buildMultiDaySpanIndex, type MultiDaySpan } from "../lib/multiDay";
import { eventAppearanceStyle, resolveEventColor } from "../lib/eventAppearance";
import { cycleLabelForDate, rotationCycleWithBreaks } from "../lib/rotation";
import { taskProgress } from "../lib/taskProgress";
import { isAndroidNative } from "../lib/platform";
import { isConflictAlertSuppressed } from "../lib/retention";

const isRecurring = (e?: SchedEvent | null) => !!e && ((!!e.recurrence && e.recurrence !== "none") || (!!e.rotationCycleId && Number.isInteger(e.rotationDayIndex)));
const overlaps = (aS: string, aE: string, bS: string, bE: string) => toMin(aS) < toMin(bE) && toMin(bS) < toMin(aE);
function eventAccentColor(event: SchedEvent): string {
  return resolveEventColor(event, isSharedEvent(event) ? shareOwnerAccent(event.shareOwnerUid).border : (CATEGORY_META[event.category] || CATEGORY_META.other).color);
}
function sharedOwnerLabel(event: SchedEvent, nicknames: Readonly<Record<string, string>>): string {
  if (!isSharedEvent(event)) return "";
  return sharedSourceNameForViewer(event, nicknames, "Shared");
}
type CalendarView = "day" | "week" | "month";
type PendingSwap = { draggedId: string; targetId: string; groupIds?: string[] };
type PendingDelete = { events: SchedEvent[] };
type PendingBulkPatch = { events: SchedEvent[]; patch: Partial<SchedEvent> };
const HOLD_TO_DRAG_MS = 650;
const HOLD_CANCEL_PX = 20;

export default function CalendarScreen({ onSelectedDateChange }: { onSelectedDateChange?: (date: string) => void }) {
  const t = useT();
  const events = useStore((s) => selectVisibleEvents(s));
  const rawEvents = useStore((s) => s.events);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const addEvent = useStore((s) => s.addEvent);
  const updateEvent = useStore((s) => s.updateEvent);
  const deleteEvent = useStore((s) => s.deleteEvent);
  const userProfile = useStore((s) => s.userProfile);
  const expenses = useStore((s) => s.expenses);
  const addExpense = useStore((s) => s.addExpense);
  const updateExpense = useStore((s) => s.updateExpense);
  const deleteExpense = useStore((s) => s.deleteExpense);
  const tier = useStore((s) => s.tier);
  const sharingConfig = useStore((s) => s.sharingConfig);
  const sharingEnabled = sharingConfig?.sharing.enabled === true;
  const retention = useStore((s) => s.retention);
  const shareView = useStore((s) => s.shareView);
  const shareFilterActive = shareView.hiddenOwnerUids.length > 0 || shareView.categories.length > 0;
  const [shareFlowOpen, setShareFlowOpen] = useState(false);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [pendingSwap, setPendingSwap] = useState<PendingSwap | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [pendingBulkPatch, setPendingBulkPatch] = useState<PendingBulkPatch | null>(null);

  // money mode
  const [mode, setMode] = useState<"calendar" | "money">("calendar");
  const [expenseEditing, setExpenseEditing] = useState<Expense | null>(null);
  const [expenseFlow, setExpenseFlow] = useState<"income" | "expense">("expense");
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [goalEditing, setGoalEditing] = useState<Goal | null>(null);
  const [goalOpen, setGoalOpen] = useState(false);
  const [paywallOpen, setPaywallOpen] = useState(false);

  const [selected, setSelected] = useState(dayjs().format("YYYY-MM-DD"));
  const [dayPreviewDate, setDayPreviewDate] = useState<string | null>(null);
  const [view, setView] = useState<CalendarView>("day");
  const [monthExpanded, setMonthExpanded] = useState(false);
  const [editing, setEditing] = useState<SchedEvent | null>(null);
  const [detailEvent, setDetailEvent] = useState<SchedEvent | null>(null);
  const [fixPair, setFixPair] = useState<{ first: SchedEvent; second: SchedEvent } | null>(null);
  const [insertSeed, setInsertSeed] = useState<Partial<SchedEvent> | null>(null);
  // Insert into the gap after `prev` (before `next`, if any) on the selected day.
  const onInsert = (prev?: SchedEvent, next?: SchedEvent) => {
    const start = prev?.end || "09:00";
    let endM = toMin(start) + 60;
    if (next?.start && toMin(next.start) > toMin(start)) endM = Math.min(endM, toMin(next.start));
    if (endM <= toMin(start)) endM = toMin(start) + 30;
    haptics.impact("light");
    setInsertSeed({ date: selected, start, end: fromMin(endM) });
  };

  // selection + drag state
  const [selectMode, setSelectMode] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const draggingIdRef = useRef<string | null>(null);
  const hoverIdRef = useRef<string | null>(null);
  const pickedRef = useRef<Set<string>>(picked);
  const dayEventsRef = useRef<SchedEvent[]>([]);

  // Keep the Day.js range objects stable between unrelated UI updates. The month
  // grid and its recurrence expansion depend on these values; recreating them on
  // every render defeated the memoization and made month navigation re-run the
  // expensive range work even when the selected date had not changed.
  const selectedDay = useMemo(() => dayjs(selected), [selected]);
  const weekStart = useMemo(() => selectedDay.startOf("week"), [selectedDay]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => weekStart.add(i, "day")), [weekStart]);
  const monthStart = useMemo(() => selectedDay.startOf("month").startOf("week"), [selectedDay]);
  const monthEnd = useMemo(() => selectedDay.endOf("month").endOf("week"), [selectedDay]);
  const monthDays = useMemo(() => {
    const count = monthEnd.diff(monthStart, "day") + 1;
    return Array.from({ length: count }, (_, i) => monthStart.add(i, "day"));
  }, [monthEnd, monthStart]);

  useEffect(() => {
    onSelectedDateChange?.(selected);
  }, [onSelectedDateChange, selected]);

  const dayEventsAll = useMemo(() => {
    const d = dayjs(selected);
    return expandEvents(events, d.startOf("day"), d.endOf("day"), { rotationCycles, breaks })
      .filter((e) => e.date === selected)
      .sort((a, b) => a.start.localeCompare(b.start));
  }, [breaks, events, rotationCycles, selected]);
  // All-day events & reminders ride in the header bar; only timed blocks go in the list.
  const dayEvents = useMemo(() => dayEventsAll.filter(isTimedEvent), [dayEventsAll]);
  const dayHeaderItems = useMemo(() => dayEventsAll.filter((e) => !isTimedEvent(e)), [dayEventsAll]);

  useLayoutEffect(() => {
    dayEventsRef.current = dayEvents;
  }, [dayEvents]);

  useEffect(() => {
    pickedRef.current = picked;
  }, [picked]);

  // ONE expansion for the whole month, not two. This used to run expandEvents twice over the
  // identical range with identical deps (once to count, once to group) — and the grouping
  // pass rebuilt and re-sorted a day's whole array on every insertion, which is quadratic in
  // events-per-day. Together they were the single blocking task on opening Calendar (~54ms
  // measured on a desktop with a term's worth of recurring events; several times that on a
  // phone). Now: expand once, push, sort each day once.
  // One expansion for the whole month instead of two identical ones, and each day sorted
  // once rather than re-sorted on every insertion (the old grouping pass was quadratic in
  // events-per-day). NOTE: measured A/B, this is NOT what makes month navigation slow —
  // blocking time was ~360ms either way. It is kept because it is strictly less work, not
  // because it fixed the hitch. The real cost is elsewhere in the month re-render.
  const eventsByDay = useMemo(() => {
    const map: Record<string, SchedEvent[]> = {};
    for (const e of expandEvents(events, monthStart, monthEnd, { rotationCycles, breaks })) {
      (map[e.date] ||= []).push(e);
    }
    for (const day of Object.keys(map)) map[day].sort((a, b) => a.start.localeCompare(b.start));
    return map;
  }, [breaks, events, monthEnd, monthStart, rotationCycles]);

  const eventCountByDay = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [day, dayEvents] of Object.entries(eventsByDay)) map[day] = dayEvents.length;
    return map;
  }, [eventsByDay]);

  const selectedCycleLabels = useMemo(
    () => rotationCycles.map((cycle) => cycleLabelForDate(rotationCycleWithBreaks(cycle, breaks), selected)).filter((label): label is string => !!label),
    [breaks, rotationCycles, selected],
  );

  // monthStart/monthEnd already pad out to full weeks around the current month, so
  // this one index covers every day the week AND month views can show — no separate
  // range needed for WeekStrip/WeekOverview.
  const spanByDay = useMemo(
    () => buildMultiDaySpanIndex(events, monthStart.format("YYYY-MM-DD"), monthEnd.format("YYYY-MM-DD")),
    [events, monthStart, monthEnd],
  );
  const selectedSpan = spanByDay.get(selected);

  const evById = (id: string) => dayEventsRef.current.find((e) => e.id === id);
  const selectedEvents = () => dayEventsRef.current.filter((e) => pickedRef.current.has(e.id));
  const routeUpdateEvent = (event: SchedEvent, patch: Partial<SchedEvent>) => {
    if (isSharedEvent(event)) {
      if (!canEditShared(event)) { haptics.warning(); return; }
      void proposeSharedEventEdit({ shareId: event.shareId, eventId: event.id, patch }).then(() => haptics.success()).catch(() => haptics.error());
      return;
    }
    updateEvent(event.id, patch);
  };
  const routeDeleteEvent = (event: SchedEvent) => {
    if (isSharedEvent(event)) {
      if (!canDeleteShared(event)) { haptics.warning(); return; }
      void mutateSharedEvent(event.shareId, event.id, "delete").catch(() => haptics.error());
      return;
    }
    deleteEvent(event.id);
  };

  const updateOccurrenceOrSeries = (ev: SchedEvent, patch: Partial<SchedEvent>, scope: "this" | "all") => {
    if (isSharedEvent(ev)) {
      routeUpdateEvent(ev, patch);
      return;
    }
    const series = rawEvents.find((event) => event.id === ev.id) || ev;
    const plan = scopedEventMutationPlan(series, ev, patch, scope === "this" ? "this" : "series");
    if (plan.kind === "detach") {
      updateEvent(plan.eventId, plan.seriesPatch);
      addEvent(plan.detached);
    } else {
      routeUpdateEvent(series, plan.patch);
    }
  };

  const deleteOccurrenceOrSeries = (ev: SchedEvent, scope: "this" | "all") => {
    if (isSharedEvent(ev)) {
      routeDeleteEvent(ev);
      return;
    }
    const series = rawEvents.find((event) => event.id === ev.id) || ev;
    const plan = scopedEventDeletePlan(series, ev, scope === "this" ? "this" : "series");
    if (plan.kind === "exclude") updateEvent(plan.eventId, plan.seriesPatch);
    else routeDeleteEvent(series);
  };

  const onCardClick = (e: SchedEvent) => {
    if (e.combinedSources?.length) { setDetailEvent(e); return; }
    if (selectMode) {
      haptics.selection();
      setPicked((p) => {
        const n = new Set(p);
        n.has(e.id) ? n.delete(e.id) : n.add(e.id);
        return n;
      });
    } else {
      setDetailEvent(e);
    }
  };

  const onDragMove = (ev: any) => {
    const x = ev.clientX ?? ev.touches?.[0]?.clientX;
    const y = ev.clientY ?? ev.touches?.[0]?.clientY;
    if (x == null) return;
    const activeDragId = ev.draggedId ?? draggingIdRef.current;
    const activePicked = pickedRef.current;
    let found: string | null = null;
    for (const [id, el] of Object.entries(cardRefs.current)) {
      if (!el || id === activeDragId) continue;
      if (activePicked.size > 0 && activePicked.has(id)) continue; // don't target the group itself
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        found = id;
        break;
      }
    }
    hoverIdRef.current = found;
    setHoverId((prev) => (prev === found ? prev : found));
  };

  const commitSwap = (draggedId: string, targetId: string) => {
    const dragged = evById(draggedId);
    const target = evById(targetId);
    if (!dragged || !target) return;

    const activePicked = pickedRef.current;
    const groupMode = activePicked.size >= 1 && activePicked.has(draggedId);
    const group = groupMode ? [...activePicked].map((id) => evById(id)).filter(Boolean) as SchedEvent[] : [];
    for (const [event, patch] of eventTimeSwapPatches(dragged, target, group)) routeUpdateEvent(event, patch);
    haptics.success();
  };

  const selectedSwapSnapshot = (swap: PendingSwap): SchedEvent[] => {
    if (!swap.groupIds?.length) return [] as SchedEvent[];
    const ids = new Set(swap.groupIds);
    return dayEventsRef.current.filter((e) => ids.has(e.id));
  };

  const swapMoves = (swap: PendingSwap): [SchedEvent, { start: string; end: string }][] => {
    const dragged = evById(swap.draggedId);
    const target = evById(swap.targetId);
    if (!dragged || !target) return [] as [SchedEvent, { start: string; end: string }][];
    const group = selectedSwapSnapshot(swap);
    return eventTimeSwapPatches(dragged, target, group);
  };

  const onDragEnd = (draggedId: string) => {
    const dropTargetId = hoverIdRef.current;
    const activePicked = pickedRef.current;
    if (dropTargetId && dropTargetId !== draggedId) {
      const dragged = evById(draggedId);
      const target = evById(dropTargetId);
      const groupMode = activePicked.size >= 1 && activePicked.has(draggedId);
      const swap: PendingSwap = groupMode ? { draggedId, targetId: dropTargetId, groupIds: [...activePicked] } : { draggedId, targetId: dropTargetId };
      const participants = groupMode ? [...selectedSwapSnapshot(swap), target].filter(Boolean) as SchedEvent[] : [dragged, target].filter(Boolean) as SchedEvent[];
      if (participants.some(isRecurring)) {
        setPendingSwap(swap); // ask: this day or all?
      } else {
        commitSwap(draggedId, dropTargetId);
      }
    } else {
      haptics.impact("light");
    }
    draggingIdRef.current = null;
    hoverIdRef.current = null;
    setDraggingId(null);
    setHoverId(null);
  };

  /** Apply a swap honoring recurrence scope ("this" overrides one date, "all" moves the series). */
  const applyScopedSwap = (scope: "this" | "all") => {
    if (!pendingSwap) return;
    const moves = swapMoves(pendingSwap);
    if (!moves.length) { setPendingSwap(null); return; }
    for (const [ev, nt] of moves) {
      updateOccurrenceOrSeries(ev, nt, scope);
    }
    haptics.success();
    setPendingSwap(null);
  };

  // look-ahead conflicts for "move all occurrences"
  const swapConflicts = useMemo(() => {
    if (!pendingSwap) return [] as { title: string; date: string }[];
    const moved = swapMoves(pendingSwap);
    if (!moved.length) return [];
    const movingIds = new Set(moved.map(([ev]) => ev.id));
    const out: { title: string; date: string }[] = [];
    const check = (ev: SchedEvent, nt: { start: string; end: string }) => {
      if (!isRecurring(ev)) return;
      const occurrences = expandEvents(
        [{ ...ev, start: nt.start, end: nt.end }],
        dayjs(ev.date).add(1, "day"),
        dayjs(ev.date).add(90, "day"),
        { rotationCycles, breaks },
      ).slice(0, 4);
      for (const occurrence of occurrences) {
        const iso = occurrence.date;
        const d = dayjs(iso);
        const dayEvs = expandEvents(rawEvents, d.startOf("day"), d.endOf("day"), { rotationCycles, breaks })
          .filter((x) => x.date === iso && !movingIds.has(x.id) && !x.cancelled && !x.allDay && !x.reminder && !isSharedEvent(x));
        for (const x of dayEvs) if (overlaps(nt.start, nt.end, x.start, x.end) && !isConflictAlertSuppressed(retention, occurrence, x)) out.push({ title: x.title, date: iso });
      }
    };
    for (const [ev, nt] of moved) check(ev, nt);
    return out.slice(0, 4);
  }, [breaks, pendingSwap, rawEvents, rotationCycles, retention]);

  const exitSelect = () => {
    setSelectMode(false);
    setPicked(new Set());
  };

  const deleteSelected = () => {
    const selection = selectedEvents();
    if (selection.some(isRecurring)) {
      haptics.warning();
      setPendingDelete({ events: selection });
      return;
    }
    haptics.warning();
    selection.forEach((event) => routeDeleteEvent(event));
    exitSelect();
  };

  const applyBulkEdit = (patch: Partial<SchedEvent>) => {
    const selection = selectedEvents();
    if (selection.some(isRecurring)) {
      haptics.warning();
      setBulkEditOpen(false);
      setPendingBulkPatch({ events: selection, patch });
      return;
    }
    selection.forEach((event) => routeUpdateEvent(event, patch));
    haptics.success();
    setBulkEditOpen(false);
    exitSelect();
  };

  const applyScopedDelete = (scope: "this" | "all") => {
    const eventsToDelete = pendingDelete?.events || [];
    for (const event of eventsToDelete) deleteOccurrenceOrSeries(event, scope);
    haptics.warning();
    setPendingDelete(null);
    exitSelect();
  };

  const applyScopedBulkEdit = (scope: "this" | "all") => {
    const pending = pendingBulkPatch;
    if (!pending) return;
    for (const event of pending.events) {
      const patch = scope === "this" && isRecurring(event)
        ? { ...pending.patch, recurrence: "none" as Recurrence }
        : pending.patch;
      updateOccurrenceOrSeries(event, patch, scope);
    }
    haptics.success();
    setPendingBulkPatch(null);
    exitSelect();
  };

  const move = (dir: -1 | 1) => {
    const unit = view === "month" ? "month" : view === "week" ? "week" : "day";
    setSelected(dayjs(selected).add(dir, unit).format("YYYY-MM-DD"));
    exitSelect();
  };

  const onCalendarSwipe = (_: unknown, info: { offset: { x: number; y: number } }) => {
    const { x, y } = info.offset;
    if (Math.abs(x) < 72 || Math.abs(x) < Math.abs(y) * 1.35) return;
    move(x < 0 ? 1 : -1);
    haptics.selection();
  };

  const goToday = () => {
    setSelected(dayjs().format("YYYY-MM-DD"));
    exitSelect();
  };

  const openDay = (iso: string) => {
    setSelected(iso);
    setView("day");
    exitSelect();
  };

  return (
    <div className="app-page app-page-wide">
      <CalendarConnectionStatus/>
      {/* Header in its own stacking layer above the content, with a soft backing —
          a dragged event card can never paint over it. */}
      <div className="relative" style={{ zIndex: 20 }}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <h1 className="calendar-title text-[24px] font-bold tracking-tight flex-1 min-w-0 truncate">
          {mode === "money" ? t("money.title") : view === "week" ? `${weekStart.format("MMM D")} - ${weekStart.add(6, "day").format("MMM D")}` : selectedDay.format("MMMM YYYY")}
        </h1>
        <div className="shrink-0">
          <Tap haptic="selection" data-tour="tour-calendar-money-view" onClick={() => { setMode(mode === "money" ? "calendar" : "money"); haptics.impact("light"); }}
            ariaLabel={mode === "money" ? "Show calendar" : "Show money"}
            className="relative w-11 h-11 rounded-full flex items-center justify-center shrink-0 overflow-hidden"
            style={{ background: mode === "money" ? "var(--grad)" : "var(--fill)", border: "1px solid var(--card-border)" }}>
            <AnimatePresence mode="wait">
              <motion.span key={mode} initial={{ rotate: -90, opacity: 0, scale: 0.7 }} animate={{ rotate: 0, opacity: 1, scale: 1 }} exit={{ rotate: 90, opacity: 0, scale: 0.7 }} transition={spring} className="flex">
                {mode === "money" ? <CalendarDays size={18} color="#fff" strokeWidth={2.6} /> : <DollarSign size={18} color="var(--accent-soft)" strokeWidth={2.6} />}
              </motion.span>
            </AnimatePresence>
          </Tap>
        </div>
      </div>
      {mode === "calendar" && (
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tap ariaLabel={`Previous ${view}`} haptic="light" onClick={() => move(-1)} className="glass w-11 h-11 rounded-full flex items-center justify-center"><ChevronLeft size={18} /></Tap>
            <Tap haptic="light" onClick={goToday} ariaLabel={t("cal.todayBtn")} className="calendar-today-control glass px-4 h-11 rounded-full flex items-center justify-center text-xs font-semibold"><CalendarClock size={16} className="calendar-today-icon" aria-hidden="true" /><span className="calendar-today-label">{t("cal.todayBtn")}</span></Tap>
            <Tap ariaLabel={`Next ${view}`} haptic="light" onClick={() => move(1)} className="glass w-11 h-11 rounded-full flex items-center justify-center"><ChevronRight size={18} /></Tap>
          </div>
          {sharingEnabled && (
            <div className="flex items-center gap-2">
              <Tap haptic="selection" onClick={() => { haptics.selection(); setShareFlowOpen(true); }} ariaLabel={t("cal.share")} className="glass w-11 h-11 rounded-full flex items-center justify-center" style={{ color: "var(--accent-soft)" }}>
                <Share2 size={17} />
              </Tap>
              <Tap haptic="selection" onClick={() => { haptics.selection(); setFilterDrawerOpen(true); }} ariaLabel={t("cal.filter.title")} className="relative glass w-11 h-11 rounded-full flex items-center justify-center" style={{ color: "var(--accent-soft)" }}>
                <SlidersHorizontal size={17} />
                {shareFilterActive && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full" style={{ background: "#ff5c5c", border: "1.5px solid var(--bg-soft)" }} aria-hidden="true" />}
              </Tap>
            </div>
          )}
        </div>
      )}
      </div>

      {mode === "money" ? (
        <MoneyCalendar
          locked={!TIERS[tier].limits.payForecast}
          onUpgrade={() => { haptics.warning(); setPaywallOpen(true); }}
          onEditShift={(id) => { const e = events.find((x) => x.id === id); if (e) setEditing(e); }}
          onEditExpense={(id) => { const e = expenses.find((x) => x.id === id); if (e) { setExpenseEditing(e); setExpenseFlow(e.flow || "expense"); setExpenseOpen(true); } }}
          onAddExpense={() => { setExpenseEditing(null); setExpenseFlow("expense"); setExpenseOpen(true); }}
          onAddIncome={() => { setExpenseEditing(null); setExpenseFlow("income"); setExpenseOpen(true); }}
          onEditGoal={(g) => { setGoalEditing(g); setGoalOpen(true); }}
          onAddGoal={() => { setGoalEditing(null); setGoalOpen(true); }}
        />
      ) : (
      <motion.div
        // Expanded month is deliberately taller than the viewport (scroll to see the rest of the
        // grid), so a horizontal swipe-to-change-month gesture there is genuinely ambiguous against
        // the vertical scroll a tall grid demands. Disable the swipe there — the chevron buttons in
        // the header remain the unambiguous way to change months — and keep it for day/week/compact
        // month, which stay within one screen.
        drag={draggingId || (view === "month" && monthExpanded) ? false : "x"}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.18}
        dragMomentum={false}
        onDragEnd={onCalendarSwipe}
        // fill the visible area so a horizontal swipe in the empty space below the day registers too
        style={{ position: "relative", zIndex: 0, touchAction: "pan-y", minHeight: "calc(100dvh - 220px)" }}
      >
      <div data-tour="tour-calendar-view-toggle" className="flex gap-2 p-1 rounded-2xl mb-5" style={{ background: "var(--fill)" }}>
        {(["day", "week", "month"] as CalendarView[]).map((v) => {
          const active = view === v;
          return (
            <Tap key={v} haptic="selection" data-tour={`tour-calendar-view-${v}`} onClick={() => { setView(v); exitSelect(); }} className="flex-1 relative py-2 rounded-xl text-[13px] font-semibold">
              {active && <motion.div layoutId="cal-view" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
              <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{t(`cal.${v}`)}</span>
            </Tap>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {view === "day" ? (
          <motion.div key="day" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
            <WeekStrip days={days} selected={selected} eventCountByDay={eventCountByDay} spanByDay={spanByDay} userProfile={userProfile} onPick={(iso) => { setSelected(iso); exitSelect(); }} />
            {selectedCycleLabels.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {selectedCycleLabels.map((label) => <span key={label} className="px-3 py-1.5 rounded-full text-[12px] font-bold" style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)" }}>{label}</span>)}
              </div>
            )}
            {selectedSpan && (
              <div className="mb-4 rounded-2xl px-3.5 py-2.5 flex items-center gap-2.5" style={{ background: `color-mix(in srgb, ${resolveEventColor(selectedSpan, "var(--accent)")} 16%, var(--bg-soft))`, border: `1px solid color-mix(in srgb, ${resolveEventColor(selectedSpan, "var(--accent)")} 40%, transparent)` }}>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: resolveEventColor(selectedSpan, "var(--accent)") }} />
                <span className="text-[13px] font-semibold truncate">{selectedSpan.title}</span>
              </div>
            )}
            <DayHeader selected={selected} dayEvents={dayEvents} selectMode={selectMode} picked={picked} onSelect={() => { setSelectMode(true); haptics.impact("light"); }} onDelete={deleteSelected} onEdit={() => setBulkEditOpen(true)} onDone={exitSelect} />
            <WeatherChip dateISO={selected} variant="card" className="mb-4" />
            {dayHeaderItems.length > 0 && <div className="mb-4">
              <AllDayReminderBar items={dayHeaderItems} onOpen={(event) => setDetailEvent(event)} />
            </div>}
            <DragHint draggingId={draggingId} hoverId={hoverId} />
            <div className="relative">
              <DayTimeRail dateISO={selected} events={dayEvents} />
              <DayEvents
                dayEvents={dayEvents}
                selectMode={selectMode}
                picked={picked}
                draggingId={draggingId}
                hoverId={hoverId}
                cardRefs={cardRefs}
                onCardClick={onCardClick}
                onDragStart={(id) => { draggingIdRef.current = id; setDraggingId(id); haptics.impact("medium"); }}
                onDragMove={onDragMove}
                onDragEnd={onDragEnd}
                onInsert={selectMode ? undefined : onInsert}
                isConflictSuppressed={(first, second) => isConflictAlertSuppressed(retention, first, second)}
                onFix={selectMode ? undefined : (first, second) => setFixPair({ first, second })}
              />
            </div>
          </motion.div>
        ) : view === "week" ? (
          <motion.div key="week" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
            <WeekOverview days={days} eventsByDay={eventsByDay} spanByDay={spanByDay} selected={selected} userProfile={userProfile} onOpenDay={openDay} onLongPressDay={setDayPreviewDate} />
          </motion.div>
        ) : (
          <motion.div key="month" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
            <MonthOverview days={monthDays} currentMonth={selectedDay.month()} eventsByDay={eventsByDay} spanByDay={spanByDay} selected={selected} expanded={monthExpanded} userProfile={userProfile} onExpandedChange={setMonthExpanded} onOpenDay={openDay} onOpenEvent={setDetailEvent} />
          </motion.div>
        )}
      </AnimatePresence>
      </motion.div>)}

      <EventEditor open={!!editing} onClose={() => setEditing(null)} initial={editing} onSave={(e) => editing && routeUpdateEvent(editing, e)} onDelete={() => { if (editing) { routeDeleteEvent(editing); haptics.warning(); } }} />
      <EventDetailSheet event={detailEvent} onClose={() => setDetailEvent(null)} onEdit={(e) => { setDetailEvent(null); setEditing(e); }} />
      <OverlapFixSheet open={!!fixPair} first={fixPair?.first} second={fixPair?.second} onClose={() => setFixPair(null)} />
      <EventEditor open={!!insertSeed} initial={insertSeed || undefined} onClose={() => setInsertSeed(null)} onSave={(e) => {
        addEvent(e);
        void import("../lib/review").then((m) => m.maybeRequestReviewAfterPositiveOutcome("event_created"));
        haptics.success();
        setInsertSeed(null);
      }} />
      <ExpenseSheet open={expenseOpen} onClose={() => { setExpenseOpen(false); setExpenseEditing(null); }} initial={expenseEditing} initialFlow={expenseFlow}
        onSave={(e) => { if (expenseEditing) updateExpense(expenseEditing.id, e); else addExpense(e); haptics.success(); }}
        onDelete={expenseEditing ? () => { deleteExpense(expenseEditing.id); haptics.warning(); } : undefined} />
      <GoalEditor open={goalOpen} onClose={() => { setGoalOpen(false); setGoalEditing(null); }} initial={goalEditing} />
      <Paywall open={paywallOpen} onClose={() => setPaywallOpen(false)} highlight="plus" source="calendar" context="moneyForecast" />
      <ShareScheduleFlow open={shareFlowOpen} onClose={() => setShareFlowOpen(false)} />
      <ShareFilterDrawer open={filterDrawerOpen} onClose={() => setFilterDrawerOpen(false)} />
      <BulkEventEditor open={bulkEditOpen} count={picked.size} onClose={() => setBulkEditOpen(false)} onApply={applyBulkEdit} />
      <DayPreviewSheet open={!!dayPreviewDate} dateISO={dayPreviewDate} events={events} rotationCycles={rotationCycles} breaks={breaks} onClose={() => setDayPreviewDate(null)} onOpenDay={(iso) => { setDayPreviewDate(null); openDay(iso); }} />

      {/* Recurring move scope prompt */}
      <Sheet open={!!pendingSwap} onClose={() => setPendingSwap(null)} title={t("recur.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
        {swapConflicts.length > 0 && (
          <div className="rounded-2xl p-3 mb-4 flex items-start gap-2" style={{ background: "rgba(255,180,84,0.12)", border: "1px solid rgba(255,180,84,0.35)" }}>
            <AlertTriangle size={15} color="#ffb454" className="shrink-0 mt-0.5" />
            <div className="text-[12.5px]" style={{ color: "#ffb454" }}>
              {t("recur.conflictHead")}
              <div className="mt-1 space-y-0.5" style={{ color: "var(--text-dim)" }}>
                {swapConflicts.map((c, i) => <div key={i}>· {c.title} — {dayjs(c.date).format("ddd, MMM D")}</div>)}
              </div>
            </div>
          </div>
        )}
        <div className="space-y-2.5 pb-2">
          <Tap haptic="none" onClick={() => applyScopedSwap("this")} className="w-full flex items-center gap-3 rounded-2xl p-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><Repeat size={16} color="var(--accent-soft)" /></div>
            <div className="text-left"><div className="text-[15px] font-semibold">{t("recur.thisOnly")}</div><div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("recur.thisSub")}</div></div>
          </Tap>
          <Tap haptic="none" onClick={() => applyScopedSwap("all")} className="w-full flex items-center gap-3 rounded-2xl p-4" style={{ background: "var(--grad)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,255,255,0.2)" }}><Repeat size={16} color="#fff" /></div>
            <div className="text-left"><div className="text-[15px] font-semibold text-white">{t("recur.all")}</div><div className="text-[12px]" style={{ color: "rgba(255,255,255,0.8)" }}>{t("recur.allSub")}</div></div>
          </Tap>
        </div>
      </Sheet>

      {/* Recurring delete scope prompt */}
      <Sheet open={!!pendingDelete} onClose={() => setPendingDelete(null)} title={t("recur.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
        <div className="space-y-2.5 pb-2">
          <Tap haptic="none" onClick={() => applyScopedDelete("this")} className="w-full flex items-center gap-3 rounded-2xl p-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><Repeat size={16} color="var(--accent-soft)" /></div>
            <div className="text-left"><div className="text-[15px] font-semibold">{t("recur.thisOnly")}</div><div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("recur.thisSub")}</div></div>
          </Tap>
          <Tap haptic="none" onClick={() => applyScopedDelete("all")} className="w-full flex items-center gap-3 rounded-2xl p-4" style={{ background: "rgba(255,80,80,0.14)", border: "1px solid rgba(255,80,80,0.4)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,80,80,0.12)" }}><Trash2 size={16} color="#ff6b6b" /></div>
            <div className="text-left"><div className="text-[15px] font-semibold" style={{ color: "#ff6b6b" }}>{t("recur.all")}</div><div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("recur.allSub")}</div></div>
          </Tap>
        </div>
      </Sheet>

      {/* Recurring bulk-edit scope prompt */}
      <Sheet open={!!pendingBulkPatch} onClose={() => setPendingBulkPatch(null)} title={t("recur.title")}>
        <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
        <div className="space-y-2.5 pb-2">
          <Tap haptic="none" onClick={() => applyScopedBulkEdit("this")} className="w-full flex items-center gap-3 rounded-2xl p-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}><Repeat size={16} color="var(--accent-soft)" /></div>
            <div className="text-left"><div className="text-[15px] font-semibold">{t("recur.thisOnly")}</div><div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("recur.thisSub")}</div></div>
          </Tap>
          <Tap haptic="none" onClick={() => applyScopedBulkEdit("all")} className="w-full flex items-center gap-3 rounded-2xl p-4" style={{ background: "var(--grad)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,255,255,0.2)" }}><Layers size={16} color="#fff" /></div>
            <div className="text-left"><div className="text-[15px] font-semibold text-white">{t("recur.all")}</div><div className="text-[12px]" style={{ color: "rgba(255,255,255,0.8)" }}>{t("recur.allSub")}</div></div>
          </Tap>
        </div>
      </Sheet>
    </div>
  );
}

function BulkEventEditor({
  open,
  count,
  onClose,
  onApply,
}: {
  open: boolean;
  count: number;
  onClose: () => void;
  onApply: (patch: Partial<SchedEvent>) => void;
}) {
  const t = useT();
  const [category, setCategory] = useState<Category | "keep">("keep");
  const [recurrence, setRecurrence] = useState<Recurrence | "keep">("keep");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const cats: Category[] = ["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"];
  const recs: Recurrence[] = ["none", "daily", "weekly", "biweekly", "monthly"];

  useEffect(() => {
    if (!open) return;
    setCategory("keep");
    setRecurrence("keep");
    setLocation("");
    setNotes("");
  }, [open]);

  const apply = () => {
    const patch: Partial<SchedEvent> = {};
    if (category !== "keep") patch.category = category;
    if (recurrence !== "keep") patch.recurrence = recurrence;
    if (location.trim()) patch.location = location.trim();
    if (notes.trim()) patch.notes = notes.trim();
    if (Object.keys(patch).length) onApply(patch);
  };

  return (
    <Sheet open={open} onClose={onClose} title={t("cal.bulkEdit")}>
      <div className="space-y-4 pb-2">
        <div className="text-[13px]" style={{ color: "var(--text-dim)" }}>{t("cal.bulkEditSub", { n: count })}</div>
        <div>
          <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("editor.category")}</div>
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(92px, 1fr))" }}>
            <BulkChip active={category === "keep"} onClick={() => setCategory("keep")}>{t("cal.keep")}</BulkChip>
            {cats.map((c) => <BulkChip key={c} active={category === c} onClick={() => setCategory(c)}>{CATEGORY_META[c].emoji} {t(`area.${c}`)}</BulkChip>)}
          </div>
        </div>
        <div>
          <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("editor.repeats")}</div>
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(92px, 1fr))" }}>
            <BulkChip active={recurrence === "keep"} onClick={() => setRecurrence("keep")}>{t("cal.keep")}</BulkChip>
            {recs.map((r) => <BulkChip key={r} active={recurrence === r} onClick={() => setRecurrence(r)}>{t(`rec.${r}`)}</BulkChip>)}
          </div>
        </div>
        <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t("editor.locationPh")} className="bulk-input" />
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("editor.notesPh")} rows={3} className="bulk-input resize-none" />
        <PrimaryButton onClick={apply}>{t("common.save")}</PrimaryButton>
      </div>
      <style>{`.bulk-input{width:100%;background:var(--fill);border:1px solid var(--card-border);border-radius:14px;padding:12px 14px;color:var(--text);font-size:14px;outline:none}.bulk-input:focus{border-color:var(--accent)}.bulk-input::placeholder{color:var(--text-dim);opacity:.7}`}</style>
    </Sheet>
  );
}

function BulkChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tap haptic="selection" onClick={onClick} className="py-2 px-2 rounded-xl text-[11.5px] font-semibold min-w-0"
      style={{ background: active ? "color-mix(in srgb, var(--accent) 20%, transparent)" : "var(--fill)", color: active ? "var(--accent-soft)" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
      <span className="block truncate">{children}</span>
    </Tap>
  );
}

function WeekStrip({
  days,
  selected,
  eventCountByDay,
  spanByDay,
  userProfile,
  onPick,
}: {
  days: dayjs.Dayjs[];
  selected: string;
  eventCountByDay: Record<string, number>;
  spanByDay: Map<string, MultiDaySpan>;
  userProfile?: UserProfile;
  onPick: (iso: string) => void;
}) {
  const language = useStore((s) => s.language);
  return (
    <div className="flex justify-between gap-1.5 mb-5">
      {days.map((d) => {
        const iso = d.format("YYYY-MM-DD");
        const isSel = iso === selected;
        const isToday = d.isSame(dayjs(), "day");
        const count = eventCountByDay[iso] || 0;
        const special = specialDayLabel(userProfile, d, language);
        const span = spanByDay.get(iso);
        return (
          <Tap key={iso} haptic="selection" onClick={() => onPick(iso)} className="flex-1 min-w-0 flex flex-col items-center py-2.5 px-1 rounded-2xl relative" style={{ background: isSel ? "transparent" : span ? `color-mix(in srgb, ${resolveEventColor(span, "var(--accent)")} 20%, var(--fill))` : "var(--fill)" }}>
            {isSel && <motion.div layoutId="day-pill" className="absolute inset-0 rounded-2xl" style={{ background: "var(--grad)" }} transition={spring} />}
            <span className="relative z-10 text-[10px] font-medium" style={{ color: isSel ? "rgba(255,255,255,0.8)" : "var(--text-dim)" }}>{d.format("dd")[0]}</span>
            <span className="relative z-10 text-[15px] font-bold mt-0.5" style={{ color: isSel ? "#fff" : isToday ? "var(--accent-soft)" : "var(--text)" }}>{d.format("D")}</span>
            {special && (
              <span className="relative z-10 mt-1 max-w-full truncate rounded-md px-1.5 py-0.5 text-[8.5px] font-bold leading-none"
                style={{ background: isSel ? "rgba(255,255,255,0.22)" : "color-mix(in srgb, var(--accent) 13%, transparent)", color: isSel ? "#fff" : "var(--accent-soft)" }}>
                {special}
              </span>
            )}
            <div className="relative z-10 flex gap-0.5 mt-1 h-1">
              {count > 0 && Array.from({ length: Math.min(3, count) }).map((_, i) => <div key={i} className="w-1 h-1 rounded-full" style={{ background: isSel ? "#fff" : "var(--accent)" }} />)}
            </div>
            <WeatherChip dateISO={iso} variant="mini" className="relative z-10 mt-1" interactive={false} />
          </Tap>
        );
      })}
    </div>
  );
}

function DayHeader({
  selected,
  dayEvents,
  selectMode,
  picked,
  onSelect,
  onDelete,
  onEdit,
  onDone,
}: {
  selected: string;
  dayEvents: SchedEvent[];
  selectMode: boolean;
  picked: Set<string>;
  onSelect: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onDone: () => void;
}) {
  const t = useT();
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-lg font-bold">{dayjs(selected).format("dddd, MMM D")}</h2>
      {dayEvents.length > 0 && (
        selectMode ? (
          <div className="flex items-center gap-2">
            <span className="text-[12px]" style={{ color: "var(--accent-soft)" }}>{t("cal.selected", { n: picked.size })}</span>
            {picked.size > 0 && (
              <>
                <Tap haptic="light" onClick={onEdit} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}><Pencil size={15} color="var(--accent-soft)" /></Tap>
                <Tap haptic="heavy" onClick={onDelete} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(255,80,80,0.14)" }}><Trash2 size={15} color="#ff6b6b" /></Tap>
              </>
            )}
            <Tap haptic="light" onClick={onDone} className="px-3 h-8 rounded-full glass flex items-center text-[12px] font-semibold">{t("common.done")}</Tap>
          </div>
        ) : (
          <Tap haptic="light" onClick={onSelect} className="flex items-center gap-1.5 px-3 h-8 rounded-full glass text-[12px] font-semibold">
            <CheckSquare size={14} color="var(--accent-soft)" /> {t("cal.select")}
          </Tap>
        )
      )}
    </div>
  );
}

function DragHint({ draggingId, hoverId }: { draggingId: string | null; hoverId: string | null }) {
  return (
    <AnimatePresence>
      {draggingId && (
        <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          className="mb-2 flex items-center justify-center gap-1.5 text-[12px] font-medium" style={{ color: "var(--accent-soft)" }}>
          <ArrowLeftRight size={13} /> {hoverId ? "Release to swap" : "Drag onto a block to swap"}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function DayEvents({
  dayEvents,
  selectMode,
  picked,
  draggingId,
  hoverId,
  cardRefs,
  onCardClick,
  onDragStart,
  onDragMove,
  onDragEnd,
  onInsert,
  onFix,
  isConflictSuppressed,
}: {
  dayEvents: SchedEvent[];
  selectMode: boolean;
  picked: Set<string>;
  draggingId: string | null;
  hoverId: string | null;
  cardRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  onCardClick: (e: SchedEvent) => void;
  onDragStart: (id: string) => void;
  onDragMove: (ev: any) => void;
  onDragEnd: (id: string) => void;
  onInsert?: (prev?: SchedEvent, next?: SchedEvent) => void;
  onFix?: (first: SchedEvent, second: SchedEvent) => void;
  isConflictSuppressed?: (first: SchedEvent, second: SchedEvent) => boolean;
}) {
  const t = useT();
  if (dayEvents.length === 0) {
    return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass rounded-3xl p-8 text-center">
        <div className="text-4xl mb-2">☕</div>
        <div className="text-sm" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div>
      </motion.div>
    );
  }

  return (
    <div className="space-y-3 relative">
      {dayEvents.map((e, i) => {
        const isHover = hoverId === e.id;
        const isPicked = picked.has(e.id);
        const isDragging = draggingId === e.id;
        const next = dayEvents[i + 1];
        const overlapsNext = !!next && overlapMinutes(e.start, e.end, next.start, next.end) > 0;
        const prev = dayEvents[i - 1];
        // Shared cards are still shown for coordination, but they must not be
        // used as conflict anchors. Otherwise a shared card between two own
        // events can hide the real overlap and produce a misleading Fix action.
        const previousOwn = isSharedEvent(e) ? undefined : [...dayEvents.slice(0, i)].reverse().find((event) => !isSharedEvent(event));
        const prevOv = prev ? overlapMinutes(prev.start, prev.end, e.start, e.end) : 0;
        const ownPrevOv = previousOwn ? overlapMinutes(previousOwn.start, previousOwn.end, e.start, e.end) : 0;
        const overlapping = prevOv > 0;
        // A shared event can't be unilaterally "fixed" by the viewer, so it gets a
        // graceful proportional blend instead of the amber warning treatment —
        // only two of the user's own events colliding is a real conflict to fix.
        const sharedOverlap = overlapping && !!prev && overlapInvolvesShared(prev, e);
        const ownOverlap = !isSharedEvent(e) && ownPrevOv > 0;
        const overlapRatioValue = prev ? overlapRatio(prev.start, prev.end, e.start, e.end) : 0;
        // Capped so the tuck can never cover the title/time row of the card beneath —
        // see MAX_OVERLAP_TUCK in HomeScreen for the measurement behind the budget.
        const overlapOffset = ownOverlap
          ? -Math.min(MAX_OVERLAP_TUCK, Math.round(ownPrevOv * 0.7))
          : sharedOverlap
            ? -Math.round(overlapRatioValue * MAX_OVERLAP_TUCK)
            : undefined;
        return (
          <Fragment key={e.id + e.date}>
          {/* Cards are translucent (var(--glass)). Once a stacked card is pulled up over
              the one before it, that translucency composites the LOWER card's title and
              time straight through the upper one and both become unreadable. Backing the
              stacked card with the opaque page colour makes it composite exactly as a
              normal, unstacked card does — so each card in the stack stays fully legible
              while the offset still shows the two are concurrent. Done on this wrapper
              rather than the card so custom per-event appearance colours survive. */}
          <div
            className="relative"
            data-time-rail-key={`${e.id}:${e.date}:${e.start}`}
            style={{
              marginTop: overlapOffset,
              zIndex: overlapping ? 20 + i : undefined,
              ...(overlapping ? { background: "var(--bg-soft)", borderRadius: 24 } : {}),
            }}
          >
            {ownOverlap && onFix && previousOwn && !isConflictSuppressed?.(previousOwn, e) && (
              <button onClick={(ev) => { ev.stopPropagation(); haptics.impact("light"); onFix(previousOwn, e); }}
                className="absolute -top-2.5 right-4 z-40 flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold"
                style={{ background: "#ffb454", color: "#1a1206", boxShadow: "0 4px 12px -3px rgba(0,0,0,0.5)" }}>
                <AlertTriangle size={11} /> {fmtMins(ownPrevOv)} · {t("overlap.fix")}
              </button>
            )}
          <CalendarEventCard
            event={e}
            selectMode={selectMode}
            isPicked={isPicked}
            isHover={isHover}
            isDragging={isDragging}
            overlapKind={ownOverlap ? "own" : sharedOverlap ? "shared" : "none"}
            cardRefs={cardRefs}
            onCardClick={onCardClick}
            onDragStart={onDragStart}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
          />
          </div>
          {onInsert && !overlapsNext && <CalInsertSlot onClick={() => onInsert(e, next)} />}
          </Fragment>
        );
      })}
    </div>
  );
}

function CalendarEventCard({
  event,
  selectMode,
  isPicked,
  isHover,
  isDragging,
  overlapKind,
  cardRefs,
  onCardClick,
  onDragStart,
  onDragMove,
  onDragEnd,
}: {
  event: SchedEvent;
  selectMode: boolean;
  isPicked: boolean;
  isHover: boolean;
  isDragging: boolean;
  overlapKind: "none" | "own" | "shared";
  cardRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  onCardClick: (e: SchedEvent) => void;
  onDragStart: (id: string) => void;
  onDragMove: (ev: any) => void;
  onDragEnd: (id: string) => void;
}) {
  const t = useT();
  const updateEvent = useStore((s) => s.updateEvent);
  const updateCourseItem = useStore((s) => s.updateCourseItem);
  const courseItem = useStore((s) => event.courseItemId ? s.courseItems.find((item) => item.id === event.courseItemId) : undefined);
  const courseSource = useStore((s) => courseItem?.sourceId ? s.courseSources.find((source) => source.id === courseItem.sourceId) : undefined);
  const course = useStore((s) => event.courseId ? s.courses.find((candidate) => candidate.id === event.courseId) : undefined);
  const courseItems = useStore((s) => s.courseItems);
  const contactNicknames = useStore((s) => s.contactNicknames);
  const series = useStore((s) => s.events.find((x) => x.id === event.id));
  const m = CATEGORY_META[event.category];
  const shared = isSharedEvent(event);
  const sharedEditable = canEditShared(event);
  const canEditThis = !event.combinedSources?.length && (!shared || sharedEditable);
  const eventColor = eventAccentColor(event);
  const totalTasks = event.tasks?.length || 0;
  const doneTasks = event.tasks?.filter((task) => taskProgress(task) >= 100).length || 0;
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const [holdProgress, setHoldProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [doneScopePrompt, setDoneScopePrompt] = useState(false);
  const [xpGain, setXpGain] = useState<{ amount: number; nonce: number } | null>(null);
  const cardEl = useRef<HTMLDivElement | null>(null);
  const suppressClick = useRef(false);
  const hold = useRef<{
    timer: number | null;
    raf: number | null;
    startedAt: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    armed: boolean;
    pointerId: number;
    cleanupGlobal?: () => void;
    unlockSurface?: () => void;
  } | null>(null);

  const clearHold = (resetProgress = true) => {
    const h = hold.current;
    if (h?.timer) window.clearTimeout(h.timer);
    if (h?.raf) window.cancelAnimationFrame(h.raf);
    h?.cleanupGlobal?.();
    h?.unlockSurface?.();
    hold.current = null;
    if (resetProgress) setHoldProgress(0);
    dragX.set(0);
    dragY.set(0);
    setDragActive(false);
  };

  useEffect(() => () => clearHold(false), []);

  const lockDragSurface = () => {
    const body = document.body;
    const html = document.documentElement;
    const previous = {
      bodyTouchAction: body.style.touchAction,
      bodyUserSelect: body.style.userSelect,
      bodyOverscroll: body.style.overscrollBehavior,
      htmlOverscroll: html.style.overscrollBehavior,
    };
    body.style.touchAction = "none";
    body.style.userSelect = "none";
    body.style.overscrollBehavior = "none";
    html.style.overscrollBehavior = "none";
    return () => {
      body.style.touchAction = previous.bodyTouchAction;
      body.style.userSelect = previous.bodyUserSelect;
      body.style.overscrollBehavior = previous.bodyOverscroll;
      html.style.overscrollBehavior = previous.htmlOverscroll;
    };
  };

  const eventPoint = (ev: PointerEvent | TouchEvent): { clientX: number; clientY: number } | null => {
    if ("clientX" in ev) return { clientX: ev.clientX, clientY: ev.clientY };
    const touch = ev.touches[0] || ev.changedTouches[0];
    return touch ? { clientX: touch.clientX, clientY: touch.clientY } : null;
  };

  const stopGesturePropagation = (ev: PointerEvent | TouchEvent) => {
    if (ev.cancelable) ev.preventDefault();
    ev.stopPropagation();
  };

  const updateDragPosition = (point: { clientX: number; clientY: number }) => {
    const h = hold.current;
    if (!h) return;
    h.lastX = point.clientX;
    h.lastY = point.clientY;
    dragX.set(point.clientX - h.startX);
    dragY.set(point.clientY - h.startY);
    onDragMove({ ...point, draggedId: event.id });
  };

  const finishHold = (ev?: ReactPointerEvent<HTMLDivElement> | PointerEvent | TouchEvent) => {
    const h = hold.current;
    if (!h) return;
    if (h.pointerId != null) {
      try {
        cardEl.current?.releasePointerCapture(h.pointerId);
      } catch {}
    }
    if (h.armed && ev && "cancelable" in ev && ev.cancelable) ev.preventDefault();
    const wasArmed = h.armed;
    if (wasArmed) onDragEnd(event.id);
    clearHold();
    if (wasArmed) window.setTimeout(() => { suppressClick.current = false; }, 250);
  };

  const installGlobalGestureListeners = (pointerId: number) => {
    const opts: AddEventListenerOptions = { capture: true, passive: false };
    const onMove = (ev: PointerEvent | TouchEvent) => {
      const h = hold.current;
      if (!h) return;
      if ("pointerId" in ev && ev.pointerId !== pointerId) return;
      const point = eventPoint(ev);
      if (!point) return;
      h.lastX = point.clientX;
      h.lastY = point.clientY;
      if (h.armed) {
        stopGesturePropagation(ev);
        updateDragPosition(point);
        return;
      }
      ev.stopPropagation();
      if (Math.hypot(point.clientX - h.startX, point.clientY - h.startY) > HOLD_CANCEL_PX) clearHold();
    };
    const onEnd = (ev: PointerEvent | TouchEvent) => {
      const h = hold.current;
      if (!h) return;
      if ("pointerId" in ev && ev.pointerId !== pointerId) return;
      const point = eventPoint(ev);
      if (h.armed && point) updateDragPosition(point);
      if (h.armed) stopGesturePropagation(ev);
      finishHold(ev);
    };

    window.addEventListener("pointermove", onMove as EventListener, opts);
    window.addEventListener("pointerup", onEnd as EventListener, opts);
    window.addEventListener("pointercancel", onEnd as EventListener, opts);
    window.addEventListener("touchmove", onMove as EventListener, opts);
    window.addEventListener("touchend", onEnd as EventListener, opts);
    window.addEventListener("touchcancel", onEnd as EventListener, opts);
    return () => {
      window.removeEventListener("pointermove", onMove as EventListener, opts);
      window.removeEventListener("pointerup", onEnd as EventListener, opts);
      window.removeEventListener("pointercancel", onEnd as EventListener, opts);
      window.removeEventListener("touchmove", onMove as EventListener, opts);
      window.removeEventListener("touchend", onEnd as EventListener, opts);
      window.removeEventListener("touchcancel", onEnd as EventListener, opts);
    };
  };

  const startDragAfterHold = () => {
    const h = hold.current;
    if (!h) return;
    h.timer = null;
    h.armed = true;
    h.unlockSurface = lockDragSurface();
    suppressClick.current = true;
    setHoldProgress(1);
    setDragActive(true);
    onDragStart(event.id);
    updateDragPosition({ clientX: h.lastX, clientY: h.lastY });
  };

  const tickHold = () => {
    const h = hold.current;
    if (!h || h.armed) return;
    const progress = Math.min(1, (performance.now() - h.startedAt) / HOLD_TO_DRAG_MS);
    setHoldProgress(progress);
    if (progress < 1) h.raf = window.requestAnimationFrame(tickHold);
  };

  const beginHoldAt = ({
    clientX,
    clientY,
    pointerId,
    target,
    stopPropagation,
    capturePointer,
  }: {
    clientX: number;
    clientY: number;
    pointerId: number;
    target: EventTarget | null;
    stopPropagation: () => void;
    capturePointer?: () => void;
  }) => {
    if (!canEditThis) return;
    if (hold.current) {
      stopPropagation();
      return;
    }
    if (isInteractiveTarget(target)) return;
    stopPropagation();
    clearHold();
    suppressClick.current = false;
    try {
      capturePointer?.();
    } catch {}
    hold.current = {
      timer: window.setTimeout(startDragAfterHold, HOLD_TO_DRAG_MS),
      raf: window.requestAnimationFrame(tickHold),
      startedAt: performance.now(),
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastY: clientY,
      armed: false,
      pointerId,
      cleanupGlobal: installGlobalGestureListeners(pointerId),
    };
    setHoldProgress(0.02);
  };

  const beginHold = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    beginHoldAt({
      clientX: ev.clientX,
      clientY: ev.clientY,
      pointerId: ev.pointerId,
      target: ev.target,
      stopPropagation: () => ev.stopPropagation(),
      capturePointer: () => ev.currentTarget.setPointerCapture(ev.pointerId),
    });
  };

  const beginTouchHold = (ev: ReactTouchEvent<HTMLDivElement>) => {
    const touch = ev.changedTouches[0] || ev.touches[0];
    if (!touch) return;
    beginHoldAt({
      clientX: touch.clientX,
      clientY: touch.clientY,
      pointerId: -1000 - touch.identifier,
      target: ev.target,
      stopPropagation: () => ev.stopPropagation(),
    });
  };

  const moveHoldPoint = (clientX: number, clientY: number, ev?: { preventDefault: () => void; stopPropagation: () => void }) => {
    const h = hold.current;
    if (!h) return;
    const dx = clientX - h.startX;
    const dy = clientY - h.startY;
    h.lastX = clientX;
    h.lastY = clientY;
    if (h.armed) {
      ev?.preventDefault();
      ev?.stopPropagation();
      updateDragPosition({ clientX, clientY });
      return;
    }
    if (Math.hypot(dx, dy) > HOLD_CANCEL_PX) clearHold();
  };

  const moveHold = (ev: ReactPointerEvent<HTMLDivElement>) => {
    moveHoldPoint(ev.clientX, ev.clientY, ev);
  };

  const moveTouchHold = (ev: ReactTouchEvent<HTMLDivElement>) => {
    const touch = ev.touches[0] || ev.changedTouches[0];
    if (!touch) return;
    moveHoldPoint(touch.clientX, touch.clientY, ev);
  };

  const applyDoneScope = (scope: "this" | "series") => {
    const nextDone = !event.done;
    const master = series || event;
    const patch = { ...recurringDonePatchForScope(master, event.date, nextDone, scope), ...(nextDone ? { cancelled: false } : {}) };
    if (shared) {
      if (!sharedEditable) { haptics.warning(); return; }
      void proposeSharedEventEdit({ shareId: event.shareId, eventId: event.id, patch }).then(() => haptics.success()).catch(() => haptics.error());
    } else {
      updateEvent(event.id, patch);
    }
    setDoneScopePrompt(false);
    haptics.success();
  };

  const toggleSingleDone = () => {
    const nextDone = !event.done;
    const completedAt = Date.now();
    updateEvent(event.id, { done: nextDone, completedAt: nextDone ? completedAt : undefined });
    if (courseItem) updateCourseItem(courseItem.id, { status: nextDone ? "done" : "approved", completedAt: nextDone ? completedAt : undefined });
    if (!nextDone) return;
    const amount = courseItem
      ? xpForCourseItemCompletion(courseItem, completedAt, !courseSource || courseSource.type === "manual")
      : completionXp({ dueDate: event.date, createdAt: event.createdAt, completedAt, manual: true });
    if (amount <= 0) return;
    const manual = !courseItem || !courseSource || courseSource.type === "manual";
    void reportXpEvent({
      source: manual ? "manualItem" : "courseItem",
      action: "completion",
      itemId: courseItem?.id || event.id,
      timestamp: completedAt,
      amount,
      ...(leaderboardCategoryKeyForCourse(course) ? { categoryKey: leaderboardCategoryKeyForCourse(course)! } : {}),
      ...(course ? { semesterKey: semesterKeyForCourse(course) } : {}),
      ...(course?.id ? semesterBoundsForItems(course.id, courseItems) : {}),
    }).then(({ grantedXp }) => {
      if (grantedXp <= 0) return;
      const nonce = Date.now();
      setXpGain({ amount: grantedXp, nonce });
      window.setTimeout(() => setXpGain((current) => current?.nonce === nonce ? null : current), 1700);
    }).catch(() => {});
  };

  return (
    <>
    <motion.div
      key={event.id + event.date}
      data-event-card-id={event.id}
      data-event-card-date={event.date}
      ref={(el) => { cardRefs.current[event.id] = el; cardEl.current = el; }}
      onPointerDown={beginHold}
      onPointerMove={moveHold}
      onPointerUp={finishHold}
      onPointerCancel={finishHold}
      onTouchStart={beginTouchHold}
      onTouchMove={moveTouchHold}
      onTouchEnd={() => finishHold()}
      onTouchCancel={() => finishHold()}
      onClick={(ev) => {
        if (suppressClick.current) {
          ev.preventDefault();
          ev.stopPropagation();
          suppressClick.current = false;
          return;
        }
        onCardClick(event);
      }}
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: dragActive ? 1.04 : isHover ? 0.97 : 1 }}
      transition={spring}
      className={`w-full text-left glass rounded-3xl p-4 flex gap-3 items-stretch relative overflow-hidden select-none ${canEditThis ? "cursor-grab active:cursor-grabbing" : "cursor-default"}${dragActive ? " cursor-grabbing" : ""}`}
      style={{
        ...eventAppearanceStyle(event, eventColor),
        x: dragX,
        y: dragY,
        zIndex: dragActive ? 90 : undefined,
        touchAction: dragActive ? "none" : "pan-y",
        border: isHover ? "1.5px solid var(--accent)" : isPicked ? "1.5px solid var(--accent-soft)" : overlapKind === "own" ? "1.5px solid #ffb454" : event.done ? "1px solid rgba(52, 211, 153, 0.45)" : "1px solid var(--card-border)",
        borderLeft: shared ? `4px solid ${eventColor}` : undefined,
        boxShadow: isDragging ? "0 18px 40px -12px rgba(0,0,0,0.6)" : overlapKind === "own" ? "0 10px 28px -12px rgba(0,0,0,0.7)" : overlapKind === "shared" ? "0 6px 18px -10px rgba(0,0,0,0.45)" : "none",
        opacity: event.cancelled ? 0.55 : event.done ? 0.76 : 1,
      }}
    >
      <HoldProgressOutline progress={holdProgress} />
      {selectMode && (
        <div className="flex items-center">
          <div className="w-6 h-6 rounded-lg flex items-center justify-center" style={{ background: isPicked ? "var(--grad)" : "var(--fill-2)" }}>
            {isPicked ? <Check size={14} color="#fff" strokeWidth={3} /> : null}
          </div>
        </div>
      )}
      <div className="flex flex-col items-center justify-center px-1">
        <span className="text-sm font-bold tabular-nums">{fmtTime(event.start).replace(/ (AM|PM)/, "")}</span>
        <span className="text-[10px]" style={{ color: "var(--text-dim)" }}>{fmtTime(event.start).slice(-2)}</span>
      </div>
      <div className="w-1 rounded-full shrink-0" style={{ background: eventColor }} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span>{m.emoji}</span>
          <span className="font-semibold truncate" style={{ textDecoration: event.cancelled || event.done ? "line-through" : "none", opacity: event.cancelled ? 0.6 : 1 }}>{event.title}</span>
          {shared && (
            <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-black text-white" style={{ background: eventColor }}>
              {sharedOwnerLabel(event, contactNicknames)}
            </span>
          )}
          {isRecurring(event) && <Repeat size={12} color="var(--text-dim)" className="shrink-0" />}
          {event.cancelled && <span className="text-[9px] px-1.5 py-0.5 rounded shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t("event.cancelled")}</span>}
          {event.done && <span className="text-[9px] px-1.5 py-0.5 rounded shrink-0" style={{ background: "rgba(52,211,153,0.13)", color: "#34d399" }}>{t("common.done")}</span>}
        </div>
        {event.importLabel && <ImportLabel label={event.importLabel} />}
        {!shared && <div className="mt-1"><SharedEventIndicator event={event} /></div>}
        <div className="text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>{fmtTime(event.start)} - {fmtTime(event.end)} · {Math.round(durationH(event) * 10) / 10}h</div>
        {totalTasks > 0 && (
          <div className="text-[11px] mt-0.5 font-semibold" style={{ color: "var(--text-dim)" }}>
            {doneTasks}/{totalTasks} tasks
          </div>
        )}
          <EventRoom room={event.room} />
        {event.location && (
          <div
            className="text-[12px] mt-0.5"
            style={{ color: "var(--text-dim)" }}
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => ev.stopPropagation()}
          >
            <LocationLink location={event.location} />
          </div>
        )}
      </div>
      {!selectMode && (
        <button
          type="button"
          aria-label={event.done ? "Mark event not done" : "Mark event done"}
          onPointerDown={(ev) => ev.stopPropagation()}
          onClick={(ev) => {
            ev.stopPropagation();
            if (event.combinedSources?.length) { onCardClick(event); return; }
            if (!canEditThis) { haptics.warning(); return; }
            const recurs = isRecurring(event);
            if (recurs) {
              haptics.warning();
              setDoneScopePrompt(true);
            } else if (shared) {
              const nextDone = !event.done;
              void proposeSharedEventEdit({ shareId: event.shareId, eventId: event.id, patch: { done: nextDone, ...(nextDone ? { cancelled: false } : {}) } }).catch(() => haptics.error());
              haptics.selection();
            } else {
              toggleSingleDone();
              haptics.selection();
            }
          }}
          className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center self-center"
          style={{ background: event.done ? "rgba(52,211,153,0.16)" : "var(--fill)", border: event.done ? "1px solid rgba(52,211,153,0.42)" : "1px solid var(--card-border)", color: event.done ? "#34d399" : "var(--text-dim)", opacity: canEditThis ? 1 : 0.45 }}
        >
          <motion.span animate={event.done ? { scale: [0.7, 1.18, 1] } : { scale: 1 }} transition={spring} className="relative flex">
            <Check size={15} strokeWidth={3} />
            <AnimatePresence>
              {xpGain && (
                <motion.span
                  key={xpGain.nonce}
                  initial={{ opacity: 0, y: 8, scale: 0.4 }}
                  animate={{ opacity: 1, y: -24, scale: 1 }}
                  exit={{ opacity: 0, y: -38, scale: 0.86 }}
                  transition={{ ...spring, opacity: { duration: 0.2 } }}
                  className="absolute right-0 top-0 whitespace-nowrap pointer-events-none px-2 py-1 rounded-full text-[10.5px] font-black"
                  style={{ background: "var(--grad)", color: "#fff", boxShadow: "0 8px 24px -10px var(--accent)" }}
                >+{xpGain.amount} XP</motion.span>
              )}
            </AnimatePresence>
          </motion.span>
        </button>
      )}
      <AnimatePresence>
        {isHover && (
          <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring}
            className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "var(--grad)" }}>
            <ArrowLeftRight size={15} color="#fff" />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
    <Sheet open={doneScopePrompt} onClose={() => setDoneScopePrompt(false)} title={t("recur.title")}>
      <p className="text-[13px] mb-4" style={{ color: "var(--text-dim)" }}>{t("recur.sub")}</p>
      <div className="space-y-2.5 pb-1">
        <CalendarDoneScopeOption icon={CalendarClock} title={t("recur.thisOnly")} sub={t("recur.thisSub")} onClick={() => applyDoneScope("this")} />
        <CalendarDoneScopeOption icon={Repeat} title={t("recur.all")} sub={t("recur.allSub")} grad onClick={() => applyDoneScope("series")} />
        <Tap haptic="light" onClick={() => setDoneScopePrompt(false)} className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "var(--text-dim)" }}>
          {t("common.cancel")}
        </Tap>
      </div>
    </Sheet>
    </>
  );
}

function CalendarDoneScopeOption({
  icon: Icon,
  title,
  sub,
  onClick,
  grad,
}: {
  icon: LucideIcon;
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

function HoldProgressOutline({ progress }: { progress: number }) {
  const dash = Math.max(0.001, Math.min(1, progress));
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden
      style={{ opacity: progress > 0 ? 1 : 0, transition: progress > 0 ? "none" : "opacity 160ms ease" }}>
      <rect
        x="1.5"
        y="1.5"
        width="97"
        height="97"
        rx="14"
        fill="none"
        pathLength={1}
        stroke="var(--accent-soft)"
        strokeWidth="2.6"
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
        style={{
          strokeDasharray: `${dash} 1`,
          filter: "drop-shadow(0 0 8px color-mix(in srgb, var(--accent) 45%, transparent))",
        }}
      />
    </svg>
  );
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return !!(target instanceof Element && target.closest("a,button,input,textarea,select,label"));
}

/** Thin "add an event here" affordance between day events / after the last. */
function CalInsertSlot({ onClick }: { onClick: () => void }) {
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

/** Read-only full-day preview opened by holding a day in the week overview. */
function DayPreviewSheet({
  open,
  dateISO,
  events,
  rotationCycles,
  breaks,
  onClose,
  onOpenDay,
}: {
  open: boolean;
  dateISO: string | null;
  events: SchedEvent[];
  rotationCycles: import("../lib/types").RotationCycle[];
  breaks: import("../lib/types").Break[];
  onClose: () => void;
  onOpenDay: (iso: string) => void;
}) {
  const t = useT();
  const dayEvents = useMemo(() => {
    if (!dateISO) return [];
    const day = dayjs(dateISO);
    return expandEvents(events, day.startOf("day"), day.endOf("day"), { rotationCycles, breaks })
      .filter((event) => event.date === dateISO)
      .sort((a, b) => a.start.localeCompare(b.start));
  }, [breaks, dateISO, events, rotationCycles]);
  const timed = dayEvents.filter(isTimedEvent);
  const header = dayEvents.filter((event) => !isTimedEvent(event));
  return (
    <Sheet open={open} onClose={onClose} title={dateISO ? dayjs(dateISO).format("dddd, MMM D") : t("home.today")} dragHandleOnly>
      {dateISO && <Tap haptic="selection" onClick={() => onOpenDay(dateISO)} className="w-full mb-3 py-2.5 rounded-xl text-[12.5px] font-bold" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>{t("cal.openDay")}</Tap>}
      {header.length > 0 && <AllDayReminderBar items={header} onOpen={() => undefined} />}
      <div className="mt-3 relative">
        <DayTimeRail dateISO={dateISO || ""} events={timed} />
        <div className="space-y-2.5">
          {timed.length === 0 ? <div className="glass rounded-2xl p-6 text-center text-sm" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div> : timed.map((event) => {
            const current = dateISO === dayjs().format("YYYY-MM-DD") && toMin(event.start) <= dayjs().hour() * 60 + dayjs().minute() && toMin(event.end) > dayjs().hour() * 60 + dayjs().minute();
            return (
              <div key={`${event.id}:${event.start}`} data-time-rail-key={`${event.id}:${event.date}:${event.start}`} className="rounded-2xl px-3.5 py-3" style={{ background: current ? `color-mix(in srgb, ${eventAccentColor(event)} 22%, var(--fill))` : "var(--fill)", border: `1px solid ${current ? eventAccentColor(event) : "var(--card-border)"}` }}>
                <div className="flex items-start justify-between gap-2"><div className="min-w-0 text-[14px] font-bold truncate">{event.title}</div><span className="shrink-0 text-[11px] font-semibold tabular-nums" style={{ color: "var(--text-dim)" }}>{fmtTime(event.start)}–{fmtTime(event.end)}</span></div>
          <EventRoom room={event.room} />
                {event.location && <div className="mt-1 text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>{event.location}</div>}
              </div>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}

function WeekOverview({
  days,
  eventsByDay,
  spanByDay,
  selected,
  userProfile,
  onOpenDay,
  onLongPressDay,
}: {
  days: dayjs.Dayjs[];
  eventsByDay: Record<string, SchedEvent[]>;
  spanByDay: Map<string, MultiDaySpan>;
  selected: string;
  userProfile?: UserProfile;
  onOpenDay: (iso: string) => void;
  onLongPressDay?: (iso: string) => void;
}) {
  const language = useStore((s) => s.language);
  const t = useT();
  const contactNicknames = useStore((s) => s.contactNicknames);
  const holdTimers = useRef<Record<string, number>>({});
  const longPressed = useRef(false);
  const clearHold = (iso: string) => {
    const timer = holdTimers.current[iso];
    if (timer) window.clearTimeout(timer);
    delete holdTimers.current[iso];
  };
  return (
    <div className="space-y-3.5">
      {days.map((d, i) => {
        const iso = d.format("YYYY-MM-DD");
        const evs = eventsByDay[iso] || [];
        // This is the week overview's workload number, not a count of every
        // shared calendar item. Other users' schedules must not make the
        // viewer's day look overloaded.
        const hours = evs
          .filter((event) => !isSharedEvent(event) && isTimedEvent(event) && !event.cancelled)
          .reduce((sum, e) => sum + durationH(e), 0);
        const special = specialDayLabel(userProfile, d, language);
        const span = spanByDay.get(iso);
        // Show the span's name once, on the first day of its run in this list — every
        // other day it touches just gets a small dot, so a week-long trip doesn't
        // repeat "Trip to Miami" on every single card.
        const isSpanStart = !!span && spanByDay.get(days[i - 1]?.format("YYYY-MM-DD"))?.id !== span.id;
        return (
          <Tap
            key={iso}
            haptic="selection"
            onPointerDown={() => {
              if (!onLongPressDay) return;
              clearHold(iso);
              longPressed.current = false;
              holdTimers.current[iso] = window.setTimeout(() => {
                longPressed.current = true;
                haptics.impact("medium");
                onLongPressDay(iso);
              }, 560);
            }}
            onPointerUp={() => clearHold(iso)}
            onPointerCancel={() => clearHold(iso)}
            onPointerLeave={() => clearHold(iso)}
            onClick={() => {
              clearHold(iso);
              if (longPressed.current) { longPressed.current = false; return; }
              onOpenDay(iso);
            }}
            className="w-full text-left glass rounded-3xl p-5"
            style={{
              border: iso === selected ? "1.5px solid var(--accent)" : span ? `1px solid color-mix(in srgb, ${resolveEventColor(span, "var(--accent)")} 45%, transparent)` : "1px solid var(--card-border)",
              background: span ? `color-mix(in srgb, ${resolveEventColor(span, "var(--accent)")} 12%, var(--bg-soft))` : undefined,
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="text-[18px] font-bold">{d.format("dddd")}</div>
                  {special && <span className="rounded-md px-1.5 py-0.5 text-[10px] font-bold" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent-soft)" }}>{special}</span>}
                  {span && (isSpanStart
                    ? <span className="rounded-md px-1.5 py-0.5 text-[10px] font-black text-white truncate max-w-[9rem]" style={{ background: resolveEventColor(span, "var(--accent)") }}>{span.title}</span>
                    : <span className="w-2 h-2 rounded-full shrink-0" style={{ background: resolveEventColor(span, "var(--accent)") }} aria-hidden="true" />
                  )}
                </div>
                <div className="text-[13.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{d.format("MMM D")} · {evs.length} {t(evs.length === 1 ? "cal.event" : "cal.events")} · {Math.round(hours * 10) / 10}h</div>
              </div>
              <ChevronRight size={19} color="var(--text-dim)" />
            </div>
            <div className="mt-4 space-y-2.5">
              {evs.slice(0, 3).map((e) => {
                return (
                  <div key={e.id + e.date} className="flex items-center gap-2.5 text-[14px] min-w-0" style={{ opacity: e.done ? 0.68 : 1 }}>
                    <div className="w-2 h-2 rounded-full shrink-0" style={{ background: eventAccentColor(e) }} />
                    <span className="font-semibold tabular-nums">{fmtTime(e.start)}</span>
                    <span className="truncate" style={{ color: "var(--text-dim)", textDecoration: e.done ? "line-through" : "none" }}>{e.title}</span>
                    {isSharedEvent(e) && <span className="shrink-0 max-w-[9rem] truncate px-1.5 py-0.5 rounded-md text-[10px] font-black text-white" style={{ background: eventAccentColor(e) }}>{sharedOwnerLabel(e, contactNicknames)}</span>}
                    {!isSharedEvent(e) && <SharedEventIndicator event={e} compact />}
                    {e.importLabel && <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}><Tag size={9.5} />{e.importLabel}</span>}
                  </div>
                );
              })}
              {evs.length === 0 && <div className="text-[13.5px]" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div>}
              {evs.length > 3 && <div className="text-[12.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>+{evs.length - 3} more</div>}
            </div>
          </Tap>
        );
      })}
    </div>
  );
}

function ImportLabel({ label }: { label: string }) {
  return (
    <div className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
      <Tag size={10} /> {label}
    </div>
  );
}

function MonthOverview({
  days,
  currentMonth,
  eventsByDay,
  spanByDay,
  selected,
  expanded,
  userProfile,
  onExpandedChange,
  onOpenDay,
  onOpenEvent,
}: {
  days: dayjs.Dayjs[];
  currentMonth: number;
  eventsByDay: Record<string, SchedEvent[]>;
  spanByDay: Map<string, MultiDaySpan>;
  selected: string;
  expanded: boolean;
  userProfile?: UserProfile;
  onExpandedChange: (expanded: boolean) => void;
  onOpenDay: (iso: string) => void;
  onOpenEvent: (event: SchedEvent) => void;
}) {
  const language = useStore((s) => s.language);
  const t = useT();
  const gridId = "calendar-month-grid";
  // PERF NOTE — measured, and the conclusion is narrower than it looks.
  //
  // Every interaction on this SCREEN costs ~55-60ms of blocking time, not just changing
  // month. Re-clicking the already-selected "Month" toggle (a no-op that changes nothing)
  // measured 281ms over 6 clicks; real month navigation measured 233-358ms over 6. Idle
  // measured 0ms. So the cost is a whole-subtree re-render on any state update here, and
  // "month navigation is slow" was the wrong frame.
  //
  // What it is NOT (each bisected):
  //   - the data: 363ms with 4 events vs 358ms with 132 events
  //   - MonthDayCell's contents: rendering a bare <div> per cell only saved ~7%
  //   - the memoised month expansion: de-duplicating it changed 358ms -> 364ms
  //   - Framer `layout` on the grid: gating it to expand/collapse only saved ~9%
  //   - memo() on MonthOverview/WeekOverview + useCallback'd handlers: no improvement
  //
  // The cost is DISTRIBUTED across the render, not concentrated in one child, which is why
  // every targeted fix landed inside noise. Note the benchmark's own variance is +/-30%
  // (233/281/316ms for the identical no-op run), so it cannot validate a small win — any
  // real attempt needs a React DevTools Profiler flamegraph for component-level timings,
  // not longtask totals. Please do not re-try the five approaches above without that.
  const totalMonthEvents = days.reduce((sum, d) => {
    if (d.month() !== currentMonth) return sum;
    return sum + (eventsByDay[d.format("YYYY-MM-DD")]?.length || 0);
  }, 0);
  const toggleLabel = expanded ? t("cal.compactMonth") : t("cal.expandMonth");
  const weekdays = Array.from({ length: 7 }, (_, i) => dayjs().startOf("week").add(i, "day"));
  // Which day (if any) is showing its full-width inline preview. A 7-column grid physically can't
  // show a full title at phone width (measured: ~44px usable per column — "MATH 240 Lecture" needs
  // ~85px at any legible size), so no matter how the cell looks, tapping opens a full-width panel
  // below its row with the untruncated event list. Tapping that same day again closes it; tapping
  // the panel/card itself opens the real Day view. Same interaction in both compact and expanded —
  // they only differ in what the cell itself shows at a glance (dots vs. truncated text bars).
  const [inlineDay, setInlineDay] = useState<string | null>(null);
  const onCellTap = (iso: string) => {
    haptics.selection();
    setInlineDay((current) => {
      if (current === iso) {
        onOpenDay(iso);
        return null;
      }
      return iso;
    });
  };

  return (
    <motion.div layout={!isAndroidNative} className="month-calendar-shell">
      <motion.div layout={!isAndroidNative} className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase" style={{ color: "var(--text-dim)" }}>{t("cal.month")}</div>
          <div className="text-[13px] font-semibold truncate" style={{ color: "var(--text)" }}>
            {totalMonthEvents} {t(totalMonthEvents === 1 ? "cal.event" : "cal.events")}
          </div>
        </div>
        <Tap
          haptic="selection"
          ariaLabel={toggleLabel}
          ariaPressed={expanded}
          ariaExpanded={expanded}
          ariaControls={gridId}
          onClick={() => { setInlineDay(null); onExpandedChange(!expanded); }}
          className="h-10 rounded-full pl-3 pr-3.5 flex items-center justify-center gap-2 shrink-0 font-semibold text-[12px] overflow-hidden"
          style={{
            background: expanded ? "var(--grad)" : "var(--fill)",
            color: expanded ? "#fff" : "var(--text)",
            border: expanded ? "1px solid transparent" : "1px solid var(--card-border)",
            boxShadow: expanded ? "0 14px 32px -22px color-mix(in srgb, var(--accent) 85%, transparent)" : "none",
          }}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={expanded ? "min" : "max"} initial={{ opacity: 0, rotate: -45, scale: 0.72 }} animate={{ opacity: 1, rotate: 0, scale: 1 }} exit={{ opacity: 0, rotate: 45, scale: 0.72 }} transition={spring} className="flex">
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} color="var(--accent-soft)" />}
            </motion.span>
          </AnimatePresence>
          <span className="max-w-[86px] truncate">{expanded ? t("cal.compact") : t("cal.expand")}</span>
        </Tap>
      </motion.div>

      <div
        className="month-calendar-scroll"
        style={expanded ? {
          // Break out of the page's side padding so the grid gets the full device width — every
          // extra pixel per column is real text space at this density. A small inner padding keeps
          // cells off the literal screen edge/rounded corners.
          marginLeft: "calc(-1 * max(var(--app-page-inline), var(--safe-left)))",
          marginRight: "calc(-1 * max(var(--app-page-inline), var(--safe-right)))",
          paddingLeft: "max(4px, var(--safe-left))",
          paddingRight: "max(4px, var(--safe-right))",
        } : undefined}
      >
        <div className="month-calendar-content">
          <motion.div layout={!isAndroidNative} className={`grid grid-cols-7 ${expanded ? "gap-[1px]" : "gap-1.5"} mb-2`}>
            {weekdays.map((d) => (
              <div key={d.format("dd")} className="text-center font-semibold text-[10px]" style={{ color: "var(--text-dim)" }}>{d.format("dd")[0]}</div>
            ))}
          </motion.div>
          <div id={gridId} role="grid" className="calendar-month-grid space-y-1.5">
            {weeksOf(days).map((week, weekIndex) => {
              const segments = weekSpanSegments(week, spanByDay);
              const weekInlineDay = week.find((d) => d.format("YYYY-MM-DD") === inlineDay);
              return (
                <div key={week[0].format("YYYY-MM-DD")}>
                  {segments.length > 0 && (
                    <div className={`grid grid-cols-7 ${expanded ? "gap-[1px]" : "gap-1.5"} mb-1`} aria-hidden="true">
                      {segments.map((seg) => (
                        <div
                          key={`${seg.span.id}-${weekIndex}`}
                          className="rounded-full px-2 py-1 text-[9.5px] font-black text-white truncate flex items-center justify-center"
                          style={{ gridColumn: `${seg.startCol + 1} / span ${seg.colCount}`, background: resolveEventColor(seg.span, "var(--accent)") }}
                        >
                          {seg.span.title}
                        </div>
                      ))}
                    </div>
                  )}
                  <motion.div layout={!isAndroidNative} className={`grid grid-cols-7 ${expanded ? "gap-[1px]" : "gap-1.5"}`}>
                    {week.map((d) => {
                      const iso = d.format("YYYY-MM-DD");
                      const evs = eventsByDay[iso] || [];
                      const inMonth = d.month() === currentMonth;
                      const isToday = d.isSame(dayjs(), "day");
                      const isSel = iso === selected;
                      const special = specialDayLabel(userProfile, d, language);
                      return (
                        <MonthDayCell
                          key={iso}
                          day={d}
                          iso={iso}
                          events={evs}
                          inMonth={inMonth}
                          isToday={isToday}
                          isSelected={isSel}
                          isInlineOpen={inlineDay === iso}
                          special={special}
                          span={spanByDay.get(iso)}
                          expanded={expanded}
                          onTap={onCellTap}
                        />
                      );
                    })}
                  </motion.div>
                  <AnimatePresence initial={false}>
                    {weekInlineDay && (
                      <MonthInlineDayPanel
                        key={weekInlineDay.format("YYYY-MM-DD")}
                        day={weekInlineDay}
                        iso={weekInlineDay.format("YYYY-MM-DD")}
                        events={eventsByDay[weekInlineDay.format("YYYY-MM-DD")] || []}
                        onOpenDay={onOpenDay}
                        onOpenEvent={onOpenEvent}
                      />
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function weeksOf(days: dayjs.Dayjs[]): dayjs.Dayjs[][] {
  const weeks: dayjs.Dayjs[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

/** Consecutive same-span days within one week row collapse into a single bar
 *  segment (grid-column start/span), so a trip reads as one continuous line
 *  instead of its name repeating on every day cell it touches. */
function weekSpanSegments(week: dayjs.Dayjs[], spanByDay: Map<string, MultiDaySpan>): Array<{ span: MultiDaySpan; startCol: number; colCount: number }> {
  const segments: Array<{ span: MultiDaySpan; startCol: number; colCount: number }> = [];
  let current: { span: MultiDaySpan; startCol: number; colCount: number } | null = null;
  week.forEach((day, col) => {
    const span = spanByDay.get(day.format("YYYY-MM-DD"));
    if (span && current && current.span.id === span.id) {
      current.colCount += 1;
    } else {
      if (current) segments.push(current);
      current = span ? { span, startCol: col, colCount: 1 } : null;
    }
  });
  if (current) segments.push(current);
  return segments;
}

/** Always the dense/"chip" size — 7 equal columns leave too little width for readable text
 *  at any zoom level, so a cell never tries to show event titles. It shows the date, a special-day
 *  badge, and a small colored dot per event (like the classic month-view pattern). Tapping it is
 *  handled by the parent: first tap opens the full-width inline preview below the row, a second tap
 *  on the same (now-open) day opens the real Day view. */
function MonthDayCell({
  day,
  iso,
  events,
  inMonth,
  isToday,
  isSelected,
  isInlineOpen,
  special,
  span,
  expanded,
  onTap,
}: {
  day: dayjs.Dayjs;
  iso: string;
  events: SchedEvent[];
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  isInlineOpen: boolean;
  special?: string | null;
  span?: MultiDaySpan;
  expanded: boolean;
  onTap: (iso: string) => void;
}) {
  const t = useT();
  const onKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    onTap(iso);
  };
  // Measured against the real column width (~44px usable on a 375px phone with 7 columns): even
  // the tightest legible bar only fits a handful of characters for most titles ("MATH 240 Lecture"
  // needs ~85px at any readable size — physically impossible here). So "expanded" bars intentionally
  // still truncate hard; they're a denser at-a-glance overview, not a promise of full text. Tapping
  // the cell (either mode) opens the same inline panel below, which always shows the full title.
  const visibleEvents = events.slice(0, expanded ? 4 : 4);
  const hiddenCount = events.length - visibleEvents.length;

  return (
    <motion.div
      layout
      role="gridcell"
      tabIndex={0}
      aria-label={`${day.format("MMMM D")}, ${events.length} ${t(events.length === 1 ? "cal.event" : "cal.events")}`}
      aria-selected={isSelected}
      aria-expanded={isInlineOpen}
      onClick={() => onTap(iso)}
      onKeyDown={onKeyDown}
      whileTap={{ scale: 0.94 }}
      transition={spring}
      className={`calendar-month-cell text-left relative overflow-hidden outline-none cursor-pointer select-none ${expanded ? "rounded-md p-[2px]" : "rounded-2xl p-1.5"}`}
      style={{
        minHeight: expanded ? 90 : undefined,
        background: isInlineOpen
          ? "color-mix(in srgb, var(--accent) 20%, transparent)"
          : isSelected
            ? "color-mix(in srgb, var(--accent) 14%, transparent)"
            : span
              ? `color-mix(in srgb, ${resolveEventColor(span, "var(--accent)")} 22%, var(--fill))`
              : "var(--fill)",
        border: isInlineOpen
          ? "1.5px solid var(--accent)"
          : isSelected
            ? "1px solid color-mix(in srgb, var(--accent) 55%, transparent)"
            : span ? `1px solid color-mix(in srgb, ${resolveEventColor(span, "var(--accent)")} 45%, transparent)` : "1px solid var(--card-border)",
        opacity: inMonth ? 1 : 0.38,
      }}
    >
      <div className="relative z-10 flex items-center justify-between gap-1">
        <span className="text-[12px] font-bold tabular-nums" style={{ color: isToday ? "var(--accent-soft)" : "var(--text)" }}>{day.format("D")}</span>
        {!expanded && events.length > 0 && <span className="text-[9px] font-bold" style={{ color: "var(--accent-soft)" }}>{events.length}</span>}
      </div>
      {special && (
        <div className="relative z-10 mt-0.5 truncate rounded-md px-1 py-0.5 text-[8px] font-bold leading-none"
          style={{ background: "color-mix(in srgb, var(--accent) 13%, transparent)", color: "var(--accent-soft)" }}>
          {special}
        </div>
      )}
      <div className={`relative z-10 mt-0.5 ${expanded ? "" : "space-y-0.5"}`}>
        {expanded ? (
          <>
            <AnimatePresence initial={false}>
              {visibleEvents.map((event) => (
                <motion.div
                  key={event.id + event.date}
                  layout
                  initial={{ opacity: 0, scaleY: 0.6 }}
                  animate={{ opacity: event.done ? 0.55 : 1, scaleY: 1 }}
                  exit={{ opacity: 0, scaleY: 0.6 }}
                  transition={spring}
                  className="w-full truncate text-left"
                  style={{
                    background: eventAccentColor(event),
                    color: "#fff",
                    fontSize: "8.5px",
                    fontWeight: 700,
                    lineHeight: "12px",
                    textDecoration: event.cancelled || event.done ? "line-through" : "none",
                  }}
                >
                  {event.title}
                </motion.div>
              ))}
            </AnimatePresence>
            {hiddenCount > 0 && (
              <div className="text-[8px] font-bold truncate" style={{ color: "var(--accent-soft)" }}>
                {t("cal.moreEvents", { n: hiddenCount })}
              </div>
            )}
          </>
        ) : (
          <>
            <AnimatePresence initial={false}>
              {visibleEvents.map((event) => (
                <motion.div
                  key={event.id + event.date}
                  layout
                  initial={{ scaleX: 0, opacity: 0 }}
                  animate={{ scaleX: 1, opacity: event.done ? 0.42 : 0.9 }}
                  exit={{ scaleX: 0, opacity: 0 }}
                  className="h-1.5 rounded-full origin-left"
                  style={eventAppearanceStyle(event, eventAccentColor(event))}
                  transition={spring}
                />
              ))}
            </AnimatePresence>
            {hiddenCount > 0 && (
              <div className="text-[9px] font-bold truncate" style={{ color: "var(--accent-soft)" }}>
                {t("cal.moreEvents", { n: hiddenCount })}
              </div>
            )}
          </>
        )}
      </div>
    </motion.div>
  );
}

/** Full-width, plain-list "traditional calendar" preview for the one day the user tapped —
 *  not a grid of boxed pills, just a colored dot + time + title per row. Tapping the header (or
 *  tapping the same day cell above a second time) opens the real Day view for editing. */
function MonthInlineDayPanel({
  day,
  iso,
  events,
  onOpenDay,
  onOpenEvent,
}: {
  day: dayjs.Dayjs;
  iso: string;
  events: SchedEvent[];
  onOpenDay: (iso: string) => void;
  onOpenEvent: (event: SchedEvent) => void;
}) {
  const t = useT();
  const contactNicknames = useStore((s) => s.contactNicknames);
  const sorted = [...events].sort((a, b) => (a.allDay ? "" : a.start || "").localeCompare(b.allDay ? "" : b.start || ""));

  return (
    <motion.div layout={!isAndroidNative} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
      <div className="mt-1.5 mb-1.5 rounded-2xl overflow-hidden" style={{ background: "var(--fill)", border: "1.5px solid var(--accent)" }}>
        <Tap haptic="light" onClick={() => onOpenDay(iso)} className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5">
          <span className="text-[13px] font-bold">{day.format("dddd, MMM D")}</span>
          <span className="flex items-center gap-1 text-[11px] font-semibold shrink-0" style={{ color: "var(--accent-soft)" }}>
            {t("cal.openDay")} <ChevronRight size={13} />
          </span>
        </Tap>
        {sorted.length === 0 ? (
          <div className="px-3.5 pb-3 text-[12.5px]" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div>
        ) : (
          <div className="px-3.5 pb-2" style={{ borderTop: "1px solid var(--card-border)" }}>
            {sorted.map((event) => (
              <MonthInlineEventRow key={event.id + event.date} event={event} contactNicknames={contactNicknames} onOpen={onOpenEvent} />
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}

function MonthInlineEventRow({
  event,
  contactNicknames,
  onOpen,
}: {
  event: SchedEvent;
  contactNicknames: Record<string, string>;
  onOpen: (event: SchedEvent) => void;
}) {
  const t = useT();
  const eventColor = eventAccentColor(event);
  const timeLabel = event.allDay ? t("overlap.allDay") : fmtTime(event.start);
  return (
    <Tap
      haptic="light"
      onClick={() => { haptics.impact("light"); onOpen(event); }}
      className="w-full flex items-center gap-2.5 py-2 text-left"
    >
      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: eventColor, opacity: event.done ? 0.4 : 1 }} />
      <span className="text-[11.5px] font-semibold tabular-nums shrink-0" style={{ color: "var(--text-dim)" }}>{timeLabel}</span>
      <span className="text-[13px] font-medium truncate flex-1" style={{ textDecoration: event.cancelled || event.done ? "line-through" : "none", opacity: event.done ? 0.6 : 1 }}>{event.title}</span>
      {isRecurring(event) && <Repeat size={11} color="var(--text-dim)" className="shrink-0" />}
      {isSharedEvent(event) && <span className="shrink-0 max-w-[6rem] truncate px-1.5 py-0.5 rounded-md text-[9px] font-black text-white" style={{ background: eventColor }}>{sharedOwnerLabel(event, contactNicknames)}</span>}
    </Tap>
  );
}
