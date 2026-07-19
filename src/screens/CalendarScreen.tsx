import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject, PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from "react";
import { AnimatePresence, motion, useMotionValue } from "motion/react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Check, ArrowLeftRight, Trash2, CheckSquare, Repeat, AlertTriangle, Tag, DollarSign, CalendarDays, CalendarClock, Pencil, Plus, Layers, Maximize2, Minimize2, Share2, type LucideIcon } from "lucide-react";
import { selectVisibleEvents, useStore } from "../lib/store";
import { CATEGORY_META } from "../lib/theme";
import { expandEvents, durationH, fmtTime, fmtMins, toMin, fromMin, overlapMinutes, isTimedEvent } from "../lib/date";
import type { SchedEvent, Expense, Goal, Category, Recurrence, UserProfile } from "../lib/types";
import { TIERS } from "../lib/tiers";
import { PrimaryButton, Sheet, Tap, spring } from "../components/ui";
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
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { specialDayLabel } from "../lib/launchGreeting";
import { eventTimeSwapPatches, recurringDonePatchForScope, scopedEventDeletePlan, scopedEventMutationPlan } from "../lib/recurrenceScope";
import { canDeleteShared, canEditShared, isSharedEvent, mutateSharedEvent } from "../lib/shareSync";
import { shareOwnerAccent } from "../lib/shareScope";
import ShareScheduleFlow from "../components/ShareScheduleFlow";
import { proposeSharedEventEdit } from "../lib/proposals";
import { sharedSourceNameForViewer } from "../lib/userFacingText";

const isRecurring = (e?: SchedEvent | null) => !!e && !!e.recurrence && e.recurrence !== "none";
const overlaps = (aS: string, aE: string, bS: string, bE: string) => toMin(aS) < toMin(bE) && toMin(bS) < toMin(aE);
function eventAccentColor(event: SchedEvent): string {
  if (isSharedEvent(event)) return shareOwnerAccent(event.shareOwnerUid).border;
  return event.color || (CATEGORY_META[event.category] || CATEGORY_META.other).color;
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
  const [shareFlowOpen, setShareFlowOpen] = useState(false);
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

  const selectedDay = dayjs(selected);
  const weekStart = selectedDay.startOf("week");
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => weekStart.add(i, "day")), [weekStart]);
  const monthStart = selectedDay.startOf("month").startOf("week");
  const monthEnd = selectedDay.endOf("month").endOf("week");
  const monthDays = useMemo(() => {
    const count = monthEnd.diff(monthStart, "day") + 1;
    return Array.from({ length: count }, (_, i) => monthStart.add(i, "day"));
  }, [monthEnd, monthStart]);

  useEffect(() => {
    onSelectedDateChange?.(selected);
  }, [onSelectedDateChange, selected]);

  const dayEventsAll = useMemo(() => {
    const d = dayjs(selected);
    return expandEvents(events, d.startOf("day"), d.endOf("day"))
      .filter((e) => e.date === selected)
      .sort((a, b) => a.start.localeCompare(b.start));
  }, [events, selected]);
  // All-day events & reminders ride in the header bar; only timed blocks go in the list.
  const dayEvents = useMemo(() => dayEventsAll.filter(isTimedEvent), [dayEventsAll]);
  const dayHeaderItems = useMemo(() => dayEventsAll.filter((e) => !isTimedEvent(e) && !e.cancelled), [dayEventsAll]);

  useLayoutEffect(() => {
    dayEventsRef.current = dayEvents;
  }, [dayEvents]);

  useEffect(() => {
    pickedRef.current = picked;
  }, [picked]);

  const eventCountByDay = useMemo(() => {
    const map: Record<string, number> = {};
    const exp = expandEvents(events, monthStart, monthEnd);
    for (const e of exp) map[e.date] = (map[e.date] || 0) + 1;
    return map;
  }, [events, monthEnd, monthStart]);

  const eventsByDay = useMemo(() => {
    const map: Record<string, SchedEvent[]> = {};
    for (const e of expandEvents(events, monthStart, monthEnd).filter((e) => !e.cancelled)) {
      map[e.date] = [...(map[e.date] || []), e].sort((a, b) => a.start.localeCompare(b.start));
    }
    return map;
  }, [events, monthEnd, monthStart]);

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
      for (let k = 1; k <= 4; k++) {
        const d = ev.recurrence === "monthly"
          ? dayjs(ev.date).add(k, "month")
          : dayjs(ev.date).add((ev.recurrence === "daily" ? 1 : ev.recurrence === "weekly" ? 7 : 14) * k, "day");
        const iso = d.format("YYYY-MM-DD");
        const dayEvs = expandEvents(rawEvents, d.startOf("day"), d.endOf("day"))
          .filter((x) => x.date === iso && !movingIds.has(x.id) && !x.cancelled && !x.allDay && !x.reminder);
        for (const x of dayEvs) if (overlaps(nt.start, nt.end, x.start, x.end)) out.push({ title: x.title, date: iso });
      }
    };
    for (const [ev, nt] of moved) check(ev, nt);
    return out.slice(0, 4);
  }, [pendingSwap, rawEvents]);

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
      {/* Header in its own stacking layer above the content, with a soft backing —
          a dragged event card can never paint over it. */}
      <div className="relative" style={{ zIndex: 20 }}>
      <div className="flex items-center justify-between gap-3 mb-4">
        <h1 className="text-[24px] font-bold tracking-tight flex-1 min-w-0 truncate">
          {mode === "money" ? t("money.title") : view === "week" ? `${weekStart.format("MMM D")} - ${weekStart.add(6, "day").format("MMM D")}` : selectedDay.format("MMMM YYYY")}
        </h1>
        <div className="flex gap-2 items-center shrink-0">
          {mode === "calendar" && <>
            <Tap haptic="light" onClick={() => move(-1)} className="glass w-9 h-9 rounded-full flex items-center justify-center"><ChevronLeft size={18} /></Tap>
            <Tap haptic="light" onClick={goToday} className="glass px-3 h-9 rounded-full flex items-center justify-center text-xs font-semibold">{t("cal.todayBtn")}</Tap>
            <Tap haptic="light" onClick={() => move(1)} className="glass w-9 h-9 rounded-full flex items-center justify-center"><ChevronRight size={18} /></Tap>
            {sharingEnabled && (
              <Tap haptic="selection" onClick={() => { haptics.selection(); setShareFlowOpen(true); }} ariaLabel={t("cal.share")} className="glass w-9 h-9 rounded-full flex items-center justify-center" style={{ color: "var(--accent-soft)" }}>
                <Share2 size={17} />
              </Tap>
            )}
          </>}
          {/* Calendar ↔ Money toggle */}
          <Tap haptic="selection" data-tour="tour-calendar-money-view" onClick={() => { setMode(mode === "money" ? "calendar" : "money"); haptics.impact("light"); }}
            className="relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 overflow-hidden"
            style={{ background: mode === "money" ? "var(--grad)" : "var(--fill)", border: "1px solid var(--card-border)" }}>
            <AnimatePresence mode="wait">
              <motion.span key={mode} initial={{ rotate: -90, opacity: 0, scale: 0.7 }} animate={{ rotate: 0, opacity: 1, scale: 1 }} exit={{ rotate: 90, opacity: 0, scale: 0.7 }} transition={spring} className="flex">
                {mode === "money" ? <CalendarDays size={18} color="#fff" strokeWidth={2.6} /> : <DollarSign size={18} color="var(--accent-soft)" strokeWidth={2.6} />}
              </motion.span>
            </AnimatePresence>
          </Tap>
        </div>
      </div>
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
        drag={draggingId ? false : "x"}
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
            <Tap key={v} haptic="selection" onClick={() => { setView(v); exitSelect(); }} className="flex-1 relative py-2 rounded-xl text-[13px] font-semibold">
              {active && <motion.div layoutId="cal-view" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
              <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{t(`cal.${v}`)}</span>
            </Tap>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {view === "day" ? (
          <motion.div key="day" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
            <WeekStrip days={days} selected={selected} eventCountByDay={eventCountByDay} userProfile={userProfile} onPick={(iso) => { setSelected(iso); exitSelect(); }} />
            <DayHeader selected={selected} dayEvents={dayEvents} selectMode={selectMode} picked={picked} onSelect={() => { setSelectMode(true); haptics.impact("light"); }} onDelete={deleteSelected} onEdit={() => setBulkEditOpen(true)} onDone={exitSelect} />
            <WeatherChip dateISO={selected} variant="card" className="mb-4" />
            {dayHeaderItems.length > 0 && <div className="mb-4">
              <AllDayReminderBar items={dayHeaderItems} onOpen={(event) => setDetailEvent(event)} />
            </div>}
            <DragHint draggingId={draggingId} hoverId={hoverId} />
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
              onFix={selectMode ? undefined : (first, second) => setFixPair({ first, second })}
            />
          </motion.div>
        ) : view === "week" ? (
          <motion.div key="week" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
            <WeekOverview days={days} eventsByDay={eventsByDay} selected={selected} userProfile={userProfile} onOpenDay={openDay} />
          </motion.div>
        ) : (
          <motion.div key="month" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
            <MonthOverview days={monthDays} currentMonth={selectedDay.month()} eventsByDay={eventsByDay} selected={selected} expanded={monthExpanded} userProfile={userProfile} onExpandedChange={setMonthExpanded} onOpenDay={openDay} onOpenEvent={setDetailEvent} />
          </motion.div>
        )}
      </AnimatePresence>
      </motion.div>)}

      <EventEditor open={!!editing} onClose={() => setEditing(null)} initial={editing} onSave={(e) => editing && routeUpdateEvent(editing, e)} onDelete={() => { if (editing) { routeDeleteEvent(editing); haptics.warning(); } }} />
      <EventDetailSheet event={detailEvent} onClose={() => setDetailEvent(null)} onEdit={(e) => { setDetailEvent(null); setEditing(e); }} />
      <OverlapFixSheet open={!!fixPair} first={fixPair?.first} second={fixPair?.second} onClose={() => setFixPair(null)} />
      <EventEditor open={!!insertSeed} initial={insertSeed || undefined} onClose={() => setInsertSeed(null)} onSave={(e) => { addEvent(e); haptics.success(); setInsertSeed(null); }} />
      <ExpenseSheet open={expenseOpen} onClose={() => { setExpenseOpen(false); setExpenseEditing(null); }} initial={expenseEditing} initialFlow={expenseFlow}
        onSave={(e) => { if (expenseEditing) updateExpense(expenseEditing.id, e); else addExpense(e); haptics.success(); }}
        onDelete={expenseEditing ? () => { deleteExpense(expenseEditing.id); haptics.warning(); } : undefined} />
      <GoalEditor open={goalOpen} onClose={() => { setGoalOpen(false); setGoalEditing(null); }} initial={goalEditing} />
      <Paywall open={paywallOpen} onClose={() => setPaywallOpen(false)} highlight="plus" source="calendar" context="moneyForecast" />
      <ShareScheduleFlow open={shareFlowOpen} onClose={() => setShareFlowOpen(false)} />
      <BulkEventEditor open={bulkEditOpen} count={picked.size} onClose={() => setBulkEditOpen(false)} onApply={applyBulkEdit} />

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
  const [cancelled, setCancelled] = useState<"keep" | "yes" | "no">("keep");
  const cats: Category[] = ["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"];
  const recs: Recurrence[] = ["none", "daily", "weekly", "biweekly", "monthly"];

  useEffect(() => {
    if (!open) return;
    setCategory("keep");
    setRecurrence("keep");
    setLocation("");
    setNotes("");
    setCancelled("keep");
  }, [open]);

  const apply = () => {
    const patch: Partial<SchedEvent> = {};
    if (category !== "keep") patch.category = category;
    if (recurrence !== "keep") patch.recurrence = recurrence;
    if (location.trim()) patch.location = location.trim();
    if (notes.trim()) patch.notes = notes.trim();
    if (cancelled !== "keep") patch.cancelled = cancelled === "yes";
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
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(92px, 1fr))" }}>
          <BulkChip active={cancelled === "keep"} onClick={() => setCancelled("keep")}>{t("cal.keep")}</BulkChip>
          <BulkChip active={cancelled === "yes"} onClick={() => setCancelled("yes")}>{t("event.cancel")}</BulkChip>
          <BulkChip active={cancelled === "no"} onClick={() => setCancelled("no")}>{t("event.restore")}</BulkChip>
        </div>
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
  userProfile,
  onPick,
}: {
  days: dayjs.Dayjs[];
  selected: string;
  eventCountByDay: Record<string, number>;
  userProfile?: UserProfile;
  onPick: (iso: string) => void;
}) {
  return (
    <div className="flex justify-between gap-1.5 mb-5">
      {days.map((d) => {
        const iso = d.format("YYYY-MM-DD");
        const isSel = iso === selected;
        const isToday = d.isSame(dayjs(), "day");
        const count = eventCountByDay[iso] || 0;
        const special = specialDayLabel(userProfile, d);
        return (
          <Tap key={iso} haptic="selection" onClick={() => onPick(iso)} className="flex-1 min-w-0 flex flex-col items-center py-2.5 px-1 rounded-2xl relative" style={{ background: isSel ? "transparent" : "var(--fill)" }}>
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
        const prevOv = prev ? overlapMinutes(prev.start, prev.end, e.start, e.end) : 0;
        const overlapping = prevOv > 0;
        return (
          <Fragment key={e.id + e.date}>
          <div className="relative" style={{ marginTop: overlapping ? -Math.min(42, Math.round(prevOv * 0.7)) : undefined, zIndex: overlapping ? 20 + i : undefined }}>
            {overlapping && onFix && prev && (
              <button onClick={(ev) => { ev.stopPropagation(); haptics.impact("light"); onFix(prev, e); }}
                className="absolute -top-2.5 right-4 z-40 flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold"
                style={{ background: "#ffb454", color: "#1a1206", boxShadow: "0 4px 12px -3px rgba(0,0,0,0.5)" }}>
                <AlertTriangle size={11} /> {fmtMins(prevOv)} · {t("overlap.fix")}
              </button>
            )}
          <CalendarEventCard
            event={e}
            selectMode={selectMode}
            isPicked={isPicked}
            isHover={isHover}
            isDragging={isDragging}
            overlapping={overlapping}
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
  overlapping,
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
  overlapping: boolean;
  cardRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  onCardClick: (e: SchedEvent) => void;
  onDragStart: (id: string) => void;
  onDragMove: (ev: any) => void;
  onDragEnd: (id: string) => void;
}) {
  const t = useT();
  const updateEvent = useStore((s) => s.updateEvent);
  const contactNicknames = useStore((s) => s.contactNicknames);
  const series = useStore((s) => s.events.find((x) => x.id === event.id));
  const m = CATEGORY_META[event.category];
  const shared = isSharedEvent(event);
  const sharedEditable = canEditShared(event);
  const canEditThis = !shared || sharedEditable;
  const eventColor = eventAccentColor(event);
  const totalTasks = event.tasks?.length || 0;
  const doneTasks = event.tasks?.filter((task) => task.done).length || 0;
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const [holdProgress, setHoldProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [doneScopePrompt, setDoneScopePrompt] = useState(false);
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
    const patch = recurringDonePatchForScope(master, event.date, nextDone, scope);
    if (shared) {
      if (!sharedEditable) { haptics.warning(); return; }
      void proposeSharedEventEdit({ shareId: event.shareId, eventId: event.id, patch }).then(() => haptics.success()).catch(() => haptics.error());
    } else {
      updateEvent(event.id, patch);
    }
    setDoneScopePrompt(false);
    haptics.success();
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
        x: dragX,
        y: dragY,
        zIndex: dragActive ? 90 : undefined,
        touchAction: dragActive ? "none" : "pan-y",
        border: isHover ? "1.5px solid var(--accent)" : isPicked ? "1.5px solid var(--accent-soft)" : overlapping ? "1.5px solid #ffb454" : event.done ? "1px solid rgba(52, 211, 153, 0.45)" : "1px solid var(--card-border)",
        borderLeft: shared ? `4px solid ${eventColor}` : undefined,
        boxShadow: isDragging ? "0 18px 40px -12px rgba(0,0,0,0.6)" : overlapping ? "0 10px 28px -12px rgba(0,0,0,0.7)" : "none",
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
          {event.done && <span className="text-[9px] px-1.5 py-0.5 rounded shrink-0" style={{ background: "rgba(52,211,153,0.13)", color: "#34d399" }}>Done</span>}
        </div>
        {event.importLabel && <ImportLabel label={event.importLabel} />}
        <div className="text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>{fmtTime(event.start)} - {fmtTime(event.end)} · {Math.round(durationH(event) * 10) / 10}h</div>
        {totalTasks > 0 && (
          <div className="text-[11px] mt-0.5 font-semibold" style={{ color: "var(--text-dim)" }}>
            {doneTasks}/{totalTasks} tasks
          </div>
        )}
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
            if (!canEditThis) { haptics.warning(); return; }
            const recurs = event.recurrence && event.recurrence !== "none";
            if (recurs) {
              haptics.warning();
              setDoneScopePrompt(true);
            } else if (shared) {
              void proposeSharedEventEdit({ shareId: event.shareId, eventId: event.id, patch: { done: !event.done } }).catch(() => haptics.error());
              haptics.selection();
            } else {
              updateEvent(event.id, { done: !event.done });
              haptics.selection();
            }
          }}
          className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center self-center"
          style={{ background: event.done ? "rgba(52,211,153,0.16)" : "var(--fill)", border: event.done ? "1px solid rgba(52,211,153,0.42)" : "1px solid var(--card-border)", color: event.done ? "#34d399" : "var(--text-dim)", opacity: canEditThis ? 1 : 0.45 }}
        >
          <Check size={15} strokeWidth={3} />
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

function WeekOverview({
  days,
  eventsByDay,
  selected,
  userProfile,
  onOpenDay,
}: {
  days: dayjs.Dayjs[];
  eventsByDay: Record<string, SchedEvent[]>;
  selected: string;
  userProfile?: UserProfile;
  onOpenDay: (iso: string) => void;
}) {
  const t = useT();
  const contactNicknames = useStore((s) => s.contactNicknames);
  return (
    <div className="space-y-3">
      {days.map((d) => {
        const iso = d.format("YYYY-MM-DD");
        const evs = eventsByDay[iso] || [];
        const hours = evs.reduce((sum, e) => sum + durationH(e), 0);
        const special = specialDayLabel(userProfile, d);
        return (
          <Tap key={iso} haptic="selection" onClick={() => onOpenDay(iso)} className="w-full text-left glass rounded-3xl p-4" style={{ border: iso === selected ? "1.5px solid var(--accent)" : "1px solid var(--card-border)" }}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 min-w-0">
                  <div className="text-[15px] font-bold">{d.format("dddd")}</div>
                  {special && <span className="rounded-md px-1.5 py-0.5 text-[9px] font-bold" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent-soft)" }}>{special}</span>}
                </div>
                <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{d.format("MMM D")} · {evs.length} {t(evs.length === 1 ? "cal.event" : "cal.events")} · {Math.round(hours * 10) / 10}h</div>
              </div>
              <ChevronRight size={17} color="var(--text-dim)" />
            </div>
            <div className="mt-3 space-y-1.5">
              {evs.slice(0, 3).map((e) => {
                return (
                  <div key={e.id + e.date} className="flex items-center gap-2 text-[12px] min-w-0" style={{ opacity: e.done ? 0.68 : 1 }}>
                    <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: eventAccentColor(e) }} />
                    <span className="font-semibold tabular-nums">{fmtTime(e.start)}</span>
                    <span className="truncate" style={{ color: "var(--text-dim)", textDecoration: e.done ? "line-through" : "none" }}>{e.title}</span>
                    {isSharedEvent(e) && <span className="shrink-0 max-w-[9rem] truncate px-1.5 py-0.5 rounded-md text-[9px] font-black text-white" style={{ background: eventAccentColor(e) }}>{sharedOwnerLabel(e, contactNicknames)}</span>}
                    {e.importLabel && <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}><Tag size={9} />{e.importLabel}</span>}
                  </div>
                );
              })}
              {evs.length === 0 && <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div>}
              {evs.length > 3 && <div className="text-[11px] font-semibold" style={{ color: "var(--accent-soft)" }}>+{evs.length - 3} more</div>}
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
  selected: string;
  expanded: boolean;
  userProfile?: UserProfile;
  onExpandedChange: (expanded: boolean) => void;
  onOpenDay: (iso: string) => void;
  onOpenEvent: (event: SchedEvent) => void;
}) {
  const t = useT();
  const gridId = "calendar-month-grid";
  const totalMonthEvents = days.reduce((sum, d) => {
    if (d.month() !== currentMonth) return sum;
    return sum + (eventsByDay[d.format("YYYY-MM-DD")]?.length || 0);
  }, 0);
  const toggleLabel = expanded ? t("cal.compactMonth") : t("cal.expandMonth");
  const weekdays = Array.from({ length: 7 }, (_, i) => dayjs().startOf("week").add(i, "day"));

  return (
    <motion.div layout className="month-calendar-shell">
      <motion.div layout className="mb-3 flex items-center justify-between gap-3">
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
          onClick={() => onExpandedChange(!expanded)}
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

      <motion.div layout className={`grid grid-cols-7 ${expanded ? "gap-2 mb-2" : "gap-1.5 mb-2"}`}>
        {weekdays.map((d) => (
          <div key={d.format("dd")} className={`text-center font-semibold ${expanded ? "text-[11px]" : "text-[10px]"}`} style={{ color: "var(--text-dim)" }}>{expanded ? d.format("ddd") : d.format("dd")[0]}</div>
        ))}
      </motion.div>
      <motion.div layout id={gridId} role="grid" className={`calendar-month-grid grid grid-cols-7 ${expanded ? "is-expanded gap-2" : "gap-1.5"}`}>
        {days.map((d) => {
          const iso = d.format("YYYY-MM-DD");
          const evs = eventsByDay[iso] || [];
          const inMonth = d.month() === currentMonth;
          const isToday = d.isSame(dayjs(), "day");
          const isSel = iso === selected;
          const special = specialDayLabel(userProfile, d);
          return (
            <MonthDayCell
              key={iso}
              day={d}
              iso={iso}
              events={evs}
              inMonth={inMonth}
              isToday={isToday}
              isSelected={isSel}
              special={special}
              expanded={expanded}
              onOpenDay={onOpenDay}
              onOpenEvent={onOpenEvent}
            />
          );
        })}
      </motion.div>
    </motion.div>
  );
}

function MonthDayCell({
  day,
  iso,
  events,
  inMonth,
  isToday,
  isSelected,
  special,
  expanded,
  onOpenDay,
  onOpenEvent,
}: {
  day: dayjs.Dayjs;
  iso: string;
  events: SchedEvent[];
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  special?: string | null;
  expanded: boolean;
  onOpenDay: (iso: string) => void;
  onOpenEvent: (event: SchedEvent) => void;
}) {
  const t = useT();
  const openDay = () => {
    haptics.selection();
    onOpenDay(iso);
  };
  const onKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    openDay();
  };
  const visibleEvents = expanded ? events.slice(0, 4) : events.slice(0, 3);
  const hiddenCount = events.length - visibleEvents.length;

  return (
    <motion.div
      layout
      role="gridcell"
      tabIndex={0}
      aria-label={`${day.format("MMMM D")}, ${events.length} ${t(events.length === 1 ? "cal.event" : "cal.events")}`}
      aria-selected={isSelected}
      onClick={openDay}
      onKeyDown={onKeyDown}
      whileHover={{ y: -1 }}
      whileTap={{ scale: 0.985 }}
      transition={spring}
      className={`calendar-month-cell rounded-2xl text-left relative overflow-hidden outline-none cursor-pointer select-none ${expanded ? "p-2" : "p-1.5"}`}
      style={{
        background: isSelected ? "color-mix(in srgb, var(--accent) 18%, transparent)" : expanded ? "color-mix(in srgb, var(--fill) 82%, transparent)" : "var(--fill)",
        border: isSelected ? "1px solid color-mix(in srgb, var(--accent) 55%, transparent)" : "1px solid var(--card-border)",
        opacity: inMonth ? 1 : 0.38,
        boxShadow: expanded && isSelected ? "inset 0 0 0 1px color-mix(in srgb, var(--accent) 22%, transparent)" : "none",
      }}
    >
      {isSelected && <motion.div layoutId="month-selected-glow" className="absolute inset-x-1 top-1 h-8 rounded-xl pointer-events-none" style={{ background: "linear-gradient(180deg, color-mix(in srgb, var(--accent) 18%, transparent), transparent)" }} transition={spring} />}
      <div className="relative z-10 flex items-start justify-between gap-1.5">
        <div className="min-w-0 flex items-center gap-1.5">
          <span
            className={`${expanded ? "min-w-6 h-6 px-1.5" : "text-[12px]"} rounded-full flex items-center justify-center font-bold tabular-nums`}
            style={{
              color: isSelected ? "#fff" : isToday ? "var(--accent-soft)" : "var(--text)",
              background: expanded && isSelected ? "var(--grad)" : expanded && isToday ? "color-mix(in srgb, var(--accent) 16%, transparent)" : "transparent",
            }}
          >
            {day.format("D")}
          </span>
          {expanded && special && (
            <span className="min-w-0 truncate rounded-md px-1.5 py-0.5 text-[9px] font-bold leading-none"
              style={{ background: "color-mix(in srgb, var(--accent) 13%, transparent)", color: "var(--accent-soft)" }}>
              {special}
            </span>
          )}
        </div>
        {expanded ? (
          <WeatherChip dateISO={iso} variant="mini" interactive={false} />
        ) : (
          events.length > 0 && <span className="text-[9px] font-bold" style={{ color: "var(--accent-soft)" }}>{events.length}</span>
        )}
      </div>

      {!expanded && special && (
        <div className="relative z-10 mt-1 truncate rounded-md px-1 py-0.5 text-[8.5px] font-bold leading-none"
          style={{ background: "color-mix(in srgb, var(--accent) 13%, transparent)", color: "var(--accent-soft)" }}>
          {special}
        </div>
      )}
      {!expanded && (
        <div className="relative z-10 mt-1">
          <WeatherChip dateISO={iso} variant="mini" interactive={false} />
        </div>
      )}

      <div className={`relative z-10 ${expanded ? "mt-2 space-y-1" : "mt-2 space-y-1"}`}>
        <AnimatePresence initial={false}>
          {expanded ? visibleEvents.map((event) => (
            <MonthEventPill key={event.id + event.date} event={event} onOpen={onOpenEvent} />
          )) : visibleEvents.map((event) => {
            return (
              <motion.div
                key={event.id + event.date}
                layout
                initial={{ scaleX: 0, opacity: 0 }}
                animate={{ scaleX: 1, opacity: event.done ? 0.42 : 0.9 }}
                exit={{ scaleX: 0, opacity: 0 }}
                className="h-1.5 rounded-full origin-left"
                style={{ background: eventAccentColor(event) }}
                transition={spring}
              />
            );
          })}
        </AnimatePresence>
        {hiddenCount > 0 && (
          <motion.div layout className={`${expanded ? "px-1.5 pt-0.5 text-[10px]" : "text-[9px]"} font-bold truncate`} style={{ color: "var(--accent-soft)" }}>
            {t("cal.moreEvents", { n: hiddenCount })}
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}

function MonthEventPill({ event, onOpen }: { event: SchedEvent; onOpen: (event: SchedEvent) => void }) {
  const t = useT();
  const contactNicknames = useStore((s) => s.contactNicknames);
  const eventColor = eventAccentColor(event);
  const fullTimeLabel = event.allDay ? t("overlap.allDay") : fmtTime(event.start);
  const timeLabel = event.allDay ? fullTimeLabel : fullTimeLabel.replace(":00", "").replace(" AM", "a").replace(" PM", "p");

  return (
    <motion.button
      type="button"
      aria-label={`${fullTimeLabel} ${event.title}`}
      layout
      initial={{ opacity: 0, y: -4, scale: 0.98 }}
      animate={{ opacity: event.done ? 0.62 : 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.98 }}
      whileHover={{ x: 1 }}
      whileTap={{ scale: 0.97 }}
      transition={spring}
      onClick={(ev) => {
        ev.stopPropagation();
        haptics.impact("light");
        onOpen(event);
      }}
      onKeyDown={(ev) => ev.stopPropagation()}
      className="month-event-pill w-full min-w-0 flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-left"
      style={{
        background: `color-mix(in srgb, ${eventColor} 18%, transparent)`,
        border: `1px solid color-mix(in srgb, ${eventColor} 30%, transparent)`,
        color: "var(--text)",
      }}
    >
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: eventColor, boxShadow: `0 0 10px ${eventColor}` }} />
      <span className="shrink-0 text-[9.5px] font-black tabular-nums leading-none" style={{ color: eventColor }}>{timeLabel}</span>
      <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold leading-none" style={{ textDecoration: event.cancelled || event.done ? "line-through" : "none" }}>{event.title}</span>
      {isSharedEvent(event) && <span className="shrink-0 max-w-[6rem] truncate px-1 py-0.5 rounded text-[8px] font-black text-white" style={{ background: eventColor }}>{sharedOwnerLabel(event, contactNicknames)}</span>}
      {isRecurring(event) && <Repeat size={9} color="var(--text-dim)" className="shrink-0" />}
    </motion.button>
  );
}
