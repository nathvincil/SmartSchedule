import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, BadgePercent, Check, ShieldCheck, Upload, X } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { Sheet, PrimaryButton, Tap, playfulSpring, spring } from "./ui";
import { TIERS, type Tier, yearlyPerMonth, yearlySavingsPct } from "../lib/tiers";
import { PAYWALL_CONTEXT_TIER, type PaywallContext } from "../lib/paywallContext";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { billingMode, eligibleTrialDaysForPaywall, getStorePlanPrices, getStoreUploadPackPrice, purchaseTier, purchaseUploadPack, restorePurchases, manageSubscription, trialDaysForPaywall, type StorePlanPrices } from "../lib/billing";
import { storeSettingsLabel } from "../lib/platformStore";
import type { BillingInterval } from "../lib/types";
import { trackAnalyticsEvent } from "../lib/analytics";
import { getTrustStats, visibleScheduleImportCount } from "../lib/trustStats";
import { usePriorityPanel } from "../lib/panelPriority";
import { notifyUploadAllowanceChanged } from "../lib/uploadCredits";
import { defaultRegionFromLocale } from "../lib/region";
import { pppMonthlyEquivalent, pppPriceFor, pppProfileForRegion, pppQuarterlyMonthlyEquivalent, pppUploadPackPriceForRegion } from "../lib/pppPricing";
import { ONBOARDING_PAYWALL_VERSION } from "../lib/onboardingFlow";
import { getPaywallComparisonAudience, type PaywallComparisonAudience } from "../lib/onboardingPaywall";
import CancellationFeedbackFields from "./CancellationFeedbackFields";
import { cancellationReasonLabelKey, submitCancellationFeedback, type CancellationFeedbackReasonCode } from "../lib/feedback";

const ORDER: Tier[] = ["plus", "pro"];
type CatalogState = "idle" | "loading" | "ready" | "error";
// Shuffling "it's cheaper than…" anchors — reframe the price against trivial daily spends.
const COMPARISONS: Record<PaywallComparisonAudience, string[]> = {
  student: ["paywall.cmpStudentValue", "paywall.cmpCoffee", "paywall.cmpSnack", "paywall.cmpRide", "paywall.cmpMovie"],
  work: ["paywall.cmpWorkValue", "paywall.cmpCoffeeDay", "paywall.cmpRide", "paywall.cmpDrink", "paywall.cmpSnack"],
  project: ["paywall.cmpProjectValue", "paywall.cmpCoffee", "paywall.cmpMovie", "paywall.cmpSnack", "paywall.cmpDrink"],
  family: ["paywall.cmpFamilyValue", "paywall.cmpCoffeeDay", "paywall.cmpSnack", "paywall.cmpRide", "paywall.cmpMovie"],
  general: ["paywall.cmpCoffeeDay", "paywall.cmpCoffee", "paywall.cmpSnack", "paywall.cmpDrink", "paywall.cmpRide", "paywall.cmpMovie"],
};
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

function scheduleSubscriptionReviewPrompt() {
  // Give StoreKit/Play's purchase sheet and this paywall time to dismiss first.
  // review.ts applies install-age, repeat-use, positive-outcome and frequency caps.
  if (Capacitor.isNativePlatform()) {
    window.setTimeout(() => {
      void import("../lib/review").then((review) => review.maybeRequestReviewAfterPositiveOutcome("subscription_started"));
    }, 1800);
  }
}

export default function Paywall({
  open,
  onClose,
  highlight,
  source = "other",
  context,
  initialInterval = "yearly",
  onboardingStatus = "none",
  onSuccess,
  intentId,
  onboardingRecommendation,
  comparisonAudience,
}: {
  open: boolean;
  onClose: () => void;
  highlight?: Tier;
  source?: string;
  initialInterval?: BillingInterval;
  /** Lets the onboarding offer describe the actual import state instead of
   * promising a finished week while processing is still running. */
  onboardingStatus?: "ready" | "uploading" | "error" | "none";
  /** Continue the originating task after a verified purchase succeeds. */
  onSuccess?: () => void;
  intentId?: string;
  /** The specific feature the user just tried to use — drives contextual copy that
   *  explains what's locked and what unlocking it gives, plus auto-selects the tier. */
  context?: PaywallContext;
  /** Personalizes the first post-preview offer without removing either plan. */
  onboardingRecommendation?: {
    tier: Exclude<Tier, "free">;
    context: PaywallContext;
  };
  /** Explicit during onboarding, before profile answers have been saved. */
  comparisonAudience?: PaywallComparisonAudience;
}) {
  const t = useT();
  const presentedOpen = usePriorityPanel(open, "paywall");
  const onboardingOffer = source === "onboarding";
  const savedPersona = useStore((s) => s.persona);
  const savedAreas = useStore((s) => s.areas);
  const comparisonKeys = COMPARISONS[comparisonAudience || getPaywallComparisonAudience(savedPersona, savedAreas)];
  // Onboarding calendar sync must also offer Pro's three-month plan. Other
  // calendar-sync prompts keep their focused Plus offer.
  const focusedPlusOffer = context === "calendarSync" && source !== "onboarding_calendar_preview";
  // When a feature context is given, the tier that unlocks it takes precedence so the
  // right plan is highlighted/pre-selected even if the call site didn't pass `highlight`.
  const contextTier: Tier | undefined = context ? PAYWALL_CONTEXT_TIER[context] : undefined;
  const effectiveHighlight = onboardingRecommendation?.tier || highlight || contextTier;
  const tier = useStore((s) => s.tier);
  const profileRegion = useStore((s) => s.userProfile.region);
  const pricingRegion = profileRegion || defaultRegionFromLocale();
  const pppProfile = pppProfileForRegion(pricingRegion);
  const subscription = useStore((s) => s.subscription);
  const subscribe = useStore((s) => s.subscribe);
  const applyStoreEntitlement = useStore((s) => s.applyStoreEntitlement);
  const cancelSubscription = useStore((s) => s.cancelSubscription);
  const changeInterval = useStore((s) => s.changeInterval);
  const [picked, setPicked] = useState<Tier>(effectiveHighlight && effectiveHighlight !== "free" ? effectiveHighlight : "plus");
  // Other upgrade surfaces keep their yearly default; onboarding can pass a
  // student-aware monthly default without hiding the yearly option.
  // NB: setter is NOT named setInterval — that shadows the global timer and was the
  // historical cause of the toggle silently failing to update the price.
  const [interval, setBilling] = useState<BillingInterval>(initialInterval);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelReasonCode, setCancelReasonCode] = useState<CancellationFeedbackReasonCode>();
  const [cancelFeedbackBusy, setCancelFeedbackBusy] = useState(false);
  const [cancelFeedbackError, setCancelFeedbackError] = useState("");
  const [buying, setBuying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [billMsg, setBillMsg] = useState("");
  const [showAllPerks, setShowAllPerks] = useState(false);
  const [storePrices, setStorePrices] = useState<StorePlanPrices | null>(null);
  const [catalogState, setCatalogState] = useState<CatalogState>("idle");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [cmpIdx, setCmpIdx] = useState(0);
  const [trustImportCount, setTrustImportCount] = useState<number | null>(null);
  const mode = billingMode();
  const [uploadPackPrice, setUploadPackPrice] = useState(() => pppUploadPackPriceForRegion(pricingRegion));
  const [uploadPackAvailable, setUploadPackAvailable] = useState(mode === "simulated");
  const [buyingUploadPack, setBuyingUploadPack] = useState(false);
  const [uploadPackMsg, setUploadPackMsg] = useState("");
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
        intentId,
        tier,
        highlight: highlight || "",
        source,
        paywallSource: source,
        paywallContext: context || "",
        picked,
        interval,
        billingMode: mode,
        paywallVariant: focusedPlusOffer ? "focused_plus_v2" : "standard",
        onboardingPaywallVersion: onboardingOffer ? ONBOARDING_PAYWALL_VERSION : "",
        onboardingRecommendation: onboardingRecommendation?.tier || "",
        onboardingFocus: onboardingRecommendation?.context || "",
        ...meta,
      },
    });
  };

  useEffect(() => {
    if (presentedOpen && !wasOpenRef.current) {
      skipTrackedRef.current = false;
      trackPaywall("paywall_view", highlight || picked);
    }
    wasOpenRef.current = presentedOpen;
  }, [presentedOpen, highlight, picked, tier, interval, mode, source]);

  // Rotate familiar price anchors, with onboarding answers choosing the audience set.
  useEffect(() => {
    if (!presentedOpen || focusedPlusOffer) return;
    setCmpIdx(0);
    const id = window.setInterval(() => setCmpIdx((i) => (i + 1) % comparisonKeys.length), 5500);
    return () => window.clearInterval(id);
  }, [focusedPlusOffer, presentedOpen, comparisonKeys]);

  useEffect(() => {
    if (presentedOpen && effectiveHighlight && effectiveHighlight !== "free") setPicked(effectiveHighlight);
  }, [effectiveHighlight, presentedOpen]);

  useEffect(() => {
    if (presentedOpen) {
      setBilling(initialInterval);
      setShowAllPerks(false);
    }
  }, [initialInterval, presentedOpen]);

  useEffect(() => {
    let cancelled = false;
    if (!presentedOpen || billingMode() !== "revenuecat") {
      setCatalogState("idle");
      return;
    }
    setCatalogState("loading");
    setStorePrices(null);
    getStorePlanPrices()
      .then((prices) => {
        if (cancelled) return;
        if (prices) {
          setStorePrices(prices);
          setCatalogState("ready");
          if (initialInterval === "quarterly" && !prices.pro?.quarterly?.price) setBilling("monthly");
        } else {
          if (initialInterval === "quarterly") setBilling("monthly");
          setCatalogState("error");
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (initialInterval === "quarterly") setBilling("monthly");
          setCatalogState("error");
        }
      });
    return () => { cancelled = true; };
  }, [catalogAttempt, presentedOpen]);

  useEffect(() => {
    let cancelled = false;
    const uploadLimitPaywall = presentedOpen && context === "uploadLimit" && tier === "free";
    if (!uploadLimitPaywall) {
      setUploadPackMsg("");
      setUploadPackAvailable(false);
      return;
    }
    setUploadPackPrice(pppUploadPackPriceForRegion(pricingRegion));
    setUploadPackAvailable(billingMode() === "simulated");
    getStoreUploadPackPrice().then((price) => {
      if (cancelled) return;
      if (price?.price) {
        setUploadPackPrice(price.price);
        setUploadPackAvailable(true);
      } else if (billingMode() !== "simulated") {
        setUploadPackMsg("The upload pack is not available from the store yet.");
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [context, presentedOpen, tier, pricingRegion]);

  useEffect(() => {
    let cancelled = false;
    if (!presentedOpen) return;
    getTrustStats().then((stats) => {
      if (!cancelled) setTrustImportCount(visibleScheduleImportCount(stats));
    }).catch(() => { /* trust stats never block the paywall */ });
    return () => { cancelled = true; };
  }, [presentedOpen]);

  // Store subscriptions are managed at their authoritative surface: App Store,
  // Google Play, or RevenueCat's web customer portal.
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
    trackPaywall("paywall_navigate", "cancel_open", { action: "cancel_open" });
    setCancelReason("");
    setCancelReasonCode(undefined);
    setCancelFeedbackError("");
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
      onSuccess?.();
      onClose();
      return;
    }
    setBuying(true);
    trackPaywall("paywall_purchase_start", picked);
    try {
      const res = await purchaseTier(picked as "plus" | "pro", interval);
      if (res.tier && res.tier !== "free") {
        window.dispatchEvent(new Event("fasti-anonymous-purchase-completed"));
        if (res.entitlement) applyStoreEntitlement(res.entitlement);
        else subscribe(res.tier as "plus" | "pro", interval); // fallback for non-store purchase providers
        haptics.success();
        trackPaywall("paywall_purchase_success", picked, { resultTier: res.tier });
        scheduleSubscriptionReviewPrompt();
        skipTrackedRef.current = true;
        onSuccess?.();
        onClose();
      } else if (res.cancelled) {
        trackPaywall("paywall_purchase_cancelled", picked);
      } else {
        trackPaywall("paywall_purchase_error", picked, { error: res.error || "billing_failed", errorCode: res.errorCode || "billing_failed" });
        setBillMsg(res.error || t("billing.failed"));
        haptics.error();
      }
    } finally {
      setBuying(false);
    }
  };

  const buyUploadPack = async () => {
    if (buyingUploadPack || !uploadPackAvailable || context !== "uploadLimit" || tier !== "free") return;
    trackPaywall("paywall_cta_click", "upload_pack", { action: "buy_upload_pack", price: uploadPackPrice });
    setUploadPackMsg("");
    setBuyingUploadPack(true);
    try {
      const result = await purchaseUploadPack({ pricingRegion });
      if (result.purchased) {
        window.dispatchEvent(new Event("fasti-anonymous-purchase-completed"));
        notifyUploadAllowanceChanged();
        haptics.success();
        trackPaywall("paywall_purchase_success", "upload_pack", { price: result.price || uploadPackPrice, simulated: !!result.simulated });
        setUploadPackMsg(t("uploadPack.success"));
        if (onSuccess) { skipTrackedRef.current = true; onSuccess(); onClose(); }
      } else if (!result.cancelled) {
        trackPaywall("paywall_purchase_error", "upload_pack", { error: result.error || "upload_pack_failed", errorCode: result.errorCode || "upload_pack_failed" });
        setUploadPackMsg(result.error || t("billing.failed"));
        haptics.error();
      }
    } finally {
      setBuyingUploadPack(false);
    }
  };

  const restore = async () => {
    if (restoring) return;
    setRestoring(true);
    setBillMsg("");
    try {
      trackPaywall("paywall_navigate", "restore", { action: "restore" });
      const restored = await restorePurchases();
      if (restored.entitlement) {
        applyStoreEntitlement(restored.entitlement);
        if (restored.entitlement.tier !== "free" || restored.entitlement.ownedThemes?.length) {
          haptics.success();
          trackPaywall("paywall_restore_success", "restore", { resultTier: restored.entitlement.tier, restoredThemes: restored.entitlement.ownedThemes?.length || 0 });
          skipTrackedRef.current = true;
          if (restored.entitlement.tier !== "free") onSuccess?.();
          onClose();
        } else {
          trackPaywall("paywall_restore_empty", "restore");
          setBillMsg(t("billing.nothingToRestore"));
        }
      } else {
        trackPaywall("paywall_restore_error", "restore", { error: restored.error || "restore_failed", errorCode: restored.errorCode || "restore_failed" });
        setBillMsg(restored.error || t("billing.nothingToRestore"));
        haptics.error();
      }
    } finally {
      setRestoring(false);
    }
  };

  const storePriceFor = (key: Tier, iv: BillingInterval = interval) =>
    key === "free" ? null : storePrices?.[key as "plus" | "pro"]?.[iv];
  const fullPriceFor = (key: Tier, iv: BillingInterval = interval) =>
    storePriceFor(key, iv)?.price || (key === "free"
      ? TIERS[key].priceMonthly
      : mode === "revenuecat" ? "—" : pppPriceFor(key, iv, pricingRegion));
  const cardPriceFor = (key: Tier) =>
    interval === "quarterly"
      ? storePriceFor(key, "quarterly")?.pricePerMonth || (mode === "revenuecat" ? "—" : pppQuarterlyMonthlyEquivalent(pricingRegion))
      : interval === "yearly"
      ? storePriceFor(key, "yearly")?.pricePerMonth || (key === "free" ? yearlyPerMonth(key) : mode === "revenuecat" ? "—" : pppMonthlyEquivalent(key, pricingRegion))
      : fullPriceFor(key, "monthly");
  const subscribePrice = `${fullPriceFor(picked)}${interval === "yearly" ? t("paywall.perYear") : interval === "quarterly" ? t("paywall.perQuarter") : t("paywall.perMonth")}`;
  const selectedPlan = storePriceFor(picked);
  const subscribeUnavailable = mode === "revenuecat" && picked !== "free" && !selectedPlan?.price;
  const catalogLoading = mode === "revenuecat" && catalogState === "loading";
  const catalogError = mode === "revenuecat" && catalogState === "error";
  const freeTrialDays = selectedPlan?.introPrice?.freeTrialDays || null;
  const freeTrialLabel = freeTrialDays ? t("billing.freeTrialDays", { days: freeTrialDays }) : "";
  const displayTrialDays = source === "referral_expired" ? eligibleTrialDaysForPaywall : trialDaysForPaywall;
  const displayedTrialDays = picked === "free"
    ? null
    : displayTrialDays(Capacitor.getPlatform(), interval, freeTrialDays);
  const displayedTrialLabel = displayedTrialDays ? t("billing.freeTrialDays", { days: displayedTrialDays }) : "";
  const hasFreeTrial = picked !== "free" && !!freeTrialDays;
  const storeSettings = storeSettingsLabel();
  const subscribeLabel = catalogLoading
    ? t("billing.loadingPrices")
    : catalogError
    ? t("billing.retryPrices")
    : subscribeUnavailable
    ? t("billing.failed")
    : hasFreeTrial
    ? t("billing.startTrial", { trial: freeTrialLabel, price: subscribePrice })
    : t("billing.subscribe", { price: subscribePrice });
  const billingDisclosure = hasFreeTrial
    ? t("billing.trialDisclosure", { trial: freeTrialLabel, price: subscribePrice, store: storeSettings })
    : t("billing.renewalDisclosure", { plan: TIERS[picked].name, price: subscribePrice, store: storeSettings });
  const primaryAction = () => {
    if (catalogError) {
      setCatalogAttempt((attempt) => attempt + 1);
      trackPaywall("paywall_catalog_retry", picked, { action: "retry_prices" });
      return;
    }
    void activate();
  };
  const quarterlyAvailable = mode !== "revenuecat" || !!storePrices?.pro?.quarterly?.price;
  const cancellationAlternative = subscription?.tier === "pro"
    ? { tier: "plus" as const, interval: "monthly" as const, body: t("billing.cancelAlternativeProBody") }
    : subscription?.tier === "plus" && quarterlyAvailable
      ? { tier: "pro" as const, interval: "quarterly" as const, body: t("billing.cancelAlternativeQuarterlyBody", { price: fullPriceFor("pro", "quarterly") }) }
      : null;
  const changePickedTier = (next: Tier) => {
    if (next === "plus" && interval === "quarterly") setBilling("monthly");
    setPicked(next);
  };
  const confirmCancel = async (skipFeedback = false) => {
    if (cancelFeedbackBusy) return;
    setCancelFeedbackError("");
    if (!skipFeedback && (cancelReasonCode || cancelReason.trim())) {
      setCancelFeedbackBusy(true);
      try {
        await submitCancellationFeedback({
          reasonCode: cancelReasonCode,
          reasonLabel: cancelReasonCode ? t(cancellationReasonLabelKey(cancelReasonCode)) : undefined,
          details: cancelReason,
        });
      } catch {
        setCancelFeedbackError(t("billing.cancelFeedbackFailed"));
        setCancelFeedbackBusy(false);
        return;
      }
      setCancelFeedbackBusy(false);
    }
    trackPaywall("paywall_navigate", "cancel_confirm", { action: "cancel_confirm", hasReason: !!cancelReason.trim() });
    setCancelReason("");
    setCancelReasonCode(undefined);
    if (storeManagedSubscription) {
      setCancelOpen(false);
      void openSubscriptionManagement();
      return;
    }
    cancelSubscription(cancelReason);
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
    <Sheet
      open={presentedOpen}
      onClose={() => closePaywall("sheet_close")}
      title={onboardingOffer ? t("billing.onboardingTitle") : t("paywall.title")}
      presentation="deliberate"
      fullScreen={onboardingOffer}
      headerAction={<Tap ariaLabel={t("common.close")} haptic="light" onClick={() => closePaywall("close_button")} className="w-11 h-11 -mt-2 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}><X size={18} /></Tap>}
    >
      <motion.div
        variants={paywallStagger}
        initial="hidden"
        animate={presentedOpen ? "show" : "hidden"}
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
          <div>
            <p className="text-[15px] font-bold leading-tight">{onboardingOffer
              ? onboardingStatus === "ready" ? t("onboard.value.unlockTitle") : onboardingStatus === "uploading" ? t("onboard.value.processingTitle") : t("onboard.value.unlockTitle")
              : t("paywall.sub")}</p>
            <p className="text-[13px] leading-relaxed mt-1" style={{ color: "var(--text-dim)" }}>
              {onboardingOffer
                ? onboardingStatus === "ready" || onboardingStatus === "none" ? t("onboard.value.unlockBody") : onboardingStatus === "uploading" ? t("onboard.value.processingBody") : t("onboard.value.failedBody")
                : t("paywall.sub")}
            </p>
          </div>
        </motion.div>
      )}

      {onboardingOffer && onboardingRecommendation && (
        <motion.div variants={paywallItem} transition={playfulSpring} className="rounded-2xl p-3.5 mb-4" style={{ background: "color-mix(in srgb, var(--accent) 9%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 22%, transparent)" }}>
          <div className="flex items-center gap-2 mb-1">
            <BadgeCheck size={15} color="var(--accent-soft)" />
            <span className="text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--accent-soft)" }}>{t("billing.onboardingRecommended")}</span>
          </div>
          <div className="text-[14px] font-bold leading-tight">{t(`paywall.ctx.${onboardingRecommendation.context}.title`)}</div>
          <div className="text-[12px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>{t(`paywall.ctx.${onboardingRecommendation.context}.body`)}</div>
        </motion.div>
      )}

      {onboardingOffer && (
        <motion.div variants={paywallItem} transition={playfulSpring} className="grid grid-cols-3 gap-2 mb-4">
          {["billing.onboarding.keep", "billing.onboarding.updates", "billing.onboarding.cancel"].map((key) => (
            <div key={key} className="rounded-2xl px-2 py-2.5 text-center text-[11px] font-semibold leading-tight" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
              <Check size={14} className="mx-auto mb-1" color="var(--accent-soft)" />
              {t(key)}
            </div>
          ))}
        </motion.div>
      )}

      {trustImportCount != null && (
        <motion.div variants={paywallItem} transition={playfulSpring} className="flex items-center justify-center gap-2 -mt-1 mb-4 text-[12.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>
          <BadgeCheck size={15} aria-hidden="true" />
          <span>{t("trust.importedThisMonth", { n: trustImportCount.toLocaleString() })}</span>
        </motion.div>
      )}

      {pppProfile.adjusted && (picked === "plus" || interval === "quarterly") && mode === "simulated" && (
        <motion.div variants={paywallItem} transition={playfulSpring} className="mb-4 rounded-xl px-3 py-2 text-center text-[12px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 10%, transparent)", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 22%, transparent)" }}>
          {t("billing.pppApplied", { region: pppProfile.region })}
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

      {/* Quarterly is a Pro-only, no-trial option. Never offer it if the platform
          catalog has not actually returned a priced product. */}
      <motion.div variants={paywallItem} transition={playfulSpring} className="flex gap-2 p-1 rounded-2xl mb-4" style={{ background: "var(--fill)" }}>
        {(["monthly", ...(!focusedPlusOffer && quarterlyAvailable ? ["quarterly" as const] : []), "yearly"] as BillingInterval[]).map((iv) => {
          const active = interval === iv;
          return (
	            <Tap key={iv} haptic="selection" onClick={() => { if (iv !== interval) trackPaywall("paywall_navigate", `billing_${iv}`, { action: "billing_interval", value: iv }); if (iv === "quarterly") setPicked("pro"); setBilling(iv); }} className="flex-1 relative py-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5">
              {active && <motion.div layoutId="bill-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
              <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{iv === "quarterly" && onboardingOffer ? t("billing.academicTerm") : t(`billing.${iv}`)}</span>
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
        {(focusedPlusOffer ? (["plus"] as Tier[]) : interval === "quarterly" ? (["pro"] as Tier[]) : ORDER).map((key) => {
          const info = TIERS[key];
          const active = picked === key;
          const isCurrent = tier === key;
          const popular = key === (onboardingRecommendation?.tier || "plus");
          const eligiblePlanTrialDays = key === "free" ? null : storePriceFor(key)?.introPrice?.freeTrialDays || null;
          const planTrialDays = key === "free"
            ? null
            : displayTrialDays(Capacitor.getPlatform(), interval, eligiblePlanTrialDays);
          const planTrialLabel = planTrialDays ? t("billing.freeTrialDays", { days: planTrialDays }) : "";
          return (
            <motion.div key={key} variants={paywallItem} transition={playfulSpring} whileTap={{ scale: 0.975 }}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => { if (key !== picked) trackPaywall("paywall_navigate", `plan_${key}`, { action: "plan_select", value: key }); changePickedTier(key); }}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (key !== picked) trackPaywall("paywall_navigate", `plan_${key}`, { action: "plan_select", value: key }); changePickedTier(key); } }}
                className="w-full text-left rounded-3xl p-4 relative overflow-hidden block"
                style={{ background: active ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "var(--fill)", border: `1.5px solid ${active ? "var(--accent)" : "var(--card-border)"}` }}>
                {popular && <div className="absolute top-3 right-3 text-[10px] font-bold px-2 py-1 rounded-full inline-flex items-center gap-1" style={{ background: "var(--grad)", color: "#fff" }}><BadgeCheck size={10} /> {t("paywall.recommended")}</div>}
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
                  ) : interval === "quarterly" && key === "pro" ? (
                    <>
                      <span className="text-2xl font-bold">{fullPriceFor(key, "quarterly")}</span>
                      <span className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("paywall.perQuarter")}</span>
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
                {key === "pro" && interval === "quarterly" && (
                  <div className="text-[11.5px] mt-0.5 font-medium" style={{ color: "var(--text-dim)" }}>
                    {t("billing.quarterlyMonthlyEquivalent", { price: cardPriceFor(key) })}
                  </div>
                )}
                {planTrialDays && (
                  <div className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-lg text-[11.5px] font-bold"
                    style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent-soft)" }}>
                    <BadgeCheck size={13} />
                    {t("billing.trialIncluded", { trial: planTrialLabel })}
                  </div>
                )}
                <div className="text-[12.5px] mt-0.5 mb-3" style={{ color: "var(--text-dim)" }}>{onboardingOffer || focusedPlusOffer ? t("billing.onboardingTagline") : t(info.tagline)}</div>
                <div className="space-y-1.5">
                  {(showAllPerks ? info.perks : info.perks.slice(0, context ? 3 : 4)).map((p) => (
                    <div key={p} className="flex items-center gap-2 text-[13px]">
                      <div className="w-4 h-4 rounded-full flex items-center justify-center shrink-0" style={{ background: active ? "var(--grad)" : "var(--fill-2)" }}>
                        <Check size={10} color={active ? "#fff" : "var(--text-dim)"} strokeWidth={3} />
                      </div>
                      {t(p)}
                    </div>
                  ))}
                </div>
                {!showAllPerks && info.perks.length > (context ? 3 : 4) && (
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); haptics.selection(); setShowAllPerks(true); }}
                    className="mt-3 min-h-11 w-full rounded-xl px-3 text-[12px] font-bold"
                    style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}
                  >
                    {t("paywall.seeAllFeatures", { count: info.perks.length })}
                  </button>
                )}
              </div>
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
        {!focusedPlusOffer && picked !== "free" && picked !== tier && (
          <div className="h-4 mb-1.5 flex items-center justify-center overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.span key={cmpIdx} initial={{ opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -7 }} transition={{ duration: 0.3 }}
                className="text-[12px] font-medium" style={{ color: "var(--accent-soft)" }}>
                {t(comparisonKeys[cmpIdx % comparisonKeys.length])}
              </motion.span>
            </AnimatePresence>
          </div>
        )}
        {picked === tier && picked !== "free" ? (
          <PrimaryButton disabled>{t("paywall.current")}</PrimaryButton>
        ) : (
          <PrimaryButton onClick={primaryAction} loading={buying || catalogLoading} disabled={buying || catalogLoading || (subscribeUnavailable && !catalogError)}>
            <span className="inline-flex items-center gap-2 min-w-0">
              <Check size={16} />
              <span className="truncate">
                {subscribeLabel}
              </span>
            </span>
          </PrimaryButton>
        )}
        {catalogError && <div className="mt-2 text-center text-[12px]" style={{ color: "var(--text-dim)" }}>{t("billing.pricesUnavailable")}</div>}
        {context === "uploadLimit" && tier === "free" && (
          <div className="mt-3 rounded-2xl p-3" style={{ background: "color-mix(in srgb, var(--accent) 9%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 24%, transparent)" }}>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl" style={{ background: "color-mix(in srgb, var(--accent) 18%, transparent)" }}>
                <Upload size={15} color="var(--accent-soft)" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-bold">{t("uploadPack.title")}</div>
                <div className="text-[11.5px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("uploadPack.body")}</div>
              </div>
            </div>
            <Tap haptic="medium" disabled={buyingUploadPack || !uploadPackAvailable} onClick={() => { void buyUploadPack(); }} className="mt-2.5 flex min-h-11 w-full items-center justify-center rounded-xl px-3 text-[13px] font-bold disabled:opacity-60" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}>
              {buyingUploadPack ? t("uploadPack.processing") : uploadPackAvailable ? t("uploadPack.cta", { price: uploadPackPrice }) : t("uploadPack.unavailable")}
            </Tap>
            {uploadPackMsg && <p className="mt-2 text-center text-[11.5px] leading-snug" style={{ color: "var(--accent-soft)" }}>{uploadPackMsg}</p>}
          </div>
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
            {t("billing.continueFree")}
          </Tap>
        )}
        {mode === "revenuecat" && (
          <Tap haptic="light" onClick={restore} disabled={restoring || buying || buyingUploadPack} aria-busy={restoring} className="w-full text-center text-[12px] mt-2 disabled:opacity-60" style={{ color: "var(--accent-soft)" }}>
            {Capacitor.isNativePlatform() ? t("billing.restore") : t("billing.syncPurchases")}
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
          {cancellationAlternative && (
            <div className="rounded-2xl p-3.5" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)" }}>
              <div className="text-[14px] font-bold">{t("billing.cancelAlternativeTitle")}</div>
              <p className="text-[12.5px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>{cancellationAlternative.body}</p>
              <div className="mt-3">
                <PrimaryButton onClick={() => {
                  trackPaywall("paywall_navigate", "cancel_alternative", { action: "cancel_alternative", targetTier: cancellationAlternative.tier, interval: cancellationAlternative.interval });
                  setPicked(cancellationAlternative.tier);
                  setBilling(cancellationAlternative.interval);
                  setCancelOpen(false);
                }}>
                  {t("billing.cancelAlternativeCta")}
                </PrimaryButton>
              </div>
            </div>
          )}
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
          <CancellationFeedbackFields
            reasonCode={cancelReasonCode}
            onReasonCodeChange={setCancelReasonCode}
            details={cancelReason}
            onDetailsChange={setCancelReason}
            disabled={cancelFeedbackBusy}
          />
          {cancelFeedbackError && (
            <div className="space-y-2" role="alert">
              <p className="text-[12px] leading-snug" style={{ color: "#ff6b6b" }}>{cancelFeedbackError}</p>
              <Tap haptic="light" onClick={() => void confirmCancel(true)} className="text-[12px] font-semibold underline" style={{ color: "var(--text-dim)" }}>
                {t("billing.cancelContinueWithoutFeedback")}
              </Tap>
            </div>
          )}
          <div className="flex gap-3">
            <Tap haptic="light" disabled={cancelFeedbackBusy} onClick={() => setCancelOpen(false)} className="flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass">
              {t("billing.keepPlan")}
            </Tap>
            <div className="flex-1">
              <PrimaryButton loading={cancelFeedbackBusy} onClick={() => void confirmCancel()}>{storeManagedSubscription ? t("billing.cancelContinueStore") : t("billing.confirmCancel")}</PrimaryButton>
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
