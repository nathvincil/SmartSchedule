import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import {
  ArrowRight, BellRing, CalendarDays, Check, CheckCircle2, Circle,
  Clock3, FileText, Flag, Image as ImageIcon, Link2, ListChecks,
  MapPin, Palette, Repeat2, RotateCcw, RotateCw, Route, Tag,
  WalletCards, XCircle,
} from "lucide-react";
import type { ChangeSet, SchedEvent } from "../lib/types";
import {
  eventPreviewPairs, previewValue, taskPreviewDelta, taskPreviewSummary,
  type EventPreviewChange, type EventPreviewPair,
} from "../lib/eventPreview";
import { isExplicitMultiDaySpan } from "../lib/multiDay";
import { CATEGORY_META } from "../lib/theme";
import { fmtTime, toMin } from "../lib/date";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { useStore } from "../lib/store";
import { selectSchedulePreviewWorkProfiles } from "../lib/storeSelectors";
import { resolveEventColor } from "../lib/eventAppearance";
import { taskProgress, taskWeight } from "../lib/taskProgress";

const MiniMap = lazy(() => import("./MiniMap"));

/**
 * A change card is more than a tiny calendar: every snapshot is compared field by
 * field so an AI, manual, or shared-calendar edit stays understandable at a glance.
 */
export default function SchedulePreview({ changeSet, onRewind, onRestore }: { changeSet: ChangeSet; onRewind?: () => void; onRestore?: () => void }) {
  const t = useT();
  const courses = useStore((state) => state.courses);
  const courseItems = useStore((state) => state.courseItems);
  const courseSources = useStore((state) => state.courseSources);
  const workProfiles = useStore(selectSchedulePreviewWorkProfiles);
  const [view, setView] = useState<"before" | "after">("before");
  const rewound = changeSet.undone;
  const pairs = useMemo(() => eventPreviewPairs(changeSet, { courses, courseItems, courseSources, workProfiles }), [changeSet, courses, courseItems, courseSources, workProfiles]);
  const changedIds = useMemo(() => new Set(pairs.map((pair) => pair.id)), [pairs]);

  useEffect(() => {
    const id = setTimeout(() => setView("after"), 450);
    return () => clearTimeout(id);
  }, [changeSet.id]);

  const dates = changeSet.affectedDates;
  const isWeek = dates.length > 1;
  const { minM, maxM } = previewWindow(changeSet, dates);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="glass rounded-2xl p-3.5 mt-2 overflow-hidden"
      style={{ borderColor: rewound ? "var(--card-border)" : "color-mix(in srgb, var(--accent) 35%, transparent)" }}
    >
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="min-w-0">
          <span className="block text-[12px] font-semibold truncate" style={{ color: rewound ? "var(--text-dim)" : "var(--text)" }}>
            {rewound ? t("preview.rewound") : changeSet.label}
          </span>
          {!rewound && pairs.length > 0 && (
            <span className="text-[10.5px]" style={{ color: "var(--text-dim)" }}>
              {pairs.length} event{pairs.length === 1 ? "" : "s"} changed
            </span>
          )}
        </div>
        {!rewound && (
          <div className="flex gap-1 p-0.5 rounded-lg shrink-0" style={{ background: "var(--fill)" }}>
            {(["before", "after"] as const).map((next) => (
              <Tap
                key={next}
                haptic="selection"
                onClick={() => setView(next)}
                className="px-2 py-1 rounded-md text-[11px] font-semibold"
                style={{ background: view === next ? "var(--grad)" : "transparent", color: view === next ? "#fff" : "var(--text-dim)" }}
              >
                {t(`preview.${next}`)}
              </Tap>
            ))}
          </div>
        )}
      </div>

      <div className={`flex gap-1.5 ${isWeek ? "" : "justify-center"}`}>
        {dates.map((date) => {
          const events = (view === "before" ? changeSet.beforeByDate[date] : changeSet.afterByDate[date]) || [];
          return (
            <div key={date} className="flex-1" style={{ maxWidth: isWeek ? undefined : 220 }}>
              <div className="text-[9px] text-center mb-1 font-medium" style={{ color: "var(--text-dim)" }}>
                {dayjs(date).format(isWeek ? "dd" : "ddd D")}
              </div>
              <MiniDay events={events} minM={minM} maxM={maxM} height={132} changedIds={changedIds} />
            </div>
          );
        })}
      </div>

      {pairs.length > 0 && (
        <div className="mt-3 pt-3 space-y-2.5" style={{ borderTop: "1px solid color-mix(in srgb, var(--accent) 20%, var(--card-border))" }}>
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-dim)" }}>
            <CalendarDays size={12} /> What changed
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={view}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-2"
            >
              {pairs.map((pair) => <EventChangeCard key={pair.id} pair={pair} activeView={view} />)}
            </motion.div>
          </AnimatePresence>
        </div>
      )}

      {!rewound && onRewind ? (
        <Tap
          haptic="medium"
          onClick={() => { haptics.warning(); onRewind(); }}
          className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}
        >
          <RotateCcw size={14} /> {t("preview.rewind")}
        </Tap>
      ) : rewound ? (
        onRestore ? (
          <Tap
            haptic="medium"
            onClick={() => { haptics.impact("medium"); onRestore(); }}
            className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          >
            <RotateCw size={14} /> {t("preview.restore")}
          </Tap>
        ) : (
          <div className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 text-[12.5px] font-semibold" style={{ color: "#4ade80" }}>
            <Check size={14} /> {t("preview.reverted")}
          </div>
        )
      ) : null}
    </motion.div>
  );
}

function previewWindow(changeSet: ChangeSet, dates: string[]) {
  let minM = Number.POSITIVE_INFINITY;
  let maxM = Number.NEGATIVE_INFINITY;
  for (const date of dates) {
    for (const event of [...(changeSet.beforeByDate[date] || []), ...(changeSet.afterByDate[date] || [])]) {
      if (event.allDay || event.reminder) continue;
      minM = Math.min(minM, toMin(event.start));
      maxM = Math.max(maxM, toMin(event.end));
    }
  }
  if (!Number.isFinite(minM) || !Number.isFinite(maxM)) return { minM: 8 * 60, maxM: 18 * 60 };
  return { minM: Math.max(0, minM - 30), maxM: Math.min(24 * 60, maxM + 30) };
}

function MiniDay({ events, minM, maxM, height, changedIds }: { events: SchedEvent[]; minM: number; maxM: number; height: number; changedIds: Set<string> }) {
  const range = Math.max(1, maxM - minM);
  const headerEvents = events.filter((event) => event.allDay || event.reminder);
  const timedEvents = events.filter((event) => !event.allDay && !event.reminder);
  return (
    <div className="relative rounded-lg overflow-hidden" style={{ height, background: "var(--fill)" }}>
      <AnimatePresence>
        {headerEvents.slice(0, 2).map((event, index) => <MiniEvent key={event.id} event={event} changed={changedIds.has(event.id)} top={3 + index * 15} height={12} />)}
        {timedEvents.map((event) => {
          const start = Math.max(minM, toMin(event.start));
          const end = Math.min(maxM, Math.max(toMin(event.end), start + 15));
          const top = ((start - minM) / range) * height;
          const blockHeight = Math.max(11, ((end - start) / range) * height);
          return <MiniEvent key={event.id} event={event} changed={changedIds.has(event.id)} top={top} height={blockHeight} />;
        })}
      </AnimatePresence>
    </div>
  );
}

function MiniEvent({ event, changed, top, height }: { event: SchedEvent; changed: boolean; top: number; height: number }) {
  const meta = CATEGORY_META[event.category] || CATEGORY_META.other;
  const color = resolveEventColor(event, meta.color);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: changed ? 1 : 0.55, scale: 1 }}
      exit={{ opacity: 0, scale: 0.85 }}
      transition={spring}
      className="absolute rounded-md px-1 overflow-hidden flex items-center"
      style={{
        top,
        height,
        left: 3,
        right: 3,
        background: color,
        boxShadow: changed ? `0 1px 9px ${meta.glow}` : "none",
        outline: changed ? "1px solid rgba(255,255,255,.78)" : "none",
      }}
    >
      <span className="text-[8px] font-bold text-white truncate leading-none">{meta.emoji}{height > 18 ? ` ${event.title}` : ""}</span>
    </motion.div>
  );
}

function EventChangeCard({ pair, activeView }: { pair: EventPreviewPair; activeView: "before" | "after" }) {
  const t = useT();
  const before = pair.before;
  const after = pair.after;
  const display = activeView === "before" ? before : after;
  const fallback = activeView === "before" ? after : before;
  const event = display || fallback;
  if (!event) return null;
  const meta = CATEGORY_META[event.category] || CATEGORY_META.other;
  const state = !before ? "Added" : !after ? "Removed" : "Updated";
  const isSpan = isExplicitMultiDaySpan(event);
  const dateLabel = isSpan
    ? `${dayjs(event.date).format("MMM D")}–${dayjs(event.endDate).format("MMM D")}`
    : dayjs(event.date).format("MMM D");
  const durationLabel = isSpan
    ? t("preview.multiDay", { n: dayjs(event.endDate).diff(dayjs(event.date), "day") + 1 })
    : event.allDay ? "All day" : event.reminder ? `Reminder · ${fmtTime(event.start)}` : `${fmtTime(event.start)}–${fmtTime(event.end)}`;
  return (
    <motion.div layout className="rounded-xl overflow-hidden" style={{ background: "color-mix(in srgb, var(--fill) 82%, transparent)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center gap-2 px-2.5 py-2" style={{ borderLeft: `3px solid ${resolveEventColor(event, meta.color)}` }}>
        <span className="text-[16px]">{meta.emoji}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold break-words leading-snug" style={{ textDecoration: !after ? "line-through" : "none", opacity: !after ? 0.72 : 1 }}>{event.title || "Untitled event"}</div>
          <div className="text-[10.5px] break-words leading-snug" style={{ color: "var(--text-dim)" }}>{dateLabel} · {durationLabel}</div>
        </div>
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: state === "Added" ? "color-mix(in srgb, #4ade80 18%, transparent)" : state === "Removed" ? "color-mix(in srgb, #fb7185 16%, transparent)" : "color-mix(in srgb, var(--accent) 15%, transparent)", color: state === "Added" ? "#22a65a" : state === "Removed" ? "#e45c74" : "var(--accent-soft)" }}>{state}</span>
      </div>
      <div className="px-2.5 pb-2.5 space-y-1.5">
        {pair.changes.map((change) => <PreviewFieldRow key={change.key} change={change} />)}
      </div>
    </motion.div>
  );
}

function PreviewFieldRow({ change }: { change: EventPreviewChange }) {
  const t = useT();
  const Icon = fieldIcon(change.kind);
  if (change.kind === "tasks") return <TaskChange change={change} />;
  if (change.kind === "location") return <LocationChange change={change} />;
  if (change.kind === "photo") return <PhotoChange change={change} />;
  const before = displayValue(change, change.before, t);
  const after = displayValue(change, change.after, t);
  return (
    <motion.div layout className="rounded-lg px-2 py-1.5" style={{ background: "color-mix(in srgb, var(--bg-soft) 72%, transparent)" }}>
      <div className="flex items-center gap-1.5 text-[10px] font-semibold" style={{ color: "var(--text-dim)" }}>
        <Icon size={12} color="var(--accent-soft)" /> {change.kind === "room" ? t("editor.room") : change.label}
      </div>
      <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-1.5 items-center text-[11.5px]">
        <PreviewValue value={before} muted color={change.kind === "color" ? String(change.before || "") : undefined} />
        <ArrowRight size={12} style={{ color: "var(--text-dim)" }} />
        <PreviewValue value={after} color={change.kind === "color" ? String(change.after || "") : undefined} />
      </div>
    </motion.div>
  );
}

function TaskChange({ change }: { change: EventPreviewChange }) {
  const t = useT();
  const beforeTasks = Array.isArray(change.before) ? change.before as SchedEvent["tasks"] : [];
  const afterTasks = Array.isArray(change.after) ? change.after as SchedEvent["tasks"] : [];
  const delta = taskPreviewDelta(beforeTasks, afterTasks);
  return (
    <motion.div layout className="rounded-lg p-2" style={{ background: "color-mix(in srgb, var(--bg-soft) 72%, transparent)" }}>
      <div className="flex items-center gap-1.5 text-[10px] font-semibold" style={{ color: "var(--text-dim)" }}>
        <ListChecks size={12} color="var(--accent-soft)" /> Tasks
        <span className="ml-auto normal-case font-medium" style={{ color: "var(--accent-soft)" }}>{taskPreviewSummary(delta)}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 mt-1.5">
        <TaskColumn title={t("preview.before")} tasks={beforeTasks || []} muted typeLabel={(type) => t(`task.type.${type}`)} />
        <TaskColumn title={t("preview.after")} tasks={afterTasks || []} typeLabel={(type) => t(`task.type.${type}`)} />
      </div>
    </motion.div>
  );
}

function TaskColumn({ title, tasks, muted = false, typeLabel }: { title: string; tasks: NonNullable<SchedEvent["tasks"]>; muted?: boolean; typeLabel: (type: NonNullable<NonNullable<SchedEvent["tasks"]>[number]["type"]>) => string }) {
  return (
    <div className="rounded-md p-1.5 min-w-0 max-h-44 overflow-y-auto" style={{ background: muted ? "color-mix(in srgb, var(--fill) 72%, transparent)" : "color-mix(in srgb, var(--accent) 8%, var(--fill))" }}>
      <div className="text-[9px] uppercase tracking-[0.06em] font-semibold mb-1" style={{ color: "var(--text-dim)" }}>{title}</div>
      {tasks.length ? tasks.map((task) => {
        const percent = taskProgress(task);
        const complete = percent >= 100;
        return (
        <div key={task.id} className="text-[10.5px] leading-snug py-0.5" style={{ color: muted ? "var(--text-dim)" : "var(--text)" }}>
          <div className="flex gap-1 items-start">
            {percent > 0 ? <span className="text-[8px] font-bold shrink-0 mt-px">{percent}%</span> : complete ? <CheckCircle2 size={11} className="shrink-0 mt-px" color={muted ? "var(--text-dim)" : "#36c574"} /> : <Circle size={11} className="shrink-0 mt-px" />}
            <span className="break-words" style={{ textDecoration: complete ? "line-through" : "none" }}>{task.text}</span>
            {task.type && <span className="ml-auto text-[7.5px] font-bold uppercase" style={{ color: "var(--accent-soft)" }}>{typeLabel(task.type)}</span>}
          </div>
          {percent > 0 && <div className="mt-1 h-1 rounded-full overflow-hidden" style={{ background: "var(--fill-2)" }}><div className="h-full" style={{ width: `${percent}%`, background: "var(--grad)" }} /></div>}
          {!!task.subtasks?.length && <div className="pl-3 mt-1 space-y-0.5">{task.subtasks.map((subtask) => { const subPercent = taskProgress(subtask); return <div key={subtask.id} className="truncate" style={{ textDecoration: subPercent >= 100 ? "line-through" : "none" }}>· {subtask.text}{subPercent > 0 ? ` · ${subPercent}% · ×${taskWeight(subtask)}` : ` · ×${taskWeight(subtask)}`}</div>; })}</div>}
        </div>
        );
      }) : <div className="text-[10.5px] italic" style={{ color: "var(--text-dim)" }}>No tasks</div>}
    </div>
  );
}

function LocationChange({ change }: { change: EventPreviewChange }) {
  const t = useT();
  const nextLocation = typeof change.after === "string" ? change.after.trim() : "";
  return (
    <motion.div layout className="rounded-lg p-2" style={{ background: "color-mix(in srgb, var(--bg-soft) 72%, transparent)" }}>
      <div className="flex items-center gap-1.5 text-[10px] font-semibold" style={{ color: "var(--text-dim)" }}><MapPin size={12} color="var(--accent-soft)" /> {t("ui.location")}</div>
      <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-1.5 items-center text-[11.5px]">
        <PreviewValue value={previewValue(change.before)} muted />
        <ArrowRight size={12} style={{ color: "var(--text-dim)" }} />
        <PreviewValue value={previewValue(change.after)} />
      </div>
      {nextLocation && (
        <div className="mt-2 rounded-md overflow-hidden" style={{ border: "1px solid var(--card-border)" }}>
          <Suspense fallback={<div className="h-20 shimmer" />}><MiniMap location={nextLocation} height={80} /></Suspense>
        </div>
      )}
    </motion.div>
  );
}

function safePreviewImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const source = value.trim();
  return source.startsWith("data:image/") || /^https:\/\//i.test(source) ? source : null;
}

function PhotoChange({ change }: { change: EventPreviewChange }) {
  const t = useT();
  const before = safePreviewImage(change.before);
  const after = safePreviewImage(change.after);
  return (
    <motion.div layout className="rounded-lg p-2" style={{ background: "color-mix(in srgb, var(--bg-soft) 72%, transparent)" }}>
      <div className="flex items-center gap-1.5 text-[10px] font-semibold" style={{ color: "var(--text-dim)" }}><ImageIcon size={12} color="var(--accent-soft)" /> {t("ui.photo")}</div>
      <div className="grid grid-cols-2 gap-1.5 mt-1.5">
        <PhotoTile label={t("preview.before")} source={before} muted />
        <PhotoTile label={t("preview.after")} source={after} />
      </div>
    </motion.div>
  );
}

function PhotoTile({ label, source, muted = false }: { label: string; source: string | null; muted?: boolean }) {
  const t = useT();
  return (
    <div className="relative h-16 rounded-md overflow-hidden flex items-center justify-center" style={{ background: "var(--fill)", opacity: muted ? 0.7 : 1 }}>
      <span className="absolute top-1 left-1.5 z-10 text-[9px] font-semibold px-1 rounded" style={{ background: "rgba(0,0,0,.48)", color: "#fff" }}>{label}</span>
      {source ? <img src={source} alt="" className="w-full h-full object-cover" /> : <span className="text-[10.5px]" style={{ color: "var(--text-dim)" }}>{t("ui.noPhoto")}</span>}
    </div>
  );
}

function PreviewValue({ value, muted = false, color }: { value: string; muted?: boolean; color?: string }) {
  const validColor = !!color && (/^#[0-9a-f]{6}$/i.test(color) || /^[a-z0-9_-]{2,24}$/i.test(color));
  return (
    <span className="min-w-0 flex items-start gap-1 text-[11.5px] leading-snug" style={{ color: muted ? "var(--text-dim)" : "var(--text)" }}>
      {validColor && <i className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color, boxShadow: `0 0 0 1px color-mix(in srgb, ${color} 40%, transparent)` }} />}
      <span className="break-words whitespace-pre-wrap min-w-0">{value}</span>
    </span>
  );
}

function displayValue(change: EventPreviewChange, value: unknown, t: (key: string, vars?: Record<string, string | number>) => string): string {
  if (change.kind === "date" && value && typeof value === "object") {
    const range = value as { date?: string; endDate?: string };
    if (!range.date) return "";
    const start = dayjs(range.date).format("ddd, MMM D");
    return typeof range.endDate === "string" && range.endDate > range.date
      ? `${start} – ${dayjs(range.endDate).format("MMM D")}`
      : start;
  }
  if (change.kind === "time" && value && typeof value === "object") {
    const time = value as { start?: string; end?: string };
    return `${fmtTime(time.start || "")}–${fmtTime(time.end || "")}`;
  }
  if (change.kind === "done") return value ? "Completed" : "Open";
  if (change.kind === "cancelled") return value ? "Cancelled" : "Active";
  if (change.kind === "priority") return String(value || "normal").replace(/^./, (char) => char.toUpperCase());
  if (change.kind === "category") {
    const meta = CATEGORY_META[String(value) as keyof typeof CATEGORY_META];
    return meta ? `${meta.emoji} ${meta.label}` : previewValue(value);
  }
  if (change.kind === "photo") return value ? t("ui.photoSet") : t("ui.noPhoto");
  if (change.kind === "link") return previewValue(value, { redactOpaque: true });
  return previewValue(value, { redactOpaque: change.kind === "extra" });
}

function fieldIcon(kind: EventPreviewChange["kind"]) {
  if (kind === "title") return FileText;
  if (kind === "date") return CalendarDays;
  if (kind === "time" || kind === "type") return Clock3;
  if (kind === "category") return Tag;
  if (kind === "color") return Palette;
  if (kind === "notes") return FileText;
  if (kind === "done") return CheckCircle2;
  if (kind === "cancelled") return XCircle;
  if (kind === "priority") return Flag;
  if (kind === "tags") return Tag;
  if (kind === "reminder") return BellRing;
  if (kind === "recurrence" || kind === "completion") return Repeat2;
  if (kind === "link") return Link2;
  if (kind === "commute") return Route;
  if (kind === "money") return WalletCards;
  return FileText;
}

export function ChangeSummary({ changeSet }: { changeSet: ChangeSet }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: "var(--text-dim)" }}>
      {changeSet.affectedDates.length} <ArrowRight size={10} />
    </span>
  );
}
