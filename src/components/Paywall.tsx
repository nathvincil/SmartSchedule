import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, BadgePercent, Check, ShieldCheck } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { Sheet, PrimaryButton, Tap, playfulSpring, spring } from "./ui";
import { TIERS, type Tier, yearlyPerMonth, yearlySavingsPct } from "../lib/tiers";
import { PAYWALL_CONTEXT_TIER, type PaywallContext } from "../lib/paywallContext";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { billingMode, eligibleTrialDaysForPaywall, getStorePlanPrices, purchaseTier, restorePurchases, manageSubscription, trialDaysForPaywall, type StorePlanPrices } from "../lib/billing";
import { storeSettingsLabel } from "../lib/platformStore";
import type { BillingInterval } from "../lib/types";
import { trackAnalyticsEvent } from "../lib/analytics";
import { getTrustStats, visibleScheduleImportCount } from "../lib/trustStats";

const ORDER: Tier[] = ["plus", "pro"];
// Shuffling "it's cheaper than…" anchors — reframe the price against trivial daily spends.
const COMPARISONS = ["paywall.cmpCoffee", "paywall.cmpSnack", "paywall.cmpDrink", "paywall.cmpRide", "paywall.cmpMovie"];
const TERMS_URL = "https://getfasti.com/terms";
const PRIVACY_URL = "https://getfasti.com/privacy";
const paywallStagger = {
  hidden: {},
  show: { transition: { delayChildren: 0.38, staggerChildren: 0.11 } },
};
const paywallItem = {
  hidden: { opacity: 0, y: 24, scale: 0.975 },
  show: { opacity: 1, y: 0, scale: 1 },
};

export default function Paywall({
  open,
  onClose,
  highlight,
  source = "other",
  context,
  initialInterval = "yearly",
}: {
  open: boolean;
  onClose: () => void;
  highlight?: Tier;
  source?: string;
  initialInterval?: BillingInterval;
  /** The specific feature the user just tried to use — drives contextual copy that
   *  explains what's locked and what unlocking it gives, plus auto-selects the tier. */
  context?: PaywallContext;
}) {
  const t = useT();
  // When a feature context is given, the tier that unlocks it takes precedence so the
  // right plan is highlighted/pre-selected even if the call site didn't pass `highlight`.
  const contextTier: Tier | undefined = context ? PAYWALL_CONTEXT_TIER[context] : undefined;
  const effectiveHighlight = highlight || contextTier;
  const tier = useStore((s) => s.tier);
  const subscription = useStore((s) => s.subscription);
  const subscribe = useStore((s) => s.subscribe);
  const applyStoreEntitlement = useStore((s) => s.applyStoreEntitlement);
  const cancelSubscription = useStore((s) => s.cancelSubscription);
  const changeInterval = useStore((s) => s.changeInterval);
  const [picked, setPicked] = useState<Tier>(effectiveHighlight && effectiveHighlight !== "free" ? effectiveHighlight : "plus");
  // Default to yearly — the discounted per-month framing lifts annual take-rate,
  // and annual lock-in is the single biggest fix for student-semester churn.
  // NB: setter is NOT named setInterval — that shadows the global timer and was the
  // historical cause of the toggle silently failing to update the price.
  const [interval, setBilling] = useState<BillingInterval>(initialInterval);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [buying, setBuying] = useState(false);
  const [billMsg, setBillMsg] = useState("");
  const [storePrices, setStorePrices] = useState<StorePlanPrices | null>(null);
  const [cmpIdx, setCmpIdx] = useState(0);
  const [trustImportCount, setTrustImportCount] = useState<number | null>(null);
  const mode = billingMode();
  const storeManagedSubscription = subscription?.source === "store" || mode === "revenuecat";
  const wasOpenRef = useRef(false);
  const skipTrackedRef = useRef(false);

  const trackPaywall = (name: string, target = "", meta: Record<string, string | number | boolean | null | undefined> = {}) => {
    trackAnalyticsEvent({
      name,
      category: "growth",
      feature: "paywall",
      screen: "paywall",
      target,
      meta: {
        tier,
        highlight: highlight || "",
        source,
        paywallSource: source,
        picked,
        interval,
        billingMode: mode,
        ...meta,
      },
    });
  };

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      skipTrackedRef.current = false;
      trackPaywall("paywall_view", highlight || picked);
    }
    wasOpenRef.current = open;
  }, [open, highlight, picked, tier, interval, mode, source]);

  // shuffle the price-comparison line while the paywall is open
  useEffect(() => {
    if (!open) return;
    setCmpIdx(Math.floor(Math.random() * COMPARISONS.length));
    const id = window.setInterval(() => setCmpIdx((i) => (i + 1) % COMPARISONS.length), 5500);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (open && effectiveHighlight && effectiveHighlight !== "free") setPicked(effectiveHighlight);
  }, [effectiveHighlight, open]);

  useEffect(() => {
    if (open) setBilling(initialInterval);
  }, [initialInterval, open]);

  useEffect(() => {
    let cancelled = false;
    if (!open || billingMode() !== "revenuecat") return;
    getStorePlanPrices()
      .then((prices) => {
        if (!cancelled && prices) setStorePrices(prices);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open]);

  useEffect(() => {
    let cancelled = false;
    if (!open) return;
    getTrustStats().then((stats) => {
      if (!cancelled) setTrustImportCount(visibleScheduleImportCount(stats));
    }).catch(() => { /* trust stats never block the paywall */ });
    return () => { cancelled = true; };
  }, [open]);

  // On mobile, a store subscription can only be cancelled in the App Store / Play
  // (the app can't do it, and access continues until the period ends). On web /
  // simulated, cancel immediately in-app.
  const openSubscriptionManagement = async () => {
    setBillMsg("");
    trackPaywall("paywall_navigate", "manage_subscription", { action: "manage_subscription" });
    const opened = await manageSubscription();
    if (opened) {
      skipTrackedRef.current = true;
      onClose();
      return true;
    }
    trackPaywall("paywall_manage_failed", "manage_subscription", { errorCode: "manage_subscription_failed", error: "Could not open subscription management" });
    setBillMsg(t("billing.failed"));
    haptics.warning();
    return false;
  };

  const beginCancel = async () => {
    if (storeManagedSubscription) {
      await openSubscriptionManagement();
      return;
    }
    trackPaywall("paywall_navigate", "cancel_open", { action: "cancel_open" });
    setCancelOpen(true);
  };

  const switchToYearly = async () => {
    if (storeManagedSubscription) {
      await openSubscriptionManagement();
      return;
    }
    trackPaywall("paywall_cta_click", "switch_yearly", { action: "switch_yearly", previousInterval: subscription?.interval || "" });
    changeInterval("yearly");
    setCancelOpen(false);
    haptics.success();
    trackPaywall("paywall_yearly_switch_success", "switch_yearly");
    skipTrackedRef.current = true;
    onClose();
  };

  const activate = async () => {
    trackPaywall("paywall_cta_click", picked, { action: "subscribe" });
    if (picked === "free") {
      beginCancel();
      return;
    }
    if (buying) return;
    setBillMsg("");
    if (mode === "simulated") {
      subscribe(picked, interval);
      haptics.success();
      trackPaywall("paywall_purchase_success", picked, { simulated: true });
      skipTrackedRef.current = true;
      onClose();
      return;
    }
    setBuying(true);
    trackPaywall("paywall_purchase_start", picked);
    try {
      const res = await purchaseTier(picked as "plus" | "pro", interval);
      if (res.tier && res.tier !== "free") {
        if (res.entitlement) applyStoreEntitlement(res.entitlement);
        else subscribe(res.tier as "plus" | "pro", interval); // fallback for non-store purchase providers
        haptics.success();
        trackPaywall("paywall_purchase_success", picked, { resultTier: res.tier });
        skipTrackedRef.current = true;
        onClose();
      } else if (res.cancelled) {
        trackPaywall("paywall_purchase_cancelled", picked);
      } else if (res.pendingWeb) {
        trackPaywall("paywall_purchase_pending", picked);
        setBillMsg(t("billing.webPending"));
      } else {
        trackPaywall("paywall_purchase_error", picked, { error: res.error || "billing_failed", errorCode: res.errorCode || "billing_failed" });
        setBillMsg(res.error || t("billing.failed"));
        haptics.error();
      }
    } finally {
      setBuying(false);
    }
  };

  const restore = async () => {
    setBillMsg("");
    trackPaywall("paywall_navigate", "restore", { action: "restore" });
    const restored = await restorePurchases();
    if (restored) {
      applyStoreEntitlement(restored);
      if (restored.tier !== "free") {
        haptics.success();
        trackPaywall("paywall_restore_success", "restore", { resultTier: restored.tier });
        skipTrackedRef.current = true;
        onClose();
      } else {
        trackPaywall("paywall_restore_empty", "restore");
        setBillMsg(t("billing.nothingToRestore"));
      }
    } else {
      trackPaywall("paywall_restore_empty", "restore");
      setBillMsg(t("billing.nothingToRestore"));
    }
  };

  const storePriceFor = (key: Tier, iv: BillingInterval = interval) =>
    key === "free" ? null : storePrices?.[key as "plus" | "pro"]?.[iv];
  const fullPriceFor = (key: Tier, iv: BillingInterval = interval) =>
    storePriceFor(key, iv)?.price || (iv === "yearly" ? TIERS[key].priceYearly : TIERS[key].priceMonthly);
  const cardPriceFor = (key: Tier) =>
    interval === "yearly" ? storePriceFor(key, "yearly")?.pricePerMonth || yearlyPerMonth(key) : fullPriceFor(key, "monthly");
  const subscribePrice = `${fullPriceFor(picked)}${interval === "yearly" ? t("paywall.perYear") : t("paywall.perMonth")}`;
  const selectedPlan = storePriceFor(picked);
  const freeTrialDays = selectedPlan?.introPrice?.freeTrialDays || null;
  const freeTrialLabel = freeTrialDays ? t("billing.freeTrialDays", { days: freeTrialDays }) : "";
  const displayTrialDays = source === "referral_expired" ? eligibleTrialDaysForPaywall : trialDaysForPaywall;
  const displayedTrialDays = picked === "free"
    ? null
    : displayTrialDays(Capacitor.getPlatform(), interval, freeTrialDays);
  const displayedTrialLabel = displayedTrialDays ? t("billing.freeTrialDays", { days: displayedTrialDays }) : "";
  const hasFreeTrial = picked !== "free" && !!freeTrialDays;
  const storeSettings = storeSettingsLabel();
  const subscribeLabel = hasFreeTrial
    ? t("billing.startTrial", { trial: freeTrialLabel, price: subscribePrice })
    : t("billing.subscribe", { price: subscribePrice });
  const billingDisclosure = hasFreeTrial
    ? t("billing.trialDisclosure", { trial: freeTrialLabel, price: subscribePrice, store: storeSettings })
    : `${TIERS[picked].name} — ${subscribePrice}. Payment is charged at confirmation of purchase and renews automatically at the same price unless cancelled at least 24 hours before the period ends. Manage or cancel anytime in ${storeSettings}.`;
  const confirmCancel = () => {
    trackPaywall("paywall_navigate", "cancel_confirm", { action: "cancel_confirm", hasReason: !!cancelReason.trim() });
    cancelSubscription(cancelReason);
    setCancelReason("");
    setCancelOpen(false);
    haptics.warning();
    skipTrackedRef.current = true;
    onClose();
  };

  const closePaywall = (reason: string) => {
    if (!skipTrackedRef.current && tier === "free") {
      skipTrackedRef.current = true;
      trackPaywall("paywall_skip", reason, { reason });
    } else {
      trackPaywall("paywall_close", reason, { reason });
    }
    onClose();
  };

  return (
    <>
    <Sheet open={open} onClose={() => closePaywall("sheet_close")} title={t("paywall.title")} presentation="deliberate">
      <motion.div
        variants={paywallStagger}
        initial="hidden"
        animate={open ? "show" : "hidden"}
        className="pb-1"
      >
      {context ? (
        /* Feature-specific header: names exactly what the user just tried to do, what
           it does, and which plan unlocks it — so the pitch matches their situation. */
        <motion.div variants={paywallItem} transition={playfulSpring} className="rounded-2xl p-3.5 mb-4" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 26%, transparent)" }}>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 20%, transparent)" }}>
              <ShieldCheck size={14} color="var(--accent-soft)" />
            </span>
            <span className="text-[15px] font-bold leading-tight">{t(`paywall.ctx.${context}.title`)}</span>
            <span className="ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0" style={{ background: "var(--grad)", color: "#fff" }}>
              {t("paywall.ctxTag", { tier: TIERS[effectiveHighlight && effectiveHighlight !== "free" ? effectiveHighlight : "plus"].name })}
            </span>
          </div>
          <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{t(`paywall.ctx.${context}.body`)}</p>
        </motion.div>
      ) : (
        <motion.div variants={paywallItem} transition={playfulSpring} className="flex items-start gap-3 mb-4">
          <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <motion.span
              initial={{ rotate: -10, scale: 0.86 }}
              animate={{ rotate: 0, scale: 1 }}
              transition={{ ...playfulSpring, delay: 0.2 }}
              className="inline-flex"
            >
              <ShieldCheck size={22} color="var(--accent-soft)" />
            </motion.span>
          </div>
          <p className="text-[14px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{t("paywall.sub")}</p>
        </motion.div>
      )}

      {trustImportCount != null && (
        <motion.div variants={paywallItem} transition={playfulSpring} className="flex items-center justify-center gap-2 -mt-1 mb-4 text-[12.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>
          <BadgeCheck size={15} aria-hidden="true" />
          <span>{t("trust.importedThisMonth", { n: trustImportCount.toLocaleString() })}</span>
        </motion.div>
      )}

      {/* Proactive annual-upgrade nudge for active monthly subscribers — lifts LTV and cuts
          churn (annual retains far better than monthly). One tap switches the plan. */}
      {subscription?.status === "active" && subscription.interval === "monthly" && yearlySavingsPct(subscription.tier) > 0 && (
        <motion.div variants={paywallItem} transition={playfulSpring}>
        <Tap haptic="medium" onClick={() => { void switchToYearly(); }}
          className="w-full flex items-center gap-3 rounded-2xl p-3.5 mb-4 text-left"
          style={{ background: "var(--grad)", color: "#fff" }}>
          <BadgePercent size={18} className="shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-bold">{t("billing.annualNudge", { pct: yearlySavingsPct(subscription.tier) })}</div>
            <div className="text-[12px] opacity-90">{t("billing.annualNudgeCta")}</div>
          </div>
        </Tap>
        </motion.div>
      )}

      {/* monthly / yearly toggle */}
      <motion.div variants={paywallItem} transition={playfulSpring} className="flex gap-2 p-1 rounded-2xl mb-4" style={{ background: "var(--fill)" }}>
        {(["monthly", "yearly"] as const).map((iv) => {
          const active = interval === iv;
          return (
	            <Tap key={iv} haptic="selection" onClick={() => { if (iv !== interval) trackPaywall("paywall_navigate", `billing_${iv}`, { action: "billing_interval", value: iv }); setBilling(iv); }} className="flex-1 relative py-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5">
              {active && <motion.div layoutId="bill-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
              <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{t(`billing.${iv}`)}</span>
              {iv === "yearly" && yearlySavingsPct("plus") > 0 && (
                <span className="relative z-10 text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: active ? "rgba(255,255,255,0.22)" : "color-mix(in srgb, var(--accent) 18%, transparent)", color: active ? "#fff" : "var(--accent-soft)" }}>
                  −{yearlySavingsPct("plus")}%
                </span>
              )}
            </Tap>
          );
        })}
      </motion.div>

      {Capacitor.getPlatform() === "android" && displayedTrialDays && (
        <motion.div
          key={`android-trial-${interval}`}
          variants={paywallItem}
          transition={playfulSpring}
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 -mt-1 mb-4 text-[13px] font-bold"
          style={{ background: "color-mix(in srgb, var(--accent) 15%, transparent)", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 30%, transparent)" }}
        >
          <BadgeCheck size={15} />
          {t("billing.trialIncluded", { trial: displayedTrialLabel })}
        </motion.div>
      )}

      <div className="space-y-3 pb-2">
        {ORDER.map((key) => {
          const info = TIERS[key];
          const active = picked === key;
          const isCurrent = tier === key;
          const popular = key === "plus";
          const eligiblePlanTrialDays = key === "free" ? null : storePriceFor(key)?.introPrice?.freeTrialDays || null;
          const planTrialDays = key === "free"
            ? null
            : displayTrialDays(Capacitor.getPlatform(), interval, eligiblePlanTrialDays);
          const planTrialLabel = planTrialDays ? t("billing.freeTrialDays", { days: planTrialDays }) : "";
          return (
            <motion.div key={key} variants={paywallItem} transition={playfulSpring} whileTap={{ scale: 0.975 }}>
	              <Tap haptic="selection" onClick={() => { if (key !== picked) trackPaywall("paywall_navigate", `plan_${key}`, { action: "plan_select", value: key }); setPicked(key); }} className="w-full text-left rounded-3xl p-4 relative overflow-hidden block"
                style={{ background: active ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "var(--fill)", border: `1.5px solid ${active ? "var(--accent)" : "var(--card-border)"}` }}>
                {popular && <div className="absolute top-3 right-3 text-[10px] font-bold px-2 py-1 rounded-full inline-flex items-center gap-1" style={{ background: "var(--grad)", color: "#fff" }}><BadgeCheck size={10} /> {t("paywall.popular")}</div>}
                <div className="flex items-baseline justify-between pr-24">
                  <div className="flex items-center gap-2">
                    <span className="text-[17px] font-bold">{info.name}</span>
                    {isCurrent && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t("paywall.current")}</span>}
                  </div>
                </div>
                <div className="flex items-baseline gap-1 mt-1">
                  {key !== "free" && interval === "yearly" ? (
                    <>
                      <span className="text-2xl font-bold">{fullPriceFor(key, "yearly")}</span>
                      <span className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("paywall.perYear")}</span>
                    </>
                  ) : (
                    <>
                      <span className="text-2xl font-bold">{key === "free" ? info.priceMonthly : cardPriceFor(key)}</span>
                      <span className="text-[12px]" style={{ color: "var(--text-dim)" }}>{key === "free" ? "" : t("paywall.perMonth")}</span>
                    </>
                  )}
                </div>
                {key !== "free" && interval === "yearly" && (
                  <div className="text-[11.5px] mt-0.5 font-medium" style={{ color: "var(--text-dim)" }}>
                    {t("paywall.monthlyEquivalent", { price: cardPriceFor(key) })} · −{yearlySavingsPct(key)}%
                  </div>
                )}
                {planTrialDays && (
                  <div className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-lg text-[11.5px] font-bold"
                    style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>
                    <BadgeCheck size={13} />
                    {t("billing.trialIncluded", { trial: planTrialLabel })}
                  </div>
                )}
                <div className="text-[12.5px] mt-0.5 mb-3" style={{ color: "var(--text-dim)" }}>{t(info.tagline)}</div>
                <div className="space-y-1.5">
                  {info.perks.map((p) => (
                    <div key={p} className="flex items-center gap-2 text-[13px]">
                      <div className="w-4 h-4 rounded-full flex items-center justify-center shrink-0" style={{ background: active ? "var(--grad)" : "var(--fill-2)" }}>
                        <Check size={10} color={active ? "#fff" : "var(--text-dim)"} strokeWidth={3} />
                      </div>
                      {t(p)}
                    </div>
                  ))}
                </div>
              </Tap>
            </motion.div>
          );
        })}
      </div>

      <motion.div
        variants={paywallItem}
        transition={{ ...playfulSpring, delay: 0.24 }}
        className="sticky bottom-0 z-10 -mx-6 px-6 pt-3 pb-1"
        style={{ background: "var(--bg)", boxShadow: "0 -12px 24px color-mix(in srgb, var(--bg) 94%, transparent)" }}
      >
        {picked !== "free" && picked !== tier && (
          <div className="h-4 mb-1.5 flex items-center justify-center overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.span key={cmpIdx} initial={{ opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -7 }} transition={{ duration: 0.3 }}
                className="text-[12px] font-medium" style={{ color: "var(--accent-soft)" }}>
                {t(COMPARISONS[cmpIdx])}
              </motion.span>
            </AnimatePresence>
          </div>
        )}
        {picked === tier && picked !== "free" ? (
          <PrimaryButton disabled>{t("paywall.current")}</PrimaryButton>
        ) : (
          <PrimaryButton onClick={activate} loading={buying} disabled={buying}>
            <span className="inline-flex items-center gap-2 min-w-0">
              <Check size={16} />
              <span className="truncate">
                {subscribeLabel}
              </span>
            </span>
          </PrimaryButton>
        )}
        {billMsg && <p className="text-center text-[11.5px] mt-2" style={{ color: "var(--accent-soft)" }}>{billMsg}</p>}
        <p className="text-center text-[11.5px] mt-2" style={{ color: "var(--text-dim)" }}>
          {billingDisclosure}
        </p>
        <div className="mt-2 flex items-center justify-center gap-3 text-[11.5px] font-semibold">
	          <Tap haptic="light" onClick={() => { trackPaywall("paywall_navigate", "terms", { action: "terms" }); openExternalUrl(TERMS_URL); }} style={{ color: "var(--accent-soft)" }}>
            {t("settings.terms")}
          </Tap>
          <span style={{ color: "var(--text-dim)" }}>·</span>
	          <Tap haptic="light" onClick={() => { trackPaywall("paywall_navigate", "privacy", { action: "privacy" }); openExternalUrl(PRIVACY_URL); }} style={{ color: "var(--accent-soft)" }}>
            {t("settings.privacy")}
          </Tap>
        </div>
        {tier === "free" && (
	          <Tap haptic="light" onClick={() => closePaywall("continue_free")} className="w-full text-center text-[13px] font-semibold mt-3" style={{ color: "var(--text-dim)" }}>
            {t("common.continue")}
          </Tap>
        )}
        {mode === "revenuecat" && (
          <Tap haptic="light" onClick={restore} className="w-full text-center text-[12px] mt-2" style={{ color: "var(--accent-soft)" }}>
            {t("billing.restore")}
          </Tap>
        )}
        {subscription?.status === "active" && (
          <Tap haptic="light" onClick={beginCancel} className="w-full text-center text-[12px] mt-3" style={{ color: "#ff9b9b" }}>
            {t("billing.cancel")}
          </Tap>
        )}
      </motion.div>
      </motion.div>
    </Sheet>
    <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)} title={t("billing.cancelConfirmTitle")}>
        <div className="space-y-4 pb-2">
          {/* Save offer: a monthly subscriber about to cancel is offered the cheaper yearly
              plan instead — recovers voluntary churn using existing billing capability. */}
          {subscription?.status === "active" && subscription.interval === "monthly" && yearlySavingsPct(subscription.tier) > 0 && (
            <div className="rounded-2xl p-3.5" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)" }}>
              <div className="text-[14px] font-bold">{t("billing.saveOfferTitle")}</div>
              <div className="text-[12.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
                {t("billing.saveOfferBody", { pct: yearlySavingsPct(subscription.tier) })}
              </div>
              <div className="mt-3">
                <PrimaryButton onClick={() => { void switchToYearly(); }}>
                  {t("billing.saveOfferCta", { pct: yearlySavingsPct(subscription.tier) })}
                </PrimaryButton>
              </div>
            </div>
          )}
          <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{t("billing.cancelConfirmBody")}</p>
          <label className="block">
            <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("billing.cancelReason")}</div>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t("billing.cancelReasonPh")}
              rows={3}
              className="w-full rounded-2xl p-3 text-[14px] outline-none resize-none"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
            />
          </label>
          <div className="flex gap-3">
            <Tap haptic="light" onClick={() => setCancelOpen(false)} className="flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass">
              {t("billing.keepPlan")}
            </Tap>
            <div className="flex-1">
              <PrimaryButton onClick={confirmCancel}>{t("billing.confirmCancel")}</PrimaryButton>
            </div>
          </div>
        </div>
    </Sheet>
    </>
  );
}

function openExternalUrl(url: string) {
  try {
    const opened = window.open(url, "_blank");
    if (!opened) window.location.href = url;
  } catch {
    window.location.href = url;
  }
}
