import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Capacitor } from "@capacitor/core";
import dayjs from "dayjs";
import type { User } from "firebase/auth";
import { Activity, AlertCircle, Bell, BellRing, Briefcase, CalendarDays, Check, CheckCircle2, ChevronDown, Clipboard, Clock, Cloud, CloudSun, EyeOff, ExternalLink, FileCheck2, FileText, GraduationCap, GripVertical, ListChecks, MapPinned, Navigation, Plus, Route, ScanLine, ShieldCheck, SlidersHorizontal, Upload, WalletCards } from "lucide-react";
import { useStore } from "../lib/store";
import { LIFE_AREAS } from "../lib/theme";
import type { Category, Persona, Recurrence, UserProfile } from "../lib/types";
import { defaultImportPeriod, type BackgroundImportInput, type ImportKind, type ImportVariation } from "../lib/importJob";
import { filterDuplicateMeetings } from "../lib/courseSync";
import { sanitizeEventDraft } from "../lib/eventSanitize";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { PrimaryButton, Sheet, Spinner, Tap, spring } from "../components/ui";
import { TIERS } from "../lib/tiers";
import Paywall from "../components/Paywall";
import { firebaseReady } from "../lib/firebase";
import { hydrateSignedInAccount } from "../lib/accountHydration";
import { authErrorMessage, completeRedirectSignIn, signInWithApple, signInWithGoogle, signOutCloud } from "../lib/cloudSync";
import { checkPermission, requestPermission, type PermKey, type PermState } from "../lib/permissions";
import { detectRegionFromLocation, defaultRegionFromLocale, regionLabel, type RegionDetectionSource } from "../lib/region";
import { trackAnalyticsEvent } from "../lib/analytics";
import AppleSignInButton from "../components/AppleSignInButton";
import { getTrustStats, visibleScheduleImportCount } from "../lib/trustStats";

// Named step indices — a calm Apple-style arc. The import is placed EARLY (right after
// the first two value beats) on purpose: the read runs in the background while the user
// keeps moving through three more screens — a story beat, personalization, and the
// permission ask — so they never sit and watch a spinner. By the time they reach the
// confirm screen the extraction is almost always finished.
const STEP = {
  welcome: 0,
  storyImport: 1,
  storyToday: 2,
  import: 3,
  storyAhead: 4,
  role: 5,
  areas: 6,
  features: 7,
  profile: 8,
  permission: 9,
  ready: 10,
} as const;
const STEPS = 11;
const ONBOARDING_STEP_KEYS = [
  "welcome",
  "story_import",
  "story_today",
  "import",
  "story_ahead",
  "role",
  "areas",
  "features",
  "profile",
  "permission",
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
    title: "Class timetable",
    sub: "Lectures, labs, tutorials, and recurring school blocks.",
    category: "school",
    kind: "schedule",
    recurrence: "weekly",
    label: "First class import",
    icon: GraduationCap,
  },
  {
    key: "shifts",
    title: "Work shifts",
    sub: "Shift screenshots, PDFs, rotations, and posted schedules.",
    category: "work",
    kind: "schedule",
    recurrence: "none",
    label: "First shift import",
    icon: Briefcase,
  },
  {
    key: "syllabus",
    title: "Syllabus or deadlines",
    sub: "Assignments, exams, office hours, and due dates.",
    category: "school",
    kind: "syllabus",
    recurrence: "none",
    label: "First syllabus import",
    icon: FileText,
  },
  {
    key: "appointments",
    title: "Appointments or errands",
    sub: "Health visits, bookings, errands, and personal plans.",
    category: "personal",
    kind: "schedule",
    recurrence: "none",
    label: "First personal import",
    icon: CalendarDays,
  },
  {
    key: "projects",
    title: "Projects or deadlines",
    sub: "Milestones, due dates, client work, and task blocks.",
    category: "project",
    kind: "schedule",
    recurrence: "none",
    label: "First project import",
    icon: ListChecks,
  },
  {
    key: "other",
    title: "Something else",
    sub: "Any schedule screenshot, PDF, email, or pasted list.",
    category: "other",
    kind: "schedule",
    recurrence: "none",
    label: "First import",
    icon: Clipboard,
  },
] as const;

const LOADING_FACTS = [
  "Checking for recurring blocks, deadline language, and time conflicts.",
  "Building your first week before you land in Today.",
  "Class schedules usually work best when weekly blocks are confirmed once.",
  "Shift imports can power pay forecasts and overload warnings later.",
];

type FeatureRecommendation = {
  key: string;
  title: string;
  sub: string;
  slogan: string;
  icon: typeof CalendarDays;
  demo: "import" | "money" | "commute" | "pulse" | "course" | "tasks" | "widgets";
};

function recommendedFeatures(role: Persona, challenge: Challenge, areas: Category[]): FeatureRecommendation[] {
  const has = (area: Category) => areas.includes(area);
  const pool: (FeatureRecommendation & { score: number })[] = [
    {
      key: "widgets",
      title: "A Today view that fits you",
      sub: "Launch Week and every optional Today card can be moved, hidden, or added back whenever you want.",
      slogan: "Keep the signal. Hide the noise.",
      icon: SlidersHorizontal,
      demo: "widgets",
      score: 12,
    },
    {
      key: "import",
      title: "Background schedule import",
      sub: "Send a photo, PDF, pasted text, or voice memo and keep moving while Fasti reads it.",
      slogan: "Schedules made easy, that's Fasti.",
      icon: Upload,
      demo: "import",
      score: 3 + (challenge === "classes" || challenge === "deadlines" ? 4 : 0) + (has("school") || has("work") ? 2 : 0),
    },
    {
      key: "money",
      title: "Money overview",
      sub: "Forecast pay, expenses, job income, and next paydays beside your calendar.",
      slogan: "Want an overview of your money? Try Fasti.",
      icon: WalletCards,
      demo: "money",
      score: 2 + (challenge === "money" ? 5 : 0) + (has("work") || role === "freelancer" || role === "studentJob" ? 3 : 0),
    },
    {
      key: "course",
      title: "Course Hub",
      sub: "Turn classes and syllabi into courses, deadlines, exams, and study blocks.",
      slogan: "Schedule is messy? Try Fasti.",
      icon: GraduationCap,
      demo: "course",
      score: 2 + (role === "student" || role === "studentJob" || has("school") ? 5 : 0),
    },
    {
      key: "pulse",
      title: "Weekly pulse",
      sub: "Spot packed days, tight transitions, and missing prep before they hit.",
      slogan: "A cleaner week starts before the week gets loud.",
      icon: Activity,
      demo: "pulse",
      score: 3 + (challenge === "balance" || challenge === "time" ? 4 : 0),
    },
    {
      key: "commute",
      title: "Commute check",
      sub: "Know when to leave, or when you're already close enough.",
      slogan: "The next move, without the guesswork.",
      icon: Route,
      demo: "commute",
      score: 1 + (has("work") || has("school") || has("health") ? 3 : 0) + (challenge === "time" ? 2 : 0),
    },
    {
      key: "tasks",
      title: "Event tasks",
      sub: "Add checklist items inside events and mark the whole event done.",
      slogan: "Small tasks, clear events.",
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
  const setNotifPrefs = useStore((s) => s.setNotifPrefs);
  const tier = useStore((s) => s.tier);
  const fileRef = useRef<HTMLInputElement>(null);
  const onboardingStartedTrackedRef = useRef(false);
  const lastTrackedStepRef = useRef<number | null>(null);
  const readyTrackedRef = useRef(false);
  const completionTrackedRef = useRef(false);
  const [step, setStep] = useState(0);
  const [role, setRole] = useState<Persona>("general");
  const [areas, setAreas] = useState<Category[]>(["personal", "work"]);
  const [challenge, setChallenge] = useState<Challenge>("balance");
  const [sleep, setSleep] = useState(7.5);
  const [wage, setWage] = useState(17.5);
  const [study, setStudy] = useState(5);
  const [importChoice, setImportChoice] = useState<ImportChoice | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [firstImportId, setFirstImportId] = useState<string | null>(null);
  const [startingImport, setStartingImport] = useState(false);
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
  const [authOpen, setAuthOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState<null | "apple" | "google" | "restore" | "signout">(null);
  const [authMsg, setAuthMsg] = useState("");
  const [authSuccessNotice, setAuthSuccessNotice] = useState("");
  const [authRestoreUser, setAuthRestoreUser] = useState<User | null>(null);
  const [authRestoreFailed, setAuthRestoreFailed] = useState(false);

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
      setStep((current) => current === STEP.welcome ? STEP.storyImport : current);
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
  const selectedCount = readyResults.filter((r) => r._selected).length;
  const activeEventCount = events.filter((e) => !e.cancelled && !e.deviceDeletePending).length;
  const activeEventLimit = TIERS[tier].limits.activeEvents;
  const activeEventRoom = activeEventLimit >= 0 ? Math.max(0, activeEventLimit - activeEventCount) : Infinity;
  const selectedOverCap = activeEventLimit >= 0 && selectedCount > activeEventRoom;

  const goals = useMemo(() => ({ sleepTarget: sleep, wage, studyTarget: study }), [sleep, wage, study]);
  const featurePicks = useMemo(() => recommendedFeatures(role, challenge, areas), [role, challenge, areas]);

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
        step: onboardingStepKey(step),
        stepIndex: step + 1,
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

  useEffect(() => {
    if (onboardingStartedTrackedRef.current) return;
    onboardingStartedTrackedRef.current = true;
    trackAnalyticsEvent({
      name: "onboarding_started",
      category: "growth",
      feature: "onboarding",
      screen: "onboarding",
      target: "welcome",
      meta: { step: "welcome", stepIndex: 1 },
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
    const timer = window.setInterval(() => setFactIndex((i) => (i + 1) % LOADING_FACTS.length), 2600);
    return () => window.clearInterval(timer);
  }, []);

  // Re-link onboarding to a persisted import job after remount / relaunch.
  useEffect(() => {
    if (firstImportId) return;
    const pending = importJobs.find(
      (j) => !j.accepted && !j.dismissed && (j.status === "uploading" || j.status === "ready" || j.status === "error"),
    );
    if (pending) setFirstImportId(pending.id);
  }, [firstImportId, importJobs]);

  useEffect(() => {
    if (jobStatus === "ready") haptics.success();
    if (jobStatus === "error") haptics.error();
  }, [jobStatus]);

  const importMeta = () => {
    const recurrence = (selectedImport?.recurrence || "none") as Recurrence;
    return {
      label: selectedImport?.label || "First import",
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
    try {
      const id = await onStartImport({ ...input, ...importMeta() });
      if (typeof id === "string") setFirstImportId(id);
      haptics.success();
      setStep(STEP.storyAhead);
    } catch (err) {
      // Never let a failed hand-off white-screen onboarding — the import runs in
      // the background and reports its own errors; just move the user forward.
      console.error("onboarding import failed to start", err);
      haptics.error();
      setStep(STEP.storyAhead);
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
    if (!jb || jb.accepted || jb.dismissed || jb.status !== "ready" || !jb.results?.length) return false;
    try {
      const importLabel = jb.label;
      let chosen = jb.results
        .filter((r) => r._selected)
        .map(({ _selected, confidence, ...e }) =>
          sanitizeEventDraft({ ...e, category: jb.category, importJobId: jb.id, importCategory: jb.category, importLabel }),
        );

      if (jb.category === "school") {
        const { kept } = filterDuplicateMeetings(chosen, state.events);
        chosen = kept;
      }

      const limits = TIERS[state.tier].limits;
      if (limits.activeEvents >= 0) {
        const activeEventCount = state.events.filter((e) => !e.cancelled && !e.deviceDeletePending).length;
        const room = Math.max(0, limits.activeEvents - activeEventCount);
        if (chosen.length > room) return false;
      }

      if (chosen.length) state.addEvents(chosen);
      if (jb.category === "school" && chosen.length) state.syncCoursesFromSchedule();
      state.updateImportJob(jb.id, { accepted: true, addedCount: chosen.length, dismissed: true });
      state.markRetentionAction(`ret:import:${jb.id}`);
      return true;
    } catch (err) {
      console.error("[onboarding] import apply failed", err);
      return false;
    }
  };

  const finishOnboarding = () => {
    if (!completionTrackedRef.current) {
      completionTrackedRef.current = true;
      trackOnboarding("onboarding_completed", "enter_app", { source: trialOpen ? "paywall_close" : "start_free" });
    }
    enterApp();
    import("../lib/review").then((m) => m.noteOnboardingCompleteForReview()).catch(() => {});
    window.setTimeout(() => tryApplyFirstImport(), 0);
  };

  const startTrialOffer = () => {
    // Apply any import the user just confirmed, but never BLOCK the paywall on having
    // one — every user can reach the Paywall and pick a plan whether or not they
    // uploaded a schedule. The "Start free" link below is the explicit Free opt-out.
    tryApplyFirstImport();
    trackOnboarding("onboarding_paywall_shown", "paywall", { source: "onboarding", paywallSource: "onboarding" });
    setTrialOpen(true);
  };

  const finishAfterTrialOffer = () => {
    setTrialOpen(false);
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
    if (nextRole === "student") { setAreas(["school", "personal"]); setChallenge("classes"); setStudy(24); setImportChoice("classes"); return; }
    if (nextRole === "studentJob") { setAreas(["school", "work", "personal"]); setChallenge("balance"); setStudy(18); setImportChoice("classes"); return; }
    if (nextRole === "professional") { setAreas(["work", "personal", "health"]); setChallenge("time"); setStudy(4); setImportChoice("appointments"); return; }
    if (nextRole === "freelancer") { setAreas(["project", "work", "personal"]); setChallenge("money"); setStudy(6); setImportChoice("projects"); return; }
    if (nextRole === "parent") { setAreas(["family", "work", "health", "personal"]); setChallenge("time"); setStudy(3); setImportChoice("appointments"); return; }
    setAreas(["personal", "work", "other"]);
    setChallenge("balance");
    setStudy(5);
    setImportChoice("other");
  };

  const toggleArea = (k: Category) => {
    haptics.selection();
    setAreas((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]));
  };

  const toggleResult = (index: number) => {
    const jb = firstImportJob;
    if (!jb?.results) return;
    updateImportJob(jb.id, { results: jb.results.map((x, i) => (i === index ? { ...x, _selected: !x._selected } : x)) });
  };

  return (
    <div
      className="onboarding-shell relative flex flex-col px-6 overflow-y-auto overflow-x-hidden no-scrollbar"
      style={{ height: "100dvh", paddingTop: "calc(var(--safe-top) + 36px)", paddingBottom: "calc(var(--safe-bottom) + 20px)" }}
    >
      <ScheduleBackdrop step={step} active={!!firstImportJob} />
      <div
        className="relative z-10 flex gap-2 mb-10"
        role="progressbar"
        aria-label="Onboarding progress"
        aria-valuemin={1}
        aria-valuemax={STEPS}
        aria-valuenow={step + 1}
      >
        {Array.from({ length: STEPS }).map((_, i) => (
          <motion.div
            key={i}
            aria-hidden="true"
            className="h-1.5 rounded-full flex-1"
            animate={{ background: i <= step ? "var(--grad)" : "var(--fill-2)" }}
            transition={spring}
          />
        ))}
      </div>

      {/* Quiet reassurance that the background read is progressing while the user keeps
          moving through the post-import steps — never a blocking spinner. */}
      {firstImportJob && (step === STEP.storyAhead || step === STEP.role || step === STEP.areas || step === STEP.features || step === STEP.profile) && (
        <div className="relative z-10 -mt-7 mb-7">
          <ImportStatusMini jobStatus={firstImportJob.status} />
        </div>
      )}

      <div className="relative z-10">
      <AnimatePresence mode="wait">
        {step === 0 && (
          <Step key="0">
            <div className="flex flex-col items-center text-center mt-4">
              <motion.div
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ ...spring, delay: 0.05 }}
                className="w-24 h-24 rounded-[28px] flex items-center justify-center mb-7 overflow-hidden"
                style={{ background: "var(--grad)", boxShadow: "0 20px 50px -16px color-mix(in srgb, var(--accent) 70%, transparent)" }}
              >
                <motion.img
                  src="/favicon.svg"
                  alt=""
                  className="w-16 h-16"
                  animate={{ y: [0, -3, 0], rotate: [-2, 2, -2] }}
                  transition={{ repeat: Infinity, duration: 4.2, ease: "easeInOut" }}
                />
              </motion.div>
              <div className="text-[11px] font-bold uppercase tracking-[0.2em] mb-3" style={{ color: "var(--accent-soft)" }}>
                Fasti
              </div>
              <h1 className="max-w-[20rem] text-[34px] font-bold leading-[1.06] tracking-tight text-balance break-words">Your whole week, in one calm place.</h1>
              <p className="mt-4 text-[15.5px] leading-relaxed max-w-[19rem]" style={{ color: "var(--text-dim)" }}>
                Bring in the schedule you already have. Fasti turns it into a day that's planned before you wake up — classes, shifts, money, and the moment to leave.
              </p>
              {trustImportCount != null && (
                <div className="mt-4 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12.5px] font-semibold" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 24%, transparent)" }}>
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>{t("trust.importedThisMonth", { n: trustImportCount.toLocaleString() })}</span>
                </div>
              )}
              <PreviewDeck />
            </div>
          </Step>
        )}

        {step === STEP.storyImport && (
          <Step key="storyImport">
            <StoryPage
              eyebrow="Bring it in"
              title="A photo becomes your week."
              body="Snap your timetable or a shift screenshot — Fasti reads every class, lab, and block to the exact minute and lays the week out for you. No typing it in twice."
            >
              <StoryImportVisual />
            </StoryPage>
          </Step>
        )}

        {step === STEP.storyToday && (
          <Step key="storyToday">
            <StoryPage
              eyebrow="Every morning"
              title="Today, already handled."
              body="Open Fasti and the day is set: what's next, when to leave, what to bring. The plan keeps itself current as things move."
            >
              <StoryTodayVisual />
            </StoryPage>
          </Step>
        )}

        {step === STEP.storyAhead && (
          <Step key="storyAhead">
            <StoryPage
              eyebrow="A step ahead"
              title="It sees the week coming."
              body="A quiet heads-up when a day's too full. Your pay forecast before payday lands. The forecast for the minute you step outside."
            >
              <StoryAheadVisual />
            </StoryPage>
          </Step>
        )}

        {step === STEP.role && (
          <Step key="role">
            <Headline title="Which sounds most like you?" sub="Fasti shapes itself around your answer. Nothing's locked — you can change all of it later." />
            <div className="mt-6 space-y-3">
              {ROLES.map((r, i) => (
                <ChoiceCard key={r.key} emoji={r.emoji} label={t(r.labelKey)} active={role === r.key} delay={i * 0.04} onClick={() => applyRole(r.key)} />
              ))}
            </div>
          </Step>
        )}

        {step === STEP.areas && (
          <Step key="areas">
            <Headline title="What should Fasti keep an eye on?" sub="Pick the parts of life worth planning. These become your color-coded areas — add or drop any later." />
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
            <Headline title="Here's what Fasti will do for you." sub="Picked for how you answered — each one is already on, ready the moment your week lands." />
            <div className="mt-6 space-y-3">
              {featurePicks.map((feature, i) => (
                <FeatureCard key={feature.key} feature={feature} delay={i * 0.06} />
              ))}
            </div>
          </Step>
        )}

        {step === STEP.profile && (
          <Step key="profile">
            <Headline title="A few details about you." sub="All optional — they just help Fasti greet you and time things like holidays right." />
            <div className="mt-6 space-y-5">
              <div>
                <label htmlFor="onboard-name" className="block text-[12px] font-bold mb-2" style={{ color: "var(--text-dim)" }}>Your name</label>
                <input
                  id="onboard-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Alex"
                  autoComplete="given-name"
                  maxLength={40}
                  className="w-full rounded-2xl px-4 py-3.5 text-[15px] outline-none"
                  style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
                />
              </div>
              <div>
                <label htmlFor="onboard-birthday" className="block text-[12px] font-bold mb-2" style={{ color: "var(--text-dim)" }}>Birthday <span style={{ color: "var(--text-dim)", fontWeight: 400 }}>· optional</span></label>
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
            <Headline title="Bring in your schedule." sub="A screenshot, PDF, or pasted text — whatever you already have. Fasti reads it in the background while you finish up." />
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
            <div className="mt-6 text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--text-dim)" }}>What is it?</div>
            <div className="mt-2.5 space-y-2.5">
              {IMPORT_OPTIONS.map((option, i) => {
                const Icon = option.icon;
                const active = importChoice === option.key;
                return (
                  <motion.div key={option.key} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: i * 0.035 }}>
                    <Tap
                      haptic="selection"
                      onClick={() => setImportChoice(option.key)}
                      ariaPressed={active}
                      className="w-full flex gap-3 p-3.5 rounded-2xl text-left items-center"
                      style={{
                        background: active ? "color-mix(in srgb, var(--accent) 13%, transparent)" : "var(--card)",
                        border: `1.5px solid ${active ? "var(--accent)" : "var(--card-border)"}`,
                      }}
                    >
                      <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: active ? "var(--grad)" : "var(--fill)" }}>
                        <Icon size={18} color={active ? "#fff" : "var(--text-dim)"} />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[14.5px] font-bold">{option.title}</span>
                        <span className="block text-[12px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{option.sub}</span>
                      </span>
                      <span className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: active ? "var(--grad)" : "var(--fill-2)" }}>
                        {active && <Check size={12} color="#fff" strokeWidth={3} />}
                      </span>
                    </Tap>
                  </motion.div>
                );
              })}
            </div>
            <div className="mt-4">
              <Tap
                haptic="light"
                disabled={!importChoice}
                onClick={() => setPasteOpen((v) => !v)}
                ariaExpanded={pasteOpen}
                ariaControls="onboarding-paste-schedule"
                className="w-full min-h-[46px] rounded-2xl text-[13.5px] font-bold flex items-center justify-center gap-2 disabled:opacity-45"
                style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
              >
                <Clipboard size={16} /> Paste text instead
              </Tap>
            </div>
            {pasteOpen && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-3">
                <textarea
                  id="onboarding-paste-schedule"
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Paste shifts, class blocks, or syllabus deadlines…"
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
                  Read this schedule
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
          <Step key="ready">
            <Headline
              title={
                firstImportJob?.status === "ready"
                  ? "Your first week is ready"
                  : firstImportJob?.status === "uploading"
                    ? "Almost there"
                    : firstImportJob?.status === "error"
                      ? "You're set up"
                      : "Ready for your first week"
              }
              sub={
                firstImportJob?.status === "uploading"
                  ? "You can enter Fasti now — your import keeps running in the background."
                  : firstImportJob?.status === "error"
                    ? "The first import needs another try, but your setup is saved."
                    : firstImportJob?.status === "ready"
                      ? "Confirm what belongs on your calendar, then Fasti opens with Today already useful."
                      : "Enter Fasti and import from the Upload tab whenever you're ready."
              }
            />
            <SevenDayLoopPreview />
            <div className="mt-6">
              {!firstImportJob && (
                <div className="rounded-3xl p-5 text-center" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                  <CalendarDays className="mx-auto mb-3" size={30} />
                  <div className="text-[15px] font-bold">No import yet</div>
                  <p className="text-[13px] mt-2" style={{ color: "var(--text-dim)" }}>You can still enter Fasti and import from the Upload tab.</p>
                </div>
              )}
              {firstImportJob?.status === "uploading" && (
                <div className="rounded-3xl p-5 text-center" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                  <Spinner />
                  <div className="text-[15px] font-bold mt-4">Still reading your schedule...</div>
                  <p className="text-[13px] mt-2" style={{ color: "var(--text-dim)" }}>{LOADING_FACTS[factIndex]}</p>
                  <p className="text-[12px] mt-3" style={{ color: "var(--text-dim)" }}>Tap below to enter Fasti — we'll notify you when the import is ready.</p>
                </div>
              )}
              {firstImportJob?.status === "error" && (
                <div className="rounded-3xl p-5" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                  <div className="flex gap-3">
                    <AlertCircle size={22} color="#ff9b9b" />
                    <div>
                      <div className="text-[15px] font-bold">Import did not finish</div>
                      <p className="text-[13px] mt-1" style={{ color: "var(--text-dim)" }}>Try a clearer screenshot, PDF, or paste the text after onboarding.</p>
                    </div>
                  </div>
                </div>
              )}
              {firstImportJob?.status === "ready" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <Metric label="Found" value={`${readyResults.length}`} />
                    <Metric label="Selected" value={`${selectedCount}`} />
                  </div>
                  {selectedOverCap && (
                    <div className="rounded-2xl p-3 flex gap-2 text-[12.5px] leading-snug" style={{ background: "rgba(255,180,80,0.12)", border: "1px solid rgba(255,180,80,0.32)", color: "var(--text)" }}>
                      <AlertCircle size={16} className="shrink-0 mt-0.5" color="#ffbf69" />
                      <span>Free can add {activeEventRoom} more event{activeEventRoom === 1 ? "" : "s"}. Deselect a few or continue to unlock the full import.</span>
                    </div>
                  )}
                  <div className="rounded-3xl overflow-hidden" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                    {readyResults.map((item, i) => (
                      <Tap key={`${item.title}-${item.date}-${i}`} haptic="selection" onClick={() => toggleResult(i)} ariaPressed={!!item._selected} className="w-full flex gap-3 p-4 text-left border-b last:border-b-0" style={{ borderColor: "var(--card-border)" }}>
                        <span className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5" style={{ background: item._selected ? "var(--grad)" : "var(--fill-2)" }}>
                          {item._selected && <Check size={14} color="#fff" strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[14px] font-bold truncate">{item.title}</span>
                          <span className="block text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>{item.date} · {item.start} - {item.end}</span>
                        </span>
                      </Tap>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <TrialOfferCard />
            <TransparencyCard />
          </Step>
        )}
      </AnimatePresence>
      </div>

      <div className="relative z-10 mt-auto pt-8">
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
            {/* ONE primary CTA: always "Continue" — opens the paid plan offer (no upload required).
                "Start free" text below is the explicit opt-out that drops into the app on Free. */}
            <PrimaryButton onClick={startTrialOffer} loading={startingImport}>
              {t("common.continue")}
            </PrimaryButton>
            <Tap haptic="light" onClick={finishOnboarding} className="w-full text-center py-3 text-sm mt-1 font-semibold" style={{ color: "var(--text-dim)" }}>
              Start free
            </Tap>
          </>
        ) : step === STEP.permission ? (
          // The permission screen owns its own native-prompt flow.
          null
        ) : (
          <PrimaryButton onClick={primary} loading={startingImport} disabled={step === STEP.import && !importChoice}>
            {step === STEP.welcome ? "Get started" : step === STEP.import ? (importChoice ? "Choose file" : "Pick one above") : t("common.continue")}
          </PrimaryButton>
        )}
        {step === STEP.welcome && firebaseReady && (
          <Tap haptic="light" onClick={() => { haptics.selection(); setAuthMsg(""); setAuthOpen(true); }} className="w-full text-center py-3 text-sm mt-1 font-semibold" style={{ color: "var(--text-dim)" }}>
            {t("onboard.auth.haveAccount")}
          </Tap>
        )}
        {step === STEP.import && (
          <Tap haptic="light" onClick={() => setStep(STEP.storyAhead)} className="w-full text-center py-3 text-sm mt-1" style={{ color: "var(--text-dim)" }}>
            Skip for now
          </Tap>
        )}
        {step > STEP.welcome && step !== STEP.import && step !== STEP.permission && (
          <Tap haptic="light" onClick={() => setStep((s) => s - 1)} className="w-full text-center py-3 text-sm mt-1" style={{ color: "var(--text-dim)" }}>
            {t("common.back")}
          </Tap>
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
      <Paywall open={trialOpen} onClose={finishAfterTrialOffer} highlight="plus" source="onboarding" />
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

function TrialOfferCard() {
  return (
    <div className="mt-6 rounded-3xl p-5" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 34%, transparent)" }}>
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
          <ShieldCheck size={20} color="#fff" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">Unlock Plus when you're ready</span>
          <span className="block text-[12.5px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>
            Upgrade any time to unlock more imports, planner help, sync, and money tools. Your saved data stays visible either way.
          </span>
        </span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <MiniTrialPoint label="Keep data" />
        <MiniTrialPoint label="Cancel anytime" />
        <MiniTrialPoint label="Locks softly" />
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
          <span className="block text-[15px] font-bold">{feature.title}</span>
          <span className="block text-[12.5px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>{feature.sub}</span>
          <span className="block text-[11.5px] font-semibold mt-2" style={{ color: "var(--accent-soft)" }}>{feature.slogan}</span>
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
  const rows = [
    { label: "Launch Week", icon: GripVertical, action: ChevronDown },
    { label: "Up Next", icon: GripVertical, action: EyeOff },
    { label: "Hidden cards", icon: EyeOff, action: Plus },
  ];
  return (
    <div className="mt-3 grid gap-1.5" aria-label="Example customizable Today widgets">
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
  if (!jobStatus) return null;
  const label = jobStatus === "uploading" ? "Import running in background" : jobStatus === "ready" ? "Import preview ready" : "Import needs another try";
  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="mt-4 flex items-center gap-2 rounded-2xl px-3 py-2 text-[12px] font-semibold overflow-hidden relative"
      style={{ background: "var(--fill)", color: "var(--text-dim)" }}
    >
      {jobStatus === "uploading" && (
        <motion.span aria-hidden className="absolute inset-y-0 w-16" animate={{ x: ["-120%", "540%"] }} transition={{ repeat: Infinity, duration: 1.5, ease: "easeInOut" }} style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.18), transparent)" }} />
      )}
      <span className="relative z-10 flex">{jobStatus === "uploading" ? <Spinner /> : jobStatus === "ready" ? <Check size={14} /> : <AlertCircle size={14} />}</span>
      <span className="relative z-10">{label}</span>
    </motion.div>
  );
}

function ScheduleBackdrop({ step, active }: { step: number; active: boolean }) {
  const chips = [
    { text: "9:00 class", x: "7%", y: "14%", delay: 0 },
    { text: "Pay forecast", x: "58%", y: "20%", delay: 0.4 },
    { text: "Study block", x: "11%", y: "61%", delay: 0.8 },
    { text: "Week health", x: "54%", y: "72%", delay: 1.1 },
  ];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <motion.div
        className="absolute left-1/2 top-24 h-[58vh] w-px"
        animate={{ opacity: active ? [0.12, 0.34, 0.12] : [0.08, 0.2, 0.08], scaleY: [0.8, 1, 0.8] }}
        transition={{ repeat: Infinity, duration: 5.5, ease: "easeInOut" }}
        style={{ background: "linear-gradient(180deg, transparent, color-mix(in srgb,var(--accent) 65%,transparent), transparent)" }}
      />
      {chips.map((chip, i) => (
        <motion.div
          key={chip.text}
          className="absolute rounded-2xl px-3 py-2 text-[11px] font-bold"
          initial={{ opacity: 0, y: 12, rotate: i % 2 ? 4 : -4 }}
          animate={{ opacity: step >= 1 || i < 2 ? 0.1 : 0.035, y: [0, -8, 0], rotate: i % 2 ? [3, 5, 3] : [-3, -5, -3] }}
          transition={{ opacity: { duration: 0.35 }, y: { repeat: Infinity, duration: 4 + i, delay: chip.delay, ease: "easeInOut" }, rotate: { repeat: Infinity, duration: 5 + i, delay: chip.delay, ease: "easeInOut" } }}
          style={{ left: chip.x, top: chip.y, background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
        >
          {chip.text}
        </motion.div>
      ))}
    </div>
  );
}

function PreviewDeck() {
  const cards = [
    { icon: Upload, title: "Import", sub: "Screenshot or PDF" },
    { icon: ScanLine, title: "Decode", sub: "Events, pay, risks" },
    { icon: Bell, title: "Act", sub: "7-day loop" },
  ];
  return (
    <div className="mt-8 w-full max-w-[18.5rem] grid grid-cols-3 gap-2">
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
            <motion.div animate={{ scale: [1, 1.08, 1] }} transition={{ repeat: Infinity, duration: 2.6 + i * 0.3, ease: "easeInOut" }} className="w-8 h-8 rounded-xl flex items-center justify-center mb-2" style={{ background: "var(--grad)" }}>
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

function SevenDayLoopPreview({ compact = false }: { compact?: boolean }) {
  const items = [
    { icon: CalendarDays, label: "Today plan" },
    { icon: Route, label: "Commute gap" },
    { icon: WalletCards, label: "Pay forecast" },
    { icon: Clock, label: "Evening reset" },
    { icon: CheckCircle2, label: "One-tap fix" },
  ];
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.08 }} className={compact ? "mt-5" : "mt-5"}>
      <div className="flex items-center gap-2 mb-2 px-1">
        <ListChecks size={14} color="var(--accent-soft)" />
        <span className="text-[11px] uppercase tracking-[0.16em] font-bold" style={{ color: "var(--accent-soft)" }}>7-day action loop</span>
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
  const items = [
    { icon: FileCheck2, title: "Imports", body: "Files or pasted text are used to extract your events, then discarded after processing." },
    { icon: MapPinned, title: "Location", body: "Only used when you allow commute, maps, or leave-by help. Fasti does not build a location history." },
    { icon: Cloud, title: "Sync", body: "Your schedule stays on this device unless you choose cloud backup or calendar sync." },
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
          <div className="text-[15px] font-bold">We value transparency</div>
          <p className="text-[12px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>
            By entering Fasti you agree to our{" "}
            <a className="font-semibold" style={{ color: "var(--accent-soft)" }} href="https://getfasti.com/terms" target="_blank" rel="noreferrer">
              Terms <ExternalLink size={11} className="inline -mt-0.5" />
            </a>{" "}
            and{" "}
            <a className="font-semibold" style={{ color: "var(--accent-soft)" }} href="https://getfasti.com/privacy" target="_blank" rel="noreferrer">
              Privacy Policy <ExternalLink size={11} className="inline -mt-0.5" />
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

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl p-4 text-center" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
      <div className="text-[24px] font-bold" style={{ color: "var(--accent-soft)" }}>{value}</div>
      <div className="text-[11px] uppercase tracking-[0.14em] font-bold mt-1" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

function ChoiceCard({ emoji, label, active, delay, onClick }: { emoji: string; label: string; active: boolean; delay: number; onClick: () => void }) {
  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay }}>
      <Tap haptic="none" onClick={onClick} ariaPressed={active} className="w-full flex items-center gap-3 p-4 rounded-2xl text-left"
        style={{ background: active ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--card)", border: `1.5px solid ${active ? "var(--accent)" : "var(--card-border)"}` }}>
        <span className="text-2xl shrink-0">{emoji}</span>
        <span className="flex-1 text-[15px] font-semibold">{label}</span>
        <span className="w-6 h-6 rounded-full flex items-center justify-center shrink-0" style={{ background: active ? "var(--grad)" : "var(--fill-2)" }}>
          {active && <Check size={14} color="#fff" strokeWidth={3} />}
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

function Headline({ title, sub }: { title: string; sub: string }) {
  return (
    <div>
      <h1 className="text-[28px] font-bold leading-[1.15] tracking-tight">{title}</h1>
      <p className="mt-3 text-[15px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
        {sub}
      </p>
    </div>
  );
}

/** A single value beat: a calm visual on top, then eyebrow → title → one sentence.
 *  Visual-first, copy-light — the page should read in a glance. */
function StoryPage({ eyebrow, title, body, children }: { eyebrow: string; title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center pt-1">
      <motion.div initial={{ opacity: 0, scale: 0.97, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ ...spring, delay: 0.04 }} className="w-full">
        {children}
      </motion.div>
      <div className="text-[11px] font-bold uppercase tracking-[0.18em] mt-9 mb-3" style={{ color: "var(--accent-soft)" }}>{eyebrow}</div>
      <h1 className="text-[27px] font-bold leading-[1.1] tracking-tight max-w-[18.5rem] text-balance break-words">{title}</h1>
      <p className="mt-3.5 text-[15px] leading-relaxed max-w-[20rem]" style={{ color: "var(--text-dim)" }}>{body}</p>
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
          animate={{ top: ["-20%", "100%"] }}
          transition={{ repeat: Infinity, duration: 2.4, ease: "easeInOut" }}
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
  return (
    <div className="w-full max-w-[18rem] mx-auto space-y-2.5">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.15 }}
        className="rounded-2xl p-3.5 text-left relative overflow-hidden"
        style={{ background: "linear-gradient(145deg, color-mix(in srgb, var(--accent) 18%, var(--bg-soft)), color-mix(in srgb, var(--accent) 6%, var(--bg)))", border: "1px solid color-mix(in srgb, var(--accent) 45%, var(--card-border))" }}>
        <div className="text-[9.5px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}>Up next · 9:00</div>
        <div className="text-[15px] font-bold mt-0.5">Biology — Lecture</div>
        <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>Cedar Hall · Room B12</div>
      </motion.div>
      <div className="grid grid-cols-2 gap-2.5">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.3 }}
          className="rounded-2xl p-2.5 flex items-center gap-2" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
          <span className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}><Navigation size={14} color="var(--accent-soft)" /></span>
          <span className="text-left min-w-0"><span className="block text-[11.5px] font-bold leading-tight">Leave by 8:38</span><span className="block text-[9.5px]" style={{ color: "var(--text-dim)" }}>12 min away</span></span>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.42 }}
          className="rounded-2xl p-2.5 flex items-center gap-2" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
          <span className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}><Bell size={14} color="var(--accent-soft)" /></span>
          <span className="text-left min-w-0"><span className="block text-[11.5px] font-bold leading-tight">Bring lab coat</span><span className="block text-[9.5px]" style={{ color: "var(--text-dim)" }}>reminder set</span></span>
        </motion.div>
      </div>
    </div>
  );
}

/** Three glanceable cards: pay forecast, week pulse, weather. */
function StoryAheadVisual() {
  return (
    <div className="w-full max-w-[18.5rem] mx-auto grid grid-cols-2 gap-2.5">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.15 }}
        className="rounded-2xl p-3 text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
        <WalletCards size={15} color="var(--accent-soft)" />
        <div className="text-[17px] font-bold tabular-nums mt-1.5">$418</div>
        <div className="text-[9.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>Next payday · Fri</div>
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.27 }}
        className="rounded-2xl p-3 text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
        <CloudSun size={15} color="var(--accent-soft)" />
        <div className="text-[17px] font-bold tabular-nums mt-1.5">14°</div>
        <div className="text-[9.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>Light rain · 4pm</div>
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.39 }}
        className="col-span-2 rounded-2xl p-3 text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-bold uppercase tracking-wide flex items-center gap-1" style={{ color: "var(--accent-soft)" }}><Activity size={12} /> Week pulse</span>
          <span className="text-[10px] font-semibold" style={{ color: "#ffb454" }}>Wed looks heavy</span>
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

/** Notifications — the one access a base user actually benefits from up front. We ask
 *  for it in plain language and make declining a first-class, no-friction choice. The
 *  things we only need in context (calendar, location) are named, not requested here. */
const PERMISSION_ITEMS: { key: PermKey; icon: typeof Bell; title: string; sub: string }[] = [
  { key: "notifications", icon: BellRing, title: "Notifications", sub: "A nudge before what's next, a ping when an import is ready — only when it's useful." },
  { key: "calendar", icon: CalendarDays, title: "Calendar", sub: "Pull in events you already have and keep your phone calendar in sync." },
  { key: "location", icon: MapPinned, title: "Location", sub: "Powers leave-by times, commute checks, and maps — used only in the moment." },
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

  const notificationsDecided = states.notifications !== "prompt";

  return (
    <div className="flex flex-col items-center text-center pt-2">
      <motion.div initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...spring, delay: 0.05 }}
        className="w-20 h-20 rounded-[24px] flex items-center justify-center mb-6" style={{ background: "var(--grad)", boxShadow: "0 18px 44px -18px color-mix(in srgb, var(--accent) 70%, transparent)" }}>
        <ShieldCheck size={32} color="#fff" />
      </motion.div>
      <h1 className="text-[27px] font-bold leading-[1.1] tracking-tight max-w-[18rem] text-balance">Set up access for Fasti.</h1>
      <p className="mt-3 text-[15px] leading-relaxed max-w-[19.5rem]" style={{ color: "var(--text-dim)" }}>
        These help reminders, calendar sync, maps, and commute checks work from day one. You can change any of them later in Settings.
      </p>

      <div className="mt-6 w-full max-w-[21rem] space-y-2.5">
        {PERMISSION_ITEMS.map(({ key, icon: Icon, title, sub }, i) => {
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
                <span className="block text-[13.5px] font-bold leading-tight">{title}</span>
                <span className="block text-[11.5px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{sub}</span>
              </span>
              {granted ? (
                <span className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "color-mix(in srgb, #4ade80 16%, transparent)" }}>
                  <Check size={15} color="#34d399" strokeWidth={3} />
                </span>
              ) : unavailable ? (
                <span className="shrink-0 text-[11px] font-semibold px-2" style={{ color: "var(--text-dim)" }}>n/a</span>
              ) : key === "notifications" ? (
                <Tap haptic="selection" disabled={!!busy} onClick={() => ask(key)} className="shrink-0 px-3 h-8 rounded-full text-[12.5px] font-bold flex items-center justify-center disabled:opacity-50" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}>
                  {busy === key ? <Spinner size={12} /> : "Enable"}
                </Tap>
              ) : (
                <span className="shrink-0 text-[11px] font-semibold px-2" style={{ color: "var(--text-dim)" }}>In context</span>
              )}
            </motion.div>
          );
        })}
      </div>

      <div className="mt-7 w-full max-w-[21rem]">
        {notificationsDecided ? (
          <PrimaryButton onClick={onDone}>Continue</PrimaryButton>
        ) : (
          <PrimaryButton onClick={enableNotificationsAndContinue} loading={busy === "notifications"}>
            <span className="inline-flex items-center gap-2"><BellRing size={16} /> Enable notifications</span>
          </PrimaryButton>
        )}
        <Tap haptic="light" onClick={onDone} disabled={!!busy} className="w-full text-center py-3 text-sm mt-1 font-semibold disabled:opacity-50" style={{ color: "var(--text-dim)" }}>
          {notificationsDecided ? "Done" : "Not now"}
        </Tap>
      </div>

      {importing && (
        <div className="mt-2 flex items-center gap-2 text-[11.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>
          <Spinner size={12} /> Still reading your schedule in the background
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
