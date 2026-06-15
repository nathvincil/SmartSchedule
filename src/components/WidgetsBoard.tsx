import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import {
  Activity, Pencil, Check, X, ChevronUp, ChevronDown, Plus, Lock, BookOpen, DollarSign, CalendarClock, Clock, MessageCircle,
} from "lucide-react";
import { useStore } from "../lib/store";
import { computeWeek, timeBudget } from "../lib/diagnostics";
import { expandEvents, durationH, fmtTime, todayISO } from "../lib/date";
import { TIERS } from "../lib/tiers";
import type { SchedEvent } from "../lib/types";
import { CATEGORY_META } from "../lib/theme";
import { Tap, spring } from "./ui";
import Paywall from "./Paywall";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { computeWeekHealth } from "../lib/retention";

const ALL_WIDGETS = ["health", "today", "next", "ring", "study", "pay", "ask"] as const;
type WidgetId = (typeof ALL_WIDGETS)[number];
const WIDGET_LABEL: Record<WidgetId, string> = {
  health: "Week health", today: "widget.today", next: "widget.next", ring: "widget.ring", study: "widget.study", pay: "widget.pay", ask: "widget.ask",
};

function widgetLabel(t: (key: string, vars?: Record<string, string | number>) => string, id: WidgetId) {
  return id === "health" ? WIDGET_LABEL.health : t(WIDGET_LABEL[id]);
}

export default function WidgetsBoard({ onNavigate }: { onNavigate?: (t: any) => void }) {
  const t = useT();
  const order = useStore((s) => s.widgetOrder) as WidgetId[];
  const setWidgetOrder = useStore((s) => s.setWidgetOrder);
  const [edit, setEdit] = useState(false);
  const [paywall, setPaywall] = useState(false);

  const disabled = ALL_WIDGETS.filter((w) => !order.includes(w));

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setWidgetOrder(next);
    haptics.selection();
  };
  const remove = (id: WidgetId) => { setWidgetOrder(order.filter((w) => w !== id)); haptics.impact("light"); };
  const add = (id: WidgetId) => { setWidgetOrder([...order, id]); haptics.success(); };

  return (
    <div>
      <div className="flex items-center justify-between mb-3 px-1">
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("widget.dashboard")}</span>
        <Tap haptic="light" onClick={() => { setEdit((e) => !e); haptics.impact("light"); }}
          className="flex items-center gap-1.5 px-3 h-8 rounded-full glass text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>
          {edit ? <><Check size={14} /> {t("common.done")}</> : <><Pencil size={13} /> {t("widget.edit")}</>}
        </Tap>
      </div>

      {!edit ? (
        order.length === 0 ? (
          <div className="glass rounded-3xl p-8 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("widget.empty")}</div>
        ) : (
          <div className="space-y-3">
            <AnimatePresence mode="popLayout">
              {order.map((id) => (
                <motion.div key={id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={spring}>
                  <Widget id={id} onNavigate={onNavigate} onPaywall={() => setPaywall(true)} />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="space-y-2">
            {order.map((id, i) => (
              <div key={id} className="glass rounded-2xl p-3 flex items-center gap-3">
                <span className="text-[14px] font-medium flex-1">{widgetLabel(t, id)}</span>
                <Tap haptic="selection" onClick={() => move(i, -1)} className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "var(--fill)" }}><ChevronUp size={16} color={i === 0 ? "var(--card-border)" : "var(--text)"} /></Tap>
                <Tap haptic="selection" onClick={() => move(i, 1)} className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "var(--fill)" }}><ChevronDown size={16} color={i === order.length - 1 ? "var(--card-border)" : "var(--text)"} /></Tap>
                <Tap haptic="light" onClick={() => remove(id)} className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "rgba(255,80,80,0.12)" }}><X size={15} color="#ff6b6b" /></Tap>
              </div>
            ))}
          </div>
          {disabled.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wide font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{t("widget.add")}</div>
              <div className="flex flex-wrap gap-2">
                {disabled.map((id) => (
                  <Tap key={id} haptic="none" onClick={() => add(id)} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px] font-semibold" style={{ background: "var(--fill)", border: "1px dashed var(--card-border)", color: "var(--accent-soft)" }}>
                    <Plus size={14} /> {widgetLabel(t, id)}
                  </Tap>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" />
    </div>
  );
}

function Widget({ id, onNavigate, onPaywall }: { id: WidgetId; onNavigate?: (t: any) => void; onPaywall: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const goals = useStore((s) => s.goals);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const retention = useStore((s) => s.retention);
  const tier = useStore((s) => s.tier);
  const metrics = useMemo(() => computeWeek(events, goals, investmentProfile), [events, goals, investmentProfile]);
  const budget = useMemo(() => timeBudget(events, goals), [events, goals]);
  const health = useMemo(() => {
    const now = dayjs();
    const expanded = expandEvents(events, now.startOf("day"), now.add(7, "day").endOf("day")).filter((e) => !e.cancelled);
    return computeWeekHealth(metrics, goals, expanded, retention);
  }, [events, goals, metrics, retention]);

  const todays = useMemo(() => {
    const iso = todayISO();
    return expandEvents(events, dayjs(iso).startOf("day"), dayjs(iso).endOf("day")).filter((e) => !e.cancelled && e.date === iso);
  }, [events]);
  const next = useMemo(() => nextEvent(events), [events]);

  const Frame = ({ children, accent, onClick }: { children: React.ReactNode; accent?: string; onClick?: () => void }) => (
    <Tap haptic={onClick ? "light" : "none"} onClick={onClick} className="w-full text-left rounded-3xl p-4 block glass" style={{ border: accent ? `1px solid ${accent}55` : undefined }}>
      {children}
    </Tap>
  );

  if (id === "health") {
    return (
      <Frame accent={health.color}>
        <div className="flex items-center gap-4">
          <MiniRing pct={health.score} color={health.color} />
          <div className="min-w-0">
            <WLabel icon={Activity} text="Week health" color={health.color} />
            <div className="text-[16px] font-bold mt-1">{health.label}</div>
            <div className="text-[12.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{health.summary}</div>
          </div>
        </div>
      </Frame>
    );
  }

  if (id === "today") {
    const classes = todays.filter((e) => e.category === "school").length;
    const shifts = todays.filter((e) => e.category === "work").length;
    const commute = todays.filter((e) => e.location).length;
    return (
      <Frame>
        <WLabel icon={CalendarClock} text={t("widget.today")} />
        <div className="flex gap-5 mt-2">
          <Big n={todays.length} label={t("widget.events")} />
          <Big n={classes} label={t("area.school").split(" ")[0]} />
          <Big n={shifts} label={t("area.work").split(" ")[0]} />
          <Big n={commute} label="📍" />
        </div>
      </Frame>
    );
  }
  if (id === "next") {
    if (!next) return <Frame><WLabel icon={CalendarClock} text={t("widget.next")} /><div className="text-[13px] mt-2" style={{ color: "var(--text-dim)" }}>{t("cal.nothing")}</div></Frame>;
    const m = CATEGORY_META[next.category];
    const when = dayjs(`${next.date}T${next.start}`);
    return (
      <Frame accent={m.color}>
        <WLabel icon={CalendarClock} text={t("home.upNext")} color={m.color} />
        <div className="text-[17px] font-bold mt-1">{m.emoji} {next.title}</div>
        <div className="text-[12.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{when.isSame(dayjs(), "day") ? t("home.today") : when.format("ddd")} · {fmtTime(next.start)}{next.location ? ` · 📍 ${next.location}` : ""}</div>
      </Frame>
    );
  }
  if (id === "ring") {
    const color = budget.health === "good" ? "#18e0c8" : budget.health === "tight" ? "#ffb454" : "#ff6b6b";
    return (
      <Frame>
        <div className="flex items-center gap-4">
          <MiniRing pct={budget.usedPct} color={color} />
          <div>
            <WLabel icon={Clock} text={t("time.title")} />
            <div className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>{t("time.used", { u: budget.usedH, f: budget.freeH })}</div>
          </div>
        </div>
      </Frame>
    );
  }
  if (id === "study") {
    return (
      <Frame>
        <WLabel icon={BookOpen} text={t("widget.study")} />
        <div className="flex items-end gap-2 mt-1">
          <span className="text-3xl font-bold" style={{ color: "var(--accent-soft)" }}>{metrics.requiredStudy}h</span>
          <span className="text-[13px] mb-1" style={{ color: "var(--text-dim)" }}>/ {goals.studyTarget}h {t("widget.target")}</span>
        </div>
      </Frame>
    );
  }
  if (id === "pay") {
    if (!TIERS[tier].limits.payForecast) {
      return (
        <Frame onClick={() => { haptics.warning(); onPaywall(); }}>
          <WLabel icon={DollarSign} text={t("widget.pay")} />
          <div className="flex items-center gap-1.5 mt-1 text-[14px] font-semibold" style={{ color: "var(--text-dim)" }}><Lock size={15} /> {t("settings.locked")}</div>
        </Frame>
      );
    }
    return (
      <Frame>
        <WLabel icon={DollarSign} text={t("widget.pay")} />
        <div className="flex items-end gap-2 mt-1">
          <span className="text-3xl font-bold" style={{ color: "#4ade80" }}>${Math.round(metrics.estPay)}</span>
          <span className="text-[13px] mb-1" style={{ color: "var(--text-dim)" }}>· {metrics.workHours}h</span>
        </div>
      </Frame>
    );
  }
  // ask
  return (
    <Frame accent="var(--accent)" onClick={() => onNavigate?.("assistant")}>
      <WLabel icon={MessageCircle} text={t("widget.ask")} />
      <div className="flex items-center gap-2 mt-2 rounded-xl px-3 py-2.5" style={{ background: "var(--fill)" }}>
        <MessageCircle size={15} color="var(--accent-soft)" />
        <span className="text-[13px]" style={{ color: "var(--text-dim)" }}>{t("assist.placeholder")}</span>
      </div>
    </Frame>
  );
}

function WLabel({ icon: Icon, text, color }: { icon: typeof Clock; text: string; color?: string }) {
  return <div className="flex items-center gap-1.5"><Icon size={13} color={color || "var(--text-dim)"} /><span className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: color || "var(--text-dim)" }}>{text}</span></div>;
}
function Big({ n, label }: { n: number; label: string }) {
  return <div><div className="text-2xl font-bold tabular-nums">{n}</div><div className="text-[10px]" style={{ color: "var(--text-dim)" }}>{label}</div></div>;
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

function nextEvent(events: SchedEvent[]): SchedEvent | null {
  const now = dayjs();
  const exp = expandEvents(events, now.subtract(1, "day"), now.add(21, "day")).filter((e) => !e.cancelled);
  return exp.filter((e) => dayjs(`${e.date}T${e.start}`).isAfter(now)).sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`))[0] || null;
}
