import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Capacitor } from "@capacitor/core";
import type { User } from "firebase/auth";
import dayjs from "dayjs";
import "dayjs/locale/de";
import "dayjs/locale/es";
import "dayjs/locale/fr";
import "dayjs/locale/pt";
import { CalendarPlus, CheckCircle2, SunMedium, CalendarDays, ClipboardList, Plus, Upload, Target, AlertCircle, X, GraduationCap, WalletCards, SlidersHorizontal, LogIn, LogOut, Lock, RefreshCw, ShieldCheck, ExternalLink, UsersRound, type LucideIcon } from "lucide-react";
import { useStore, visibleBottomTabsForSharing } from "./lib/store";
import { useT } from "./lib/useT";
import { haptics } from "./lib/haptics";
import { pageTransition, PrimaryButton, Sheet, Spinner, Tap, spring } from "./components/ui";
import type { BottomDockTab, Recurrence, SchedEvent } from "./lib/types";
import { alignImportDateToPeriod, importRecurrenceEnd, type BackgroundImportInput } from "./lib/importJob";
import { deleteImportPayload, loadImportPayload, saveImportPayload, type ResumableImportInput } from "./lib/importPayloadStore";
import { TIERS, tierAllowsImportKind, type Tier } from "./lib/tiers";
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
import CalendarAccessPrompt from "./components/CalendarAccessPrompt";
import CalendarSyncNudge from "./components/CalendarSyncNudge";
import CourseSyncController from "./components/CourseSyncController";
import AccountSyncController from "./components/AccountSyncController";
import CommuteActionPrompt from "./components/CommuteActionPrompt";
import ErrorBoundary from "./components/ErrorBoundary";
import EventEditor from "./components/EventEditor";
import Paywall from "./components/Paywall";
import GoalEditor from "./components/GoalEditor";
import TourOverlay from "./components/tour/TourOverlay";
import TourImportWatcher from "./components/tour/TourImportWatcher";
import { useTour } from "./lib/tour/controller";
import { notifPermission, sendImportDoneNotification } from "./lib/notify";
import { runBackHandler } from "./lib/backButton";
import { launchGreeting, launchSubtext } from "./lib/launchGreeting";
import { rememberPartnerReferralFromUrl } from "./lib/referral";
import { authErrorMessage, completeRedirectSignIn, signInWithApple, signInWithGoogle, signOutCloud, watchCloudUser } from "./lib/cloudSync";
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
import AppleSignInButton from "./components/AppleSignInButton";
import ReferralPrompt from "./components/ReferralPrompt";
import { claimReferralExpiryPaywall, REFERRAL_PROMO_EXPIRED_EVENT, type ReferralPromoExpiry } from "./lib/referralExpiry";
import type { PaywallContext } from "./lib/paywallContext";

export type Tab = "home" | "calendar" | "assistant" | "import" | "settings" | "courses" | "money" | "people";
type ImportRunInput = ({ source: "file"; file: File } | { source: "text"; text: string } | { source: "server"; serverJobId: string }) & Omit<BackgroundImportInput, "source">;
const MAX_ENTITLEMENT_RETRY_ATTEMPTS = 3;
const WEB_APP_REQUIRES_CLOUD_SYNC =
  !Capacitor.isNativePlatform() &&
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WEB_APP_REQUIRES_CLOUD_SYNC !== "false");
// Recheck web subscription status every 10 min (not every 60s) — the
// visibilitychange handler already re-verifies on foreground/resume, so a tight
// interval just burned radio/CPU on a long-open session.
const WEB_ACCESS_RECHECK_MS = 600_000;
const APP_DOWNLOAD_URL = "https://getfasti.com";
const WEB_APP_REQUIRED_TIER: Tier = "pro";

const Onboarding = lazy(() => import("./screens/Onboarding"));
const HomeScreen = lazy(() => import("./screens/HomeScreen"));
const CalendarScreen = lazy(() => import("./screens/CalendarScreen"));
const AssistantScreen = lazy(() => import("./screens/AssistantScreen"));
const ImportScreen = lazy(() => import("./screens/ImportScreen"));
const SettingsScreen = lazy(() => import("./screens/SettingsScreen"));
const CourseHubScreen = lazy(() => import("./screens/CourseHubScreen"));
const MoneyScreen = lazy(() => import("./screens/MoneyScreen"));
const PeopleScreen = lazy(() => import("./screens/PeopleScreen"));

const TABS: { key: Tab; icon: LucideIcon; labelKey?: string; label?: string }[] = [
  { key: "home", icon: SunMedium, labelKey: "nav.today", label: "Today" },
  { key: "calendar", icon: CalendarDays, labelKey: "nav.calendar", label: "Calendar" },
  { key: "courses", icon: GraduationCap, labelKey: "nav.courses", label: "Workspace" },
  { key: "money", icon: WalletCards, labelKey: "money.title", label: "Money" },
  { key: "people", icon: UsersRound, labelKey: "nav.people", label: "People" },
  { key: "assistant", icon: ClipboardList, labelKey: "nav.planner", label: "Planner" },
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
    root.style.background = bg;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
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
  if (status.tier !== "pro") {
    useStore.getState().setTier("free");
    return;
  }
  const referralUntil = status.entitlementSource === "referral"
    ? Date.parse(status.entitlementExpiresAt || "")
    : Number.NaN;
  if (Number.isFinite(referralUntil) && referralUntil > Date.now()) {
    useStore.getState().applyPromoGrantUntil(referralUntil, "referral");
    return;
  }
  useStore.getState().applyStoreEntitlement({
    tier: status.tier,
    productIdentifier: `server_verified_web_${status.tier}`,
    renewsAt: Date.now() + 32 * 86_400_000,
    willRenew: null,
  });
}

function clearVerifiedWebAccess() {
  useStore.getState().setTier("free");
}

function webStatusAllowsAccess(status: WebBillingStatus): boolean {
  return status.authenticated === true && status.webAccess === true && status.tier === WEB_APP_REQUIRED_TIER;
}

function webDeniedMessage(status: WebBillingStatus, t: (key: string) => string): string {
  if (!status.authenticated) return t("webGate.signInFirst");
  return status.tier === "plus" ? t("webGate.plusBlocked") : t("webGate.notPro");
}

function WebAccessGate({ onVerified }: { onVerified: (uid: string | null) => void }) {
  const t = useT();
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState<"apple" | "google" | "check" | "signout" | null>(null);
  const [checking, setChecking] = useState(true);
  const [message, setMessage] = useState("");
  const userLabel = user ? user.email || user.displayName || t("sync.signedIn") : t("sync.signedOut");

  const verifyUser = useCallback(async (nextUser: User | null) => {
    if (!nextUser) {
      clearVerifiedWebAccess();
      onVerified(null);
      setChecking(false);
      setMessage(t("webGate.signInFirst"));
      return false;
    }
    setBusy((current) => current || "check");
    setChecking(true);
    setMessage("");
    try {
      const hydration = await hydrateSignedInAccount(nextUser);
      if (hydration.cloudError) throw hydration.cloudError;
      const status = await fetchWebBillingStatus(nextUser, { forceRefresh: true });
      if (webStatusAllowsAccess(status)) {
        applyVerifiedWebAccess(status);
        haptics.success();
        onVerified(nextUser.uid);
        return true;
      }
      clearVerifiedWebAccess();
      onVerified(null);
      setMessage(webDeniedMessage(status, t));
      return false;
    } catch (err) {
      clearVerifiedWebAccess();
      onVerified(null);
      setMessage(err instanceof Error ? err.message : t("billing.failed"));
      return false;
    } finally {
      setChecking(false);
      setBusy((current) => current === "check" ? null : current);
    }
  }, [onVerified, t]);

  const verify = useCallback(() => verifyUser(user), [user, verifyUser]);

  useEffect(() => watchCloudUser((next) => {
    setUser(next);
    if (next) void verifyUser(next);
    else {
      setChecking(false);
      setMessage(t("webGate.signInFirst"));
    }
  }), [t, verifyUser]);

  useEffect(() => {
    let cancelled = false;
    completeRedirectSignIn()
      .then((next) => {
        if (!cancelled && next) void verifyUser(next);
      })
      .catch((err) => {
        if (!cancelled) {
          setMessage(authErrorMessage(err));
          setChecking(false);
        }
      });
    return () => { cancelled = true; };
  }, [verifyUser]);

  const signIn = async (provider: "apple" | "google") => {
    if (busy) return;
    setBusy(provider);
    setMessage("");
    try {
      const next = provider === "apple" ? await signInWithApple() : await signInWithGoogle();
      setUser(next);
      await verifyUser(next);
    } catch (err) {
      if (err instanceof Error && /redirecting/i.test(err.message)) {
        setMessage(err.message);
      } else {
        setMessage(authErrorMessage(err, provider));
        haptics.error();
      }
    } finally {
      setBusy(null);
      setChecking(false);
    }
  };

  const signOutWeb = async () => {
    if (busy) return;
    setBusy("signout");
    setMessage("");
    try {
      await signOutCloud();
      setUser(null);
      clearVerifiedWebAccess();
      onVerified(null);
      setMessage(t("sync.signedOut"));
      haptics.success();
    } catch {
      setMessage(t("sync.error"));
      haptics.error();
    } finally {
      setBusy(null);
      setChecking(false);
    }
  };

  const openMobileApp = () => {
    try {
      const opened = window.open(APP_DOWNLOAD_URL, "_blank", "noopener,noreferrer");
      if (!opened) window.location.href = APP_DOWNLOAD_URL;
    } catch {
      window.location.href = APP_DOWNLOAD_URL;
    }
  };

  return (
    <div className="relative min-h-dvh overflow-hidden px-5 py-8 flex items-center justify-center">
      <div className="aurora" />
      <div className="app-texture" aria-hidden="true" />
      <div className="relative z-10 w-full max-w-[440px]">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="w-16 h-16 rounded-[22px] flex items-center justify-center mb-4" style={{ background: "var(--grad)", boxShadow: "0 18px 46px -24px var(--accent)" }}>
            <ShieldCheck size={28} color="#fff" />
          </div>
          <div className="text-[12px] uppercase tracking-[0.18em] font-bold mb-2" style={{ color: "var(--accent-soft)" }}>{t("webGate.kicker")}</div>
          <h1 className="text-[31px] leading-tight font-bold">{t("webGate.title")}</h1>
          <p className="text-[14px] leading-relaxed mt-3" style={{ color: "var(--text-dim)" }}>{t("webGate.body")}</p>
        </div>

        <div className="glass rounded-[28px] p-4 space-y-3">
          <div className="flex items-center gap-3 rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}>
              <Lock size={17} color="var(--accent-soft)" />
            </div>
            <div className="min-w-0 text-left">
              <div className="text-[13.5px] font-semibold truncate">{userLabel}</div>
              <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>{checking ? t("webGate.checking") : t("webGate.proOnly")}</div>
            </div>
          </div>

          {!user && (
            <div className="mx-auto w-full max-w-[375px] space-y-2">
              <AppleSignInButton
                label={t("sync.signInApple")}
                disabled={!!busy}
                loading={busy === "apple"}
                onClick={() => void signIn("apple")}
              />
              <Tap haptic="medium" disabled={!!busy} onClick={() => void signIn("google")}
                className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
                style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)", opacity: busy ? 0.55 : 1 }}>
                <span className="inline-flex items-center gap-2"><LogIn size={16} /> {t("sync.signInGoogle")}</span>
              </Tap>
              <div className="text-[11.5px] leading-relaxed text-center" style={{ color: "var(--text-dim)" }}>
                {t("webGate.appleWebHint")}
              </div>
              <Tap haptic="light" disabled={!!busy} onClick={openMobileApp}
                className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
                style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)", opacity: busy ? 0.55 : 1 }}>
                <ExternalLink size={15} /> {t("webGate.openApp")}
              </Tap>
            </div>
          )}

          {user && (
            <>
              <div className="rounded-2xl p-3.5 text-left" style={{ background: "rgba(255,180,84,0.12)", border: "1px solid rgba(255,180,84,0.35)" }}>
                <div className="text-[13px] font-semibold">{t("webGate.deniedTitle")}</div>
                <div className="text-[12px] leading-relaxed mt-1" style={{ color: "var(--text-dim)" }}>
                  {message || t("webGate.notPro")}
                </div>
              </div>
              <PrimaryButton disabled={!!busy} onClick={openMobileApp}>
                <span className="inline-flex items-center gap-2"><ExternalLink size={16} /> {t("webGate.openApp")}</span>
              </PrimaryButton>
              <Tap haptic="light" disabled={!!busy} onClick={() => void verify()}
                className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
                style={{ color: "var(--accent-soft)", opacity: busy ? 0.55 : 1 }}>
                <RefreshCw size={15} className={busy === "check" ? "animate-spin" : ""} /> {t("webGate.checkAgain")}
              </Tap>
              <Tap haptic="heavy" disabled={!!busy} onClick={() => void signOutWeb()}
                className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
                style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b", opacity: busy ? 0.55 : 1 }}>
                <LogOut size={15} /> {t("sync.signOut")}
              </Tap>
            </>
          )}

          {!user && message && <div className="text-[12px] leading-relaxed text-center" style={{ color: "var(--accent-soft)" }}>{message}</div>}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const onboarded = useStore((s) => s.onboarded);
  const reconcileBilling = useStore((s) => s.reconcileBilling);
  const notifEnabled = useStore((s) => s.notifPrefs.enabled);
  const chatNotificationsEnabled = useStore((s) => s.notifPrefs.chatNotifications !== false);
  const mutedChatIds = useStore((s) => s.mutedChatIds);
  const events = useStore((s) => s.events);
  const tier = useStore((s) => s.tier);
  const addEvent = useStore((s) => s.addEvent);
  const bumpUploads = useStore((s) => s.bumpUploads);
  const addImportJob = useStore((s) => s.addImportJob);
  const updateImportJob = useStore((s) => s.updateImportJob);
  const failStaleImports = useStore((s) => s.failStaleImports);
  const retentionLaunchActionId = useStore((s) => s.retentionLaunchActionId);
  const userProfile = useStore((s) => s.userProfile);
  const bottomTabs = useStore((s) => s.bottomTabs);
  const tourSeen = useStore((s) => s.tourSeen);
  const activeTourFlowId = useTour((s) => s.flowId);
  const activeTourStepIndex = useTour((s) => s.stepIndex);
  const setTourSeen = useStore((s) => s.setTourSeen);
  const [tourPromptOpen, setTourPromptOpen] = useState(false);
  const [launchOpen, setLaunchOpen] = useState(onboarded);
  const onboardedOnMount = useRef(onboarded);
  const [storeHydrated, setStoreHydrated] = useState(() => useStore.persist.hasHydrated());
  const [tab, setTab] = useState<Tab>("home");
  const [calendarDate, setCalendarDate] = useState(todayISO());
  // Set when a night-before notification is tapped → jump Home to that day. The nonce lets
  // repeated taps on the same date re-trigger the jump.
  const [dayJump, setDayJump] = useState<{ date: string; n: number } | null>(null);
  const [weeklyReviewJump, setWeeklyReviewJump] = useState(0);
  const [checkInJump, setCheckInJump] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [paywallSource, setPaywallSource] = useState("app");
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [paywallInitialInterval, setPaywallInitialInterval] = useState<"monthly" | "yearly">("yearly");
  const [webAccessUserId, setWebAccessUserId] = useState<string | null>(null);
  const [webCloudUser, setWebCloudUser] = useState<User | null>(null);
  const [webAuthReady, setWebAuthReady] = useState(!WEB_APP_REQUIRES_CLOUD_SYNC);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [pendingShareLinkToken, setPendingShareLinkToken] = useState<string | null>(null);
  const [pendingGroupInviteToken, setPendingGroupInviteToken] = useState<string | null>(null);
  const [pendingPeopleInvite, setPendingPeopleInvite] = useState<string | null>(null);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const runningImportIds = useRef<Set<string>>(new Set());
  const preTourFocusRef = useRef<HTMLElement | null>(null);
  // When the app was last backgrounded. An import whose run started before this was
  // suspended mid-fetch by the OS, so on resume we force-restart it (its in-memory
  // "running" flag is stale) instead of waiting on a dead promise forever.
  const backgroundedAtRef = useRef<number | null>(null);
  const sharingConfig = useStore((s) => s.sharingConfig);
  const sharingEnabled = sharingConfig?.sharing.enabled === true;
  const openAppPaywall = useCallback((source = "app", initialInterval: "monthly" | "yearly" = "yearly", context?: PaywallContext) => {
    setPaywallSource(source);
    setPaywallInitialInterval(initialInterval);
    setPaywallContext(context);
    setPaywallOpen(true);
  }, []);

  useEffect(() => {
    if (!onboarded) return;
    let alive = true;
    // Always revalidate the rollout at launch. A device that cached the feature
    // while it was staged off must not keep the People hub hidden for a day.
    fetchSharingConfig(true)
      .then(() => { if (!alive) return; })
      .catch(() => {});
    return () => { alive = false; };
  }, [onboarded, webCloudUser?.uid]);

  useEffect(() => {
    if (tab === "people" && !sharingEnabled) setTab("home");
  }, [tab, sharingEnabled]);

  // Tour dialogs are portaled outside #root. Making the app root inert keeps
  // keyboard and assistive-tech focus inside the modal without hiding the tour.
  useEffect(() => {
    if (!activeTourFlowId || typeof document === "undefined") return;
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
  }, [activeTourFlowId]);

  useEffect(() => {
    if (!activeTourFlowId || typeof document === "undefined") return;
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
  }, [activeTourFlowId, activeTourStepIndex]);
  useThemeController();
  useLocaleController();

  useEffect(() => {
    if (!storeHydrated) return;
    initAnalyticsTracking({ initialScreen: onboarded ? tab : "onboarding" });
  }, [onboarded, storeHydrated, tab]);

  useEffect(() => {
    if (!storeHydrated) return;
    const screen = !onboarded
      ? "onboarding"
      : WEB_APP_REQUIRES_CLOUD_SYNC && !webAccessUserId
        ? "web_access_gate"
        : tab;
    setAnalyticsScreen(screen);
    trackAnalyticsEvent({
      name: "screen_view",
      category: "navigation",
      feature: screen,
      screen,
    });
  }, [onboarded, storeHydrated, tab, webAccessUserId]);

  useEffect(() => {
    if (!WEB_APP_REQUIRES_CLOUD_SYNC) return;
    return watchCloudUser((user) => {
      setWebCloudUser(user);
      setWebAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (!WEB_APP_REQUIRES_CLOUD_SYNC || !webAuthReady) return;
    if (!webCloudUser) {
      if (webAccessUserId) clearVerifiedWebAccess();
      setWebAccessUserId(null);
      return;
    }
    if (webAccessUserId && webAccessUserId !== webCloudUser.uid) {
      clearVerifiedWebAccess();
      setWebAccessUserId(null);
    }
  }, [webAuthReady, webCloudUser, webAccessUserId]);

  useEffect(() => {
    if (!WEB_APP_REQUIRES_CLOUD_SYNC || !webAuthReady || !webAccessUserId) return;
    if (!webCloudUser || webCloudUser.uid !== webAccessUserId) {
      clearVerifiedWebAccess();
      setWebAccessUserId(null);
      return;
    }
    let disposed = false;
    const verify = async () => {
      try {
        const status = await fetchWebBillingStatus(webCloudUser, { forceRefresh: true });
        if (disposed) return;
        if (webStatusAllowsAccess(status)) {
          applyVerifiedWebAccess(status);
        } else if (status.authenticated) {
          clearVerifiedWebAccess();
          setWebAccessUserId(null);
        }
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
  }, [webAuthReady, webCloudUser, webAccessUserId]);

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
      return;
    }
    // Skip the splash when the user just finished onboarding in this session.
    if (!onboardedOnMount.current) {
      setTab("home");
      setLaunchOpen(false);
      onboardedOnMount.current = true;
      return;
    }
    const timer = window.setTimeout(() => setLaunchOpen(false), 1400);
    return () => window.clearTimeout(timer);
  }, [onboarded]);

  useEffect(() => {
    if (!onboarded || !retentionLaunchActionId) return;
    setActionMenuOpen(false);
    setTab("home");
  }, [onboarded, retentionLaunchActionId]);

  // First run after onboarding: once the splash clears, offer a guided tour (once).
  useEffect(() => {
    if (onboarded && !launchOpen && !tourSeen) {
      const timer = window.setTimeout(() => setTourPromptOpen(true), 450);
      return () => window.clearTimeout(timer);
    }
  }, [onboarded, launchOpen, tourSeen]);

  // simulate recurring billing roll-over + request notification permission on launch
  useEffect(() => {
    const onReferralExpired = (event: Event) => {
      const detail = (event as CustomEvent<ReferralPromoExpiry>).detail;
      if (!detail?.expiryId || !claimReferralExpiryPaywall(detail.expiryId)) return;
      openAppPaywall("referral_expired", "monthly");
    };
    window.addEventListener(REFERRAL_PROMO_EXPIRED_EVENT, onReferralExpired);
    return () => window.removeEventListener(REFERRAL_PROMO_EXPIRED_EVENT, onReferralExpired);
  }, [openAppPaywall]);

  useEffect(() => {
    let stopBillingListener: (() => void) | null = null;
    let stopAuthListener: (() => void) | null = null;
    let stopBillingResumeListener: (() => void) | null = null;
    let disposed = false;
    let reviewTimer: ReturnType<typeof setTimeout> | null = null;
    reconcileBilling();
    failStaleImports();
    if (onboarded && notifEnabled) notifPermission().catch(() => {});
    // general "rate the app" trigger (day-1, then weekly) — gated & spaced so it
    // never collides with the tune-in prompt. Delay so it never interrupts launch.
    if (onboarded) {
      reviewTimer = setTimeout(() => {
        import("./lib/review").then((m) => m.maybeRequestReviewInApp()).catch(() => {});
        import("./lib/referralPrompt").then((m) => m.noteReferralPromptSession()).catch(() => {});
      }, 4000);
    }
    // sync the real store entitlement (RevenueCat) → app tier; no-op in dev/web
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
        if (auth?.currentUser?.uid) void hydrateSignedInAccount(auth.currentUser);
        if (auth?.currentUser?.uid) import("./lib/beta").then((m) => m.syncAndroidBetaReward()).catch(() => {});
        if (!auth?.currentUser?.uid) await refreshStoreEntitlement(true);
        stopBillingListener = await listenForCustomerInfoUpdates((next) => {
          useStore.getState().applyStoreEntitlement(next);
        });
        stopAuthListener = auth?.onAuthStateChanged((user) => {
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
        const show = await Keyboard.addListener("keyboardWillShow", () => {
          setKeyboardOpen(true);
          setActionMenuOpen(false);
          // Keep the focused field visible above the keyboard (the webview has just
          // resized) — fixes mid-page inputs like the daily note bar being hidden.
          window.setTimeout(() => {
            const el = document.activeElement as HTMLElement | null;
            if (el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT")) {
              el.scrollIntoView({ block: "center", behavior: "smooth" });
            }
          }, 250);
        });
        const hide = await Keyboard.addListener("keyboardWillHide", () => setKeyboardOpen(false));
        cleanup = () => { show.remove(); hide.remove(); };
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

  useEffect(() => watchCloudUser(setCloudUser), []);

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
  }, []);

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
    const onOpenPeople = () => {
      setActionMenuOpen(false);
      setTab("people");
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
    window.addEventListener("fasti-tour-nav", onTourNav);
    window.addEventListener("fasti-tour-action-menu", onTourActionMenu);
    return () => {
      window.removeEventListener("fasti-open-day", onOpenDay);
      window.removeEventListener("fasti-open-weekly-review", onOpenWeeklyReview);
      window.removeEventListener("fasti-open-checkin", onOpenCheckin);
      window.removeEventListener("fasti-open-people", onOpenPeople);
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
            ? await startExtractJobFromFile(input.file, todayISO(), { mode: input.kind, clientJobKey: id })
            : await startExtractJobFromText(input.text, todayISO(), { mode: input.kind, clientJobKey: id });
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
          if (freshTier === "free") openAppPaywall("upload_limit");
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
          void deleteImportPayload(id).catch(() => {});
        }
      }
    })();
  }, [bumpUploads, openAppPaywall, updateImportJob]);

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
    if (!WEB_APP_REQUIRES_CLOUD_SYNC) return;
    try {
      await signOutCloud();
      haptics.success();
    } catch {
      haptics.error();
    } finally {
      clearVerifiedWebAccess();
      setWebCloudUser(null);
      setWebAccessUserId(null);
      setActionMenuOpen(false);
      setTab("home");
    }
  }, []);

  return (
    <div className="relative h-full" style={{ minHeight: "100dvh" }}>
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
      <div className="app-texture" aria-hidden="true" />
      <main className="relative z-10 h-full" style={{ minHeight: "100dvh" }}>
        {!storeHydrated ? (
          <AppLoading />
        ) : WEB_APP_REQUIRES_CLOUD_SYNC && !webAccessUserId ? (
          <WebAccessGate onVerified={setWebAccessUserId} />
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
              onSignOut={WEB_APP_REQUIRES_CLOUD_SYNC ? signOutWebApp : undefined}
            />
            <div className="app-web-stage relative h-full min-w-0">
              <div
                className="app-main-scroll h-full overflow-y-auto no-scrollbar"
                style={{
                  paddingTop: "calc(var(--safe-top) + var(--page-top-pad))",
                  paddingBottom: "var(--app-page-bottom)",
                  minHeight: "100dvh",
                  overflowX: "hidden",
                  overscrollBehavior: "contain",
                  touchAction: "pan-y",
                }}
              >
                <ErrorBoundary label="main">
                  <Suspense fallback={<AppLoading />}>
                    <AnimatePresence initial={false} mode="wait">
                      {tab === "money" ? (
                        <motion.div
                          key="money"
                          initial={{ opacity: 0, x: 14, scale: 0.985 }}
                          animate={{ opacity: 1, x: 0, scale: 1 }}
                          exit={{ opacity: 0, x: 14, scale: 0.985 }}
                          transition={pageTransition}
                        >
                          <MoneyScreen onBack={() => setTab("courses")} />
                        </motion.div>
                      ) : (
                        <div key={tab}>
                          {tab === "home" && <HomeScreen onNavigate={setTab} openDay={dayJump} openWeeklyReview={weeklyReviewJump} openCheckin={checkInJump} />}
                          {tab === "calendar" && <CalendarScreen onSelectedDateChange={setCalendarDate} />}
                          {tab === "courses" && <CourseHubScreen onNavigate={setTab} />}
                          {tab === "people" && sharingEnabled && <PeopleScreen />}
                          {tab === "import" && (
                            <ImportScreen
                              onStartImport={startBackgroundImport}
                              onDone={() => setTab("calendar")}
                            />
                          )}
                          {tab === "settings" && <SettingsScreen />}
                        </div>
                      )}
                    </AnimatePresence>
                  </Suspense>
                </ErrorBoundary>
              </div>
              {/* Chat lives OUTSIDE the page scroller: a viewport-fixed surface with a
                  pinned composer, so messages stay contained and the input rides the keyboard. */}
              {tab === "assistant" && (
                <ErrorBoundary label="assistant">
                  <Suspense fallback={<AppLoading />}>
                    <AssistantScreen keyboardOpen={keyboardOpen} onStartImport={startBackgroundImport} />
                  </Suspense>
                </ErrorBoundary>
              )}
              <EventEditor open={editorOpen} onClose={() => setEditorOpen(false)} initial={quickAddInitial} onSave={onQuickSave} />
              <GoalEditor open={goalOpen} onClose={() => setGoalOpen(false)} />
              <Paywall key={`${paywallSource}:${paywallInitialInterval}:${paywallContext || "general"}`} open={paywallOpen} onClose={() => setPaywallOpen(false)} highlight="plus" source={paywallSource} context={paywallContext} initialInterval={paywallInitialInterval} />
              <TourOverlay />
              <TourImportWatcher />
              <Sheet open={tourPromptOpen} onClose={() => { setTourPromptOpen(false); setTourSeen(true); }} title="Want a quick tour?">
                <div className="space-y-4 pb-1">
                  <p className="text-[13.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
                    Take a short walk through the daily loop, safe change previews, recurring edits, and sharing when available — or explore on your own. Every guide can be replayed from Settings.
                  </p>
                  <PrimaryButton onClick={() => { setTourPromptOpen(false); setTourSeen(true); useTour.getState().start("welcome-tour"); }}>
                    Show me around
                  </PrimaryButton>
                  <Tap haptic="light" onClick={() => { setTourPromptOpen(false); setTourSeen(true); }} className="w-full text-center py-2.5 text-[13px] font-semibold" style={{ color: "var(--text-dim)" }}>
                    Maybe later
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
                hidden={keyboardOpen}
                bottomTabs={bottomTabs}
                sharingEnabled={sharingEnabled}
              />
              {!keyboardOpen && <BackgroundImportIndicator onOpen={() => setTab("import")} />}
              <LinkDetector />
              <NotificationController />
              <CommuteActionPrompt />
              <CalendarAccessPrompt />
              <CalendarSyncController />
              <CalendarSyncNudge />
              <WidgetController />
              <CourseSyncController />
              <AccountSyncController onOpenCalendar={() => setTab("calendar")} />
              {sharingEnabled && <ShareSyncController sharingEnabled={sharingEnabled} />}
              {sharingEnabled && <SharingNotifyController sharingEnabled={sharingEnabled} />}
              {pendingShareLinkToken && (
                <ShareLinkClaimScreen
                  token={pendingShareLinkToken}
                  onClose={() => setPendingShareLinkToken(null)}
                  onClaimed={() => { setPendingShareLinkToken(null); setTab("people"); }}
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
              <AnimatePresence>
                {launchOpen && (
                  <motion.div
                    key="launch"
                    className="fixed inset-0 z-[90] flex flex-col items-center justify-center text-center px-8"
                    initial={{ opacity: 1 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, scale: 1.02 }}
                    transition={{ duration: 0.32 }}
                    style={{
                      background: "radial-gradient(circle at 50% 36%, color-mix(in srgb, var(--accent) 20%, transparent), transparent 34%), linear-gradient(180deg, var(--bg-soft), var(--bg))",
                    }}
                  >
                    <motion.img
                      src="/favicon.svg"
                      alt=""
                      className="w-24 h-24 mb-7"
                      initial={{ y: 8, opacity: 0, scale: 0.9 }}
                      animate={{ y: 0, opacity: 1, scale: 1 }}
                      transition={spring}
                    />
                    <motion.div initial={{ y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.06 }}>
                      <div className="text-[28px] font-bold leading-tight">{launchGreeting(userProfile)}</div>
                      <div className="text-[14px] mt-2" style={{ color: "var(--text-dim)" }}>{launchSubtext(userProfile)}</div>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}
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
  onSignOut,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  sharingEnabled: boolean;
  onAdd: () => void;
  onAddGoal: () => void;
  onImport: () => void;
  onSettings: () => void;
  onSignOut?: () => void;
}) {
  const t = useT();
  const navItems = TABS.filter((item) => item.key !== "money" && (item.key !== "people" || sharingEnabled));
  const actions = [
    { key: "add", label: t("add.event"), icon: CalendarPlus, onClick: onAdd, primary: true },
    { key: "import", label: t("nav.import"), icon: Upload, onClick: onImport },
    { key: "goal", label: t("add.goal"), icon: Target, onClick: onAddGoal },
    { key: "settings", label: t("nav.settings"), icon: SlidersHorizontal, onClick: onSettings },
    ...(onSignOut ? [{ key: "signout", label: t("sync.signOut"), icon: LogOut, onClick: onSignOut, danger: true }] : []),
  ];

  return (
    <aside className="app-web-sidebar glass-chrome" aria-label="Fasti web navigation">
      <a className="app-web-brand" href="/" aria-label="Fasti website">
        <img src="/favicon.svg" alt="" />
        <span>
          <strong>Fasti</strong>
          <small>Web app</small>
        </span>
      </a>

      <nav className="app-web-nav" aria-label="Primary">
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
  hidden,
  bottomTabs,
  sharingEnabled,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  onAdd: () => void;
  onAddGoal: () => void;
  hidden?: boolean;
  bottomTabs: BottomDockTab[];
  sharingEnabled: boolean;
}) {
  const t = useT();
  const actionMenuId = "app-action-menu";
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const peopleActivityCount = useStore((s) => s.peopleActivityCount);
  const hasImportActivity = useStore((s) => s.importJobs.some((j) => !j.accepted && !j.dismissed));
  const visibleTabs = visibleBottomTabsForSharing(bottomTabs, sharingEnabled)
    .map((id) => TABS.find((item) => item.key === id))
    .filter((item): item is (typeof TABS)[number] => Boolean(item));
  const hiddenPrimary = TABS.filter((item) =>
    (item.key === "courses" || item.key === "money" || (item.key === "people" && sharingEnabled)) &&
    !bottomTabs.includes(item.key as BottomDockTab)
  );
  const dotFor = (key: string): boolean =>
    (key === "people" && peopleActivityCount > 0) || (key === "import" && hasImportActivity);
  const actions = [
    { key: "add", label: t("add.event"), icon: CalendarPlus, onClick: onAdd },
    { key: "goal", label: t("add.goal"), icon: Target, onClick: onAddGoal },
    { key: "import", label: t("nav.import"), icon: Upload, onClick: () => setTab("import") },
    ...hiddenPrimary.map((item) => ({
      key: item.key,
      label: tabDisplayLabel(item, t),
      icon: item.icon,
      onClick: () => setTab(item.key),
    })),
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
        maxWidth: "var(--dock-max)",
        paddingBottom: "var(--dock-bottom-offset)",
        transform: hidden ? "translateY(140%)" : "none",
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? "none" : "auto",
        transition: "transform 0.22s ease, opacity 0.22s ease",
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
              aria-label="Actions"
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

      <div className="flex items-end gap-2" role="navigation" aria-label="Primary" data-tour="tour-global-bottom-dock">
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
                  {dotFor(key) && (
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
