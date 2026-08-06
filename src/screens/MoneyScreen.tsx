import { useMemo, useState } from "react";
import dayjs from "dayjs";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Banknote, BriefcaseBusiness, CalendarClock, Check, ChevronDown, LineChart, Plus, ReceiptText, Settings2, Target, Trash2, WalletCards, type LucideIcon } from "lucide-react";
import { useStore } from "../lib/store";
import type { Expense, Goal, SchedEvent, WorkProfile } from "../lib/types";
import { PAY_REGION_CUTS, payImportLabelCounts, projectWealth, resolvePayRegion } from "../lib/finance";
import { currentPeriodMoney, periodMoney } from "../lib/money";
import { upcomingPaydays } from "../lib/pay";
import { CATEGORY_META } from "../lib/theme";
import { TIERS } from "../lib/tiers";
import { PrimaryButton, Tap, spring } from "../components/ui";
import MoneyCalendar from "../components/MoneyCalendar";
import ExpenseSheet from "../components/ExpenseSheet";
import EventEditor from "../components/EventEditor";
import GoalEditor from "../components/GoalEditor";
import { PaydaysCard } from "../components/MoneyExtras";
import Paywall from "../components/Paywall";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { trackAnalyticsEvent } from "../lib/analytics";

export default function MoneyScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const expenses = useStore((s) => s.expenses);
  const goals = useStore((s) => s.goals);
  const investmentProfile = useStore((s) => s.investmentProfile);
  const tier = useStore((s) => s.tier);
  const updateEvent = useStore((s) => s.updateEvent);
  const deleteEvent = useStore((s) => s.deleteEvent);
  const addExpense = useStore((s) => s.addExpense);
  const updateExpense = useStore((s) => s.updateExpense);
  const deleteExpense = useStore((s) => s.deleteExpense);
  const setGoals = useStore((s) => s.setGoals);
  const setInvestmentProfile = useStore((s) => s.setInvestmentProfile);

  const [editingEvent, setEditingEvent] = useState<SchedEvent | null>(null);
  const [expenseEditing, setExpenseEditing] = useState<Expense | null>(null);
  const [expenseFlow, setExpenseFlow] = useState<"income" | "expense">("expense");
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [goalEditing, setGoalEditing] = useState<Goal | null>(null);
  const [goalOpen, setGoalOpen] = useState(false);
  const [paywallOpen, setPaywallOpen] = useState(false);

  const headline = useMemo(
    () => currentPeriodMoney(events, expenses, goals.wage, investmentProfile, dayjs()).money,
    [events, expenses, goals.wage, investmentProfile]
  );
  const weekly = useMemo(
    () => periodMoney(events, expenses, goals.wage, investmentProfile, "weekly", dayjs()),
    [events, expenses, goals.wage, investmentProfile]
  );
  const projection = useMemo(
    () => projectWealth(weekly.gross, 0, investmentProfile),
    [weekly.gross, investmentProfile]
  );
  const locked = !TIERS[tier].limits.payForecast;
  const paydays = useMemo(
    () => investmentProfile.paySchedule?.enabled ? upcomingPaydays(investmentProfile.paySchedule, events, goals.wage, investmentProfile, 5) : [],
    [events, goals.wage, investmentProfile]
  );

  return (
    <div className="app-page app-page-wide space-y-5">
      <div className="flex items-start gap-3">
        <Tap haptic="light" onClick={onBack} aria-label={t("workspace.backToWorkspace")} className="w-10 h-10 rounded-full glass flex items-center justify-center shrink-0">
          <ArrowLeft size={18} />
        </Tap>
        <div className="flex-1 min-w-0">
          <h1 className="text-[26px] font-bold tracking-tight">{t("money.title")}</h1>
          <p className="text-[13px] mt-1 max-w-[34rem]" style={{ color: "var(--text-dim)" }}>
            Pay, expenses, goals, and investing in one place.
          </p>
        </div>
        <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
          <WalletCards size={21} color="#fff" />
        </div>
      </div>

      <div data-tour="tour-money-metrics" className="grid grid-cols-3 gap-2">
        <MoneyMetric label={t("money.income")} value={headline.takeHome} color="#4ade80" />
        <MoneyMetric label={t("money.expenses")} value={headline.expenses} color="#ff6b6b" />
        <MoneyMetric label={t("money.net")} value={headline.net} color={headline.net >= 0 ? "var(--accent-soft)" : "#ff6b6b"} />
      </div>

      <div data-tour="tour-money-paydays">
        <Section id="paydays" title={t("pay.setupTitle")} icon={CalendarClock}>
          <PaydaysCard paydays={paydays} schedule={investmentProfile.paySchedule} />
        </Section>
      </div>

      <MoneyCalendar
        locked={locked}
        onUpgrade={() => { haptics.warning(); setPaywallOpen(true); }}
        onEditShift={(id) => {
          const event = events.find((x) => x.id === id);
          if (event) setEditingEvent(event);
        }}
        onEditExpense={(id) => {
          const expense = expenses.find((x) => x.id === id);
          if (!expense) return;
          setExpenseEditing(expense);
          setExpenseFlow(expense.flow || "expense");
          setExpenseOpen(true);
        }}
        onAddExpense={() => {
          setExpenseEditing(null);
          setExpenseFlow("expense");
          setExpenseOpen(true);
        }}
        onAddIncome={() => {
          setExpenseEditing(null);
          setExpenseFlow("income");
          setExpenseOpen(true);
        }}
        onEditGoal={(goal) => {
          setGoalEditing(goal);
          setGoalOpen(true);
        }}
        onAddGoal={() => {
          setGoalEditing(null);
          setGoalOpen(true);
        }}
      />

      <Section id="pay-setup" title="Pay setup" icon={Settings2}>
        <div className="glass rounded-3xl p-4 space-y-4">
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
            <NumberField label={t("onboard.wage")} value={goals.wage} prefix="$" step={0.5} onChange={(wage) => setGoals({ wage })} />
            <NumberField
              label={t("money.expectedCut")}
              value={investmentProfile.customPayCutPct ?? PAY_REGION_CUTS[resolvePayRegion(investmentProfile.payRegion)]}
              suffix="%"
              step={0.5}
              onChange={(customPayCutPct) => setInvestmentProfile({ customPayCutPct })}
            />
          </div>
          <div>
            <div className="text-[13px] font-medium mb-2">{t("money.payRegion")}</div>
            <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(108px, 1fr))" }}>
              {(["auto", "quebec", "canada", "us", "other"] as const).map((region) => {
                const active = (investmentProfile.payRegion || "auto") === region;
                return (
                  <Tap key={region} haptic="selection" onClick={() => setInvestmentProfile({ payRegion: region, customPayCutPct: undefined })}
                    className="py-2.5 rounded-xl text-[12px] font-semibold"
                    style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                    {t(`money.region.${region}`)}
                  </Tap>
                );
              })}
            </div>
          </div>
          <PayImportSources />
        </div>
      </Section>

      <Section id="investing" title="Investing" icon={LineChart}>
        <div className="glass rounded-3xl p-4 space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <CompactStat label={t("invest.weekly")} value={`$${Math.round(projection.weeklyContribution)}`} />
            <CompactStat label={t("invest.gain")} value={`$${Math.round(projection.investmentGain)}`} />
            <CompactStat label={`${investmentProfile.years} yr`} value={`$${Math.round(projection.expectedWealth)}`} />
          </div>
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
            <NumberField label={t("invest.current")} value={investmentProfile.currentWealth} prefix="$" step={100} onChange={(currentWealth) => setInvestmentProfile({ currentWealth })} />
            <NumberField label={t("invest.payPct")} value={investmentProfile.investPayPct} suffix="%" step={1} onChange={(investPayPct) => setInvestmentProfile({ investPayPct })} />
            <NumberField label={t("invest.commissionPct")} value={investmentProfile.investCommissionPct} suffix="%" step={1} onChange={(investCommissionPct) => setInvestmentProfile({ investCommissionPct })} />
            <NumberField label={t("invest.return")} value={investmentProfile.annualReturnPct} suffix="%" step={0.5} onChange={(annualReturnPct) => setInvestmentProfile({ annualReturnPct })} />
            <NumberField label={t("invest.years")} value={investmentProfile.years} suffix="yr" step={1} onChange={(years) => setInvestmentProfile({ years })} />
          </div>
          <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{t("invest.disclaimer")}</p>
        </div>
      </Section>

      <div data-tour="tour-money-quick-actions" className="grid gap-3 pb-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        <QuickAction icon={Banknote} label={t("money.income")} onClick={() => { setExpenseEditing(null); setExpenseFlow("income"); setExpenseOpen(true); }} />
        <QuickAction icon={ReceiptText} label={t("money.expense")} onClick={() => { setExpenseEditing(null); setExpenseFlow("expense"); setExpenseOpen(true); }} />
        <QuickAction icon={Target} label={t("goal.add")} onClick={() => { setGoalEditing(null); setGoalOpen(true); }} />
      </div>

      <EventEditor
        open={!!editingEvent}
        onClose={() => setEditingEvent(null)}
        initial={editingEvent}
        onSave={(event) => editingEvent && updateEvent(editingEvent.id, event)}
        onDelete={() => {
          if (!editingEvent) return;
          deleteEvent(editingEvent.id);
          setEditingEvent(null);
          haptics.warning();
        }}
      />
      <ExpenseSheet
        open={expenseOpen}
        onClose={() => { setExpenseOpen(false); setExpenseEditing(null); }}
        initial={expenseEditing}
        initialFlow={expenseFlow}
        onSave={(expense) => {
          if (expenseEditing) updateExpense(expenseEditing.id, expense);
          else addExpense(expense);
          haptics.success();
        }}
        onDelete={expenseEditing ? () => { deleteExpense(expenseEditing.id); haptics.warning(); } : undefined}
      />
      <GoalEditor open={goalOpen} onClose={() => { setGoalOpen(false); setGoalEditing(null); }} initial={goalEditing} />
      <Paywall open={paywallOpen} onClose={() => setPaywallOpen(false)} highlight="plus" source="money" context="moneyForecast" />
    </div>
  );
}

function PayImportSources() {
  const t = useT();
  const events = useStore((s) => s.events);
  const goals = useStore((s) => s.goals);
  const profile = useStore((s) => s.investmentProfile);
  const setInvestmentProfile = useStore((s) => s.setInvestmentProfile);
  const updateEvent = useStore((s) => s.updateEvent);
  const sources = payImportLabelCounts(events);
  const selected = new Set(profile.payImportLabels || []);
  const jobs = profile.workProfiles || [];
  const jobColors = ["#5b8cff", "#34d399", "#f59e0b", "#ff6b9d", "#18e0c8", "#a78bfa"];
  const [pendingDeleteJobId, setPendingDeleteJobId] = useState<string | null>(null);

  const toggle = (label: string) => {
    const next = new Set(selected);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    setInvestmentProfile({ payImportLabels: [...next] });
    trackAnalyticsEvent({ name: "money_pay_source_toggled", category: "feature", feature: "money", screen: "money", target: next.has(label) ? "enabled" : "disabled" });
    haptics.selection();
  };

  const saveJobs = (next: WorkProfile[]) => setInvestmentProfile({ workProfiles: next });
  const addJob = () => {
    const job: WorkProfile = {
      id: Math.random().toString(36).slice(2, 10),
      name: `Job ${jobs.length + 1}`,
      color: jobColors[jobs.length % jobColors.length],
      wage: goals.wage || 15,
      sourceLabels: [],
      active: true,
    };
    saveJobs([...jobs, job]);
    trackAnalyticsEvent({ name: "money_work_profile_saved", category: "feature", feature: "money", screen: "money", target: "create", meta: { jobCount: jobs.length + 1 } });
    haptics.success();
  };
  const updateJob = (id: string, patch: Partial<WorkProfile>) => {
    saveJobs(jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)));
  };
  const deleteJob = (id: string) => {
    saveJobs(jobs.filter((job) => job.id !== id));
    for (const event of events.filter((e) => e.workProfileId === id)) updateEvent(event.id, { workProfileId: undefined });
    trackAnalyticsEvent({ name: "money_work_profile_deleted", category: "feature", feature: "money", screen: "money", meta: { jobCount: Math.max(0, jobs.length - 1) } });
    haptics.warning();
    setPendingDeleteJobId(null);
  };
  const assignSourceToJob = (label: string, jobId: string) => {
    const next = jobs.map((job) => {
      const labels = (job.sourceLabels || []).filter((x) => x !== label);
      return job.id === jobId && jobId ? { ...job, sourceLabels: [...labels, label] } : { ...job, sourceLabels: labels };
    });
    saveJobs(next);
    trackAnalyticsEvent({ name: "money_work_profile_saved", category: "feature", feature: "money", screen: "money", target: "assign_source", meta: { jobCount: jobs.length } });
    haptics.selection();
  };
  const jobLabels = new Set(jobs.flatMap((job) => job.sourceLabels || []));

  return (
    <div className="space-y-4">
      <div data-tour="tour-money-jobs">
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="min-w-0">
            <div className="text-[13px] font-medium">Jobs & work schedules</div>
            <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>Add multiple jobs, wages, and imported shift sources.</div>
          </div>
          <Tap haptic="light" onClick={addJob} className="shrink-0 inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] font-bold" style={{ background: "var(--grad)", color: "#fff" }}>
            <Plus size={13} /> Job
          </Tap>
        </div>
        {jobs.length === 0 ? (
          <div className="rounded-2xl p-3 text-[12px] flex items-start gap-2" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
            <BriefcaseBusiness size={15} className="shrink-0 mt-0.5" />
            <span>Your default wage still works. Add jobs when shifts come from more than one place.</span>
          </div>
        ) : (
          <div className="space-y-2">
            {jobs.map((job) => (
              <div key={job.id} className="rounded-2xl p-3 space-y-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={job.color || "#5b8cff"}
                    onChange={(e) => updateJob(job.id, { color: e.target.value })}
                    aria-label={`${job.name} color`}
                    className="w-8 h-8 rounded-xl overflow-hidden shrink-0"
                    style={{ background: "transparent", border: "1px solid var(--card-border)" }}
                  />
                  <input
                    value={job.name}
                    onChange={(e) => updateJob(job.id, { name: e.target.value })}
                    className="min-w-0 flex-1 rounded-xl px-3 py-2 text-[13px] font-semibold outline-none"
                    style={{ background: "var(--fill-2)", color: "var(--text)", border: "1px solid var(--card-border)" }}
                  />
                  <button
                    type="button"
                    aria-label={job.active === false ? "Activate job" : "Deactivate job"}
                    onClick={() => updateJob(job.id, { active: job.active === false })}
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                    style={{ background: job.active === false ? "var(--fill-2)" : "rgba(74,222,128,0.16)", color: job.active === false ? "var(--text-dim)" : "#4ade80", border: "1px solid var(--card-border)" }}
                  >
                    <Check size={14} strokeWidth={3} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${job.name}`}
                    onClick={() => { setPendingDeleteJobId(job.id); haptics.warning(); }}
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                    style={{ background: "rgba(255,107,107,0.1)", color: "#ff6b6b", border: "1px solid rgba(255,107,107,0.18)" }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {pendingDeleteJobId === job.id && (
                  <div role="alert" className="rounded-xl p-2.5 flex items-center gap-2" style={{ background: "rgba(255,107,107,0.08)", border: "1px solid rgba(255,107,107,0.22)" }}>
                    <span className="text-[11.5px] font-semibold flex-1">Delete this job? Linked shifts will keep their times but lose this job assignment.</span>
                    <Tap haptic="light" onClick={() => setPendingDeleteJobId(null)} className="px-2.5 py-2 rounded-lg text-[11px] font-semibold" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>Cancel</Tap>
                    <Tap haptic="heavy" onClick={() => deleteJob(job.id)} className="px-2.5 py-2 rounded-lg text-[11px] font-semibold" style={{ background: "rgba(255,107,107,0.16)", color: "#ff8f8f" }}>Delete job</Tap>
                  </div>
                )}
                <div className="grid gap-2" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}>
                  <NumberField label="Hourly wage" value={job.wage ?? goals.wage} prefix="$" step={0.5} onChange={(wage) => updateJob(job.id, { wage })} />
                  <div>
                    <div className="min-w-0 text-[13px] font-medium leading-snug mb-2">Sources</div>
                    <div className="rounded-xl px-3 py-2 min-h-[42px] text-[12px] flex flex-wrap gap-1.5" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
                      {(job.sourceLabels || []).length ? (job.sourceLabels || []).map((label) => (
                        <span key={label} className="rounded-md px-1.5 py-0.5 font-semibold" style={{ background: "var(--fill)", color: "var(--text)" }}>{label}</span>
                      )) : "None linked"}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
      <div className="text-[13px] font-medium mb-1">{t("money.paySources")}</div>
      <div className="text-[11.5px] mb-2" style={{ color: "var(--text-dim)" }}>{t("money.paySourcesHint")}</div>
      {sources.length === 0 ? (
        <div className="rounded-2xl p-3 text-[12px]" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
          {t("money.paySourcesEmpty")}
        </div>
      ) : (
        <div className="space-y-2">
          {sources.map((source) => {
            const assignedJob = jobs.find((job) => (job.sourceLabels || []).includes(source.label));
            const active = selected.has(source.label) || jobLabels.has(source.label) || (selected.size === 0 && source.category === "work");
            const meta = CATEGORY_META[source.category] || CATEGORY_META.other;
            return (
              <Tap key={source.label} haptic="selection" onClick={() => toggle(source.label)}
                className="w-full rounded-2xl p-3 flex items-center gap-3 text-left"
                style={{ background: active ? "color-mix(in srgb, #4ade80 14%, var(--fill))" : "var(--fill)", border: `1px solid ${active ? "#4ade8055" : "var(--card-border)"}` }}>
                <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: meta.glow }}>
                  <span>{meta.emoji}</span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold truncate">{source.label}</div>
                  <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t(`area.${source.category}`)} · {source.count} {t(source.count === 1 ? "cal.event" : "cal.events")}</div>
                </div>
                {jobs.length > 0 && (
                  <select
                    value={assignedJob?.id || ""}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => assignSourceToJob(source.label, e.target.value)}
                    className="max-w-[112px] rounded-xl px-2 py-2 text-[11px] font-semibold outline-none"
                    style={{ background: "var(--fill-2)", color: "var(--text)", border: "1px solid var(--card-border)" }}
                    aria-label={`Assign ${source.label} to job`}
                  >
                    <option value="">No job</option>
                    {jobs.map((job) => <option key={job.id} value={job.id}>{job.name}</option>)}
                  </select>
                )}
                <div className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: active ? "#4ade80" : "var(--fill-2)" }}>
                  {active && <Check size={13} color="#06120b" strokeWidth={3} />}
                </div>
              </Tap>
            );
          })}
        </div>
      )}
      </div>
    </div>
  );
}

function NumberField({
  label,
  value,
  prefix = "",
  suffix = "",
  step,
  onChange,
}: {
  label: string;
  value: number;
  prefix?: string;
  suffix?: string;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-2 min-w-0">
      <span className="min-w-0 text-[13px] font-medium leading-snug">{label}</span>
      <div className="relative w-full">
        {prefix && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[12px]" style={{ color: "var(--text-dim)" }}>{prefix}</span>}
        <input
          type="number"
          min="0"
          step={step}
          value={value}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value)))}
          className={`w-full rounded-xl py-2.5 text-[13px] font-semibold tabular-nums outline-none ${prefix ? "pl-7" : "pl-3"} ${suffix ? "pr-8" : "pr-3"}`}
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
        />
        {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px]" style={{ color: "var(--text-dim)" }}>{suffix}</span>}
      </div>
    </label>
  );
}

function MoneyMetric({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="glass rounded-2xl p-3 min-w-0">
      <div className="text-[18px] font-bold tabular-nums truncate" style={{ color }}>${Math.round(value)}</div>
      <div className="text-[10.5px] uppercase tracking-wide font-semibold truncate" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

function CompactStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl p-3 min-w-0" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="text-[14px] font-bold truncate">{value}</div>
      <div className="text-[10.5px] uppercase tracking-wide font-semibold truncate" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

/** Section title doubles as a minimize toggle, same pattern as Settings — collapse
 *  state is per-section and persists across sessions. */
function Section({ id, title, icon: Icon, children }: { id: string; title: string; icon: LucideIcon; children: React.ReactNode }) {
  const collapsed = useStore((s) => s.collapsedMoneyCategories.includes(id));
  const toggleMoneyCategory = useStore((s) => s.toggleMoneyCategory);
  const expanded = !collapsed;
  return (
    <section>
      <Tap
        haptic="selection"
        onClick={() => toggleMoneyCategory(id)}
        ariaLabel={expanded ? `${title} — collapse` : `${title} — expand`}
        ariaExpanded={expanded}
        ariaControls={`money-section-content-${id}`}
        className="w-full flex items-center justify-between gap-2 mb-2 px-1"
      >
        <span className="text-[12px] uppercase tracking-wide font-semibold flex items-center gap-1.5" style={{ color: "var(--text-dim)" }}>
          <Icon size={13} /> {title}
        </span>
        <motion.span animate={{ rotate: expanded ? 0 : -90 }} transition={spring} style={{ color: "var(--text-dim)" }}>
          <ChevronDown size={14} />
        </motion.span>
      </Tap>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id={`money-section-content-${id}`}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function QuickAction({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <Tap haptic="light" onClick={onClick} className="glass rounded-2xl p-3 flex items-center gap-3 text-left">
      <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
        <Icon size={17} color="var(--accent-soft)" />
      </div>
      <span className="text-[13px] font-semibold truncate">{label}</span>
    </Tap>
  );
}
