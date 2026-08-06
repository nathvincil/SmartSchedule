import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { CalendarClock, CreditCard, Landmark, Users, Wallet, Plus, Trash2, CheckCircle2, AlertTriangle, TrendingDown, Clock3, Repeat2 } from "lucide-react";
import { useStore } from "../lib/store";
import { Sheet, PrimaryButton, Tap } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { defaultPaySchedule, normalizePaySchedule, upcomingPaydays, type Payday, type DebtSummary, type MoneyHealth } from "../lib/pay";
import type { Debt, DebtKind, PayFrequency, PaySchedule } from "../lib/types";

const FREQS: PayFrequency[] = ["weekly", "biweekly", "semimonthly", "monthly"];
const DEBT_KINDS: { kind: DebtKind; icon: typeof CreditCard }[] = [
  { kind: "credit_card", icon: CreditCard },
  { kind: "line_of_credit", icon: Landmark },
  { kind: "loan", icon: Wallet },
  { kind: "friend", icon: Users },
  { kind: "other", icon: Wallet },
];

const VERDICT_COLOR = { good: "#4ade80", tight: "#ffb454", behind: "#ff6b6b" } as const;

// ── Money health hero ─────────────────────────────────────────────────────────
export function MoneyHealthCard({ health }: { health: MoneyHealth }) {
  const t = useT();
  const c = VERDICT_COLOR[health.verdict];
  const Icon = health.verdict === "good" ? CheckCircle2 : health.verdict === "tight" ? AlertTriangle : TrendingDown;
  return (
    <div className="glass rounded-3xl p-5">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${c} 18%, transparent)` }}>
          <Icon size={22} color={c} />
        </div>
        <div className="min-w-0">
          <div className="text-[17px] font-bold" style={{ color: c }}>{t(`mh.${health.verdict}`)}</div>
          <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>
            {health.monthlyNet >= 0 ? t("mh.netPos", { n: Math.round(health.monthlyNet) }) : t("mh.netNeg", { n: Math.abs(Math.round(health.monthlyNet)) })}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 mt-4">
        <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="text-[15px] font-bold tabular-nums">${Math.round(health.dailyRoom)}</div>
          <div className="text-[10.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("mh.dailyRoom")}</div>
        </div>
        <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="text-[15px] font-bold tabular-nums" style={{ color: health.canAffordWeekOff ? "#4ade80" : "var(--text-dim)" }}>{health.canAffordWeekOff ? t("common.yes") : t("common.no")}</div>
          <div className="text-[10.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("mh.weekOff")}</div>
        </div>
      </div>
    </div>
  );
}

// ── Upcoming paydays ──────────────────────────────────────────────────────────
export function PaydaysCard({ paydays, schedule }: { paydays: Payday[]; schedule?: PaySchedule }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="glass rounded-3xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <CalendarClock size={16} color="var(--accent-soft)" />
          <div className="text-[14px] font-bold">{t("pay.title")}</div>
        </div>
        <Tap haptic="light" onClick={() => setOpen(true)} className="text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>
          {schedule?.enabled ? t("common.edit") : t("pay.setup")}
        </Tap>
      </div>
      {!schedule?.enabled ? (
        <p className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("pay.empty")}</p>
      ) : paydays.length === 0 ? (
        <p className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("pay.noShifts")}</p>
      ) : (
        <div className="space-y-2">
          {paydays.slice(0, 4).map((p, i) => (
            <div key={p.date} className="flex items-center gap-3 rounded-2xl p-3" style={{ background: i === 0 ? "color-mix(in srgb, var(--accent) 10%, var(--fill))" : "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-semibold">{dayjs(p.date).format("ddd, MMM D")}{i === 0 && <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ background: "var(--grad)", color: "#fff" }}>{t("pay.next")}</span>}</div>
                <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{dayjs(p.periodStart).format("MMM D")}–{dayjs(p.periodEnd).format("MMM D")} · {t("pay.shiftsN", { n: p.shifts })}</div>
              </div>
              <div className="text-[15px] font-bold tabular-nums" style={{ color: "#4ade80" }}>${Math.round(p.takeHome)}</div>
            </div>
          ))}
        </div>
      )}
      <PayScheduleSheet open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

export function PayScheduleSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const profile = useStore((s) => s.investmentProfile);
  const events = useStore((s) => s.events);
  const wage = useStore((s) => s.goals.wage);
  const setInvestmentProfile = useStore((s) => s.setInvestmentProfile);
  const [s, setS] = useState<PaySchedule>(() => normalizePaySchedule(profile.paySchedule || { ...defaultPaySchedule(), enabled: true }));
  useEffect(() => { if (open) setS(normalizePaySchedule(profile.paySchedule || { ...defaultPaySchedule(), enabled: true })); }, [open, profile.paySchedule]);

  const normalized = normalizePaySchedule({ ...s, enabled: true });
  const preview = upcomingPaydays(normalized, events, wage, { ...profile, paySchedule: normalized }, 4);
  const save = () => { setInvestmentProfile({ paySchedule: normalized }); haptics.success(); onClose(); };
  const setFrequency = (frequency: PayFrequency) => setS((p) => {
    const next = normalizePaySchedule({ ...p, frequency, enabled: true });
    if (frequency === "monthly") next.monthlyDay = dayjs(next.anchorDate).date();
    return next;
  });

  return (
    <Sheet open={open} onClose={onClose} title={t("pay.setupTitle")}>
      <div className="space-y-4 pb-2 min-w-0">
        <div className="rounded-2xl p-3 flex items-start gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <CalendarClock size={17} color="var(--accent-soft)" />
          </span>
          <div className="min-w-0">
            <div className="text-[13.5px] font-bold">{preview[0] ? dayjs(preview[0].date).format("ddd, MMM D") : t("pay.setup")}</div>
            <div className="text-[11.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>
              {preview[0]
                ? `${dayjs(preview[0].periodStart).format("MMM D")}–${dayjs(preview[0].periodEnd).format("MMM D")} · $${Math.round(preview[0].takeHome)}`
                : t("pay.empty")}
            </div>
          </div>
        </div>
        <div>
          <Label>{t("pay.frequency")}</Label>
          <div className="grid grid-cols-2 gap-2">
            {FREQS.map((f) => (
              <Tap key={f} haptic="selection" onClick={() => setFrequency(f)}
                className="min-w-0 py-2.5 px-2 rounded-xl text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                style={{ background: s.frequency === f ? "var(--grad)" : "var(--fill)", color: s.frequency === f ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                <Repeat2 size={13} />
                {t(`pay.freq.${f}`)}
              </Tap>
            ))}
          </div>
        </div>

        {(s.frequency === "weekly" || s.frequency === "biweekly") && (
          <label className="block">
            <Label>{t("pay.knownPayday")}</Label>
            <input type="date" value={s.anchorDate} onChange={(e) => setS((p) => normalizePaySchedule({ ...p, anchorDate: e.target.value, enabled: true }))} className="money-input" />
          </label>
        )}
        {s.frequency === "semimonthly" && (
          <div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block"><Label>{t("pay.day1")}</Label><input type="number" min={1} max={31} value={s.semiDays[0]} onChange={(e) => setS((p) => normalizePaySchedule({ ...p, semiDays: [clampDom(e.target.value), p.semiDays[1]], enabled: true }))} className="money-input" /></label>
              <label className="block"><Label>{t("pay.day2")}</Label><input type="number" min={1} max={31} value={s.semiDays[1]} onChange={(e) => setS((p) => normalizePaySchedule({ ...p, semiDays: [p.semiDays[0], clampDom(e.target.value)], enabled: true }))} className="money-input" /></label>
            </div>
            <div className="text-[11px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("pay.monthEndHint")}</div>
          </div>
        )}
        {s.frequency === "monthly" && (
          <label className="block"><Label>{t("pay.dayOfMonth")}</Label><input type="number" min={1} max={31} value={s.monthlyDay} onChange={(e) => setS((p) => normalizePaySchedule({ ...p, monthlyDay: clampDom(e.target.value), enabled: true }))} className="money-input" /></label>
        )}

        <label className="block">
          <Label>{t("pay.lag")}</Label>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <input type="number" min={0} max={62} value={s.lagDays} onChange={(e) => setS((p) => normalizePaySchedule({ ...p, lagDays: Math.max(0, Math.min(62, Number(e.target.value) || 0)), enabled: true }))} className="money-input" />
            <span className="rounded-xl px-3 flex items-center text-[12px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              <Clock3 size={13} className="mr-1" /> {t("pay.days")}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 mt-2">
            {[0, 7, 14].map((d) => (
              <Tap key={d} haptic="selection" onClick={() => setS((p) => normalizePaySchedule({ ...p, lagDays: d, enabled: true }))}
                className="py-1.5 rounded-xl text-[11px] font-semibold"
                style={{ background: s.lagDays === d ? "var(--grad)" : "var(--fill)", color: s.lagDays === d ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                {d === 0 ? t("pay.delay.same") : d === 7 ? t("pay.delay.oneWeek") : t("pay.delay.twoWeeks")}
              </Tap>
            ))}
          </div>
          <div className="text-[11px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("pay.lagHint")}</div>
        </label>

        <div>
          <Label>{t("pay.preview")}</Label>
          <div className="space-y-2">
            {preview.map((p, i) => (
              <div key={p.date} className="rounded-2xl p-3 flex items-center gap-3" style={{ background: i === 0 ? "color-mix(in srgb, var(--accent) 12%, var(--fill))" : "var(--fill)", border: "1px solid var(--card-border)" }}>
                <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}>
                  <CalendarClock size={16} color="var(--accent-soft)" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold truncate">{dayjs(p.date).format("ddd, MMM D")}{i === 0 && <span className="ml-2 text-[9.5px] font-bold px-1.5 py-0.5 rounded" style={{ background: "var(--grad)", color: "#fff" }}>{t("pay.next")}</span>}</div>
                  <div className="text-[11px] truncate" style={{ color: "var(--text-dim)" }}>{dayjs(p.periodStart).format("MMM D")}–{dayjs(p.periodEnd).format("MMM D")} · {t("pay.shiftsN", { n: p.shifts })}</div>
                </div>
                <div className="text-[13px] font-bold tabular-nums" style={{ color: "#4ade80" }}>${Math.round(p.takeHome)}</div>
              </div>
            ))}
          </div>
        </div>

        <PrimaryButton onClick={save}>{t("common.save")}</PrimaryButton>
        {profile.paySchedule?.enabled && (
          <Tap haptic="heavy" onClick={() => { setInvestmentProfile({ paySchedule: { ...s, enabled: false } }); haptics.warning(); onClose(); }}
            className="w-full py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ color: "#ff6b6b" }}>
            {t("pay.turnOff")}
          </Tap>
        )}
      </div>
      <MoneyInputStyles />
    </Sheet>
  );
}

// ── Debts ─────────────────────────────────────────────────────────────────────
export function DebtsCard({ debts, summary }: { debts: Debt[]; summary: DebtSummary }) {
  const t = useT();
  const deleteDebt = useStore((s) => s.deleteDebt);
  const [editing, setEditing] = useState<Debt | null>(null);
  const [adding, setAdding] = useState(false);
  const [pendingDeleteDebtId, setPendingDeleteDebtId] = useState<string | null>(null);

  return (
    <div className="glass rounded-3xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <CreditCard size={16} color="var(--accent-soft)" />
          <div className="text-[14px] font-bold">{t("debt.title")}</div>
        </div>
        <Tap haptic="light" onClick={() => setAdding(true)} className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-[12px] font-semibold text-white" style={{ background: "var(--grad)" }}>
          <Plus size={13} /> {t("debt.add")}
        </Tap>
      </div>

      {debts.length === 0 ? (
        <p className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("debt.empty")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 mb-3">
            <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="text-[16px] font-bold tabular-nums" style={{ color: "#ff6b6b" }}>${Math.round(summary.totalOwed).toLocaleString()}</div>
              <div className="text-[10.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("debt.owed")}</div>
            </div>
            <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="text-[16px] font-bold tabular-nums">{summary.payoffMonths != null ? t("debt.months", { n: summary.payoffMonths }) : "—"}</div>
              <div className="text-[10.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{summary.payoffMonths != null ? t("debt.payoff") : t("debt.raiseBudget")}</div>
            </div>
          </div>
          <div className="space-y-2">
            {debts.map((d) => {
              const Icon = (DEBT_KINDS.find((k) => k.kind === d.kind) || DEBT_KINDS[4]).icon;
              return (
                <div key={d.id} className="flex items-center gap-3 rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                  <Icon size={16} color="var(--accent-soft)" className="shrink-0" />
                  <Tap haptic="light" onClick={() => setEditing(d)} className="flex-1 min-w-0 text-left">
                    <div className="text-[13px] font-semibold truncate">{d.name}</div>
                    <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>
                      {t(`debt.kind.${d.kind}`)}{d.apr ? ` · ${d.apr}%` : ""}{d.monthlyBudget ? ` · $${Math.round(d.monthlyBudget)}/mo` : ""}
                    </div>
                  </Tap>
                  <div className="text-[13px] font-bold tabular-nums" style={{ color: "#ff6b6b" }}>${Math.round(d.balance).toLocaleString()}</div>
                  {pendingDeleteDebtId === d.id ? (
                    <div role="alert" className="flex items-center gap-1 shrink-0">
                      <Tap haptic="light" aria-label={`Cancel deleting ${d.name}`} onClick={() => setPendingDeleteDebtId(null)} className="px-2 py-1.5 rounded-lg text-[10.5px] font-semibold" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>Cancel</Tap>
                      <Tap haptic="heavy" aria-label={`Confirm delete ${d.name}`} onClick={() => { deleteDebt(d.id); setPendingDeleteDebtId(null); haptics.warning(); }} className="px-2 py-1.5 rounded-lg text-[10.5px] font-semibold" style={{ background: "rgba(255,107,107,0.14)", color: "#ff8f8f" }}>Delete</Tap>
                    </div>
                  ) : (
                    <Tap haptic="heavy" aria-label={`Delete ${d.name}`} onClick={() => { setPendingDeleteDebtId(d.id); haptics.warning(); }} className="p-1 shrink-0"><Trash2 size={14} color="#ff6b6b" /></Tap>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      <DebtSheet open={adding || !!editing} debt={editing} onClose={() => { setAdding(false); setEditing(null); }} />
    </div>
  );
}

function DebtSheet({ open, debt, onClose }: { open: boolean; debt: Debt | null; onClose: () => void }) {
  const t = useT();
  const addDebt = useStore((s) => s.addDebt);
  const updateDebt = useStore((s) => s.updateDebt);
  const [kind, setKind] = useState<DebtKind>("credit_card");
  const [name, setName] = useState("");
  const [balance, setBalance] = useState("");
  const [apr, setApr] = useState("");
  const [minPayment, setMinPayment] = useState("");
  const [monthlyBudget, setMonthlyBudget] = useState("");

  useEffect(() => {
    if (!open) return;
    setKind(debt?.kind || "credit_card");
    setName(debt?.name || "");
    setBalance(debt?.balance != null ? String(debt.balance) : "");
    setApr(debt?.apr != null ? String(debt.apr) : "");
    setMinPayment(debt?.minPayment != null ? String(debt.minPayment) : "");
    setMonthlyBudget(debt?.monthlyBudget != null ? String(debt.monthlyBudget) : "");
  }, [open, debt]);

  const num = (v: string, max = Number.POSITIVE_INFINITY) => {
    if (v.trim() === "") return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) return undefined;
    return Math.max(0, Math.min(max, n));
  };
  const balanceValue = num(balance);
  const canSave = balance.trim() !== "" && balanceValue != null;
  const save = () => {
    if (!canSave) return;
    const payload = { kind, name: name.trim() || t(`debt.kind.${kind}`), balance: balanceValue || 0, apr: num(apr, 100), minPayment: num(minPayment), monthlyBudget: num(monthlyBudget) };
    if (debt) updateDebt(debt.id, payload); else addDebt(payload);
    haptics.success();
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={debt ? t("debt.edit") : t("debt.addTitle")}>
      <div className="space-y-4 pb-2 min-w-0">
        <div>
          <Label>{t("debt.kindLabel")}</Label>
          <div className="grid grid-cols-3 gap-2">
            {DEBT_KINDS.map(({ kind: k, icon: Icon }) => (
              <Tap key={k} haptic="selection" onClick={() => setKind(k)} className="py-2 rounded-xl text-[11.5px] font-semibold flex flex-col items-center gap-1"
                style={{ background: kind === k ? "var(--grad)" : "var(--fill)", color: kind === k ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}>
                <Icon size={15} /> {t(`debt.kind.${k}`)}
              </Tap>
            ))}
          </div>
        </div>
        <label className="block"><Label>{t("debt.name")}</Label><input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("debt.namePh")} className="money-input" /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><Label>{t("debt.balance")}</Label><input type="number" inputMode="decimal" min={0} value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="0" className="money-input" /></label>
          <label className="block"><Label>{t("debt.apr")}</Label><input type="number" inputMode="decimal" min={0} max={100} value={apr} onChange={(e) => setApr(e.target.value)} placeholder="0" className="money-input" /></label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><Label>{t("debt.min")}</Label><input type="number" inputMode="decimal" min={0} value={minPayment} onChange={(e) => setMinPayment(e.target.value)} placeholder="0" className="money-input" /></label>
          <label className="block"><Label>{t("debt.budget")}</Label><input type="number" inputMode="decimal" min={0} value={monthlyBudget} onChange={(e) => setMonthlyBudget(e.target.value)} placeholder="0" className="money-input" /></label>
        </div>
        <PrimaryButton disabled={!canSave} onClick={save}>{debt ? t("common.save") : t("debt.add")}</PrimaryButton>
      </div>
      <MoneyInputStyles />
    </Sheet>
  );
}

function clampDom(v: string) { return Math.max(1, Math.min(31, Number(v) || 1)); }

function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-[11px] font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{children}</div>;
}

function MoneyInputStyles() {
  return (
    <style>{`.money-input{width:100%;max-width:100%;min-width:0;box-sizing:border-box;background:var(--fill);border:1px solid var(--card-border);border-radius:14px;padding:12px 14px;color:var(--text);font-size:15px;outline:none;}
    .money-input:focus{border-color:var(--accent);}.money-input::placeholder{color:var(--text-dim);opacity:.7;}`}</style>
  );
}
