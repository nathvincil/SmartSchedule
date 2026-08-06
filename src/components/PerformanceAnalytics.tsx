import { useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import { motion } from "motion/react";
import { BarChart3, Lock, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { generatePerformanceInsights, isQuotaError } from "../lib/ai";
import { haptics } from "../lib/haptics";
import {
  buildPerformanceInsightsPayload,
  performanceAnalyticsForTier,
  performanceInsightsBlock,
  type GradeTrendPoint,
  type PerformanceGpaGroup,
  type PerformanceScope,
} from "../lib/performanceAnalytics";
import { useStore } from "../lib/store";
import { TIERS, type Tier } from "../lib/tiers";
import { useT } from "../lib/useT";
import { PrimaryButton, Spinner, Tap, spring } from "./ui";

export default function PerformanceAnalytics({
  onUnlock,
  onQuotaExceeded,
}: {
  onUnlock: () => void;
  onQuotaExceeded: (tier: Tier, quota: "planner" | "performanceInsights") => void;
}) {
  const tier = useStore((state) => state.tier);
  if (!TIERS[tier].limits.studyTools) return <LockedTeaser onUnlock={onUnlock} />;
  return <UnlockedPerformanceAnalytics tier={tier} onQuotaExceeded={onQuotaExceeded} />;
}

function UnlockedPerformanceAnalytics({ tier, onQuotaExceeded }: { tier: Tier; onQuotaExceeded: (tier: Tier, quota: "planner" | "performanceInsights") => void }) {
  const t = useT();
  const courses = useStore((state) => state.courses);
  const courseItems = useStore((state) => state.courseItems);
  const language = useStore((state) => state.language);
  const bumpAiAsks = useStore((state) => state.bumpAiAsks);
  const bumpPerformanceInsights = useStore((state) => state.bumpPerformanceInsights);
  const freshUsage = useStore((state) => state.freshUsage);
  const analytics = useMemo(() => performanceAnalyticsForTier(tier, courses, courseItems), [courseItems, courses, tier]);
  const [scope, setScope] = useState<PerformanceScope>("course");
  const [selectedKey, setSelectedKey] = useState("");
  const [insights, setInsights] = useState<string[]>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState("");

  const options = useMemo(() => {
    if (!analytics) return [];
    if (scope === "course") return analytics.courses.map((course) => ({ key: course.courseId, label: course.label }));
    const groups = scope === "semester" ? analytics.semesterGroups : analytics.yearGroups;
    return groups.map((group) => ({ key: group.key, label: group.label || t("workspace.performance.unspecifiedTerm") }));
  }, [analytics, scope, t]);

  useEffect(() => {
    if (!options.some((option) => option.key === selectedKey)) setSelectedKey(options[0]?.key || "");
  }, [options, selectedKey]);

  useEffect(() => {
    setInsights([]);
    setInsightsError("");
  }, [scope, selectedKey]);

  if (!analytics) return null;

  const selectedCourse = scope === "course" ? analytics.courses.find((course) => course.courseId === selectedKey) : null;
  const trend = selectedCourse ? analytics.courseTrends[selectedCourse.courseId] || [] : [];
  const groups = scope === "semester" ? analytics.semesterGroups : analytics.yearGroups;
  const selectedGroup = scope === "course" ? null : groups.find((group) => group.key === selectedKey) || null;
  const payload = selectedKey ? buildPerformanceInsightsPayload({ scope, selectedKey, analytics, language }) : null;
  const currentUsage = freshUsage();
  const performanceInsightsLimit = TIERS[tier].limits.performanceInsightsPerMonth;
  const performanceInsightsRemaining = performanceInsightsLimit < 0
    ? -1
    : Math.max(0, performanceInsightsLimit - currentUsage.performanceInsights);

  const selectScope = (next: PerformanceScope) => {
    setScope(next);
    if (next === "course") setSelectedKey(analytics.courses[0]?.courseId || "");
    else if (next === "semester") setSelectedKey(analytics.semesterGroups[0]?.key || "");
    else setSelectedKey(analytics.yearGroups[0]?.key || "");
  };

  const generateInsights = async () => {
    if (insightsLoading) return;
    const usage = freshUsage();
    const block = performanceInsightsBlock(tier, usage.aiAsks, usage.performanceInsights);
    if (block === "studyTools") {
      onQuotaExceeded(tier, "planner");
      haptics.warning();
      return;
    }
    if (block === "quota") {
      setInsightsError(t("workspace.performance.allowanceUsed"));
      onQuotaExceeded(tier, "planner");
      haptics.warning();
      return;
    }
    if (block === "performanceInsights") {
      setInsightsError(t(
        tier === "plus" ? "workspace.performance.insightsAllowancePlus" : "workspace.performance.insightsAllowancePro",
        { limit: performanceInsightsLimit },
      ));
      if (tier === "plus") onQuotaExceeded(tier, "performanceInsights");
      haptics.warning();
      return;
    }
    if (!payload) {
      setInsightsError(t("workspace.performance.insightsNoData"));
      haptics.warning();
      return;
    }
    setInsightsLoading(true);
    setInsightsError("");
    try {
      const generated = await generatePerformanceInsights(payload);
      if (generated.length < 2) throw new Error("performance_insights_empty");
      setInsights(generated);
      bumpAiAsks();
      bumpPerformanceInsights();
      haptics.success();
    } catch (error) {
      if (isQuotaError(error, "performanceInsights")) {
        setInsightsError(t(
          tier === "plus" ? "workspace.performance.insightsAllowancePlus" : "workspace.performance.insightsAllowancePro",
          { limit: performanceInsightsLimit },
        ));
        if (tier === "plus") onQuotaExceeded(tier, "performanceInsights");
      } else if (isQuotaError(error, "planner")) {
        setInsightsError(t("workspace.performance.allowanceUsed"));
        onQuotaExceeded(tier, "planner");
      } else {
        setInsightsError(t("workspace.performance.generateError"));
      }
      haptics.error();
    } finally {
      setInsightsLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1.5" data-tour="tour-performance-scope">
        {(["course", "semester", "year"] as PerformanceScope[]).map((option) => (
          <Tap
            key={option}
            haptic="selection"
            onClick={() => selectScope(option)}
            className="py-2.5 rounded-xl text-[11px] font-bold"
            style={{
              background: scope === option ? "color-mix(in srgb, var(--accent) 18%, var(--fill))" : "var(--fill)",
              color: scope === option ? "var(--accent-soft)" : "var(--text-dim)",
            }}
          >
            {t(`workspace.performance.scope.${option}`)}
          </Tap>
        ))}
      </div>

      {options.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar" aria-label={t("workspace.performance.pickerAria")}>
          {options.map((option) => (
            <Tap
              key={option.key || "unspecified"}
              haptic="selection"
              onClick={() => setSelectedKey(option.key)}
              className="px-3 py-2 rounded-xl text-[11px] font-bold whitespace-nowrap"
              style={{ background: selectedKey === option.key ? "var(--grad)" : "var(--fill)", color: selectedKey === option.key ? "#fff" : "var(--text-dim)" }}
            >
              {option.label}
            </Tap>
          ))}
        </div>
      )}

      <div data-tour="tour-performance-chart">
        {scope === "course" ? (
          trend.length > 0 && selectedCourse ? (
            <section className="glass rounded-3xl p-4 overflow-hidden">
              <ChartHeading
                title={t("workspace.performance.gradeTrend")}
                value={`${round1(trend[trend.length - 1].percent)}%`}
                delta={trend.length > 1 ? trend[trend.length - 1].percent - trend[0].percent : null}
                deltaSuffix={t("workspace.performance.points")}
              />
              <GradeTrendChart points={trend} ariaLabel={t("workspace.performance.gradeTrendAria", { course: selectedCourse.label })} />
              <div className="text-[11px] mt-2 text-center" style={{ color: "var(--text-dim)" }}>
                {t("workspace.performance.assessments", { count: trend.length })}
              </div>
            </section>
          ) : (
            <EmptyCard text={courses.length ? t("workspace.performance.emptyCourse") : t("workspace.performance.emptyWorkspace")} />
          )
        ) : groups.some((group) => group.gpa != null) ? (
          <section className="glass rounded-3xl p-4 overflow-hidden">
            <ChartHeading
              title={scope === "semester" ? t("workspace.performance.semesterGpa") : t("workspace.performance.yearGpa")}
              value={selectedGroup?.gpa == null ? "—" : selectedGroup.gpa.toFixed(2)}
              delta={selectedGroup?.delta ?? null}
              deltaSuffix={t("workspace.performance.gpaPoints")}
            />
            <GpaBarChart
              groups={groups}
              selectedKey={selectedKey}
              ariaLabel={scope === "semester" ? t("workspace.performance.semesterGpaAria") : t("workspace.performance.yearGpaAria")}
            />
            {selectedGroup && (
              <div className="grid grid-cols-2 gap-2 mt-3">
                <MiniStat label={t("workspace.performance.averageGrade")} value={selectedGroup.avgGrade == null ? "—" : `${round1(selectedGroup.avgGrade)}%`} />
                <MiniStat label={t("workspace.performance.courses")} value={String(selectedGroup.courseCount)} />
              </div>
            )}
          </section>
        ) : (
          <EmptyCard text={scope === "semester" ? t("workspace.performance.emptySemester") : t("workspace.performance.emptyYear")} />
        )}
      </div>

      <section className="glass rounded-3xl p-4" data-tour="tour-performance-insights">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))" }}>
            <Sparkles size={18} color="var(--accent-soft)" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-bold">{t("workspace.performance.insightsTitle")}</div>
            <div className="text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("workspace.performance.insightsSubtitle")}</div>
          </div>
        </div>
        {insights.length > 0 && (
          <div className="grid gap-2 mt-3">
            {insights.map((insight, index) => (
              <div key={`${index}-${insight}`} className="rounded-2xl px-3 py-2.5 text-[12.5px] leading-relaxed" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                {insight}
              </div>
            ))}
          </div>
        )}
        {insightsError && <div className="text-[12px] mt-3" style={{ color: "#ff8f9b" }}>{insightsError}</div>}
        <div className="mt-3">
          <PrimaryButton onClick={generateInsights} disabled={insightsLoading || !payload}>
            <span className="flex items-center justify-center gap-2">
              {insightsLoading ? <Spinner size={15} /> : <Sparkles size={15} />}
              {insightsLoading ? t("workspace.performance.generating") : t("workspace.performance.generate")}
            </span>
          </PrimaryButton>
          {performanceInsightsLimit >= 0 && (
            <div className="text-[10.5px] mt-1.5 text-center" style={{ color: "var(--text-dim)" }}>
              {t("workspace.performance.insightsRemaining", { remaining: performanceInsightsRemaining, limit: performanceInsightsLimit })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function GradeTrendChart({ points, ariaLabel }: { points: GradeTrendPoint[]; ariaLabel: string }) {
  const width = 360;
  const height = 190;
  const padLeft = 34;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 30;
  const innerWidth = width - padLeft - padRight;
  const innerHeight = height - padTop - padBottom;
  const maxValue = Math.max(100, Math.ceil(Math.max(...points.map((point) => point.percent)) / 10) * 10);
  const x = (index: number) => padLeft + (points.length <= 1 ? innerWidth / 2 : index / (points.length - 1) * innerWidth);
  const y = (value: number) => padTop + innerHeight - Math.max(0, Math.min(maxValue, value)) / maxValue * innerHeight;
  const line = points.map((point, index) => `${index === 0 ? "M" : "L"} ${x(index).toFixed(1)} ${y(point.percent).toFixed(1)}`).join(" ");
  const area = `${line} L ${x(points.length - 1).toFixed(1)} ${(padTop + innerHeight).toFixed(1)} L ${x(0).toFixed(1)} ${(padTop + innerHeight).toFixed(1)} Z`;
  const ticks = [0, maxValue / 2, maxValue];
  const dateIndexes = points.length <= 5
    ? points.map((_point, index) => index)
    : [...new Set([0, Math.round((points.length - 1) / 3), Math.round((points.length - 1) * 2 / 3), points.length - 1])];
  return (
    <div className="mt-3 rounded-2xl p-2" style={{ background: "var(--fill)" }}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={ariaLabel} style={{ display: "block" }}>
        <defs>
          <linearGradient id="performance-grade-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.3" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={padLeft} y1={y(tick)} x2={width - padRight} y2={y(tick)} stroke="var(--card-border)" strokeDasharray="3 3" />
            <text x={padLeft - 5} y={y(tick) + 3} textAnchor="end" fontSize="9" fill="var(--text-dim)">{Math.round(tick)}%</text>
          </g>
        ))}
        <motion.path d={area} fill="url(#performance-grade-area)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5 }} />
        <motion.path d={line} fill="none" stroke="var(--accent-soft)" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7 }} />
        {points.map((point, index) => <circle key={point.itemId} cx={x(index)} cy={y(point.percent)} r={3} fill="var(--accent-soft)" />)}
        {dateIndexes.map((index) => (
          <text key={index} x={x(index)} y={height - 7} textAnchor={index === 0 && points.length > 1 ? "start" : index === points.length - 1 && points.length > 1 ? "end" : "middle"} fontSize="9" fill="var(--text-dim)">
            {dayjs(points[index].date).format("MMM D")}
          </text>
        ))}
      </svg>
    </div>
  );
}

function GpaBarChart({ groups, selectedKey, ariaLabel }: { groups: PerformanceGpaGroup[]; selectedKey: string; ariaLabel: string }) {
  const visible = groups.filter((group) => group.gpa != null);
  const width = Math.max(340, visible.length * 72);
  const height = 190;
  const padLeft = 30;
  const padRight = 8;
  const padTop = 14;
  const padBottom = 34;
  const innerHeight = height - padTop - padBottom;
  const slot = (width - padLeft - padRight) / Math.max(visible.length, 1);
  const barWidth = Math.min(38, slot * 0.58);
  const y = (value: number) => padTop + innerHeight - Math.max(0, Math.min(4, value)) / 4 * innerHeight;
  return (
    <div className="mt-3 rounded-2xl p-2 overflow-x-auto no-scrollbar" style={{ background: "var(--fill)" }}>
      <svg viewBox={`0 0 ${width} ${height}`} width={width} role="img" aria-label={ariaLabel} style={{ display: "block", minWidth: "100%" }}>
        {[0, 2, 4].map((tick) => (
          <g key={tick}>
            <line x1={padLeft} y1={y(tick)} x2={width - padRight} y2={y(tick)} stroke="var(--card-border)" strokeDasharray="3 3" />
            <text x={padLeft - 5} y={y(tick) + 3} textAnchor="end" fontSize="9" fill="var(--text-dim)">{tick.toFixed(1)}</text>
          </g>
        ))}
        {visible.map((group, index) => {
          const center = padLeft + slot * index + slot / 2;
          const top = y(group.gpa!);
          const active = group.key === selectedKey;
          return (
            <g key={group.key}>
              <motion.rect
                x={center - barWidth / 2}
                width={barWidth}
                rx={8}
                initial={{ y: padTop + innerHeight, height: 0 }}
                animate={{ y: top, height: padTop + innerHeight - top }}
                transition={{ ...spring, delay: index * 0.04 }}
                fill={active ? "var(--accent)" : "var(--accent-soft)"}
                opacity={active ? 1 : 0.55}
              />
              <text x={center} y={Math.max(10, top - 5)} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={active ? "var(--accent-soft)" : "var(--text-dim)"}>{group.gpa!.toFixed(2)}</text>
              <text x={center} y={height - 9} textAnchor="middle" fontSize="9" fill="var(--text-dim)">{compactLabel(group.label)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function ChartHeading({ title, value, delta, deltaSuffix }: { title: string; value: string; delta: number | null; deltaSuffix: string }) {
  const up = (delta || 0) >= 0;
  return (
    <div className="flex items-start gap-3">
      <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))" }}>
        <BarChart3 size={18} color="var(--accent-soft)" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-bold">{title}</div>
        {delta != null && (
          <div className="text-[10.5px] mt-0.5 flex items-center gap-1" style={{ color: up ? "#4ade80" : "#ff8f9b" }}>
            {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{up ? "+" : ""}{round2(delta)} {deltaSuffix}
          </div>
        )}
      </div>
      <div className="text-[23px] font-black tabular-nums">{value}</div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl p-3 text-center" style={{ background: "var(--fill)" }}>
      <div className="text-[17px] font-bold tabular-nums">{value}</div>
      <div className="text-[9.5px] uppercase tracking-wide font-semibold mt-0.5" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

function LockedTeaser({ onUnlock }: { onUnlock: () => void }) {
  const t = useT();
  return (
    <div className="rounded-3xl p-5 text-center" style={{ background: "var(--grad)", color: "#fff" }}>
      <div className="flex items-center justify-center gap-2 mb-1">
        <Sparkles size={18} /><span className="font-bold text-[15px]">{t("workspace.performance.unlockTitle")}</span>
      </div>
      <p className="text-[12.5px] opacity-90 leading-relaxed mb-3">{t("workspace.performance.unlockSubtitle")}</p>
      <div className="max-w-[220px] mx-auto">
        <PrimaryButton onClick={onUnlock}>
          <span className="flex items-center justify-center gap-2"><Lock size={15} /> {t("sync.unlock", { tier: "Plus" })}</span>
        </PrimaryButton>
      </div>
    </div>
  );
}

function EmptyCard({ text }: { text: string }) {
  return <div className="glass rounded-3xl p-5 text-[13px] text-center" style={{ color: "var(--text-dim)" }}>{text}</div>;
}

function compactLabel(value: string): string {
  const label = value.trim();
  return label.length > 12 ? `${label.slice(0, 11)}…` : label;
}

function round1(value: number): number { return Math.round(value * 10) / 10; }
function round2(value: number): number { return Math.round(value * 100) / 100; }
