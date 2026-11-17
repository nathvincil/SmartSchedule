import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Capacitor } from "@capacitor/core";
import type { User } from "firebase/auth";
import dayjs from "dayjs";
import "dayjs/locale/de";
import "dayjs/locale/es";
import "dayjs/locale/fr";
import "dayjs/locale/pt";
import { CalendarPlus, CheckCircle2, SunMedium, CalendarDays, ClipboardList, Plus, Upload, Target, AlertCircle, X, GraduationCap, WalletCards, SlidersHorizontal, LogIn, LogOut, UsersRound, LayoutGrid, TimerReset, type LucideIcon } from "lucide-react";
import { hubAttentionCount, hubUnseenSourceCount, useStore } from "./lib/store";
import { useT } from "./lib/useT";
import { haptics } from "./lib/haptics";
import { pageTransition, PrimaryButton, Sheet, Spinner, Tap, spring } from "./components/ui";
import type { Recurrence, SchedEvent } from "./lib/types";
import { alignImportDateToPeriod, importRecurrenceEnd, type BackgroundImportInput } from "./lib/importJob";
import { deleteImportPayload, loadImportPayload, saveImportPayload, type ResumableImportInput } from "./lib/importPayloadStore";
import { importFingerprint } from "./lib/importFingerprint";
import { ACCENT_META, TIERS, tierAllowsImportKind, themeCssVariables, type Accent, type Tier } from "./lib/tiers";
import { todayISO } from "./lib/date";
import { normalizeTimeValue, sanitizeEventDraft } from "./lib/eventSanitize";
import { filterDuplicateMeetings } from "./lib/courseSync";
import { getExtractJob, isQuotaError, startExtractJobFromFile, startExtractJobFromText, type ExtractJob } from "./lib/ai";
import { ImportCancelledError, importErrorMessageKey, importSourceForMessage, isImportCancelledError, waitForExtractJob } from "./lib/importRuntime";
import LinkDetector from "./components/LinkDetector";
import GlobalMapsSheet from "./components/GlobalMapsSheet";
import CalendarMatchPrompt from "./components/CalendarMatchPrompt";
import NotificationController from "./components/NotificationController";
import CalendarSyncController from "./components/CalendarSyncController";
import WidgetController from "./components/WidgetController";
import PomodoroController from "./components/PomodoroController";
import {
  consumeWidgetPomodoroOpenToken,
  isWidgetPomodoroUrl,
  shouldHandleWidgetPomodoroOpen,
  takePendingWidgetPomodoroOpen,
  WIDGET_POMODORO_OPEN_EVENT,
} from "./lib/widgetNavigation";
import CalendarAccessPrompt from "./components/CalendarAccessPrompt";
import CalendarSyncNudge from "./components/CalendarSyncNudge";
import CourseSyncController from "./components/CourseSyncController";
import AccountSyncController from "./components/AccountSyncController";
import CommuteActionPrompt from "./components/CommuteActionPrompt";
import ErrorBoundary from "./components/ErrorBoundary";
const EventEditor = lazy(() => import("./components/EventEditor"));
const Paywall = lazy(() => import("./components/Paywall"));
const GoalEditor = lazy(() => import("./components/GoalEditor"));
import TourOverlay from "./components/tour/TourOverlay";
import TourImportWatcher from "./components/tour/TourImportWatcher";
import { useTour } from "./lib/tour/controller";
import { notifPermission, sendImportDoneNotification } from "./lib/notify";
import { runBackHandler } from "./lib/backButton";
import { launchGreeting, launchSubtext } from "./lib/launchGreeting";
import { rememberPartnerReferralFromUrl } from "./lib/referral";
import { signOutCloud, watchCloudUser } from "./lib/cloudSync";
import { fetchWebBillingStatus, type WebBillingStatus } from "./lib/webAccess";
import { hydrateSignedInAccount } from "./lib/accountHydration";
import { syncAccountBillingIdentity } from "./lib/accountBilling";
import { initAnalyticsTracking, setAnalyticsScreen, trackAnalyticsEvent } from "./lib/analytics";
import { fetchSharingConfig } from "./lib/sharingConfig";
import { shareLinkTokenFromUrl } from "./lib/shareLink";
import { groupInviteTokenFromUrl } from "./lib/groups";
import { socialProfileInviteFromUrl, socialProfileInviteQuery } from "./lib/socialProfileInvite";
import ShareLinkClaimScreen from "./components/ShareLinkClaimScreen";
import GroupInviteClaimScreen from "./components/GroupInviteClaimScreen";
import PeopleProfileInviteScreen from "./components/PeopleProfileInviteScreen";
import SharingNotifyController from "./components/SharingNotifyController";
import ShareSyncController from "./components/ShareSyncController";
import ReferralPrompt from "./components/ReferralPrompt";
import WhatsNewCard from "./components/WhatsNewCard";
import { claimReferralExpiryPaywall, REFERRAL_PROMO_EXPIRED_EVENT, type ReferralPromoExpiry } from "./lib/referralExpiry";
import type { PaywallContext } from "./lib/paywallContext";
import { fetchFeedbackRewards } from "./lib/feedback";
import { notifyUploadAllowanceChanged } from "./lib/uploadCredits";
import { WHATS_NEW_ITEMS, cofounderThemeWhatsNewItem, dailyThemeWhatsNewItem, shouldShowWhatsNewToday, whatsNewDayKey, whatsNewItemsSince, whatsNewPreviewEnabled, type WhatsNewDestination, type WhatsNewItem } from "./lib/whatsNew";
import { fetchRemoteWhatsNew } from "./lib/whatsNewRemote";
import { getWeatherDay, type WeatherDay } from "./lib/weather";
import { FEATURE_NUDGE_META, featureNudgeDismissKey, fetchFeatureSuggestions, pickNudgeCandidate, type DiscoverableFeature } from "./lib/featureNudges";
import { applyThemeIcon } from "./lib/themeIcon";
import { applyNativeThemeIcon } from "./lib/nativeThemeIcon";
import { ThemeBackdrop, ThemeBrandMark } from "./components/ThemeVisuals";
import { useActivePriorityPanelKind, usePriorityPanel } from "./lib/panelPriority";
import { isAndroidNative } from "./lib/platform";
import { initRuntimeTelemetry, recordRuntimeSurface } from "./lib/runtimeTelemetry";
import PurchaseRecoveryPrompt from "./components/PurchaseRecoveryPrompt";

export type Tab = "home" | "calendar" | "assistant" | "hub" | "import" | "settings" | "courses" | "money" | "people";
type ImportRunInput = ({ source: "file"; file: File } | { source: "text"; text: string } | { source: "server"; serverJobId: string }) & Omit<BackgroundImportInput, "source"> & { clientJobKey?: string };
const MAX_ENTITLEMENT_RETRY_ATTEMPTS = 3;
// The web app is an open free-tier trial: anyone can plan on desktop with no
// account and no wall. Signing in is optional and unlocks cloud sync (Plus+),
// which is what carries a workspace across from the phone. Paid features are
// not gated here — the normal tier limits already cover every platform.
const WEB_CLOUD_SYNC_AVAILABLE =
  !Capacitor.isNativePlatform() &&
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WEB_APP_REQUIRES_CLOUD_SYNC !== "false");
// Recheck web subscription status every 10 min (not every 60s) — the
// visibilitychange handler already re-verifies on foreground/resume, so a tight
// interval just burned radio/CPU on a long-open session.
const WEB_ACCESS_RECHECK_MS = 600_000;
const APP_DOWNLOAD_URL = "https://getfasti.com";
const WEB_APP_URL = "https://getfasti.com/app";
const LOCAL_WHATS_NEW_PREVIEW = whatsNewPreviewEnabled(
  (import.meta as unknown as { env?: { DEV?: boolean; PROD?: boolean } }).env || {},
);

const Onboarding = lazy(() => import("./screens/Onboarding"));
const HomeScreen = lazy(() => import("./screens/HomeScreen"));
const CalendarScreen = lazy(() => import("./screens/CalendarScreen"));
const AssistantScreen = lazy(() => import("./screens/AssistantScreen"));
const ImportScreen = lazy(() => import("./screens/ImportScreen"));
const SettingsScreen = lazy(() => import("./screens/SettingsScreen"));
const CourseHubScreen = lazy(() => import("./screens/CourseHubScreen"));
const MoneyScreen = lazy(() => import("./screens/MoneyScreen"));
const PeopleScreen = lazy(() => import("./screens/PeopleScreen"));
const HubScreen = lazy(() => import("./screens/HubScreen"));

const TABS: { key: Tab; icon: LucideIcon; labelKey?: string; label?: string }[] = [
  { key: "home", icon: SunMedium, labelKey: "nav.today", label: "Today" },
  { key: "calendar", icon: CalendarDays, labelKey: "nav.calendar", label: "Calendar" },
  { key: "assistant", icon: ClipboardList, labelKey: "nav.planner", label: "Planner" },
  { key: "hub", icon: LayoutGrid, label: "Hub" },
  { key: "courses", icon: GraduationCap, labelKey: "nav.courses", label: "Courses" },
  { key: "money", icon: WalletCards, labelKey: "money.title", label: "Money" },
  { key: "people", icon: UsersRound, labelKey: "nav.people", label: "People" },
];

type TranslateFn = (key: string, vars?: Record<string, string | number>) => string;
function tabDisplayLabel(item: (typeof TABS)[number], t: TranslateFn): string {
  const translated = item.labelKey ? t(item.labelKey) : "";
  return translated && translated !== item.labelKey ? translated : item.label || item.key;
}

const VALID_IMPORT_RECURRENCES = new Set<Recurrence>(["none", "daily", "weekly", "biweekly", "monthly", "yearly"]);
function normalizeImportDate(raw?: string | null): string | null {
  const m = String(raw || "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function normalizeImportRecurrence(raw?: string): Recurrence {
  const value = String(raw || "none").trim().toLowerCase() as Recurrence;
  return VALID_IMPORT_RECURRENCES.has(value) ? value : "none";
}

/** Applies color mode + accent theme to <html> and native system bars whenever they change.
 *  "system" follows the OS light/dark preference live. */
function useThemeController() {
  const themeMode = useStore((s) => s.themeMode);
  const accent = useStore((s) => s.accent);
  const [systemDark, setSystemDark] = useState(
    () => typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches
  );
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const effective: "light" | "dark" = themeMode === "system" ? (systemDark ? "dark" : "light") : themeMode;

  useEffect(() => {
    const bg = effective === "light" ? "#eef0f6" : "#0a0a0f";
    const root = document.documentElement;
    root.setAttribute("data-theme", effective);
    root.setAttribute("data-accent", accent);
    root.setAttribute("data-theme-motion", ACCENT_META[accent]?.motion || "drift");
    root.setAttribute("data-theme-pattern", ACCENT_META[accent]?.pattern || "aurora");
    for (const [name, value] of Object.entries(themeCssVariables(accent))) root.style.setProperty(name, value);
    root.style.background = bg;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
    applyThemeIcon(accent);
    void applyNativeThemeIcon(accent).catch(() => {});
    // keep the native status bar in sync with the in-app theme (no-op on web)
    (async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform()) return;
        const { StatusBar, Style } = await import("@capacitor/status-bar");
        await StatusBar.setStyle({ style: effective === "light" ? Style.Light : Style.Dark });
        await StatusBar.setBackgroundColor({ color: bg });
      } catch {
        /* status bar unavailable */
      }
    })();
  }, [effective, accent]);
}

function useLocaleController() {
  const language = useStore((s) => s.language);
  const languageAuto = useStore((s) => s.languageAuto);
  const syncLanguageFromDevice = useStore((s) => s.syncLanguageFromDevice);

  useEffect(() => {
    dayjs.locale(language === "en" ? "en" : language);
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (!languageAuto || typeof window === "undefined") return;
    const onLanguageChange = () => syncLanguageFromDevice();
    window.addEventListener?.("languagechange", onLanguageChange);
    return () => window.removeEventListener?.("languagechange", onLanguageChange);
  }, [languageAuto, syncLanguageFromDevice]);
}

function AppLoading() {
  return (
    <div className="flex h-full items-center justify-center" style={{ minHeight: "100dvh" }}>
      <Spinner size={28} />
    </div>
  );
}

function applyVerifiedWebAccess(status: WebBillingStatus) {
  const referralUntil = status.entitlementSource === "referral"
    ? Date.parse(status.entitlementExpiresAt || "")
    : Number.NaN;
  if (Number.isFinite(referralUntil) && referralUntil > Date.now()) {
    useStore.getState().applyPromoGrantUntil(referralUntil, "referral");
    return;
  }
  useStore.getState().applyAccountEntitlement(status.tier);
}

function clearVerifiedWebAccess() {
  useStore.getState().applyAccountEntitlement("free");
}


export default function App() {
  const onboarded = useStore((s) => s.onboarded);
  const accent = useStore((s) => s.accent);
  const reconcileBilling = useStore((s) => s.reconcileBilling);
  const notifEnabled = useStore((s) => s.notifPrefs.enabled);
  const chatNotificationsEnabled = useStore((s) => s.notifPrefs.chatNotifications !== false);
  const mutedChatIds = useStore((s) => s.mutedChatIds);
  const events = useStore((s) => s.events);
  const hubActivityCount = useStore(hubAttentionCount);
  const tier = useStore((s) => s.tier);
  const ownedThemes = useStore((s) => s.ownedThemes);
  const addEvent = useStore((s) => s.addEvent);
  const bumpUploads = useStore((s) => s.bumpUploads);
  const addImportJob = useStore((s) => s.addImportJob);
  const updateImportJob = useStore((s) => s.updateImportJob);
  const failStaleImports = useStore((s) => s.failStaleImports);
  const retentionLaunchActionId = useStore((s) => s.retentionLaunchActionId);
  const userProfile = useStore((s) => s.userProfile);
  const tourSeen = useStore((s) => s.tourSeen);
  const lastOpenedAt = useStore((s) => s.lastOpenedAt);
  const touchRetentionDay = useStore((s) => s.touchRetentionDay);
  const activeTourFlowId = useTour((s) => s.flowId);
  const activeTourStepIndex = useTour((s) => s.stepIndex);
  const setTourSeen = useStore((s) => s.setTourSeen);
  const whatsNewEnabled = useStore((s) => s.whatsNewEnabled);
  const featurePrompts = useStore((s) => s.featurePrompts);
  const dismissFeaturePrompt = useStore((s) => s.dismissFeaturePrompt);
  const whatsNewLastShownDate = useStore((s) => s.whatsNewLastShownDate);
  const markWhatsNewShown = useStore((s) => s.markWhatsNewShown);
  const cofounderThemeGrantedAt = useStore((s) => s.cofounderThemeGrantedAt);
  const cofounderThemeAccountUid = useStore((s) => s.cofounderThemeAccountUid);
  const cofounderThemeAnnouncedAt = useStore((s) => s.cofounderThemeAnnouncedAt);
  const markCofounderThemeAnnounced = useStore((s) => s.markCofounderThemeAnnounced);
  const [tourPromptOpen, setTourPromptOpen] = useState(false);
  const presentedTourPromptOpen = usePriorityPanel(tourPromptOpen, "guide");
  const activePriorityPanelKind = useActivePriorityPanelKind();
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNewItems, setWhatsNewItems] = useState<WhatsNewItem[]>([]);
  const [whatsNewFeatureSuggestion, setWhatsNewFeatureSuggestion] = useState<DiscoverableFeature | null>(null);
  // The catalog is remote so announcements and scheduled theme promotions can
  // change for everyone without an app release. A failed request deliberately
  // falls back to the bundled catalog below.
  const [remoteWhatsNewItems, setRemoteWhatsNewItems] = useState<WhatsNewItem[] | null>(null);
  const [remoteWhatsNewResolved, setRemoteWhatsNewResolved] = useState(false);
  const [featuredThemeWeather, setFeaturedThemeWeather] = useState<WeatherDay | null>(null);
  const [launchOpen, setLaunchOpen] = useState(onboarded);
  const onboardedOnMount = useRef(onboarded);
  // A newly completed onboarding session should land on Today without a chain
  // of promotional/educational modals. Returning users get at most one
  // unsolicited discovery surface per foreground session.
  const suppressInitialPromptsRef = useRef(!onboarded);
  const unsolicitedPromptShownRef = useRef(false);
  const launchOpenedAt = useRef<number | null>(onboarded ? Date.now() : null);
  const [storeHydrated, setStoreHydrated] = useState(() => useStore.persist.hasHydrated());
  // Local persistence can be ready before Firebase/RevenueCat has restored the
  // account. Keep native UI and widget snapshots behind that second barrier so
  // the default theme is never published as the user's real appearance.
  const [accountHydrationReady, setAccountHydrationReady] = useState(() => !Capacitor.isNativePlatform());
  const [tab, setTab] = useState<Tab>("home");
  const [calendarDate, setCalendarDate] = useState(todayISO());
  // Set when a night-before notification is tapped → jump Home to that day. The nonce lets
  // repeated taps on the same date re-trigger the jump.
  const [dayJump, setDayJump] = useState<{ date: string; n: number } | null>(null);
  const [weeklyReviewJump, setWeeklyReviewJump] = useState(0);
  const [checkInJump, setCheckInJump] = useState(0);
  const [pomodoroJump, setPomodoroJump] = useState(0);
  const [todayWidgetsJump, setTodayWidgetsJump] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [paywallSource, setPaywallSource] = useState("app");
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [paywallInitialInterval, setPaywallInitialInterval] = useState<"monthly" | "yearly">("yearly");
  const [webCloudUser, setWebCloudUser] = useState<User | null>(null);
  const [webAuthReady, setWebAuthReady] = useState(!WEB_CLOUD_SYNC_AVAILABLE);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [settingsNavigation, setSettingsNavigation] = useState<{ id: string; focus?: "themes" | "widgets"; theme?: Accent } | null>(null);
  const [workspaceViewJump, setWorkspaceViewJump] = useState<"performance" | null>(null);
  const [pendingShareLinkToken, setPendingShareLinkToken] = useState<string | null>(null);
  const [pendingGroupInviteToken, setPendingGroupInviteToken] = useState<string | null>(null);
  const [pendingPeopleInvite, setPendingPeopleInvite] = useState<string | null>(null);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  // Firebase can take a moment to restore native auth persistence. Until its
  // first result lands, a null user is unknown rather than a real sign-out.
  const [cloudIdentityReady, setCloudIdentityReady] = useState(false);
  // Kept in memory on purpose. A persisted reward makes the theme resilient to
  // receipt refreshes, but an announcement needs a successful entitlement
  // lookup in this app session before it may be shown.
  const [cofounderThemeVerifiedUid, setCofounderThemeVerifiedUid] = useState<string | null>(null);
  const runningImportIds = useRef<Set<string>>(new Set());
  const previousAppOpenedAtRef = useRef<number | null | undefined>(undefined);
  const whatsNewShownThisSessionRef = useRef(false);
  const whatsNewDismissedDayRef = useRef<string | null>(null);
  const whatsNewFeatureFetchKeyRef = useRef<string | null>(null);
  const whatsNewDay = whatsNewDayKey();
  const preTourFocusRef = useRef<HTMLElement | null>(null);
  const lastWidgetPomodoroOpenAtRef = useRef(0);
  // When the app was last backgrounded. An import whose run started before this was
  // suspended mid-fetch by the OS, so on resume we force-restart it (its in-memory
  // "running" flag is stale) instead of waiting on a dead promise forever.
  const backgroundedAtRef = useRef<number | null>(null);
  const openPomodoroFromWidget = useCallback(() => {
    const now = Date.now();
    if (!shouldHandleWidgetPomodoroOpen(lastWidgetPomodoroOpenAtRef.current, now)) return;
    lastWidgetPomodoroOpenAtRef.current = now;
    // A home-screen widget is an explicit navigation request. Do not leave it
    // waiting behind the cosmetic launch cover or a slow account refresh; the
    // persisted schedule is safe to render while reconciliation continues.
    launchOpenedAt.current = null;
    setAccountHydrationReady(true);
    setLaunchOpen(false);
    whatsNewDismissedDayRef.current = whatsNewDayKey();
    setActionMenuOpen(false);
    setWhatsNewOpen(false);
    setTab("home");
    setPomodoroJump((value) => value + 1);
  }, []);

  // This is deliberately separate from the account-aware launch timing below.
  // Native auth, billing, or a theme entitlement request must never be able to
  // keep the greeting mounted forever if one of those dependencies stalls.
  useEffect(() => {
    if (!onboarded || !launchOpen) return;
    const timer = window.setTimeout(() => {
      setAccountHydrationReady(true);
      setLaunchOpen(false);
      launchOpenedAt.current = null;
    }, 5_500);
    return () => window.clearTimeout(timer);
  }, [launchOpen, onboarded]);
  const handlePomodoroOpenHandled = useCallback((handledToken: number) => {
    setPomodoroJump((current) => consumeWidgetPomodoroOpenToken(current, handledToken));
  }, []);
  const sharingConfig = useStore((s) => s.sharingConfig);
  const sharingEnabled = sharingConfig?.sharing.enabled === true;
  const openAppPaywall = useCallback((source = "app", initialInterval: "monthly" | "yearly" = "yearly", context?: PaywallContext) => {
    setPaywallSource(source);
    setPaywallInitialInterval(initialInterval);
    setPaywallContext(context);
    setPaywallOpen(true);
    // Track the request separately from Paywall's canonical `paywall_view`, so
    // a single opening cannot inflate the funnel with two view events.
    trackAnalyticsEvent({ name: "paywall_open_requested", category: "growth", feature: "billing", screen: source, meta: { context: context || "", initialInterval } });
  }, []);

  const openWebApp = useCallback(() => {
    if (tier !== "pro") {
      openAppPaywall("web_app", "yearly", "webAccess");
      return;
    }
    try {
      const opened = window.open(WEB_APP_URL, "_blank");
      if (!opened) window.location.href = WEB_APP_URL;
    } catch {
      window.location.href = WEB_APP_URL;
    }
  }, [openAppPaywall, tier]);

  useEffect(() => {
    if (!onboarded) return;
    let alive = true;
    const timer = window.setTimeout(() => {
    // Always revalidate the rollout at launch. A device that cached the feature
    // while it was staged off must not keep the People hub hidden for a day.
    fetchSharingConfig(true)
      .then(() => { if (!alive) return; })
      .catch(() => {});
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [onboarded, webCloudUser?.uid]);

  useEffect(() => {
    if (tab === "people" && !sharingEnabled) setTab("home");
  }, [tab, sharingEnabled]);

  // Tour dialogs are portaled outside #root. Making the app root inert keeps
  // keyboard and assistive-tech focus inside the modal without hiding the tour.
  useEffect(() => {
    if (!activeTourFlowId || activePriorityPanelKind !== "tour" || typeof document === "undefined") return;
    const appRoot = document.getElementById("root");
    if (!appRoot) return;
    preTourFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousInert = appRoot.getAttribute("inert");
    const previousAriaHidden = appRoot.getAttribute("aria-hidden");
    appRoot.setAttribute("inert", "");
    appRoot.setAttribute("aria-hidden", "true");
    return () => {
      if (previousInert === null) appRoot.removeAttribute("inert");
      else appRoot.setAttribute("inert", previousInert);
      if (previousAriaHidden === null) appRoot.removeAttribute("aria-hidden");
      else appRoot.setAttribute("aria-hidden", previousAriaHidden);
      const previousFocus = preTourFocusRef.current;
      preTourFocusRef.current = null;
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus({ preventScroll: true });
    };
  }, [activeTourFlowId, activePriorityPanelKind]);

  useEffect(() => {
    if (!activeTourFlowId || activePriorityPanelKind !== "tour" || typeof document === "undefined") return;
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('[aria-live="polite"] [aria-label="Skip tour"]')?.focus({ preventScroll: true });
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [activeTourFlowId, activeTourStepIndex, activePriorityPanelKind]);
  useThemeController();
  useLocaleController();
  const t = useT();
  const language = useStore((s) => s.language);

  // Every destination is a separate surface. Reusing the same stage scroller must
  // not carry a long page's scroll position into the next tab and hide its header.
  useEffect(() => {
    // Defer the reset until after the tab state commits. A synchronous layout
    // effect here made every navigation wait for the outgoing screen's layout,
    // which was especially visible on Home and Calendar.
    const frame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(".app-main-scroll")?.scrollTo({ top: 0, behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab]);

  // Capture the persisted timestamp before the Home screen's launch bookkeeping
  // advances it for the current session.
  useLayoutEffect(() => {
    if (!storeHydrated || !onboarded || previousAppOpenedAtRef.current !== undefined) return;
    previousAppOpenedAtRef.current = Number.isFinite(lastOpenedAt) ? lastOpenedAt : null;
    touchRetentionDay();
  }, [storeHydrated, onboarded, lastOpenedAt, touchRetentionDay]);

  // Weather is an optional refinement only. It reads an already-granted or cached
  // location and never prompts from the What's New surface; the date/season pick
  // is available immediately when weather is unavailable or the network is slow.
  useEffect(() => {
    if (!storeHydrated || !onboarded) return;
    let disposed = false;
    setFeaturedThemeWeather(null);
    const timer = window.setTimeout(() => {
      void getWeatherDay(whatsNewDay, { allowCurrentLocation: true }).then((day) => {
        if (!disposed && day?.date === whatsNewDay) setFeaturedThemeWeather(day);
      });
    }, 750);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [storeHydrated, onboarded, whatsNewDay]);

  useEffect(() => {
    if (!storeHydrated || !onboarded) return;
    let disposed = false;
    setRemoteWhatsNewResolved(false);
    void fetchRemoteWhatsNew()
      .then((items) => {
        if (!disposed) setRemoteWhatsNewItems(items);
      })
      .catch(() => {
        // Keep the existing local experience during a server outage or while an
        // older backend is being rolled forward.
        if (!disposed) setRemoteWhatsNewItems(null);
      })
      .finally(() => {
        if (!disposed) setRemoteWhatsNewResolved(true);
      });
    return () => { disposed = true; };
  }, [storeHydrated, onboarded, whatsNewDay]);

  useEffect(() => {
    if (!storeHydrated) return;
    initAnalyticsTracking({ initialScreen: onboarded ? tab : "onboarding" });
  }, [onboarded, storeHydrated, tab]);

  useEffect(() => {
    if (!storeHydrated) return;
    initRuntimeTelemetry();
  }, [storeHydrated]);

  useEffect(() => {
    if (!storeHydrated || !onboarded) return;
    recordRuntimeSurface(tab);
  }, [onboarded, storeHydrated, tab]);

  useEffect(() => {
    if (!storeHydrated) return;
    const screen = !onboarded ? "onboarding" : tab;
    setAnalyticsScreen(screen);
    trackAnalyticsEvent({
      name: "screen_view",
      category: "navigation",
      feature: screen,
      screen,
    });
  }, [onboarded, storeHydrated, tab]);

  useEffect(() => {
    if (!WEB_CLOUD_SYNC_AVAILABLE) return;
    return watchCloudUser((user) => {
      setWebCloudUser(user);
      setWebAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (!WEB_CLOUD_SYNC_AVAILABLE || !webAuthReady) return;
    if (!webCloudUser) {
      clearVerifiedWebAccess();
      return;
    }
  }, [webAuthReady, webCloudUser]);

  useEffect(() => {
    if (!WEB_CLOUD_SYNC_AVAILABLE || !webAuthReady || !webCloudUser) return;
    let disposed = false;
    const verify = async () => {
      try {
        const status = await fetchWebBillingStatus(webCloudUser, { forceRefresh: true });
        if (disposed) return;
        if (status.authenticated) applyVerifiedWebAccess(status);
      } catch {
        /* network hiccups should not kick out an already verified cloud-sync session */
      }
    };
    const timer = window.setInterval(verify, WEB_ACCESS_RECHECK_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void verify(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [webAuthReady, webCloudUser]);

  useEffect(() => {
    if (useStore.persist.hasHydrated()) {
      setStoreHydrated(true);
      return;
    }
    return useStore.persist.onFinishHydration(() => setStoreHydrated(true));
  }, []);

  useEffect(() => {
    if (!onboarded) {
      setLaunchOpen(false);
      launchOpenedAt.current = null;
      return;
    }
    // Skip the splash when the user just finished onboarding in this session.
    if (!onboardedOnMount.current) {
      // Onboarding intentionally suppresses unsolicited surfaces while it is
      // active. Once it completes, release that guard so the first-time user
      // receives the promised tour prompt on the Home screen.
      suppressInitialPromptsRef.current = false;
      unsolicitedPromptShownRef.current = false;
      setTab("home");
      setLaunchOpen(false);
      launchOpenedAt.current = null;
      onboardedOnMount.current = true;
      return;
    }
    if (launchOpenedAt.current === null) launchOpenedAt.current = Date.now();

    // Keep the greeting over local hydration only. Native account restoration is
    // intentionally not part of this critical path; reconciliation continues in
    // the background while the persisted schedule is already usable.
    const openedAt = launchOpenedAt.current;
    const maximumGreetingMs = 4500;
    // A failed auth or receipt restore must never strand someone on the
    // greeting screen. We keep the polished launch cover for a bounded window,
    // then allow the app to continue with its last known local state.
    const hardExitTimer = window.setTimeout(() => {
      if (Capacitor.isNativePlatform()) setAccountHydrationReady(true);
      setLaunchOpen(false);
    }, Math.max(0, maximumGreetingMs - (Date.now() - openedAt)));

    if (!storeHydrated) {
      return () => window.clearTimeout(hardExitTimer);
    }

    const minimumGreetingMs = 900;
    const remaining = Math.max(0, minimumGreetingMs - (Date.now() - launchOpenedAt.current));
    const timer = window.setTimeout(() => setLaunchOpen(false), remaining);
    return () => {
      window.clearTimeout(hardExitTimer);
      window.clearTimeout(timer);
    };
  }, [onboarded, storeHydrated]);

  useEffect(() => {
    if (!onboarded || !retentionLaunchActionId) return;
    setActionMenuOpen(false);
    setTab("home");
  }, [onboarded, retentionLaunchActionId]);

  // Wait for persisted state before prompting so native startup cannot race hydration.
  useEffect(() => {
    if (!storeHydrated || !onboarded || launchOpen || tourSeen || suppressInitialPromptsRef.current || unsolicitedPromptShownRef.current) return;
    const timer = window.setTimeout(() => {
      unsolicitedPromptShownRef.current = true;
      setTourPromptOpen(true);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [storeHydrated, onboarded, launchOpen, tourSeen]);

  // A small discovery surface keeps new themes, features, and offers visible
  // without interrupting every session. The date is persisted per account, so
  // closing the card cannot make it reappear repeatedly on the same day.
  useEffect(() => {
    if (!storeHydrated || !onboarded || !remoteWhatsNewResolved || launchOpen || tourPromptOpen || activeTourFlowId || !tourSeen || !whatsNewEnabled || whatsNewOpen || suppressInitialPromptsRef.current || unsolicitedPromptShownRef.current) return;
    const today = whatsNewDayKey();
    if (whatsNewDismissedDayRef.current === today) return;
    const cofounderNewsIsNew =
      !!cloudUser?.uid &&
      cloudUser.uid === cofounderThemeAccountUid &&
      cloudUser.uid === cofounderThemeVerifiedUid &&
      typeof cofounderThemeGrantedAt === "number" &&
      (cofounderThemeAnnouncedAt ?? 0) < cofounderThemeGrantedAt;
    const dailyDiscoverySlotAvailable = shouldShowWhatsNewToday({
      preview: LOCAL_WHATS_NEW_PREVIEW,
      shownThisSession: whatsNewShownThisSessionRef.current,
      lastShownDate: whatsNewLastShownDate,
      today,
    });
    // A newly published remote message should still reach someone who already
    // opened the app earlier today. Once that launch has caught up, the normal
    // once-per-day behavior resumes.
    const remoteMessagePublishedSinceLastOpen = !LOCAL_WHATS_NEW_PREVIEW
      && !!remoteWhatsNewItems?.some((item) => item.publishedAt > Number(previousAppOpenedAtRef.current || 0));
    if (!dailyDiscoverySlotAvailable && !remoteMessagePublishedSinceLastOpen) return;
    const releaseCatalog = remoteWhatsNewItems ?? WHATS_NEW_ITEMS;
    const catalogItems = LOCAL_WHATS_NEW_PREVIEW
      ? releaseCatalog
      : whatsNewItemsSince(releaseCatalog, previousAppOpenedAtRef.current);
    // A remote theme item marked as a daily promotion replaces the locally
    // selected weather/season theme for its scheduled window. Other theme
    // releases remain normal release rows.
    const promotedTheme = releaseCatalog.find((item) => item.kind === "theme" && item.isDailyTheme);
    const releaseItems = catalogItems.filter((item) => item.kind !== "theme" || !item.isDailyTheme);
    const newItems = [
      promotedTheme || dailyThemeWhatsNewItem({ date: new Date(), region: userProfile?.region, weather: featuredThemeWeather, exclude: ownedThemes }),
      ...(cofounderNewsIsNew ? [cofounderThemeWhatsNewItem(cofounderThemeGrantedAt)] : []),
      ...releaseItems,
    ];
    if (LOCAL_WHATS_NEW_PREVIEW) whatsNewShownThisSessionRef.current = true;
    setWhatsNewItems(newItems);
    markWhatsNewShown(today);
    if (cofounderNewsIsNew) markCofounderThemeAnnounced(cofounderThemeGrantedAt);
    unsolicitedPromptShownRef.current = true;
    setWhatsNewOpen(true);
    trackAnalyticsEvent({ name: "whats_new_shown", category: "growth", feature: "whats_new" });
  }, [storeHydrated, onboarded, remoteWhatsNewResolved, remoteWhatsNewItems, launchOpen, tourPromptOpen, activeTourFlowId, tourSeen, whatsNewEnabled, whatsNewOpen, whatsNewLastShownDate, markWhatsNewShown, cloudUser?.uid, cofounderThemeAccountUid, cofounderThemeVerifiedUid, cofounderThemeGrantedAt, cofounderThemeAnnouncedAt, markCofounderThemeAnnounced, userProfile?.region, featuredThemeWeather, ownedThemes]);

  // What’s New doubles as a useful discovery surface. Ask the server for one
  // meaningful area this account has never opened or barely tried, then keep the
  // suggestion beside the release notes instead of showing a second prompt on Home.
  useEffect(() => {
    if (!whatsNewOpen || !cloudUser?.uid) return;
    const fetchKey = `${cloudUser.uid}:${whatsNewDay}`;
    if (whatsNewFeatureFetchKeyRef.current === fetchKey) return;
    whatsNewFeatureFetchKeyRef.current = fetchKey;
    let cancelled = false;
    void fetchFeatureSuggestions().then(({ unused, underused }) => {
      if (cancelled) return;
      const candidate = pickNudgeCandidate(
        [...unused, ...underused],
        featurePrompts,
        // The old web-app candidate navigated to Settings. Keep this surface
        // focused on concrete product areas with an actionable destination.
        { people: sharingEnabled, webapp: false },
      );
      setWhatsNewFeatureSuggestion(candidate);
    }).catch(() => {
      // Discovery is optional; a slow/offline analytics request must not block What's New.
    });
    return () => { cancelled = true; };
  }, [whatsNewOpen, cloudUser?.uid, whatsNewDay, featurePrompts, sharingEnabled]);

  useEffect(() => {
    if (whatsNewEnabled) return;
    setWhatsNewOpen(false);
  }, [whatsNewEnabled]);

  // If the sheet appeared before the optional weather lookup finished, refresh
  // only the daily theme row. Release ordering and the user's current scroll stay intact.
  useEffect(() => {
    if (!whatsNewOpen || !featuredThemeWeather) return;
    const promotedTheme = remoteWhatsNewItems?.find((item) => item.kind === "theme" && item.isDailyTheme);
    const next = promotedTheme || dailyThemeWhatsNewItem({ date: new Date(), region: userProfile?.region, weather: featuredThemeWeather, exclude: ownedThemes });
    setWhatsNewItems((current) => current.map((item) => item.isDailyTheme ? next : item));
  }, [whatsNewOpen, featuredThemeWeather, remoteWhatsNewItems, userProfile?.region, ownedThemes]);

  const navigateToDestination = useCallback((destination: WhatsNewDestination) => {
    if (destination.tab === "settings" && destination.settingsSection) {
      setSettingsNavigation({ id: destination.settingsSection, focus: destination.settingsFocus, theme: destination.settingsTheme });
    } else {
      setSettingsNavigation(null);
    }
    setTab(destination.tab);
  }, []);

  const navigateFromWhatsNew = useCallback((item: WhatsNewItem) => {
    whatsNewDismissedDayRef.current = whatsNewDayKey();
    setWhatsNewOpen(false);
    setActionMenuOpen(false);
    navigateToDestination(item.destination);
  }, [navigateToDestination]);

  const navigateFromWhatsNewFeature = useCallback((feature: DiscoverableFeature) => {
    const meta = FEATURE_NUDGE_META[feature];
    dismissFeaturePrompt(featureNudgeDismissKey(feature));
    setWhatsNewFeatureSuggestion(null);
    whatsNewDismissedDayRef.current = whatsNewDayKey();
    setWhatsNewOpen(false);
    setActionMenuOpen(false);
    navigateToDestination({ tab: meta.tab });
  }, [dismissFeaturePrompt, navigateToDestination]);

  const dismissWhatsNewFeature = useCallback((feature: DiscoverableFeature) => {
    dismissFeaturePrompt(featureNudgeDismissKey(feature));
    setWhatsNewFeatureSuggestion(null);
  }, [dismissFeaturePrompt]);

  const openFeedbackFromWhatsNew = useCallback(() => {
    trackAnalyticsEvent({ name: "whats_new_feedback_action", category: "growth", feature: "whats_new", target: "feedback" });
    haptics.impact("light");
    whatsNewDismissedDayRef.current = whatsNewDayKey();
    setWhatsNewOpen(false);
    setActionMenuOpen(false);
    navigateToDestination({ tab: "settings", settingsSection: "feedback" });
  }, [navigateToDestination]);

  // A persisted sheet can outlive a sign-out while React is still rendering.
  // Keep account-earned announcements out of that short window as well.
  const visibleWhatsNewItems = whatsNewItems.filter((item) => {
    if (!item.id.startsWith("cofounder-theme-")) return true;
    return !!cloudUser?.uid
      && cloudUser.uid === cofounderThemeAccountUid
      && cloudUser.uid === cofounderThemeVerifiedUid
      && typeof cofounderThemeGrantedAt === "number";
  });

  // simulate recurring billing roll-over + request notification permission on launch
  useEffect(() => {
    const onReferralExpired = (event: Event) => {
      const detail = (event as CustomEvent<ReferralPromoExpiry>).detail;
      if (!detail?.expiryId || !claimReferralExpiryPaywall(detail.expiryId)) return;
      openAppPaywall("referral_expired", "monthly");
    };
    const onActiveEventLimit = () => openAppPaywall("active_event_limit");
    window.addEventListener(REFERRAL_PROMO_EXPIRED_EVENT, onReferralExpired);
    window.addEventListener("fasti-active-event-limit", onActiveEventLimit);
    return () => {
      window.removeEventListener(REFERRAL_PROMO_EXPIRED_EVENT, onReferralExpired);
      window.removeEventListener("fasti-active-event-limit", onActiveEventLimit);
    };
  }, [openAppPaywall]);

  useEffect(() => {
    let stopBillingListener: (() => void) | null = null;
    let stopAuthListener: (() => void) | null = null;
    let stopBillingResumeListener: (() => void) | null = null;
    let disposed = false;
    let reviewTimer: ReturnType<typeof setTimeout> | null = null;
    reconcileBilling();
    if (Capacitor.isNativePlatform()) setAccountHydrationReady(false);
    failStaleImports();
    if (onboarded && notifEnabled) notifPermission().catch(() => {});
    // Count mature sessions only; review requests happen after a successful value
    // moment, never on launch, and share the once-per-session growth-prompt guard.
    if (onboarded) {
      reviewTimer = setTimeout(() => {
        import("./lib/review").then((m) => m.maybeRequestReviewInApp()).catch(() => {});
        import("./lib/referralPrompt").then((m) => m.noteReferralPromptSession()).catch(() => {});
      }, 4000);
    }
    // Sync RevenueCat → app tier on every supported platform.
    (async () => {
      try {
        const [{ listenForCustomerInfoUpdates }, { auth }] = await Promise.all([
          import("./lib/billing"),
          import("./lib/firebase"),
        ]);
        const refreshStoreEntitlement = async (force = false) => {
          const currentUser = auth?.currentUser;
          const ent = currentUser?.uid
            ? (await syncAccountBillingIdentity(currentUser)).tier
            : await useStore.getState().syncStoreEntitlement({ force });
          if (disposed) return;
          // Signed-in users recheck both the account API and RevenueCat on resume,
          // keeping iOS, Android, and web on one authoritative entitlement decision.
          return ent;
        };
        if (auth?.currentUser?.uid) import("./lib/beta").then((m) => m.syncAndroidBetaReward()).catch(() => {});
        stopBillingListener = await listenForCustomerInfoUpdates((entitlement) => {
          const currentUser = auth?.currentUser;
          if (!currentUser?.uid) {
            // Guest purchases are valid and intentionally use RevenueCat's
            // anonymous customer. Apply the callback immediately so a completed
            // Apple/Google checkout unlocks the current install without requiring
            // an unrelated Firebase sign-in, then let the normal sync confirm it.
            useStore.getState().applyStoreEntitlement(entitlement);
            useStore.getState().reconcileBilling();
            return;
          }
          // CustomerInfo callbacks can be delivered after a login/logout
          // has started. Re-run the same account-bound reconciliation instead of
          // applying that raw callback to whichever Fasti account is now active.
          void syncAccountBillingIdentity(currentUser).catch(() => {});
        });
        const finishAccountHydration = (user: User | null) => {
          if (disposed || !Capacitor.isNativePlatform()) return;
          setAccountHydrationReady(false);
          if (!user?.uid) {
            void refreshStoreEntitlement(true).finally(() => {
              if (!disposed) setAccountHydrationReady(true);
            });
            return;
          }
          void hydrateSignedInAccount(user).finally(() => {
            if (!disposed && auth?.currentUser?.uid === user.uid) setAccountHydrationReady(true);
          });
        };
        stopAuthListener = auth?.onAuthStateChanged((user) => {
          finishAccountHydration(user);
          if (user?.uid) {
            // Every authenticated session follows the exact same restore path as
            // every explicit sign-in button. It coalesces with direct/redirect
            // callers, so auth-state delivery cannot race their cloud merge.
            void hydrateSignedInAccount(user);
            import("./lib/beta").then((m) => m.syncAndroidBetaReward()).catch(() => {});
            // Native push can obtain a device token before Firebase finishes
            // restoring this account. Retry it now under the authenticated user.
            import("./lib/pushNotify").then((m) => m.retryCachedPushRegistration()).catch(() => {});
          } else {
            // A push token belongs to the signed-in account, never the device
            // forever. Remove it on sign-out so another person's alerts cannot
            // arrive on this device while it is between accounts.
            import("./lib/pushNotify").then((m) => m.unregisterPushNotifications()).catch(() => {});
          }
        }) || null;
        // Firebase normally invokes the listener immediately. If the auth
        // adapter is unavailable, do not leave a native install behind the
        // loading barrier forever.
        if (!stopAuthListener) finishAccountHydration(auth?.currentUser || null);
        try {
          const { App: CapApp } = await import("@capacitor/app");
          const sub = await CapApp.addListener("appStateChange", ({ isActive }) => {
            if (!isActive || disposed) return;
            refreshStoreEntitlement(true).catch(() => {});
          });
          stopBillingResumeListener = () => {
            sub.remove().catch(() => {});
          };
        } catch {
          /* app-state listener unavailable */
        }
        if (disposed && stopBillingListener) stopBillingListener();
        if (disposed && stopAuthListener) stopAuthListener();
        if (disposed && stopBillingResumeListener) stopBillingResumeListener();
      } catch { /* billing unavailable */ }
    })();
    return () => {
      disposed = true;
      if (reviewTimer) clearTimeout(reviewTimer);
      stopBillingListener?.();
      stopAuthListener?.();
      stopBillingResumeListener?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Remote delivery has to follow live settings too. Re-registering an existing
  // token only updates metadata server-side; it does not show another OS prompt.
  useEffect(() => {
    if (!storeHydrated) return;
    import("./lib/pushNotify")
      .then((module) => module.syncPushNotificationPreferences({
        notificationsEnabled: onboarded && notifEnabled,
        sharingEnabled,
        chatNotificationsEnabled,
        mutedChatIds,
      }))
      .catch(() => {});
  }, [chatNotificationsEnabled, mutedChatIds, notifEnabled, onboarded, sharingEnabled, storeHydrated]);

  // hide the bottom dock while the on-screen keyboard is up (native resizes the
  // webview, which would otherwise float the fixed dock just above the keyboard)
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    (async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform()) return;
        const { Keyboard } = await import("@capacitor/keyboard");
        const isTextEntry = (target: EventTarget | null): target is HTMLElement => {
          if (!(target instanceof HTMLElement)) return false;
          return target.matches("input:not([type='hidden']), textarea, [contenteditable='true']");
        };
        const keepFocusedEntryVisible = (target: EventTarget | null) => {
          if (!isTextEntry(target)) return;
          // ChatScreen owns its fixed composer and explicitly re-anchors the
          // message list to the newest message after keyboard resize. Calling
          // scrollIntoView on the fixed textarea itself scrolls the page/list
          // toward the focused control and can expose older conversation rows.
          if (target.dataset.chatComposer === "true") return;
          // Focus can arrive a frame before the native keyboard resize. Use nearest
          // instead of a smooth center scroll: it avoids the visible jump/lag and
          // preserves the user's position on long calendar, import, and settings pages.
          const scroll = () => {
            if (document.activeElement === target) target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
          };
          window.requestAnimationFrame(scroll);
          window.requestAnimationFrame(() => window.requestAnimationFrame(scroll));
        };
        const onFocusIn = (event: FocusEvent) => {
          if (!isTextEntry(event.target)) return;
          // Hide the dock immediately on focus, before keyboardWillShow arrives.
          // This closes the race that left composer bars underneath the dock.
          setKeyboardOpen(true);
          setActionMenuOpen(false);
          keepFocusedEntryVisible(event.target);
        };
        const onFocusOut = () => {
          window.setTimeout(() => {
            if (isTextEntry(document.activeElement)) return;
            const viewport = window.visualViewport;
            // A composer action can temporarily move focus to its send/attach
            // button while the keyboard is still visible. Keep the dock hidden
            // until the native keyboard lifecycle reports that it is gone.
            if (viewport && viewport.height < window.innerHeight - 120) return;
            setKeyboardOpen(false);
          }, 80);
        };
        document.addEventListener("focusin", onFocusIn, true);
        document.addEventListener("focusout", onFocusOut, true);
        const show = await Keyboard.addListener("keyboardWillShow", () => {
          setKeyboardOpen(true);
          setActionMenuOpen(false);
          // The webview has just resized; do one final nearest-only correction.
          keepFocusedEntryVisible(document.activeElement);
        });
        const hide = await Keyboard.addListener("keyboardWillHide", () => setKeyboardOpen(false));
        cleanup = () => {
          show.remove();
          hide.remove();
          document.removeEventListener("focusin", onFocusIn, true);
          document.removeEventListener("focusout", onFocusOut, true);
        };
      } catch { /* keyboard plugin unavailable */ }
    })();
    return () => cleanup?.();
  }, []);

  // Android hardware/gesture back button: dismiss the top overlay → close the
  // action menu → return to Today → exit. Without this, Back closes the whole app.
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const menuRef = useRef(actionMenuOpen);
  menuRef.current = actionMenuOpen;
  useEffect(() => {
    let remove: (() => void) | null = null;
    let disposed = false;
    (async () => {
      try {
        const { App: CapApp } = await import("@capacitor/app");
        const sub = await CapApp.addListener("backButton", () => {
          if (runBackHandler()) return; // a sheet / Wrapped / modal was open
          if (menuRef.current) { setActionMenuOpen(false); return; }
          if (tabRef.current !== "home") { setTab("home"); return; }
          CapApp.exitApp();
        });
        if (disposed) sub.remove();
        else remove = () => sub.remove();
      } catch { /* web, or @capacitor/app not installed */ }
    })();
    return () => { disposed = true; remove?.(); };
  }, []);

  useEffect(() => watchCloudUser((user) => {
    setCloudUser(user);
    setCloudIdentityReady(true);
  }), []);

  // Theme rewards are never inferred from an entered email or a client flag.
  // The server resolves them from the current Firebase bearer token, then this
  // shared web/native layer applies the verified entitlement locally.
  useEffect(() => {
    // Do not revoke an account-earned theme while Firebase is still restoring
    // the persisted native session after an offload, reinstall, or cold start.
    if (!cloudIdentityReady) return;
    if (!cloudUser?.uid) {
      setCofounderThemeVerifiedUid(null);
      // Do not retain an account-earned theme after the account leaves this
      // device. A later signed-in account must pass the verified server lookup.
      useStore.getState().setCofounderThemeReward(null);
      return;
    }
    setCofounderThemeVerifiedUid(null);
    if (useStore.getState().cofounderThemeAccountUid !== cloudUser.uid) {
      useStore.getState().setCofounderThemeReward(null);
    }
    let cancelled = false;
    void fetchFeedbackRewards().then((rewards) => {
      if (cancelled) return;
      const cofounderReward = rewards
        .filter((reward) => reward.userUid === cloudUser.uid && reward.themeId === "cofounder_theme")
        .map((reward) => Date.parse(reward.grantedAt))
        .filter(Number.isFinite)
        .sort((first, second) => second - first)[0];
      const state = useStore.getState();
      if (cofounderReward) {
        state.setCofounderThemeReward(cofounderReward, cloudUser.uid);
        setCofounderThemeVerifiedUid(cloudUser.uid);
        return;
      }
      state.setCofounderThemeReward(null);
      setCofounderThemeVerifiedUid(null);
    }).catch(() => {
      // A temporary offline launch must not revoke an already-verified reward.
    });
    return () => { cancelled = true; };
  }, [cloudIdentityReady, cloudUser?.uid]);

  // Deep links — e.g. the home-screen widget opens fasti://planner to jump into the planner chat.
  useEffect(() => {
    let remove: (() => void) | null = null;
    let disposed = false;
    const route = (url?: string | null) => {
      if (!url) return;
      rememberPartnerReferralFromUrl(url);
      const shareToken = shareLinkTokenFromUrl(url);
      if (shareToken) { setPendingShareLinkToken(shareToken); return; }
      const groupToken = groupInviteTokenFromUrl(url);
      if (groupToken) { setPendingGroupInviteToken(groupToken); return; }
      const peopleInvite = socialProfileInviteFromUrl(url);
      if (peopleInvite) {
        setPendingPeopleInvite(socialProfileInviteQuery(peopleInvite));
        setTab("people");
        return;
      }
      if (isWidgetPomodoroUrl(url)) {
        openPomodoroFromWidget();
        return;
      }
      const u = url.toLowerCase();
      if (u.includes("planner") || u.includes("assistant")) setTab("assistant");
      else if (u.includes("calendar")) setTab("calendar");
      else if (u.includes("import")) setTab("import");
      else setTab("home");
    };
    // Web: the app can also be opened directly at https://getfasti.com/s/<token>
    // before any install happens — no native deep-link event fires for that case.
    if (!Capacitor.isNativePlatform()) route(window.location.href);
    (async () => {
      try {
        const { App: CapApp } = await import("@capacitor/app");
        const launch = await CapApp.getLaunchUrl();
        route(launch?.url);
        const sub = await CapApp.addListener("appUrlOpen", (event) => route(event.url));
        if (disposed) sub.remove();
        else remove = () => sub.remove();
      } catch { /* web, or @capacitor/app not installed */ }
    })();
    return () => { disposed = true; remove?.(); };
  }, [openPomodoroFromWidget]);

  useEffect(() => {
    const onOpenPomodoro = () => {
      takePendingWidgetPomodoroOpen();
      openPomodoroFromWidget();
    };
    window.addEventListener(WIDGET_POMODORO_OPEN_EVENT, onOpenPomodoro);
    const pending = window.setTimeout(() => {
      if (takePendingWidgetPomodoroOpen()) openPomodoroFromWidget();
    }, 0);
    return () => {
      window.clearTimeout(pending);
      window.removeEventListener(WIDGET_POMODORO_OPEN_EVENT, onOpenPomodoro);
    };
  }, [openPomodoroFromWidget]);

  // A tapped night-before reminder asks to open a specific day on Home.
  useEffect(() => {
    const onOpenDay = (event: Event) => {
      const date = (event as CustomEvent<{ date?: string }>).detail?.date;
      if (!date) return;
      setTab("home");
      setDayJump((prev) => ({ date, n: (prev?.n ?? 0) + 1 }));
    };
    const onOpenWeeklyReview = () => {
      setTab("home");
      setWeeklyReviewJump((n) => n + 1);
    };
    const onOpenCheckin = () => {
      setActionMenuOpen(false);
      setTab("home");
      setCheckInJump((n) => n + 1);
    };
    const onOpenPeople = (event: Event) => {
      setActionMenuOpen(false);
      setTab("people");
      const chatId = (event as CustomEvent<{ chatId?: string }>).detail?.chatId;
      // PeopleScreen is lazy-mounted when the tab changes. Queue the exact chat
      // route until that screen has had a chance to attach its listener.
      if (chatId) window.setTimeout(() => window.dispatchEvent(new CustomEvent("fasti-open-chat", { detail: { chatId } })), 120);
    };
    const onOpenCourseFlashcards = (event: Event) => {
      const courseId = (event as CustomEvent<{ courseId?: string }>).detail?.courseId;
      if (!courseId) return;
      setActionMenuOpen(false);
      setTab("courses");
      const requestId = `flashcards-notification-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let attempts = 0;
      let interval: number | null = null;
      const cleanup = () => {
        if (interval !== null) window.clearInterval(interval);
        window.removeEventListener("fasti-study-session-opened", onOpened);
      };
      const onOpened = (openedEvent: Event) => {
        if ((openedEvent as CustomEvent<{ requestId?: string }>).detail?.requestId === requestId) cleanup();
      };
      const dispatch = () => {
        attempts += 1;
        window.dispatchEvent(new CustomEvent("fasti-open-study-session", {
          detail: { requestId, courseId, generate: false, count: 5 },
        }));
        if (attempts >= 12) cleanup();
      };
      window.addEventListener("fasti-study-session-opened", onOpened);
      window.setTimeout(() => {
        dispatch();
        if (attempts < 12) interval = window.setInterval(dispatch, 180);
      }, 150);
    };
    const onOpenCourseMaterials = (event: Event) => {
      const courseId = (event as CustomEvent<{ courseId?: string }>).detail?.courseId;
      if (!courseId) return;
      setActionMenuOpen(false);
      setTab("courses");
      const requestId = `course-materials-notification-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let attempts = 0;
      let interval: number | null = null;
      const cleanup = () => {
        if (interval !== null) window.clearInterval(interval);
        window.removeEventListener("fasti-course-materials-opened", onOpened);
      };
      const onOpened = (openedEvent: Event) => {
        if ((openedEvent as CustomEvent<{ requestId?: string }>).detail?.requestId === requestId) cleanup();
      };
      const dispatch = () => {
        attempts += 1;
        window.dispatchEvent(new CustomEvent("fasti-open-course-materials", { detail: { requestId, courseId } }));
        if (attempts >= 12) cleanup();
      };
      window.addEventListener("fasti-course-materials-opened", onOpened);
      window.setTimeout(() => {
        dispatch();
        if (attempts < 12) interval = window.setInterval(dispatch, 180);
      }, 150);
    };
    // The product tour drives navigation through these events (the tour engine lives
    // outside React, so it can't call setTab directly).
    const onTourNav = (event: Event) => {
      const next = (event as CustomEvent<{ tab?: Tab }>).detail?.tab;
      if (!next) return;
      setActionMenuOpen(false);
      setTab(next);
    };
    const onTourActionMenu = (event: Event) => {
      setActionMenuOpen(!!(event as CustomEvent<{ open?: boolean }>).detail?.open);
    };
    window.addEventListener("fasti-open-day", onOpenDay);
    window.addEventListener("fasti-open-weekly-review", onOpenWeeklyReview);
    window.addEventListener("fasti-open-checkin", onOpenCheckin);
    window.addEventListener("fasti-open-people", onOpenPeople);
    window.addEventListener("fasti-open-course-flashcards", onOpenCourseFlashcards);
    window.addEventListener("fasti-course-materials-notification-opened", onOpenCourseMaterials);
    window.addEventListener("fasti-tour-nav", onTourNav);
    window.addEventListener("fasti-tour-action-menu", onTourActionMenu);
    return () => {
      window.removeEventListener("fasti-open-day", onOpenDay);
      window.removeEventListener("fasti-open-weekly-review", onOpenWeeklyReview);
      window.removeEventListener("fasti-open-checkin", onOpenCheckin);
      window.removeEventListener("fasti-open-people", onOpenPeople);
      window.removeEventListener("fasti-open-course-flashcards", onOpenCourseFlashcards);
      window.removeEventListener("fasti-course-materials-notification-opened", onOpenCourseMaterials);
      window.removeEventListener("fasti-tour-nav", onTourNav);
      window.removeEventListener("fasti-tour-action-menu", onTourActionMenu);
    };
  }, []);

  const quickAddDate = tab === "calendar" ? calendarDate : todayISO();
  const quickAddInitial = useMemo(() => ({ date: quickAddDate }), [quickAddDate]);
  const onQuickSave = async (e: Omit<SchedEvent, "id">) => {
    let currentTier = tier;
    let limits = TIERS[currentTier].limits;
    if (limits.activeEvents >= 0 && events.length >= limits.activeEvents) {
      currentTier = await useStore.getState().syncStoreEntitlement({ force: true });
      limits = TIERS[currentTier].limits;
    }
    if (limits.activeEvents >= 0 && useStore.getState().events.length >= limits.activeEvents) {
      haptics.warning();
      openAppPaywall("active_event_limit");
      return;
    }
    addEvent(e);
    trackAnalyticsEvent({
      name: "event_created",
      category: "feature",
      feature: "calendar",
      screen: tab,
      meta: { category: e.category, allDay: !!e.allDay, reminder: !!e.reminder },
    });
    // Count a manually created schedule item as a value moment. The review module
    // still waits for mature usage and multiple outcomes before showing anything.
    void import("./lib/review").then((m) => m.maybeRequestReviewAfterPositiveOutcome("event_created"));
    setEditorOpen(false);
  };

  const runBackgroundImport = useCallback((id: string, input: ImportRunInput) => {
    if (runningImportIds.current.has(id)) return;
    const jobSnapshot = () => useStore.getState().importJobs.find((j) => j.id === id);
    const isCancelled = () => {
      const state = useStore.getState();
      return state.cancelledImportJobIds.includes(id) || !state.importJobs.some((j) => j.id === id);
    };
    const throwIfCancelled = () => {
      if (isCancelled()) throw new ImportCancelledError();
    };
    if (isCancelled()) return;
    runningImportIds.current.add(id);
    const existing = jobSnapshot();
    updateImportJob(id, {
      status: "uploading",
      ...(input.source === "server" ? {} : { source: input.source }),
      messageKey: undefined,
      lastStartedAt: Date.now(),
      attempts: (existing?.attempts || 0) + 1,
    });
    const notifyDone = async (ok: boolean) => {
      if (isCancelled()) return;
      if (!useStore.getState().notifPrefs.enabled) return;
      try {
        const allowed = await notifPermission();
        if (allowed && !isCancelled()) void sendImportDoneNotification(input.label, ok);
      } catch {
        /* notification unavailable */
      }
    };
    void (async () => {
      let terminal = false;
      let retryAfterEntitlementRefresh = false;
      try {
        let importTier = useStore.getState().tier;
        if (!tierAllowsImportKind(importTier, input.kind)) {
          importTier = await useStore.getState().syncStoreEntitlement({ force: true });
        }
        if (!tierAllowsImportKind(importTier, input.kind)) {
          terminal = true;
          updateImportJob(id, { status: "error", messageKey: "import.errSyllabusUpgrade" });
          openAppPaywall("syllabus_import", "yearly", "syllabusAi");
          haptics.warning();
          return;
        }
        const startOrResumeJob = async (): Promise<ExtractJob> => {
          throwIfCancelled();
          if (input.source === "server") return getExtractJob(input.serverJobId);
          const started = input.source === "file"
            ? await startExtractJobFromFile(input.file, todayISO(), { mode: input.kind, clientJobKey: input.clientJobKey || id })
            : await startExtractJobFromText(input.text, todayISO(), { mode: input.kind, clientJobKey: input.clientJobKey || id });
          throwIfCancelled();
          updateImportJob(id, { serverJobId: started.id, resumable: true });
          return started;
        };
        const serverJob: ExtractJob = await startOrResumeJob();
        throwIfCancelled();
        const completedJob = serverJob.status === "processing" ? await waitForExtractJob(serverJob.id, { isCancelled }) : serverJob;
        throwIfCancelled();
        if (completedJob.status === "error" || !completedJob.result) throw new Error(completedJob.error || "extract job failed");
        const extracted = completedJob.result;
        const { events: evs, scheduleCount } = extracted;
        if (!evs.length) {
          terminal = true;
          throwIfCancelled();
          updateImportJob(id, { status: "error", messageKey: "import.errNone" });
          void notifyDone(false);
          haptics.warning();
          return;
        }
        // Rotation math for A/B(/C) alternating imports. The variation determines its
        // slot in the cycle; the cycle length = (rotationCount × rotationWeeks) weeks.
        // Each variation's events get an offset for their slot and an explicit step
        // covering the full cycle, so they only land in their assigned weeks. A simple
        // weekly recurrence keeps weekly-cadence imports working unchanged.
        const variationIdx = input.variation === "c" ? 2 : input.variation === "b" ? 1 : 0;
        const rotationCount = input.rotationCount ?? (input.variation !== "a" ? 2 : 1);
        const rotationWeeks = input.rotationWeeks ?? 1;
        const isRotating = rotationCount > 1 && input.recurrence === "weekly";
        const cycleStepDays = isRotating ? rotationCount * rotationWeeks * 7 : 0;
        const offsetDays = isRotating ? variationIdx * rotationWeeks * 7 : (input.recurrence === "biweekly" && input.variation === "b" ? 7 : 0);
        let results = evs.flatMap((e) => {
          const baseDate = normalizeImportDate(e.date);
          if (!baseDate) return [];
          const rawStart = normalizeTimeValue(e.start);
          const rawEnd = normalizeTimeValue(e.end);
          const timed = !e.allDay && !e.reminder;
          if (timed && (!rawStart || !rawEnd || rawEnd <= rawStart)) return [];
          const recurrence = input.kind === "syllabus" ? normalizeImportRecurrence(e.recurrence) : input.recurrence;
          const date = alignImportDateToPeriod(baseDate, recurrence, input.startDate, offsetDays);
          if (recurrence !== "none" && !input.indefinite && input.endDate && dayjs(date).isAfter(input.endDate, "day")) return [];
          const recurrenceStepDays = recurrence === "weekly" && cycleStepDays ? cycleStepDays : undefined;
          const weekday = dayjs(date).format("d");
          const draft = sanitizeEventDraft({
            ...e,
            category: input.category,
            importCategory: input.category,
            date,
            recurrence,
            recurrenceEnd: importRecurrenceEnd({ ...input, recurrence }, date),
            recurrenceStepDays,
            reminderLeadMinutes: input.reminderLeadMinutes,
            notes: input.kind === "syllabus" ? [e.notes, "Imported from syllabus"].filter(Boolean).join("\n") : e.notes,
          });
          const seriesKey = [
            input.label,
            input.variation,
            draft.title.toLowerCase().replace(/\s+/g, " ").trim(),
            weekday,
            draft.start,
            input.category,
          ].join("|");
          return [{ ...draft, seriesKey, _selected: true }];
        });
        if (input.category === "school") {
          results = filterDuplicateMeetings(results, useStore.getState().events).kept;
        }
        if (!results.length) {
          terminal = true;
          throwIfCancelled();
          updateImportJob(id, { status: "error", messageKey: "import.errNone" });
          void notifyDone(false);
          haptics.warning();
          return;
        }
        throwIfCancelled();
        bumpUploads(scheduleCount); // only successful schedules with usable results count
        notifyUploadAllowanceChanged();
        terminal = true;
        updateImportJob(id, {
          status: "ready",
          results,
        });
        trackAnalyticsEvent({
          name: "import_ready",
          category: "feature",
          feature: "import",
          meta: { source: input.source, kind: input.kind, category: input.category, events: results.length, schedules: scheduleCount },
        });
        void notifyDone(true);
        haptics.success();
      } catch (err) {
        terminal = true;
        if (isImportCancelledError(err) || isCancelled()) return;
        const source = importSourceForMessage(input, jobSnapshot()?.source);
        const uploadQuotaReached = isQuotaError(err, "uploads") || (err instanceof Error && err.message === "quota_exceeded");
        if (uploadQuotaReached) {
          const freshTier = await useStore.getState().syncStoreEntitlement({ force: true });
          const freshLimits = TIERS[freshTier].limits;
          const paidTierStillHasLocalRoom = freshTier !== "free" && (freshLimits.uploadsPerMonth < 0 || useStore.getState().freshUsage().uploads < freshLimits.uploadsPerMonth);
          if (paidTierStillHasLocalRoom && (jobSnapshot()?.attempts || 0) < MAX_ENTITLEMENT_RETRY_ATTEMPTS) {
            terminal = false;
            retryAfterEntitlementRefresh = true;
            updateImportJob(id, { status: "uploading", messageKey: undefined });
            return;
          }
          if (freshTier === "free") openAppPaywall("upload_limit", "yearly", "uploadLimit");
        }
        updateImportJob(id, {
          status: "error",
          messageKey: importErrorMessageKey(err, source),
        });
        trackAnalyticsEvent({
          name: "import_failed",
          category: "feature",
          feature: "import",
          meta: { source, kind: input.kind, category: input.category },
        });
        void notifyDone(false);
        haptics.error();
      } finally {
        runningImportIds.current.delete(id);
        if (retryAfterEntitlementRefresh && !isCancelled()) {
          window.setTimeout(() => runBackgroundImport(id, input), 350);
        } else if (terminal || isCancelled()) {
          // Keep the original source for a failed job so the user can retry it
          // manually. Successful/cancelled jobs still clean up their local payload.
          const latest = jobSnapshot();
          if (!latest || latest.status !== "error") void deleteImportPayload(id).catch(() => {});
        }
      }
    })();
  }, [bumpUploads, openAppPaywall, updateImportJob]);

  const retryImportJob = useCallback(async (job: import("./lib/importJob").ImportJob) => {
    if (job.status !== "error" || runningImportIds.current.has(job.id)) return;
    const payload = await loadImportPayload(job.id).catch(() => null);
    if (!payload) return;
    updateImportJob(job.id, {
      status: "uploading",
      source: payload.source,
      resumable: true,
      dismissed: false,
      messageKey: undefined,
      serverJobId: undefined,
    });
    const base = {
      label: job.label,
      category: job.category,
      recurrence: job.recurrence,
      startDate: job.startDate,
      endDate: job.endDate,
      indefinite: job.indefinite,
      kind: job.kind,
      variation: job.variation,
      reminderLeadMinutes: job.reminderLeadMinutes,
      parentImportId: job.parentImportId,
      rotationCount: job.rotationCount,
      rotationWeeks: job.rotationWeeks,
      clientJobKey: crypto.randomUUID(),
    };
    runBackgroundImport(job.id, payload.source === "file"
      ? { ...base, source: "file", file: payload.file }
      : { ...base, source: "text", text: payload.text });
  }, [runBackgroundImport, updateImportJob]);

  const resumeUploadingImports = useCallback(async () => {
    const jobs = useStore.getState().importJobs.filter((j) => j.status === "uploading");
    const bgAt = backgroundedAtRef.current;
    for (const job of jobs) {
      // A run is only "live" if it's flagged running AND wasn't started before the app
      // was last backgrounded (the OS suspends the webview, killing the in-flight fetch).
      // If it was interrupted, clear the stale flag so we can re-fire it.
      const startedAt = job.lastStartedAt || job.createdAt;
      const interruptedByBackground = bgAt != null && startedAt <= bgAt;
      if (runningImportIds.current.has(job.id)) {
        if (!interruptedByBackground) continue;
        runningImportIds.current.delete(job.id);
      }
      const base = {
        label: job.label,
        category: job.category,
        recurrence: job.recurrence,
        startDate: job.startDate,
        endDate: job.endDate,
        indefinite: job.indefinite,
        kind: job.kind,
        variation: job.variation,
        reminderLeadMinutes: job.reminderLeadMinutes,
        parentImportId: job.parentImportId,
        rotationCount: job.rotationCount,
        rotationWeeks: job.rotationWeeks,
      };
      if (job.serverJobId) {
        updateImportJob(job.id, { resumable: true });
        runBackgroundImport(job.id, { ...base, source: "server", serverJobId: job.serverJobId });
        continue;
      }
      const payload = await loadImportPayload(job.id).catch(() => null);
      if (!payload) {
        const age = Date.now() - (job.lastStartedAt || job.createdAt);
        if (age > 15_000) updateImportJob(job.id, { status: "error", messageKey: "import.errInterrupted", resumable: false });
        continue;
      }
      const input: ImportRunInput = payload.source === "file"
        ? { ...base, source: "file", file: payload.file }
        : { ...base, source: "text", text: payload.text };
      updateImportJob(job.id, { resumable: true, source: payload.source });
      runBackgroundImport(job.id, input);
    }
  }, [runBackgroundImport, updateImportJob]);

  useEffect(() => {
    if (!storeHydrated) return;
    let disposed = false;
    let removeNativeListener: (() => void) | null = null;
    const resume = () => {
      if (!disposed) void resumeUploadingImports();
    };
    resume();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") resume();
      else backgroundedAtRef.current = Date.now();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    (async () => {
      try {
        const { App: CapApp } = await import("@capacitor/app");
        const sub = await CapApp.addListener("appStateChange", ({ isActive }) => {
          if (isActive) resume();
          else backgroundedAtRef.current = Date.now();
        });
        removeNativeListener = () => {
          sub.remove().catch(() => {});
        };
        if (disposed) removeNativeListener();
      } catch {
        /* native app state unavailable */
      }
    })();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      removeNativeListener?.();
    };
  }, [resumeUploadingImports, storeHydrated]);

  const startBackgroundImport = async (input: ResumableImportInput) => {
    let importTier = useStore.getState().tier;
    if (!tierAllowsImportKind(importTier, input.kind)) {
      importTier = await useStore.getState().syncStoreEntitlement({ force: true });
    }
    if (!tierAllowsImportKind(importTier, input.kind)) {
      openAppPaywall("syllabus_import", "yearly", "syllabusAi");
      haptics.warning();
      throw new Error("syllabus_ai_upgrade_required");
    }
    const sourceFingerprint = await importFingerprint(input);
    const duplicate = sourceFingerprint
      ? useStore.getState().importJobs.find((job) => job.status === "ready" && !job.accepted && job.sourceFingerprint === sourceFingerprint && job.results?.length)
      : null;
    if (duplicate) {
      // Reuse an unreviewed identical result rather than paying for the same
      // extraction twice. The fingerprint includes every transformation option,
      // so this cannot mix dates/categories from a different import setup.
      updateImportJob(duplicate.id, { dismissed: false });
      trackAnalyticsEvent({
        name: "import_deduped",
        category: "feature",
        feature: "import",
        meta: { source: input.source, kind: input.kind, category: input.category },
      });
      return duplicate.id;
    }
    const id = addImportJob({
      label: input.label,
      category: input.category,
      source: input.source,
      recurrence: input.recurrence,
      startDate: input.startDate,
      endDate: input.endDate,
      indefinite: input.indefinite,
      kind: input.kind,
      variation: input.variation,
      reminderLeadMinutes: input.reminderLeadMinutes,
      parentImportId: input.parentImportId,
      rotationCount: input.rotationCount,
      rotationWeeks: input.rotationWeeks,
      sourceFingerprint: sourceFingerprint || undefined,
    });
    trackAnalyticsEvent({
      name: "import_started",
      category: "feature",
      feature: "import",
      screen: "import",
      meta: { source: input.source, kind: input.kind, category: input.category },
    });
    haptics.impact("medium");
    try {
      await saveImportPayload(id, input);
      updateImportJob(id, { resumable: true });
    } catch {
      // The in-memory import can still finish; it just cannot be replayed after a cold kill.
      updateImportJob(id, { resumable: false });
    }
    runBackgroundImport(id, input);
    return id;
  };

  const signOutWebApp = useCallback(async () => {
    if (!WEB_CLOUD_SYNC_AVAILABLE) return;
    try {
      await signOutCloud();
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      clearVerifiedWebAccess();
      setWebCloudUser(null);
      setActionMenuOpen(false);
      setTab("home");
    }
  }, []);

  return (
    <div className={`app-shell relative h-full${keyboardOpen ? " keyboard-open" : ""}`} style={{ minHeight: "100dvh" }}>
      <style>{`
        [aria-live="polite"] [role="dialog"][aria-modal="true"] {
          background: var(--bg-soft) !important;
          max-height: calc(100dvh - var(--safe-top) - var(--safe-bottom) - 24px);
          overflow-x: hidden;
          overflow-y: auto;
          overscroll-behavior: contain;
        }
        @media (max-height: 420px) {
          [aria-live="polite"] [role="dialog"][aria-modal="true"].fixed[style*="bottom"] {
            top: max(8px, var(--safe-top)) !important;
            bottom: auto !important;
            max-height: 44dvh;
          }
          [aria-live="polite"] [role="dialog"][aria-modal="true"].fixed[style*="top"] {
            top: auto !important;
            bottom: max(8px, var(--safe-bottom)) !important;
            max-height: 44dvh;
          }
          [aria-live="polite"] [role="dialog"][aria-modal="true"].fixed > div:last-child {
            position: sticky;
            bottom: 0;
            z-index: 1;
            padding-top: 8px;
            background: var(--bg-soft);
          }
          [aria-live="polite"] [role="dialog"][aria-modal="true"].fixed > div:last-child button {
            height: 40px;
            min-height: 40px !important;
            padding-top: 8px;
            padding-bottom: 8px;
          }
        }
      `}</style>
      <div className="aurora" />
      <ThemeBackdrop theme={accent} />
      {!isAndroidNative && <div className="theme-motion-layer" aria-hidden="true" />}
      <div className="app-texture" aria-hidden="true" />
      <main className="relative z-10 h-full" style={{ minHeight: "100dvh" }}>
        {/* Local persistence is the critical startup dependency. Native auth, billing and
            cloud reconciliation continue behind the UI so a slow network cannot turn a
            usable cached schedule into a blank launch screen. */}
        {!storeHydrated ? (
          onboarded && launchOpen ? <div aria-hidden="true" style={{ minHeight: "100dvh" }} /> : <AppLoading />
        ) : !onboarded ? (
          <ErrorBoundary label="onboarding">
            <Suspense fallback={<AppLoading />}>
              <Onboarding onStartImport={startBackgroundImport} />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <div className="app-web-shell h-full">
            <DesktopSidebar
              tab={tab}
              sharingEnabled={sharingEnabled}
              setTab={(next) => {
                setActionMenuOpen(false);
                setTab(next);
              }}
              onAdd={() => {
                setActionMenuOpen(false);
                setEditorOpen(true);
              }}
              onAddGoal={() => {
                setActionMenuOpen(false);
                setGoalOpen(true);
              }}
              onImport={() => {
                setActionMenuOpen(false);
                setTab("import");
              }}
              onSettings={() => {
                setActionMenuOpen(false);
                setTab("settings");
              }}
              onSignIn={WEB_CLOUD_SYNC_AVAILABLE && !webCloudUser ? () => {
                setActionMenuOpen(false);
                setTab("settings");
              } : undefined}
              onSignOut={WEB_CLOUD_SYNC_AVAILABLE && !!webCloudUser ? signOutWebApp : undefined}
              hubActivityCount={hubActivityCount}
            />
            <div className="app-web-stage relative h-full min-w-0">
              <div
                className="app-main-scroll h-full overflow-y-auto no-scrollbar"
                style={{
                  paddingTop: "calc(var(--safe-top) + var(--page-top-pad))",
                  paddingBottom: "var(--app-page-bottom)",
                  overflowX: "hidden",
                  overscrollBehavior: "contain",
                  touchAction: "pan-y",
                }}
              >
                <ErrorBoundary label="main">
                  <Suspense fallback={<AppLoading />}>
                    <AnimatePresence initial={false} mode="wait">
                      {tab !== "assistant" && (
                        <motion.div
                          key={tab}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={pageTransition}
                          style={{ willChange: "opacity" }}
                        >
                          {tab === "money" && <MoneyScreen onBack={() => setTab("courses")} />}
                          {tab === "home" && <HomeScreen onNavigate={setTab} openDay={dayJump} openWeeklyReview={weeklyReviewJump} openCheckin={checkInJump} openPomodoro={pomodoroJump} openWidgets={todayWidgetsJump} onPomodoroOpenHandled={handlePomodoroOpenHandled} />}
                          {tab === "calendar" && <CalendarScreen onSelectedDateChange={setCalendarDate} />}
                          {tab === "hub" && (
                            <HubScreen
                              onNavigate={setTab}
                              onAddEvent={() => setEditorOpen(true)}
                              onAddGoal={() => setGoalOpen(true)}
                              onOpenPomodoro={openPomodoroFromWidget}
                              onOpenTodayWidgets={() => {
                                setTab("home");
                                setTodayWidgetsJump((value) => value + 1);
                              }}
                              onOpenDay={(date) => {
                                setTab("home");
                                setDayJump((prev) => ({ date, n: (prev?.n ?? 0) + 1 }));
                              }}
                              onOpenSettings={(id, focus) => {
                                setSettingsNavigation(id ? { id, focus } : null);
                                setTab("settings");
                              }}
                              onUpgrade={(context) => openAppPaywall("hub", "yearly", context)}
                              onOpenWebApp={openWebApp}
                              sharingEnabled={sharingEnabled}
                              hubActivityCount={hubActivityCount}
                            />
                          )}
                          {tab === "courses" && <CourseHubScreen onNavigate={setTab} initialView={workspaceViewJump || undefined} onInitialViewHandled={() => setWorkspaceViewJump(null)} />}
                          {tab === "people" && sharingEnabled && <PeopleScreen keyboardOpen={keyboardOpen} />}
                          {tab === "import" && (
                            <ImportScreen
                              onStartImport={startBackgroundImport}
                              onRetryImport={retryImportJob}
                              onDone={() => setTab("calendar")}
                            />
                          )}
                          {tab === "settings" && (
                            <SettingsScreen
                              initialSection={settingsNavigation?.id}
                              initialFocus={settingsNavigation?.focus}
                              initialTheme={settingsNavigation?.theme}
                              onInitialNavigationHandled={() => setSettingsNavigation(null)}
                              onOpenWebApp={openWebApp}
                            />
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </Suspense>
                </ErrorBoundary>
              </div>
              {/* Chat lives OUTSIDE the page scroller: a viewport-fixed surface with a
                  pinned composer, so messages stay contained and the input rides the keyboard. */}
              <AnimatePresence initial={false} mode="wait">
                {tab === "assistant" && (
                  <motion.div
                    key="assistant"
                    className="absolute inset-0 z-10"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={pageTransition}
                    style={{ willChange: "opacity" }}
                  >
                    <ErrorBoundary label="assistant">
                      <Suspense fallback={<AppLoading />}>
                        <AssistantScreen keyboardOpen={keyboardOpen} onStartImport={startBackgroundImport} />
                      </Suspense>
                    </ErrorBoundary>
                  </motion.div>
                )}
              </AnimatePresence>
              <Suspense fallback={null}>
                <EventEditor open={editorOpen} onClose={() => setEditorOpen(false)} initial={quickAddInitial} onSave={onQuickSave} />
                <GoalEditor open={goalOpen} onClose={() => setGoalOpen(false)} />
                <Paywall key={`${paywallSource}:${paywallInitialInterval}:${paywallContext || "general"}`} open={paywallOpen} onClose={() => setPaywallOpen(false)} highlight="plus" source={paywallSource} context={paywallContext} initialInterval={paywallInitialInterval} />
              </Suspense>
              <PurchaseRecoveryPrompt user={cloudUser} identityReady={cloudIdentityReady} />
              <WhatsNewCard
                open={whatsNewOpen && visibleWhatsNewItems.length > 0}
                items={visibleWhatsNewItems}
                featureSuggestion={whatsNewFeatureSuggestion}
                onClose={() => { whatsNewDismissedDayRef.current = whatsNewDayKey(); setWhatsNewOpen(false); }}
                onNavigate={navigateFromWhatsNew}
                onFeatureNavigate={navigateFromWhatsNewFeature}
                onFeatureDismiss={dismissWhatsNewFeature}
                onOpenFeedback={openFeedbackFromWhatsNew}
              />
              <TourOverlay />
              <TourImportWatcher />
              <Sheet open={presentedTourPromptOpen} onClose={() => { setTourPromptOpen(false); setTourSeen(true); }} title={t("tour.prompt.title")}>
                <div className="space-y-4 pb-1">
                  <p className="text-[13.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
                    {t("tour.prompt.body")}
                  </p>
                  <PrimaryButton onClick={() => { setTourPromptOpen(false); setTourSeen(true); useTour.getState().start("welcome-tour"); }}>
                    {t("tour.prompt.start")}
                  </PrimaryButton>
                  <Tap haptic="light" onClick={() => { setTourPromptOpen(false); setTourSeen(true); }} className="w-full text-center py-2.5 text-[13px] font-semibold" style={{ color: "var(--text-dim)" }}>
                    {t("tour.prompt.later")}
                  </Tap>
                </div>
              </Sheet>
              <BottomDock
                tab={tab}
                setTab={(next) => {
                  setActionMenuOpen(false);
                  setTab(next);
                }}
                menuOpen={actionMenuOpen}
                setMenuOpen={setActionMenuOpen}
                onAdd={() => {
                  setActionMenuOpen(false);
                  setEditorOpen(true);
                }}
                onAddGoal={() => {
                  setActionMenuOpen(false);
                  setGoalOpen(true);
                }}
                onOpenPomodoro={openPomodoroFromWidget}
                hubActivityCount={hubActivityCount}
                hidden={keyboardOpen}
              />
              {!keyboardOpen && <BackgroundImportIndicator onOpen={() => setTab("import")} />}
              <LinkDetector />
              <NotificationController />
              <CommuteActionPrompt />
              <CalendarAccessPrompt />
              <CalendarSyncController />
              <CalendarSyncNudge />
              <WidgetController ready={accountHydrationReady} />
              <PomodoroController ready={accountHydrationReady} />
              <CourseSyncController />
              <AccountSyncController onOpenCalendar={() => setTab("calendar")} />
              {sharingEnabled && <ShareSyncController sharingEnabled={sharingEnabled} />}
              {sharingEnabled && <SharingNotifyController sharingEnabled={sharingEnabled} />}
              {pendingShareLinkToken && (
                <ShareLinkClaimScreen
                  token={pendingShareLinkToken}
                  onClose={() => setPendingShareLinkToken(null)}
                  onClaimed={() => { setPendingShareLinkToken(null); setTab("calendar"); }}
                />
              )}
              {pendingGroupInviteToken && (
                <GroupInviteClaimScreen
                  token={pendingGroupInviteToken}
                  onClose={() => setPendingGroupInviteToken(null)}
                  onClaimed={() => { setPendingGroupInviteToken(null); setTab("people"); }}
                />
              )}
              {sharingEnabled && pendingPeopleInvite && (
                <PeopleProfileInviteScreen
                  query={pendingPeopleInvite}
                  myUid={cloudUser?.uid}
                  onClose={() => setPendingPeopleInvite(null)}
                  onAdded={() => { setPendingPeopleInvite(null); setTab("people"); }}
                />
              )}
            </div>
          </div>
        )}
        <AnimatePresence>
          {onboarded && launchOpen && (
            <motion.div
              key="launch"
              className="theme-launch-screen fixed inset-0 z-[90] flex flex-col items-center justify-center text-center px-8"
              data-launch-theme={accent}
              initial={{ opacity: 1 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, scale: 1.02 }}
              transition={{ duration: 0.32 }}
            >
              <ThemeBackdrop theme={accent} launch />
              <motion.div
                className="theme-launch-content mb-7"
                initial={{ y: 8, opacity: 1, scale: 0.94 }}
                animate={{ y: 0, opacity: 1, scale: 1 }}
                transition={spring}
              >
                <ThemeBrandMark theme={accent} size="lg" />
              </motion.div>
              <motion.div className="theme-launch-content" initial={{ y: 8, opacity: 1 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.06 }}>
                <div className="text-[28px] font-bold leading-tight">{launchGreeting(userProfile, undefined, language)}</div>
                <div className="text-[14px] mt-2" style={{ color: "var(--text-dim)" }}>{launchSubtext(userProfile, undefined, language)}</div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
        <GlobalMapsSheet />
        <CalendarMatchPrompt />
        <ReferralPrompt />
      </main>
    </div>
  );
}

const IMPORT_PROG = ["import.progRead", "import.progFetch", "import.progCheck", "import.progDone"];

function BackgroundImportIndicator({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const importJobs = useStore((s) => s.importJobs);
  const updateImportJob = useStore((s) => s.updateImportJob);

  // newest active notification: not accepted, not deactivated
  const active = importJobs.filter((j) => !j.accepted && !j.dismissed);
  const job = active[0];
  const uploading = job?.status === "uploading";

  // rotate dynamic progress phrases while an import is running
  const [progIdx, setProgIdx] = useState(0);
  useEffect(() => {
    if (!uploading) return;
    setProgIdx(0);
    const id = window.setInterval(() => setProgIdx((i) => (i + 1) % IMPORT_PROG.length), 1800);
    return () => window.clearInterval(id);
  }, [uploading]);

  if (!job) return null;

  const ready = job.status === "ready";
  const error = job.status === "error";
  const count = ready ? job.results?.length ?? 0 : 0;
  const label = uploading
    ? t(IMPORT_PROG[progIdx])
    : ready
      ? t("import.bgReadySub", { n: count })
      : t("import.bgError");
  const extra = active.length - 1;

  const dismiss = () => { haptics.selection(); updateImportJob(job.id, { dismissed: true }); };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.94 }}
      transition={spring}
      className="app-background-import fixed z-40 left-0 right-0 px-4 pointer-events-none"
      style={{ bottom: "calc(var(--safe-bottom) + 118px)" }}
    >
      <div
        data-tour="tour-import-banner"
        className="glass rounded-full pl-2.5 pr-1.5 py-1.5 flex items-center gap-2 mx-auto min-w-0 pointer-events-auto"
        style={{ boxShadow: "0 12px 30px -18px rgba(0,0,0,0.7)", width: "min(100%, 420px)" }}
      >
        <button
          type="button"
          onClick={onOpen}
          className="flex flex-1 items-center gap-2 min-w-0 text-left"
          aria-label={t("import.bgOpen")}
        >
          <span className="w-6 h-6 rounded-full flex items-center justify-center shrink-0" style={{ background: error ? "rgba(255,80,80,0.16)" : "var(--fill-2)" }}>
            {job.status === "uploading" && <Spinner size={13} />}
            {ready && <CheckCircle2 size={14} color="#4ade80" />}
            {error && <AlertCircle size={14} color="#ff9b9b" />}
          </span>
          <span className="min-w-0 flex-1 flex items-baseline gap-1.5">
            <span className="text-[12.5px] font-semibold truncate min-w-0">{label}</span>
            <span className="text-[12px] truncate min-w-[42px]" style={{ color: "var(--text-dim)" }}>
              · {uploading ? t("import.bgUploadingSub") : job.label}
            </span>
          </span>
          {extra > 0 && (
            <span className="text-[10.5px] font-bold px-1.5 py-0.5 rounded-full shrink-0" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>+{extra}</span>
          )}
        </button>
        <button
          type="button"
          aria-label={t("common.dismiss")}
          onClick={(e) => { e.stopPropagation(); dismiss(); }}
          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
          style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}
        >
          <X size={13} />
        </button>
      </div>
    </motion.div>
  );
}

function DesktopSidebar({
  tab,
  setTab,
  sharingEnabled,
  onAdd,
  onAddGoal,
  onImport,
  onSettings,
  onSignIn,
  onSignOut,
  hubActivityCount,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  sharingEnabled: boolean;
  onAdd: () => void;
  onAddGoal: () => void;
  onImport: () => void;
  onSettings: () => void;
  onSignIn?: () => void;
  onSignOut?: () => void;
  hubActivityCount: number;
}) {
  const t = useT();
  const accent = useStore((s) => s.accent);
  const navItems = TABS.filter((item) => ["home", "calendar", "assistant", "hub"].includes(item.key));
  const toolItems = TABS.filter((item) =>
    ["courses", "money"].includes(item.key) || (item.key === "people" && sharingEnabled)
  );
  const actions = [
    { key: "add", label: t("add.event"), icon: CalendarPlus, onClick: onAdd, primary: true },
    { key: "import", label: t("nav.import"), icon: Upload, onClick: onImport },
    { key: "goal", label: t("add.goal"), icon: Target, onClick: onAddGoal },
    { key: "settings", label: t("nav.settings"), icon: SlidersHorizontal, onClick: onSettings },
    // Anonymous web visitors get the free tier locally; this is the one nudge
    // toward an account, which is what cloud sync (Plus+) hangs off.
    ...(onSignIn ? [{ key: "signin", label: t("sync.signIn"), icon: LogIn, onClick: onSignIn }] : []),
    ...(onSignOut ? [{ key: "signout", label: t("sync.signOut"), icon: LogOut, onClick: onSignOut, danger: true }] : []),
  ];

  return (
    <aside className="app-web-sidebar glass-chrome" aria-label={t("app.webNavigation")}>
      <a className="app-web-brand" href="/" aria-label={t("app.website")}>
        <ThemeBrandMark theme={accent} size="md" />
        <span>
          <strong>Fasti</strong>
          <small>{t("app.webApp")}</small>
        </span>
      </a>

      <nav className="app-web-nav" aria-label={t("app.primaryNavigation")}>
        {navItems.map((item) => {
          const active = tab === item.key;
          const label = tabDisplayLabel(item, t);
          const Icon = item.icon;
          return (
            <Tap
              key={item.key}
              haptic="selection"
              onClick={() => setTab(item.key)}
              aria-current={active ? "page" : undefined}
              className={`app-web-nav-item ${active ? "is-active" : ""}`}
            >
              <span className="relative">
                <Icon size={18} />
                {item.key === "hub" && hubActivityCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-3.5 h-3.5 px-0.5 rounded-full flex items-center justify-center text-[8px] font-black text-white" style={{ background: "#ff5c5c", border: "1.5px solid var(--card)" }}>
                    {hubActivityCount > 99 ? "99+" : hubActivityCount}
                  </span>
                )}
              </span>
              <span>{label}</span>
            </Tap>
          );
        })}
      </nav>

      <div className="px-3 pt-4 pb-1 text-[10px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--text-dim)" }}>
        {t("app.tools")}
      </div>
      <nav className="app-web-nav" aria-label={t("hub.toolsAria")}>
        {toolItems.map((item) => {
          const active = tab === item.key;
          const label = item.key === "courses" ? "Study" : tabDisplayLabel(item, t);
          const Icon = item.icon;
          return (
            <Tap
              key={item.key}
              haptic="selection"
              onClick={() => setTab(item.key)}
              aria-current={active ? "page" : undefined}
              className={`app-web-nav-item ${active ? "is-active" : ""}`}
            >
              <Icon size={18} />
              <span>{label}</span>
            </Tap>
          );
        })}
      </nav>

      <div className="app-web-actions">
        {actions.map(({ key, label, icon: Icon, onClick, primary, danger }) => (
          <Tap
            key={key}
            haptic={primary ? "medium" : "light"}
            onClick={onClick}
            className={`app-web-action ${primary ? "is-primary" : ""} ${danger ? "is-danger" : ""}`}
          >
            <Icon size={16} />
            <span>{label}</span>
          </Tap>
        ))}
      </div>
    </aside>
  );
}

function BottomDock({
  tab,
  setTab,
  menuOpen,
  setMenuOpen,
  onAdd,
  onAddGoal,
  onOpenPomodoro,
  hubActivityCount,
  hidden,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  onAdd: () => void;
  onAddGoal: () => void;
  onOpenPomodoro: () => void;
  hubActivityCount: number;
  hidden?: boolean;
}) {
  const t = useT();
  const actionMenuId = "app-action-menu";
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const hasImportActivity = useStore((s) => hubUnseenSourceCount(s, ["import:"]) > 0);
  const visibleTabs = (["home", "calendar", "assistant", "hub"] as const)
    .map((id) => TABS.find((item) => item.key === id))
    .filter((item): item is (typeof TABS)[number] => Boolean(item));
  const dotFor = (key: string): boolean => key === "import" ? hasImportActivity : key === "hub" && hubActivityCount > 0;
  const actions = [
    { key: "add", label: t("add.event"), icon: CalendarPlus, onClick: onAdd },
    { key: "import", label: t("nav.import"), icon: Upload, onClick: () => setTab("import") },
    { key: "goal", label: t("add.goal"), icon: Target, onClick: onAddGoal },
    { key: "pomodoro", label: t("app.pomodoro"), icon: TimerReset, onClick: onOpenPomodoro },
    { key: "settings", label: t("nav.settings"), icon: SlidersHorizontal, onClick: () => setTab("settings") },
  ];
  const hasMenuActivity = actions.some((a) => dotFor(a.key));

  useEffect(() => {
    if (hidden && menuOpen) setMenuOpen(false);
  }, [hidden, menuOpen, setMenuOpen]);

  useEffect(() => {
    if (!menuOpen || typeof document === "undefined") return;
    const menu = document.getElementById(actionMenuId);
    const items = () => Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const focusItem = (index: number) => {
      const menuItems = items();
      if (!menuItems.length) return;
      menuItems[(index + menuItems.length) % menuItems.length]?.focus({ preventScroll: true });
    };
    const frame = window.requestAnimationFrame(() => focusItem(0));
    const onKeyDown = (event: KeyboardEvent) => {
      if (!menuOpen) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        window.requestAnimationFrame(() => menuButtonRef.current?.focus({ preventScroll: true }));
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.key)) return;
      const menuItems = items();
      if (!menuItems.length) return;
      const current = menuItems.findIndex((item) => item === document.activeElement);
      event.preventDefault();
      if (event.key === "Home") focusItem(0);
      else if (event.key === "End") focusItem(menuItems.length - 1);
      else if (event.key === "Tab") focusItem(current + (event.shiftKey ? -1 : 1));
      else focusItem(current + (event.key === "ArrowDown" ? 1 : -1));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [actionMenuId, menuOpen, setMenuOpen]);

  return (
    <div
      className="app-bottom-dock fixed left-0 right-0 bottom-0 z-30 mx-auto"
      style={{
        left: "var(--safe-left)",
        right: "var(--safe-right)",
        width: "min(calc(100vw - var(--safe-left) - var(--safe-right)), var(--dock-max))",
        maxWidth: "none",
        paddingBottom: "var(--dock-bottom-offset)",
        transform: hidden ? "translateY(140%)" : "none",
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? "none" : "auto",
                      }}
      aria-hidden={hidden}
    >
      <AnimatePresence>
        {menuOpen && (
          <>
            <motion.div
              className="fixed inset-0"
              style={{ zIndex: 32, background: "rgba(0,0,0,0.18)" }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setMenuOpen(false);
                window.requestAnimationFrame(() => menuButtonRef.current?.focus({ preventScroll: true }));
              }}
            />
            <motion.div
              id={actionMenuId}
              role="menu"
              aria-label={t("app.actions")}
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={spring}
              className="fixed glass-chrome rounded-[22px] p-2 w-60 overflow-y-auto no-scrollbar"
              style={{
                right: "var(--dock-menu-right)",
                bottom: "var(--dock-menu-bottom)",
                zIndex: 33,
                maxHeight: "min(70dvh, 430px)",
                boxShadow: "0 18px 46px -20px rgba(0,0,0,0.75)",
              }}
            >
              {actions.map(({ key, label, icon: Icon, onClick }) => (
                <Tap
                  key={key}
                  haptic="light"
                  role="menuitem"
                  data-tour={`tour-global-action-${key}`}
                  disabled={hidden}
                  onClick={() => {
                    haptics.impact("light");
                    onClick();
                    setMenuOpen(false);
                    window.requestAnimationFrame(() => menuButtonRef.current?.focus({ preventScroll: true }));
                  }}
                  className="w-full flex items-center gap-3 px-3 py-3 rounded-[16px] text-left"
                  style={{ color: "var(--text)" }}
                >
                  <span className="relative w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
                    <Icon size={16} color="var(--accent-soft)" />
                    {dotFor(key) && (
                      <span
                        className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full"
                        style={{ background: "#ff5c5c", border: "1.5px solid var(--card)" }}
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span className="text-[14px] font-semibold">{label}</span>
                </Tap>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <div className="flex items-end gap-2" role="navigation" aria-label={t("app.primaryNavigation")} data-tour="tour-global-bottom-dock">
        <div
          className="glass-chrome rounded-[24px] flex flex-1 min-w-0 items-center gap-1 p-1.5"
          style={{
            boxShadow: "0 18px 44px -22px rgba(0,0,0,0.72)",
            border: "1px solid color-mix(in srgb, var(--card-border) 82%, transparent)",
          }}
        >
          {visibleTabs.map(({ key, icon: Icon, labelKey, label }) => {
            const active = tab === key;
            const displayLabel = tabDisplayLabel({ key, icon: Icon, labelKey, label }, t);
            return (
              <Tap
                key={key}
                haptic="selection"
                ariaLabel={displayLabel}
                aria-current={active ? "page" : undefined}
                data-tour={`tour-global-bottom-tab-${key}`}
                disabled={hidden}
                onClick={() => {
                  if (key !== tab) haptics.impact("light");
                  setTab(key);
                }}
                className="app-bottom-tab relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-[18px] overflow-hidden"
              >
                {active && (
                  <motion.div
                    layoutId="tab-pill"
                    className="absolute inset-0 rounded-[18px]"
                    style={{
                      background: "color-mix(in srgb, var(--accent) 16%, var(--glass-chrome))",
                      border: "1px solid color-mix(in srgb, var(--accent) 30%, transparent)",
                      boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08), 0 8px 18px -16px color-mix(in srgb, var(--accent) 80%, transparent)",
                    }}
                    transition={spring}
                  />
                )}
                {active && (
                  <motion.span
                    layoutId="tab-active-line"
                    className="absolute bottom-1.5 h-0.5 w-5 rounded-full"
                    style={{ background: "var(--accent-soft)" }}
                    transition={spring}
                  />
                )}
                <span className="relative z-10">
                  <Icon
                    size={20}
                    strokeWidth={active ? 2.45 : 2.15}
                    aria-hidden="true"
                    color={active ? "var(--accent-soft)" : "var(--text-dim)"}
                  />
                  {key === "hub" && hubActivityCount > 0 ? (
                    <span
                      className="absolute -top-2 -right-2 min-w-4 h-4 px-1 rounded-full flex items-center justify-center text-[8px] font-black text-white"
                      style={{ background: "#ff5c5c", border: "1.5px solid var(--card)" }}
                      aria-label={t("hub.attentionCount", { count: hubActivityCount })}
                    >
                      {hubActivityCount > 99 ? "99+" : hubActivityCount}
                    </span>
                  ) : dotFor(key) && (
                    <span
                      className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full"
                      style={{ background: "#ff5c5c", border: "1.5px solid var(--card)" }}
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span
                  className="relative z-10 max-w-full px-1 text-[10px] font-semibold leading-none truncate"
                  style={{ color: active ? "var(--text)" : "var(--text-dim)" }}
                >
                  {displayLabel}
                </span>
              </Tap>
            );
          })}
        </div>

        <motion.button
          ref={menuButtonRef}
          type="button"
          aria-label={menuOpen ? "Close actions" : "Open actions"}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={actionMenuId}
          data-tour="tour-global-add-button"
          disabled={hidden}
          onClick={() => {
            haptics.impact("medium");
            setMenuOpen(!menuOpen);
          }}
          className="relative flex items-center justify-center rounded-[20px] overflow-hidden shrink-0"
          style={{
            width: "var(--dock-action)",
            height: "var(--dock-action)",
            background: "var(--grad)",
            boxShadow: "0 18px 36px -18px color-mix(in srgb, var(--accent) 82%, transparent), inset 0 1px 0 rgba(255,255,255,0.26)",
          }}
          animate={{ scale: menuOpen ? 0.98 : 1 }}
          whileTap={{ scale: 0.92 }}
          transition={spring}
        >
          <span className="absolute inset-x-2 top-1.5 h-5 rounded-full" style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.3), transparent)" }} />
          <motion.span className="relative z-10 flex" animate={{ rotate: menuOpen ? 45 : 0 }} transition={spring}>
            <Plus size={25} color="#fff" strokeWidth={2.7} />
          </motion.span>
          {!menuOpen && hasMenuActivity && (
            <span
              className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full z-10"
              style={{ background: "#ff5c5c", border: "1.5px solid var(--card)" }}
              aria-hidden="true"
            />
          )}
        </motion.button>
      </div>
    </div>
  );
}
