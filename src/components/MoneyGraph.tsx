import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { TrendingUp, TrendingDown } from "lucide-react";
import { useStore } from "../lib/store";
import { periodSeries, projectMoney, type SeriesPoint } from "../lib/money";
import { payFrequencyToMoneyPeriod } from "../lib/pay";
import type { MoneyPeriod } from "../lib/types";
import { Sheet, Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

const COLORS = { revenue: "#4ade80", expenses: "#ff6b6b", net: "var(--accent)" };
type Metric = "all" | "revenue" | "expenses" | "net";

export default function MoneyGraph({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const expenses = useStore((s) => s.expenses);
  const wage = useStore((s) => s.goals.wage);
  const profile = useStore((s) => s.investmentProfile);

  const preferredPeriod = profile.paySchedule?.enabled ? payFrequencyToMoneyPeriod(profile.paySchedule.frequency) : "weekly";
  const [period, setPeriod] = useState<MoneyPeriod>(preferredPeriod);
  const [metric, setMetric] = useState<Metric>("all");

  const series = useMemo(() => periodSeries(events, expenses, wage, profile, period, period === "monthly" ? 6 : 8), [events, expenses, wage, profile, period]);
  const projection = useMemo(() => projectMoney(events, expenses, wage, profile), [events, expenses, wage, profile]);
  useEffect(() => setPeriod(preferredPeriod), [preferredPeriod]);

  const horizons = [
    { key: "weekly", label: t("money.hz.week"), p: projection.weekly },
    { key: "biweekly", label: t("money.hz.biweekly"), p: projection.biweekly },
    { key: "semimonthly", label: t("money.hz.semimonthly"), p: projection.semimonthly },
    { key: "monthly", label: t("money.hz.month"), p: projection.monthly },
    { key: "yearly", label: t("money.hz.year"), p: projection.yearly },
  ];

  return (
    <Sheet open={open} onClose={onClose} title={t("money.trends")}>
      <div className="pb-2">
        {/* period selector */}
        <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl mb-3" style={{ background: "var(--fill)" }}>
          {(["weekly", "biweekly", "semimonthly", "monthly"] as const).map((p) => {
            const active = period === p;
            return (
              <Tap key={p} haptic="selection" onClick={() => setPeriod(p)} className="min-w-0 relative py-2 rounded-xl text-[10.5px] min-[390px]:text-[11px] font-semibold">
                {active && <motion.div layoutId="graph-period" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
                <span className="relative z-10 block truncate" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{t(`money.period.${p}`)}</span>
              </Tap>
            );
          })}
        </div>

        {/* legend / metric toggle */}
        <div className="flex gap-2 mb-3">
          {([["revenue", t("money.revenue")], ["expenses", t("money.expenses")], ["net", t("money.net")]] as const).map(([k, lbl]) => {
            const on = metric === "all" || metric === k;
            return (
              <Tap key={k} haptic="selection" onClick={() => { setMetric(metric === k ? "all" : (k as Metric)); haptics.selection(); }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11.5px] font-semibold" style={{ background: on ? "var(--fill-2)" : "var(--fill)", opacity: on ? 1 : 0.5 }}>
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: COLORS[k as keyof typeof COLORS] }} />
                {lbl}
              </Tap>
            );
          })}
        </div>

        <Chart series={series} metric={metric} />

        {/* progression deltas */}
        <ProgressionRow series={series} />

        {/* projections */}
        <div className="text-[12px] uppercase tracking-wide font-semibold mt-5 mb-2 px-1" style={{ color: "var(--text-dim)" }}>{t("money.projected")}</div>
        <div className="grid grid-cols-2 gap-2.5">
          {horizons.map((h) => (
            <div key={h.key} className="glass rounded-2xl p-3.5">
              <div className="text-[12px] font-bold mb-2">{h.label}</div>
              <Row label={t("money.revenue")} value={h.p.revenue} color={COLORS.revenue} sign="+" />
              <Row label={t("money.expenses")} value={h.p.expenses} color={COLORS.expenses} sign="−" />
              <div className="h-px my-1.5" style={{ background: "var(--card-border)" }} />
              <Row label={t("money.net")} value={h.p.net} color="var(--accent-soft)" sign={h.p.net >= 0 ? "+" : "−"} bold />
            </div>
          ))}
        </div>
        <p className="text-[11px] text-center mt-3" style={{ color: "var(--text-dim)" }}>{t("money.projNote")}</p>
      </div>
    </Sheet>
  );
}

function Chart({ series, metric }: { series: SeriesPoint[]; metric: Metric }) {
  const W = 320, H = 150, padL = 6, padR = 6, padT = 10, padB = 22;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const lines = ([
    { key: "revenue" as const, vals: series.map((s) => s.revenue) },
    { key: "expenses" as const, vals: series.map((s) => s.expenses) },
    { key: "net" as const, vals: series.map((s) => s.net) },
  ]).filter((l) => metric === "all" || metric === l.key);

  const all = lines.flatMap((l) => l.vals);
  let min = Math.min(0, ...all);
  let max = Math.max(1, ...all);
  if (min === max) max = min + 1;
  const x = (i: number) => padL + (series.length <= 1 ? innerW / 2 : (i / (series.length - 1)) * innerW);
  const y = (v: number) => padT + innerH - ((v - min) / (max - min)) * innerH;
  const zeroY = y(0);

  return (
    <div className="glass rounded-3xl p-3">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block" }}>
        {/* zero baseline */}
        <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} stroke="var(--card-border)" strokeDasharray="3 3" />
        {lines.map((l) => {
          const color = l.key === "net" ? "var(--accent-soft)" : COLORS[l.key];
          const d = l.vals.map((v, i) => `${i === 0 ? "M" : "L"} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
          return (
            <g key={l.key}>
              <motion.path d={d} fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"
                initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7 }} />
              {l.vals.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={2.6} fill={color} />)}
            </g>
          );
        })}
        {series.map((s, i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="9" fill="var(--text-dim)">{s.label}</text>
        ))}
      </svg>
    </div>
  );
}

function ProgressionRow({ series }: { series: SeriesPoint[] }) {
  const t = useT();
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const prev = series[series.length - 2];
  const delta = Math.round(last.net - prev.net);
  const up = delta >= 0;
  return (
    <div className="flex items-center gap-2 mt-3 rounded-2xl p-3" style={{ background: "var(--fill)" }}>
      <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: up ? "rgba(74,222,128,0.14)" : "rgba(255,107,107,0.14)" }}>
        {up ? <TrendingUp size={16} color="#4ade80" /> : <TrendingDown size={16} color="#ff6b6b" />}
      </div>
      <span className="text-[12.5px]" style={{ color: "var(--text-dim)" }}>
        {t("money.netNow", { v: Math.round(last.net) })} · <span style={{ color: up ? "#4ade80" : "#ff6b6b", fontWeight: 700 }}>{up ? "+" : "−"}${Math.abs(delta)}</span> {t("money.vsPrev")}
      </span>
    </div>
  );
}

function Row({ label, value, color, sign, bold }: { label: string; value: number; color: string; sign: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between py-0.5">
      <span className="text-[12px]" style={{ color: "var(--text-dim)" }}>{label}</span>
      <span className={`text-[13px] tabular-nums ${bold ? "font-bold" : "font-semibold"}`} style={{ color }}>{sign}${Math.abs(Math.round(value)).toLocaleString()}</span>
    </div>
  );
}
