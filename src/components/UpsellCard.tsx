import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Check, CheckCircle2, ArrowRight, ShieldCheck } from "lucide-react";
import { TIERS, type Tier } from "../lib/tiers";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { billingMode, getStorePlanPrices, type StorePlanPrices } from "../lib/billing";
import { useStore } from "../lib/store";
import { defaultRegionFromLocale } from "../lib/region";
import { pppPriceFor } from "../lib/pppPricing";

/**
 * Shows the specific ability the user asked for (highlighted) plus the rest of
 * the tier's perks, with a one-tap upgrade. Used in chat denials and check-ins.
 */
export default function UpsellCard({
  tier,
  abilityKey,
  excludePerk,
  onUpgrade,
}: {
  tier: Exclude<Tier, "free">;
  abilityKey: string;
  excludePerk?: string;
  onUpgrade: () => void;
}) {
  const t = useT();
  const profileRegion = useStore((s) => s.userProfile.region);
  const pricingRegion = profileRegion || defaultRegionFromLocale();
  const info = TIERS[tier];
  const [storePrices, setStorePrices] = useState<StorePlanPrices | null>(null);
  const perks = info.perks.filter((p) => p !== excludePerk).slice(0, 4);

  useEffect(() => {
    let cancelled = false;
    if (billingMode() !== "revenuecat") return;
    getStorePlanPrices().then((prices) => {
      if (!cancelled && prices) setStorePrices(prices);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [tier]);

  const monthlyPrice = storePrices?.[tier]?.monthly?.price || (billingMode() === "revenuecat" ? "—" : pppPriceFor(tier, "monthly", pricingRegion));
  const yearlyPrice = storePrices?.[tier]?.yearly?.price || (billingMode() === "revenuecat" ? "—" : pppPriceFor(tier, "yearly", pricingRegion));

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className="mt-2 rounded-2xl p-4 overflow-hidden relative"
      style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 40%, transparent)" }}>
      <div className="absolute -right-4 -top-5 opacity-10"><ShieldCheck size={76} color="var(--accent)" /></div>

      <div className="flex items-center gap-2 mb-3">
        <div className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
          <CheckCircle2 size={14} color="#fff" />
        </div>
        <span className="text-[13px] font-bold leading-tight">{t("upsell.featureOf", { ability: t(abilityKey), tier: info.name })}</span>
      </div>

      {/* the exact ability they requested — highlighted */}
      <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 mb-3" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
        <div className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
          <Check size={12} color="#fff" strokeWidth={3} />
        </div>
        <span className="text-[13.5px] font-semibold">{t(abilityKey)}</span>
      </div>

      <div className="text-[11px] uppercase tracking-wide font-semibold mb-1.5" style={{ color: "var(--text-dim)" }}>{t("upsell.unlocks")}</div>
      <div className="space-y-1.5 mb-3.5">
        {perks.map((p) => (
          <div key={p} className="flex items-center gap-2 text-[13px]">
            <Check size={13} color="var(--accent-soft)" className="shrink-0" />
            <span>{t(p)}</span>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="leading-tight">
          <span className="text-[17px] font-bold">{monthlyPrice}</span>
          <span className="text-[11px]" style={{ color: "var(--text-dim)" }}>{t("paywall.perMonth")}</span>
          <span className="text-[11px] ml-1.5" style={{ color: "var(--accent-soft)" }}>{yearlyPrice}{t("paywall.perYear")}</span>
        </div>
        <Tap haptic="medium" onClick={onUpgrade}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-[13px] font-bold"
          style={{ background: "var(--grad)", color: "#fff", boxShadow: "0 8px 20px -8px color-mix(in srgb, var(--accent) 70%, transparent)" }}>
          {t("upsell.cta", { tier: info.name })} <ArrowRight size={14} />
        </Tap>
      </div>
    </motion.div>
  );
}
