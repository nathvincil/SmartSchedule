import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { ArrowRight, BriefcaseBusiness, Check, GraduationCap, ListChecks, RotateCcw, Target, WalletCards } from "lucide-react";
import type { AppChangeSet, PlannerAppDomain } from "../lib/types";
import { appDomainLabel, appPreviewPairs, appPreviewValue } from "../lib/appPreview";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { spring, Tap } from "./ui";

export default function AppDataPreview({ changeSet, onRewind }: { changeSet: AppChangeSet; onRewind?: () => void }) {
  const t = useT();
  const rewound = changeSet.undone;
  const pairs = useMemo(() => appPreviewPairs(changeSet), [changeSet]);
  const [view, setView] = useState<"before" | "after">("before");
  useEffect(() => {
    const timer = setTimeout(() => setView("after"), 450);
    return () => clearTimeout(timer);
  }, [changeSet.id]);
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className="glass rounded-2xl p-3.5 mt-2 overflow-hidden"
      style={{ borderColor: rewound ? "var(--card-border)" : "color-mix(in srgb, var(--accent) 35%, transparent)" }}>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold truncate" style={{ color: rewound ? "var(--text-dim)" : "var(--text)" }}>{rewound ? t("preview.rewound") : changeSet.label}</div>
          <div className="text-[10.5px]" style={{ color: "var(--text-dim)" }}>{pairs.length} item{pairs.length === 1 ? "" : "s"} changed</div>
        </div>
        {!rewound && <div className="flex gap-1 p-0.5 rounded-lg shrink-0" style={{ background: "var(--fill)" }}>
          {(["before", "after"] as const).map((next) => <Tap key={next} haptic="selection" onClick={() => setView(next)} className="px-2 py-1 rounded-md text-[11px] font-semibold" style={{ background: view === next ? "var(--grad)" : "transparent", color: view === next ? "#fff" : "var(--text-dim)" }}>{t(`preview.${next}`)}</Tap>)}
        </div>}
      </div>
      <div className="space-y-2">
        {pairs.map((pair) => {
          const Icon = domainIcon(pair.domain);
          const state = pair.before === undefined ? "Added" : pair.after === undefined ? "Removed" : "Updated";
          return <div key={pair.key} className="rounded-xl overflow-hidden" style={{ background: "color-mix(in srgb, var(--fill) 82%, transparent)", border: "1px solid var(--card-border)" }}>
            <div className="flex items-center gap-2 px-2.5 py-2">
              <Icon size={15} color="var(--accent-soft)" />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold truncate">{pair.title}</div>
                <div className="text-[10.5px]" style={{ color: "var(--text-dim)" }}>{appDomainLabel(pair.domain)} · {state}</div>
              </div>
            </div>
            <div className="px-2.5 pb-2.5 space-y-1.5">
              {pair.fields.map((field) => <div key={field.path} className="rounded-lg px-2 py-1.5" style={{ background: "color-mix(in srgb, var(--bg-soft) 72%, transparent)" }}>
                <div className="text-[10px] font-semibold break-words" style={{ color: "var(--text-dim)" }}>{field.label}</div>
                <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-1.5 items-center text-[11.5px]">
                  <span className="break-words" style={{ color: "var(--text-dim)" }}>{appPreviewValue(field.path, field.before)}</span>
                  <ArrowRight size={12} style={{ color: "var(--text-dim)" }} />
                  <span className="break-words">{appPreviewValue(field.path, field.after)}</span>
                </div>
              </div>)}
            </div>
          </div>;
        })}
        {!pairs.length && changeSet.summaries.length > 0 && (
          <div className="rounded-xl p-2.5 space-y-1.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            {changeSet.summaries.map((summary, index) => (
              <div key={`${summary}_${index}`} className="text-[11.5px] break-words" style={{ color: "var(--text-dim)" }}>{summary}</div>
            ))}
          </div>
        )}
      </div>
      {!rewound && onRewind ? <Tap haptic="medium" onClick={() => { haptics.warning(); onRewind(); }} className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}><RotateCcw size={14} /> {t("preview.rewind")}</Tap>
        : rewound ? <div className="w-full mt-3 flex items-center justify-center gap-1.5 py-2.5 text-[12.5px] font-semibold" style={{ color: "#4ade80" }}><Check size={14} /> {t("preview.reverted")}</div> : null}
    </motion.div>
  );
}

function domainIcon(domain: PlannerAppDomain) {
  if (domain === "expense" || domain === "debt" || domain === "investmentProfile") return WalletCards;
  if (domain === "goal") return Target;
  if (domain === "course" || domain === "courseItem" || domain === "courseSource") return GraduationCap;
  if (domain === "workProfile") return BriefcaseBusiness;
  return ListChecks;
}
