import { useState } from "react";
import { Target } from "lucide-react";
import { useStore } from "../lib/store";
import type { Goal, GoalKind } from "../lib/types";
import GoalCarousel from "./GoalCarousel";
import GoalEditor from "./GoalEditor";
import { useT } from "../lib/useT";

/** A swipeable section of goals (optionally filtered by kind) with inline editing. */
export default function GoalsSection({ filter, title }: { filter?: GoalKind; title?: string }) {
  const t = useT();
  const userGoals = useStore((s) => s.userGoals);
  const goals = filter ? userGoals.filter((g) => g.kind === filter) : userGoals;
  const [editing, setEditing] = useState<Goal | null>(null);
  const [open, setOpen] = useState(false);

  if (goals.length === 0) return null;

  return (
    <div>
      <GoalCarousel
        goals={goals}
        title={title || t("goal.goals")}
        icon={<Target size={15} color="var(--accent-soft)" />}
        onEdit={(g) => { setEditing(g); setOpen(true); }}
      />
      <GoalEditor open={open} onClose={() => { setOpen(false); setEditing(null); }} initial={editing} />
    </div>
  );
}
