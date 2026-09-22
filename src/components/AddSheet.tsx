import { CalendarPlus, Receipt, Target } from "lucide-react";
import { Sheet, Tap } from "./ui";
import { useT } from "../lib/useT";

/** The "+" menu — choose what to create. Only the provided actions are shown. */
export default function AddSheet({
  open,
  onClose,
  onNewEvent,
  onNewExpense,
  onNewGoal,
}: {
  open: boolean;
  onClose: () => void;
  onNewEvent?: () => void;
  onNewExpense?: () => void;
  onNewGoal?: () => void;
}) {
  const t = useT();
  const rows: { icon: typeof Target; label: string; sub: string; onClick: () => void; color: string }[] = [];
  if (onNewEvent) rows.push({ icon: CalendarPlus, label: t("add.event"), sub: t("add.eventSub"), onClick: onNewEvent, color: "var(--accent-soft)" });
  if (onNewExpense) rows.push({ icon: Receipt, label: t("add.expense"), sub: t("add.expenseSub"), onClick: onNewExpense, color: "#ff6b6b" });
  if (onNewGoal) rows.push({ icon: Target, label: t("add.goal"), sub: t("add.goalSub"), onClick: onNewGoal, color: "#ff6b9d" });

  return (
    <Sheet open={open} onClose={onClose} title={t("add.title")}>
      <div className="space-y-2.5 pb-2">
        {rows.map((r, i) => (
          <Tap key={i} haptic="light" onClick={() => { onClose(); r.onClick(); }} className="w-full flex items-center gap-3.5 rounded-2xl p-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${r.color} 16%, transparent)` }}>
              <r.icon size={21} color={r.color} />
            </div>
            <div className="text-left">
              <div className="text-[15px] font-semibold">{r.label}</div>
              <div className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>{r.sub}</div>
            </div>
          </Tap>
        ))}
      </div>
    </Sheet>
  );
}
