import { useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Goal } from "../lib/types";
import GoalCard from "./GoalCard";
import { Sheet, Tap } from "./ui";
import { useT } from "../lib/useT";

/** Horizontally swipeable goals with a "View all" list when there's more than one. */
export default function GoalCarousel({
  goals,
  onEdit,
  title,
  icon,
  headerAction,
}: {
  goals: Goal[];
  onEdit: (g: Goal) => void;
  title: string;
  icon?: React.ReactNode;
  headerAction?: React.ReactNode;
}) {
  const t = useT();
  const [idx, setIdx] = useState(0);
  const [allOpen, setAllOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  if (goals.length === 0) return null;

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const per = el.scrollWidth / goals.length;
    setIdx(Math.round(el.scrollLeft / per));
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2 px-1">
        <div className="flex items-center gap-2">
          {icon}
          <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{title}</span>
        </div>
        <div className="flex items-center gap-2.5">
          {goals.length > 1 && (
            <Tap haptic="light" onClick={() => setAllOpen(true)} className="flex items-center gap-0.5 text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>
              {t("goal.viewAll")} <ChevronRight size={14} />
            </Tap>
          )}
          {headerAction}
        </div>
      </div>

      {goals.length === 1 ? (
        <GoalCard goal={goals[0]} onEdit={() => onEdit(goals[0])} />
      ) : (
        <>
          <div ref={ref} onScroll={onScroll} className="flex gap-3 overflow-x-auto no-scrollbar -mx-5 px-5 snap-x snap-mandatory" style={{ scrollPaddingLeft: 20 }}>
            {goals.map((g) => (
              <div key={g.id} className="snap-start shrink-0" style={{ width: "86%" }}>
                <GoalCard goal={g} onEdit={() => onEdit(g)} />
              </div>
            ))}
          </div>
          <div className="flex justify-center gap-1.5 mt-2.5">
            {goals.map((_, i) => (
              <div key={i} className="rounded-full transition-all" style={{ width: i === idx ? 16 : 6, height: 6, background: i === idx ? "var(--accent)" : "var(--fill-2)" }} />
            ))}
          </div>
        </>
      )}

      <Sheet open={allOpen} onClose={() => setAllOpen(false)} title={title}>
        <div className="space-y-3 pb-2">
          {goals.map((g) => (
            <GoalCard key={g.id} goal={g} onEdit={() => { setAllOpen(false); onEdit(g); }} />
          ))}
        </div>
      </Sheet>
    </div>
  );
}
