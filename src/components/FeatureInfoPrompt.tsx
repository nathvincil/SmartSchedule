import { useEffect, useState } from "react";
import { DollarSign, TrendingUp } from "lucide-react";
import { Sheet, PrimaryButton, Tap } from "./ui";
import { useStore } from "../lib/store";
import { haptics } from "../lib/haptics";
import { PAY_REGION_CUTS, resolvePayRegion } from "../lib/finance";
import type { PayRegion } from "../lib/types";
import { useT } from "../lib/useT";

const PROMPT_KEY = "pay-invest-v3";
const REGIONS: PayRegion[] = ["auto", "quebec", "canada", "us", "other"];

export default function FeatureInfoPrompt({
  active = false,
  open: requestedOpen = false,
  onClose,
}: {
  active?: boolean;
  open?: boolean;
  onClose?: () => void;
}) {
  const t = useT();
  const onboarded = useStore((s) => s.onboarded);
  const dismissed = useStore((s) => !!s.featurePrompts?.[PROMPT_KEY]);
  const goals = useStore((s) => s.goals);
  const profile = useStore((s) => s.investmentProfile);
  const setGoals = useStore((s) => s.setGoals);
  const setInvestmentProfile = useStore((s) => s.setInvestmentProfile);
  const dismissFeaturePrompt = useStore((s) => s.dismissFeaturePrompt);
  const [wage, setWage] = useState(goals.wage);
  const [payPct, setPayPct] = useState(profile.investPayPct);
  const [commissionPct, setCommissionPct] = useState(profile.investCommissionPct);
  const [payRegion, setPayRegion] = useState<PayRegion>(profile.payRegion || "auto");
  const [payCutPct, setPayCutPct] = useState(profile.customPayCutPct ?? PAY_REGION_CUTS[resolvePayRegion(profile.payRegion)]);
  const [years, setYears] = useState(profile.years);
  const [autoOpen, setAutoOpen] = useState(false);
  const sheetOpen = requestedOpen || autoOpen;

  useEffect(() => {
    setAutoOpen(active && onboarded && !dismissed);
  }, [active, dismissed, onboarded]);

  useEffect(() => {
    if (!sheetOpen) return;
    setWage(goals.wage);
    setPayPct(profile.investPayPct);
    setCommissionPct(profile.investCommissionPct);
    setPayRegion(profile.payRegion || "auto");
    setPayCutPct(profile.customPayCutPct ?? PAY_REGION_CUTS[resolvePayRegion(profile.payRegion)]);
    setYears(profile.years);
  }, [goals.wage, profile, sheetOpen]);

  const close = () => {
    if (autoOpen) dismissFeaturePrompt(PROMPT_KEY);
    setAutoOpen(false);
    onClose?.();
  };

  const save = () => {
    setGoals({ wage });
    setInvestmentProfile({ investPayPct: payPct, investCommissionPct: commissionPct, payRegion, customPayCutPct: payCutPct, years });
    haptics.success();
    close();
  };

  return (
    <Sheet open={sheetOpen} onClose={close} title={t("settings.payProfile")}>
      <div className="space-y-4 pb-2">
        <div className="flex gap-3">
          <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <TrendingUp size={21} color="var(--accent-soft)" />
          </div>
          <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
            {t("settings.payProfileSub")}
          </p>
        </div>
        <PromptNumber label={t("editor.payRate")} value={wage} prefix="$" step={0.5} onChange={setWage} />
        <div>
          <div className="text-[13px] font-medium mb-2">{t("money.payRegion")}</div>
          <div className="grid grid-cols-2 gap-2">
            {REGIONS.map((region) => (
              <Tap
                key={region}
                haptic="selection"
                onClick={() => {
                  setPayRegion(region);
                  setPayCutPct(PAY_REGION_CUTS[resolvePayRegion(region)]);
                }}
                className="py-2.5 rounded-xl text-[12px] font-semibold"
                style={{ background: payRegion === region ? "var(--grad)" : "var(--fill)", color: payRegion === region ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)" }}
              >
                {t(`money.region.${region}`)}
              </Tap>
            ))}
          </div>
        </div>
        <PromptNumber label={t("money.expectedCut")} value={payCutPct} suffix="%" step={0.5} onChange={setPayCutPct} />
        <PromptNumber label={t("invest.payPct")} value={payPct} suffix="%" step={1} onChange={setPayPct} />
        <PromptNumber label={t("invest.commissionPct")} value={commissionPct} suffix="%" step={1} onChange={setCommissionPct} />
        <PromptNumber label={t("invest.years")} value={years} suffix="yr" step={1} onChange={setYears} />
        <div className="flex gap-3 pt-1">
          <Tap haptic="light" onClick={close} className="flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            {t("common.dismiss")}
          </Tap>
          <div className="flex-1">
            <PrimaryButton onClick={save}>
              <span className="inline-flex items-center gap-1.5"><DollarSign size={16} /> {t("common.save")}</span>
            </PrimaryButton>
          </div>
        </div>
      </div>
    </Sheet>
  );
}

function PromptNumber({
  label,
  value,
  prefix = "",
  suffix = "",
  step,
  onChange,
}: {
  label: string;
  value: number;
  prefix?: string;
  suffix?: string;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-3">
      <span className="flex-1 text-[13px] font-medium">{label}</span>
      <div className="relative w-32">
        {prefix && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[12px]" style={{ color: "var(--text-dim)" }}>{prefix}</span>}
        <input
          type="number"
          min="0"
          step={step}
          value={value}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value)))}
          className={`w-full rounded-xl py-2.5 text-[13px] font-semibold tabular-nums outline-none ${prefix ? "pl-7" : "pl-3"} ${suffix ? "pr-8" : "pr-3"}`}
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
        />
        {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px]" style={{ color: "var(--text-dim)" }}>{suffix}</span>}
      </div>
    </label>
  );
}
