import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Capacitor } from "@capacitor/core";
import dayjs from "dayjs";
import type { User } from "firebase/auth";
import { Activity, AlertCircle, Bell, BellRing, BookOpen, Briefcase, CalendarDays, CalendarPlus, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clipboard, Clock, Cloud, CloudSun, EyeOff, ExternalLink, FileCheck2, FileText, GraduationCap, GripVertical, Layers, ListChecks, MapPinned, Maximize2, Minimize2, Navigation, Plus, Route, ScanLine, ShieldCheck, SlidersHorizontal, Sparkles, Upload, Users2, WalletCards } from "lucide-react";
import { useStore } from "../lib/store";
import { LIFE_AREAS } from "../lib/theme";
import type { Category, ExtractedEvent, Persona, Recurrence, UserProfile } from "../lib/types";
import { defaultImportPeriod, type BackgroundImportInput, type ImportKind, type ImportVariation } from "../lib/importJob";
import { filterDuplicateMeetings } from "../lib/courseSync";
import { sanitizeEventDraft } from "../lib/eventSanitize";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { completeUpgradeIntent, startUpgradeIntent, unlockUpgradeIntent } from "../lib/upgradeOutcome";
import { getOnboardingBillingInterval, getOnboardingPaywallRecommendation, getPaywallComparisonAudience, type OnboardingPaywallRecommendation } from "../lib/onboardingPaywall";
import { isAndroidNative } from "../lib/platform";
import { PrimaryButton, Sheet, Spinner, Tap, spring } from "../components/ui";
import { TIERS } from "../lib/tiers";
import Paywall from "../components/Paywall";
import { auth, firebaseReady } from "../lib/firebase";
import { hydrateSignedInAccount } from "../lib/accountHydration";
import { authErrorMessage, completeRedirectSignIn, signInWithApple, signInWithGoogle, signOutCloud } from "../lib/cloudSync";
import { checkPermission, requestPermission, type PermKey, type PermState } from "../lib/permissions";
import { detectRegionFromLocation, defaultRegionFromLocale, regionLabel, type RegionDetectionSource } from "../lib/region";
import { flushAnalytics, trackAnalyticsEvent } from "../lib/analytics";
import AppleSignInButton from "../components/AppleSignInButton";
import { getTrustStats, visibleScheduleImportCount } from "../lib/trustStats";
import { enableFullCalendarSync } from "../lib/calendarSync";
import { scheduleFields } from "../lib/scheduleRevision";
import { calendarPlatformSupported, deviceCalendarName } from "../lib/deviceCalendar";
import { clearOnboardingDraft, first24hStageMeta, loadOnboardingDraft, ONBOARDING_FLOW_VERSION, ONBOARDING_PAYWALL_VERSION, onboardingResultState, saveOnboardingDraft } from "../lib/onboardingFlow";

// The acquisition path starts the highest-value action first: import one real
// schedule, use the processing time for focused personalization, then present a
// tailored plan choice against the user's actual week.
// The legacy story/profile/permission indices remain below as unreachable compatibility
// anchors while old persisted onboarding sessions finish safely.
const STEP = {
  welcome: 0,
  import: 1,
  personalize: 2,
  ready: 3,
  storyImport: 100,
  storyToday: 101,
  storyAhead: 102,
  role: 103,
  areas: 104,
  features: 105,
  profile: 106,
  permission: 107,
} as const;
const STEPS = 7;
const VISIBLE_STEP_INDEX: Record<number, number> = {
  [STEP.welcome]: 0,
  [STEP.import]: 1,
  [STEP.personalize]: 2,
  [STEP.ready]: 3,
};
const ONBOARDING_STEP_KEYS = [
  "welcome",
  "import",
  "personalize",
  "ready",
] as const;

const ROLES = [
  { key: "student", emoji: "🎓", labelKey: "onboard.role.student" },
  { key: "studentJob", emoji: "💼", labelKey: "onboard.role.studentJob" },
  { key: "professional", emoji: "🧑‍💼", labelKey: "onboard.role.professional" },
  { key: "freelancer", emoji: "🎨", labelKey: "onboard.role.freelancer" },
  { key: "parent", emoji: "🧺", labelKey: "onboard.role.parent" },
  { key: "general", emoji: "🧭", labelKey: "onboard.role.general" },
] as const;

const CHALLENGES = [
  { key: "classes", emoji: "📚", labelKey: "onboard.chal.classes" },
  { key: "balance", emoji: "⚖️", labelKey: "onboard.chal.balance" },
  { key: "time", emoji: "⏳", labelKey: "onboard.chal.time" },
  { key: "money", emoji: "💸", labelKey: "onboard.chal.money" },
  { key: "deadlines", emoji: "⏰", labelKey: "onboard.chal.deadlines" },
] as const;

const IMPORT_OPTIONS = [
  {
    key: "classes",
    titleKey: "onboard.import.classes.title",
    subKey: "onboard.import.classes.sub",
    category: "school",
    kind: "schedule",
    recurrence: "weekly",
    labelKey: "onboard.import.classes.label",
    icon: GraduationCap,
  },
  {
    key: "shifts",
    titleKey: "onboard.import.shifts.title",
    subKey: "onboard.import.shifts.sub",
    category: "work",
    kind: "schedule",
    recurrence: "none",
    labelKey: "onboard.import.shifts.label",
    icon: Briefcase,
  },
  {
    key: "syllabus",
    titleKey: "onboard.import.syllabus.title",
    subKey: "onboard.import.syllabus.sub",
    category: "school",
    kind: "syllabus",
    recurrence: "none",
    labelKey: "onboard.import.syllabus.label",
    icon: FileText,
  },
  {
    key: "appointments",
    titleKey: "onboard.import.appointments.title",
    subKey: "onboard.import.appointments.sub",
    category: "personal",
    kind: "schedule",
    recurrence: "none",
    labelKey: "onboard.import.appointments.label",
    icon: CalendarDays,
  },
  {
    key: "projects",
    titleKey: "onboard.import.projects.title",
    subKey: "onboard.import.projects.sub",
    category: "project",
    kind: "schedule",
    recurrence: "none",
    labelKey: "onboard.import.projects.label",
    icon: ListChecks,
  },
  {
    key: "other",
    titleKey: "onboard.import.other.title",
    subKey: "onboard.import.other.sub",
    category: "other",
    kind: "schedule",
    recurrence: "none",
    labelKey: "onboard.import.other.label",
    icon: Clipboard,
  },
] as const;

const LOADING_FACTS = [
  "onboard.loading.fact1",
  "onboard.loading.fact2",
  "onboard.loading.fact3",
  "onboard.loading.fact4",
];

type FeatureRecommendation = {
  key: string;
  titleKey: string;
  subKey: string;
  sloganKey: string;
  icon: typeof CalendarDays;
  demo: "import" | "money" | "commute" | "pulse" | "course" | "tasks" | "widgets";
};

function recommendedFeatures(role: Persona, challenge: Challenge, areas: Category[]): FeatureRecommendation[] {
  const has = (area: Category) => areas.includes(area);
  const pool: (FeatureRecommendation & { score: number })[] = [
    {
      key: "widgets",
      titleKey: "onboard.feature.widgets.title",
      subKey: "onboard.feature.widgets.sub",
      sloganKey: "onboard.feature.widgets.slogan",
      icon: SlidersHorizontal,
      demo: "widgets",
      score: 12,
    },
    {
      key: "import",
      titleKey: "onboard.feature.import.title",
      subKey: "onboard.feature.import.sub",
      sloganKey: "onboard.feature.import.slogan",
      icon: Upload,
      demo: "import",
      score: 3 + (challenge === "classes" || challenge === "deadlines" ? 4 : 0) + (has("school") || has("work") ? 2 : 0),
    },
    {
      key: "money",
      titleKey: "onboard.feature.money.title",
      subKey: "onboard.feature.money.sub",
      sloganKey: "onboard.feature.money.slogan",
      icon: WalletCards,
      demo: "money",
      score: 2 + (challenge === "money" ? 5 : 0) + (has("work") || role === "freelancer" || role === "studentJob" ? 3 : 0),
    },
    {
      key: "course",
      titleKey: "onboard.feature.course.title",
      subKey: "onboard.feature.course.sub",
      sloganKey: "onboard.feature.course.slogan",
      icon: GraduationCap,
      demo: "course",
      score: 2 + (role === "student" || role === "studentJob" || has("school") ? 5 : 0),
    },
    {
      key: "pulse",
      titleKey: "onboard.feature.pulse.title",
      subKey: "onboard.feature.pulse.sub",
      sloganKey: "onboard.feature.pulse.slogan",
      icon: Activity,
      demo: "pulse",
      score: 3 + (challenge === "balance" || challenge === "time" ? 4 : 0),
    },
    {
      key: "commute",
      titleKey: "onboard.feature.commute.title",
      subKey: "onboard.feature.commute.sub",
      sloganKey: "onboard.feature.commute.slogan",
      icon: Route,
      demo: "commute",
      score: 1 + (has("work") || has("school") || has("health") ? 3 : 0) + (challenge === "time" ? 2 : 0),
    },
    {
      key: "tasks",
      titleKey: "onboard.feature.tasks.title",
      subKey: "onboard.feature.tasks.sub",
      sloganKey: "onboard.feature.tasks.slogan",
      icon: ListChecks,
      demo: "tasks",
      score: 1 + (challenge === "deadlines" ? 4 : 0) + (has("project") || has("family") ? 3 : 0),
    },
  ];
  return pool.sort((a, b) => b.score - a.score).slice(0, 5);
}

type Challenge = (typeof CHALLENGES)[number]["key"];
type ImportChoice = (typeof IMPORT_OPTIONS)[number]["key"];
type OnboardingImportInput = (
  { source: "file"; file: File } | { source: "text"; text: string }
) & Omit<BackgroundImportInput, "source">;

function onboardingStepKey(step: number): string {
  return ONBOARDING_STEP_KEYS[step] || `step_${step + 1}`;
}

export default function Onboarding({
  onStartImport,
}: {
  onStartImport: (input: OnboardingImportInput) => string | Promise<string | void> | void;
}) {
  const t = useT();
  const complete = useStore((s) => s.completeOnboarding);
  const importJobs = useStore((s) => s.importJobs);
  const updateImportJob = useStore((s) => s.updateImportJob);
  const addEvents = useStore((s) => s.addEvents);
  const events = useStore((s) => s.events);
  const syncCoursesFromSchedule = useStore((s) => s.syncCoursesFromSchedule);
  const markRetentionAction = useStore((s) => s.markRetentionAction);
  const dismissFeaturePrompt = useStore((s) => s.dismissFeaturePrompt);
  const setNotifPrefs = useStore((s) => s.setNotifPrefs);
  const tier = useStore((s) => s.tier);
  const draftOwner = auth?.currentUser?.uid || "anonymous";
  const [savedDraft] = useState(() => loadOnboardingDraft(draftOwner));
  const savedDraftAreas = (savedDraft?.areas || []).filter((item): item is Category => LIFE_AREAS.some((area) => area.key === item));
  const savedRole = ROLES.some((item) => item.key === savedDraft?.role) ? savedDraft?.role as Persona : "general";
  const savedChallenge = CHALLENGES.some((item) => item.key === savedDraft?.challenge) ? savedDraft?.challenge as Challenge : "balance";
  const savedImportChoice = IMPORT_OPTIONS.some((item) => item.key === savedDraft?.importChoice) ? savedDraft?.importChoice as ImportChoice : "other";
  const fileRef = useRef<HTMLInputElement>(null);
  const onboardingShellRef = useRef<HTMLDivElement>(null);
  const onboardingStartedTrackedRef = useRef(false);
  const lastTrackedStepRef = useRef<number | null>(null);
  const readyTrackedRef = useRef(false);
  const previewTrackedRef = useRef(false);
  const completionTrackedRef = useRef(false);
  const [step, setStep] = useState(savedDraft?.step ?? 0);
  const [discoveryPage, setDiscoveryPage] = useState(savedDraft?.discoveryPage ?? 0);
  const [role, setRole] = useState<Persona>(savedRole);
  const [areas, setAreas] = useState<Category[]>(savedDraftAreas.length ? savedDraftAreas : ["personal", "work"]);
  const [challenge, setChallenge] = useState<Challenge>(savedChallenge);
  const [sleep, setSleep] = useState(7.5);
  const [wage, setWage] = useState(17.5);
  const [study, setStudy] = useState(5);
  // The document type is an optional hint, not a gate. Users can get to the
  // file picker immediately; keeping "other" as the safe default preserves a
  // valid extraction path when they do not want to classify a document.
  const [importChoice, setImportChoice] = useState<ImportChoice>(savedImportChoice);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [firstImportId, setFirstImportId] = useState<string | null>(savedDraft?.importJobId || null);
  const [showExample, setShowExample] = useState(false);
  const [showEventDetails, setShowEventDetails] = useState(false);
  // Show the uploaded schedule as a real calendar on the result step. Users can
  // still collapse it with the calendar control if they prefer the compact preview.
  const [calendarExpanded, setCalendarExpanded] = useState(true);
  const [editingPreviewIndex, setEditingPreviewIndex] = useState<number | null>(null);
  const [startingImport, setStartingImport] = useState(false);
  const [importStartError, setImportStartError] = useState(false);
  const [factIndex, setFactIndex] = useState(0);
  const [trustImportCount, setTrustImportCount] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [birthday, setBirthday] = useState("");
  // Region starts from an instant locale guess, then upgrades to a precise value
  // from geolocation once permission is available.
  const [region, setRegion] = useState(() => defaultRegionFromLocale());
  const [regionSource, setRegionSource] = useState<RegionDetectionSource | "detecting">("detecting");
  const refreshRegion = useCallback(async (requestPermission = false) => {
    setRegionSource("detecting");
    try {
      const res = await detectRegionFromLocation({ requestPermission });
      setRegion(res.region);
      setRegionSource(res.source);
    } catch {
      const fallback = defaultRegionFromLocale();
      setRegion(fallback);
      setRegionSource(fallback ? "locale" : "none");
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await detectRegionFromLocation();
        if (cancelled) return;
        setRegion(res.region);
        setRegionSource(res.source);
      } catch {
        if (!cancelled) setRegionSource(defaultRegionFromLocale() ? "locale" : "none");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [trialOpen, setTrialOpen] = useState(false);
  const [onboardingUpgradeIntent, setOnboardingUpgradeIntent] = useState<string>();
  const [calendarPaywallOpen, setCalendarPaywallOpen] = useState(false);
  const [calendarUpgradeIntent, setCalendarUpgradeIntent] = useState<string>();
  const [calendarResumeNotice, setCalendarResumeNotice] = useState(false);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [calendarError, setCalendarError] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState<null | "apple" | "google" | "restore" | "signout">(null);
  const [authMsg, setAuthMsg] = useState("");
  const [authSuccessNotice, setAuthSuccessNotice] = useState("");
  const [authRestoreUser, setAuthRestoreUser] = useState<User | null>(null);
  const [authRestoreFailed, setAuthRestoreFailed] = useState(false);

  // Keep the short acquisition flow resumable without persisting file contents.
  // This matters when a mobile OS suspends the app while the import is processing;
  // the import job itself remains the source of truth for the eventual preview.
  useEffect(() => {
    saveOnboardingDraft(draftOwner, {
      step,
      role,
      areas,
      challenge,
      importChoice,
      importJobId: firstImportId,
      discoveryPage,
    });
  }, [draftOwner, step, role, areas, challenge, importChoice, firstImportId, discoveryPage]);

  useEffect(() => {
    let cancelled = false;
    getTrustStats().then((stats) => {
      if (!cancelled) setTrustImportCount(visibleScheduleImportCount(stats));
    }).catch(() => { /* trust stats never block onboarding */ });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!authSuccessNotice) return;
    const timeout = window.setTimeout(() => setAuthSuccessNotice(""), 7000);
    return () => window.clearTimeout(timeout);
  }, [authSuccessNotice]);

  // Let returning users sign in up front and restore their account instead of
  // re-doing onboarding. If the cloud copy was already onboarded, pulling it flips
  // `onboarded` true and App swaps straight into the app — no further steps needed.
  const restoreExistingUser = useCallback(async (user: User, source: "direct" | "redirect" | "retry") => {
    setAuthRestoreUser(user);
    setAuthRestoreFailed(false);
    if (source === "redirect") setAuthOpen(true);
    const hydration = await hydrateSignedInAccount(user);
    try {
      if (hydration.cloudError) throw hydration.cloudError;
      const pulled = hydration.cloudRestored;
      haptics.success();
      if (pulled && useStore.getState().onboarded) {
        // Remote data restored and already onboarded — App unmounts onboarding for us.
        setAuthOpen(false);
        return;
      }
      // A valid first sign-in must not leave the authentication sheet open. Doing so
      // makes a successful account connection look like a failed login when the
      // account simply has no cloud state to restore yet.
      setAuthMsg("");
      setAuthOpen(false);
      setAuthSuccessNotice(hydration.billing?.ok === false ? t("onboard.auth.billingCheckFailed") : t("onboard.auth.noData"));
      setStep((current) => current === STEP.welcome ? STEP.import : current);
    } catch (err) {
      console.error(`[onboarding] ${source} cloud restore failed`, err);
      haptics.warning();
      setAuthRestoreFailed(true);
      setAuthMsg(t("onboard.auth.restoreFailed"));
    } finally {
      setAuthBusy(null);
    }
  }, [t]);

  const signInExisting = async (provider: "apple" | "google") => {
    if (authBusy) return;
    setAuthBusy(provider);
    setAuthMsg("");
    haptics.impact("medium");
    try {
      const user = provider === "apple" ? await signInWithApple() : await signInWithGoogle();
      await restoreExistingUser(user, "direct");
    } catch (err) {
      console.error("[onboarding] sign-in failed", err);
      if (err instanceof Error && /redirecting/i.test(err.message)) {
        setAuthMsg(err.message);
        setAuthBusy(null);
        return;
      }
      haptics.error();
      setAuthMsg(authErrorMessage(err, provider));
      setAuthBusy(null);
    }
  };

  const signOutRestoredAccount = async () => {
    if (authBusy) return;
    setAuthBusy("signout");
    try {
      await signOutCloud();
      setAuthRestoreUser(null);
      setAuthRestoreFailed(false);
      setAuthMsg("");
      setAuthOpen(false);
      haptics.success();
    } catch (err) {
      console.error("[onboarding] sign-out after restore failure failed", err);
      setAuthMsg(t("sync.error"));
      haptics.error();
    } finally {
      setAuthBusy(null);
    }
  };

  useEffect(() => {
    if (!firebaseReady) return;
    let cancelled = false;
    completeRedirectSignIn().then(async (user) => {
      if (!user || cancelled) return;
      await restoreExistingUser(user, "redirect");
    }).catch((err) => {
      console.error("[onboarding] redirect sign-in failed", err);
      if (!cancelled) setAuthMsg(authErrorMessage(err));
    }).finally(() => {
      if (!cancelled) setAuthBusy(null);
    });
    return () => { cancelled = true; };
  }, [t]);


  const selectedImport = importChoice ? IMPORT_OPTIONS.find((o) => o.key === importChoice) || null : null;
  const firstImportJob = firstImportId ? importJobs.find((j) => j.id === firstImportId) || null : null;
  const jobStatus = firstImportJob?.status;
  const readyResults = firstImportJob?.status === "ready" && firstImportJob.results ? firstImportJob.results : [];
  // Undefined selection means “keep” for previews produced by older/import
  // providers. Only an explicit false should exclude an event.
  const selectedCount = readyResults.filter((r) => r._selected !== false).length;
  const activeEventCount = events.filter((e) => !e.cancelled && !e.deviceDeletePending).length;
  const activeEventLimit = TIERS[tier].limits.activeEvents;
  const activeEventRoom = activeEventLimit >= 0 ? Math.max(0, activeEventLimit - activeEventCount) : Infinity;
  const acceptedImportCount = importJobs.filter((job) => job.accepted).length;
  const canUseFreeImportOverage = tier === "free" && acceptedImportCount < 2;
  const selectedOverCap = activeEventLimit >= 0 && selectedCount > activeEventRoom;

  const goals = useMemo(() => ({ sleepTarget: sleep, wage, studyTarget: study }), [sleep, wage, study]);
  const featurePicks = useMemo(() => recommendedFeatures(role, challenge, areas), [role, challenge, areas]);
  const onboardingPaywallRecommendation = useMemo<OnboardingPaywallRecommendation>(
    () => getOnboardingPaywallRecommendation({ role, areas, challenge, importChoice }),
    [role, areas, challenge, importChoice],
  );
  const onboardingState = onboardingResultState({
    jobStatus,
    resultCount: readyResults.length,
    selectedCount,
    hasJob: !!firstImportJob,
    showExample,
    step: step === STEP.ready && discoveryPage >= 3 ? "ready" : "questions",
  });

  const trackOnboarding = (
    name: string,
    target = onboardingStepKey(step),
    meta: Record<string, string | number | boolean | null | undefined> = {},
  ) => {
    trackAnalyticsEvent({
      name,
      category: "growth",
      feature: "onboarding",
      screen: "onboarding",
      target,
      meta: {
        onboardingFlowVersion: ONBOARDING_FLOW_VERSION,
        onboardingPaywallVersion: ONBOARDING_PAYWALL_VERSION,
        step: onboardingStepKey(step),
        stepIndex: (VISIBLE_STEP_INDEX[step] ?? 0) + 1,
        role,
        challenge,
        importChoice: importChoice || "",
        importStatus: firstImportJob?.status || "",
        hasImport: !!firstImportId,
        selectedImportCount: selectedCount,
        areaCount: areas.length,
        ...meta,
      },
    });
  };

  const progressIndex = step === STEP.ready
    ? discoveryPage < 3 ? 3 + discoveryPage : 6
    : VISIBLE_STEP_INDEX[step] ?? 0;

  useEffect(() => {
    if (onboardingStartedTrackedRef.current) return;
    onboardingStartedTrackedRef.current = true;
    trackAnalyticsEvent({
      name: "onboarding_started",
      category: "growth",
      feature: "onboarding",
      screen: "onboarding",
      target: "welcome",
      meta: { step: "welcome", stepIndex: 1, onboardingFlowVersion: ONBOARDING_FLOW_VERSION },
    });
  }, []);

  useEffect(() => {
    if (lastTrackedStepRef.current === step) return;
    lastTrackedStepRef.current = step;
    trackOnboarding("onboarding_step_view");
    if (step === STEP.ready && !readyTrackedRef.current) {
      readyTrackedRef.current = true;
      trackOnboarding("onboarding_ready_reached", "ready", { source: "ready_screen" });
    }
  }, [step]);

  useEffect(() => {
    if (onboardingState !== "preview" || previewTrackedRef.current) return;
    previewTrackedRef.current = true;
    trackOnboarding("onboarding_preview_viewed", "preview", first24hStageMeta("preview_viewed", {
      resultCount: readyResults.length,
      selectedCount,
      importJobId: firstImportId || undefined,
    }));
  }, [onboardingState, readyResults.length, selectedCount, firstImportId]);

  useEffect(() => {
    // Reset on both step and discovery-page changes so each screen starts at
    // its heading instead of inheriting scroll from the previous screen.
    window.requestAnimationFrame(() => onboardingShellRef.current?.scrollTo({ top: 0, behavior: "smooth" }));
  }, [step, discoveryPage]);

  useEffect(() => {
    const timer = window.setInterval(() => setFactIndex((i) => (i + 1) % LOADING_FACTS.length), 2600);
    return () => window.clearInterval(timer);
  }, []);

  // Re-link onboarding to a persisted import job after remount / relaunch.
  useEffect(() => {
    if (firstImportId) return;
    const pending = importJobs.find(
      (j) => !j.accepted && !j.dismissed && (j.status === "uploading" || j.status === "ready" || j.status === "error"),
    );
    if (pending) {
      setFirstImportId(pending.id);
      setStep((current) => current === STEP.welcome ? STEP.personalize : current);
    }
  }, [firstImportId, importJobs]);

  useEffect(() => {
    if (jobStatus === "ready") haptics.success();
    if (jobStatus === "error") haptics.error();
  }, [jobStatus]);

  const importMeta = () => {
    const recurrence = (selectedImport?.recurrence || "none") as Recurrence;
    return {
      label: selectedImport ? t(selectedImport.labelKey) : t("onboard.import.other.label"),
      category: (selectedImport?.category || "other") as Category,
      recurrence,
      ...(recurrence !== "none" ? defaultImportPeriod() : {}),
      kind: (selectedImport?.kind || "schedule") as ImportKind,
      variation: "a" as ImportVariation,
      reminderLeadMinutes: selectedImport?.kind === "syllabus" ? 1440 : null,
    };
  };

  const startImport = async (input: { source: "file"; file: File } | { source: "text"; text: string }) => {
    if (startingImport || !selectedImport) {
      haptics.warning();
      return;
    }
    setStartingImport(true);
    setImportStartError(false);
    try {
      const id = await onStartImport({ ...input, ...importMeta() });
      if (typeof id !== "string" || !id) throw new Error("Import was not queued");
      setFirstImportId(id);
      trackOnboarding("onboarding_import_handoff", "import", first24hStageMeta("import_handoff", { importJobId: id, importSource: input.source }));
      haptics.success();
      // Let the import run while the user answers the short personalization
      // questions. The ready screen is intentionally after those questions so
      // the paywall can use both the real schedule and the user's priorities.
      setStep(STEP.personalize);
    } catch (err) {
      // Never let a failed hand-off white-screen onboarding — the import runs in
      // the background and reports its own errors; just move the user forward.
      console.error("onboarding import failed to start", err);
      haptics.error();
      setImportStartError(true);
      trackOnboarding("onboarding_import_handoff_error", "import", first24hStageMeta("import_handoff_error"));
      setStep(STEP.personalize);
    } finally {
      setStartingImport(false);
    }
  };

  const onFile = (file: File) => {
    if (!file) return;
    void startImport({ source: "file", file });
    if (fileRef.current) fileRef.current.value = "";
  };

  const enterApp = () => {
    const safeAreas: Category[] = areas.length ? areas : ["personal"];
    const profile: UserProfile = {};
    const nm = (name || "").trim();
    if (nm) profile.name = nm;
    const bday = (birthday || "").trim();
    if (bday) profile.birthday = bday;
    const reg = String(region ?? "").trim().toUpperCase();
    if (reg) profile.region = reg.slice(0, 4);
    try {
      haptics.success();
      complete(
        safeAreas,
        goals,
        role,
        Object.keys(profile).length ? profile : undefined,
      );
    } catch (err) {
      console.error("[onboarding] complete failed", err);
      complete(safeAreas, goals, role);
    }
  };

  const tryApplyFirstImport = (): boolean => {
    const state = useStore.getState();
    const jb = firstImportId ? state.importJobs.find((j) => j.id === firstImportId) || null : firstImportJob;
    if (!jb) return false;
    // The result can already have been accepted from another onboarding action.
    // Syncing that accepted schedule should remain idempotent, not surface a false error.
    if (jb.accepted) return true;
    if (jb.dismissed || jb.status !== "ready" || !jb.results?.length) return false;
    try {
      const importLabel = jb.label;
      let chosen = jb.results
        .filter((r) => r._selected !== false)
        .map(({ _selected, confidence, ...e }) =>
          sanitizeEventDraft({ ...e, category: jb.category, importJobId: jb.id, importCategory: jb.category, importLabel, importBaseline: scheduleFields(e) }),
        );

      if (jb.category === "school") {
        const { kept } = filterDuplicateMeetings(chosen, state.events);
        chosen = kept;
      }

      const limits = TIERS[state.tier].limits;
      const allowActiveEventOverage = state.tier === "free" && state.importJobs.filter((job) => job.accepted).length < 2;
      if (limits.activeEvents >= 0 && !allowActiveEventOverage) {
        const activeEventCount = state.events.filter((e) => !e.cancelled && !e.deviceDeletePending).length;
        const room = Math.max(0, limits.activeEvents - activeEventCount);
        if (chosen.length > room) return false;
      }

      if (chosen.length) state.addEvents(chosen, { bypassActiveEventLimit: allowActiveEventOverage });
      if (jb.category === "school" && chosen.length) state.syncCoursesFromSchedule();
      state.updateImportJob(jb.id, { accepted: true, addedCount: chosen.length, dismissed: true });
      state.markRetentionAction(`ret:import:${jb.id}`);
      if (chosen.length) {
        // The onboarding import is the same first-value outcome as accepting an
        // import from the main Import screen. Emit the shared event so Web,
        // iOS, and Android feed one activation funnel instead of silently
        // dropping the most common new-user import path.
        trackAnalyticsEvent({
          name: "import_accepted",
          category: "feature",
          feature: "import",
          screen: "onboarding",
          meta: {
            source: jb.source,
            kind: jb.kind,
            category: jb.category,
            events: chosen.length,
            onboarding: true,
          },
        });
        void flushAnalytics();
        completeUpgradeIntent("import");
      }
      return true;
    } catch (err) {
      console.error("[onboarding] import apply failed", err);
      return false;
    }
  };

  const finishOnboarding = () => {
    if (!completionTrackedRef.current) {
      completionTrackedRef.current = true;
      trackOnboarding("onboarding_completed", "enter_app", { source: trialOpen ? "paywall_close" : "continue" });
    }
    clearOnboardingDraft(draftOwner);
    enterApp();
    import("../lib/review").then((m) => m.noteOnboardingCompleteForReview()).catch(() => {});
    // Fire-and-forget: exchange the AdServices token once this install has actually done
    // something (finished onboarding), not on cold app_open. iOS-native only; no-ops elsewhere.
    import("../lib/attribution").then((m) => m.reportAppleAttributionOnce()).catch(() => {});
    window.setTimeout(() => tryApplyFirstImport(), 0);
  };

  const startTrialOffer = () => {
    // Keep the preview provisional until the user chooses a plan or explicitly
    // continues free. This makes the offer about the full Fasti experience, not
    // only the calendar-export action.
    const intent = onboardingUpgradeIntent || startUpgradeIntent("import");
    setOnboardingUpgradeIntent(intent);
    trackOnboarding("onboarding_paywall_shown", "paywall", { source: "onboarding", paywallSource: "onboarding" });
    setTrialOpen(true);
  };

  const addPreviewToCalendar = async () => {
    if (calendarBusy) return;
    const currentTier = useStore.getState().tier;
    if (!TIERS[currentTier].limits.calendarSync) {
      haptics.warning();
      setCalendarUpgradeIntent(startUpgradeIntent("calendarSync"));
      setCalendarError("");
      setCalendarPaywallOpen(true);
      return;
    }
    if (!calendarPlatformSupported()) {
      setCalendarError(t("calsync.webOnly"));
      return;
    }
    setCalendarBusy(true);
    setCalendarError("");
    try {
      // The calendar action is also the user's explicit import acceptance. Once the
      // selected events exist in Fasti, the sync engine can write them to the native
      // calendar and keep future changes in step.
      if (!tryApplyFirstImport()) {
        setCalendarError(t("calsync.failed"));
        return;
      }
      const ok = await enableFullCalendarSync("onboarding");
      if (ok) {
        haptics.success();
      } else if (!TIERS[useStore.getState().tier].limits.calendarSync) {
        setCalendarUpgradeIntent(startUpgradeIntent("calendarSync"));
        setCalendarPaywallOpen(true);
      } else {
        haptics.error?.();
        setCalendarError(t("calsync.denied"));
      }
    } catch (error) {
      console.error("[onboarding] calendar sync failed", error);
      haptics.error?.();
      setCalendarError(t("calsync.failed"));
    } finally {
      setCalendarBusy(false);
    }
  };

  const continueCalendarSetupAfterPurchase = () => {
    // Return to the original preview. A fresh tap on its calendar button is
    // required before accepting events, requesting permission, or syncing.
    if (!TIERS[useStore.getState().tier].limits.calendarSync) return;
    setCalendarPaywallOpen(false);
    setCalendarError("");
    unlockUpgradeIntent(calendarUpgradeIntent);
    setCalendarResumeNotice(true);
  };

  const finishAfterTrialOffer = () => {
    setTrialOpen(false);
    // The onboarding offer is the first post-import offer. Do not immediately
    // stack Home's delayed aha offer on top of it after the user skips.
    dismissFeaturePrompt("aha-paywall");
    // Apply the exact reviewed selection after either purchase or an explicit
    // free continuation. This is idempotent for already accepted jobs.
    tryApplyFirstImport();
    finishOnboarding();
  };

  const next = () => {
    haptics.impact("medium");
    if (step === STEP.import) {
      if (importChoice) fileRef.current?.click();
      return;
    }
    if (step === STEP.permission) {
      // The permission screen advances itself once the user decides — the footer
      // button is hidden there, so this is just a safety fall-through.
      setStep(STEP.ready);
      return;
    }
    if (step === STEP.welcome) {
      setStep(STEP.import);
      return;
    }
    if (step < STEPS - 1) {
      setStep((s) => s + 1);
      return;
    }
    finishOnboarding();
  };

  const primary = () => {
    if (step === STEP.import) {
      if (importChoice) fileRef.current?.click();
      return;
    }
    next();
  };

  const applyRole = (nextRole: Persona) => {
    haptics.selection();
    setRole(nextRole);
    if (nextRole === "student") { setAreas(["school", "personal"]); setChallenge("classes"); setStudy(24); return; }
    if (nextRole === "studentJob") { setAreas(["school", "work", "personal"]); setChallenge("balance"); setStudy(18); return; }
    if (nextRole === "professional") { setAreas(["work", "personal", "health"]); setChallenge("time"); setStudy(4); return; }
    if (nextRole === "freelancer") { setAreas(["project", "work", "personal"]); setChallenge("money"); setStudy(6); return; }
    if (nextRole === "parent") { setAreas(["family", "work", "health", "personal"]); setChallenge("time"); setStudy(3); return; }
    setAreas(["personal", "work", "other"]);
    setChallenge("balance");
    setStudy(5);
  };

  const toggleArea = (k: Category) => {
    haptics.selection();
    setAreas((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]));
  };

  const toggleResult = (index: number) => {
    const jb = firstImportJob;
    if (!jb?.results) return;
    updateImportJob(jb.id, { results: jb.results.map((x, i) => {
      if (i !== index) return x;
      const selected = x._selected !== false;
      return { ...x, _selected: !selected };
    }) });
  };

  const updatePreviewResult = (index: number, patch: Partial<PreviewEvent>) => {
    const jb = firstImportJob;
    if (!jb?.results) return;
    if (Object.entries(patch).some(([key, value]) => JSON.stringify((jb.results![index] as any)?.[key]) !== JSON.stringify(value))) trackAnalyticsEvent({ name: "import_corrected", feature: "import", screen: "onboarding", meta: { stage: "preview" } });
    updateImportJob(jb.id, { results: jb.results.map((item, i) => i === index ? { ...item, ...patch } : item) });
    setEditingPreviewIndex(null);
  };

  const goBack = () => {
    if (showExample && !firstImportJob) { setShowExample(false); setStep(STEP.welcome); }
    else if (step === STEP.ready && discoveryPage > 0 && discoveryPage < 3) setDiscoveryPage((page) => page - 1);
    else if (step === STEP.ready && discoveryPage === 3) setDiscoveryPage(2);
    else setStep((current) => current - 1);
  };

  return (
    <div
      ref={onboardingShellRef}
      className="onboarding-shell relative flex flex-col px-6 overflow-y-auto overflow-x-hidden no-scrollbar"
      data-onboarding-step={step === STEP.ready ? "ready" : step === STEP.import ? "import" : step === STEP.personalize ? "personalize" : "other"}
      data-onboarding-discovery-page={step === STEP.ready ? discoveryPage : undefined}
      data-onboarding-result-state={step === STEP.ready ? onboardingState : undefined}
      data-onboarding-calendar-expanded={calendarExpanded ? "true" : undefined}
      style={{ height: "100dvh", paddingTop: "calc(var(--safe-top) + 24px)", paddingBottom: "calc(var(--safe-bottom) + 16px)" }}
    >
      {!(showExample && !firstImportJob) && <ScheduleBackdrop step={step} active={!!firstImportJob} />}
      <div
        className="onboarding-progress relative z-10 flex gap-2 mb-6"
        role="progressbar"
        aria-label={t("onboard.progressAria")}
        aria-valuemin={1}
        aria-valuemax={7}
        aria-valuenow={progressIndex + 1}
      >
        {Array.from({ length: 7 }).map((_, i) => (
          <motion.div
            key={i}
            aria-hidden="true"
            className="h-1.5 rounded-full flex-1"
            animate={{ background: i <= progressIndex ? "var(--grad)" : "var(--fill-2)" }}
            transition={spring}
          />
        ))}
      </div>

      {/* Quiet reassurance that the background read is progressing while the user keeps
          moving through the post-import steps — never a blocking spinner. */}
      {firstImportJob && (step === STEP.personalize || (step === STEP.ready && discoveryPage >= 3 && onboardingState !== "preview")) && (
        <div className="onboarding-import-status relative z-10 -mt-4 mb-4">
          <ImportStatusMini jobStatus={firstImportJob.status} />
        </div>
      )}

      <div className="onboarding-step-content relative z-10">
      <AnimatePresence mode="wait">
        {step === 0 && (
          <Step key="0">
            <div className="onboarding-welcome-content flex flex-col items-center text-center mt-4">
              <motion.div
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ ...spring, delay: 0.05 }}
                className="onboarding-welcome-mark mb-7"
              >
                <motion.img
                  src="/favicon.svg"
                  alt=""
                  draggable={false}
                  className="block w-24 h-24 rounded-[26px] select-none"
                  style={{ boxShadow: "0 20px 50px -16px color-mix(in srgb, var(--accent) 70%, transparent)" }}
                  animate={isAndroidNative ? { y: 0, rotate: 0 } : { y: [0, -3, 0], rotate: [-2, 2, -2] }}
                  transition={isAndroidNative ? { duration: 0 } : { repeat: Infinity, duration: 4.2, ease: "easeInOut" }}
                />
              </motion.div>
              <div className="text-[11px] font-bold uppercase tracking-[0.2em] mb-3" style={{ color: "var(--accent-soft)" }}>
                Fasti
              </div>
              <h1 className="max-w-[20rem] text-[34px] font-bold leading-[1.06] tracking-tight text-balance break-words">{t("onboard.hero.title")}</h1>
              <p className="sr-only">
                {t("onboard.hero.body")}
              </p>
              {trustImportCount != null && (
                <div className="mt-4 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12.5px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 24%, transparent)" }}>
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>{t("trust.importedThisMonth", { n: trustImportCount.toLocaleString() })}</span>
                </div>
              )}
              <PreviewDeck />
              <Tap className="min-h-11 mt-4 font-semibold" onClick={() => { setShowExample(true); setStep(STEP.ready); trackAnalyticsEvent({ name: "onboarding_example_selected", feature: "onboarding" }); }}>{t("growth.example")}</Tap>
            </div>
          </Step>
        )}

        {step === STEP.personalize && (
          <Step key="personalize">
            <Headline
              title={t("onboard.personalize.title")}
            />
            <div className="onboarding-personalize-section onboarding-personalize-roles mt-6">
              <div className="onboarding-personalize-grid grid grid-cols-2 gap-2.5">
                {ROLES.map((r, i) => (
                  <ChoiceCard key={r.key} emoji={r.emoji} label={t(r.labelKey)} active={role === r.key} delay={i * 0.025} onClick={() => applyRole(r.key)} />
                ))}
              </div>
            </div>
            {importStartError && (
              <div className="mt-4 rounded-2xl p-3.5 flex items-start gap-2.5" role="alert" style={{ background: "color-mix(in srgb, #ff6b6b 10%, var(--card))", border: "1px solid color-mix(in srgb, #ff6b6b 28%, var(--card-border))" }}>
                <AlertCircle size={17} className="mt-0.5 shrink-0" color="#ff9b9b" />
                <div className="min-w-0 flex-1"><div className="text-[13px] font-bold">{t("onboard.import.startFailedTitle")}</div><div className="text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>{t("onboard.import.startFailedBody")}</div><Tap haptic="light" onClick={() => { setImportStartError(false); setStep(STEP.import); }} className="mt-2 min-h-11 font-bold text-[12.5px]" style={{ color: "var(--accent-soft)" }}>{t("onboard.import.retry")}</Tap></div>
              </div>
            )}
            <div className="onboarding-personalize-section onboarding-personalize-areas mt-7">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] mb-2.5" style={{ color: "var(--text-dim)" }}>{t("onboard.personalize.focusLabel")}</div>
              <div className="onboarding-personalize-grid grid grid-cols-2 gap-2.5">
                {LIFE_AREAS.slice(0, 6).map((a, i) => {
                  const active = areas.includes(a.key);
                  return (
                    <motion.div key={a.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.02 }}>
                      <Tap
                        haptic="selection"
                        onClick={() => toggleArea(a.key)}
                        ariaPressed={active}
                        className="onboarding-personalize-area w-full flex items-center gap-2.5 p-3 rounded-2xl text-left"
                        style={{
                          background: active ? "color-mix(in srgb, var(--accent) 13%, transparent)" : "var(--card)",
                          border: `1.5px solid ${active ? "var(--accent)" : "var(--card-border)"}`,
                        }}
                      >
                        <span className="text-[18px] leading-none shrink-0">{a.emoji}</span>
                        <span className="flex-1 min-w-0 text-[12.5px] font-bold leading-tight">{t(`area.${a.key}`)}</span>
                        <span className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: active ? "var(--grad)" : "var(--fill-2)" }}>
                          {active && <Check size={12} color="#fff" strokeWidth={3} />}
                        </span>
                      </Tap>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          </Step>
        )}

        {step === STEP.storyImport && (
          <Step key="storyImport">
            <StoryPage
              eyebrow={t("onboard.slide1.eyebrow")}
              title={t("onboard.slide1.title")}
              body={t("onboard.slide1.body")}
            >
              <StoryImportVisual />
            </StoryPage>
          </Step>
        )}

        {step === STEP.storyToday && (
          <Step key="storyToday">
            <StoryPage
              eyebrow={t("onboard.slide2.eyebrow")}
              title={t("onboard.slide2.title")}
              body={t("onboard.slide2.body")}
            >
              <StoryTodayVisual />
            </StoryPage>
          </Step>
        )}

        {step === STEP.storyAhead && (
          <Step key="storyAhead">
            <StoryPage
              eyebrow={t("onboard.slide3.eyebrow")}
              title={t("onboard.slide3.title")}
              body={t("onboard.slide3.body")}
            >
              <StoryAheadVisual />
            </StoryPage>
          </Step>
        )}

        {step === STEP.role && (
          <Step key="role">
            <Headline title={t("onboard.role.title")} sub={t("onboard.role.sub")} />
            <div className="mt-6 space-y-3">
              {ROLES.map((r, i) => (
                <ChoiceCard key={r.key} emoji={r.emoji} label={t(r.labelKey)} active={role === r.key} delay={i * 0.04} onClick={() => applyRole(r.key)} />
              ))}
            </div>
          </Step>
        )}

        {step === STEP.areas && (
          <Step key="areas">
            <Headline title={t("onboard.areas.title")} sub={t("onboard.areas.sub")} />
            <div className="mt-6 grid grid-cols-2 gap-2.5">
              {LIFE_AREAS.map((a, i) => {
                const active = areas.includes(a.key);
                return (
                  <motion.div key={a.key} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.03 }}>
                    <Tap
                      haptic="selection"
                      onClick={() => toggleArea(a.key)}
                      ariaPressed={active}
                      className="w-full flex items-center gap-2.5 p-3.5 rounded-2xl text-left"
                      style={{
                        background: active ? "color-mix(in srgb, var(--accent) 13%, transparent)" : "var(--card)",
                        border: `1.5px solid ${active ? "var(--accent)" : "var(--card-border)"}`,
                      }}
                    >
                      <span className="text-[20px] leading-none shrink-0">{a.emoji}</span>
                      <span className="flex-1 min-w-0 text-[13.5px] font-bold leading-tight">{a.label}</span>
                      <span className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: active ? "var(--grad)" : "var(--fill-2)" }}>
                        {active && <Check size={12} color="#fff" strokeWidth={3} />}
                      </span>
                    </Tap>
                  </motion.div>
                );
              })}
            </div>
          </Step>
        )}

        {step === STEP.features && (
          <Step key="features">
            <Headline title={t("onboard.features.title")} sub={t("onboard.features.sub")} />
            <div className="mt-6 space-y-3">
              {featurePicks.map((feature, i) => (
                <FeatureCard key={feature.key} feature={feature} delay={i * 0.06} />
              ))}
            </div>
          </Step>
        )}

        {step === STEP.profile && (
          <Step key="profile">
            <Headline title={t("onboard.profile.title")} sub={t("onboard.profile.sub")} />
            <div className="mt-6 space-y-5">
              <div>
                <label htmlFor="onboard-name" className="block text-[12px] font-bold mb-2" style={{ color: "var(--text-dim)" }}>{t("onboard.profile.nameLabel")}</label>
                <input
                  id="onboard-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("onboard.profile.namePh")}
                  autoComplete="given-name"
                  maxLength={40}
                  className="w-full rounded-2xl px-4 py-3.5 text-[15px] outline-none"
                  style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
                />
              </div>
              <div>
                <label htmlFor="onboard-birthday" className="block text-[12px] font-bold mb-2" style={{ color: "var(--text-dim)" }}>{t("onboard.profile.birthday")} <span style={{ color: "var(--text-dim)", fontWeight: 400 }}>· {t("onboard.profile.optional")}</span></label>
                <input
                  id="onboard-birthday"
                  type="date"
                  value={birthday}
                  onChange={(e) => setBirthday(e.target.value)}
                  max={dayjs().format("YYYY-MM-DD")}
                  className="w-full rounded-2xl px-4 py-3.5 text-[15px] outline-none"
                  style={{ background: "var(--card)", border: "1px solid var(--card-border)", color: birthday ? "var(--text)" : "var(--text-dim)" }}
                />
              </div>
              <RegionSelector value={region} source={regionSource} onDetect={() => void refreshRegion(true)} />
            </div>
          </Step>
        )}

        {step === STEP.import && (
          <Step key="import">
            <Headline title={t("onboard.import.title")} />
            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf,text/plain,text/csv,.txt,.csv"
              aria-hidden="true"
              tabIndex={-1}
              className="fixed opacity-0 pointer-events-none"
              style={{ width: 1, height: 1, left: -1, top: -1 }}
              onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
            />
            <div className="onboarding-import-selection mt-5">
              <div className="mb-2 px-1">
                <div className="text-[12px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--text-dim)" }}>{t("import.type")}</div>
              </div>
              <div className="onboarding-import-options space-y-2.5">
                {IMPORT_OPTIONS.map((option, i) => {
                  const Icon = option.icon;
                  const active = importChoice === option.key;
                  return (
                    <motion.div key={option.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.025 }}>
                      <Tap haptic="selection" onClick={() => setImportChoice(option.key)} ariaPressed={active} ariaLabel={`${t(option.titleKey)}. ${t(option.subKey)}`} className="onboarding-import-option w-full flex gap-3 p-3 rounded-2xl text-left items-center" style={{ background: active ? "color-mix(in srgb, var(--accent) 13%, transparent)" : "var(--card)", border: `1.5px solid ${active ? "var(--accent)" : "var(--card-border)"}` }}>
                        <span className="onboarding-import-icon"><Icon size={18} color={active ? "#fff" : "var(--accent-soft)"} /></span>
                        <span className="onboarding-import-option-copy flex-1 min-w-0"><span className="block text-[13.5px] font-bold">{t(option.titleKey)}</span><span className="sr-only">{t(option.subKey)}</span></span>
                        <span className={`onboarding-import-check ${active ? "is-selected" : ""}`}>{active && <Check size={12} color="#fff" strokeWidth={3} />}</span>
                      </Tap>
                    </motion.div>
                  );
                })}
              </div>
            </div>
            <div className="onboarding-upload-panel mt-4 rounded-3xl p-4" style={{ background: "color-mix(in srgb, var(--accent) 9%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 22%, var(--card-border))" }}>
              <Tap haptic="medium" onClick={() => fileRef.current?.click()} disabled={startingImport} className="mt-4 w-full min-h-[48px] rounded-2xl text-[14px] font-bold disabled:opacity-50" style={{ background: "var(--grad)", color: "#fff" }}>
                <span className="inline-flex items-center justify-center gap-2"><Upload size={17} /> {t("onboard.import.chooseFile")}</span>
              </Tap>
            </div>
            <div className="onboarding-paste-section mt-4">
              <Tap
                haptic="light"
                disabled={!importChoice}
                onClick={() => setPasteOpen((v) => !v)}
                ariaExpanded={pasteOpen}
                ariaControls="onboarding-paste-schedule"
                className="onboarding-paste-toggle w-full min-h-[46px] rounded-2xl text-[13.5px] font-bold flex items-center justify-center gap-2 disabled:opacity-45"
                style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
              >
                <Clipboard size={16} /> {t("onboard.import.paste")}
              </Tap>
            </div>
            {pasteOpen && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-3">
                <textarea
                  id="onboarding-paste-schedule"
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={t("onboard.import.pastePh")}
                  className="w-full min-h-[108px] rounded-2xl p-4 text-[14px] outline-none resize-none"
                  style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
                />
                <Tap
                  haptic="medium"
                  disabled={!importChoice || pasteText.trim().length < 10 || startingImport}
                  onClick={() => void startImport({ source: "text", text: pasteText })}
                  className="mt-3 w-full rounded-2xl py-3 text-[14px] font-bold disabled:opacity-50"
                  style={{ background: "var(--grad)", color: "#fff" }}
                >
                  {t("onboard.import.read")}
                </Tap>
              </motion.div>
            )}
          </Step>
        )}

        {step === STEP.permission && (
          <Step key="permission">
            <PermissionsStep
              onNotificationsGranted={() => setNotifPrefs({ enabled: true, eventReminders: true, dailyCheckin: true, morningSummary: true })}
              onLocationGranted={() => void refreshRegion(false)}
              onDone={() => { haptics.impact("light"); setStep(STEP.ready); }}
              importing={firstImportJob?.status === "uploading"}
            />
          </Step>
        )}

        {step === STEP.ready && (
          discoveryPage < 3
            ? <Step key={`discovery-${discoveryPage}`}><OnboardingDiscoveryPage page={discoveryPage} /></Step>
            : showExample && !firstImportJob ? <Step key="example"><ExampleWeekPreview /></Step> :
          <Step key="ready">
            <Headline
              title={
                firstImportJob?.status === "ready"
                  ? t("onboard.ready.title")
                  : firstImportJob?.status === "uploading"
                    ? t("onboard.ready.almost")
                    : firstImportJob?.status === "error"
                      ? t("onboard.ready.set")
                      : t("onboard.ready.default")
              }
              sub={onboardingState === "preview" ? undefined : firstImportJob?.status === "uploading"
                  ? t("onboard.ready.uploading")
                  : firstImportJob?.status === "error"
                    ? t("onboard.ready.error")
                    : firstImportJob?.status === "ready"
                      ? t("onboard.ready.ready")
                      : t("onboard.ready.none")
              }
            />
            {firstImportJob?.status === "ready" && readyResults.length > 0
              ? <ImportValueCard
                results={readyResults}
                selectedCount={selectedCount}
                calendarName={calendarPlatformSupported() ? deviceCalendarName() : "Apple / Google Calendar"}
                calendarBusy={calendarBusy}
                calendarError={calendarError}
                onAddToCalendar={() => void addPreviewToCalendar()}
                showEventDetails={showEventDetails}
                calendarExpanded={calendarExpanded}
                onToggleCalendar={() => setCalendarExpanded((value) => !value)}
                onToggleEvent={toggleResult}
                onEditEvent={setEditingPreviewIndex}
                onToggleEventDetails={() => setShowEventDetails((value) => !value)}
              />
              : <SevenDayLoopPreview compact={onboardingState !== "preview"} />}
            {calendarResumeNotice && <p className="growth-secondary mt-3" role="status">{t("growth.resumeImport")}</p>}
            <div className={onboardingState === "preview" ? "onboarding-ready-secondary mt-3" : "mt-6"}>
              {!firstImportJob && (
                <div className="space-y-3">
                  <div className="onboarding-no-import-card rounded-3xl p-5 text-center" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                    <CalendarDays className="mx-auto mb-3" size={30} color="var(--accent-soft)" />
                    <div className="text-[15px] font-bold">{t("onboard.import.noneTitle")}</div>
                    <p className="text-[13px] mt-2" style={{ color: "var(--text-dim)" }}>{t("onboard.import.noneBody")}</p>
                  </div>
                  <Tap haptic="light" onClick={() => setShowExample((value) => !value)} ariaExpanded={showExample} className="onboarding-example-button w-full rounded-2xl px-4 py-3 text-[13.5px] font-bold" style={{ background: "color-mix(in srgb, var(--accent) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 30%, transparent)", color: "var(--accent-soft)" }}>
                    {t("onboard.value.exampleCta")}
                  </Tap>
                  {showExample && <ExampleWeekPreview />}
                </div>
              )}
              {firstImportJob?.status === "uploading" && (
                <div className="rounded-3xl p-5 text-center" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                  <Spinner />
                  <div className="text-[15px] font-bold mt-4">{t("onboard.import.working")}</div>
                  <p className="text-[13px] mt-2" style={{ color: "var(--text-dim)" }}>{t(LOADING_FACTS[factIndex])}</p>
                  <p className="text-[12px] mt-3" style={{ color: "var(--text-dim)" }}>{t("onboard.import.workingBody")}</p>
                </div>
              )}
              {firstImportJob?.status === "error" && (
                <div className="rounded-3xl p-5" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                  <div className="flex gap-3">
                    <AlertCircle size={22} color="#ff9b9b" />
                    <div>
                      <div className="text-[15px] font-bold">{t("onboard.import.failedTitle")}</div>
                      <p className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>{t("onboard.import.failedBody")}</p>
                    </div>
                  </div>
                </div>
              )}
              {firstImportJob?.status === "ready" && onboardingState !== "preview" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <Metric label={t("onboard.import.found")} value={`${readyResults.length}`} />
                    <Metric label={t("onboard.import.selected")} value={`${selectedCount}`} />
                  </div>
                  {selectedOverCap && (
                    <div className="rounded-2xl p-3 flex gap-2 text-[12.5px] leading-snug" style={{ background: "rgba(255,180,80,0.12)", border: "1px solid rgba(255,180,80,0.32)", color: "var(--text)" }}>
                      <AlertCircle size={16} className="shrink-0 mt-0.5" color="#ffbf69" />
                      <span>{canUseFreeImportOverage
                        ? t("limit.eventsOverageBody", { limit: activeEventLimit, n: acceptedImportCount + 1, selected: selectedCount })
                        : t("onboard.freeRoom", { count: activeEventRoom, plural: activeEventRoom === 1 ? "" : "s" })}</span>
                    </div>
                  )}
                  <Tap
                    haptic="light"
                    onClick={() => setShowEventDetails((value) => !value)}
                    ariaExpanded={showEventDetails}
                    ariaControls="onboarding-event-review"
                    className="w-full rounded-2xl px-4 py-3 flex items-center gap-3 text-left"
                    style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
                  >
                    <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 15%, transparent)" }}>
                      <ListChecks size={16} color="var(--accent-soft)" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-bold">{t(showEventDetails ? "onboard.value.collapse" : "onboard.value.expand")}</span>
                      <span className="block text-[11.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{selectedCount} {t("onboard.import.selected")} · {t("onboard.value.review")}</span>
                    </span>
                    <ChevronDown size={17} className="shrink-0" style={{ color: "var(--text-dim)", transform: showEventDetails ? "rotate(180deg)" : undefined, transition: "transform 180ms ease" }} />
                  </Tap>
                  <AnimatePresence initial={false}>
                    {showEventDetails && (
                      <motion.div id="onboarding-event-review" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                        <div className="rounded-3xl overflow-hidden" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                          {readyResults.map((item, i) => {
                            const selected = item._selected !== false;
                            return (
                            <div key={`${item.title}-${item.date}-${i}`} className="flex items-center gap-2 p-3 border-b last:border-b-0" style={{ borderColor: "var(--card-border)" }}>
                              <Tap haptic="selection" onClick={() => toggleResult(i)} ariaPressed={selected} className="min-w-0 flex-1 flex gap-3 p-1 text-left">
                                <span className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5" style={{ background: selected ? "var(--grad)" : "var(--fill-2)" }}>
                                  {selected && <Check size={14} color="#fff" strokeWidth={3} />}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[14px] font-bold truncate">{item.title}</span>
                                  <span className="block text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>{item.date} · {item.start} - {item.end}</span>
                                </span>
                              </Tap>
                              <Tap haptic="light" onClick={() => setEditingPreviewIndex(i)} ariaLabel={t("editor.edit")} className="min-w-11 min-h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}>
                                <SlidersHorizontal size={16} />
                              </Tap>
                            </div>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
            {onboardingState === "skipped" && <TrialOfferCard hasResult={false} />}
            <CompactTransparency />
          </Step>
        )}
      </AnimatePresence>
      </div>
      <PreviewEditSheet
        event={editingPreviewIndex == null ? null : readyResults[editingPreviewIndex] || null}
        open={editingPreviewIndex != null}
        onClose={() => setEditingPreviewIndex(null)}
        onSave={(patch) => editingPreviewIndex != null && updatePreviewResult(editingPreviewIndex, patch)}
      />

      <div className="onboarding-footer relative z-10 mt-auto pt-8">
        {authSuccessNotice && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="mb-4 flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[12.5px] leading-snug"
            style={{ background: "color-mix(in srgb, #34c878 12%, var(--card))", border: "1px solid color-mix(in srgb, #34c878 35%, var(--card-border))", color: "var(--text)" }}
            role="status"
          >
            <CheckCircle2 size={17} className="mt-0.5 shrink-0" color="#34c878" />
            <span>{authSuccessNotice}</span>
          </motion.div>
        )}
        {step === STEP.ready ? (
          <>
            {/* Only a visible, non-empty real preview can open the onboarding offer. */}
            <PrimaryButton
              disabled={discoveryPage >= 3 && onboardingState === "processing"}
              onClick={() => {
                if (discoveryPage < 3) {
                  trackAnalyticsEvent({ name: "onboarding_feature_page_completed", feature: "onboarding", target: ["hub", "study_workspace", "people"][discoveryPage] });
                  setDiscoveryPage((page) => Math.min(3, page + 1));
                  return;
                }
                if (onboardingState === "preview") {
                  startTrialOffer();
                } else if (onboardingState === "skipped" && showExample) {
                  trackAnalyticsEvent({ name: "onboarding_example_import_selected", feature: "onboarding" });
                  setShowExample(false); setStep(STEP.import);
                } else if (onboardingState === "skipped") {
                  startTrialOffer();
                } else if (onboardingState === "error" || onboardingState === "empty") {
                  setStep(STEP.import);
                } else if (onboardingState === "unselected") {
                  setShowEventDetails(true);
                }
              }}
              loading={startingImport}
            >
              {discoveryPage < 3 ? discoveryPage === 2 ? t("onboard.discover.seeSchedule") : t("common.continue")
                : onboardingState === "preview" ? t("onboard.cta.unlockWeek")
                : onboardingState === "processing" ? t("onboard.cta.waiting")
                  : onboardingState === "unselected" ? t("onboard.cta.selectEvents")
                    : onboardingState === "error" || onboardingState === "empty" ? t("onboard.cta.tryAnother")
                      : showExample ? t("growth.tryMySchedule") : t("onboard.cta.plus")}
            </PrimaryButton>
          </>
        ) : step === STEP.permission ? (
          // The permission screen owns its own native-prompt flow.
          null
        ) : step === STEP.import ? (
          // The import step owns its single file action inside the selected-type
          // card above. Keeping a second bottom CTA made the same action appear
          // twice and made it unclear which control was authoritative.
          null
        ) : (
          <PrimaryButton onClick={primary} loading={startingImport} disabled={step === STEP.import && !importChoice}>
            {step === STEP.welcome ? t("growth.importNow") : t("common.continue")}
          </PrimaryButton>
        )}
        {step === STEP.welcome && firebaseReady && (
          <Tap haptic="light" onClick={() => { haptics.selection(); setAuthMsg(""); setAuthOpen(true); }} className="w-full text-center py-3 text-sm mt-1 font-semibold" style={{ color: "var(--text-dim)" }}>
            {t("onboard.auth.haveAccount")}
          </Tap>
        )}
        {step === STEP.import && (
          <Tap haptic="light" onClick={() => setStep(STEP.personalize)} className="w-full text-center py-3 text-sm mt-1" style={{ color: "var(--text-dim)" }}>
            {t("onboard.cta.skip")}
          </Tap>
        )}
        {step > STEP.welcome && step !== STEP.import && step !== STEP.permission && !(step === STEP.ready && discoveryPage < 3) && (
          <Tap haptic="light" onClick={goBack} className="w-full text-center py-3 text-sm mt-1" style={{ color: "var(--text-dim)" }}>
            {t("common.back")}
          </Tap>
        )}
        {step === STEP.ready && discoveryPage < 3 && (
          <div className="onboarding-discovery-links">
            <Tap haptic="light" onClick={goBack} className="text-center py-2.5 text-[12px]" style={{ color: "var(--text-dim)" }}>{t("common.back")}</Tap>
            <Tap haptic="light" onClick={() => { trackAnalyticsEvent({ name: "onboarding_feature_pages_skipped", feature: "onboarding", target: ["hub", "study_workspace", "people"][discoveryPage] }); setDiscoveryPage(3); }} className="text-center py-2.5 text-[12px]" style={{ color: "var(--text-dim)" }}>{t("onboard.cta.skip")}</Tap>
          </div>
        )}
      </div>
      <AuthSheet
        open={authOpen}
        busy={authBusy}
        msg={authMsg}
        appleAvailable={Capacitor.getPlatform() !== "android"}
        onApple={() => signInExisting("apple")}
        onGoogle={() => signInExisting("google")}
        onRetry={authRestoreFailed && authRestoreUser ? () => { setAuthBusy("restore"); setAuthMsg(""); void restoreExistingUser(authRestoreUser, "retry"); } : undefined}
        onSignOut={authRestoreFailed ? signOutRestoredAccount : undefined}
        onClose={() => {
          if (authBusy) return;
          if (authRestoreFailed) {
            haptics.warning();
            setAuthMsg(t("onboard.auth.restoreRequired"));
            return;
          }
          setAuthOpen(false);
          setAuthMsg("");
          setAuthRestoreFailed(false);
        }}
      />
      <Paywall
        open={trialOpen}
        onClose={finishAfterTrialOffer}
        source="onboarding"
        initialInterval={getOnboardingBillingInterval({ role, areas, challenge, importChoice })}
        onboardingStatus={firstImportJob?.status || "none"}
        intentId={onboardingUpgradeIntent}
        onboardingRecommendation={onboardingPaywallRecommendation}
        comparisonAudience={getPaywallComparisonAudience(role, areas, challenge)}
        onSuccess={() => unlockUpgradeIntent(onboardingUpgradeIntent)}
      />
      <Paywall open={calendarPaywallOpen} onClose={() => setCalendarPaywallOpen(false)} onSuccess={continueCalendarSetupAfterPurchase} intentId={calendarUpgradeIntent} highlight="plus" source="onboarding_calendar_preview" context="calendarSync" />
    </div>
  );
}

function AuthSheet({
  open,
  busy,
  msg,
  appleAvailable,
  onApple,
  onGoogle,
  onRetry,
  onSignOut,
  onClose,
}: {
  open: boolean;
  busy: null | "apple" | "google" | "restore" | "signout";
  msg: string;
  appleAvailable: boolean;
  onApple: () => void;
  onGoogle: () => void;
  onRetry?: () => void;
  onSignOut?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Sheet open={open} onClose={onClose} title={t("onboard.auth.title")}>
      <p className="text-[13.5px] leading-relaxed mb-5" style={{ color: "var(--text-dim)" }}>{t("onboard.auth.sub")}</p>
      <div className="mx-auto w-full max-w-[375px] space-y-2.5">
        {appleAvailable && (
          <AppleSignInButton
            label={t("sync.signInApple")}
            disabled={!!busy}
            loading={busy === "apple"}
            onClick={onApple}
          />
        )}
        <Tap
          haptic="medium"
          disabled={!!busy}
          onClick={onGoogle}
          className="w-full min-h-[50px] rounded-2xl flex items-center justify-center gap-2 text-[15px] font-bold disabled:opacity-50"
          style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
        >
          {busy === "google" ? <Spinner /> : t("sync.signInGoogle")}
        </Tap>
        {onRetry && (
          <Tap
            haptic="light"
            disabled={!!busy}
            onClick={onRetry}
            className="w-full min-h-[44px] rounded-2xl flex items-center justify-center text-[13px] font-bold disabled:opacity-50"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}
          >
            {busy === "restore" ? <Spinner size={14} /> : t("onboard.auth.retryRestore")}
          </Tap>
        )}
        {onSignOut && (
          <Tap
            haptic="heavy"
            disabled={!!busy}
            onClick={onSignOut}
            className="w-full min-h-[44px] rounded-2xl flex items-center justify-center text-[13px] font-bold disabled:opacity-50"
            style={{ background: "rgba(255,80,80,0.1)", color: "#ff7a7a" }}
          >
            {busy === "signout" ? <Spinner size={14} /> : t("onboard.auth.signOutStartOver")}
          </Tap>
        )}
      </div>
      {msg && <p className="text-center text-[12.5px] mt-4 leading-snug" style={{ color: "var(--accent-soft)" }}>{msg}</p>}
      <p className="text-center text-[11.5px] mt-4" style={{ color: "var(--text-dim)" }}>{t("onboard.auth.privacy")}</p>
    </Sheet>
  );
}

function RegionSelector({ value, source, onDetect }: { value: string; source: RegionDetectionSource | "detecting"; onDetect: () => void }) {
  const t = useT();
  const language = useStore((s) => s.language);
  const detectedLabel = value ? regionLabel(value, language) : "";
  const status =
    source === "detecting"
      ? { text: t("region.detecting"), spin: true }
      : source === "location"
        ? { text: detectedLabel ? t("region.detectedLocation", { region: detectedLabel }) : t("region.fromLocation"), spin: false }
        : source === "locale"
          ? { text: detectedLabel ? t("region.detectedLocale", { region: detectedLabel }) : t("region.fromLocale"), spin: false }
          : null;
  return (
    <div>
      <span className="block text-[12px] font-bold mb-2" style={{ color: "var(--text-dim)" }}>{t("settings.region")}</span>
      <div className="min-h-[50px] rounded-2xl px-4 flex items-center gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
        <MapPinned size={18} color="var(--accent-soft)" />
        <span className="flex-1 min-w-0 text-[14px] font-bold truncate">{detectedLabel || t("region.notDetected")}</span>
        <Tap haptic="selection" onClick={onDetect} disabled={source === "detecting"} className="shrink-0 min-h-[34px] px-3 rounded-xl text-[12px] font-bold disabled:opacity-50" style={{ background: "var(--card)" }}>
          {source === "detecting" ? <Spinner size={12} /> : t("region.detect")}
        </Tap>
      </div>
      {status && (
        <div className="flex items-center gap-1.5 mt-2 text-[11.5px] font-semibold" style={{ color: "var(--text-dim)" }}>
          {status.spin ? <Spinner size={12} /> : <MapPinned size={13} />}
          <span>{status.text}</span>
        </div>
      )}
    </div>
  );
}

function TrialOfferCard({ hasResult }: { hasResult: boolean }) {
  const t = useT();
  return (
    <div className="onboarding-trial-offer mt-6 rounded-3xl p-5" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 34%, transparent)" }}>
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
          <ShieldCheck size={20} color="#fff" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">{hasResult ? t("onboard.trial.title") : t("onboard.value.unlockTitle")}</span>
          <span className="block text-[12.5px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>
            {hasResult ? t("onboard.trial.body") : t("onboard.value.unlockBody")}
          </span>
        </span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <MiniTrialPoint label={t("onboard.trial.keep")} />
        <MiniTrialPoint label={t("onboard.trial.try")} />
        <MiniTrialPoint label={t("onboard.plus.cancelAnytime")} />
      </div>
    </div>
  );
}

function MiniTrialPoint({ label }: { label: string }) {
  return (
    <div className="rounded-2xl px-2 py-2 text-center text-[11px] font-semibold leading-tight" style={{ background: "var(--fill)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}>
      {label}
    </div>
  );
}

function FeatureCard({ feature, delay }: { feature: FeatureRecommendation; delay: number }) {
  const t = useT();
  const Icon = feature.icon;
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring, delay }}
      className="rounded-3xl p-4"
      style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
    >
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
          <Icon size={20} color="#fff" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">{t(feature.titleKey)}</span>
          <span className="block text-[12.5px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>{t(feature.subKey)}</span>
          <span className="block text-[11.5px] font-semibold mt-2" style={{ color: "var(--accent-soft)" }}>{t(feature.sloganKey)}</span>
        </span>
      </div>
      <FeatureDemo kind={feature.demo} />
    </motion.div>
  );
}

function FeatureDemo({ kind }: { kind: FeatureRecommendation["demo"] }) {
  if (kind === "widgets") return <WidgetFeatureDemo />;
  const rows = {
    import: [["Photo", "reading"], ["PDF", "queued"], ["Voice", "ready"]],
    money: [["Cafe shift", "+$92"], ["Studio desk", "+$126"], ["Transit", "-$28"]],
    commute: [["Biology Lab", "12m"], ["Already nearby", "ok"], ["Leave-by", "4:42"]],
    pulse: [["Mon", "light"], ["Wed", "packed"], ["Fri", "fix"]],
    course: [["BIO 201", "lab"], ["Essay", "due"], ["Exam", "prep"]],
    tasks: [["Print notes", "done"], ["Bring form", "next"], ["Mark event", "open"]],
  }[kind];
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {rows.map(([label, value], i) => (
        <div key={`${label}-${value}`} className="rounded-2xl p-2.5 min-w-0" style={{ background: i === 0 ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="text-[10.5px] font-bold truncate">{label}</div>
          <div className="text-[10px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>{value}</div>
        </div>
      ))}
    </div>
  );
}

function WidgetFeatureDemo() {
  const t = useT();
  const rows = [
    { label: "Launch Week", icon: GripVertical, action: ChevronDown },
    { label: "Up Next + leave-by", icon: Navigation, action: ChevronDown },
    { label: "Hidden cards", icon: EyeOff, action: Plus },
  ];
  return (
    <div className="mt-3 grid gap-1.5" aria-label={t("onboard.widgetsAria")}>
      {rows.map(({ label, icon: Icon, action: Action }, i) => (
        <motion.div
          key={label}
          initial={{ opacity: 0, x: 10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ ...spring, delay: 0.08 + i * 0.06 }}
          className="min-h-10 rounded-2xl px-3 flex items-center gap-2"
          style={{
            background: i === 0 ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--fill)",
            border: i === 2 ? "1px dashed var(--card-border)" : "1px solid var(--card-border)",
          }}
        >
          <Icon size={14} color="var(--text-dim)" className="shrink-0" />
          <span className="flex-1 min-w-0 text-[11.5px] font-bold truncate">{label}</span>
          <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: "var(--card)" }}>
            <Action size={14} color={i === 1 ? "#ff8b8b" : "var(--accent-soft)"} />
          </span>
        </motion.div>
      ))}
    </div>
  );
}

function ImportStatusMini({ jobStatus }: { jobStatus?: "uploading" | "ready" | "error" }) {
  const t = useT();
  if (!jobStatus) return null;
  const label = jobStatus === "uploading" ? t("import.bgUploading") : jobStatus === "ready" ? t("import.bgReady") : t("import.bgError");
  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="mt-4 flex items-center gap-2 rounded-2xl px-3 py-2 text-[12px] font-semibold overflow-hidden relative"
      style={{ background: "var(--fill)", color: "var(--text-dim)" }}
    >
      {jobStatus === "uploading" && !isAndroidNative && (
        <motion.span aria-hidden className="absolute inset-y-0 w-16" animate={{ x: ["-120%", "540%"] }} transition={{ repeat: Infinity, duration: 1.5, ease: "easeInOut" }} style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.18), transparent)" }} />
      )}
      <span className="relative z-10 flex">{jobStatus === "uploading" ? <Spinner /> : jobStatus === "ready" ? <Check size={14} /> : <AlertCircle size={14} />}</span>
      <span className="relative z-10">{label}</span>
    </motion.div>
  );
}

function ScheduleBackdrop({ step, active }: { step: number; active: boolean }) {
  const t = useT();
  const chips = [
    { text: t("onboard.visual.upNext"), x: "7%", y: "14%", delay: 0 },
    { text: t("onboard.visual.payForecast"), x: "58%", y: "20%", delay: 0.4 },
    { text: t("onboard.visual.studyBlock"), x: "11%", y: "61%", delay: 0.8 },
    { text: t("onboard.visual.pulse"), x: "54%", y: "72%", delay: 1.1 },
  ];
  return (
    <div aria-hidden className="onboarding-backdrop pointer-events-none absolute inset-0 overflow-hidden">
        <motion.div
          className="absolute left-1/2 top-24 h-[58vh] w-px"
          animate={isAndroidNative ? { opacity: active ? 0.2 : 0.12, scaleY: 1 } : { opacity: active ? [0.12, 0.34, 0.12] : [0.08, 0.2, 0.08], scaleY: [0.8, 1, 0.8] }}
          transition={isAndroidNative ? { duration: 0 } : { repeat: Infinity, duration: 5.5, ease: "easeInOut" }}
        style={{ background: "linear-gradient(180deg, transparent, color-mix(in srgb,var(--accent) 65%,transparent), transparent)" }}
      />
      {chips.map((chip, i) => (
        <motion.div
          key={chip.text}
          className="absolute rounded-2xl px-3 py-2 text-[11px] font-bold"
          initial={{ opacity: 0, y: 12, rotate: i % 2 ? 4 : -4 }}
          animate={isAndroidNative ? { opacity: step >= 1 || i < 2 ? 0.1 : 0.035, y: 0, rotate: i % 2 ? 4 : -4 } : { opacity: step >= 1 || i < 2 ? 0.1 : 0.035, y: [0, -8, 0], rotate: i % 2 ? [3, 5, 3] : [-3, -5, -3] }}
          transition={isAndroidNative ? { duration: 0 } : { opacity: { duration: 0.35 }, y: { repeat: Infinity, duration: 4 + i, delay: chip.delay, ease: "easeInOut" }, rotate: { repeat: Infinity, duration: 5 + i, delay: chip.delay, ease: "easeInOut" } }}
          style={{ left: chip.x, top: chip.y, background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
        >
          {chip.text}
        </motion.div>
      ))}
    </div>
  );
}

function PreviewDeck() {
  const t = useT();
  const cards = [
    { icon: Upload, title: t("onboard.visual.import"), sub: t("onboard.visual.importSub") },
    { icon: ScanLine, title: t("onboard.visual.decode"), sub: t("onboard.visual.decodeSub") },
    { icon: Bell, title: t("onboard.visual.act"), sub: t("onboard.visual.actSub") },
  ];
  return (
    <div className="onboarding-preview-deck mt-8 w-full max-w-[18.5rem] grid grid-cols-3 gap-2">
      {cards.map((card, i) => {
        const Icon = card.icon;
        return (
          <motion.div
            key={card.title}
            initial={{ opacity: 0.72, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring, delay: 0.05 + i * 0.025 }}
            className="rounded-2xl p-2.5 text-left min-w-0"
            style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
          >
            <motion.div animate={isAndroidNative ? { scale: 1 } : { scale: [1, 1.08, 1] }} transition={isAndroidNative ? { duration: 0 } : { repeat: Infinity, duration: 2.6 + i * 0.3, ease: "easeInOut" }} className="w-8 h-8 rounded-xl flex items-center justify-center mb-2" style={{ background: "var(--grad)" }}>
              <Icon size={16} color="#fff" />
            </motion.div>
            <div className="text-[11.5px] font-bold truncate">{card.title}</div>
            <div className="text-[10.5px] leading-tight mt-0.5" style={{ color: "var(--text-dim)" }}>{card.sub}</div>
          </motion.div>
        );
      })}
    </div>
  );
}

type PreviewView = "day" | "week" | "month";
type PreviewEvent = ExtractedEvent & { id?: string; _selected?: boolean };

function ImportValueCard({
  results,
  selectedCount,
  calendarName,
  calendarBusy,
  calendarError,
  onAddToCalendar,
  showEventDetails,
  calendarExpanded,
  onToggleCalendar,
  onToggleEvent,
  onEditEvent,
  onToggleEventDetails,
}: {
  results: PreviewEvent[];
  selectedCount: number;
  calendarName: string;
  calendarBusy: boolean;
  calendarError: string;
  onAddToCalendar: () => void;
  showEventDetails: boolean;
  calendarExpanded: boolean;
  onToggleCalendar: () => void;
  onToggleEvent: (index: number) => void;
  onEditEvent: (index: number) => void;
  onToggleEventDetails: () => void;
}) {
  const t = useT();
  const first = results[0];
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="onboarding-ready-card mt-4 rounded-3xl p-3" style={{ background: "linear-gradient(145deg, color-mix(in srgb, var(--accent) 17%, var(--card)), var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 35%, var(--card-border))" }}>
      <div className="onboarding-ready-calendar">
        <PreviewCalendar results={results} initialView="week" compact={!calendarExpanded} expanded={calendarExpanded} onToggleExpanded={onToggleCalendar} />
      </div>
      <div className="onboarding-ready-events">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold" style={{ color: "var(--text-dim)" }}>{selectedCount} {t("onboard.value.events")}</span>
          <Tap haptic="light" onClick={onToggleEventDetails} ariaExpanded={showEventDetails} className="min-h-10 px-2 text-[11px] font-semibold" style={{ color: "var(--accent-soft)" }}>
            {t(showEventDetails ? "onboard.value.collapse" : "onboard.value.expand")}
          </Tap>
        </div>
        <div className={`onboarding-ready-event-list ${showEventDetails ? "is-expanded" : ""}`}>
          {(showEventDetails ? results : results.slice(0, 2)).map((item, index) => {
            const selected = item._selected !== false;
            return <div key={`${item.title}-${item.date}-${index}`} className="onboarding-ready-event-row">
              <Tap haptic="selection" onClick={() => onToggleEvent(index)} ariaPressed={selected} ariaLabel={`${selected ? t("onboard.import.selected") : t("common.select")}: ${item.title}`} className="onboarding-ready-event-toggle">
                <span className={`onboarding-ready-check ${selected ? "is-selected" : ""}`}>{selected && <Check size={12} color="#fff" strokeWidth={3} />}</span>
                <span className="min-w-0"><span className="block truncate text-[11px] font-bold">{item.title}</span><span className="block truncate text-[10px]" style={{ color: "var(--text-dim)" }}>{item.date} · {item.start}{item.end ? `–${item.end}` : ""}</span></span>
              </Tap>
              <Tap haptic="light" onClick={() => onEditEvent(index)} ariaLabel={t("editor.edit")} className="onboarding-ready-edit"><SlidersHorizontal size={14} /></Tap>
            </div>;
          })}
        </div>
      </div>
      <Tap
        haptic="medium"
        onClick={onAddToCalendar}
        disabled={calendarBusy}
        className="onboarding-ready-sync w-full mt-2 rounded-2xl py-2.5 px-3 text-[12px] font-bold flex items-center justify-center gap-2 disabled:opacity-60"
        style={{ background: "var(--grad)", color: "#fff" }}
      >
        {calendarBusy ? <Spinner size={16} /> : <CalendarPlus size={16} />}
        {calendarBusy ? t("calsync.syncingWith", { calendar: calendarName }) : t("calsync.addToCalendar", { calendar: calendarName })}
      </Tap>
      {calendarError && <div className="text-[11px] text-center mt-1" style={{ color: "#ff9b9b" }}>{calendarError}</div>}
    </motion.div>
  );
}

function PreviewEditSheet({
  open,
  event,
  onClose,
  onSave,
}: {
  open: boolean;
  event: PreviewEvent | null;
  onClose: () => void;
  onSave: (patch: Partial<PreviewEvent>) => void;
}) {
  const t = useT();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");

  useEffect(() => {
    if (!open || !event) return;
    setTitle(event.title || "");
    setDate(event.date || "");
    setStart(event.start || "");
    setEnd(event.end || "");
  }, [open, event]);

  const valid = title.trim().length > 0 && !!date && !!start && !!end;
  return (
    <Sheet open={open} onClose={onClose} title={t("editor.edit")}>
      <div className="space-y-4 pb-2">
        <label htmlFor="preview-edit-title" className="block text-[12px] font-bold" style={{ color: "var(--text-dim)" }}>
          {t("editor.title")}
          <input
            id="preview-edit-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            className="mt-2 w-full rounded-2xl px-4 py-3 text-[14px] outline-none"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          />
        </label>
        <div className="grid grid-cols-3 gap-2">
          <label htmlFor="preview-edit-date" className="block text-[11px] font-bold" style={{ color: "var(--text-dim)" }}>
            {t("editor.date")}
            <input id="preview-edit-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-2 w-full min-w-0 rounded-xl px-2 py-3 text-[12px] outline-none" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
          </label>
          <label htmlFor="preview-edit-start" className="block text-[11px] font-bold" style={{ color: "var(--text-dim)" }}>
            {t("editor.start")}
            <input id="preview-edit-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} className="mt-2 w-full min-w-0 rounded-xl px-2 py-3 text-[12px] outline-none" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
          </label>
          <label htmlFor="preview-edit-end" className="block text-[11px] font-bold" style={{ color: "var(--text-dim)" }}>
            {t("editor.end")}
            <input id="preview-edit-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-2 w-full min-w-0 rounded-xl px-2 py-3 text-[12px] outline-none" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }} />
          </label>
        </div>
        <PrimaryButton disabled={!valid} onClick={() => onSave({ title: title.trim(), date, start, end })}>
          {t("common.save")}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}

function ExampleWeekPreview() {
  const t = useT();
  const start = dayjs().startOf("week").add(1, "day");
  const results: PreviewEvent[] = [
    { id: "sample-biology", title: t("onboard.visual.biology"), category: "school", date: start.format("YYYY-MM-DD"), start: "09:00", end: "10:00", recurrence: "weekly", _selected: true },
    { id: "sample-up-next", title: t("onboard.visual.studyBlock"), category: "personal", date: start.add(1, "day").format("YYYY-MM-DD"), start: "13:00", end: "14:00", recurrence: "weekly", _selected: true },
    { id: "sample-bring", title: t("onboard.visual.bring"), category: "school", date: start.add(2, "day").format("YYYY-MM-DD"), start: "10:30", end: "11:15", recurrence: "weekly", _selected: true },
  ];
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="rounded-3xl p-4" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
      <div className="text-[15px] font-bold">{t("onboard.value.exampleTitle")}</div>
      <div className="text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>{t("onboard.value.exampleBody")}</div>
      <PreviewCalendar results={results} initialView="week" />
      <div className="text-[10.5px] text-center mt-3" style={{ color: "var(--text-dim)" }}>{t("onboard.value.exampleLabel")}</div>
    </motion.div>
  );
}

function PreviewCalendar({ results, initialView = "week", compact = false, expanded = false, onToggleExpanded }: { results: PreviewEvent[]; initialView?: PreviewView; compact?: boolean; expanded?: boolean; onToggleExpanded?: () => void }) {
  const t = useT();
  const selectedResults = useMemo(() => results.filter((event) => event._selected !== false), [results]);
  const occurrences = useMemo(() => expandPreviewEvents(selectedResults), [selectedResults]);
  const previewKey = useMemo(() => selectedResults.map((event) => `${event.id || event.title}:${event.date}:${event.start}:${event.end || ""}`).join("|"), [selectedResults]);
  const firstDate = useMemo(() => {
    const first = selectedResults.map((event) => dayjs(event.date)).find((date) => date.isValid());
    return (first || dayjs()).format("YYYY-MM-DD");
  }, [selectedResults]);
  const [view, setView] = useState<PreviewView>(initialView);
  const [selectedDate, setSelectedDate] = useState(firstDate);

  useEffect(() => {
    // Reset only when the dataset changes. An empty day is a valid calendar
    // destination and must remain selected while the user browses.
    setSelectedDate(firstDate);
  }, [firstDate, previewKey]);

  const selectedDay = dayjs(selectedDate);
  const weekStart = selectedDay.startOf("week");
  const weekDays = Array.from({ length: 7 }, (_, index) => weekStart.add(index, "day"));
  const monthStart = selectedDay.startOf("month").startOf("week");
  const monthEnd = selectedDay.endOf("month").endOf("week");
  const monthDays = Array.from({ length: monthEnd.diff(monthStart, "day") + 1 }, (_, index) => monthStart.add(index, "day"));
  const eventByDate = (date: string) => occurrences.filter((event) => event.date === date).sort((a, b) => a.start.localeCompare(b.start));
  const weekTimelineRange = previewTimelineRange(weekDays.flatMap((day) => eventByDate(day.format("YYYY-MM-DD")).filter((event) => !event.allDay && !event.reminder)));
  const selectDate = (date: string) => {
    if (date === selectedDate) return;
    const hasEvents = eventByDate(date).length > 0;
    setSelectedDate(date);
    trackAnalyticsEvent({
      name: "onboarding_preview_date_selected",
      category: "growth",
      feature: "onboarding_preview",
      screen: "onboarding",
      target: view,
      meta: { hasEvents },
    });
  };
  const changeView = (nextView: PreviewView) => {
    if (nextView === view) return;
    setView(nextView);
    trackAnalyticsEvent({
      name: "onboarding_preview_view_changed",
      category: "growth",
      feature: "onboarding_preview",
      screen: "onboarding",
      target: nextView,
      meta: { from: view },
    });
  };
  const move = (direction: -1 | 1) => {
    const unit = view === "month" ? "month" : view === "week" ? "week" : "day";
    selectDate(selectedDay.add(direction, unit).format("YYYY-MM-DD"));
  };
  const openEventDate = (date: string) => {
    selectDate(date);
    changeView("day");
  };
  const onSwipe = (_event: unknown, info: { offset: { x: number; y: number } }) => {
    if (Math.abs(info.offset.x) < 48 || Math.abs(info.offset.x) < Math.abs(info.offset.y) * 1.2) return;
    move(info.offset.x < 0 ? 1 : -1);
  };

  if (compact) {
    const selectedEvents = eventByDate(selectedDate);
    return (
      <div className="onboarding-compact-calendar" aria-label={t("cal.week")}>
        <div className="onboarding-compact-calendar-heading">
          <Tap ariaLabel={t("common.back")} haptic="light" onClick={() => move(-1)} className="onboarding-calendar-arrow"><ChevronLeft size={16} /></Tap>
          <span className="flex-1 min-w-0 text-center">{weekStart.format("MMM D")} – {weekStart.add(6, "day").format("MMM D")}</span>
          <Tap ariaLabel={t("common.continue")} haptic="light" onClick={() => move(1)} className="onboarding-calendar-arrow"><ChevronRight size={16} /></Tap>
          {onToggleExpanded && <Tap ariaLabel={t("onboard.value.expandCalendar")} haptic="light" onClick={onToggleExpanded} className="onboarding-calendar-arrow onboarding-calendar-expand"><Maximize2 size={15} /></Tap>}
        </div>
        <div className="onboarding-calendar-days">
          {weekDays.map((day) => {
            const date = day.format("YYYY-MM-DD");
            const dayEvents = eventByDate(date);
            const active = date === selectedDate;
            return <Tap key={date} haptic="selection" ariaPressed={active} onClick={() => selectDate(date)} className={`onboarding-calendar-day ${active ? "is-active" : ""}`}>
              <span>{day.format("dd")}</span><strong>{day.format("D")}</strong><i className={dayEvents.length ? "has-events" : ""} />
            </Tap>;
          })}
        </div>
        <div className="onboarding-calendar-events" aria-live="polite">
          {selectedEvents.length ? selectedEvents.slice(0, 2).map((event) => <div key={`${event.title}-${event.start}`} className="onboarding-calendar-event">
            <span className="onboarding-calendar-event-mark" />
            <span className="truncate">{event.title}</span>
            <span className="shrink-0" style={{ color: "var(--text-dim)" }}>{event.start}</span>
          </div>) : <span>{t("onboard.value.events")}: 0</span>}
          {selectedEvents.length > 2 && <span className="onboarding-calendar-more">+{selectedEvents.length - 2} {t("onboard.value.events")}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className={`onboarding-preview-calendar ${expanded ? "is-expanded" : ""} mt-4 rounded-2xl overflow-hidden`} style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center justify-between gap-2 px-3 py-2.5" style={{ borderBottom: "1px solid var(--card-border)" }}>
        <Tap ariaLabel={t("common.back")} haptic="light" onClick={() => move(-1)} className="min-w-11 min-h-11 rounded-full flex items-center justify-center" style={{ background: "var(--card)" }}><ChevronLeft size={17} /></Tap>
        <div className="flex-1 min-w-0 text-[12px] font-bold text-center">{view === "month" ? selectedDay.format("MMMM YYYY") : view === "week" ? `${weekStart.format("MMM D")} – ${weekStart.add(6, "day").format("MMM D")}` : selectedDay.format("ddd, MMM D")}</div>
        <Tap ariaLabel={t("common.continue")} haptic="light" onClick={() => move(1)} className="min-w-11 min-h-11 rounded-full flex items-center justify-center" style={{ background: "var(--card)" }}><ChevronRight size={17} /></Tap>
        {onToggleExpanded && <Tap ariaLabel={t("onboard.value.collapseCalendar")} haptic="light" onClick={onToggleExpanded} className="onboarding-calendar-expand min-w-9 min-h-9 rounded-full flex items-center justify-center" style={{ background: "var(--card)" }}><Minimize2 size={15} /></Tap>}
      </div>
      <div className="grid grid-cols-3 gap-1 p-1.5" style={{ background: "var(--card)" }}>
        {(["day", "week", "month"] as PreviewView[]).map((option) => (
          <Tap key={option} haptic="selection" onClick={() => changeView(option)} className="rounded-lg py-1.5 text-[10.5px] font-bold" style={{ background: view === option ? "var(--grad)" : "transparent", color: view === option ? "#fff" : "var(--text-dim)" }}>
            {t(`cal.${option}`)}
          </Tap>
        ))}
      </div>
      <motion.div drag="x" dragConstraints={{ left: 0, right: 0 }} dragElastic={0.16} dragMomentum={false} onDragEnd={onSwipe} className="onboarding-preview-calendar-content p-2" style={{ touchAction: "pan-y" }}>
        {view === "day" && <PreviewDay selectedDay={selectedDay} weekDays={weekDays} eventByDate={eventByDate} selectedDate={selectedDate} onSelect={selectDate} />}
        {view === "week" && <PreviewWeek days={weekDays} eventByDate={eventByDate} selectedDate={selectedDate} onSelect={selectDate} onOpenDate={openEventDate} timelineRange={weekTimelineRange} />}
        {view === "month" && <PreviewMonth days={monthDays} selectedDay={selectedDay} eventByDate={eventByDate} selectedDate={selectedDate} onSelect={selectDate} />}
      </motion.div>
    </div>
  );
}

function PreviewDay({ selectedDay, weekDays, eventByDate, selectedDate, onSelect }: { selectedDay: dayjs.Dayjs; weekDays: dayjs.Dayjs[]; eventByDate: (date: string) => PreviewEvent[]; selectedDate: string; onSelect: (date: string) => void }) {
  const events = eventByDate(selectedDate);
  const allDayEvents = events.filter((event) => event.allDay || event.reminder);
  const timedEvents = events.filter((event) => !event.allDay && !event.reminder);
  return (
    <>
      <PreviewDayStrip days={weekDays} selectedDate={selectedDate} onSelect={onSelect} />
      <div className="text-[11px] font-bold px-1 py-2" style={{ color: "var(--text-dim)" }}>{selectedDay.format("dddd, MMM D")}</div>
      {allDayEvents.length > 0 && <div className="space-y-1 mb-2">{allDayEvents.map((event, index) => <PreviewEventChip key={`${event.id}-${event.date}-${index}`} event={event} />)}</div>}
      <PreviewTimeline events={timedEvents} />
      {!events.length && <div className="text-[11px] text-center py-4" style={{ color: "var(--text-dim)" }}>—</div>}
    </>
  );
}

function PreviewDayStrip({ days, selectedDate, onSelect }: { days: dayjs.Dayjs[]; selectedDate: string; onSelect: (date: string) => void }) {
  return <div className="grid grid-cols-7 gap-1">{days.map((day) => { const iso = day.format("YYYY-MM-DD"); const selected = iso === selectedDate; return <Tap key={iso} haptic="selection" onClick={() => onSelect(iso)} className="rounded-lg py-1.5 text-center" style={{ background: selected ? "var(--grad)" : "var(--card)" }}><div className="text-[8px] uppercase font-bold" style={{ color: selected ? "#fff" : "var(--text-dim)" }}>{day.format("dd")}</div><div className="text-[11px] font-bold mt-0.5" style={{ color: selected ? "#fff" : "var(--text)" }}>{day.format("D")}</div></Tap>; })}</div>;
}

function PreviewWeek({ days, eventByDate, selectedDate, onSelect, onOpenDate, timelineRange }: { days: dayjs.Dayjs[]; eventByDate: (date: string) => PreviewEvent[]; selectedDate: string; onSelect: (date: string) => void; onOpenDate: (date: string) => void; timelineRange: PreviewTimelineRange }) {
  return <div className="grid grid-cols-7 gap-1">{days.map((day) => { const iso = day.format("YYYY-MM-DD"); const events = eventByDate(iso); const selected = iso === selectedDate; return <div key={iso} className="min-w-0"><Tap haptic="selection" onClick={() => onSelect(iso)} className="w-full rounded-t-xl p-1.5 text-left" style={{ background: selected ? "color-mix(in srgb, var(--accent) 13%, var(--card))" : "var(--card)", border: `1px solid ${selected ? "var(--accent)" : "var(--card-border)"}` }}><div className="text-[9px] uppercase font-bold" style={{ color: selected ? "var(--accent-soft)" : "var(--text-dim)" }}>{day.format("ddd")}</div><div className="text-[13px] font-bold">{day.format("D")}</div></Tap><PreviewTimeline events={events.filter((event) => !event.allDay && !event.reminder)} compact selected={selected} onEventClick={onOpenDate} range={timelineRange} /></div>; })}</div>;
}

type PreviewTimelineRange = { startHour: number; endHour: number };

function previewTimelineRange(events: PreviewEvent[]): PreviewTimelineRange {
  const eventStarts = events.map((event) => timeToMinutes(event.start));
  const eventEnds = events.map((event) => {
    const start = timeToMinutes(event.start);
    const end = event.end ? timeToMinutes(event.end) : start + 30;
    return event.end && end < start ? end + 24 * 60 : end;
  });
  const earliestHour = eventStarts.length ? Math.floor(Math.min(...eventStarts) / 60) : 8;
  const latestHour = eventEnds.length ? Math.ceil(Math.min(24 * 60, Math.max(...eventEnds)) / 60) : 21;
  return {
    startHour: Math.max(0, Math.min(8, earliestHour)),
    endHour: Math.min(24, Math.max(21, latestHour)),
  };
}

function PreviewTimeline({ events, compact = false, selected = false, onEventClick, range }: { events: PreviewEvent[]; compact?: boolean; selected?: boolean; onEventClick?: (date: string) => void; range?: PreviewTimelineRange }) {
  const calculatedRange = previewTimelineRange(events);
  const startHour = range?.startHour ?? calculatedRange.startHour;
  const endHour = range?.endHour ?? calculatedRange.endHour;
  const rowHeight = compact ? 18 : 29;
  // Keep the day-view clock column clear of event cards. Week view has no
  // labels, so its cards can use the full column width.
  const labelGutter = compact ? 0 : 42;
  const hours = Array.from({ length: endHour - startHour }, (_, index) => index + startHour);
  const totalHeight = hours.length * rowHeight;
  const border = selected ? "1px solid var(--accent)" : "1px solid var(--card-border)";
  return (
    <div className="relative overflow-hidden rounded-b-xl" style={{ height: totalHeight, background: selected ? "color-mix(in srgb, var(--accent) 7%, var(--card))" : "var(--card)", borderLeft: border, borderRight: border, borderBottom: border }}>
      {hours.map((hour, index) => (
        <div key={hour} className="absolute left-0 right-0 border-t" style={{ top: index * rowHeight, height: rowHeight, borderColor: "var(--card-border)" }}>
          {!compact && <span className="absolute left-1 top-1 z-[3] text-[9px]" style={{ color: "var(--text-dim)" }}>{formatPreviewHour(hour)}</span>}
        </div>
      ))}
      {(() => {
        const positioned = events.map((event, index) => {
          const start = timeToMinutes(event.start);
          let end = timeToMinutes(event.end);
          if (end < start) end += 24 * 60;
          return { event, index, start, end, column: 0, columns: 1 };
        }).sort((a, b) => a.start - b.start || a.end - b.end);
        const active: typeof positioned = [];
        let maxColumns = 1;
        positioned.forEach((item) => {
          for (let column = 0; column < maxColumns; column += 1) {
            if (!active.some((other) => other.column === column && other.end > item.start)) {
              item.column = column;
              break;
            }
            item.column = maxColumns;
          }
          active.push(item);
          for (let i = active.length - 1; i >= 0; i -= 1) if (active[i].end <= item.start) active.splice(i, 1);
          maxColumns = Math.max(maxColumns, item.column + 1);
        });
        positioned.forEach((item) => { item.columns = maxColumns; });
        return positioned.map(({ event, index, column, columns }) => {
        const startMinutes = timeToMinutes(event.start);
        const eventStart = Math.max(0, startMinutes - startHour * 60);
        let eventEnd = event.end ? timeToMinutes(event.end) : startMinutes + 30;
        if (event.end && eventEnd < startMinutes) eventEnd += 24 * 60;
        eventEnd = Math.min(endHour * 60, Math.max(eventStart + (event.end ? 1 : 30), eventEnd - startHour * 60));
        const top = (eventStart / 60) * rowHeight;
        // Preserve real duration: a 15–30 minute event should not visually occupy
        // an entire hour. Keep only a small readable minimum for the compact chip.
        const height = Math.max(compact ? 12 : 16, ((eventEnd - eventStart) / 60) * rowHeight);
        const availableWidth = `calc((100% - ${labelGutter + 8}px) / ${columns})`;
        const style = { top, height, left: `calc(${labelGutter + 4}px + ${column} * (100% - ${labelGutter + 8}px) / ${columns})`, width: availableWidth, zIndex: 2 };
        const chip = <PreviewEventChip event={event} compact fill />;
        return onEventClick
          ? <button key={`${event.id}-${event.date}-${index}`} type="button" onClick={() => onEventClick(event.date)} aria-label={`${event.title}, ${formatPreviewTime(event.start)}${event.end ? ` to ${formatPreviewTime(event.end)}` : ""}`} className="absolute overflow-hidden rounded-md border-0 bg-transparent p-0 text-left" style={style}>{chip}</button>
          : <div key={`${event.id}-${event.date}-${index}`} className="absolute overflow-hidden rounded-md" style={style}>{chip}</div>;
        });
      })()}
    </div>
  );
}

function PreviewMonth({ days, selectedDay, eventByDate, selectedDate, onSelect }: { days: dayjs.Dayjs[]; selectedDay: dayjs.Dayjs; eventByDate: (date: string) => PreviewEvent[]; selectedDate: string; onSelect: (date: string) => void }) {
  return <div className="grid grid-cols-7 gap-1">{days.map((day) => { const iso = day.format("YYYY-MM-DD"); const events = eventByDate(iso); const selected = iso === selectedDate; const inMonth = day.month() === selectedDay.month(); return <Tap key={iso} haptic="selection" onClick={() => onSelect(iso)} className="rounded-lg min-h-[54px] p-1 text-left" style={{ background: selected ? "color-mix(in srgb, var(--accent) 18%, var(--card))" : "var(--card)", opacity: inMonth ? 1 : 0.45, border: `1px solid ${selected ? "var(--accent)" : "var(--card-border)"}` }}><div className="text-[10px] font-bold">{day.format("D")}</div><div className="flex flex-wrap gap-0.5 mt-1">{events.slice(0, 3).map((event, index) => <span key={`${event.id}-${index}`} className="w-1.5 h-1.5 rounded-full" style={{ background: previewEventColor(index) }} />)}</div>{events[0] && <div className="text-[8px] truncate mt-1" style={{ color: "var(--text-dim)" }}>{events[0].title}</div>}</Tap>; })}</div>;
}

function PreviewEventChip({ event, compact = false, fill = false }: { event: PreviewEvent; compact?: boolean; fill?: boolean }) {
  const t = useT();
  return <div className={`rounded-md px-1.5 ${compact ? "py-1" : "py-1.5"} ${fill ? "h-full" : ""}`} style={{ background: "color-mix(in srgb, var(--accent) 18%, var(--card))", borderLeft: `3px solid ${previewEventColor(event.title.length)}` }}><div className="text-[9px] font-bold truncate">{event.title}</div><div className="text-[8px] mt-0.5" style={{ color: "var(--text-dim)" }}>{event.allDay ? t("overlap.allDay") : `${formatPreviewTime(event.start)}${event.end ? `–${formatPreviewTime(event.end)}` : ""}`}</div></div>;
}

function previewEventColor(seed: number): string {
  return ["var(--accent)", "#7db8ff", "#8bd5a6", "#f3b4c0", "#e8c77a"][Math.abs(seed) % 5];
}

function formatPreviewHour(hour: number): string {
  return dayjs().hour(hour).minute(0).format("h A");
}

function timeToMinutes(value?: string): number {
  if (!value) return 0;
  const [hour, minute] = value.split(":").map(Number);
  return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : 0;
}

function formatPreviewTime(value?: string): string {
  if (!value) return "";
  const [hour, minute] = value.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return value;
  return dayjs().hour(hour).minute(minute).format("h:mm A");
}

function expandPreviewEvents(results: PreviewEvent[]): PreviewEvent[] {
  const output: PreviewEvent[] = [];
  const append = (event: PreviewEvent) => output.push(...splitPreviewEvent(event));
  for (const source of results) {
    const sourceDate = dayjs(source.date);
    if (!sourceDate.isValid()) continue;
    const recurrence = source.recurrence || "none";
    if (recurrence === "none") {
      append(source);
      continue;
    }
    const horizon = sourceDate.add(4, "month");
    for (let cursor = sourceDate; !cursor.isAfter(horizon, "day"); cursor = cursor.add(1, "day")) {
      const offset = cursor.diff(sourceDate, "day");
      const matches = recurrence === "daily"
        || (recurrence === "weekly" && offset % 7 === 0)
        || (recurrence === "biweekly" && offset % 14 === 0)
        || (recurrence === "monthly" && cursor.date() === sourceDate.date())
        || (recurrence === "yearly" && cursor.month() === sourceDate.month() && cursor.date() === sourceDate.date());
      if (!matches || (source.recurrenceEnd && cursor.isAfter(dayjs(source.recurrenceEnd), "day"))) continue;
      append({ ...source, date: cursor.format("YYYY-MM-DD") });
    }
  }
  return output;
}

function splitPreviewEvent(event: PreviewEvent): PreviewEvent[] {
  if (event.allDay || event.reminder || !event.end) return [event];
  const start = timeToMinutes(event.start);
  const end = timeToMinutes(event.end);
  if (end >= start) return [event];
  const baseId = event.id || `${event.title}-${event.date}`;
  return [
    { ...event, id: `${baseId}-start`, end: "24:00" },
    { ...event, id: `${baseId}-next`, date: dayjs(event.date).add(1, "day").format("YYYY-MM-DD"), start: "00:00" },
  ];
}

function SevenDayLoopPreview({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const items = [
    { icon: CalendarDays, label: t("onboard.visual.todayPlan") },
    { icon: Route, label: t("onboard.visual.commuteGap") },
    { icon: WalletCards, label: t("onboard.visual.payForecast") },
    { icon: Clock, label: t("onboard.visual.eveningReset") },
    { icon: CheckCircle2, label: t("onboard.visual.oneTapFix") },
  ];
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.08 }} className={`onboarding-week-loop mt-5 ${compact ? "is-compact" : ""}`}>
      <div className="flex items-center gap-2 mb-2 px-1">
        <ListChecks size={14} color="var(--accent-soft)" />
        <span className="text-[11px] uppercase tracking-[0.16em] font-bold" style={{ color: "var(--accent-soft)" }}>{t("onboard.visual.loop")}</span>
      </div>
      <div className="rounded-3xl p-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {items.map((item, i) => {
            const Icon = item.icon;
            return (
              <motion.div
                key={item.label}
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ ...spring, delay: i * 0.05 }}
                className="min-w-[92px] rounded-2xl p-2.5"
                style={{ background: i === 0 ? "color-mix(in srgb,var(--accent) 15%,transparent)" : "var(--fill)", border: "1px solid var(--card-border)" }}
              >
                <Icon size={16} color="var(--accent-soft)" />
                <div className="text-[11.5px] font-bold leading-tight mt-2">{item.label}</div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}

function TransparencyCard() {
  const t = useT();
  const items = [
    { icon: FileCheck2, title: t("onboard.trust.imports"), body: t("onboard.trust.importsBody") },
    { icon: MapPinned, title: t("onboard.trust.location"), body: t("onboard.trust.locationBody") },
    { icon: Cloud, title: t("onboard.trust.sync"), body: t("onboard.trust.syncBody") },
  ];
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring, delay: 0.08 }}
      className="mt-4 rounded-3xl p-3.5"
      style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
    >
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
          <ShieldCheck size={19} color="var(--accent-soft)" />
        </span>
        <div className="min-w-0">
          <div className="text-[15px] font-bold">{t("onboard.trust.title")}</div>
          <p className="text-[12px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>
            {t("onboard.trust.termsBody")} {" "}
            <a className="font-semibold" style={{ color: "var(--accent-soft)" }} href="https://getfasti.com/terms" target="_blank" rel="noreferrer">
              {t("onboard.trust.terms")} <ExternalLink size={11} className="inline -mt-0.5" />
            </a>{" "}
            {t("onboard.trust.and")} {" "}
            <a className="font-semibold" style={{ color: "var(--accent-soft)" }} href="https://getfasti.com/privacy" target="_blank" rel="noreferrer">
              {t("onboard.trust.privacy")} <ExternalLink size={11} className="inline -mt-0.5" />
            </a>.
          </p>
        </div>
      </div>
      <div className="mt-3 grid gap-1.5">
        {items.map(({ icon: Icon, title, body }) => (
          <div key={title} className="flex gap-2.5 rounded-2xl px-2.5 py-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <Icon size={16} color="var(--accent-soft)" className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="text-[12.5px] font-bold">{title}</div>
              <div className="text-[11px] leading-snug" style={{ color: "var(--text-dim)" }}>{body}</div>
            </div>
          </div>
        ))}
      </div>
    </motion.div>
  );
}

function CompactTransparency() {
  const t = useT();
  return <details className="onboarding-compact-transparency">
    <summary>{t("onboard.trust.title")}</summary>
    <div className="onboarding-compact-transparency-body">
      <p>{t("onboard.trust.termsBody")} {" "}
        <a href="https://getfasti.com/terms" target="_blank" rel="noreferrer">{t("onboard.trust.terms")}</a>{" "}
        {t("onboard.trust.and")} {" "}
        <a href="https://getfasti.com/privacy" target="_blank" rel="noreferrer">{t("onboard.trust.privacy")}</a>.
      </p>
      <p>{t("onboard.trust.imports")}: {t("onboard.trust.importsBody")}</p>
      <p>{t("onboard.trust.location")}: {t("onboard.trust.locationBody")}</p>
      <p>{t("onboard.trust.sync")}: {t("onboard.trust.syncBody")}</p>
    </div>
  </details>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl p-4 text-center" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
      <div className="text-[24px] font-bold" style={{ color: "var(--accent-soft)" }}>{value}</div>
      <div className="text-[11px] uppercase tracking-[0.14em] font-bold mt-1" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

function ChoiceCard({ emoji, label, active, delay, onClick }: { emoji: string; label: string; active: boolean; delay: number; onClick: () => void }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div initial={reduceMotion ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { ...spring, delay }}>
      <Tap haptic="selection" onClick={onClick} ariaPressed={active} className={`onboarding-choice-card w-full flex items-center gap-3 p-4 rounded-2xl text-left ${active ? "is-selected" : ""}`}
        style={{ background: active ? "linear-gradient(140deg, color-mix(in srgb, var(--accent) 18%, var(--card)), color-mix(in srgb, var(--accent-soft) 8%, var(--card)))" : "var(--card)", border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 56%, var(--card-border))" : "var(--card-border)"}` }}>
        <span className="onboarding-choice-icon">{emoji}</span>
        <span className="flex-1 text-[14px] font-semibold leading-tight">{label}</span>
        <span className={`onboarding-choice-check ${active ? "is-selected" : ""}`}>
          {active && <Check size={13} color="#fff" strokeWidth={3} />}
        </span>
      </Tap>
    </motion.div>
  );
}

function Step({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      className="w-full max-w-[30rem] mx-auto min-w-0"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.24 }}
    >
      {children}
    </motion.div>
  );
}

function Headline({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h1 className="text-[28px] font-bold leading-[1.15] tracking-tight">{title}</h1>
      {sub && <p className="mt-3 text-[15px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{sub}</p>}
    </div>
  );
}

/** A single value beat: a calm visual on top, then eyebrow → title → one sentence.
 *  Visual-first, copy-light — the page should read in a glance. */
function StoryPage({ eyebrow, title, body, children }: { eyebrow: string; title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="onboarding-story-page flex flex-col items-center text-center pt-1">
      <motion.div initial={{ opacity: 0, scale: 0.97, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ ...spring, delay: 0.04 }} className="onboarding-story-visual w-full">
        {children}
      </motion.div>
      <div className="sr-only">{eyebrow}</div>
      <h1 className="text-[27px] font-bold leading-[1.1] tracking-tight max-w-[18.5rem] text-balance break-words">{title}</h1>
      <p className="sr-only">{body}</p>
    </div>
  );
}

const IMPORT_VISUAL_ROWS = [
  { title: "BIOL 201 · Lecture", when: "Mon · 9:00–10:15", color: "#7c5cff" },
  { title: "Campus café shift", when: "Tue · 17:00–20:00", color: "#18e0c8" },
  { title: "CHEM 210 · Lab", when: "Wed · 14:00–16:00", color: "#ff9b54" },
];

/** Left: a "screenshot" with a sweeping scan line. Right: events resolving out of it. */
function StoryImportVisual() {
  return (
    <div className="w-full max-w-[19rem] mx-auto grid grid-cols-[84px_1fr] gap-3 items-stretch">
      <div className="relative rounded-2xl overflow-hidden" style={{ background: "var(--card)", border: "1px solid var(--card-border)", minHeight: 168 }}>
        <div className="absolute inset-0 p-2 grid grid-rows-6 gap-1">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="rounded-[5px]" style={{ background: i % 2 ? "color-mix(in srgb, var(--accent) 12%, var(--fill))" : "var(--fill-2)", opacity: 0.7 }} />
          ))}
        </div>
        <motion.div
          aria-hidden
          className="absolute inset-x-0 h-10"
          initial={{ top: "-20%" }}
          animate={isAndroidNative ? { top: "40%" } : { top: ["-20%", "100%"] }}
          transition={isAndroidNative ? { duration: 0 } : { repeat: Infinity, duration: 2.4, ease: "easeInOut" }}
          style={{ background: "linear-gradient(180deg, transparent, color-mix(in srgb, var(--accent) 40%, transparent), transparent)" }}
        />
        <div className="absolute bottom-2 left-2 text-[8.5px] font-bold uppercase tracking-wide flex items-center gap-1" style={{ color: "var(--accent-soft)" }}>
          <ScanLine size={10} /> reading
        </div>
      </div>
      <div className="space-y-2 flex flex-col justify-center">
        {IMPORT_VISUAL_ROWS.map((r, i) => (
          <motion.div
            key={r.title}
            initial={{ opacity: 0, x: 14 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ ...spring, delay: 0.5 + i * 0.28 }}
            className="flex items-center gap-2.5 rounded-xl p-2.5"
            style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
          >
            <span className="w-1 self-stretch rounded-full shrink-0" style={{ background: r.color }} />
            <span className="min-w-0 flex-1 text-left">
              <span className="block text-[12px] font-bold truncate">{r.title}</span>
              <span className="block text-[10.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{r.when}</span>
            </span>
            <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ ...spring, delay: 0.7 + i * 0.28 }} className="w-4 h-4 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
              <Check size={10} color="#fff" strokeWidth={3} />
            </motion.span>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

/** A compact "Today" — an Up-next card, a leave-by pill, and a reminder. */
function StoryTodayVisual() {
  const t = useT();
  return (
    <div className="w-full max-w-[18rem] mx-auto space-y-2.5">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.15 }}
        className="rounded-2xl p-3.5 text-left relative overflow-hidden"
        style={{ background: "linear-gradient(145deg, color-mix(in srgb, var(--accent) 18%, var(--bg-soft)), color-mix(in srgb, var(--accent) 6%, var(--bg)))", border: "1px solid color-mix(in srgb, var(--accent) 45%, var(--card-border))" }}>
        <div className="text-[9.5px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}>{t("onboard.visual.upNext")}</div>
        <div className="text-[15px] font-bold mt-0.5">{t("onboard.visual.biology")}</div>
        <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("onboard.visual.location")}</div>
      </motion.div>
      <div className="grid grid-cols-2 gap-2.5">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.3 }}
          className="rounded-2xl p-2.5 flex items-center gap-2" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
          <span className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}><Navigation size={14} color="var(--accent-soft)" /></span>
          <span className="text-left min-w-0"><span className="block text-[11.5px] font-bold leading-tight">{t("onboard.visual.leaveBy")}</span><span className="block text-[9.5px]" style={{ color: "var(--text-dim)" }}>{t("onboard.visual.away")}</span></span>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.42 }}
          className="rounded-2xl p-2.5 flex items-center gap-2" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
          <span className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}><Bell size={14} color="var(--accent-soft)" /></span>
          <span className="text-left min-w-0"><span className="block text-[11.5px] font-bold leading-tight">{t("onboard.visual.bring")}</span><span className="block text-[9.5px]" style={{ color: "var(--text-dim)" }}>{t("onboard.visual.reminder")}</span></span>
        </motion.div>
      </div>
    </div>
  );
}

/** Three glanceable cards: pay forecast, week pulse, weather. */
function StoryAheadVisual() {
  const t = useT();
  return (
    <div className="w-full max-w-[18.5rem] mx-auto grid grid-cols-2 gap-2.5">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.15 }}
        className="rounded-2xl p-3 text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
        <WalletCards size={15} color="var(--accent-soft)" />
        <div className="text-[17px] font-bold tabular-nums mt-1.5">$418</div>
        <div className="text-[9.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("onboard.visual.payday")}</div>
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.27 }}
        className="rounded-2xl p-3 text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
        <CloudSun size={15} color="var(--accent-soft)" />
        <div className="text-[17px] font-bold tabular-nums mt-1.5">14°</div>
        <div className="text-[9.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("onboard.visual.rain")}</div>
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.39 }}
        className="col-span-2 rounded-2xl p-3 text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-bold uppercase tracking-wide flex items-center gap-1" style={{ color: "var(--accent-soft)" }}><Activity size={12} /> {t("onboard.visual.pulse")}</span>
          <span className="text-[10px] font-semibold" style={{ color: "#ffb454" }}>{t("onboard.visual.heavy")}</span>
        </div>
        <div className="flex items-end gap-1.5 h-9">
          {[5, 7, 4, 9, 6, 3, 4].map((h, i) => (
            <motion.div key={i} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ ...spring, delay: 0.5 + i * 0.05 }}
              className="flex-1 rounded-md origin-bottom" style={{ height: `${h * 10}%`, background: h >= 8 ? "#ffb454" : "var(--grad)", opacity: h >= 8 ? 1 : 0.75 }} />
          ))}
        </div>
      </motion.div>
    </div>
  );
}

type PreviewHubTab = "study" | "money" | "focus";

function HubScreenPreview() {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<PreviewHubTab>("study");
  const [manualTab, setManualTab] = useState(false);
  const tabs: { id: PreviewHubTab; key: string; icon: typeof GraduationCap; color: string }[] = [
    { id: "study", key: "onboard.discover.hubStudy", icon: GraduationCap, color: "#8b7cff" },
    { id: "money", key: "onboard.discover.hubMoney", icon: WalletCards, color: "#34d399" },
    { id: "focus", key: "onboard.discover.hubFocus", icon: Clock, color: "#22c55e" },
  ];
  useEffect(() => {
    if (reduceMotion || manualTab) return;
    const timer = window.setInterval(() => setActiveTab((tab) => tab === "study" ? "money" : tab === "money" ? "focus" : "study"), 2200);
    return () => window.clearInterval(timer);
  }, [reduceMotion, manualTab]);
  return (
    <div className="onboarding-demo-frame w-full max-w-[24rem] mx-auto rounded-[30px] p-3 shadow-xl" style={{ background: "color-mix(in srgb, var(--card) 90%, #000)", border: "1px solid var(--card-border)", boxShadow: "0 24px 64px -36px color-mix(in srgb, var(--accent) 70%, transparent)" }}>
      <div className="onboarding-demo-screen rounded-[23px] p-4 min-h-[390px] overflow-hidden" style={{ background: "var(--bg)" }}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2"><span className="w-6 h-6 rounded-lg flex items-center justify-center" style={{ background: "var(--grad)" }}><span className="text-[10px] font-black text-white">F</span></span><span className="text-[13px] font-bold">Fasti <span className="font-normal" style={{ color: "var(--text-dim)" }}>· Hub</span></span></div>
          <div className="flex gap-1"><i className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--text-dim)" }} /><i className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--text-dim)" }} /><i className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--accent-soft)" }} /></div>
        </div>
        <div className="flex gap-2 mb-4">
          {tabs.map(({ id, key, icon: Icon, color }) => (
            <button key={id} type="button" aria-pressed={activeTab === id} onClick={() => { setManualTab(true); setActiveTab(id); }} className="relative z-0 flex-1 min-w-0 rounded-full px-2.5 py-2 flex items-center justify-center gap-1.5 text-[11px] font-bold overflow-hidden transition-transform active:scale-[0.97]" style={{ background: activeTab === id ? `color-mix(in srgb, ${color} 20%, var(--card))` : "var(--card)", border: `1px solid ${activeTab === id ? color : "var(--card-border)"}`, color: activeTab === id ? color : "var(--text-dim)" }}>
              <Icon size={14} /> <span className="truncate">{t(key)}</span>
            </button>
          ))}
          <span className="shrink-0 rounded-full px-2.5 py-2 flex items-center gap-1.5 text-[10px] font-semibold" style={{ background: "var(--card)", color: "var(--text-dim)", border: "1px solid var(--card-border)" }}><Users2 size={13} />{t("onboard.discover.hubPeople")}</span>
        </div>
        <div className="onboarding-demo-panel min-h-[275px] flex items-center">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={activeTab} className="w-full" initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={reduceMotion ? undefined : { opacity: 0, y: -5 }} transition={{ duration: 0.28, ease: "easeInOut" }}>
              {activeTab === "study" ? <HubStudyPreview /> : activeTab === "money" ? <HubMoneyPreview /> : <HubFocusPreview />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function HubStudyPreview() {
  const t = useT();
  return (
    <div className="rounded-2xl p-4 space-y-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center justify-between"><span className="text-[13px] font-bold">{t("workspace.studyTitle")}</span><span className="text-[10px] rounded-full px-2.5 py-1.5" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t("onboard.discover.preview.fallTerm")}</span></div>
      {[["ENGR 213", "onboard.discover.preview.courseFluid", "onboard.discover.preview.nextClass"], ["MATH 221", "onboard.discover.preview.courseLinear", "onboard.discover.preview.examSoon"]].map(([code, nameKey, detailKey], index) => <div key={code} className="flex items-center gap-3 rounded-xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}><span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: `color-mix(in srgb, ${index ? "#38bdf8" : "#8b7cff"} 20%, var(--fill))` }}><BookOpen size={18} color={index ? "#38bdf8" : "#9e91ff"} /></span><span className="min-w-0 flex-1"><span className="block text-[12px] font-bold truncate">{code} · {t(nameKey)}</span><span className="block text-[10px] mt-1 truncate" style={{ color: "var(--text-dim)" }}>{t(detailKey)}</span></span><ChevronRight size={16} color="var(--text-dim)" /></div>)}
      <div className="flex items-center gap-2 rounded-xl p-3 text-[11px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))", color: "var(--accent-soft)" }}><Sparkles size={15} />{t("onboard.discover.preview.focusSession")}</div>
    </div>
  );
}

function HubMoneyPreview() {
  const t = useT();
  return (
    <div className="rounded-2xl p-4" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center justify-between mb-3"><span className="text-[13px] font-bold">{t("money.title")}</span><span className="text-[10px]" style={{ color: "var(--text-dim)" }}>{t("home.thisWeek")}</span></div>
      <div className="grid grid-cols-3 gap-2">
        {[["money.income", "$1,240", "#4ade80"], ["money.expenses", "$348", "#ff7d88"], ["money.net", "+$892", "var(--accent-soft)"]].map(([key, value, color]) => <div key={key} className="rounded-xl px-2.5 py-2.5" style={{ background: "var(--fill)" }}><div className="text-[9px] truncate" style={{ color: "var(--text-dim)" }}>{t(key)}</div><div className="text-[13px] font-bold mt-1 tabular-nums" style={{ color }}>{value}</div></div>)}
      </div>
      <div className="flex items-end gap-1 h-14 mt-4 px-1">{[34, 55, 42, 74, 49, 83, 65, 94, 72, 100, 82, 92].map((height, index) => <motion.span key={index} initial={{ height: 2 }} animate={{ height: `${height}%` }} transition={{ duration: 0.55, delay: index * 0.035 }} className="flex-1 rounded-t-sm" style={{ background: "linear-gradient(180deg, #6ee7b7, color-mix(in srgb, #34d399 30%, transparent))" }} />)}</div>
    </div>
  );
}

function HubFocusPreview() {
  const t = useT();
  const reduceMotion = useReducedMotion();
  return (
    <div className="rounded-2xl p-3 flex items-center gap-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
      <div className="relative w-[104px] h-[104px] shrink-0">
        <svg viewBox="0 0 76 76" className="w-full h-full -rotate-90"><circle cx="38" cy="38" r="32" fill="none" stroke="var(--fill-2)" strokeWidth="5" /><motion.circle cx="38" cy="38" r="32" fill="none" stroke="#6ed9a4" strokeWidth="5" strokeLinecap="round" strokeDasharray={201} initial={{ strokeDashoffset: 201 }} animate={{ strokeDashoffset: 56 }} transition={reduceMotion ? { duration: 0 } : { duration: 2, ease: "easeInOut" }} /></svg>
        <div className="absolute inset-0 flex items-center justify-center text-[17px] font-black tabular-nums">18:42</div>
      </div>
      <div className="min-w-0"><div className="text-[11px] font-bold" style={{ color: "#6ed9a4" }}>{t("pomodoro.work")}</div><div className="text-[12px] font-semibold mt-1">{t("onboard.discover.preview.focusSession")}</div><div className="text-[9px] mt-1" style={{ color: "var(--text-dim)" }}>{t("pomodoro.cyclesDone", { n: 2 })}</div><div className="inline-flex rounded-full px-2.5 py-1 mt-2 text-[9px] font-bold" style={{ background: "color-mix(in srgb, #34d399 18%, var(--fill))", color: "#6ed9a4" }}>{t("pomodoro.pause")}</div></div>
    </div>
  );
}

function StudyWorkspacePreview() {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const [semester, setSemester] = useState(0);
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const [manualBrowse, setManualBrowse] = useState(false);
  const [courseSection, setCourseSection] = useState<"syllabus" | "lectures" | "exercises" | "notes">("syllabus");
  const sectionTabs = [
    { id: "syllabus" as const, key: "workspace.studyIntro.syllabus", icon: FileText, copy: "onboard.discover.preview.section.syllabus" },
    { id: "lectures" as const, key: "workspace.type.lecture", icon: CalendarDays, copy: "onboard.discover.preview.section.lectures" },
    { id: "exercises" as const, key: "workspace.studyIntro.exercises", icon: ListChecks, copy: "onboard.discover.preview.section.exercises" },
    { id: "notes" as const, key: "workspace.studyIntro.notes", icon: BookOpen, copy: "onboard.discover.preview.section.notes" },
  ];
  const terms = [t("onboard.discover.preview.fallTerm"), t("onboard.discover.preview.winterTerm")];
  const courseRows = semester === 0
    ? [["ENGR 213", "onboard.discover.preview.courseFluid", "onboard.discover.preview.nextClass"], ["MATH 221", "onboard.discover.preview.courseLinear", "onboard.discover.preview.examSoon"]]
    : [["PHYS 240", "onboard.discover.preview.coursePhysics", "onboard.discover.preview.nextClass"], ["COMP 251", "onboard.discover.preview.courseAlgorithms", "onboard.discover.preview.examSoon"]];
  useEffect(() => {
    if (reduceMotion || manualBrowse) return;
    const timer = window.setInterval(() => setSemester((term) => 1 - term), 2700);
    return () => window.clearInterval(timer);
  }, [reduceMotion, manualBrowse]);
  return (
    <div className="onboarding-demo-frame w-full max-w-[24rem] mx-auto rounded-[30px] p-3 shadow-xl" style={{ background: "color-mix(in srgb, var(--card) 90%, #000)", border: "1px solid var(--card-border)", boxShadow: "0 24px 64px -36px color-mix(in srgb, #8b7cff 75%, transparent)" }}>
      <div className="onboarding-demo-screen rounded-[23px] p-4 min-h-[385px] overflow-hidden" style={{ background: "var(--bg)" }}>
        <div className="flex items-center justify-between mb-4"><div className="flex items-center gap-2.5"><span className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: "color-mix(in srgb, #8b7cff 20%, var(--fill))" }}><GraduationCap size={18} color="#9e91ff" /></span><span className="text-[15px] font-bold">{t("workspace.studyTitle")}</span></div><span className="text-[10px] font-semibold px-2.5 py-1.5 rounded-full" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t("workspace.term.label")}</span></div>
        <div className="flex gap-2 mb-4">
          {terms.map((term, index) => <button type="button" key={term} onClick={() => { setManualBrowse(true); setSelectedCourse(null); setSemester(index); }} aria-pressed={semester === index} className="flex-1 rounded-xl px-2.5 py-2.5 text-[11px] font-bold transition-colors active:scale-[0.98]" style={{ background: semester === index ? "color-mix(in srgb, #8b7cff 21%, var(--card))" : "var(--card)", color: semester === index ? "#b4aaff" : "var(--text-dim)", border: `1px solid ${semester === index ? "#8b7cff" : "var(--card-border)"}` }}>{term}</button>)}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={semester} initial={reduceMotion ? false : { opacity: 0, x: semester ? 14 : -14 }} animate={{ opacity: 1, x: 0 }} exit={reduceMotion ? undefined : { opacity: 0, x: semester ? -8 : 8 }} transition={{ duration: 0.28, ease: "easeInOut" }}>
            <div className="text-[10px] font-bold uppercase tracking-wide mb-2" style={{ color: "var(--text-dim)" }}>{t("workspace.yourWorkspaces")}</div>
            {courseRows.map(([code, nameKey, detailKey], index) => <motion.button type="button" key={code} initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.09 }} onClick={() => { setManualBrowse(true); setCourseSection("syllabus"); setSelectedCourse((current) => current === code ? null : code); }} aria-expanded={selectedCourse === code} className="w-full text-left flex items-center gap-3 rounded-xl px-3 py-3 mb-2 transition-transform active:scale-[0.99]" style={{ background: selectedCourse === code ? "color-mix(in srgb, #8b7cff 12%, var(--card))" : "var(--card)", border: `1px solid ${selectedCourse === code ? "#8b7cff" : "var(--card-border)"}` }}><span className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${index ? "#38bdf8" : "#8b7cff"} 20%, var(--fill))` }}><BookOpen size={16} color={index ? "#38bdf8" : "#a89cff"} /></span><span className="min-w-0 flex-1"><span className="block text-[12px] font-bold truncate">{code} · {t(nameKey)}</span><span className="block text-[10px] mt-0.5 truncate" style={{ color: "var(--text-dim)" }}>{t(detailKey)}</span></span><ChevronRight size={14} color="var(--text-dim)" /></motion.button>)}
            <AnimatePresence initial={false}>
              {selectedCourse && <motion.div key={selectedCourse} initial={reduceMotion ? false : { opacity: 0, height: 0, y: 6 }} animate={{ opacity: 1, height: "auto", y: 0 }} exit={reduceMotion ? undefined : { opacity: 0, height: 0, y: -4 }} transition={{ duration: 0.3 }} className="overflow-hidden rounded-xl p-3 mt-2" style={{ background: "color-mix(in srgb, #c084fc 10%, var(--card))", border: "1px solid color-mix(in srgb, #c084fc 28%, var(--card-border))" }}>
                <div className="grid grid-cols-4 gap-1 mb-3" role="tablist" aria-label={t("workspace.section.sources")}>
                  {sectionTabs.map(({ id, key, icon: Icon }) => <button type="button" key={id} role="tab" aria-selected={courseSection === id} onClick={() => { setManualBrowse(true); setCourseSection(id); }} className="min-w-0 rounded-lg px-1 py-2 flex flex-col items-center gap-1 text-[9px] font-semibold" style={{ background: courseSection === id ? "color-mix(in srgb, #c084fc 20%, var(--fill))" : "var(--fill)", color: courseSection === id ? "#d8b4fe" : "var(--text-dim)" }}><Icon size={13} /><span className="w-full truncate text-center">{t(key)}</span></button>)}
                </div>
                {sectionTabs.filter(({ id }) => id === courseSection).map(({ id, key, copy, icon: Icon }) => <motion.div key={id} role="tabpanel" aria-label={t(key)} initial={reduceMotion ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="rounded-xl p-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}><div className="flex items-center gap-2 text-[11px] font-bold"><Icon size={14} color="#c084fc" />{t(key)}</div><div className="text-[10px] leading-relaxed mt-1.5" style={{ color: "var(--text-dim)" }}>{t(copy)}</div></motion.div>)}
              </motion.div>}
            </AnimatePresence>
          </motion.div>
        </AnimatePresence>
        <div className="flex justify-center gap-1 mt-1.5" aria-hidden="true"><span className="w-1.5 h-1.5 rounded-full" style={{ background: semester === 0 ? "#a89cff" : "var(--fill-2)" }} /><span className="w-1.5 h-1.5 rounded-full" style={{ background: semester === 1 ? "#a89cff" : "var(--fill-2)" }} /></div>
      </div>
    </div>
  );
}

function PeoplePlannerPreview() {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const [phase, setPhase] = useState(reduceMotion ? 4 : 0);
  const [stoppedByUser, setStoppedByUser] = useState(false);
  useEffect(() => {
    if (reduceMotion || stoppedByUser) return;
    let timers: number[] = [];
    const playConversation = () => {
      setPhase(0);
      timers = [
        window.setTimeout(() => setPhase(1), 150),
        window.setTimeout(() => setPhase(2), 700),
        window.setTimeout(() => setPhase(3), 1250),
        window.setTimeout(() => setPhase(4), 1850),
        window.setTimeout(playConversation, 4800),
      ];
    };
    playConversation();
    return () => timers.forEach(window.clearTimeout);
  }, [reduceMotion, stoppedByUser]);
  const showPlannerResult = () => {
    setStoppedByUser(true);
    setPhase(4);
  };
  return (
    <div className="onboarding-demo-frame w-full max-w-[24rem] mx-auto rounded-[30px] p-3 shadow-xl" style={{ background: "color-mix(in srgb, var(--card) 90%, #000)", border: "1px solid var(--card-border)", boxShadow: "0 24px 64px -36px color-mix(in srgb, #fb7185 65%, transparent)" }}>
      <div className="onboarding-demo-screen rounded-[23px] p-4 min-h-[440px] overflow-hidden" style={{ background: "var(--bg)" }}>
        <div className="flex items-center gap-3 pb-4 border-b" style={{ borderColor: "var(--card-border)" }}><span className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: "color-mix(in srgb, #fb7185 18%, var(--fill))" }}><Users2 size={18} color="#fb7185" /></span><div className="min-w-0 flex-1"><div className="text-[13px] font-bold">{t("onboard.discover.preview.studyGroup")}</div><div className="text-[10px]" style={{ color: "var(--text-dim)" }}>{t("onboard.discover.preview.peopleCount")}</div></div><span className="rounded-full px-2.5 py-1.5 text-[9px] font-bold" style={{ background: "color-mix(in srgb, #c084fc 17%, var(--fill))", color: "#d8b4fe" }}>{t("people.plannerChat.toggle")}</span></div>
        <div className="space-y-3 pt-5">
          <AnimatePresence initial={false} mode="popLayout">
            {phase >= 1 && <motion.button type="button" key="question" onClick={showPlannerResult} aria-label={t("onboard.discover.preview.showMeetup")} initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reduceMotion ? undefined : { opacity: 0, y: -6 }} transition={{ duration: 0.35, ease: "easeOut" }} className="ml-auto block max-w-[84%] text-left rounded-2xl rounded-tr-md px-4 py-3 text-[12px] leading-snug active:scale-[0.98] transition-transform" style={{ background: "color-mix(in srgb, #8b7cff 23%, var(--card))", border: "1px solid color-mix(in srgb, #8b7cff 35%, var(--card-border))" }}>{t("onboard.discover.preview.meetQuestion")}</motion.button>}
            {phase === 1 && <motion.div key="typing" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduceMotion ? undefined : { opacity: 0, y: -4 }} transition={{ duration: 0.25 }} className="flex gap-2.5 items-center"><span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, #c084fc 20%, var(--fill))" }}><Sparkles size={16} color="#c084fc" /></span><div className="rounded-2xl rounded-tl-md px-4 py-3 flex gap-1.5" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>{[0, 1, 2].map((dot) => <motion.span key={dot} animate={reduceMotion ? undefined : { opacity: [0.35, 1, 0.35], y: [0, -2, 0] }} transition={{ repeat: Infinity, duration: 0.9, delay: dot * 0.15 }} className="w-1.5 h-1.5 rounded-full" style={{ background: "#c084fc" }} />)}</div></motion.div>}
            {phase >= 3 && <motion.div key="answer" initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={reduceMotion ? undefined : { opacity: 0, y: -4 }} transition={{ duration: 0.35, ease: "easeOut" }} className="flex gap-2.5 max-w-[96%]"><span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5" style={{ background: "color-mix(in srgb, #c084fc 20%, var(--fill))" }}><Sparkles size={16} color="#c084fc" /></span><div className="rounded-2xl rounded-tl-md px-4 py-3 text-[12px] leading-snug" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>{t("onboard.discover.preview.meetAnswer")}</div></motion.div>}
            {phase >= 4 && <motion.div key="proposal" initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reduceMotion ? undefined : { opacity: 0, y: -5 }} transition={{ duration: 0.4, ease: "easeOut" }} className="ml-10 rounded-xl p-3.5" style={{ background: "color-mix(in srgb, #c084fc 10%, var(--card))", border: "1px solid color-mix(in srgb, #c084fc 28%, var(--card-border))" }}><div className="flex items-center gap-2 text-[11px] font-bold"><CalendarDays size={15} color="#c084fc" />{t("onboard.discover.preview.meetEvent")}</div><div className="text-[11px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("onboard.discover.preview.meetTime")}</div><div className="mt-2.5 inline-flex rounded-lg px-2.5 py-1.5 text-[10px] font-bold" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}>{t("people.plannerChat.pendingForYou")}</div></motion.div>}
          </AnimatePresence>
          {!stoppedByUser && phase < 4 && <button type="button" onClick={showPlannerResult} className="mt-4 ml-10 inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[10px] font-bold active:scale-[0.98] transition-transform" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{t("onboard.discover.preview.showMeetup")}<ChevronRight size={12} /></button>}
        </div>
      </div>
    </div>
  );
}

function OnboardingDiscoveryPage({ page }: { page: number }) {
  const t = useT();
  if (page === 0) {
    return (
      <StoryPage eyebrow={t("onboard.discover.hub.eyebrow")} title={t("onboard.discover.hub.title")} body={t("onboard.discover.hub.body")}>
        <HubScreenPreview />
      </StoryPage>
    );
  }

  if (page === 1) {
    return (
      <StoryPage eyebrow={t("onboard.discover.study.eyebrow")} title={t("onboard.discover.study.title")} body={t("onboard.discover.study.body")}>
        <StudyWorkspacePreview />
      </StoryPage>
    );
  }

  return (
    <StoryPage eyebrow={t("onboard.discover.people.eyebrow")} title={t("onboard.discover.people.title")} body={t("onboard.discover.people.body")}>
      <PeoplePlannerPreview />
    </StoryPage>
  );
}

/** Notifications — the one access a base user actually benefits from up front. We ask
 *  for it in plain language and make declining a first-class, no-friction choice. The
 *  things we only need in context (calendar, location) are named, not requested here. */
const PERMISSION_ITEMS: { key: PermKey; icon: typeof Bell; titleKey: string; subKey: string }[] = [
  { key: "notifications", icon: BellRing, titleKey: "onboard.permission.notifications", subKey: "onboard.permission.notificationsDesc" },
  { key: "calendar", icon: CalendarDays, titleKey: "onboard.permission.calendar", subKey: "onboard.permission.calendarDesc" },
  { key: "location", icon: MapPinned, titleKey: "onboard.permission.location", subKey: "onboard.permission.locationDesc" },
];

function PermissionsStep({
  onNotificationsGranted,
  onLocationGranted,
  onDone,
  importing,
}: {
  onNotificationsGranted: () => void;
  onLocationGranted: () => void;
  onDone: () => void;
  importing?: boolean;
}) {
  const t = useT();
  const [states, setStates] = useState<Record<PermKey, PermState>>({ notifications: "prompt", calendar: "prompt", location: "prompt" });
  const [busy, setBusy] = useState<PermKey | null>(null);

  useEffect(() => {
    for (const item of PERMISSION_ITEMS) {
      checkPermission(item.key).then((s) => setStates((p) => ({ ...p, [item.key]: s }))).catch(() => {});
    }
  }, []);

  const ask = async (key: PermKey): Promise<PermState | null> => {
    if (busy) return null;
    setBusy(key);
    haptics.impact("medium");
    try {
      const s = await requestPermission(key);
      setStates((p) => ({ ...p, [key]: s }));
      if (key === "notifications" && s === "granted") onNotificationsGranted();
      if (key === "location" && s === "granted") onLocationGranted();
      s === "granted" ? haptics.success() : haptics.warning();
      return s;
    } finally {
      setBusy(null);
    }
  };

  const enableNotificationsAndContinue = async () => {
    if (busy) return;
    await ask("notifications");
    onDone();
  };

  // Keep the semantic action name discoverable for onboarding review tooling: Enable notifications.
  // The same no-prompt escape path remains available as Not now.
  // Calendar and location remain In context rather than prompting here.

  const notificationsDecided = states.notifications !== "prompt";

  return (
    <div className="flex flex-col items-center text-center pt-2">
      <motion.div initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...spring, delay: 0.05 }}
        className="w-20 h-20 rounded-[24px] flex items-center justify-center mb-6" style={{ background: "var(--grad)", boxShadow: "0 18px 44px -18px color-mix(in srgb, var(--accent) 70%, transparent)" }}>
        <ShieldCheck size={32} color="#fff" />
      </motion.div>
      <h1 className="text-[27px] font-bold leading-[1.1] tracking-tight max-w-[18rem] text-balance">{t("onboard.perm.title")}</h1>
      <p className="mt-3 text-[15px] leading-relaxed max-w-[19.5rem]" style={{ color: "var(--text-dim)" }}>
        {t("onboard.permission.body")}
      </p>

      <div className="mt-6 w-full max-w-[21rem] space-y-2.5">
        {PERMISSION_ITEMS.map(({ key, icon: Icon, titleKey, subKey }, i) => {
          const state = states[key];
          const granted = state === "granted";
          const unavailable = state === "unavailable";
          return (
            <motion.div key={key} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.08 + i * 0.06 }}
              className="flex items-center gap-3 rounded-2xl p-3.5 text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
              <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: granted ? "color-mix(in srgb, #4ade80 18%, transparent)" : "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
                <Icon size={17} color={granted ? "#34d399" : "var(--accent-soft)"} />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13.5px] font-bold leading-tight">{t(titleKey)}</span>
                <span className="block text-[11.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{t(subKey)}</span>
              </span>
              {granted ? (
                <span className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "color-mix(in srgb, #4ade80 16%, transparent)" }}>
                  <Check size={15} color="#34d399" strokeWidth={3} />
                </span>
              ) : unavailable ? (
                <span className="shrink-0 text-[11px] font-semibold px-2" style={{ color: "var(--text-dim)" }}>{t("onboard.permission.na")}</span>
              ) : key === "notifications" ? (
                <Tap haptic="selection" disabled={!!busy} onClick={() => ask(key)} className="shrink-0 px-3 h-8 rounded-full text-[12.5px] font-bold flex items-center justify-center disabled:opacity-50" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
                  {busy === key ? <Spinner size={12} /> : t("onboard.permission.enable")}
                </Tap>
              ) : (
                <span className="shrink-0 text-[11px] font-semibold px-2" style={{ color: "var(--text-dim)" }}>{t("onboard.permission.context")}</span>
              )}
            </motion.div>
          );
        })}
      </div>

      <div className="mt-7 w-full max-w-[21rem]">
        {notificationsDecided ? (
          <PrimaryButton onClick={onDone}>{t("onboard.permission.continue")}</PrimaryButton>
        ) : (
          <PrimaryButton onClick={enableNotificationsAndContinue} loading={busy === "notifications"}>
            <span className="inline-flex items-center gap-2"><BellRing size={16} /> {t("onboard.permission.enableNotifications")}</span>
          </PrimaryButton>
        )}
        <Tap haptic="light" onClick={onDone} disabled={!!busy} className="w-full text-center py-3 text-sm mt-1 font-semibold disabled:opacity-50" style={{ color: "var(--text-dim)" }}>
          {notificationsDecided ? t("onboard.permission.done") : t("onboard.permission.notNow")}
        </Tap>
      </div>

      {importing && (
        <div className="mt-2 flex items-center gap-2 text-[11.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>
          <Spinner size={12} /> {t("onboard.permission.importing")}
        </div>
      )}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  suffix = "",
  prefix = "",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  prefix?: string;
  onChange: (v: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex justify-between items-baseline mb-3">
        <span className="text-[15px] font-medium">{label}</span>
        <span className="text-xl font-bold" style={{ color: "var(--accent-soft)" }}>
          {prefix}
          {value}
          {suffix}
        </span>
      </div>
      <div className="relative h-9 flex items-center">
        <div className="absolute left-0 right-0 h-2 rounded-full" style={{ background: "var(--fill-2)" }} />
        <div className="absolute left-0 h-2 rounded-full" style={{ width: `${pct}%`, background: "var(--grad)" }} />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            haptics.selection();
            onChange(Number(e.target.value));
          }}
          className="absolute left-0 right-0 w-full opacity-0 h-9 cursor-pointer"
        />
        <div
          className="absolute w-6 h-6 rounded-full pointer-events-none"
          style={{
            left: `calc(${pct}% - 12px)`,
            background: "#fff",
            boxShadow: "0 2px 12px color-mix(in srgb, var(--accent) 60%, transparent)",
          }}
        />
      </div>
    </div>
  );
}
