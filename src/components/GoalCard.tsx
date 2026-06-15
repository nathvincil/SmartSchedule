import { useState } from "react";
import { motion } from "motion/react";
import { Lightbulb, Plus } from "lucide-react";
import { useStore } from "../lib/store";
import { goalProgress } from "../lib/goals";
import { todayISO } from "../lib/date";
import type { Goal } from "../lib/types";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

export default function GoalCard({ goal, onEdit }: { goal: Goal; onEdit: () => void }) {
  const t = useT();
  const contribute = useStore((s) => s.contributeToGoal);
  const [adding, setAdding] = useState(false);
  const [amt, setAmt] = useState("");
  const p = goalProgress(goal, todayISO());
  const accent = goal.kind === "money" ? "var(--accent)" : "#ff6b9d";

  const doAdd = () => {
    const n = Number(amt);
    if (n > 0) { contribute(goal.id, n); haptics.success(); }
    setAmt(""); setAdding(false);
  };

  return (
    <motion.div layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className="glass rounded-3xl p-4">
      <Tap haptic="light" onClick={onEdit} className="w-full text-left">
        <div className="flex items-center gap-3 mb-2.5">
          <div className="w-11 h-11 rounded-2xl flex items-center justify-center text-2xl shrink-0" style={{ background: "var(--fill)" }}>{goal.emoji}</div>
          <div className="flex-1 min-w-0">
            <div className="text-[15px] font-bold truncate">{goal.title}</div>
            <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>
              {p.primary}{p.secondary ? ` · ${p.secondary}` : ""}
            </div>
          </div>
          <div className="text-[15px] font-bold tabular-nums" style={{ color: accent }}>{Math.round(p.pct * 100)}%</div>
        </div>
        <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--fill-2)" }}>
          <motion.div className="h-full rounded-full" style={{ background: goal.kind === "money" ? "var(--grad)" : "linear-gradient(90deg,#ff6b9d,#ffb454)" }}
            initial={{ width: 0 }} animate={{ width: `${Math.max(3, p.pct * 100)}%` }} transition={spring} />
        </div>
      </Tap>

      {p.suggestion && (
        <div className="flex items-start gap-2 mt-3 rounded-2xl p-2.5" style={{ background: "color-mix(in srgb, var(--accent) 9%, transparent)" }}>
          <Lightbulb size={13} color="var(--accent-soft)" className="shrink-0 mt-0.5" />
          <span className="text-[12px] leading-snug" style={{ color: "var(--text)" }}>{t(p.suggestion.key, p.suggestion.vars)}</span>
        </div>
      )}

      {goal.kind === "money" && (
        adding ? (
          <div className="flex gap-2 mt-3">
            <div className="relative flex-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[13px]" style={{ color: "var(--text-dim)" }}>$</span>
              <input value={amt} onChange={(e) => setAmt(e.target.value)} type="number" min="0" placeholder="50"
                onKeyDown={(e) => { if (e.key === "Enter") doAdd(); }}
                className="w-full rounded-xl py-2.5 pl-7 pr-3 text-[14px] font-semibold outline-none" style={{ background: "var(--fill)", border: "1px solid var(--accent)", color: "var(--text)" }} />
            </div>
            <Tap haptic="medium" onClick={doAdd} className="px-4 rounded-xl flex items-center text-[13px] font-bold text-white" style={{ background: "var(--grad)" }}>{t("goal.add")}</Tap>
          </div>
        ) : (
          <Tap haptic="light" onClick={() => setAdding(true)} className="w-full flex items-center justify-center gap-1.5 mt-3 py-2.5 rounded-xl text-[13px] font-semibold"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
            <Plus size={14} /> {t("goal.addSavings")}
          </Tap>
        )
      )}
    </motion.div>
  );
}
