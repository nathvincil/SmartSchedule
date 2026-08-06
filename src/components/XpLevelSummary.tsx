import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { fetchXpSummary, XP_TOTAL_CHANGED_EVENT } from "../lib/leaderboard";
import { levelForXp } from "../lib/xp";
import { useT } from "../lib/useT";
import { Spinner } from "./ui";

function formatXp(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(value);
}

export default function XpLevelSummary({ className = "" }: { className?: string }) {
  const t = useT();
  const [totalXp, setTotalXp] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const progress = levelForXp(totalXp ?? 0);
  const remainingXp = Math.max(0, progress.xpForNextLevel - progress.xpIntoLevel);
  const progressPercent = Math.max(0, Math.min(100, (progress.xpIntoLevel / progress.xpForNextLevel) * 100));

  useEffect(() => {
    let alive = true;
    const load = () => {
      setLoading(true);
      void fetchXpSummary()
        .then((summary) => { if (alive) setTotalXp(summary.totalXp); })
        .catch(() => {})
        .finally(() => { if (alive) setLoading(false); });
    };
    load();
    window.addEventListener(XP_TOTAL_CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(XP_TOTAL_CHANGED_EVENT, load);
    };
  }, []);

  return (
    <div
      className={`rounded-2xl p-3 ${className}`.trim()}
      style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}
      data-xp-summary="allTime"
      data-tour="tour-xp-level-summary"
    >
      <div className="flex items-center gap-2">
        <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 18%, transparent)" }}>
          <Sparkles size={15} color="var(--accent-soft)" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[13px] font-black">{t("workspace.xp.level", { level: progress.level })}</div>
            <div className="flex items-center gap-1.5 text-[12px] font-bold tabular-nums">
              {loading && <Spinner size={12} />}
              <span>{totalXp == null ? "—" : formatXp(totalXp)} {t("workspace.xp")}</span>
            </div>
          </div>
          <div
            className="h-1.5 rounded-full mt-2 overflow-hidden"
            style={{ background: "var(--fill-2)" }}
            role="progressbar"
            aria-label={t("workspace.xp.progress", { current: formatXp(progress.xpIntoLevel), required: formatXp(progress.xpForNextLevel) })}
            aria-valuemin={0}
            aria-valuemax={progress.xpForNextLevel}
            aria-valuenow={progress.xpIntoLevel}
          >
            <div className="h-full rounded-full" style={{ width: `${progressPercent}%`, background: "var(--grad)" }} />
          </div>
          <div className="text-[10px] font-semibold mt-1.5" style={{ color: "var(--text-dim)" }}>
            {t("workspace.xp.toNext", { xp: formatXp(remainingXp) })}
          </div>
        </div>
      </div>
    </div>
  );
}
