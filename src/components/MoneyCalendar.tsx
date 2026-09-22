import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Briefcase, Receipt, Target, Plus, Minus, Coins } from "lucide-react";
import { useStore } from "../lib/store";
import { periodMoney, periodRange } from "../lib/money";
import { payFrequencyToMoneyPeriod } from "../lib/pay";
import type { Goal, MoneyPeriod, SchedEvent } from "../lib/types";
import { LineChart } from "lucide-react";
import { Stat, Tap, spring } from "./ui";
import GoalCarousel from "./GoalCarousel";
import MoneyGraph from "./MoneyGraph";
import { useT } from "../lib/useT";

export default function MoneyCalendar({
  locked,
  onUpgrade,
  onEditShift,
  onEditExpense,
  onAddExpense,
  onAddIncome,
  onEditGoal,
  onAddGoal,
  events: providedEvents,
}: {
  locked: boolean;
  onUpgrade: () => void;
  onEditShift: (id: string) => void;
  onEditExpense: (id: string) => void;
  onAddExpense: () => void;
  onAddIncome: () => void;
  onEditGoal: (g: Goal) => void;
  onAddGoal: () => void;
  events?: SchedEvent[];
}) {
  const t = useT();
  const storeEvents = useStore((s) => s.events);
  const events = providedEvents ?? storeEvents;
  const expenses = useStore((s) => s.expenses);
  const wage = useStore((s) => s.goals.wage);
  const profile = useStore((s) => s.investmentProfile);
  const userGoals = useStore((s) => s.userGoals);
  const moneyGoals = userGoals.filter((g) => g.kind === "money");

  const preferredPeriod = profile.paySchedule?.enabled ? payFrequencyToMoneyPeriod(profile.paySchedule.frequency) : "weekly";
  const [period, setPeriod] = useState<MoneyPeriod>(preferredPeriod);
  const [offset, setOffset] = useState(0);
  const [graphOpen, setGraphOpen] = useState(false);
  const [mFilter, setMFilter] = useState<string>("all"); // all | income | expense | <category>
  const [showAll, setShowAll] = useState(false);
  const PAGE = 8;

  const anchor = useMemo(() => {
    const unit = period === "monthly" ? "month" : period === "semimonthly" ? "day" : "week";
    const step = period === "biweekly" ? offset * 2 : period === "semimonthly" ? offset * 15 : offset;
    return dayjs().add(step, unit);
  }, [period, offset]);

  const money = useMemo(() => periodMoney(events, expenses, wage, profile, period, anchor), [events, expenses, wage, profile, period, anchor]);
  const range = useMemo(() => periodRange(period, anchor, profile), [period, anchor, profile]);
  const filtered = useMemo(
    () => money.items.filter((it) => mFilter === "all" || (mFilter === "income" ? it.amount >= 0 : mFilter === "expense" ? it.amount < 0 : it.category === mFilter)),
    [money.items, mFilter],
  );
  // collapse back to the first page whenever the period or filter changes
  useEffect(() => { setShowAll(false); }, [mFilter, period, offset]);
  useEffect(() => { setPeriod(preferredPeriod); setOffset(0); }, [preferredPeriod]);
  const rangeLabel = range.payDate || period !== "monthly" ? `${range.start.format("MMM D")} – ${range.end.format("MMM D")}` : anchor.format("MMMM YYYY");

  return (
    <div className="space-y-4">
      {/* period selector */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl" style={{ background: "var(--fill)" }}>
        {(["weekly", "biweekly", "semimonthly", "monthly"] as const).map((p) => {
          const active = period === p;
          return (
            <Tap key={p} haptic="selection" onClick={() => { setPeriod(p); setOffset(0); }} className="min-w-0 relative py-2 rounded-xl text-[10.5px] min-[390px]:text-[11px] font-semibold">
              {active && <motion.div layoutId="money-period" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
              <span className="relative z-10 block truncate" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{t(`money.period.${p}`)}</span>
            </Tap>
          );
        })}
      </div>

      {/* period nav */}
      <div className="flex items-center justify-between">
        <Tap haptic="light" onClick={() => setOffset((o) => o - 1)} className="glass w-9 h-9 rounded-full flex items-center justify-center"><ChevronLeft size={18} /></Tap>
        <Tap haptic="light" onClick={() => setOffset(0)} className="text-[14px] font-bold">{rangeLabel}</Tap>
        <Tap haptic="light" onClick={() => setOffset((o) => o + 1)} className="glass w-9 h-9 rounded-full flex items-center justify-center"><ChevronRight size={18} /></Tap>
      </div>

      {/* summary — tap for trends & projection */}
      <Tap haptic="light" onClick={() => (locked ? onUpgrade() : setGraphOpen(true))} className="w-full text-left glass rounded-3xl p-5 block">
        <div className="grid grid-cols-3 gap-2">
          <Stat label={t("money.income")} value={Math.round(money.takeHome)} suffix="$" color="#4ade80" />
          <Stat label={t("money.expenses")} value={Math.round(money.expenses)} suffix="$" color="#ff6b6b" />
          <Stat label={t("money.net")} value={Math.round(money.net)} suffix="$" color="var(--accent-soft)" />
        </div>
        <div className="flex items-center justify-center gap-1.5 mt-3 pt-3" style={{ borderTop: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
          <LineChart size={13} /> <span className="text-[12px] font-semibold">{t("money.tapTrends")}</span>
        </div>
      </Tap>

      {!locked && (
        <div className="glass rounded-2xl px-4 py-3 flex items-center justify-between">
          <span className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>{t("money.gross")} · {t("money.payCut")} ~{Math.round(100 - money.cutPct)}%</span>
          <span className="text-[15px] font-bold tabular-nums">${Math.round(money.gross)}</span>
        </div>
      )}

      {/* quick punctual money — one-off income (+) or expense (−) */}
      <div className="flex items-center justify-between pt-1 px-1">
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("money.thisPeriodLabel")}</span>
        <div className="flex gap-2">
          <Tap haptic="light" onClick={onAddIncome} className="flex items-center gap-1 px-3 h-8 rounded-full glass text-[12px] font-semibold" style={{ color: "#4ade80" }}>
            <Plus size={13} /> {t("money.income")}
          </Tap>
          <Tap haptic="light" onClick={onAddExpense} className="flex items-center gap-1 px-3 h-8 rounded-full glass text-[12px] font-semibold" style={{ color: "#ff6b6b" }}>
            <Minus size={13} /> {t("money.expense")}
          </Tap>
        </div>
      </div>
      {money.items.length === 0 ? (
        <div className="glass rounded-3xl p-8 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("money.noItems")}</div>
      ) : (
        <div className="space-y-2.5">
          {/* filter chips — flow + categories */}
          {(() => {
            const cats = Array.from(new Set(money.items.map((i) => i.category).filter(Boolean) as string[]));
            const chips = ["all", "income", "expense", ...cats];
            const labelFor = (c: string) => c === "all" ? t("money.filterAll") : c === "income" ? t("money.income") : c === "expense" ? t("money.expenses") : t(`${money.items.find((i) => i.category === c)?.kind === "income" ? "money.inc" : "money.cat"}.${c}`);
            return (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5">
                {chips.map((c) => (
                  <Tap key={c} haptic="selection" onClick={() => setMFilter(c)} className="px-3 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap shrink-0" style={{ background: mFilter === c ? "var(--grad)" : "var(--fill)", color: mFilter === c ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                    {labelFor(c)}
                  </Tap>
                ))}
              </div>
            );
          })()}
          <AnimatePresence mode="popLayout">
            {filtered.length === 0 && (
              <motion.div key="empty-filter" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}
                className="glass rounded-3xl p-6 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>
                {t("money.noItems")}
              </motion.div>
            )}
            {(showAll ? filtered : filtered.slice(0, PAGE)).map((it) => {
              const income = it.amount >= 0;
              const details = [
                dayjs(it.date).format("ddd, MMM D"),
                it.category ? t(`${it.kind === "income" ? "money.inc" : "money.cat"}.${it.category}`) : "",
                it.meta || "",
              ].filter(Boolean).join(" · ");
              return (
                <motion.div key={it.id} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={spring}>
                  <Tap haptic="light" onClick={() => (it.kind === "shift" ? onEditShift(it.srcId) : onEditExpense(it.srcId))}
                    className="w-full text-left glass rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: income ? "rgba(74,222,128,0.14)" : "rgba(255,107,107,0.14)" }}>
                      {it.kind === "shift" ? <Briefcase size={16} color="#4ade80" /> : it.kind === "income" ? <Coins size={16} color="#4ade80" /> : <Receipt size={16} color="#ff6b6b" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-semibold truncate">{it.title}</div>
                      <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>{details}</div>
                    </div>
                    <div className="text-[14px] font-bold tabular-nums" style={{ color: income ? "#4ade80" : "#ff6b6b" }}>{income ? "+" : "−"}${Math.round(Math.abs(it.amount))}</div>
                  </Tap>
                </motion.div>
              );
            })}
          </AnimatePresence>
          {filtered.length > PAGE && (
            <Tap haptic="light" onClick={() => setShowAll((s) => !s)} className="w-full py-2.5 rounded-2xl text-[12.5px] font-semibold text-center glass" style={{ color: "var(--accent-soft)" }}>
              {showAll ? t("money.showLess") : t("money.showMore", { n: filtered.length - PAGE })}
            </Tap>
          )}
        </div>
      )}

      {/* money goals */}
      <div className="pt-1">
        {moneyGoals.length === 0 ? (
          <>
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("goal.moneyGoals")}</span>
            </div>
            <Tap haptic="light" onClick={onAddGoal} className="w-full glass rounded-3xl p-5 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("goal.emptyMoney")}</Tap>
          </>
        ) : (
          <GoalCarousel
            goals={moneyGoals}
            title={t("goal.moneyGoals")}
            onEdit={onEditGoal}
            headerAction={
              <Tap haptic="light" onClick={onAddGoal} className="flex items-center gap-1 px-2.5 h-7 rounded-full glass text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>
                <Target size={12} /> {t("goal.add")}
              </Tap>
            }
          />
        )}
      </div>

      <MoneyGraph open={graphOpen} onClose={() => setGraphOpen(false)} />
    </div>
  );
}
