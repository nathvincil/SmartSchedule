import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import dayjs from "dayjs";
import { useStore } from "../lib/store";
import type { SchedEvent } from "../lib/types";
import { timeBudget, dayBudget, monthBudget, type TimeBudget, type TimeSegment } from "../lib/diagnostics";
import { Sheet, Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

const HEALTH_COLOR = { good: "#18e0c8", tight: "#ffb454", over: "#ff6b6b" } as const;
type RingMode = "day" | "week" | "month";
type CardMode = "day" | "week";

/** Pass a `dateISO` to render that single day's ring (used when swiping to other days). */
export default function TimeRing({ dateISO, events: providedEvents }: { dateISO?: string; events?: SchedEvent[] }) {
  const t = useT();
  const storeEvents = useStore((s) => s.events);
  const events = providedEvents ?? storeEvents;
  const goals = useStore((s) => s.goals);
  const rotationCycles = useStore((s) => s.rotationCycles);
  const breaks = useStore((s) => s.breaks);
  const anchorISO = dateISO || dayjs().format("YYYY-MM-DD");
  const [cardMode, setCardMode] = useState<CardMode>(dateISO ? "day" : "week");
  const [sheetMode, setSheetMode] = useState<RingMode>(cardMode);
  const [open, setOpen] = useState(false);
  const anchor = useMemo(() => dayjs(anchorISO), [anchorISO]);
  const budgets = useMemo(
    () => ({
      day: dayBudget(events, goals, anchorISO, { rotationCycles, breaks }),
      week: timeBudget(events, goals, anchor, { rotationCycles, breaks }),
      month: monthBudget(events, goals, anchor, { rotationCycles, breaks }),
    }),
    [anchor, anchorISO, breaks, events, goals, rotationCycles]
  );
  const budget = budgets[cardMode];

  useEffect(() => {
    const next = dateISO ? "day" : "week";
    setCardMode(next);
    setSheetMode(next);
  }, [dateISO]);

  const healthText = cardMode === "day"
    ? budget.health === "good" ? t("time.dayGood") : budget.health === "tight" ? t("time.dayTight") : t("time.dayOver")
    : budget.health === "good" ? t("time.good") : budget.health === "tight" ? t("time.tight") : t("time.over");
  const toggleCardMode = () => {
    const next = cardMode === "day" ? "week" : "day";
    setCardMode(next);
    setSheetMode(next);
    haptics.selection();
  };
  const openSheet = () => {
    setSheetMode(cardMode);
    setOpen(true);
    haptics.impact("light");
  };

  return (
    <>
      <motion.div
        role="button"
        tabIndex={0}
        onClick={openSheet}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openSheet();
          }
        }}
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={spring}
        className="glass rounded-3xl p-5 flex items-center gap-5 cursor-pointer"
      >
          <Donut budget={budget} size={92} mode={cardMode} centerLabel={modeLabel(t, cardMode)} onCenterClick={toggleCardMode} />
          <div className="flex-1">
            <div className="text-xs uppercase tracking-wide font-semibold mb-1" style={{ color: "var(--text-dim)" }}>
              {t("time.title")}
            </div>
            <div className="text-[15px] font-semibold leading-snug" style={{ color: HEALTH_COLOR[budget.health] }}>
              {healthText}
            </div>
            <div className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>
              {cardMode === "day" ? t("time.dayUsed", { u: budget.usedH, f: budget.freeH }) : t("time.used", { u: budget.usedH, f: budget.freeH })}
            </div>
            {/* mini legend dots */}
            <div className="flex gap-1.5 mt-2.5">
              {budget.segments.slice(0, 6).map((s) => (
                <div key={s.key} className="w-2 h-2 rounded-full" style={{ background: s.color }} />
              ))}
            </div>
          </div>
      </motion.div>

      <BreakdownSheet open={open} onClose={() => setOpen(false)} budgets={budgets} mode={sheetMode} setMode={setSheetMode} />
    </>
  );
}

function Donut({
  budget,
  size,
  mode,
  centerLabel,
  onCenterClick,
}: {
  budget: TimeBudget;
  size: number;
  mode: RingMode;
  centerLabel: string;
  onCenterClick?: () => void;
}) {
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = budget.segments.map((s) => {
    const len = (s.hours / budget.totalH) * c;
    const arc = { color: s.color, len, dashoffset: -offset };
    offset += len;
    return arc;
  });
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--fill-2)" strokeWidth={stroke} />
        {arcs.map((a, i) => (
          <motion.circle
            key={i}
            cx={size / 2} cy={size / 2} r={r} fill="none" stroke={a.color} strokeWidth={stroke}
            strokeDasharray={`${a.len} ${c - a.len}`} strokeDashoffset={a.dashoffset}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 + i * 0.05 }}
          />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCenterClick?.();
          }}
          className="min-w-[54px] min-h-[54px] rounded-full flex flex-col items-center justify-center"
          style={{ color: HEALTH_COLOR[budget.health], cursor: onCenterClick ? "pointer" : "default" }}
          aria-label={onCenterClick ? `Switch time ring from ${centerLabel}` : centerLabel}
        >
          <motion.span key={`${mode}-${budget.usedPct}`} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}
            className="text-xl font-bold tabular-nums leading-none">
            {budget.usedPct}%
          </motion.span>
          <span className="text-[9.5px] uppercase font-bold mt-1" style={{ color: "var(--text-dim)", letterSpacing: 0 }}>
            {centerLabel}
          </span>
        </button>
      </div>
    </div>
  );
}

function BreakdownSheet({
  open,
  onClose,
  budgets,
  mode,
  setMode,
}: {
  open: boolean;
  onClose: () => void;
  budgets: Record<RingMode, TimeBudget>;
  mode: RingMode;
  setMode: (mode: RingMode) => void;
}) {
  const t = useT();
  const budget = budgets[mode];
  return (
    <Sheet open={open} onClose={onClose} title={t("time.title")}>
      <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl mb-5" style={{ background: "var(--fill)" }}>
        {(["day", "week", "month"] as RingMode[]).map((m) => {
          const active = mode === m;
          return (
            <Tap
              key={m}
              haptic="selection"
              onClick={() => setMode(m)}
              className="relative py-2 rounded-xl text-[12px] font-semibold"
              style={{ color: active ? "#fff" : "var(--text-dim)" }}
            >
              {active && <motion.div layoutId="time-period" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
              <span className="relative z-10">{modeLabel(t, m)}</span>
            </Tap>
          );
        })}
      </div>
      <div className="flex flex-col items-center mb-5">
        <Donut budget={budget} size={160} mode={mode} centerLabel={modeLabel(t, mode)} />
        <div className="text-[13px] mt-3" style={{ color: "var(--text-dim)" }}>
          {t("time.usedOf", { u: budget.usedH, total: budget.totalH })}
        </div>
      </div>
      <div className="space-y-1.5 pb-2">
        {budget.segments.map((s) => (
          <LegendRow key={s.key} seg={s} total={budget.totalH} />
        ))}
      </div>
    </Sheet>
  );
}

function modeLabel(t: (key: string) => string, mode: RingMode) {
  return t(`time.${mode}`);
}

function LegendRow({ seg, total }: { seg: TimeSegment; total: number }) {
  const pct = Math.round((seg.hours / total) * 100);
  return (
    <motion.div initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={spring}
      className="flex items-center gap-3 px-3 py-2.5 rounded-2xl" style={{ background: "var(--fill)" }}>
      <span className="w-3 h-3 rounded-full shrink-0" style={{ background: seg.color }} />
      <span className="text-base">{seg.emoji}</span>
      <span className="flex-1 text-[14px] font-medium">{seg.label}</span>
      <span className="text-[13px] tabular-nums" style={{ color: "var(--text-dim)" }}>{seg.hours}h</span>
      <span className="text-[12px] tabular-nums w-9 text-right" style={{ color: "var(--accent-soft)" }}>{pct}%</span>
    </motion.div>
  );
}
