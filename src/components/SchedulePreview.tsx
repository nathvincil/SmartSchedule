import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { RotateCcw, ArrowRight, Check } from "lucide-react";
import type { ChangeSet, SchedEvent } from "../lib/types";
import { CATEGORY_META } from "../lib/theme";
import { toMin } from "../lib/date";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

/**
 * Shows the before → after of a ChangeSet (single day or whole week) with a
 * little animation and a Rewind button to undo it.
 */
export default function SchedulePreview({ changeSet, onRewind }: { changeSet: ChangeSet; onRewind: () => void }) {
  const t = useT();
  const [view, setView] = useState<"before" | "after">("before");
  const rewound = changeSet.undone;

  useEffect(() => {
    const id = setTimeout(() => setView("after"), 450);
    return () => clearTimeout(id);
  }, [changeSet.id]);

  const dates = changeSet.affectedDates;
  const isWeek = dates.length > 1;

  // shared time window across all before/after events
  let minM = 7 * 60, maxM = 23 * 60;
  for (const d of dates) {
    for (const e of [...(changeSet.beforeByDate[d] || []), ...(changeSet.afterByDate[d] || [])]) {
      minM = Math.min(minM, toMin(e.start));
      maxM = Math.max(maxM, toMin(e.end));
    }
  }
  minM = Math.max(0, minM - 30);
  maxM = Math.min(24 * 60, maxM + 30);

  const colH = 132;

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className="glass rounded-2xl p-3.5 mt-2" style={{ borderColor: rewound ? "var(--card-border)" : "color-mix(in srgb, var(--accent) 35%, transparent)" }}>
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[12px] font-semibold truncate pr-2" style={{ color: rewound ? "var(--text-dim)" : "var(--text)" }}>
          {rewound ? t("preview.rewound") : changeSet.label}
        </span>
        {!rewound && (
          <div className="flex gap-1 p-0.5 rounded-lg shrink-0" style={{ background: "var(--fill)" }}>
            {(["before", "after"] as const).map((v) => (
              <Tap key={v} haptic="selection" onClick={() => setView(v)} className="px-2 py-1 rounded-md text-[11px] font-semibold"
                style={{ background: view === v ? "var(--grad)" : "transparent", color: view === v ? "#fff" : "var(--text-dim)" }}>
                {t(`preview.${v}`)}
              </Tap>
            ))}
          </div>
        )}
      </div>

      <div className={`flex gap-1.5 ${isWeek ? "" : "justify-center"}`}>
        {dates.map((d) => {
          const evs = (view === "before" ? changeSet.beforeByDate[d] : changeSet.afterByDate[d]) || [];
          return (
            <div key={d} className="flex-1" style={{ maxWidth: isWeek ? undefined : 220 }}>
              <div className="text-[9px] text-center mb-1 font-medium" style={{ color: "var(--text-dim)" }}>{dayjs(d).format(isWeek ? "dd" : "ddd D")}</div>
              <MiniDay events={evs} minM={minM} maxM={maxM} height={colH} />
            </div>
          );
        })}
      </div>

      {!rewound ? (
        <Tap haptic="medium" onClick={() => { haptics.warning(); onRewind(); }}
          className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
          <RotateCcw size={14} /> {t("preview.rewind")}
        </Tap>
      ) : (
        <div className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 text-[12.5px] font-semibold" style={{ color: "#4ade80" }}>
          <Check size={14} /> {t("preview.reverted")}
        </div>
      )}
    </motion.div>
  );
}

function MiniDay({ events, minM, maxM, height }: { events: SchedEvent[]; minM: number; maxM: number; height: number }) {
  const range = Math.max(1, maxM - minM);
  return (
    <div className="relative rounded-lg overflow-hidden" style={{ height, background: "var(--fill)" }}>
      <AnimatePresence>
        {events.map((e) => {
          const s = Math.max(minM, toMin(e.start));
          const en = Math.min(maxM, Math.max(toMin(e.end), s + 15));
          const top = ((s - minM) / range) * height;
          const h = Math.max(9, ((en - s) / range) * height);
          const m = CATEGORY_META[e.category] || CATEGORY_META.other;
          return (
            <motion.div key={e.id} layout
              initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.85 }} transition={spring}
              className="absolute rounded-md px-1 overflow-hidden flex items-center"
              style={{ top, height: h, left: 3, right: 3, background: m.color, boxShadow: `0 1px 6px ${m.glow}` }}>
              <span className="text-[8px] font-bold text-white truncate leading-none">{m.emoji}{h > 18 ? ` ${e.title}` : ""}</span>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export function ChangeSummary({ changeSet }: { changeSet: ChangeSet }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: "var(--text-dim)" }}>
      {changeSet.affectedDates.length} <ArrowRight size={10} />
    </span>
  );
}
