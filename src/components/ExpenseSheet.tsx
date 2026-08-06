import { useEffect, useState, type ReactNode } from "react";
import { Trash2, Plus, Minus, ChevronDown, Check } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Sheet, PrimaryButton, Tap } from "./ui";
import type { Expense, ExpenseCategory, IncomeCategory } from "../lib/types";
import { todayISO } from "../lib/date";
import { useT } from "../lib/useT";
import { trackAnalyticsEvent } from "../lib/analytics";

const EXPENSE_CATS: ExpenseCategory[] = ["food", "groceries", "coffee", "transport", "housing", "bills", "subscription", "shopping", "entertainment", "health", "school", "fun", "other"];
const INCOME_CATS: IncomeCategory[] = ["wage", "tips", "bonus", "commission", "refund", "sale", "gift", "other"];
const CAT_EMOJI: Record<string, string> = {
  // expenses
  food: "🍔", groceries: "🛒", coffee: "☕", transport: "🚌", housing: "🏠", bills: "💡", subscription: "🔁", shopping: "🛍️", entertainment: "🎬", health: "🏥", school: "🎓", fun: "🎉",
  // income
  wage: "💼", tips: "🪙", bonus: "🏆", commission: "🎯", refund: "↩️", sale: "🏷️", gift: "🎁",
  other: "•",
};
type Flow = "income" | "expense";
const DEFAULT_CATEGORY: Record<Flow, ExpenseCategory | IncomeCategory> = { income: "wage", expense: "food" };

export default function ExpenseSheet({
  open,
  onClose,
  initial,
  initialFlow,
  onSave,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Expense | null;
  initialFlow?: Flow;
  onSave: (e: Omit<Expense, "id">) => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const [flow, setFlow] = useState<Flow>("expense");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<ExpenseCategory | IncomeCategory>("food");
  const [date, setDate] = useState(todayISO());
  const [recurring, setRecurring] = useState<Expense["recurring"]>("none");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    if (initial) {
      const nextFlow = initial.flow || "expense";
      setFlow(nextFlow); setTitle(initial.title); setAmount(String(initial.amount)); setCategory(validCategory(initial.category, nextFlow)); setDate(initial.date); setRecurring(initial.recurring || "none");
    } else {
      const nextFlow = initialFlow || "expense";
      setFlow(nextFlow); setTitle(""); setAmount(""); setCategory(DEFAULT_CATEGORY[nextFlow]); setDate(todayISO()); setRecurring("none");
    }
  }, [open, initial, initialFlow]);

  const income = flow === "income";
  const parsedAmount = Number(amount);
  const canSave = !!title.trim() && Number.isFinite(parsedAmount) && parsedAmount > 0;

  // keep the selected category valid for the current flow
  const setFlowAndCategory = (f: Flow) => {
    setFlow(f);
    setCategory((c) => {
      const valid = (f === "income" ? INCOME_CATS : EXPENSE_CATS) as string[];
      return valid.includes(c) ? c : (f === "income" ? "wage" : "food");
    });
  };

  const save = () => {
    if (!canSave) return;
    trackAnalyticsEvent({
      name: "money_entry_saved",
      category: "feature",
      feature: "money",
      screen: "money",
      target: initial ? "edit" : "create",
      meta: { flow, category: validCategory(category, flow), recurring },
    });
    onSave({ title: title.trim(), amount: parsedAmount, category: validCategory(category, flow), date, recurring, flow });
    onClose();
  };

  const accent = income ? "#4ade80" : "#ff6b6b";

  return (
    <Sheet open={open} onClose={onClose} title={initial ? t("money.editEntry") : t("money.addMoney")}>
      <div className="expense-sheet-form space-y-5 pb-2 min-w-0">
        {/* income / expense segmented toggle */}
        <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] p-1 rounded-2xl gap-1" style={{ background: "var(--fill)" }}>
          {(["income", "expense"] as const).map((f) => {
            const active = flow === f;
            const color = f === "income" ? "#4ade80" : "#ff6b6b";
            return (
              <Tap key={f} haptic="selection" onClick={() => setFlowAndCategory(f)}
                className="min-w-0 py-2.5 px-1.5 rounded-xl text-[13.5px] font-semibold flex items-center justify-center gap-1.5 leading-tight"
                style={{ background: active ? color : "transparent", color: active ? "#04210f" : "var(--text-dim)" }}>
                {f === "income" ? <Plus size={16} className="shrink-0" /> : <Minus size={16} className="shrink-0" />}
                <span className="truncate">{t(f === "income" ? "money.income" : "money.expense")}</span>
              </Tap>
            );
          })}
        </div>

        {/* hero amount */}
        <div className="flex items-center justify-center gap-1.5 pt-1">
          <span className="text-3xl font-bold leading-none" style={{ color: accent }}>{income ? "+$" : "−$"}</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0"
            className="text-5xl font-bold bg-transparent outline-none text-left min-w-0 tabular-nums"
            style={{ color: amount ? "var(--text)" : "var(--text-dim)", width: `${Math.min(8, amount.length || 1) + 0.5}ch` }} />
        </div>

        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t(income ? "money.incomeTitlePh" : "money.expenseTitlePh")} className="money-input min-w-0" />

        <div>
          <FieldLabel>{t("editor.date")}</FieldLabel>
          <input value={date} onChange={(e) => setDate(e.target.value)} type="date" className="money-input min-w-0" />
        </div>

        {/* category — dropdown */}
        <div>
          <FieldLabel>{t("editor.category")}</FieldLabel>
          <CategoryDropdown
            value={category}
            options={income ? INCOME_CATS : EXPENSE_CATS}
            emojiFor={(c) => CAT_EMOJI[c] || "•"}
            labelFor={(c) => t(income ? `money.inc.${c}` : `money.cat.${c}`)}
            onChange={(c) => setCategory(c as ExpenseCategory | IncomeCategory)}
          />
        </div>

        {/* repeats — segmented control */}
        <div>
          <FieldLabel>{t("editor.repeats")}</FieldLabel>
          <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] min-[430px]:grid-cols-[repeat(5,minmax(0,1fr))] p-1 rounded-2xl gap-1" style={{ background: "var(--fill)" }}>
            {(["none", "daily", "weekly", "biweekly", "monthly"] as const).map((r) => {
              const sel = recurring === r;
              return (
                <Tap key={r} haptic="selection" onClick={() => setRecurring(r)}
                  className="min-w-0 px-1 py-2 rounded-xl text-[11px] min-[390px]:text-[11.5px] font-semibold text-center leading-tight truncate"
                  style={{ background: sel ? "var(--grad)" : "transparent", color: sel ? "#fff" : "var(--text-dim)" }}>
                  {t(`money.rec.${r}`)}
                </Tap>
              );
            })}
          </div>
        </div>

        {/* save / delete */}
        {confirmDelete && initial && onDelete ? (
          <div className="rounded-2xl p-3 space-y-3" role="alert" style={{ background: "rgba(255,80,80,0.1)", border: "1px solid rgba(255,80,80,0.35)" }}>
            <p className="text-[13px] font-semibold" style={{ color: "#ff8f8f" }}>
              Delete “{initial.title}”? This cannot be undone.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Tap haptic="light" onClick={() => setConfirmDelete(false)} className="py-3 rounded-xl text-[13px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                {t("common.cancel")}
              </Tap>
              <Tap haptic="heavy" onClick={() => { trackAnalyticsEvent({ name: "money_entry_deleted", category: "feature", feature: "money", screen: "money", target: flow }); onDelete(); onClose(); }} className="py-3 rounded-xl text-[13px] font-semibold" style={{ background: "rgba(255,80,80,0.18)", color: "#ff8f8f" }}>
                Delete {income ? "income" : "expense"}
              </Tap>
            </div>
          </div>
        ) : (
          <div className="flex gap-3 pt-1 min-w-0">
            {onDelete && initial && (
              <Tap aria-label={`Delete ${initial.title}`} haptic="heavy" onClick={() => { setConfirmDelete(true); }} className="w-[52px] rounded-2xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,80,80,0.14)", border: "1px solid rgba(255,80,80,0.4)" }}>
                <Trash2 size={18} color="#ff6b6b" />
              </Tap>
            )}
            <div className="flex-1 min-w-0"><PrimaryButton disabled={!canSave} onClick={save}>{initial ? t("common.save") : income ? t("money.addIncome") : t("money.saveExpense")}</PrimaryButton></div>
          </div>
        )}
      </div>
      <style>{`.expense-sheet-form,.expense-sheet-form *{box-sizing:border-box;min-width:0}.money-input{width:100%;max-width:100%;min-width:0;background:var(--fill);border:1px solid var(--card-border);border-radius:14px;padding:12px 14px;color:var(--text);font-size:15px;outline:none}.money-input:focus{border-color:var(--accent)}.money-input::placeholder{color:var(--text-dim);opacity:.7}`}</style>
    </Sheet>
  );
}

function validCategory(category: ExpenseCategory | IncomeCategory, flow: Flow): ExpenseCategory | IncomeCategory {
  const valid = (flow === "income" ? INCOME_CATS : EXPENSE_CATS) as readonly string[];
  return valid.includes(category) ? category : DEFAULT_CATEGORY[flow];
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <div className="text-[11px] uppercase tracking-wide font-semibold mb-2 px-0.5" style={{ color: "var(--text-dim)" }}>{children}</div>;
}

/** A compact dropdown for picking a category (replaces the long chip list). */
function CategoryDropdown({ value, options, emojiFor, labelFor, onChange }: {
  value: string;
  options: readonly string[];
  emojiFor: (c: string) => string;
  labelFor: (c: string) => string;
  onChange: (c: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Tap haptic="selection" onClick={() => setOpen((o) => !o)} className="money-input flex items-center justify-between min-w-0">
        <span className="min-w-0 flex items-center gap-2 text-[15px]">
          <span className="shrink-0">{emojiFor(value)}</span>
          <span className="truncate" style={{ color: "var(--text)" }}>{labelFor(value)}</span>
        </span>
        <ChevronDown size={18} color="var(--text-dim)" className="shrink-0" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
      </Tap>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="panel" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
            <div className="mt-2 rounded-2xl p-1.5 max-h-[262px] overflow-y-auto no-scrollbar" style={{ background: "var(--fill-2)", border: "1px solid var(--card-border)" }}>
              {options.map((c) => {
                const sel = value === c;
                return (
                  <Tap key={c} haptic="selection" onClick={() => { onChange(c); setOpen(false); }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[14.5px]"
                    style={{ background: sel ? "color-mix(in srgb, var(--accent) 16%, transparent)" : "transparent", color: sel ? "var(--accent-soft)" : "var(--text)" }}>
                    <span>{emojiFor(c)}</span>
                    <span className="flex-1 text-left">{labelFor(c)}</span>
                    {sel && <Check size={16} color="var(--accent-soft)" />}
                  </Tap>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
