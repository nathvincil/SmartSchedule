import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { Capacitor } from "@capacitor/core";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { Sun, Moon, Smartphone, Palette, Check, Lock, ChevronRight, ChevronDown, Store, RefreshCw, XCircle, Shield, FileText, Info, LifeBuoy, UserX, Cake, Globe2, ThumbsUp, AlertTriangle, Trash2, Volume2, MessageSquarePlus, Sparkles, Search, BellRing, CalendarDays, UserRound, SlidersHorizontal, GraduationCap, Upload, type LucideIcon } from "lucide-react";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import { LANGS, LANG_META, type Lang } from "../lib/i18n";
import { ALL_ACCENTS, ACCENT_META, THEME_FALLBACK_PRICES, THEME_PRODUCT_IDS, TIERS, accentUnlocked, themeUpgradeTier, type Accent, type PurchasableTheme, type ThemeUpgradeTier, type Tier } from "../lib/tiers";
import { PrimaryButton, Sheet, Tap, spring } from "../components/ui";
import Paywall from "../components/Paywall";
import NotificationSettings from "../components/NotificationSettings";
import ReferralCard from "../components/ReferralCard";
import PermissionsSettings from "../components/PermissionsSettings";
import CalendarSyncSettings from "../components/CalendarSyncSettings";
import AccountSyncSettings from "../components/AccountSyncSettings";
import LmsConnectionsSettings from "../components/LmsConnectionsSettings";
import SocialProfileSettings from "../components/SocialProfileSettings";
import ClassScheduleSettings from "../components/ClassScheduleSettings";
import FeedbackSheet from "../components/FeedbackSheet";
import CancellationFeedbackFields from "../components/CancellationFeedbackFields";
import PomodoroSettings from "../components/PomodoroSettings";
import HomeWidgetSettings from "../components/HomeWidgetSettings";
import GuideCenter from "../components/tour/GuideCenter";
import ThemePreviewSheet, { ThemeTile } from "../components/ThemePreviewSheet";
import ThemeShopSheet from "../components/ThemeShopSheet";
import { useTour } from "../lib/tour/controller";
import { settingsSectionForTourAnchor } from "../lib/tour/flows";
import { haptics } from "../lib/haptics";
import { soundFeedback } from "../lib/soundFeedback";
import { billingMode, getBillingDiagnostics, getStorePlanPrices, getStoreThemePrices, getStoreUploadPackPrice, manageSubscription, purchaseTheme, type BillingDiagnostics, type StorePlanPrices, type StoreThemePrices } from "../lib/billing";
import { authErrorMessage, deleteCloudAccount, resetLocalAndCloudData, signInWithApple, signInWithGoogle, watchCloudUser } from "../lib/cloudSync";
import { hydrateSignedInAccount } from "../lib/accountHydration";
import { isOwnerDebugEmail, setDebugBillingTier } from "../lib/debugEntitlement";
import { friendlyApiError } from "../lib/apiErrors";
import { firebaseReady } from "../lib/firebase";
import { defaultRegionFromLocale, detectRegionFromLocation, regionLabel } from "../lib/region";
import type { PaywallContext } from "../lib/paywallContext";
import type { BillingInterval } from "../lib/types";
import { featuredThemesForShop } from "../lib/themeShop";
import { fetchUploadAllowance, UPLOAD_ALLOWANCE_CHANGED_EVENT, type UploadAllowance } from "../lib/uploadCredits";
import { startVisiblePolling } from "../lib/visiblePolling";
import { balancePollDelay } from "../lib/shareRefreshPolicy";
import { pppPriceFor, pppThemePriceFor, pppUploadPackPriceForRegion } from "../lib/pppPricing";
import { cancellationReasonLabelKey, submitCancellationFeedback, type CancellationFeedbackReasonCode } from "../lib/feedback";

// Debug tier switcher visibility: on in dev, or when VITE_DEBUG_TIERS=true in .env.local.
// Leave it unset for App Store / Play release builds.
const META_ENV = (import.meta as unknown as { env?: Record<string, string | undefined> & { DEV?: boolean } }).env || {};
const DEBUG_TIERS = !!META_ENV.DEV || META_ENV.VITE_DEBUG_TIERS === "true";
const APP_VERSION = (META_ENV.VITE_APP_VERSION as string) || "1.7.25";
const SHOW_BILLING_DIAGNOSTICS = DEBUG_TIERS || META_ENV.VITE_DEBUG_BILLING === "true";
const APPLE_SIGN_IN_AVAILABLE = Capacitor.getPlatform() === "ios" && META_ENV.VITE_ENABLE_APPLE_SIGN_IN !== "false";
const VISIBLE_ACCENT_COUNT = 6;
type SettingsNavigation = { id?: string; focus?: "themes" | "widgets"; theme?: Accent };
type SettingsScreenProps = { initialSection?: string; initialFocus?: "themes" | "widgets"; initialTheme?: Accent; onInitialNavigationHandled?: () => void; onOpenWebApp: () => void };
type SettingsCategory = "account" | "schedule" | "personalize" | "help";
function categoryForSettingsSection(id: string): SettingsCategory {
  if (["notifications", "calendarSync", "classSchedules", "focusTimer", "presets"].includes(id)) return "schedule";
  if (["personalization", "appearance", "feedback", "maps", "language", "temperature"].includes(id)) return "personalize";
  if (["guide", "about", "devBilling"].includes(id)) return "help";
  return "account";
}
const SETTINGS_DESTINATIONS: { id: string; title: string; detail: string; keywords: string; icon: LucideIcon }[] = [
  { id: "subscription", title: "Subscription & usage", detail: "Plan, billing, and monthly limits", keywords: "upgrade plus pro billing plan usage", icon: Sparkles },
  { id: "account", title: "Account & sync", detail: "Sign in, backup, and connected devices", keywords: "login cloud backup sign in account", icon: UserRound },
  { id: "schoolIntegrations", title: "School integrations", detail: "Coming soon: bring courses, assignments, and grades into Fasti", keywords: "school portal canvas brightspace moodle studium courses grades assignments coming soon", icon: GraduationCap },
  { id: "access", title: "App permissions", detail: "Calendar, notifications, location, and photos", keywords: "access permission privacy location camera", icon: Shield },
  { id: "notifications", title: "Notifications", detail: "Event reminders, check-ins, and summaries", keywords: "alerts reminder morning checkin", icon: BellRing },
  { id: "calendarSync", title: "Calendar sync", detail: "Connect and update your device calendar", keywords: "apple google calendar sync", icon: CalendarDays },
  { id: "classSchedules", title: "Class schedules", detail: "Rotation cycles, breaks, and school presets", keywords: "school term cycle rotation break schedule", icon: CalendarDays },
  { id: "focusTimer", title: "Pomodoro", detail: "Focus and break timer defaults", keywords: "timer focus study break", icon: BellRing },
  { id: "presets", title: "Planning presets", detail: "Sleep, study, work, and commute goals", keywords: "targets defaults work study sleep commute", icon: SlidersHorizontal },
  { id: "appearance", title: "Appearance & widgets", detail: "Theme, colors, and home-screen widgets", keywords: "dark light color theme widget", icon: Palette },
  { id: "language", title: "Language", detail: "Automatic or manual app language", keywords: "locale translation region", icon: Globe2 },
  { id: "temperature", title: "Temperature unit", detail: "Celsius (°C) / Fahrenheit (°F)", keywords: "weather temperature celsius fahrenheit météo température", icon: Globe2 },
  { id: "guide", title: "Guide", detail: "Replay feature walkthroughs", keywords: "help tutorial tour learn", icon: LifeBuoy },
  { id: "feedback", title: "Feedback & sounds", detail: "Product feedback, updates, and sound effects", keywords: "support request audio whats new", icon: MessageSquarePlus },
  { id: "about", title: "About & privacy", detail: "Support, legal, version, and account deletion", keywords: "terms privacy support delete version", icon: Info },
];

export default function SettingsScreen({ initialSection, initialFocus, initialTheme, onInitialNavigationHandled, onOpenWebApp }: SettingsScreenProps) {
  const t = useT();
  const {
    tier, language, themeMode, accent, ownedThemes, events, mapsProvider, subscription,
    goals, userProfile, sharingConfig,
    soundEffectsEnabled, languageAuto, whatsNewEnabled, temperatureUnit, setTemperatureUnit,
    setLanguage, setLanguageAuto, setThemeMode, setAccent, setOwnedThemes, setMapsProvider, setSoundEffectsEnabled, setWhatsNewEnabled, changeInterval, cancelSubscription, freshUsage, setGoals, setTier, setUserProfile,
  } = useStore();
  const usage = freshUsage();
  const limits = TIERS[tier].limits;
  const pricingRegion = userProfile.region || defaultRegionFromLocale();
  const mode = billingMode();
  const [paywall, setPaywall] = useState(false);
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [paywallHighlight, setPaywallHighlight] = useState<Tier | undefined>(undefined);
  const [paywallInterval, setPaywallInterval] = useState<BillingInterval>("yearly");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelReasonCode, setCancelReasonCode] = useState<CancellationFeedbackReasonCode>();
  const [cancelFeedbackBusy, setCancelFeedbackBusy] = useState(false);
  const [cancelFeedbackError, setCancelFeedbackError] = useState("");
  const [resetting, setResetting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState("");
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [debugTierBusy, setDebugTierBusy] = useState<Tier | null>(null);
  const [debugTierMsg, setDebugTierMsg] = useState("");
  const [themeShopOpen, setThemeShopOpen] = useState(false);
  const [themeShopFeaturedTheme, setThemeShopFeaturedTheme] = useState<Accent | null>(initialTheme || null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [themePrices, setThemePrices] = useState<StoreThemePrices | null>(null);
  const [planPrices, setPlanPrices] = useState<StorePlanPrices | null>(null);
  const [buyingTheme, setBuyingTheme] = useState<PurchasableTheme | null>(null);
  const [themePurchaseMsg, setThemePurchaseMsg] = useState("");
  const [themePreview, setThemePreview] = useState<Accent | null>(null);
  const [themeAuthBusy, setThemeAuthBusy] = useState<"apple" | "google" | null>(null);
  const [themeAuthError, setThemeAuthError] = useState("");
  const [appearanceView, setAppearanceView] = useState<"app" | "widgets">("app");
  const [settingsQuery, setSettingsQuery] = useState("");
  const [subscriptionPriceRevealed, setSubscriptionPriceRevealed] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>("account");
  const [uploadPackPrice, setUploadPackPrice] = useState(() => pppUploadPackPriceForRegion(pricingRegion));
  const [uploadAllowance, setUploadAllowance] = useState<UploadAllowance | null>(null);
  const signedIn = !!cloudUser;
  const ownerDebug = isOwnerDebugEmail(cloudUser?.email);
  const showTierSwitcher = DEBUG_TIERS || ownerDebug;
  const pppThemePrices = useMemo<StoreThemePrices>(() => Object.fromEntries(
    Object.entries(THEME_FALLBACK_PRICES).map(([theme]) => [theme, {
      price: pppThemePriceFor(theme as PurchasableTheme, pricingRegion),
      productIdentifier: THEME_PRODUCT_IDS[theme as PurchasableTheme],
    }]),
  ) as StoreThemePrices, [pricingRegion]);
  const visibleAccents = useMemo(() => featuredThemesForShop({
    region: userProfile.region,
    requestedTheme: themeShopFeaturedTheme,
    currentTheme: accent,
    limit: VISIBLE_ACCENT_COUNT,
  }), [accent, themeShopFeaturedTheme, userProfile.region]);

  const openSettingsSection = (detail: SettingsNavigation) => {
    const requestedId = detail.id?.trim();
    if (!requestedId) return;
    // Preserve old deep links now that Home Screen Widgets lives inside Appearance.
    const id = requestedId === "homeWidgets" ? "appearance" : requestedId;
    setSettingsCategory(categoryForSettingsSection(id));
    const focus = detail.focus || (requestedId === "homeWidgets" ? "widgets" : undefined);
    const state = useStore.getState();
    if (state.collapsedSettingsSections.includes(id)) state.toggleSettingsSection(id);
    window.setTimeout(() => {
      document.getElementById(`settings-section-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (id === "appearance") {
        setAppearanceView(focus === "widgets" ? "widgets" : "app");
      }
      if (id === "appearance" && focus === "themes") {
        setThemeShopFeaturedTheme(detail.theme || null);
        setThemeShopOpen(true);
        if (detail.theme) setThemePreview(detail.theme);
        window.setTimeout(() => document.getElementById("settings-theme-gallery")?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
      }
    }, 80);
  };

  useEffect(() => {
    const onOpenSection = (event: Event) => {
      openSettingsSection((event as CustomEvent<SettingsNavigation>).detail || {});
    };
    window.addEventListener("fasti-open-settings-section", onOpenSection);
    return () => window.removeEventListener("fasti-open-settings-section", onOpenSection);
  }, []);

  useEffect(() => {
    if (!initialSection) return;
    openSettingsSection({ id: initialSection, focus: initialFocus, theme: initialTheme });
    onInitialNavigationHandled?.();
  }, [initialSection, initialFocus, initialTheme, onInitialNavigationHandled]);

  useEffect(() => {
    let cancelled = false;
    if (mode !== "revenuecat") return;
    getStorePlanPrices().then((prices) => {
      if (!cancelled && prices) setPlanPrices(prices);
    }).catch(() => {});
    getStoreThemePrices().then((prices) => {
      if (!cancelled && prices) setThemePrices(prices);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [cloudUser?.uid, mode]);

  useEffect(() => {
    let cancelled = false;
    if (tier !== "free") {
      setUploadAllowance(null);
      return;
    }
    setUploadPackPrice(mode === "simulated" ? pppUploadPackPriceForRegion(pricingRegion) : "—");
    let purchaseAt = 0;
    const refresh = async () => {
      if (cancelled) return;
      await fetchUploadAllowance().then((allowance) => {
        if (!cancelled) setUploadAllowance(allowance);
      }).catch(() => {});
    };
    const poll = startVisiblePolling(refresh, {
      minMs: 120_000, maxMs: 120_000, delay: () => balancePollDelay(purchaseAt),
    });
    // The purchase flow emits this after success. Allow a bounded webhook catch-up
    // window; ordinary Settings visits and visibility changes use the slow rate.
    const onAllowanceChanged = () => {
      purchaseAt = Date.now();
      poll.trigger();
    };
    window.addEventListener(UPLOAD_ALLOWANCE_CHANGED_EVENT, onAllowanceChanged);
    getStoreUploadPackPrice().then((price) => {
      if (!cancelled && price?.price) setUploadPackPrice(price.price);
    }).catch(() => {});
    return () => {
      cancelled = true;
      window.removeEventListener(UPLOAD_ALLOWANCE_CHANGED_EVENT, onAllowanceChanged);
      poll.stop();
    };
  }, [tier, cloudUser?.uid, usage.uploads, pricingRegion, mode]);

  const buyTheme = async (theme: PurchasableTheme, appUserID = cloudUser?.uid) => {
    if (buyingTheme) return;
    if (mode === "revenuecat" && !appUserID) {
      setThemeAuthError("Sign in to keep this permanent theme linked to your Fasti account.");
      haptics.warning();
      return;
    }
    setBuyingTheme(theme);
    setThemePurchaseMsg("");
    try {
    const result = await purchaseTheme(theme, { appUserID, pricingRegion });
      if (result.ownedThemes?.length) {
        setOwnedThemes(Array.from(new Set([...ownedThemes, ...result.ownedThemes])));
        setAccent(theme);
        setThemePreview(null);
        haptics.success();
      } else if (!result.cancelled) {
        setThemePurchaseMsg(result.error || "We couldn't unlock that theme right now. Please try again.");
        haptics.error();
      }
    } catch (error) {
      setThemePurchaseMsg(error instanceof Error && error.message ? error.message : "We couldn't open the purchase right now. Please try again.");
      haptics.error();
    } finally {
      setBuyingTheme(null);
    }
  };

  const signInForThemePurchase = async (provider: "apple" | "google") => {
    if (!themePreview || themePreview === "default" || themePreview === "cofounder" || themeAuthBusy) return;
    const selectedTheme = themePreview as PurchasableTheme;
    setThemeAuthBusy(provider);
    setThemeAuthError("");
    setThemePurchaseMsg("");
    try {
      const user = provider === "apple" ? await signInWithApple() : await signInWithGoogle();
      const hydration = await hydrateSignedInAccount(user);
      if (hydration.stale) throw new Error("Your signed-in account changed before checkout. Please try again.");
      if (hydration.cloudError) throw hydration.cloudError;
      setCloudUser(user);
      await buyTheme(selectedTheme, user.uid);
    } catch (error) {
      setThemeAuthError(authErrorMessage(error, provider));
      haptics.error();
    } finally {
      setThemeAuthBusy(null);
    }
  };

  const openThemeUpgrade = (targetTier: ThemeUpgradeTier) => {
    setThemePreview(null);
    setThemeShopOpen(false);
    setPaywallContext(targetTier === "pro" ? "seasonalThemes" : "accents");
    setPaywall(true);
    haptics.selection();
  };

  const fmtLimit = (n: number) => (n < 0 ? t("settings.unlimited") : String(n));
  const storeManagedSubscription = subscription?.source === "store" || mode === "revenuecat";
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
  };
  const individualThemePurchaseAvailable = mode === "simulated"
    || Object.keys(themePrices || {}).length > 0;
  const themeCanBePurchased = (): boolean =>
    mode === "simulated" || mode === "revenuecat";
  const themeStorePrice = (theme: PurchasableTheme): string | undefined =>
    mode === "simulated"
      ? pppThemePriceFor(theme, pricingRegion)
      : themePrices?.[theme]?.price;
  const previewThemeUnlocked = themePreview ? accentUnlocked(themePreview, tier, ownedThemes) : false;
  const previewThemeCanPurchase = !!themePreview
    && themePreview !== "default"
    && themePreview !== "cofounder"
    && individualThemePurchaseAvailable
    && themeCanBePurchased()
    && (mode === "simulated" || !!themeStorePrice(themePreview as PurchasableTheme));
  const previewThemeRequiresAccount = previewThemeCanPurchase && mode === "revenuecat" && !signedIn;
  const previewThemePrice = themePreview && themePreview !== "default" && themePreview !== "cofounder"
    ? themeStorePrice(themePreview as PurchasableTheme)
    : undefined;
  const subscriptionIsPaidStoreAccess = !!subscription && subscription.source === "store" && tier !== "free";
  const subscriptionHasFutureDate = !!subscription && subscription.renewsAt > Date.now();
  const subscriptionStatusText = !subscription
    ? ""
    : subscription.status === "cancelled" && subscriptionHasFutureDate
      ? t("billing.cancelsOn", { date: dayjs(subscription.renewsAt).format("MMM D, YYYY") })
      : subscription.status === "cancelled" && subscriptionIsPaidStoreAccess
        ? t("billing.storeActive")
        : subscription.status === "cancelled"
          ? t("billing.cancelled")
          : subscriptionHasFutureDate
            ? t("billing.renews", { date: dayjs(subscription.renewsAt).format("MMM D, YYYY") })
            : subscriptionIsPaidStoreAccess
              ? t("billing.storeActive")
              : t("billing.renews", { date: dayjs(subscription.renewsAt).format("MMM D, YYYY") });
  const openSubscriptionManagement = async () => {
    const opened = await manageSubscription();
    if (!opened) { setPaywallContext(undefined); setPaywall(true); }
  };
  const changeBillingInterval = () => {
    if (storeManagedSubscription) {
      void openSubscriptionManagement();
      return;
    }
    if (!subscription) return;
    changeInterval(subscription.interval === "yearly" || subscription.interval === "quarterly" ? "monthly" : "yearly");
    haptics.impact("light");
  };
  const beginCancel = () => {
    setCancelReason("");
    setCancelReasonCode(undefined);
    setCancelFeedbackError("");
    setCancelOpen(true);
  };
  const resetAllData = async () => {
    if (resetting || !confirm(t("settings.resetData") + "?")) return;
    setResetting(true);
    try {
      await resetLocalAndCloudData();
      haptics.warning();
    } catch {
      haptics.error();
    } finally {
      setResetting(false);
    }
  };

  useEffect(() => watchCloudUser(setCloudUser), []);

  // Backfill region for users who completed onboarding before automatic
  // detection existed. This never prompts; it uses an existing location grant
  // or the device locale and leaves the value empty only when neither is known.
  useEffect(() => {
    if (userProfile.region) return;
    let cancelled = false;
    detectRegionFromLocation().then((result) => {
      if (!cancelled && result.region) setUserProfile({ region: result.region });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [setUserProfile, userProfile.region]);

  // Permanent, in-app account + data deletion (App Store / Play requirement: must be
  // initiable in-app, not via a web link). Deletes the cloud account when signed in,
  // then wipes everything on this device and drops back to onboarding.
  const deleteEverything = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteMsg("");
    try {
      if (firebaseReady && signedIn) {
        await deleteCloudAccount();
      }
      await resetLocalAndCloudData();
      haptics.success();
      // store.reset() set onboarded=false → the app unmounts Settings into onboarding.
    } catch (err) {
      setDeleteMsg(friendlyApiError(err, t));
      haptics.error();
      setDeleting(false);
    }
  };

  const localizedPlanPrice = (targetTier: Exclude<Tier, "free">, interval: BillingInterval) =>
    planPrices?.[targetTier]?.[interval]?.price || (mode === "revenuecat" ? "—" : pppPriceFor(targetTier, interval, pricingRegion));
  const quarterlyPlanAvailable = mode !== "revenuecat" || !!planPrices?.pro?.quarterly?.price;
  const cancellationAlternative = subscription?.tier === "pro"
    ? { tier: "plus" as const, interval: "monthly" as const, body: t("billing.cancelAlternativeProBody") }
    : subscription?.tier === "plus" && quarterlyPlanAvailable
      ? { tier: "pro" as const, interval: "quarterly" as const, body: t("billing.cancelAlternativeQuarterlyBody", { price: localizedPlanPrice("pro", "quarterly") }) }
      : null;
  const currentPlanLabel = subscription?.interval === "quarterly"
    ? t("billing.academicTerm")
    : TIERS[tier].name;
  const settingsMatches = useMemo(() => {
    const needle = settingsQuery.trim().toLowerCase();
    if (!needle) return [];
    return SETTINGS_DESTINATIONS.filter((item) => `${item.title} ${item.detail} ${item.keywords}`.toLowerCase().includes(needle));
  }, [settingsQuery]);
  const switchDebugTier = async (nextTier: Tier) => {
    if (debugTierBusy) return;
    setDebugTierMsg("");
    if (ownerDebug && cloudUser) {
      setDebugTierBusy(nextTier);
      try {
        const status = await setDebugBillingTier(nextTier, cloudUser);
        setTier(status.tier);
        setDebugTierMsg(`Server debug tier: ${TIERS[status.tier].name}`);
        haptics.success();
      } catch (err) {
        setDebugTierMsg(friendlyApiError(err, t));
        haptics.error();
      } finally {
        setDebugTierBusy(null);
      }
      return;
    }
    setTier(nextTier);
    haptics.success();
  };

  return (
    <div className="app-page app-page-wide">
      <div className="mb-6">
        <h1 className="text-[28px] font-bold tracking-tight leading-none">{t("settings.title")}</h1>
        <p className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("settings.subtitle")}</p>
      </div>

      <div className="mb-6 space-y-3">
        <label className="glass flex min-h-12 items-center gap-3 rounded-2xl px-4" aria-label={t("ui.searchSettings")}>
          <Search size={18} color="var(--text-dim)" className="shrink-0" />
          <input
            value={settingsQuery}
            onChange={(event) => setSettingsQuery(event.target.value)}
            placeholder={t("ui.searchSettings")}
            className="min-w-0 flex-1 bg-transparent py-3 text-[14px] outline-none placeholder:text-[var(--text-dim)]"
          />
          {settingsQuery && <Tap ariaLabel="Clear settings search" haptic="light" onClick={() => setSettingsQuery("")} className="h-9 w-9 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}><XCircle size={16} /></Tap>}
        </label>

        {settingsQuery.trim() ? (
          <div className="glass overflow-hidden rounded-3xl" aria-live="polite">
            {settingsMatches.length ? settingsMatches.map((item, index) => {
              const Icon = item.icon;
              return (
                <Tap
                  key={item.id}
                  haptic="light"
                  onClick={() => { setSettingsQuery(""); openSettingsSection({ id: item.id }); }}
                  className="flex min-h-[62px] w-full items-center gap-3 px-4 py-3 text-left"
                  style={{ borderTop: index ? "1px solid var(--card-border)" : undefined }}
                >
                  <span className="h-10 w-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}><Icon size={18} color="var(--accent-soft)" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{item.title}</span>
                    <span className="block truncate text-[11.5px]" style={{ color: "var(--text-dim)" }}>{item.detail}</span>
                  </span>
                  <ChevronRight size={17} color="var(--text-dim)" />
                </Tap>
              );
            }) : <div className="p-5 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("ui.noMatchingSetting")}</div>}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {[
              { category: "account" as const, id: "subscription", title: "Account & plan", detail: "Billing and sync", icon: UserRound, color: "#60a5fa" },
              { category: "schedule" as const, id: "notifications", title: "Schedule & alerts", detail: "Reminders and calendar", icon: BellRing, color: "#fb923c" },
              { category: "personalize" as const, id: "appearance", title: "Personalize", detail: "Themes and widgets", icon: Palette, color: "#ec4899" },
              { category: "help" as const, id: "guide", title: "Help & about", detail: "Guides and support", icon: LifeBuoy, color: "#34d399" },
            ].map(({ category, id, title, detail, icon: Icon, color }) => {
              const active = settingsCategory === category;
              return (
              <Tap key={id} haptic="light" ariaPressed={active} onClick={() => { setSettingsCategory(category); haptics.selection(); }} className="min-h-[98px] rounded-3xl p-4 text-left" style={{ background: active ? "color-mix(in srgb, var(--accent) 11%, var(--card))" : "var(--card)", border: active ? "1px solid color-mix(in srgb, var(--accent) 44%, var(--card-border))" : "1px solid var(--card-border)", boxShadow: active ? "0 10px 26px -22px var(--accent)" : undefined }}>
                <span className="h-9 w-9 rounded-xl flex items-center justify-center" style={{ background: `color-mix(in srgb, ${color} 16%, var(--fill))` }}><Icon size={17} color={color} /></span>
                <span className="mt-2 block text-[13.5px] font-bold">{title}</span>
                <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-dim)" }}>{detail}</span>
              </Tap>
              );
            })}
          </div>
        )}
      </div>

      {/* Account / plan hero */}
      {settingsCategory === "account" && (
      <Section id="subscription" title={t("settings.subscription")}>
        <Tap haptic="light" data-tour="tour-settings-subscription-card" onClick={() => { setPaywallContext(undefined); setPaywall(true); }} className="w-full">
          <div className="relative overflow-hidden rounded-[28px] p-5" style={{ background: "var(--grad)" }}>
            <div className="absolute -right-8 -top-10 w-36 h-36 rounded-full" style={{ background: "rgba(255,255,255,0.14)" }} />
            <div className="relative flex items-center gap-3.5">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 text-2xl font-black text-white" style={{ background: "rgba(255,255,255,0.22)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.25)" }}>
                {TIERS[tier].name.charAt(0)}
              </div>
              <div className="flex-1 min-w-0 text-left">
                <div className="text-[11px] uppercase tracking-[0.14em] font-bold" style={{ color: "rgba(255,255,255,0.82)" }}>
                  {t("settings.currentPlan")}
                </div>
                <div className="text-[22px] font-bold text-white leading-tight">{currentPlanLabel}</div>
                {subscription?.interval === "quarterly" && <div className="text-[12.5px]" style={{ color: "rgba(255,255,255,0.85)" }}>{TIERS[tier].name}</div>}
              </div>
            </div>
            <div className="relative mt-4 flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-[13px] font-bold text-white" style={{ background: "rgba(255,255,255,0.18)" }}>
              {tier === "free" ? t("settings.upgrade") : t("settings.manage")} <ChevronRight size={15} />
            </div>
          </div>
        </Tap>

        <Tap haptic="medium" onClick={onOpenWebApp} className="mt-3 flex w-full items-center gap-3 rounded-3xl p-4 text-left" style={{ background: "linear-gradient(135deg, color-mix(in srgb, #38bdf8 14%, var(--card)), color-mix(in srgb, var(--accent) 10%, var(--card)))", border: "1px solid color-mix(in srgb, #38bdf8 35%, var(--card-border))" }}>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl" style={{ background: "color-mix(in srgb, #38bdf8 18%, transparent)" }}>
            <Globe2 size={19} color="#38bdf8" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-bold">{t("settings.webAccess")}</span>
            <span className="mt-0.5 block text-[12px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("settings.webAccessSub")}</span>
          </span>
          <ChevronRight size={17} color="#38bdf8" />
        </Tap>

        {tier === "free" && (
          <Tap haptic="medium" onClick={() => { setPaywallContext("uploadLimit"); setPaywall(true); }} className="mt-3 flex w-full items-center gap-3 rounded-3xl p-4 text-left" style={{ background: "color-mix(in srgb, var(--accent) 9%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 28%, var(--card-border))" }}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl" style={{ background: "color-mix(in srgb, var(--accent) 18%, transparent)" }}>
              <Upload size={18} color="var(--accent-soft)" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-bold">{t("uploadPack.title")}</span>
              <span className="mt-0.5 block text-[12px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("uploadPack.cta", { price: uploadPackPrice })}</span>
            </span>
            <ChevronRight size={17} color="var(--accent-soft)" />
          </Tap>
        )}

        {/* billing details */}
        {subscription && (
          <div className="glass rounded-3xl p-4 mt-3">
            <div>
              <Tap
                haptic="light"
                onClick={() => setSubscriptionPriceRevealed((shown) => !shown)}
                ariaExpanded={subscriptionPriceRevealed}
                ariaLabel={t(subscriptionPriceRevealed ? "billing.hidePrice" : "billing.showPrice")}
                className="w-full flex items-center justify-between text-left"
              >
                <div>
                <div className="text-[13px] font-semibold">
                  {t(subscription.interval === "yearly" ? "billing.billedYearly" : subscription.interval === "quarterly" ? "billing.academicTerm" : "billing.billedMonthly")}
                </div>
                <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>
                  {subscriptionStatusText}
                </div>
                </div>
                <div className="flex items-center gap-2">
                  {subscriptionPriceRevealed && <span className="text-[15px] font-bold">{localizedPlanPrice(subscription.tier, subscription.interval)}</span>}
                  <ChevronDown size={15} className={`transition-transform ${subscriptionPriceRevealed ? "rotate-180" : ""}`} style={{ color: "var(--text-dim)" }} />
                </div>
              </Tap>
              {subscriptionPriceRevealed && subscription.interval === "quarterly" && (
                <div className="text-[11px] mt-1" style={{ color: "var(--text-dim)" }}>{t("billing.billedQuarterly")}</div>
              )}
            </div>
            {subscription.status === "active" && (
              <div className="flex gap-2 mt-3">
                <Tap haptic="light" onClick={changeBillingInterval}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                  <RefreshCw size={13} /> {t(subscription.interval === "yearly" || subscription.interval === "quarterly" ? "billing.switchMonthly" : "billing.switchYearly")}
                </Tap>
                <Tap haptic="heavy" onClick={beginCancel}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold" style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b" }}>
                  <XCircle size={13} /> {t("billing.cancel")}
                </Tap>
              </div>
            )}
          </div>
        )}

        {/* usage meters */}
        <div className="glass rounded-3xl p-4 mt-3 space-y-3.5">
          <div className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>
            {t("settings.usage")}
          </div>
          {tier === "free" && uploadAllowance ? (
            <div className="flex items-center justify-between rounded-2xl px-3 py-2.5" style={{ background: "var(--fill)" }}>
              <span className="text-[13px]">{t("settings.uploadsUsed")}</span>
              <span className="text-[12px] font-semibold tabular-nums" style={{ color: uploadAllowance.available === 0 ? "#ff6b6b" : "var(--text-dim)" }}>
                <AnimatedRemaining value={uploadAllowance.available} copy={t("uploadPack.remaining", { n: "__FASTI_COUNT__" })} />
              </span>
            </div>
          ) : tier !== "free" ? (
            <Meter label={t("settings.uploadsUsed")} used={usage.uploads} limit={limits.uploadsPerMonth} fmtLimit={fmtLimit} />
          ) : (
            <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{t("settings.uploadsUsed")}: {t("uploadPack.body")}</div>
          )}
          <Meter label={t("settings.aiUsed")} used={usage.aiAsks} limit={limits.aiAsksPerMonth} fmtLimit={fmtLimit} />
          <Meter label={t("settings.eventsUsed")} used={events.length} limit={limits.activeEvents} fmtLimit={fmtLimit} />
        </div>
      </Section>
      )}

      {/* Developer-only tier switcher. In production, only the owner debug account sees
          the server-backed version; dev builds still get the local override. */}
      {settingsCategory === "account" && showTierSwitcher && (
        <Section id="devTierOverride" title={ownerDebug ? "Owner · Subscription tester" : "Developer · Tier override"}>
          <div className="glass rounded-3xl p-3">
            <div className="flex gap-2">
              {(["free", "plus", "pro"] as Tier[]).map((tt) => {
                const active = tier === tt;
                return (
                  <Tap key={tt} haptic="selection" disabled={!!debugTierBusy} onClick={() => { void switchDebugTier(tt); }}
                    className="flex-1 py-2.5 rounded-2xl text-[13px] font-semibold capitalize"
                    style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)", opacity: debugTierBusy && debugTierBusy !== tt ? 0.55 : 1 }}>
                    {debugTierBusy === tt ? "Saving..." : TIERS[tt].name}
                  </Tap>
                );
              })}
            </div>
            <p className="text-[11px] mt-2 px-1" style={{ color: "var(--text-dim)" }}>
              {ownerDebug
                ? "Saved on the server for this account. Web access and cloud sync stay available while you test Free, Plus, or Pro."
                : "Debug only — bypasses billing. Hidden in release builds (unset VITE_DEBUG_TIERS)."}
            </p>
            {debugTierMsg && (
              <p className="text-[11px] mt-2 px-1" style={{ color: debugTierMsg.includes("Could not") || debugTierMsg.includes("failed") ? "#ff9b9b" : "var(--accent-soft)" }}>
                {debugTierMsg}
              </p>
            )}
          </div>
        </Section>
      )}

      {/* Invite & earn (referral) */}
      {settingsCategory === "account" && (
      <Section id="referral" title={t("settings.inviteEarn")}>
        <ReferralCard />
      </Section>
      )}

      {/* Access / permissions */}
      {settingsCategory === "account" && <div id="settings-section-access" className="scroll-mt-6"><PermissionsSettings /></div>}

      {/* Notifications */}
      {settingsCategory === "schedule" && <div id="settings-section-notifications" className="scroll-mt-6"><NotificationSettings /></div>}

      {/* Device calendar sync */}
      {settingsCategory === "schedule" && <div id="settings-section-calendarSync" className="scroll-mt-6"><CalendarSyncSettings /></div>}

      {/* Guides — replay any interactive walkthrough */}
      {settingsCategory === "help" && (
      <Section id="guide" title={t("settings.guide")} tourAnchor="tour-settings-guide">
        <GuideCenter />
      </Section>
      )}

      {/* Account sync */}
      {settingsCategory === "account" && <AccountSyncSettings />}

      {/* School platform connections */}
      {settingsCategory === "account" && (
        <Section id="schoolIntegrations" title={t("settings.schoolIntegrations")}>
          <LmsConnectionsSettings />
        </Section>
      )}

      {settingsCategory === "account" && sharingConfig?.sharing.enabled && signedIn && (
        <Section id="socialProfile" title={t("people.profile.title")}>
          <SocialProfileSettings user={cloudUser} />
        </Section>
      )}

      {/* Presets */}
      {settingsCategory === "schedule" && (
      <Section id="classSchedules" title={t("schedule.title")}>
        <ClassScheduleSettings />
      </Section>
      )}

      {settingsCategory === "schedule" && (
      <Section id="focusTimer" title={t("pomodoro.settingsSection")}>
        <PomodoroSettings />
      </Section>
      )}

      {/* Presets */}
      {settingsCategory === "schedule" && (
      <Section id="presets" title={t("settings.presets")}>
        <div className="glass rounded-3xl p-4 space-y-4">
          <div>
            <div className="text-[14px] font-semibold">{t("settings.presetsTitle")}</div>
            <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("settings.presetsSub")}</div>
          </div>
          <NumberField label={t("onboard.sleepTarget")} value={goals.sleepTarget} suffix="h" step={0.5} onChange={(sleepTarget) => setGoals({ sleepTarget })} />
          <NumberField label={t("onboard.studyTarget")} value={goals.studyTarget} suffix="h" step={1} onChange={(studyTarget) => setGoals({ studyTarget })} />
          <NumberField label={t("onboard.maxWorkHours")} value={goals.maxWorkHours} suffix="h" step={1} onChange={(maxWorkHours) => setGoals({ maxWorkHours })} />
          <NumberField label={t("onboard.commuteBuffer")} value={goals.commuteBuffer} suffix="m" step={5} onChange={(commuteBuffer) => setGoals({ commuteBuffer })} />
        </div>
      </Section>
      )}

      {/* Personalization */}
      {settingsCategory === "personalize" && (
      <Section id="personalization" title={t("settings.personalization")}>
        <div className="glass rounded-3xl p-4 space-y-4">
          <div>
            <div className="text-[14px] font-semibold">{t("settings.birthdayRegion")}</div>
            <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
              {t("settings.birthdaySub")}
            </div>
          </div>
          <ProfileField
            icon={Cake}
            color="#f472b6"
            label={t("settings.birthday")}
            type="date"
            value={userProfile.birthday || ""}
            onChange={(birthday) => setUserProfile({ birthday })}
          />
          <ProfileRegionField value={userProfile.region || ""} onChange={(region) => setUserProfile({ region })} />
        </div>
      </Section>
      )}

      {/* Appearance */}
      {settingsCategory === "personalize" && (
      <Section id="appearance" title={t("settings.appearance")}>
        <div className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-2xl border" style={{ background: "var(--fill)", borderColor: "var(--card-border)" }} role="tablist" aria-label={t("settings.appearance")}>
          {([
            { id: "app", label: t("settings.appAppearance"), Icon: Palette },
            { id: "widgets", label: t("settings.homeScreenWidgets"), Icon: Smartphone },
          ] as const).map(({ id, label, Icon }) => {
            const active = appearanceView === id;
            return (
              <Tap
                key={id}
                role="tab"
                haptic="selection"
                ariaLabel={label}
                ariaPressed={active}
                ariaControls={`appearance-view-${id}`}
                onClick={() => setAppearanceView(id)}
                className="relative min-h-11 px-2 rounded-xl flex items-center justify-center gap-1.5 text-[12px] font-semibold text-center"
              >
                {active && <motion.div layoutId="appearance-view-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
                <Icon size={15} className="relative z-10 shrink-0" color={active ? "#fff" : "var(--text-dim)"} />
                <span className="relative z-10 leading-tight" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{label}</span>
              </Tap>
            );
          })}
        </div>

        <AnimatePresence initial={false} mode="wait">
          {appearanceView === "app" ? (
            <motion.div key="appearance-app" id="appearance-view-app" role="tabpanel" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
              <div className="glass rounded-3xl p-4">
          <div className="text-[13px] font-semibold mb-3">{t("settings.mode")}</div>
          <div className="flex gap-2 p-1 rounded-2xl mb-5" style={{ background: "var(--fill)" }}>
            {(["light", "dark", "system"] as const).map((m) => {
              const active = themeMode === m;
              const Icon = m === "light" ? Sun : m === "dark" ? Moon : Smartphone;
              return (
                <Tap key={m} haptic="selection" onClick={() => { setThemeMode(m); haptics.impact("light"); }}
                  className="flex-1 relative py-2.5 rounded-xl flex items-center justify-center gap-1.5 text-[13px] font-semibold">
                  {active && <motion.div layoutId="mode-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
                  <Icon size={15} className="relative z-10" color={active ? "#fff" : "var(--text-dim)"} />
                  <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{t(`settings.${m}`)}</span>
                </Tap>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="text-[13px] font-semibold">{t("settings.accent")}</div>
          </div>
          <div className="text-[12px] leading-snug mb-3" style={{ color: "var(--text-dim)" }}>
            Plus includes every evergreen theme. Pro also includes every seasonal, holiday, and event drop. Anyone can permanently unlock a theme here and use it across signed-in devices.
          </div>
          <div id="settings-theme-gallery" className="grid grid-cols-3 gap-2.5 scroll-mt-6">
            {visibleAccents.map((a) => (
              <AccentSwatch key={a} accent={a} active={accent === a} unlocked={accentUnlocked(a, tier, ownedThemes)}
                onPick={() => {
                  setThemePreview(a);
                  haptics.selection();
                }} />
            ))}
          </div>
          {ALL_ACCENTS.length > VISIBLE_ACCENT_COUNT && (
            <div className="mt-4">
              <Tap
                haptic="selection"
                onClick={() => {
                  setThemeShopFeaturedTheme(null);
                  setThemeShopOpen(true);
                }}
                className="w-full h-11 px-4 rounded-2xl flex items-center justify-center gap-2 text-[13px] font-semibold"
                style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}
              >
                <Store size={16} />
                <span>{t("ui.openThemeShop")}</span>
                <ChevronRight size={15} />
              </Tap>
            </div>
          )}
          {themePurchaseMsg && <div className="mt-3 text-center text-[12px] leading-snug" style={{ color: "#ff9b9b" }}>{themePurchaseMsg}</div>}
              </div>
            </motion.div>
          ) : (
            <motion.div key="appearance-widgets" id="appearance-view-widgets" role="tabpanel" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
              <HomeWidgetSettings appAccent={accent} tier={tier} ownedThemes={ownedThemes} />
            </motion.div>
          )}
        </AnimatePresence>
      </Section>
      )}

      {settingsCategory === "personalize" && (
      <Section id="feedback" title={t("settings.feedback")}>
        <Group>
          <LinkRow icon={MessageSquarePlus} color="#f5a623" label={t("settings.sendFeedback")} onClick={() => setFeedbackOpen(true)} />
          <RowDivider />
          <DockToggleRow
            icon={Sparkles}
            color="#8b5cf6"
            label={t("settings.whatsNew")}
            sub={t("settings.whatsNewSub")}
            active={whatsNewEnabled}
            onClick={() => {
              setWhatsNewEnabled(!whatsNewEnabled);
              haptics.selection();
            }}
          />
          <RowDivider />
          <DockToggleRow
            icon={Volume2}
            color="#22c55e"
            label={t("settings.soundEffects")}
            sub={t("settings.soundEffectsSub")}
            active={soundEffectsEnabled}
            onClick={() => {
              const next = !soundEffectsEnabled;
              setSoundEffectsEnabled(next);
              haptics.selection();
              if (next) window.setTimeout(() => soundFeedback.selection(), 0);
            }}
          />
        </Group>
      </Section>
      )}

      {/* Maps */}
      {settingsCategory === "personalize" && (
      <Section id="maps" title={t("maps.provider")}>
        <div className="glass rounded-3xl p-2 flex gap-2">
          {(["auto", "apple", "google"] as const).map((mp) => {
            const active = mapsProvider === mp;
            const label = mp === "auto" ? t("maps.auto") : mp === "apple" ? t("maps.apple") : t("maps.google");
            return (
              <Tap key={mp} haptic="selection" onClick={() => { setMapsProvider(mp); haptics.impact("light"); }}
                className="flex-1 relative py-2.5 rounded-2xl text-[13px] font-semibold">
                {active && <motion.div layoutId="maps-pill" className="absolute inset-0 rounded-2xl" style={{ background: "var(--grad)" }} transition={spring} />}
                <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{label}</span>
              </Tap>
            );
          })}
        </div>
      </Section>
      )}

      {/* Language */}
      {settingsCategory === "personalize" && (
        <Section id="temperature" title={t("settings.temperatureUnit")}>
          <div className="glass rounded-3xl p-2 flex gap-2">
            {(["celsius", "fahrenheit"] as const).map((unit) => (
              <Tap key={unit} haptic="selection" onClick={() => setTemperatureUnit(unit)}
                aria-pressed={temperatureUnit === unit}
                className="flex-1 py-3 rounded-2xl text-[14px] font-semibold"
                style={{ background: temperatureUnit === unit ? "var(--grad)" : "transparent", color: temperatureUnit === unit ? "#fff" : "var(--text-dim)" }}>
                {unit === "celsius" ? "Celsius (°C)" : "Fahrenheit (°F)"}
              </Tap>
            ))}
          </div>
        </Section>
      )}
      {settingsCategory === "personalize" && (
      <Section id="language" title={t("settings.language")}>
        <div className="glass rounded-3xl p-2 space-y-1">
          <Tap haptic="selection" onClick={() => { setLanguageAuto(!languageAuto); haptics.impact("light"); }}
            className="w-full flex items-center gap-3 px-3 py-3 rounded-2xl" style={{ background: languageAuto ? "color-mix(in srgb, var(--accent) 16%, transparent)" : "transparent" }}>
            <Globe2 size={18} color={languageAuto ? "var(--accent-soft)" : "var(--text-dim)"} />
            <span className="flex-1 text-left">
              <span className="block text-[15px] font-semibold">{t("settings.languageAuto")}</span>
              <span className="block text-[11.5px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("settings.languageAutoSub")}</span>
            </span>
            {languageAuto && (
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring}
                className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "var(--grad)" }}>
                <Check size={14} color="#fff" strokeWidth={3} />
              </motion.div>
            )}
          </Tap>
          {LANGS.map((l, i) => (
            <div key={l}>
              <Tap haptic="selection" onClick={() => { setLanguage(l as Lang); haptics.impact("light"); }}
                className="w-full flex items-center gap-3 px-3 py-3 rounded-2xl">
                <span className="text-xl">{LANG_META[l].flag}</span>
                <span className="flex-1 text-left text-[15px] font-medium">{LANG_META[l].label}</span>
                {language === l && (
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring}
                    className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "var(--grad)" }}>
                    <Check size={14} color="#fff" strokeWidth={3} />
                  </motion.div>
                )}
              </Tap>
              {i < LANGS.length - 1 && <div className="h-px mx-3" style={{ background: "var(--card-border)" }} />}
            </div>
          ))}
        </div>
      </Section>
      )}

      {/* About */}
      {settingsCategory === "help" && SHOW_BILLING_DIAGNOSTICS && (
        <Section id="devBilling" title={t("settings.devBilling")}>
          <BillingDiagnosticsCard />
        </Section>
      )}

      {settingsCategory === "help" && (
      <Section id="about" title={t("settings.about")}>
        <Group>
          <LinkRow icon={ThumbsUp} color="#f5a623" label={t("settings.rate")} onClick={() => { haptics.impact("light"); import("../lib/review").then((m) => m.requestReviewNow()).catch(() => {}); }} />
          <RowDivider />
          <LinkRow icon={LifeBuoy} color="#18e0c8" label={t("settings.support")} onClick={() => openUrl("https://getfasti.com/support")} />
          <RowDivider />
          <LinkRow icon={Shield} color="#34c759" label={t("settings.privacy")} onClick={() => openUrl("https://getfasti.com/privacy")} />
          <RowDivider />
          <LinkRow icon={FileText} color="#5b8cff" label={t("settings.terms")} onClick={() => openUrl("https://getfasti.com/terms")} />
          <RowDivider />
          <LinkRow icon={UserX} color="#ff6b6b" label={t("settings.deleteAccount")} onClick={() => { haptics.warning(); setDeleteMsg(""); setDeleteOpen(true); }} />
          <RowDivider />
          <div className="flex items-center gap-3 px-3.5 py-3.5">
            <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--text-dim) 18%, transparent)" }}>
              <Info size={15} color="var(--text-dim)" />
            </span>
            <span className="flex-1 text-[14px] font-medium">{t("settings.version")}</span>
            <span className="text-[13px] tabular-nums" style={{ color: "var(--text-dim)" }}>{APP_VERSION}</span>
          </div>
        </Group>
      </Section>
      )}

      {/* danger */}
      {settingsCategory === "help" && (
      <>
      <div className="mt-2 mb-2">
        <Tap haptic="heavy" disabled={resetting} onClick={resetAllData}
          className="w-full text-center py-3.5 text-[13px] font-semibold rounded-2xl" style={{ color: "#ff6b6b", background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.16)", opacity: resetting ? 0.6 : 1 }}>
          {t("settings.resetData")}
        </Tap>
      </div>
      <p className="text-center text-[11px] mt-3 mb-2" style={{ color: "var(--text-dim)" }}>{t("settings.madeWith")}</p>
      </>
      )}

      <Paywall open={paywall} onClose={() => { setPaywall(false); setPaywallContext(undefined); setPaywallHighlight(undefined); }} source="settings" context={paywallContext} highlight={paywallHighlight} initialInterval={paywallInterval} />
      <ThemeShopSheet
        open={themeShopOpen}
        currentTheme={accent}
        tier={tier}
        ownedThemes={ownedThemes}
        prices={themePrices || (mode === "simulated" ? pppThemePrices : null)}
        purchaseAvailable={individualThemePurchaseAvailable}
        featuredThemes={visibleAccents}
        onClose={() => setThemeShopOpen(false)}
        onPreview={(theme) => {
          setThemePreview(theme);
          haptics.selection();
        }}
        onUpgradeToTier={openThemeUpgrade}
      />
      <ThemePreviewSheet
        open={themePreview !== null}
        theme={themePreview}
        tier={tier}
        unlocked={previewThemeUnlocked}
        canPurchase={previewThemeCanPurchase}
        accountRequired={previewThemeRequiresAccount}
        price={previewThemePrice}
        busy={!!themePreview && buyingTheme === themePreview}
        authBusy={themeAuthBusy}
        authError={themeAuthError}
        appleSignInAvailable={APPLE_SIGN_IN_AVAILABLE}
        onClose={() => {
          setThemePreview(null);
          setThemeAuthError("");
        }}
        onSignIn={(provider) => {
          void signInForThemePurchase(provider);
        }}
        onUse={() => {
          if (!themePreview) return;
          if (previewThemeUnlocked) {
            setAccent(themePreview);
            setThemePreview(null);
            haptics.success();
            return;
          }
          if (themePreview === "cofounder") {
            setThemePurchaseMsg("The Founding Contributor theme is earned through implemented feedback.");
            setThemePreview(null);
            haptics.warning();
            return;
          }
          if (previewThemeRequiresAccount) {
            void signInForThemePurchase("google");
            return;
          }
          if (!previewThemeCanPurchase) {
            const targetTier = themeUpgradeTier(themePreview, tier);
            if (targetTier) openThemeUpgrade(targetTier);
            return;
          }
          void buyTheme(themePreview as PurchasableTheme);
        }}
        onUpgradeToTier={openThemeUpgrade}
      />
      <FeedbackSheet
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        signedIn={signedIn}
        accountEmail={cloudUser?.email}
        onRequestSignIn={() => {
          setFeedbackOpen(false);
          window.setTimeout(() => {
            document.getElementById("settings-section-account")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 180);
        }}
      />
      <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)} title={t("billing.cancelConfirmTitle")}>
        <div className="space-y-4 pb-2">
          {cancellationAlternative && (
            <div className="rounded-2xl p-3.5" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)" }}>
              <div className="text-[14px] font-bold">{t("billing.cancelAlternativeTitle")}</div>
              <p className="text-[12.5px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>{cancellationAlternative.body}</p>
              <div className="mt-3">
                <PrimaryButton onClick={() => {
                  setPaywallHighlight(cancellationAlternative.tier);
                  setPaywallInterval(cancellationAlternative.interval);
                  setPaywallContext(undefined);
                  setCancelOpen(false);
                  setPaywall(true);
                  haptics.selection();
                }}>{t("billing.cancelAlternativeCta")}</PrimaryButton>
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
              <PrimaryButton loading={cancelFeedbackBusy} onClick={() => void confirmCancel()}>
                {storeManagedSubscription ? t("billing.cancelContinueStore") : t("billing.confirmCancel")}
              </PrimaryButton>
            </div>
          </div>
        </div>
      </Sheet>

      <Sheet open={deleteOpen} onClose={() => { if (!deleting) setDeleteOpen(false); }} title={t("settings.deleteData.title")}>
        <div className="space-y-4 pb-2">
          <div className="rounded-2xl p-3.5 flex items-start gap-3" style={{ background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.3)" }}>
            <AlertTriangle size={18} color="#ff6b6b" className="shrink-0 mt-0.5" />
            <p className="text-[13px] leading-relaxed" style={{ color: "var(--text)" }}>
              {signedIn ? t("settings.deleteData.bodyAccount") : t("settings.deleteData.bodyLocal")}
            </p>
          </div>
          <ul className="space-y-1.5 text-[12.5px]" style={{ color: "var(--text-dim)" }}>
            {(signedIn ? ["settings.deleteData.itemAccount", "settings.deleteData.itemCloud", "settings.deleteData.itemDevice"] : ["settings.deleteData.itemDevice"]).map((k) => (
              <li key={k} className="flex items-start gap-2"><Trash2 size={13} className="shrink-0 mt-0.5" color="#ff6b6b" />{t(k)}</li>
            ))}
          </ul>
          {deleteMsg && <p className="text-[12px] text-center" style={{ color: "#ff9b9b" }}>{deleteMsg}</p>}
          <div className="flex gap-3">
            <Tap haptic="light" onClick={() => { if (!deleting) setDeleteOpen(false); }} className="flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass" style={{ opacity: deleting ? 0.6 : 1 }}>
              {t("common.cancel")}
            </Tap>
            <Tap haptic="heavy" disabled={deleting} onClick={deleteEverything}
              className="flex-1 py-3.5 rounded-2xl text-[14px] font-bold text-center flex items-center justify-center gap-2" style={{ background: "#ff6b6b", color: "#fff", opacity: deleting ? 0.6 : 1 }}>
              <Trash2 size={15} /> {deleting ? t("sync.syncing") : t("settings.deleteData.confirm")}
            </Tap>
          </div>
        </div>
      </Sheet>
    </div>
  );
}

function BillingDiagnosticsCard() {
  const t = useT();
  const [info, setInfo] = useState<BillingDiagnostics | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      setInfo(await getBillingDiagnostics());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  const rows = info ? [
    ["Mode", info.mode],
    ["Platform", info.platform],
    ["Key", info.keyStatus],
    ["RC enabled", info.rcEnabled ? "yes" : "no"],
    ["Storefront", info.storefront || "unknown"],
    ["App user", info.appUserID || "anonymous / none"],
    ["Anonymous", info.isAnonymous == null ? "unknown" : info.isAnonymous ? "yes" : "no"],
    ["Entitlement", info.entitlement?.tier || "none"],
    ["Offerings", info.offerings.length ? info.offerings.join(", ") : "none"],
    ["Products", info.products.length ? `${info.products.length} found` : "none"],
    ["Direct store products", info.directProducts.length ? `${info.directProducts.length} found` : "none"],
  ] as const : [];

  return (
    <div className="glass rounded-3xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[14px] font-semibold">{t("ui.revenueCatDiagnostics")}</div>
          <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>
            Quick iOS sanity check for keys, offerings, and linked account state.
          </div>
        </div>
        <Tap
          haptic="selection"
          onClick={() => { refresh().catch(() => {}); }}
          className="px-3 py-2 rounded-xl text-[12px] font-semibold"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", opacity: loading ? 0.65 : 1 }}
        >
          {loading ? "Checking…" : "Refresh"}
        </Tap>
      </div>

      {info && (
        <>
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-[12.5px]">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <div style={{ color: "var(--text-dim)" }}>{label}</div>
                <div className="break-words">{value}</div>
              </div>
            ))}
          </div>

          {!!info.error && (
            <div className="rounded-2xl p-3 text-[12px]" style={{ background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.25)", color: "#ff9b9b" }}>
              {info.error}
            </div>
          )}

          {!!info.products.length && (
            <div className="rounded-2xl p-3 text-[12px] leading-relaxed break-words" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
              {info.products.join(" | ")}
            </div>
          )}

          {!!info.directProducts.length && (
            <div className="rounded-2xl p-3 text-[12px] leading-relaxed break-words" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
              {info.directProducts.join(" | ")}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function NumberField({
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
    <label className="flex flex-col gap-2 min-w-0">
      <span className="min-w-0 text-[13px] font-medium leading-snug">{label}</span>
      <div className="relative w-full">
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

function ProfileField({
  icon: Icon,
  color,
  label,
  value,
  type = "text",
  placeholder,
  maxLength,
  onChange,
}: {
  icon: LucideIcon;
  color: string;
  label: string;
  value: string;
  type?: "text" | "date";
  placeholder?: string;
  maxLength?: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex items-center gap-3 min-w-0">
      <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}>
        <Icon size={16} color={color} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium mb-1.5">{label}</span>
        <input
          type={type}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-xl px-3 py-2.5 text-[13px] font-semibold outline-none"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
        />
      </span>
    </label>
  );
}

function ProfileRegionField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  const language = useStore((s) => s.language);
  const [detecting, setDetecting] = useState(false);
  const detect = async () => {
    if (detecting) return;
    setDetecting(true);
    try {
      const result = await detectRegionFromLocation({ requestPermission: true });
      if (result.region) onChange(result.region);
      result.region ? haptics.success() : haptics.warning();
    } finally {
      setDetecting(false);
    }
  };
  return (
    <div className="flex items-start gap-3 min-w-0">
      <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-5" style={{ background: "color-mix(in srgb, #38bdf8 22%, transparent)" }}>
        <Globe2 size={16} color="#38bdf8" />
      </span>
      <div className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium mb-1.5">{t("settings.region")}</span>
        <div className="min-h-[44px] rounded-xl px-3 flex items-center gap-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <span className="flex-1 min-w-0 text-[13px] font-semibold truncate">{regionLabel(value, language)}</span>
          <Tap haptic="selection" disabled={detecting} onClick={() => void detect()} className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center disabled:opacity-50" style={{ background: "var(--card)" }} ariaLabel={t("settings.detectRegion")}>
            <RefreshCw size={14} className={detecting ? "animate-spin" : ""} />
          </Tap>
        </div>
      </div>
    </div>
  );
}

/** Section title doubles as a minimize toggle so a crowded Settings screen can
 *  breathe — collapse state is per-section and persists across sessions. */
function Section({ id, title, children, tourAnchor }: { id: string; title: string; children: React.ReactNode; tourAnchor?: string }) {
  const collapsed = useStore((s) => s.collapsedSettingsSections.includes(id));
  const toggleSettingsSection = useStore((s) => s.toggleSettingsSection);
  const activeTourAnchor = useTour((s) => s.steps[s.stepIndex]?.anchor);
  const tourTargetsSection = settingsSectionForTourAnchor(activeTourAnchor) === id;
  const expanded = tourTargetsSection || !collapsed;
  return (
    <div id={`settings-section-${id}`} className="mb-6">
      <Tap
        data-tour={tourAnchor}
        haptic="selection"
        onClick={() => toggleSettingsSection(id)}
        ariaLabel={expanded ? `${title} — collapse` : `${title} — expand`}
        ariaExpanded={expanded}
        ariaControls={`settings-section-content-${id}`}
        className="w-full flex items-center justify-between gap-2 mb-2.5 px-1"
      >
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{title}</span>
        <motion.span animate={{ rotate: expanded ? 0 : -90 }} transition={spring} style={{ color: "var(--text-dim)" }}>
          <ChevronDown size={14} />
        </motion.span>
      </Tap>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id={`settings-section-content-${id}`}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Inset-grouped list container (iOS-style). */
function Group({ children }: { children: React.ReactNode }) {
  return <div className="glass rounded-3xl overflow-hidden">{children}</div>;
}

function RowDivider() {
  return <div className="h-px ml-12" style={{ background: "var(--card-border)" }} />;
}

/** A tappable settings row with a leading colored icon chip and a chevron. */
function LinkRow({ icon: Icon, color, label, onClick }: { icon: LucideIcon; color: string; label: string; onClick: () => void }) {
  return (
    <Tap haptic="light" onClick={onClick} className="w-full flex items-center gap-3 px-3.5 py-3.5 text-left">
      <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}>
        <Icon size={15} color={color} />
      </span>
      <span className="flex-1 text-[14px] font-medium">{label}</span>
      <ChevronRight size={16} color="var(--text-dim)" />
    </Tap>
  );
}

function DockToggleRow({
  icon: Icon,
  color,
  label,
  sub,
  active,
  onClick,
}: {
  icon: LucideIcon;
  color: string;
  label: string;
  sub: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Tap
      haptic="selection"
      onClick={onClick}
      role="switch"
      ariaLabel={label}
      aria-checked={active}
      className="w-full flex items-center gap-3 px-3.5 py-3.5 text-left"
    >
      <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}>
        <Icon size={16} color={color} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold">{label}</span>
        <span className="block text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{sub}</span>
      </span>
      <span
        className="w-11 h-6 rounded-full p-0.5 shrink-0 transition-colors"
        style={{ background: active ? "var(--grad)" : "var(--fill-2)", border: "1px solid var(--card-border)" }}
      >
        <motion.span
          className="block w-5 h-5 rounded-full"
          style={{ background: "#fff" }}
          animate={{ x: active ? 19 : 0 }}
          transition={spring}
        />
      </span>
    </Tap>
  );
}

function openUrl(url: string) {
  try {
    const w = window.open(url, "_blank");
    if (!w) window.location.href = url;
  } catch {
    window.location.href = url;
  }
}

function AnimatedCount({ value }: { value: number }) {
  const previous = useRef(value);
  const direction = value === previous.current ? 0 : value > previous.current ? 1 : -1;
  useEffect(() => {
    previous.current = value;
  }, [value]);
  return (
    <span className="inline-flex min-w-[1ch] overflow-hidden align-baseline" aria-live="polite">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={value}
          className="inline-block"
          initial={{ opacity: 0, y: direction >= 0 ? 8 : -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: direction >= 0 ? -8 : 8 }}
          transition={{ duration: 0.24, ease: "easeOut" }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

function AnimatedRemaining({ value, copy }: { value: number; copy: string }) {
  const marker = "__FASTI_COUNT__";
  const markerIndex = copy.indexOf(marker);
  if (markerIndex < 0) return <AnimatedCount value={value} />;
  return (
    <>
      {copy.slice(0, markerIndex)}
      <AnimatedCount value={value} />
      {copy.slice(markerIndex + marker.length)}
    </>
  );
}

function Meter({ label, used, limit, fmtLimit }: { label: string; used: number; limit: number; fmtLimit: (n: number) => string }) {
  const t = useT();
  const pct = limit < 0 ? 0.12 : Math.min(1, used / Math.max(1, limit));
  const full = limit >= 0 && used >= limit;
  const over = limit >= 0 && used > limit;
  return (
    <div>
      <div className="flex justify-between items-baseline mb-1.5">
        <span className="text-[13px]">{label}</span>
        <span className="text-[12px] tabular-nums" style={{ color: full ? "#ff6b6b" : "var(--text-dim)" }}>
          <AnimatedCount value={used} /> / {fmtLimit(limit)}{over ? ` · ${t("settings.overLimit", { n: used - limit })}` : ""}
        </span>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--fill-2)" }}>
        <motion.div className="h-full rounded-full" style={{ background: full ? "#ff6b6b" : "var(--grad)" }}
          initial={{ width: 0 }} animate={{ width: `${(limit < 0 ? 0.12 : pct) * 100}%` }} transition={spring} />
      </div>
    </div>
  );
}

function AccentSwatch({ accent, active, unlocked, onPick }: { accent: Accent; active: boolean; unlocked: boolean; onPick: () => void }) {
  const t = useT();
  const meta = ACCENT_META[accent];
  return (
    <Tap haptic="none" onClick={onPick} className="flex flex-col items-center gap-1.5 min-w-0">
      <div className="relative w-full rounded-2xl overflow-hidden">
        <ThemeTile theme={accent} className="w-full aspect-[1.55] rounded-2xl p-1" />
        {active && (
          <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring}
            className="absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.58)" }}>
            <Check size={14} color="#fff" strokeWidth={3} />
          </motion.div>
        )}
        {!unlocked && (
          <span className="absolute top-2 left-2 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "rgba(8,8,14,0.72)", border: "1px solid rgba(255,255,255,0.16)" }} aria-label={t("ui.themeAvailable")}>
            <Lock size={13} color="#fff" />
          </span>
        )}
      </div>
      <span className="text-[11px] text-center leading-tight" style={{ color: active ? "var(--accent-soft)" : "var(--text)" }}>{meta.label}</span>
      <span className="text-[10px] font-semibold -mt-1 flex items-center gap-1" style={{ color: "var(--accent-soft)" }}>
        {unlocked ? "Available" : meta.kind === "evergreen" ? "Preview" : "Pro drop · Preview"}
      </span>
    </Tap>
  );
}
