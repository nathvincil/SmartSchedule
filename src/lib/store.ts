import { create } from "zustand";
import { persist } from "zustand/middleware";
import { referenceDeduplicatedStorage } from "./persistStorage";
import dayjs from "dayjs";
import { revisionFingerprint, revisionSourceFingerprint, scheduleFields, SCHEDULE_FIELDS, type ScheduleRevisionPlan } from "./scheduleRevision";
import { sanitizeEventDraft, sanitizeEventEndDate, sanitizeEventTasks, repairEventCollection, type EventRepairResult } from "./eventSanitize";
import { isReceivedSharedProjection, preferredSharedProjection, sharedProjectionSourceKey } from "./sharedEventIdentity";
import { overlapSuggestionKey } from "./relatedCourseEvents";
import { isHighConfidenceDuplicate } from "./eventIdentity";
import { annotateCombinations, sanitizeEventCombinations, sourceKey } from "./eventCombinations";
import type {
  SchedEvent,
  EventCombination,
  Goals,
  Category,
  Persona,
  EventLink,
  LinkKind,
  EventChange,
  ChangeSet,
  AppChangeSet,
  AppChangeSnapshot,
  PlannerAppChange,
  PlannerAppDomain,
  PlannerAppOperation,
  PlannerStructuredFailure,
  PlannerFailureCode,
  CheckIn,
  CheckInAnswers,
  ChatMessage,
  Subscription,
  BillingInterval,
  NotifPrefs,
  InvestmentProfile,
  Expense,
  Debt,
  Goal,
  CalendarSyncPrefs,
  UserProfile,
  BottomDockTab,
  SharedSchedEvent,
  SharedEventLocalOverride,
  ShareViewState,
  SharingConfig,
  Course,
  CourseSource,
  CourseItem,
  CourseItemStatus,
  CourseComponent,
  CoursePriority,
  GradingContract,
  LmsCourseRef,
  LmsItemRef,
  CalMatch,
  WorkProfile,
  RotationCycle,
  Break,
  PomodoroSession,
  PomodoroSettings,
  PomodoroTimerState,
  Badge,
  Flashcard,
  LmsConnection,
} from "./types";
import { validateCourseCategoryResponse } from "./courseCategory";
import { ALL_TERMS, defaultTerm, resolveActiveTerm } from "./terms";
import { ALL_ACCENTS, TIERS, activeEventCount, accentUnlocked, tierCanAddEvents, type Tier, type Accent, type OwnedTheme } from "./tiers";
import { LANGS, detectLang, type Lang } from "./i18n";
import { DEFAULT_INVESTMENT_PROFILE, clampPayCut, safeNonNegative } from "./finance";
import { normalizePaySchedule } from "./pay";
import type { ImportJob, ImportJobMeta, CourseImportJob, FlashcardGenerationJob } from "./importJob";
import { deriveCourseGroups, inferTerm, pickCourseColor } from "./courseSync";
import type { StoreEntitlement } from "./billing";
import { advanceStreakDay, conflictDismissalKeysForKey, type RetentionProgress } from "./retention";
import { calendarIdentityVersion, mergeCalendarHistory } from "./calendarReconciliation";
import { normalizeHexColor } from "./calendarColors";
import { normalizeEventAppearance } from "./eventAppearance";
import { wantsPlannerAppMutation } from "./plannerAppRepair";
import { clearImportReminderOverride, detachReminderImportGroup, pruneImportReminderOverrides, sanitizeReminderImportEvents } from "./reminderGroups";
import type { PeopleHubData } from "./peopleHub";
import { normalizeContactNickname } from "./userFacingText";
import { createPomodoroTimer, DEFAULT_POMODORO_SETTINGS, normalizePomodoroSettings, pause as pausePomodoro, resume as resumePomodoro, skip as skipPomodoro, startSession as startPomodoroSession } from "./pomodoro";
import { notifyReferralPromoExpired, referralPromoExpiry, type ReferralPromoExpiry } from "./referralExpiry";
import { applyFlashcardReview, normalizeFlashcard, normalizeFlashcards } from "./flashcards";
import type { UpNextSourceSelection } from "./upNextFilter";
import { normalizeLmsConnections, type LmsNormalizedCourse } from "./lms";

const MAX_IMPORT_JOBS = 12;
const IMPORT_STALE_MS = 10 * 60 * 1000;
const MAX_CHAT_MESSAGES = 60; // assistant thread cap (well beyond "last 5 exchanges")
const EXPENSE_CATEGORIES = new Set(["food", "groceries", "coffee", "transport", "housing", "bills", "subscription", "shopping", "entertainment", "health", "school", "fun", "other"]);
const INCOME_CATEGORIES = new Set(["wage", "tips", "bonus", "commission", "refund", "sale", "gift", "other"]);
const RECURRING_OPTIONS = new Set(["none", "daily", "weekly", "biweekly", "monthly"]);
const DEBT_KINDS = new Set(["credit_card", "line_of_credit", "loan", "friend", "other"]);
const PLAN_RANK: Record<Tier, number> = { free: 0, plus: 1, pro: 2 };

function sanitizeChatMessages(messages: ChatMessage[]): ChatMessage[] {
  const settled = asArray<ChatMessage>(messages)
    .filter((m) => !m.pending && m.text.trim())
    .slice(-MAX_CHAT_MESSAGES);
  return settled.map((m, index) => {
    const previous = settled[index - 1];
    const unconfirmedAppSuccess =
      m.role === "assistant" &&
      !m.changeSetId &&
      !m.appChangeSetId &&
      !m.upsell &&
      previous?.role === "user" &&
      wantsPlannerAppMutation(previous.text) &&
      /\b(added|updated|changed|logged|recorded|made|all set|done)\b/i.test(m.text) &&
      /\b(expense|expenses|subscription|subscriptions|payment|payments|money|workspace|course|courses|theme|settings|app)\b/i.test(m.text);
    if (!unconfirmedAppSuccess) return m;
    return {
      ...m,
      text: "That previous Planner reply did not include a confirmed app update, so I did not keep it as completed. Send it again and I will only confirm after the app creates the revert card.",
    };
  });
}

let persistedChatCache: { input: ChatMessage[]; result: ChatMessage[] } | null = null;
function persistedChatMessages(messages: ChatMessage[]): ChatMessage[] {
  if (persistedChatCache?.input === messages) return persistedChatCache.result;
  const sanitized = sanitizeChatMessages(messages);
  const previous = persistedChatCache?.result;
  const result = previous && previous.length === sanitized.length && previous.every((message, index) => message === sanitized[index])
    ? previous : sanitized;
  persistedChatCache = { input: messages, result };
  return result;
}

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function uniq<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

function roundMoney(n: number) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function nextUpdatedAt(previous?: number) {
  const prior = typeof previous === "number" && Number.isFinite(previous) ? previous : 0;
  return Math.max(Date.now(), prior + 1);
}

function nextAccountPrefsUpdatedAt(state: Pick<State, "accountPrefsUpdatedAt">): number {
  return nextUpdatedAt(state.accountPrefsUpdatedAt);
}

function clampPercent(n: number | null | undefined) {
  return Math.max(0, Math.min(100, safeNonNegative(n)));
}

function clampYears(n: number | null | undefined) {
  return Math.max(0, Math.min(80, safeNonNegative(n)));
}

function sanitizeExpense(e: Expense): Expense {
  const flow = e.flow === "income" ? "income" : "expense";
  const validCats = flow === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const fallbackCategory = flow === "income" ? "wage" : "other";
  const date = dayjs(e.date).isValid() ? dayjs(e.date).format("YYYY-MM-DD") : dayjs().format("YYYY-MM-DD");
  const recurring = RECURRING_OPTIONS.has(e.recurring || "none") ? e.recurring || "none" : "none";
  return {
    ...e,
    title: e.title?.trim() || (flow === "income" ? "Income" : "Expense"),
    amount: roundMoney(safeNonNegative(e.amount)),
    category: (validCats.has(String(e.category)) ? e.category : fallbackCategory) as Expense["category"],
    date,
    recurring,
    flow,
  };
}

function sanitizeDebt(d: Debt): Debt {
  return {
    ...d,
    kind: (DEBT_KINDS.has(d.kind) ? d.kind : "other") as Debt["kind"],
    name: d.name?.trim() || "Debt",
    balance: roundMoney(safeNonNegative(d.balance)),
    apr: d.apr == null ? undefined : roundMoney(Math.min(100, safeNonNegative(d.apr))),
    minPayment: d.minPayment == null ? undefined : roundMoney(safeNonNegative(d.minPayment)),
    monthlyBudget: d.monthlyBudget == null ? undefined : roundMoney(safeNonNegative(d.monthlyBudget)),
    createdAt: Number.isFinite(d.createdAt) ? d.createdAt : Date.now(),
    updatedAt: Number.isFinite(d.updatedAt) ? d.updatedAt : Date.now(),
  };
}

export function normalizeInvestmentProfile(profile: InvestmentProfile): InvestmentProfile {
  const payRegion = ["auto", "quebec", "canada", "us", "other"].includes(profile.payRegion || "auto") ? profile.payRegion || "auto" : "auto";
  const workProfiles = (profile.workProfiles || []).map((job, i) => ({
    ...job,
    id: job.id || uid(),
    name: job.name?.trim() || `Job ${i + 1}`,
    color: job.color || "#5b8cff",
    wage: job.wage == null ? undefined : roundMoney(safeNonNegative(job.wage)),
    sourceLabels: uniq((job.sourceLabels || []).map((label) => label.trim()).filter(Boolean)),
    active: job.active !== false,
  }));
  return {
    ...DEFAULT_INVESTMENT_PROFILE,
    ...profile,
    currentWealth: roundMoney(safeNonNegative(profile.currentWealth)),
    payRegion,
    customPayCutPct: profile.customPayCutPct == null ? undefined : roundMoney(clampPayCut(profile.customPayCutPct)),
    payImportLabels: uniq((profile.payImportLabels || []).map((label) => label.trim()).filter(Boolean)),
    workProfiles,
    investPayPct: roundMoney(clampPercent(profile.investPayPct)),
    investCommissionPct: roundMoney(clampPercent(profile.investCommissionPct)),
    annualReturnPct: roundMoney(clampPercent(profile.annualReturnPct)),
    years: roundMoney(clampYears(profile.years)),
  };
}

/** Event ids created by assistant batches (chat / game plan / check-in) — the link
 * detector skips these so it only nudges on intentional manual adds. */
export const aiAddedIds = new Set<string>();
const monthKey = () => dayjs().format("YYYY-MM");

export interface Usage {
  month: string;
  uploads: number;
  aiAsks: number;
  performanceInsights: number;
}

export type MapsProvider = "auto" | "apple" | "google";

export interface Comment {
  id: string;
  text: string;
  author: "you" | "ai";
  ts: number; // epoch ms
}

interface State {
  onboarded: boolean;
  onboardedAt: number | null;
  areas: Category[];
  persona: Persona;
  userProfile: UserProfile;
  goals: Goals;
  events: SchedEvent[];
  rotationCycles: RotationCycle[];
  breaks: Break[];
  pomodoroSettings: PomodoroSettings;
  pomodoroTimer: PomodoroTimerState;
  pomodoroSessions: PomodoroSession[];
  sharedEvents: Record<string, SharedSchedEvent>;
  /** Recipient-only appearance overrides; never sent as shared event mutations. */
  sharedEventLocalOverrides: Record<string, SharedEventLocalOverride>;
  shareView: ShareViewState;
  /** Private aliases keyed by the other person's stable account uid. */
  contactNicknames: Record<string, string>;
  expenses: Expense[];
  debts: Debt[];
  userGoals: Goal[];
  importJobs: ImportJob[];
  cancelledImportJobIds: string[]; // recently deleted imports; guards late background results
  courses: Course[];
  courseSources: CourseSource[];
  courseItems: CourseItem[];
  lmsConnections: LmsConnection[];
  flashcards: Flashcard[];
  earnedBadges: Badge[];
  courseImports: CourseImportJob[]; // background syllabus reads in progress / recently done
  flashcardGenerationJobs: FlashcardGenerationJob[]; // transient background study-deck requests
  pendingCalMatches: CalMatch[]; // calendar-sync look-alikes awaiting a merge decision (transient)
  eventCombinations: EventCombination[];
  combineEvents: (events: SchedEvent[], allOccurrences?: boolean) => void;
  separateEvents: (groupIds: string[]) => void;
  applyScheduleRevision: (plan: ScheduleRevisionPlan, selected: number[]) => "applied" | "stale" | "limit";
  dismissedMatchKeys: string[]; // pairKeys the user chose to keep separate (transient)
  calendarMatchUndo?: { match: CalMatch; before: SchedEvent[]; after: SchedEvent[]; sharedBefore?: SharedSchedEvent; sharedAfter?: SharedSchedEvent; linksBefore: EventLink[]; linksAfter: EventLink[] };
  mutedChatIds: string[]; // chat thread ids the user muted (no local notifications, badge dot still shows)
  // preferences
  tier: Tier;
  language: Lang;
  languageAuto: boolean; // when true, follow device locale + detected region
  temperatureUnit: "celsius" | "fahrenheit";
  themeMode: "light" | "dark" | "system";
  accent: Accent;
  /** Permanent one-time theme unlocks. Subscription tiers still unlock themes
   * through the normal tier policy without writing them into this list. */
  ownedThemes: OwnedTheme[];
  /** Server-verified contributor reward. It is deliberately account-scoped and
   * refreshed from the feedback API after every authenticated sign-in. */
  cofounderThemeGrantedAt: number | null;
  /** Firebase uid that the verified contributor reward belongs to. */
  cofounderThemeAccountUid: string | null;
  cofounderThemeAnnouncedAt: number | null;
  mapsProvider: MapsProvider;
  soundEffectsEnabled: boolean;
  /** Whether Fasti may publish native Home/Lock Screen widgets and Live Activities. */
  lockScreenWidgetsEnabled: boolean;
  /** Days when the upcoming-event Lock Screen Live Activity may appear. */
  eventLiveActivityEnabled: boolean;
  eventLiveActivityWeekdaysEnabled: boolean;
  eventLiveActivityWeekendsEnabled: boolean;
  /** Monotonic revision for account-scoped preferences. It lets cloud restore pick
   * the newest settings without treating native permissions as portable. */
  accountPrefsUpdatedAt: number;
  usage: Usage;
  comments: Comment[];
  links: EventLink[];
  history: ChangeSet[];
  appHistory: AppChangeSet[];
  syllabi: Record<string, string>; // course name (lowercased) → syllabus text
  checkIns: CheckIn[];
  chatMessages: ChatMessage[]; // persisted assistant conversation thread
  subscription: Subscription | null;
  notifPrefs: NotifPrefs;
  calendarSync: CalendarSyncPrefs;
  investmentProfile: InvestmentProfile;
  featurePrompts: Record<string, boolean>;
  retention: RetentionProgress;
  lastOpenedAt: number | null; // last app-open (drives the lapsed win-back notification)
  whatsNewEnabled: boolean; // account preference: update/discovery cards may be disabled without losing read state
  whatsNewLastShownDate: string | null; // local calendar day; the discovery card appears once per day
  widgetOrder: string[]; // enabled widget ids, in display order
  todayCards: string[]; // which cards show on the Today tab, in order (customized via Widgets tab)
  todayCardsVersion: number; // one-time layout migrations without re-adding cards the user deliberately hid
  /** Source selection for the Today tab's event filter. `null` means All. */
  todaySourceSelection: UpNextSourceSelection;
  tourSeen: boolean; // first-run product-tour prompt has been shown/answered once
  seenFlows: Record<string, boolean>; // guided-tour flow ids the user has completed (for Guide badges)
  pendingImportDemo: boolean; // tour deferred the import walkthrough; run it when the import is ready
  bottomTabs: BottomDockTab[]; // user-customized main bottom dock tabs
  peopleDockDefaultApplied: boolean; // one-time migration marker for making People visible on untouched docks
  bottomDockForcedResetApplied: boolean; // one-time UNCONDITIONAL reset of the dock to the current default layout
  activeTerm: string; // academic term scoping the workspace/grades/GPA views; "" = all terms
  activeTermInitialized: boolean; // false until we've defaulted an existing install to its newest term
  confirmedTerms: string[]; // semesters the user has accepted/corrected, so the import guess is never re-suggested
  customTerms: string[]; // semesters the user created by hand; kept so a brand-new, empty term stays selectable
  collapsedSettingsSections: string[]; // Settings screen section ids the user has minimized
  settingsSectionDefaultsApplied: boolean; // protects a deliberate expanded/collapsed layout after the compact default ships
  collapsedMoneyCategories: string[]; // Money screen section ids the user has minimized
  sharingConfig: SharingConfig | null; // remote sharing/chat rollout flags, stale-ok cached
  sharingConfigFetchedAt: number | null;
  mapsSheetLocation: string | null; // transient (not persisted)
  retentionLaunchActionId: string | null; // transient notification/action deep link
  peopleActivityCount: number; // transient (not persisted): pending requests/offers + unread chats, for the People tab dot
  /** Stable read watermark for Hub notifications. The underlying queues remain transient,
   * but this watermark persists so revisiting the app does not resurrect already-seen work. */
  hubSeenNotificationKeys: string[];
  hubSeenPeopleActivityCount: number;
  peopleHubData: PeopleHubData | null; // transient (not persisted): reactive mirror of peopleHub.ts's cache, so real-time listeners can push updates to mounted screens
  // actions
  setPeopleActivityCount: (n: number, options?: { authoritative?: boolean }) => void;
  markHubNotificationsSeen: () => void;
  resetHubNotificationReadState: () => void;
  setPeopleHubData: (data: PeopleHubData) => void;
  setContactNickname: (uid: string, nickname: string) => void;
  completeOnboarding: (areas: Category[], goals: Partial<Goals>, persona?: Persona, profile?: UserProfile) => void;
  setUserProfile: (profile: Partial<UserProfile>) => void;
  setGoals: (g: Partial<Goals>) => void;
  addRotationCycle: (cycle: Omit<RotationCycle, "id">) => string;
  updateRotationCycle: (id: string, patch: Partial<Omit<RotationCycle, "id">>) => void;
  deleteRotationCycle: (id: string) => void;
  addBreak: (item: Omit<Break, "id">) => string;
  updateBreak: (id: string, patch: Partial<Omit<Break, "id">>) => void;
  deleteBreak: (id: string) => void;
  setPomodoroSettings: (patch: Partial<PomodoroSettings>) => void;
  setPomodoroTimer: (timer: PomodoroTimerState) => void;
  addPomodoroSession: (session: Omit<PomodoroSession, "id">) => string;
  addEvent: (e: Omit<SchedEvent, "id">) => string | null;
  addEvents: (es: Omit<SchedEvent, "id">[], options?: { bypassActiveEventLimit?: boolean }) => void;
  addImportJob: (meta: ImportJobMeta) => string;
  updateImportJob: (id: string, patch: Partial<ImportJob>) => void;
  removeImportJob: (id: string) => void;
  /** Promote an existing single-schedule import (A) to a rotating set when the user
   *  attaches a B (or C). Updates the parent's metadata AND patches every event it
   *  produced with the new cycle step + offset so A's existing events skip B/C weeks. */
  applyImportRotation: (parentId: string, opts: { rotationCount: 2 | 3; rotationWeeks: 1 | 2 }) => void;
  failStaleImports: () => void; // mark old non-resumable "uploading" jobs as errored on launch
  addCourse: (course: Omit<Course, "id" | "createdAt" | "updatedAt">) => string;
  updateCourse: (id: string, patch: Partial<Course>) => void;
  deleteCourse: (id: string) => void;
  addCourseSource: (source: Omit<CourseSource, "id" | "createdAt">) => string;
  updateCourseSource: (id: string, patch: Partial<CourseSource>) => void;
  deleteCourseSource: (id: string) => void;
  addCourseItems: (items: Omit<CourseItem, "id" | "createdAt">[]) => string[];
  setLmsConnections: (connections: LmsConnection[]) => void;
  /** Merge one normalized school-platform course into an existing course, or create it when no
   * target is supplied. Provider-owned fields are refreshed; user-authored fields are retained. */
  importLmsCourse: (connection: LmsConnection, incoming: LmsNormalizedCourse, targetCourseId?: string) => string | null;
  updateCourseItem: (id: string, patch: Partial<CourseItem>) => void;
  recordEarnedBadges: (badges: Badge[]) => void;
  deleteCourseItem: (id: string) => void;
  addFlashcards: (cards: Flashcard[]) => void;
  updateFlashcard: (id: string, patch: Partial<Flashcard>) => void;
  reviewFlashcard: (id: string, correct: boolean, reviewedAt?: number) => void;
  addCourseImport: (meta: { courseId: string; sourceId?: string; courseLabel: string }) => string;
  updateCourseImport: (id: string, patch: Partial<CourseImportJob>) => void;
  dismissCourseImport: (id: string) => void;
  addFlashcardGenerationJob: (meta: Omit<FlashcardGenerationJob, "id" | "status" | "createdAt">) => string;
  updateFlashcardGenerationJob: (id: string, patch: Partial<FlashcardGenerationJob>) => void;
  dismissFlashcardGenerationJob: (id: string) => void;
  addCalMatches: (matches: CalMatch[]) => void;
  resolveCalMatch: (id: string, keep: "mine" | "theirs" | "both") => void;
  undoCalMatch: () => void;
  finishCalMatch: () => void;
  dedupeContentEvents: () => void;
  markCourseItems: (ids: string[], status: CourseItemStatus) => void;
  linkCourseItemEvents: (itemId: string, eventIds: string[]) => void;
  syncCoursesFromSchedule: (eventIds?: string[]) => void; // auto-derive/link courses from school events

  updateEvent: (id: string, patch: Partial<SchedEvent>) => void;
  setSharedEventLocalColor: (shareId: string, eventId: string, color?: string) => void;
  setSharedEvents: (events: SharedSchedEvent[]) => void;
  updateSharedEventDeviceState: (shareId: string, eventId: string, patch: Partial<SchedEvent>) => void;
  queueSharedEventDeviceLinkCleanup: (shareId: string, eventId: string) => void;
  removeSharedEvents: (keys: string[]) => void;
  toggleShareHidden: (scope: "share" | "event", id: string, hidden?: boolean) => void;
  toggleShareOwnerHidden: (ownerUid: string, hidden?: boolean) => void;
  setShareCategoryFilter: (categories: Category[]) => void;
  deleteEvent: (id: string, opts?: { localOnly?: boolean }) => void;
  deleteEventsByImportJob: (jobId: string, fallbackLabel?: string) => void;
  deleteEventsByImportLabel: (label: string) => void;
  clearImportReminderGroup: (label: string) => void;
  addDebt: (d: Omit<Debt, "id" | "createdAt" | "updatedAt">) => string;
  updateDebt: (id: string, patch: Partial<Debt>) => void;
  deleteDebt: (id: string) => void;
  addExpense: (e: Omit<Expense, "id">) => string;
  updateExpense: (id: string, patch: Partial<Expense>) => void;
  deleteExpense: (id: string) => void;
  addUserGoal: (g: Omit<Goal, "id" | "createdAt">) => string;
  updateUserGoal: (id: string, patch: Partial<Goal>) => void;
  deleteUserGoal: (id: string) => void;
  contributeToGoal: (id: string, amount: number) => void;
  setTier: (t: Tier) => void;
  /** Apply a tier verified by the signed-in account API (custom claims, webhook
   * cache, or another trusted server-side grant). Store purchases remain valid
   * when they outrank this account grant.
   *
   * The preservation flag is only for the short native account-to-store
   * reconciliation handoff. It keeps the last verified theme visible until
   * RevenueCat returns the definitive entitlement for this account. */
  applyAccountEntitlement: (
    tier: Tier,
    options?: { preserveThemeUntilStoreVerification?: boolean },
  ) => void;
  /** Review/promo access grant — unlocks all features for a window, reverting on expiry.
   *  `kind` distinguishes the review code (which also confers admin powers) from referral/beta
   *  rewards (Pro features only, NEVER admin). Absent kind = review, preserving old behavior. */
  promo: { until: number; priorTier: Tier; kind?: "review" | "referral" | "beta" } | null;
  applyPromoGrant: (days: number, kind?: "review" | "referral" | "beta") => void;
  applyPromoGrantUntil: (until: number, kind?: "review" | "referral" | "beta") => void;
  applyStoreEntitlement: (entitlement: StoreEntitlement) => void;
  syncStoreEntitlement: (opts?: { force?: boolean }) => Promise<Tier>;
  subscribe: (tier: "plus" | "pro", interval: BillingInterval) => void;
  changeInterval: (interval: BillingInterval) => void;
  cancelSubscription: (reason?: string) => void;
  reconcileBilling: () => void; // roll renewal dates / downgrade on expiry
  setNotifPrefs: (p: Partial<NotifPrefs>) => void;
  setLockScreenWidgetsEnabled: (enabled: boolean) => void;
  setEventLiveActivityDays: (patch: { weekdays?: boolean; weekends?: boolean }) => void;
  setEventLiveActivityEnabled: (enabled: boolean) => void;
  setCalendarSync: (p: Partial<CalendarSyncPrefs>) => void;
  setInvestmentProfile: (p: Partial<InvestmentProfile>) => void;
  dismissFeaturePrompt: (key: string) => void;
  markRetentionAction: (id: string) => void;
  dismissRetentionAction: (id: string) => void;
  snoozeConflictAlert: (key: string, until?: number) => void;
  neverAskConflictAgain: (key: string) => void;
  discardOverlapSuggestion: (first: SchedEvent, second: SchedEvent) => void;
  dismissLaunchWeekForToday: () => void;
  touchRetentionDay: () => void;
  setRetentionLaunchAction: (id: string | null) => void;
  setWhatsNewEnabled: (enabled: boolean) => void;
  markWhatsNewShown: (date?: string) => void;
  setWidgetOrder: (ids: string[]) => void;
  setTodayCards: (ids: string[]) => void;
  setTodaySourceSelection: (selection: UpNextSourceSelection) => void;
  setTourSeen: (v: boolean) => void;
  markFlowSeen: (id: string) => void;
  setPendingImportDemo: (v: boolean) => void;
  setBottomTabs: (ids: BottomDockTab[]) => void;
  setActiveTerm: (term: string) => void;
  confirmTermSuggestion: (args: { courseIds: string[]; suggestedTerm: string; chosenTerm: string }) => void;
  addCustomTerm: (term: string) => void;
  toggleSettingsSection: (id: string) => void;
  toggleMoneyCategory: (id: string) => void;
  toggleChatMute: (chatId: string) => void;
  setSharingConfig: (config: SharingConfig | null, fetchedAt?: number | null) => void;
  setLanguage: (l: Lang) => void;
  setTemperatureUnit: (unit: "celsius" | "fahrenheit") => void;
  setLanguageAuto: (enabled: boolean) => void;
  syncLanguageFromDevice: (region?: string | null) => void;
  setThemeMode: (m: "light" | "dark" | "system") => void;
  setAccent: (a: Accent) => void;
  setOwnedThemes: (themes: OwnedTheme[]) => void;
  setCofounderThemeReward: (grantedAt: number | null, accountUid?: string | null) => void;
  markCofounderThemeAnnounced: (grantedAt?: number) => void;
  setMapsProvider: (m: MapsProvider) => void;
  setSoundEffectsEnabled: (enabled: boolean) => void;
  bumpUploads: (n?: number) => void;
  bumpAiAsks: () => void;
  bumpPerformanceInsights: () => void;
  freshUsage: () => Usage; // month-aware (returns zeroed usage if month rolled over)
  addComment: (text: string, author: "you" | "ai") => void;
  deleteComment: (id: string) => void;
  addLink: (dependentId: string, prerequisiteId: string, kind: LinkKind, by: "ai" | "user", reason?: string) => void;
  removeLink: (id: string) => void;
  openMaps: (location: string) => void;
  closeMaps: () => void;
  applyChanges: (changes: EventChange[], label: string) => ChangeSet;
  undoChangeSet: (id: string) => void;
  /** Re-applies a reverted calendar change when nothing in its affected window changed since. */
  redoChangeSet: (id: string) => boolean;
  applyAppChanges: (changes: PlannerAppChange[], label: string) => { set: AppChangeSet | null; failures: string[]; applied: Array<{ domain: string; id?: string }>; failedOps: PlannerStructuredFailure[] };
  previewAppChanges: (changes: PlannerAppChange[], label: string) => AppChangeSet | null;
  undoAppChangeSet: (id: string) => void;
  setSyllabus: (course: string, text: string) => void;
  addCheckIn: (date: string, answers: CheckInAnswers) => void;
  addChatMessages: (msgs: ChatMessage[]) => void;
  updateChatMessage: (id: string, patch: Partial<ChatMessage>) => void;
  clearChat: () => void;
  reset: () => void;
}

export function importJobNeedsHubAttention(job: ImportJob): boolean {
  return !job.accepted && !job.dismissed && (job.status === "ready" || job.status === "error");
}

export function courseImportNeedsHubAttention(job: CourseImportJob): boolean {
  return !job.dismissed && (job.status === "done" || job.status === "error");
}

export function flashcardGenerationNeedsHubAttention(job: FlashcardGenerationJob): boolean {
  return !job.dismissed && (job.status === "done" || job.status === "error");
}

type HubAttentionSources = Pick<State, "peopleActivityCount" | "importJobs" | "courseImports" | "flashcardGenerationJobs" | "pendingCalMatches" | "retentionLaunchActionId">;
type HubAttentionState = HubAttentionSources & Partial<Pick<State, "hubSeenNotificationKeys" | "hubSeenPeopleActivityCount">>;

/** Keys for settled, actionable Hub items. In-progress work must not look like a notification. */
export function hubAttentionSourceKeys(state: HubAttentionSources): string[] {
  const keys = [
    ...state.importJobs.filter(importJobNeedsHubAttention).map((job) => `import:${job.id}:${job.status}:${job.createdAt}`),
    ...state.courseImports.filter(courseImportNeedsHubAttention).map((job) => `course:${job.id}:${job.status}:${job.createdAt}`),
    ...state.flashcardGenerationJobs.filter(flashcardGenerationNeedsHubAttention).map((job) => `flashcards:${job.id}:${job.status}:${job.createdAt}`),
    // pairKey is the durable identity for a reconciliation prompt; the UI id can
    // be regenerated when a native calendar projection is rebuilt.
    ...state.pendingCalMatches.map((match) => `calendar:${match.pairKey}`),
    ...(state.retentionLaunchActionId ? [`retention:${state.retentionLaunchActionId}`] : []),
  ];
  return Array.from(new Set(keys));
}

let unseenHubCountCache: { inputs: unknown[]; keys: string[]; counts: Map<string, number> } | null = null;
export function hubUnseenSourceCount(state: HubAttentionState, prefixes?: readonly string[]): number {
  const inputs = [state.importJobs, state.courseImports, state.flashcardGenerationJobs, state.pendingCalMatches,
    state.retentionLaunchActionId, state.hubSeenNotificationKeys];
  let cache = unseenHubCountCache;
  if (!cache || !inputs.every((input, index) => input === cache!.inputs[index])) {
    const seenKeys = new Set(state.hubSeenNotificationKeys || []);
    cache = { inputs, keys: hubAttentionSourceKeys(state).filter((key) => !seenKeys.has(key)), counts: new Map() };
    unseenHubCountCache = cache;
  }
  if (!prefixes?.length) return cache.keys.length;
  const key = JSON.stringify(prefixes);
  const previous = cache.counts.get(key);
  if (previous !== undefined) return previous;
  const count = cache.keys.filter((source) => prefixes.some((prefix) => source.startsWith(prefix))).length;
  if (cache.counts.size >= 100) cache.counts.clear();
  cache.counts.set(key, count);
  return count;
}

export function hubUnseenPeopleActivityCount(state: Pick<State, "peopleActivityCount"> & Partial<Pick<State, "hubSeenPeopleActivityCount">>): number {
  const peopleActivityCount = Math.max(0, Math.trunc(Number(state.peopleActivityCount) || 0));
  // Hub is an entry point, not the read action for a conversation. Chat badges
  // clear when the thread is opened/read in People, just like a messenger app.
  return peopleActivityCount;
}

/**
 * Reconciles the People activity read watermark with a count update. Startup
 * resets are intentionally non-authoritative: they must not erase a persisted
 * read watermark before the inbox snapshot has loaded.
 */
export function reconcileHubPeopleReadWatermark(currentSeen: number, activityCount: number, authoritative = false): number {
  const seen = Math.max(0, Math.trunc(Number(currentSeen) || 0));
  const count = Math.max(0, Math.trunc(Number(activityCount) || 0));
  return authoritative ? Math.min(seen, count) : seen;
}

/** One source of truth for the Hub badge: only unseen, settled attention is counted. */
export function hubAttentionCount(state: HubAttentionState): number {
  return hubUnseenSourceCount(state) + hubUnseenPeopleActivityCount(state);
}

const DEFAULT_GOALS: Goals = {
  sleepTarget: 7.5,
  maxWorkHours: 24,
  studyTarget: 20,
  wage: 17.5,
  commuteBuffer: 30,
  commuteMethod: "transit",
};

const DEFAULT_RETENTION: RetentionProgress = {
  completedActionIds: [],
  dismissedActionIds: [],
  streakDates: [],
  streakFreezeDates: [],
  conflictReminders: {},
  conflictNeverAsk: [],
  launchWeekDismissedDate: undefined,
};
const DEFAULT_NOTIF_PREFS: NotifPrefs = { enabled: false, eventReminders: true, leadMinutes: 30, dailyCheckin: true, checkinHour: 20, morningSummary: false, summaryHour: 7, predayReminders: true, predayHour: 20 };
const DEFAULT_CALENDAR_SYNC: CalendarSyncPrefs = { enabled: false, auto: true, lastSync: null };
const DEFAULT_SHARE_VIEW: ShareViewState = { hiddenShareIds: [], hiddenEventIds: [], hiddenOwnerUids: [], categories: [] };
// Keep the frequently-needed account, permission, notification, and calendar controls
// in reach while letting the long tail of Settings start as a calm, scannable list.
const DEFAULT_COLLAPSED_SETTINGS_SECTIONS = [
  "referral",
  "guide",
  "bottomBar",
  "socialProfile",
  "presets",
  "personalization",
  "appearance",
  "feedback",
  "maps",
  "language",
  "about",
  "devTierOverride",
  "devBilling",
];
const DEFAULT_WIDGET_ORDER = ["health", "today", "next", "ring", "study", "ask"];
// Toggleable cards on the Today tab, in display order (structural bits like the header and the
// event list are always shown and not listed here). Customized from the Widgets tab.
export const ALL_TODAY_CARDS = ["launch", "ring", "upnext", "money", "weekhealth", "pay", "study", "tips", "goals", "review", "pomodoro"] as const;
export const TODAY_CARDS_VERSION = 5;
const LEGACY_DEFAULT_TODAY_CARDS = ["launch", "ring", "upnext", "tips", "goals"];
// Keep the first-run Today layer focused on the product promise: what comes next,
// then one useful insight. Additional cards remain available from Widgets.
const DEFAULT_TODAY_CARDS = ["upnext", "launch"];
function sanitizeTodayCards(ids?: string[]): string[] {
  if (!Array.isArray(ids)) return DEFAULT_TODAY_CARDS; // absent → default; an empty array is respected
  const normalizedIds = ids.map((id) => id === "commute" ? "upnext" : id);
  return uniq(normalizedIds.filter((id) => (ALL_TODAY_CARDS as readonly string[]).includes(id)));
}
export function migrateTodayCards(ids: string[] | undefined, version = 1): string[] {
  // Preserve a user's old leave-by choice by replacing the former standalone commute
  // card with Up next at the same position. Up next now owns that subsection.
  const cards = sanitizeTodayCards(ids);
  // The old five-card array was the shipped default, not a user choice. Check
  // it before the v1 migration, which used to prepend Launch Week again.
  if (version < TODAY_CARDS_VERSION && cards.length === LEGACY_DEFAULT_TODAY_CARDS.length && cards.every((id, index) => id === LEGACY_DEFAULT_TODAY_CARDS[index])) return DEFAULT_TODAY_CARDS;
  // Also repair the compact default that briefly shipped with Launch Week first.
  if (version < TODAY_CARDS_VERSION && cards.length === 2 && cards[0] === "launch" && cards[1] === "upnext") return DEFAULT_TODAY_CARDS;
  if (version >= TODAY_CARDS_VERSION) return cards;
  // Launch Week used to be a structural card that every existing user saw. Put it
  // into their widget layout once, then let future saves preserve a deliberate hide.
  if (version < 2) return uniq(["launch", ...cards]);
  // Version 2 briefly exposed commute as a separate card. The replacement above keeps
  // the rest of the layout intact without resetting any other ordering or visibility choices.
  return cards;
}
const VALID_TIERS = new Set<Tier>(["free", "plus", "pro"]);
let storeEntitlementSyncInFlight: Promise<Tier> | null = null;

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value : [];
}

function normalizeRotationCycle(value: Partial<RotationCycle>, fallbackId = uid()): RotationCycle | null {
  const id = typeof value.id === "string" && value.id.trim() ? value.id.trim().slice(0, 120) : fallbackId;
  const name = typeof value.name === "string" ? value.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  const dayLabels = asArray<string>(value.dayLabels)
    .map((label) => typeof label === "string" ? label.trim().replace(/\s+/g, " ").slice(0, 40) : "")
    .filter(Boolean)
    .slice(0, 12);
  const anchorDate = typeof value.anchorDate === "string" && dayjs(value.anchorDate).isValid()
    ? dayjs(value.anchorDate).format("YYYY-MM-DD")
    : "";
  if (!name || !dayLabels.length || !anchorDate) return null;
  const skipDates = uniq(asArray<string>(value.skipDates)
    .filter((date) => typeof date === "string" && dayjs(date).isValid())
    .map((date) => dayjs(date).format("YYYY-MM-DD")))
    .slice(0, 500);
  return { id, name, dayLabels, anchorDate, skipWeekends: value.skipWeekends !== false, ...(skipDates.length ? { skipDates } : {}) };
}

function normalizeRotationCycles(value: unknown): RotationCycle[] {
  const ids = new Set<string>();
  return asArray<Partial<RotationCycle>>(value).flatMap((item) => {
    const cycle = normalizeRotationCycle(item);
    if (!cycle || ids.has(cycle.id)) return [];
    ids.add(cycle.id);
    return [cycle];
  }).slice(0, 20);
}

function normalizeBreak(value: Partial<Break>, fallbackId = uid()): Break | null {
  const id = typeof value.id === "string" && value.id.trim() ? value.id.trim().slice(0, 120) : fallbackId;
  const label = typeof value.label === "string" ? value.label.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  if (!label || typeof value.startDate !== "string" || typeof value.endDate !== "string" || !dayjs(value.startDate).isValid() || !dayjs(value.endDate).isValid()) return null;
  const left = dayjs(value.startDate).format("YYYY-MM-DD");
  const right = dayjs(value.endDate).format("YYYY-MM-DD");
  return { id, label, startDate: left <= right ? left : right, endDate: left <= right ? right : left };
}

function normalizeBreaks(value: unknown): Break[] {
  const ids = new Set<string>();
  return asArray<Partial<Break>>(value).flatMap((item) => {
    const itemBreak = normalizeBreak(item);
    if (!itemBreak || ids.has(itemBreak.id)) return [];
    ids.add(itemBreak.id);
    return [itemBreak];
  }).sort((a, b) => a.startDate.localeCompare(b.startDate)).slice(0, 100);
}

function normalizePomodoroTimerState(value: unknown, settings: PomodoroSettings): PomodoroTimerState {
  const fallback = createPomodoroTimer(settings);
  if (!value || typeof value !== "object") return fallback;
  const raw = value as Partial<PomodoroTimerState>;
  const status = raw.status === "running" || raw.status === "paused" || raw.status === "idle" ? raw.status : fallback.status;
  const phase = raw.phase === "work" || raw.phase === "shortBreak" || raw.phase === "longBreak" ? raw.phase : fallback.phase;
  const durationMs = Number.isFinite(raw.durationMs) ? Math.max(0, Math.min(24 * 60 * 60_000, Math.round(raw.durationMs!))) : fallback.durationMs;
  const phaseDurationMs = Number.isFinite(raw.phaseDurationMs) ? Math.max(0, Math.min(24 * 60 * 60_000, Math.round(raw.phaseDurationMs!))) : durationMs;
  return {
    status,
    phase,
    completedWorkCycles: Number.isFinite(raw.completedWorkCycles) ? Math.max(0, Math.floor(raw.completedWorkCycles!)) : 0,
    durationMs,
    phaseDurationMs,
    ...(status === "running" && Number.isFinite(raw.startedAt) ? { startedAt: raw.startedAt } : {}),
    ...(status === "paused" ? { pausedRemainingMs: Number.isFinite(raw.pausedRemainingMs) ? Math.max(0, raw.pausedRemainingMs!) : durationMs } : {}),
    ...(Number.isFinite(raw.updatedAt) ? { updatedAt: Math.max(0, Math.round(raw.updatedAt!)) } : {}),
    ...(typeof raw.linkedEventId === "string" && raw.linkedEventId.trim() ? { linkedEventId: raw.linkedEventId.trim().slice(0, 160) } : {}),
    ...(typeof raw.courseId === "string" && raw.courseId.trim() ? { courseId: raw.courseId.trim().slice(0, 160) } : {}),
  };
}

function normalizePomodoroSessions(value: unknown): PomodoroSession[] {
  return asArray<Partial<PomodoroSession>>(value).flatMap((raw) => {
    if (typeof raw.id !== "string" || !raw.id.trim() || !Number.isFinite(raw.completedAt) || !Number.isFinite(raw.durationMinutes)) return [];
    return [{
      id: raw.id.trim().slice(0, 160),
      completedAt: Math.max(0, Math.round(raw.completedAt!)),
      durationMinutes: Math.max(1, Math.min(180, Math.round(raw.durationMinutes!))),
      ...(typeof raw.linkedEventId === "string" && raw.linkedEventId.trim() ? { linkedEventId: raw.linkedEventId.trim().slice(0, 160) } : {}),
      ...(typeof raw.courseId === "string" && raw.courseId.trim() ? { courseId: raw.courseId.trim().slice(0, 160) } : {}),
    }];
  }).sort((a, b) => b.completedAt - a.completedAt).slice(0, 500);
}

function normalizeEarnedBadges(value: unknown): Badge[] {
  const ids = new Set<string>();
  return asArray<Partial<Badge>>(value).flatMap((raw) => {
    const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 180) : "";
    const kind = typeof raw.kind === "string" ? raw.kind.trim().slice(0, 80) : "";
    if (!id || !kind || ids.has(id) || !Number.isFinite(raw.earnedAt)) return [];
    ids.add(id);
    return [{
      id,
      kind,
      earnedAt: Math.max(0, Math.round(raw.earnedAt!)),
      ...(typeof raw.courseId === "string" && raw.courseId.trim() ? { courseId: raw.courseId.trim().slice(0, 160) } : {}),
      ...(typeof raw.month === "string" && /^\d{4}-\d{2}$/.test(raw.month) ? { month: raw.month } : {}),
    }];
  }).sort((a, b) => b.earnedAt - a.earnedAt).slice(0, 1000);
}

export function normalizeRetention(r?: Partial<RetentionProgress> | null): RetentionProgress {
  const base = { ...DEFAULT_RETENTION, ...(r && typeof r === "object" ? r : {}) };
  return {
    completedActionIds: asArray<string>(base.completedActionIds).filter((x) => typeof x === "string"),
    dismissedActionIds: asArray<string>(base.dismissedActionIds).filter((x) => typeof x === "string"),
    streakDates: asArray<string>(base.streakDates).filter((x) => typeof x === "string"),
    streakFreezeDates: asArray<string>(base.streakFreezeDates).filter((x) => typeof x === "string"),
    ...(base.lastStreakTick
      && typeof base.lastStreakTick === "object"
      && typeof base.lastStreakTick.date === "string"
      && ["started", "continued", "freeze", "break"].includes(base.lastStreakTick.state)
      ? { lastStreakTick: base.lastStreakTick }
      : {}),
    ...(typeof base.lastActionAt === "number" ? { lastActionAt: base.lastActionAt } : {}),
    conflictReminders: base.conflictReminders && typeof base.conflictReminders === "object"
      ? Object.fromEntries(Object.entries(base.conflictReminders).filter(([, until]) => typeof until === "number" && Number.isFinite(until)).slice(-300))
      : {},
    discardedOverlapSuggestions: asArray<string>(base.discardedOverlapSuggestions).filter((key) => typeof key === "string").slice(-200),
    conflictNeverAsk: asArray<string>(base.conflictNeverAsk).filter((key) => typeof key === "string"),
    ...(typeof base.launchWeekDismissedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(base.launchWeekDismissedDate)
      ? { launchWeekDismissedDate: base.launchWeekDismissedDate }
      : {}),
  };
}

function normalizeFeaturePrompts(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, boolean> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "boolean") out[key] = v;
  }
  return out;
}

function normalizeTier(value: unknown): Tier {
  return typeof value === "string" && VALID_TIERS.has(value as Tier) ? (value as Tier) : "free";
}

function hasActivePendingStoreUpgrade(sub: Subscription | null | undefined, now: number): sub is Subscription {
  const pending = sub?.pendingStoreUpgrade;
  return !!sub && !!pending && pending.targetTier === sub.tier && (!pending.until || pending.until > now);
}

function tierFromPersistedAccess(p: Partial<State>, _fallback: Tier): Tier {
  const now = Date.now();
  if (p.promo && typeof p.promo.until === "number" && now < p.promo.until) return "pro";
  const sub = p.subscription;
  if (sub?.status === "active" || sub?.status === "cancelled") {
    // STORE plans: RevenueCat owns expiry, NOT this cached renewsAt, which routinely goes
    // stale while the app is suspended (and on every sandbox/Play-test renewal). Grant the
    // persisted tier on rehydrate; the launch RevenueCat read clears it if it truly lapsed.
    // This is critical: a "free" rehydrate detaches calendar links and disables sync (see
    // merge), so a stale renewsAt must never be allowed to demote a real store subscriber.
    if (sub.source === "store") return normalizeTier(sub.tier);
    // Non-store (simulated/promo) plans have no store to consult, so honor their local date.
    if (sub.renewsAt > now) return normalizeTier(sub.tier);
  }
  return "free";
}

const REQUIRED_BOTTOM_TABS: BottomDockTab[] = ["home", "calendar", "assistant"];
const DEFAULT_BOTTOM_TABS: BottomDockTab[] = ["home", "calendar", "courses", "people", "assistant"];
const VALID_BOTTOM_TABS = new Set<BottomDockTab>(["home", "calendar", "courses", "people", "assistant"]);

function sanitizeBottomTabs(ids?: readonly string[]): BottomDockTab[] {
  const out = (ids || []).filter((id): id is BottomDockTab => VALID_BOTTOM_TABS.has(id as BottomDockTab));
  const uniqTabs = uniq(out);
  const required = REQUIRED_BOTTOM_TABS.filter((id) => !uniqTabs.includes(id));
  return [...uniqTabs, ...required].slice(0, 5);
}

export function migrateLegacyBottomTabs(ids: readonly string[] | undefined, migrationApplied: boolean): BottomDockTab[] {
  const tabs = sanitizeBottomTabs(ids);
  if (migrationApplied) return tabs;
  const isUntouchedLegacyDock = tabs.length === REQUIRED_BOTTOM_TABS.length
    && REQUIRED_BOTTOM_TABS.every((id) => tabs.includes(id));
  return isUntouchedLegacyDock ? [...DEFAULT_BOTTOM_TABS] : tabs;
}

/**
 * Resolve the dock for a profile being hydrated (from local storage or a restored
 * account).
 *
 * `forcedResetApplied === false` performs a ONE-TIME unconditional reset to
 * DEFAULT_BOTTOM_TABS. Unlike migrateLegacyBottomTabs — which only repairs a dock the
 * user never touched — this deliberately discards an existing customization so every
 * install lands on the current default layout exactly once; people re-customize from
 * Settings afterwards and that choice then sticks forever.
 *
 * The flag rides along in synced account preferences, so a restore from the cloud runs
 * the same one-time reset instead of resurrecting the pre-reset dock on another device.
 */
export function migrateBottomTabs(
  ids: readonly string[] | undefined,
  opts: { peopleDockDefaultApplied: boolean; forcedResetApplied: boolean },
): BottomDockTab[] {
  if (!opts.forcedResetApplied) return [...DEFAULT_BOTTOM_TABS];
  return migrateLegacyBottomTabs(ids, opts.peopleDockDefaultApplied);
}

export function visibleBottomTabsForSharing(ids: BottomDockTab[], sharingEnabled: boolean): BottomDockTab[] {
  return sanitizeBottomTabs(ids).filter((id) => id !== "people" || sharingEnabled);
}

export function isValidBottomDockTab(id: unknown): id is BottomDockTab {
  return VALID_BOTTOM_TABS.has(id as BottomDockTab);
}

function normalizeSharingConfigForStore(value: unknown): SharingConfig | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<SharingConfig>;
  const sharing = raw.sharing && typeof raw.sharing === "object" ? raw.sharing as Partial<SharingConfig["sharing"]> : {};
  const limits = raw.limits && typeof raw.limits === "object" ? raw.limits as Partial<SharingConfig["limits"]> : {};
  const posInt = (n: unknown) => {
    const v = Number(n);
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
  };
  return {
    ok: true,
    sharing: {
      enabled: sharing.enabled === true,
      chat: sharing.chat === true,
      groups: sharing.groups === true,
      proposals: sharing.proposals === true,
      plannerChat: sharing.plannerChat === true,
      icsFeed: sharing.icsFeed === true,
    },
    limits: {
      maxRecipientsPerShare: posInt(limits.maxRecipientsPerShare),
      maxEventsPerShare: posInt(limits.maxEventsPerShare),
      maxActiveSharesFree: posInt(limits.maxActiveSharesFree),
    },
  };
}

export function sharedEventStoreKey(shareId: string, eventId: string): string {
  return `${shareId}__${eventId}`;
}

const SHARED_DEVICE_CONTENT_KEYS: (keyof SchedEvent)[] = [
  "title", "category", "date", "start", "end", "allDay", "reminder", "location", "room", "notes",
  "cancelled", "done", "doneDates", "undoneDates", "tasks", "priority", "tags", "color",
  "recurrence", "recurrenceEnd", "recurrenceStepDays", "exDates",
];

function sharedDeviceContentChanged(previous: SharedSchedEvent, incoming: SharedSchedEvent): boolean {
  return SHARED_DEVICE_CONTENT_KEYS.some((key) => JSON.stringify(previous[key]) !== JSON.stringify(incoming[key]));
}

/** Native calendar ids are device-local and never arrive from the sharing API. Keep them
 * attached while replacing the authoritative shared payload, and mark changed projections
 * for the native sync controller without mutating the owner's data. */
export function mergeSharedEventDeviceState(incoming: SharedSchedEvent, previous?: SharedSchedEvent): SharedSchedEvent {
  if (!previous) return { ...incoming, deviceDirty: true, deviceLocalRevision: 1 };
  const changed = sharedDeviceContentChanged(previous, incoming);
  return {
    ...incoming,
    extId: previous.extId,
    deviceSyncIds: previous.deviceSyncIds,
    deviceDirty: changed ? true : previous.deviceDirty,
    deviceDeletePending: undefined,
    deviceLocalEditAt: changed ? Date.now() : previous.deviceLocalEditAt,
    deviceLocalRevision: changed ? (previous.deviceLocalRevision || 0) + 1 : previous.deviceLocalRevision,
    deviceRemoteModifiedAt: previous.deviceRemoteModifiedAt,
    deviceSyncBaseline: previous.deviceSyncBaseline,
    deviceObservedContent: previous.deviceObservedContent,
  };
}

function sharedDeviceTombstoneId(event: SharedSchedEvent): string {
  return `shared-device-tombstone:${encodeURIComponent(event.shareId)}:${encodeURIComponent(event.id)}`;
}

function sharedDeviceDeleteTombstone(event: SharedSchedEvent): SharedSchedEvent {
  return {
    ...event,
    id: sharedDeviceTombstoneId(event),
    cancelled: true,
    done: false,
    deviceDirty: true,
    deviceDeletePending: true,
    deviceLocalEditAt: Date.now(),
    deviceLocalRevision: (event.deviceLocalRevision || 0) + 1,
  };
}

function sharedEventsRepresentSameSource(a: SharedSchedEvent, b: SharedSchedEvent): boolean {
  return sharedProjectionSourceKey(a) === sharedProjectionSourceKey(b)
    || (!!a.sharedPlanId && a.sharedPlanId === b.sharedPlanId);
}

function hasSharedDeviceLink(event: Pick<SchedEvent, "extId" | "deviceSyncIds">): boolean {
  return !!event.extId || Object.keys(event.deviceSyncIds || {}).length > 0;
}

function sharedDeviceLinkPatch(event: SharedSchedEvent): Partial<SchedEvent> {
  return {
    extId: event.extId,
    deviceSyncIds: event.deviceSyncIds,
    deviceDirty: true,
    deviceLocalEditAt: Date.now(),
    deviceLocalRevision: (event.deviceLocalRevision || 0) + 1,
    deviceRemoteModifiedAt: event.deviceRemoteModifiedAt,
    deviceSyncBaseline: event.deviceSyncBaseline,
    deviceObservedContent: event.deviceObservedContent,
  };
}

function sharedDeviceNativeId(link: string): string {
  const match = link.match(/^v2:([^:]+):/);
  if (!match) return link;
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

function enqueueSharedDeviceTombstones(events: SchedEvent[], removed: SharedSchedEvent[]): SchedEvent[] {
  const next = new Map(events.map((event) => [event.id, event]));
  for (const event of removed) {
    if (!event.extId && !Object.keys(event.deviceSyncIds || {}).length) continue;
    const tombstone = sharedDeviceDeleteTombstone(event);
    next.set(tombstone.id, tombstone);
  }
  return [...next.values()];
}

const SHARE_VIEW_CATEGORIES = new Set<Category>(["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"]);

function normalizeShareView(value: unknown): ShareViewState {
  const raw = value && typeof value === "object" ? value as Partial<ShareViewState> : {};
  return {
    hiddenShareIds: asArray<string>(raw.hiddenShareIds).filter((id) => typeof id === "string").slice(0, 500),
    hiddenEventIds: asArray<string>(raw.hiddenEventIds).filter((id) => typeof id === "string").slice(0, 1000),
    hiddenOwnerUids: [...new Set(asArray<string>(raw.hiddenOwnerUids).filter((id) => typeof id === "string" && id.trim()))].slice(0, 500),
    categories: [...new Set(asArray<string>(raw.categories).filter((c): c is Category => SHARE_VIEW_CATEGORIES.has(c as Category)))].slice(0, 9),
  };
}

function normalizeContactNicknames(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [rawUid, rawNickname] of Object.entries(value as Record<string, unknown>).slice(0, 500)) {
    const uid = rawUid.trim().slice(0, 160);
    const nickname = normalizeContactNickname(rawNickname);
    if (uid && nickname) out[uid] = nickname;
  }
  return out;
}

function normalizeSharedEvents(value: unknown): Record<string, SharedSchedEvent> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, SharedSchedEvent> = {};
  for (const [key, event] of Object.entries(value as Record<string, unknown>)) {
    const e = event as Partial<SharedSchedEvent>;
    if (!e || typeof e !== "object" || !e.id || !e.title || !e.date || !e.shareId || !e.shareOwnerUid || !e.shareOwnerName) continue;
    const reminder = e.reminder === true;
    const allDay = e.allDay === true && !reminder;
    const start = typeof e.start === "string" && e.start ? e.start : (allDay || reminder ? "00:00" : "");
    const end = typeof e.end === "string" && e.end ? e.end : (allDay ? "23:59" : reminder ? start : "");
    if (!start || !end) continue;
    const appearance = normalizeEventAppearance(e.appearance);
    out[key] = { ...(e as SharedSchedEvent), start, end, allDay, reminder, appearance };
  }
  return out;
}

export function normalizeSharedEventLocalOverrides(value: unknown): Record<string, SharedEventLocalOverride> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, SharedEventLocalOverride> = {};
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>).slice(0, 2000)) {
    const key = rawKey.trim().slice(0, 360);
    if (!key || !rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) continue;
    const source = rawValue as Record<string, unknown>;
    const color = normalizeHexColor(source.color);
    const baseColor = normalizeHexColor(source.baseColor);
    const hasBaseColor = Object.prototype.hasOwnProperty.call(source, "baseColor");
    if (color || baseColor || hasBaseColor) {
      out[key] = {
        ...(color ? { color } : {}),
        ...(baseColor ? { baseColor } : hasBaseColor ? { baseColor: null } : {}),
      };
    }
  }
  return out;
}

function sharedEventWithLocalOverride(event: SharedSchedEvent, override?: SharedEventLocalOverride): SharedSchedEvent {
  if (!override?.color) return event;
  return { ...event, color: override.color };
}

// Single-entry memoized selector (reselect-style): without this, the array spread
// below returned a brand-new reference on EVERY call, and since this store uses
// plain zustand `create()` (no shallow-equality wrapper), every `useStore(selectVisibleEvents)`
// subscriber — 5 of them in HomeScreen.tsx — re-rendered on literally any store
// change anywhere in the app, not just when events/sharing actually changed. Keyed
// on the three input references, which stay stable across unrelated updates.
let _visibleEventsCache: { events: SchedEvent[]; sharedEvents: Record<string, SharedSchedEvent>; shareView: ShareViewState; eventCombinations?: EventCombination[]; result: SchedEvent[] } | null = null;
let _ownCombinationCache: { events: SchedEvent[]; groups?: EventCombination[]; result: SchedEvent[] } | null = null;

function visibleEventQuality(event: SchedEvent, index: number): number {
  const shared = isReceivedSharedProjection(event);
  let score = 1000 - index / 1000;
  // Keep the user's owned record as the display source when a shared projection
  // is the duplicate. The shared record remains in sharedEvents for permissions,
  // revocation and native-calendar lifecycle handling.
  if (shared) score -= 40;
  if (event.origin === "device") score -= 8;
  if (event.notes?.trim()) score += 3;
  if (event.location?.trim()) score += 2;
  if (event.tasks?.length) score += Math.min(5, event.tasks.length);
  if (event.courseId || event.courseItemId || event.importJobId) score += 2;
  return score;
}

/** Hide only high-confidence duplicate cards at render time. Stored sources are
 * untouched, so changing a source's title/time or native identity makes it eligible
 * to reappear; native identities and explicit keep-both choices are protected by
 * isHighConfidenceDuplicate. */
function coalesceVisibleDuplicates(events: SchedEvent[]): SchedEvent[] {
  const groups: SchedEvent[][] = [];
  // Duplicate confidence requires the same date and reminder kind. Keep global
  // insertion order and the full predicate, but avoid unrelated candidate groups.
  const buckets = new Map<string, SchedEvent[][]>();
  const firstIndex = new Map<SchedEvent, number>();
  for (const [index, event] of events.entries()) {
    if (!firstIndex.has(event)) firstIndex.set(event, index);
    const key = JSON.stringify([event.date, !!event.reminder]);
    const candidates = buckets.get(key) || [];
    const group = candidates.find((candidate) => candidate.every((existing) => isHighConfidenceDuplicate(existing, event)));
    if (group) group.push(event);
    else {
      const next = [event];
      groups.push(next);
      candidates.push(next);
      buckets.set(key, candidates);
    }
  }
  return groups.map((group) => group.length === 1
    ? group[0]
    : [...group].sort((a, b) => visibleEventQuality(b, firstIndex.get(b)!) - visibleEventQuality(a, firstIndex.get(a)!))[0]);
}

export function selectCombinedOwnEvents(state: { events: SchedEvent[]; eventCombinations?: EventCombination[] }): SchedEvent[] {
  if (_ownCombinationCache?.events === state.events && _ownCombinationCache.groups === state.eventCombinations) return _ownCombinationCache.result;
  const result = annotateCombinations(state.events, state.eventCombinations);
  _ownCombinationCache = { events: state.events, groups: state.eventCombinations, result };
  return result;
}
export function selectVisibleEvents(state: { events: SchedEvent[]; sharedEvents: Record<string, SharedSchedEvent>; shareView: ShareViewState; eventCombinations?: EventCombination[] }): SchedEvent[] {
  const cache = _visibleEventsCache;
  if (cache && cache.events === state.events && cache.sharedEvents === state.sharedEvents && cache.shareView === state.shareView && cache.eventCombinations === state.eventCombinations) {
    return cache.result;
  }
  const hiddenShares = new Set(state.shareView.hiddenShareIds);
  const hiddenEvents = new Set(state.shareView.hiddenEventIds);
  const hiddenOwners = new Set(state.shareView.hiddenOwnerUids);
  const categoryFilter = state.shareView.categories.length ? new Set(state.shareView.categories) : null;
  const own = state.events.filter((event) => !isReceivedSharedProjection(event) && !event.deviceDeletePending);
  const ownPlanIds = new Set(own.map((event) => event.sharedPlanId).filter(Boolean));
  const bySource = new Map<string, SharedSchedEvent>();
  for (const [key, event] of Object.entries(state.sharedEvents)) {
    if (hiddenShares.has(event.shareId) || hiddenEvents.has(key) || hiddenEvents.has(event.id)) continue;
    if (hiddenOwners.has(event.shareOwnerUid)) continue;
    if (categoryFilter && !categoryFilter.has(event.category)) continue;
    if (event.sharedPlanId && ownPlanIds.has(event.sharedPlanId)) continue;
    const sourceKey = sharedProjectionSourceKey(event);
    const existing = bySource.get(sourceKey);
    bySource.set(sourceKey, existing ? preferredSharedProjection(existing, event) : event);
  }
  const byPlan = new Map<string, SharedSchedEvent>();
  const shared: SharedSchedEvent[] = [];
  for (const event of bySource.values()) {
    if (!event.sharedPlanId) { shared.push(event); continue; }
    const existing = byPlan.get(event.sharedPlanId);
    byPlan.set(event.sharedPlanId, existing ? preferredSharedProjection(existing, event) : event);
  }
  shared.push(...byPlan.values());
  const result = annotateCombinations(coalesceVisibleDuplicates([...own, ...shared]), state.eventCombinations);
  _visibleEventsCache = { events: state.events, sharedEvents: state.sharedEvents, shareView: state.shareView, eventCombinations: state.eventCombinations, result };
  return result;
}

const COURSE_PRIORITIES = new Set<CoursePriority>(["low", "normal", "high"]);
const COURSE_SOURCE_TYPES = new Set<CourseSource["type"]>(["syllabus", "rubric", "schedule", "readingList", "manual"]);
const GRADING_COURSE_SOURCE_TYPES = new Set<CourseSource["type"]>(["syllabus", "rubric", "manual"]);
const COURSE_ITEM_TYPES = new Set<CourseItem["type"]>(["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"]);
const COURSE_ITEM_STATUSES = new Set<CourseItemStatus>(["needsReview", "approved", "dismissed", "done"]);
const SAFE_THEME_MODES = new Set<State["themeMode"]>(["light", "dark", "system"]);
const SAFE_MAPS_PROVIDERS = new Set<MapsProvider>(["auto", "apple", "google"]);
const APP_HISTORY_LIMIT = 20;

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function payloadFor(change: PlannerAppChange): Record<string, unknown> {
  return { ...obj(change.data), ...obj(change.patch) };
}

type SimpleRecurrence = "none" | "daily" | "weekly" | "biweekly" | "monthly";
function recurrenceValue(value: unknown): SimpleRecurrence | undefined {
  const r = textValue(value, 20)?.toLowerCase();
  return r && RECURRING_OPTIONS.has(r) ? (r as SimpleRecurrence) : undefined;
}

/** Grade weight may arrive as a string ("20%") or a bare number (20 -> "20%"). */
function weightText(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return `${value}%`;
  return textValue(value, 20);
}

/** Validated patch for an EXISTING expense — so an edit never resets amount/date to
 * 0/today just because the model sent a currency string or a relative date phrase. */
function expensePatch(raw: Record<string, unknown>): Partial<Expense> {
  const patch: Partial<Expense> = {};
  const title = textValue(raw.title ?? raw.name, 120);
  if (title) patch.title = title;
  const amount = numberValue(raw.amount);
  if (amount != null) patch.amount = roundMoney(safeNonNegative(amount));
  if (raw.category != null) patch.category = String(raw.category) as Expense["category"];
  const date = isoDateValue(raw.date);
  if (date) patch.date = date;
  const recurring = recurrenceValue(raw.recurring);
  if (recurring) patch.recurring = recurring;
  const notes = multilineValue(raw.notes, 1000);
  if (notes) patch.notes = notes;
  if (raw.flow != null) patch.flow = raw.flow === "income" ? "income" : "expense";
  const essential = boolValue(raw.essential);
  if (essential != null) patch.essential = essential;
  return patch;
}

/** Validated patch for an EXISTING debt (numbers may arrive as currency strings). */
function debtPatch(raw: Record<string, unknown>): Partial<Debt> {
  const patch: Partial<Debt> = {};
  const name = textValue(raw.name ?? raw.title, 120);
  if (name) patch.name = name;
  if (raw.kind != null) patch.kind = String(raw.kind) as Debt["kind"];
  const balance = numberValue(raw.balance ?? raw.amount);
  if (balance != null) patch.balance = balance;
  const apr = numberValue(raw.apr);
  if (apr != null) patch.apr = apr;
  const minPayment = numberValue(raw.minPayment);
  if (minPayment != null) patch.minPayment = minPayment;
  const monthlyBudget = numberValue(raw.monthlyBudget);
  if (monthlyBudget != null) patch.monthlyBudget = monthlyBudget;
  const dueDay = numberValue(raw.dueDay);
  if (dueDay != null) patch.dueDay = dueDay <= 0 ? 31 : Math.max(1, Math.min(31, Math.round(dueDay)));
  return patch;
}

const APP_DOMAIN_LABELS: Record<PlannerAppDomain, string> = {
  expense: "money entry",
  debt: "debt",
  goal: "goal",
  course: "course",
  courseItem: "workspace item",
  courseSource: "workspace source",
  workProfile: "job profile",
  investmentProfile: "money profile",
  pomodoro: "Pomodoro timer",
  settings: "setting",
};

/** Human-readable reason for a change that produced no effect (so the planner can
 * tell the user the truth instead of falsely claiming success). */
function describeFailedChange(change: PlannerAppChange): string {
  const label = APP_DOMAIN_LABELS[change.domain] || "item";
  if (change.op === "delete") return `I couldn't find that ${label} to delete.`;
  if (change.op === "edit" || change.op === "set" || change.op === "contribute") return `I couldn't find that ${label} to update.`;
  return `I couldn't add that ${label} — some required details were missing.`;
}

function textValue(value: unknown, max = 160): string | undefined {
  const s = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return s ? s.slice(0, max) : undefined;
}

function multilineValue(value: unknown, max = 4000): string | undefined {
  const s = typeof value === "string" ? value.trim() : "";
  return s ? s.slice(0, max) : undefined;
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    // Tolerate model-emitted money strings like "$1,234.50", "CA$95", "30 USD",
    // "-$5" — strip everything that isn't a digit, dot or leading minus so an
    // amount never silently collapses to 0.
    const cleaned = value.replace(/[^0-9.\-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === "." || cleaned === "-.") return undefined;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : undefined;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function boolValue(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function isoDateValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  // Defense-in-depth: the model is instructed to send absolute ISO dates, but
  // tolerate the common relative phrases too so a due date never silently
  // collapses to "today".
  const lower = raw.toLowerCase().replace(/^due\s+/, "");
  if (lower === "today") return dayjs().format("YYYY-MM-DD");
  if (lower === "tomorrow") return dayjs().add(1, "day").format("YYYY-MM-DD");
  if (lower === "yesterday") return dayjs().subtract(1, "day").format("YYYY-MM-DD");
  const rel = lower.match(/^in\s+(\d{1,4})\s+(day|days|week|weeks|month|months)\b/);
  if (rel) {
    const unit = rel[2].startsWith("week") ? "week" : rel[2].startsWith("month") ? "month" : "day";
    return dayjs().add(Number(rel[1]), unit).format("YYYY-MM-DD");
  }
  // "on the 5th" / "the 15th" / "31st" -> the NEXT occurrence of that day-of-month,
  // clamped to the month length (so "the 31st" in Feb lands on the 28th/29th).
  const dom = lower.match(/^(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)?$|^(?:on\s+)?(\d{1,2})(?:st|nd|rd|th)$/);
  if (dom) {
    const day = Number(dom[1] || dom[2]);
    if (day >= 1 && day <= 31) {
      const base = dayjs();
      const target = base.date() > day ? base.add(1, "month") : base;
      return target.date(Math.min(day, target.daysInMonth())).format("YYYY-MM-DD");
    }
  }
  const d = dayjs(raw);
  return d.isValid() ? d.format("YYYY-MM-DD") : undefined;
}

function timeValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return undefined;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return undefined;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function stringArray(value: unknown, max = 20, itemMax = 80): string[] {
  return Array.isArray(value)
    ? value.map((v) => textValue(v, itemMax)).filter((v): v is string => !!v).slice(0, max)
    : [];
}

function sanitizeGoalPatch(raw: Record<string, unknown>): Partial<Goals> {
  const patch: Partial<Goals> = {};
  // Accept the common synonyms the model emits for these goals (it doesn't always
  // use the exact internal field names, e.g. "weeklyStudyHours" for studyTarget).
  const sleepTarget = numberValue(raw.sleepTarget ?? raw.sleepTargetHours ?? raw.sleepHours ?? raw.sleep);
  if (sleepTarget != null) patch.sleepTarget = roundMoney(safeNonNegative(sleepTarget));
  const maxWorkHours = numberValue(raw.maxWorkHours ?? raw.workHours ?? raw.weeklyWorkHours ?? raw.workTarget ?? raw.maxWork);
  if (maxWorkHours != null) patch.maxWorkHours = roundMoney(safeNonNegative(maxWorkHours));
  const studyTarget = numberValue(raw.studyTarget ?? raw.weeklyStudyHours ?? raw.studyHours ?? raw.studyGoal ?? raw.study);
  if (studyTarget != null) patch.studyTarget = roundMoney(safeNonNegative(studyTarget));
  const wage = numberValue(raw.wage ?? raw.hourlyWage);
  if (wage != null) patch.wage = roundMoney(safeNonNegative(wage));
  const commuteBuffer = numberValue(raw.commuteBuffer);
  if (commuteBuffer != null) patch.commuteBuffer = Math.max(0, Math.min(240, Math.round(commuteBuffer)));
  const commuteMethod = textValue(raw.commuteMethod, 20);
  if (commuteMethod && ["walk", "bike", "transit", "car", "uber", "lyft"].includes(commuteMethod)) patch.commuteMethod = commuteMethod as Goals["commuteMethod"];
  return patch;
}

function cleanCourseCodeValue(value: unknown): string {
  return (textValue(value, 32) || "").toUpperCase().replace(/\s+/g, " ");
}

function sanitizeStoredGradingContract(value: unknown): GradingContract | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const components = asArray<Record<string, unknown>>(raw.components)
    .map((component) => {
      const key = (textValue(component.key, 60) || textValue(component.label, 60) || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const label = textValue(component.label, 60) || textValue(component.key, 60) || key;
      const weight = numberValue(component.weight);
      return key && label && weight != null && weight >= 0 && weight <= 100
        ? { key, label, weight }
        : null;
    })
    .filter((component): component is NonNullable<typeof component> => !!component);
  const uniqueComponents = components.filter((component, index) => components.findIndex((candidate) => candidate.key === component.key) === index);
  if (uniqueComponents.length < 2) return undefined;
  const validKeys = new Set(uniqueComponents.map((component) => component.key));

  const caps = asArray<Record<string, unknown>>(raw.caps)
    .map((cap) => {
      const keys = [...new Set(asArray<unknown>(cap.keys)
        .map((key) => (textValue(key, 60) || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, ""))
        .filter((key) => validKeys.has(key)))];
      const limit = numberValue(cap.cap);
      const nominal = keys.reduce((sum, key) => sum + (uniqueComponents.find((component) => component.key === key)?.weight || 0), 0);
      return keys.length >= 2 && limit != null && limit > 0 && limit < nominal
        ? { keys, cap: limit, ...(textValue(cap.label, 60) ? { label: textValue(cap.label, 60) } : {}) }
        : null;
    })
    .filter((cap): cap is NonNullable<typeof cap> => !!cap);

  const variants = asArray<Record<string, unknown>>(raw.variants)
    .map((variant) => {
      const rawWeights = variant.weights;
      const entries = Array.isArray(rawWeights)
        ? rawWeights.map((weight) => {
            const row = weight && typeof weight === "object" ? weight as Record<string, unknown> : {};
            return [textValue(row.key, 60), numberValue(row.weight)] as const;
          })
        : rawWeights && typeof rawWeights === "object"
          ? Object.entries(rawWeights as Record<string, unknown>).map(([key, weight]) => [key, numberValue(weight)] as const)
          : [];
      const weights: Record<string, number> = {};
      for (const [rawKey, weight] of entries) {
        const key = (rawKey || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
        if (validKeys.has(key) && weight != null && weight >= 0 && weight <= 100) weights[key] = weight;
      }
      if (!Object.keys(weights).length) return null;
      const rawEligibility = variant.eligibility && typeof variant.eligibility === "object"
        ? variant.eligibility as Record<string, unknown>
        : {};
      const eligibilityKey = (textValue(rawEligibility.key ?? variant.eligibilityKey, 60) || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const minScore = numberValue(rawEligibility.minScore ?? variant.eligibilityMinScore);
      const eligibility = validKeys.has(eligibilityKey) && minScore != null && minScore >= 0 && minScore <= 150
        ? { key: eligibilityKey, minScore }
        : undefined;
      return {
        label: textValue(variant.label, 60) || "Alternate scheme",
        weights,
        ...(eligibility ? { eligibility } : {}),
      };
    })
    .filter((variant): variant is NonNullable<typeof variant> => !!variant);

  const note = textValue(raw.note, 600);
  if (!caps.length && !variants.length) return undefined;
  return {
    components: uniqueComponents,
    ...(caps.length ? { caps } : {}),
    ...(variants.length ? { variants } : {}),
    ...(note ? { note } : {}),
  };
}

function sanitizeCourseDraft(raw: Record<string, unknown>, fallbackColor: string): Omit<Course, "id" | "createdAt" | "updatedAt"> | null {
  const code = cleanCourseCodeValue(raw.code ?? raw.courseCode);
  const explicitName = textValue(raw.name ?? raw.courseName, 120);
  if (!code && !explicitName) return null;
  const name = explicitName || code;
  const priorityRaw = textValue(raw.priority, 16) as CoursePriority | undefined;
  return {
    code,
    name,
    term: textValue(raw.term, 64) || inferTerm(isoDateValue(raw.date) || dayjs().format("YYYY-MM-DD")),
    color: normalizeHexColor(raw.color) || fallbackColor,
    priority: priorityRaw && COURSE_PRIORITIES.has(priorityRaw) ? priorityRaw : "normal",
    weeklyStudyHours: Math.max(0, Math.min(80, Math.round((numberValue(raw.weeklyStudyHours) ?? 3) * 2) / 2)),
    ...(textValue(raw.instructor, 120) ? { instructor: textValue(raw.instructor, 120) } : {}),
    ...(textValue(raw.location, 180) ? { location: textValue(raw.location, 180) } : {}),
    ...(textValue(raw.room, 120) ? { room: textValue(raw.room, 120) } : {}),
    ...(boolValue(raw.autoCreated) != null ? { autoCreated: boolValue(raw.autoCreated) } : {}),
    ...(numberValue(raw.credits) != null && numberValue(raw.credits)! > 0 ? { credits: Math.min(20, Math.round(numberValue(raw.credits)! * 100) / 100) } : {}),
    ...(weightText(raw.gradeTarget) ? { gradeTarget: weightText(raw.gradeTarget) } : {}),
    ...(boolValue(raw.honors) ? { honors: true } : {}),
    ...(sanitizeStoredGradingContract(raw.gradingContract) ? { gradingContract: sanitizeStoredGradingContract(raw.gradingContract) } : {}),
    ...(validateCourseCategoryResponse(raw.category) ? { category: validateCourseCategoryResponse(raw.category)! } : {}),
    ...(validateCourseCategoryResponse(raw.category) && (raw.categorySource === "ai" || raw.categorySource === "manual")
      ? { categorySource: raw.categorySource }
      : {}),
  };
}

function coursePatch(raw: Record<string, unknown>): Partial<Course> {
  const patch: Partial<Course> = {};
  if (Object.prototype.hasOwnProperty.call(raw, "code") || Object.prototype.hasOwnProperty.call(raw, "courseCode")) patch.code = cleanCourseCodeValue(raw.code ?? raw.courseCode);
  if (Object.prototype.hasOwnProperty.call(raw, "name") || Object.prototype.hasOwnProperty.call(raw, "courseName")) {
    const name = textValue(raw.name ?? raw.courseName, 120);
    if (name) patch.name = name;
  }
  if (Object.prototype.hasOwnProperty.call(raw, "term")) patch.term = textValue(raw.term, 64) || "";
  if (Object.prototype.hasOwnProperty.call(raw, "color")) {
    const color = normalizeHexColor(raw.color);
    if (color) patch.color = color;
  }
  const priority = textValue(raw.priority, 16) as CoursePriority | undefined;
  if (priority && COURSE_PRIORITIES.has(priority)) patch.priority = priority;
  if (Object.prototype.hasOwnProperty.call(raw, "weeklyStudyHours")) {
    const n = numberValue(raw.weeklyStudyHours);
    if (n != null) patch.weeklyStudyHours = Math.max(0, Math.min(80, Math.round(n * 2) / 2));
  }
  if (Object.prototype.hasOwnProperty.call(raw, "instructor")) patch.instructor = textValue(raw.instructor, 120) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "location")) patch.location = textValue(raw.location, 180) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "room")) patch.room = textValue(raw.room, 120) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "credits")) { const n = numberValue(raw.credits); patch.credits = n != null && n > 0 ? Math.min(20, Math.round(n * 100) / 100) : undefined; }
  if (Object.prototype.hasOwnProperty.call(raw, "gradeTarget")) patch.gradeTarget = weightText(raw.gradeTarget) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "honors")) patch.honors = boolValue(raw.honors) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "gradingContract")) patch.gradingContract = sanitizeStoredGradingContract(raw.gradingContract);
  if (Object.prototype.hasOwnProperty.call(raw, "category")) patch.category = validateCourseCategoryResponse(raw.category) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "categorySource")) {
    patch.categorySource = raw.categorySource === "ai" || raw.categorySource === "manual" ? raw.categorySource : undefined;
  }
  return patch;
}

function courseRefMatches(course: Course, raw: Record<string, unknown>): boolean {
  const id = textValue(raw.courseId ?? raw.id, 80);
  if (id && course.id === id) return true;
  const requestedTerm = textValue(raw.term, 64)?.toLowerCase();
  if (requestedTerm && course.term.toLowerCase() !== requestedTerm) return false;
  const code = cleanCourseCodeValue(raw.courseCode ?? raw.code);
  if (code && course.code.toUpperCase() === code) return true;
  const name = textValue(raw.courseName ?? raw.name, 120)?.toLowerCase();
  return !!name && course.name.toLowerCase() === name;
}

function ensureCourseForPayload(s: State, raw: Record<string, unknown>, added: AppChangeSnapshot[], summaries: string[]): { state: State; courseId: string | null } {
  const explicit = textValue(raw.courseId, 80);
  if (explicit && s.courses.some((c) => c.id === explicit)) return { state: s, courseId: explicit };
  const existing = s.courses.find((c) => courseRefMatches(c, raw));
  if (existing) return { state: s, courseId: existing.id };
  const draft = sanitizeCourseDraft(raw, pickCourseColor(s.courses.length));
  if (!draft) return { state: s, courseId: null };
  const id = uid();
  const now = Date.now();
  const course: Course = { ...draft, id, createdAt: now, updatedAt: now, autoCreated: raw.autoCreated === false ? false : draft.autoCreated ?? true };
  added.push({ domain: "course", id, value: course });
  summaries.push(`Added course: ${course.code || course.name}`);
  return { state: { ...s, courses: [course, ...s.courses] }, courseId: id };
}

function sanitizeCourseItemDraft(courseId: string, raw: Record<string, unknown>): Omit<CourseItem, "id" | "createdAt"> | null {
  const title = textValue(raw.title, 140);
  if (!title) return null;
  const typeRaw = textValue(raw.type, 24) as CourseItem["type"] | undefined;
  const statusRaw = textValue(raw.status, 24) as CourseItemStatus | undefined;
  const date = isoDateValue(raw.date);
  const start = timeValue(raw.start);
  const end = timeValue(raw.end);
  return {
    courseId,
    ...(textValue(raw.sourceId, 80) ? { sourceId: textValue(raw.sourceId, 80) } : {}),
    type: typeRaw && COURSE_ITEM_TYPES.has(typeRaw) ? typeRaw : "topic",
    title,
    ...(date ? { date } : {}),
    ...(start ? { start } : {}),
    ...(end && start && end > start ? { end } : {}),
    ...(recurrenceValue(raw.recurrence) ? { recurrence: recurrenceValue(raw.recurrence) } : {}),
    ...(weightText(raw.weight) ? { weight: weightText(raw.weight) } : {}),
    ...(textValue(raw.score, 20) ? { score: textValue(raw.score, 20) } : {}),
    ...(multilineValue(raw.notes, 1200) ? { notes: multilineValue(raw.notes, 1200) } : {}),
    ...(textValue(raw.room, 120) ? { room: textValue(raw.room, 120) } : {}),
    ...(textValue(raw.location, 180) ? { location: textValue(raw.location, 180) } : {}),
    ...(Array.isArray(raw.topics) ? { topics: stringArray(raw.topics, 12, 120) } : {}),
    ...(numberValue(raw.mastery) != null ? { mastery: Math.max(0, Math.min(100, Math.round(numberValue(raw.mastery)!))) } : {}),
    ...(numberValue(raw.estimatedMinutes) != null ? { estimatedMinutes: Math.max(25, Math.min(900, Math.round(numberValue(raw.estimatedMinutes)!))) } : {}),
    ...(Array.isArray(raw.practicePrompts) ? { practicePrompts: stringArray(raw.practicePrompts, 8, 360) } : {}),
    ...(textValue(raw.milestone, 240) ? { milestone: textValue(raw.milestone, 240) } : {}),
    confidence: Math.max(0, Math.min(1, numberValue(raw.confidence) ?? 0.8)),
    // New records cannot arrive pre-completed: completion is an explicit owner
    // transition so XP reporting/idempotency stays on the guarded path.
    status: statusRaw && statusRaw !== "done" && COURSE_ITEM_STATUSES.has(statusRaw) ? statusRaw : date ? "approved" : "needsReview",
    ...(Array.isArray(raw.createdEventIds) ? { createdEventIds: stringArray(raw.createdEventIds, 20) } : {}),
  };
}

function courseItemPatch(raw: Record<string, unknown>, allowCompletion = false): Partial<CourseItem> {
  const patch: Partial<CourseItem> = {};
  const type = textValue(raw.type, 24) as CourseItem["type"] | undefined;
  if (type && COURSE_ITEM_TYPES.has(type)) patch.type = type;
  if (Object.prototype.hasOwnProperty.call(raw, "title")) {
    const title = textValue(raw.title, 140);
    if (title) patch.title = title;
  }
  if (Object.prototype.hasOwnProperty.call(raw, "date")) patch.date = isoDateValue(raw.date);
  if (Object.prototype.hasOwnProperty.call(raw, "start")) patch.start = timeValue(raw.start);
  if (Object.prototype.hasOwnProperty.call(raw, "end")) patch.end = timeValue(raw.end);
  if (Object.prototype.hasOwnProperty.call(raw, "recurrence")) patch.recurrence = recurrenceValue(raw.recurrence);
  if (Object.prototype.hasOwnProperty.call(raw, "weight")) patch.weight = weightText(raw.weight) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "score")) patch.score = textValue(raw.score, 20) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "notes")) patch.notes = multilineValue(raw.notes, 1200);
  if (Object.prototype.hasOwnProperty.call(raw, "room")) patch.room = textValue(raw.room, 120) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "location")) patch.location = textValue(raw.location, 180) || undefined;
  if (Object.prototype.hasOwnProperty.call(raw, "topics")) patch.topics = stringArray(raw.topics, 12, 120);
  if (Object.prototype.hasOwnProperty.call(raw, "mastery")) {
    const value = numberValue(raw.mastery);
    patch.mastery = value == null ? undefined : Math.max(0, Math.min(100, Math.round(value)));
  }
  if (Object.prototype.hasOwnProperty.call(raw, "estimatedMinutes")) {
    const value = numberValue(raw.estimatedMinutes);
    patch.estimatedMinutes = value == null ? undefined : Math.max(25, Math.min(900, Math.round(value)));
  }
  if (Object.prototype.hasOwnProperty.call(raw, "practicePrompts")) patch.practicePrompts = stringArray(raw.practicePrompts, 8, 360);
  if (Object.prototype.hasOwnProperty.call(raw, "milestone")) patch.milestone = textValue(raw.milestone, 240) || undefined;
  const status = textValue(raw.status, 24) as CourseItemStatus | undefined;
  if (status && COURSE_ITEM_STATUSES.has(status) && (allowCompletion || status !== "done")) patch.status = status;
  if (allowCompletion && Object.prototype.hasOwnProperty.call(raw, "completedAt")) {
    const value = numberValue(raw.completedAt);
    patch.completedAt = value == null ? undefined : Math.max(0, Math.round(value));
  }
  const confidence = numberValue(raw.confidence);
  if (confidence != null) patch.confidence = Math.max(0, Math.min(1, confidence));
  return patch;
}

function sanitizeCourseSourceDraft(courseId: string, raw: Record<string, unknown>): Omit<CourseSource, "id" | "createdAt"> | null {
  const title = textValue(raw.title ?? raw.fileName, 160);
  if (!title) return null;
  const typeRaw = textValue(raw.type, 24) as CourseSource["type"] | undefined;
  return {
    courseId,
    type: typeRaw && COURSE_SOURCE_TYPES.has(typeRaw) ? typeRaw : "manual",
    title,
    ...(textValue(raw.fileName, 180) ? { fileName: textValue(raw.fileName, 180) } : {}),
    ...(multilineValue(raw.rawText, 8000) ? { rawText: multilineValue(raw.rawText, 8000) } : {}),
  };
}

function duplicateCourseItem(items: CourseItem[], draft: Pick<CourseItem, "courseId" | "type" | "title" | "date" | "start" | "sourceId">): CourseItem | undefined {
  const title = draft.title.trim().toLowerCase();
  return items.find((item) => item.courseId === draft.courseId
    && item.type === draft.type
    && item.title.trim().toLowerCase() === title
    && (item.date || "") === (draft.date || "")
    && (item.start || "") === (draft.start || "")
    && (item.sourceId || "") === (draft.sourceId || ""));
}

function duplicateCourseSource(sources: CourseSource[], draft: Pick<CourseSource, "courseId" | "type" | "title" | "fileName">): CourseSource | undefined {
  const title = draft.title.trim().toLowerCase();
  const fileName = (draft.fileName || "").trim().toLowerCase();
  return sources.find((source) => source.courseId === draft.courseId
    && source.type === draft.type
    && source.title.trim().toLowerCase() === title
    && (source.fileName || "").trim().toLowerCase() === fileName);
}

function sameLmsCourseRef(left: LmsCourseRef | undefined, right: LmsCourseRef): boolean {
  return !!left && left.provider === right.provider && left.connectionId === right.connectionId && left.externalId === right.externalId;
}

function lmsItemTitleKey(title: string): string {
  return title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function sameLmsItem(item: CourseItem, incoming: LmsNormalizedCourse["items"][number], ref: LmsItemRef): boolean {
  if (sameLmsCourseRef(item.lmsRef, ref)) return true;
  return item.type === incoming.type
    && lmsItemTitleKey(item.title) === lmsItemTitleKey(incoming.title)
    && (item.date || "") === (incoming.date || "");
}

function mergeLmsCourseIntoState(
  state: State,
  connection: LmsConnection,
  incoming: LmsNormalizedCourse,
  requestedCourseId?: string,
): { state: State; courseId: string | null } {
  if (!incoming.externalId || !incoming.name) return { state, courseId: null };
  const courseRef: LmsCourseRef = { provider: connection.provider, connectionId: connection.id, externalId: incoming.externalId };
  const linked = state.courses.find((course) => course.lmsRefs?.some((ref) => sameLmsCourseRef(ref, courseRef)));
  const requested = requestedCourseId ? state.courses.find((course) => course.id === requestedCourseId) : undefined;
  const existing = requested || linked;
  const now = Date.now();
  const courseId = existing?.id || uid();
  const course: Course = existing
    ? {
        ...existing,
        instructor: existing.instructor || incoming.instructor,
        location: existing.location || incoming.location,
        room: existing.room || incoming.room,
        credits: existing.credits || incoming.credits,
        gradingContract: existing.gradingContract || incoming.gradingContract,
        lmsRefs: Array.from(new Map([...(existing.lmsRefs || []), courseRef].map((ref) => [`${ref.provider}:${ref.connectionId}:${ref.externalId}`, ref])).values()),
        updatedAt: nextUpdatedAt(existing.updatedAt),
      }
    : {
        id: courseId,
        code: incoming.code,
        name: incoming.name,
        term: incoming.term || inferTerm(dayjs().format("YYYY-MM-DD")),
        color: pickCourseColor(state.courses.length),
        priority: "normal",
        weeklyStudyHours: 3,
        autoCreated: true,
        ...(incoming.instructor ? { instructor: incoming.instructor } : {}),
        ...(incoming.location ? { location: incoming.location } : {}),
        ...(incoming.room ? { room: incoming.room } : {}),
        ...(incoming.credits ? { credits: incoming.credits } : {}),
        ...(incoming.gradingContract ? { gradingContract: incoming.gradingContract } : {}),
        lmsRefs: [courseRef],
        createdAt: now,
        updatedAt: now,
      };

  const courses = existing ? state.courses.map((candidate) => candidate.id === courseId ? course : candidate) : [course, ...state.courses];
  const existingSource = state.courseSources.find((source) => source.courseId === courseId && sameLmsCourseRef(source.lmsRef, courseRef));
  const sourceId = existingSource?.id || uid();
  const source: CourseSource = existingSource
    ? { ...existingSource, title: `${lmsProviderLabel(connection.provider)} sync`, updatedAt: now }
    : { id: sourceId, courseId, type: "schedule", title: `${lmsProviderLabel(connection.provider)} sync`, lmsRef: courseRef, createdAt: now, updatedAt: now };
  const courseSources = existingSource
    ? state.courseSources.map((candidate) => candidate.id === existingSource.id ? source : candidate)
    : [source, ...state.courseSources];

  const nextItems = [...state.courseItems];
  for (const incomingItem of incoming.items) {
    const itemRef: LmsItemRef = { provider: connection.provider, connectionId: connection.id, externalId: incomingItem.externalId };
    const index = nextItems.findIndex((item) => item.courseId === courseId && sameLmsItem(item, incomingItem, itemRef));
    if (index >= 0) {
      const previous = nextItems[index];
      nextItems[index] = {
        ...previous,
        type: incomingItem.type,
        title: incomingItem.title,
        ...(incomingItem.date ? { date: incomingItem.date } : {}),
        ...(incomingItem.start ? { start: incomingItem.start } : {}),
        ...(incomingItem.end ? { end: incomingItem.end } : {}),
        // LMS grade fields are authoritative snapshots. Clear an old source grade
        // when the platform now reports it as ungraded or omits that weight.
        weight: incomingItem.weight,
        score: incomingItem.score,
        ...(incomingItem.notes ? { notes: incomingItem.notes } : {}),
        sourceId,
        lmsRef: itemRef,
        confidence: 1,
        status: previous.status === "done" ? "done" : "approved",
        updatedAt: nextUpdatedAt(previous.updatedAt),
      };
    } else {
      nextItems.unshift({
        id: uid(),
        courseId,
        sourceId,
        type: incomingItem.type,
        title: incomingItem.title,
        ...(incomingItem.date ? { date: incomingItem.date } : {}),
        ...(incomingItem.start ? { start: incomingItem.start } : {}),
        ...(incomingItem.end ? { end: incomingItem.end } : {}),
        ...(incomingItem.weight ? { weight: incomingItem.weight } : {}),
        ...(incomingItem.score ? { score: incomingItem.score } : {}),
        ...(incomingItem.notes ? { notes: incomingItem.notes } : {}),
        lmsRef: itemRef,
        confidence: 1,
        status: "approved",
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  const importedCourseIds = Array.from(new Set([...connection.importedCourseIds, courseId])).slice(-500);
  const lmsConnections = state.lmsConnections.map((candidate) => candidate.id === connection.id
    ? { ...candidate, status: "connected" as const, lastSyncedAt: now, lastError: undefined, importedCourseIds, updatedAt: nextUpdatedAt(candidate.updatedAt) }
    : candidate);
  return { state: { ...state, courses, courseSources, courseItems: nextItems, lmsConnections }, courseId };
}

function lmsProviderLabel(provider: LmsConnection["provider"]): string {
  return provider === "studium" ? "StudiUM" : provider[0].toUpperCase() + provider.slice(1);
}

function sanitizeUserGoal(raw: Record<string, unknown>): Omit<Goal, "id" | "createdAt"> | null {
  const title = textValue(raw.title, 120);
  if (!title) return null;
  const kind = raw.kind === "event" ? "event" : "money";
  return {
    kind,
    title,
    emoji: textValue(raw.emoji, 8) || (kind === "money" ? "💰" : "🎯"),
    ...(numberValue(raw.targetAmount) != null ? { targetAmount: roundMoney(safeNonNegative(numberValue(raw.targetAmount))) } : {}),
    ...(numberValue(raw.savedAmount) != null ? { savedAmount: roundMoney(safeNonNegative(numberValue(raw.savedAmount))) } : {}),
    ...(isoDateValue(raw.deadline) ? { deadline: isoDateValue(raw.deadline) } : {}),
    ...(textValue(raw.destination, 120) ? { destination: textValue(raw.destination, 120) } : {}),
    ...(isoDateValue(raw.startDate) ? { startDate: isoDateValue(raw.startDate) } : {}),
    ...(raw.cadence === "daily" || raw.cadence === "weekly" ? { cadence: raw.cadence } : {}),
  };
}

function userGoalPatch(raw: Record<string, unknown>): Partial<Goal> {
  const patch: Partial<Goal> = {};
  if (raw.kind === "money" || raw.kind === "event") patch.kind = raw.kind;
  if (Object.prototype.hasOwnProperty.call(raw, "title")) {
    const title = textValue(raw.title, 120);
    if (title) patch.title = title;
  }
  if (Object.prototype.hasOwnProperty.call(raw, "emoji")) patch.emoji = textValue(raw.emoji, 8) || "🎯";
  for (const key of ["targetAmount", "savedAmount"] as const) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      const n = numberValue(raw[key]);
      if (n != null) patch[key] = roundMoney(safeNonNegative(n));
    }
  }
  if (Object.prototype.hasOwnProperty.call(raw, "deadline")) patch.deadline = isoDateValue(raw.deadline);
  if (Object.prototype.hasOwnProperty.call(raw, "destination")) patch.destination = textValue(raw.destination, 120);
  if (Object.prototype.hasOwnProperty.call(raw, "startDate")) patch.startDate = isoDateValue(raw.startDate);
  if (Object.prototype.hasOwnProperty.call(raw, "cadence")) {
    patch.cadence = raw.cadence === "daily" || raw.cadence === "weekly" ? raw.cadence : undefined;
  }
  return patch;
}

function normalizeUserGoalRecord(raw: Partial<Goal> & Record<string, unknown>, now = Date.now()): Goal | null {
  const title = textValue(raw.title, 120);
  if (!title) return null;
  const kind: Goal["kind"] = raw.kind === "event" ? "event" : "money";
  const createdAt = numberValue(raw.createdAt) != null && numberValue(raw.createdAt)! >= 0 ? numberValue(raw.createdAt)! : now;
  const updatedAt = Math.max(createdAt, numberValue(raw.updatedAt) ?? now);
  const base: Goal = {
    id: textValue(raw.id, 100) || uid(),
    kind,
    title,
    emoji: textValue(raw.emoji, 8) || (kind === "money" ? "💰" : "🎯"),
    createdAt,
    updatedAt,
  };
  if (kind === "event") {
    return {
      ...base,
      ...(isoDateValue(raw.startDate) ? { startDate: isoDateValue(raw.startDate) } : {}),
      ...(raw.cadence === "daily" || raw.cadence === "weekly" ? { cadence: raw.cadence } : {}),
    };
  }
  const targetAmount = roundMoney(safeNonNegative(numberValue(raw.targetAmount) ?? 0));
  if (!(targetAmount > 0)) return null;
  return {
    ...base,
    targetAmount,
    savedAmount: roundMoney(safeNonNegative(numberValue(raw.savedAmount) ?? 0)),
    ...(isoDateValue(raw.deadline) ? { deadline: isoDateValue(raw.deadline) } : {}),
    ...(textValue(raw.destination, 120) ? { destination: textValue(raw.destination, 120) } : {}),
  };
}

function courseSourcePatch(raw: Record<string, unknown>): Partial<CourseSource> {
  const patch: Partial<CourseSource> = {};
  const type = textValue(raw.type, 24) as CourseSource["type"] | undefined;
  if (type && COURSE_SOURCE_TYPES.has(type)) patch.type = type;
  if (Object.prototype.hasOwnProperty.call(raw, "title")) {
    const title = textValue(raw.title, 160);
    if (title) patch.title = title;
  }
  if (Object.prototype.hasOwnProperty.call(raw, "fileName")) patch.fileName = textValue(raw.fileName, 180);
  if (Object.prototype.hasOwnProperty.call(raw, "rawText")) patch.rawText = multilineValue(raw.rawText, 8000);
  return patch;
}

function workProfileFromRaw(raw: Record<string, unknown>, index: number, fallbackWage: number): WorkProfile {
  return {
    id: textValue(raw.id, 80) || uid(),
    name: textValue(raw.name, 80) || `Job ${index + 1}`,
    color: normalizeHexColor(raw.color) || ["#5b8cff", "#34d399", "#f59e0b", "#ff6b9d", "#18e0c8", "#a78bfa"][index % 6],
    ...(numberValue(raw.wage) != null ? { wage: roundMoney(safeNonNegative(numberValue(raw.wage))) } : { wage: fallbackWage }),
    sourceLabels: stringArray(raw.sourceLabels, 20),
    active: boolValue(raw.active) ?? true,
  };
}

function investmentPatch(raw: Record<string, unknown>): Partial<InvestmentProfile> {
  const patch: Partial<InvestmentProfile> = {};
  for (const key of ["currentWealth", "customPayCutPct", "investPayPct", "investCommissionPct", "annualReturnPct", "years", "monthlyBudget"] as const) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      const n = numberValue(raw[key]);
      if (n != null) patch[key] = roundMoney(safeNonNegative(n)) as never;
    }
  }
  const payRegion = textValue(raw.payRegion, 16) as InvestmentProfile["payRegion"] | undefined;
  if (payRegion && ["auto", "quebec", "canada", "us", "other"].includes(payRegion)) patch.payRegion = payRegion;
  if (Array.isArray(raw.payImportLabels)) patch.payImportLabels = stringArray(raw.payImportLabels, 40);
  if (raw.paySchedule && typeof raw.paySchedule === "object") patch.paySchedule = normalizePaySchedule(raw.paySchedule as InvestmentProfile["paySchedule"]);
  if (Array.isArray(raw.workProfiles)) {
    patch.workProfiles = raw.workProfiles
      .filter((v) => v && typeof v === "object")
      .map((v, i) => workProfileFromRaw(v as Record<string, unknown>, i, 0));
  }
  return patch;
}

function settingsPatch(s: State, raw: Record<string, unknown>): Partial<State> {
  const patch: Partial<State> = {};
  const themeMode = textValue(raw.themeMode, 16) as State["themeMode"] | undefined;
  if (themeMode && SAFE_THEME_MODES.has(themeMode)) patch.themeMode = themeMode;
  const accent = textValue(raw.accent, 24) as Accent | undefined;
  if (accent && (ALL_ACCENTS as readonly string[]).includes(accent) && accentUnlocked(accent, s.tier, s.ownedThemes)) patch.accent = accent;
  const mapsProvider = textValue(raw.mapsProvider, 16) as MapsProvider | undefined;
  if (mapsProvider && SAFE_MAPS_PROVIDERS.has(mapsProvider)) patch.mapsProvider = mapsProvider;
  const sound = boolValue(raw.soundEffectsEnabled);
  if (sound != null) patch.soundEffectsEnabled = sound;
  if (Array.isArray(raw.todayCards)) {
    patch.todayCards = sanitizeTodayCards(stringArray(raw.todayCards, ALL_TODAY_CARDS.length));
    patch.todayCardsVersion = TODAY_CARDS_VERSION;
  }
  if (Array.isArray(raw.bottomTabs)) patch.bottomTabs = sanitizeBottomTabs(stringArray(raw.bottomTabs, 5));
  const language = textValue(raw.language, 8) as Lang | undefined;
  if (language && (LANGS as readonly string[]).includes(language)) patch.language = language;
  const languageAuto = boolValue(raw.languageAuto);
  if (languageAuto != null) patch.languageAuto = languageAuto;
  // Accept goal fields whether the model nests them under "goals" or puts them at
  // the top level (it does both); sanitizeGoalPatch only picks known goal keys.
  {
    const goalSrc = { ...raw, ...(raw.goals && typeof raw.goals === "object" ? raw.goals as Record<string, unknown> : {}) };
    const goals = sanitizeGoalPatch(goalSrc);
    if (Object.keys(goals).length) patch.goals = normalizeGoals({ ...s.goals, ...goals });
  }
  if (raw.userProfile && typeof raw.userProfile === "object") patch.userProfile = normalizeUserProfile({ ...s.userProfile, ...(raw.userProfile as Partial<UserProfile>) });
  if (raw.notifPrefs && typeof raw.notifPrefs === "object") {
    const p = raw.notifPrefs as Partial<NotifPrefs>;
    patch.notifPrefs = {
      ...s.notifPrefs,
      ...(typeof p.enabled === "boolean" ? { enabled: p.enabled } : {}),
      ...(typeof p.eventReminders === "boolean" ? { eventReminders: p.eventReminders } : {}),
      ...(numberValue(p.leadMinutes) != null ? { leadMinutes: Math.max(0, Math.min(1440, Math.round(numberValue(p.leadMinutes)!))) } : {}),
      ...(typeof p.dailyCheckin === "boolean" ? { dailyCheckin: p.dailyCheckin } : {}),
      ...(numberValue(p.checkinHour) != null ? { checkinHour: Math.max(0, Math.min(23, Math.round(numberValue(p.checkinHour)!))) } : {}),
      ...(typeof p.morningSummary === "boolean" ? { morningSummary: p.morningSummary } : {}),
      ...(numberValue(p.summaryHour) != null ? { summaryHour: Math.max(0, Math.min(23, Math.round(numberValue(p.summaryHour)!))) } : {}),
      ...(typeof p.predayReminders === "boolean" ? { predayReminders: p.predayReminders } : {}),
      ...(numberValue(p.predayHour) != null ? { predayHour: Math.max(0, Math.min(23, Math.round(numberValue(p.predayHour)!))) } : {}),
    };
  }
  return patch;
}

function appSnapshotValue(s: State, domain: PlannerAppDomain, id?: string): unknown {
  if (domain === "expense") return s.expenses.find((x) => x.id === id);
  if (domain === "debt") return s.debts.find((x) => x.id === id);
  if (domain === "goal") return s.userGoals.find((x) => x.id === id);
  if (domain === "course") {
    const course = s.courses.find((x) => x.id === id);
    if (!course) return undefined;
    return {
      course,
      sources: s.courseSources.filter((x) => x.courseId === id),
      items: s.courseItems.filter((x) => x.courseId === id),
      events: s.events.filter((x) => x.courseId === id).map((event) => ({ ...event })),
    };
  }
  if (domain === "courseItem") {
    const item = s.courseItems.find((x) => x.id === id);
    if (!item) return undefined;
    return {
      item,
      events: s.events.filter((event) => event.courseItemId === id).map((event) => ({ ...event })),
    };
  }
  if (domain === "courseSource") {
    const source = s.courseSources.find((x) => x.id === id);
    if (!source) return undefined;
    const items = s.courseItems.filter((x) => x.sourceId === id);
    const itemIds = new Set(items.map((item) => item.id));
    return {
      source,
      items,
      course: s.courses.find((course) => course.id === source.courseId),
      events: s.events.filter((event) => event.sourceId === id || (!!event.courseItemId && itemIds.has(event.courseItemId))).map((event) => ({ ...event })),
    };
  }
  if (domain === "pomodoro") return { settings: s.pomodoroSettings, timer: s.pomodoroTimer };
  if (domain === "investmentProfile" || domain === "workProfile") return s.investmentProfile;
  return undefined;
}

function appPreviewSnapshotValue(s: State, snap: AppChangeSnapshot): unknown {
  if (snap.domain === "settings") {
    const keys = Object.keys((snap.value && typeof snap.value === "object" ? snap.value : {}) as Record<string, unknown>);
    return Object.fromEntries(keys.map((key) => [key, (s as unknown as Record<string, unknown>)[key]]));
  }
  if (snap.domain === "workProfile") return (s.investmentProfile.workProfiles || []).find((profile) => profile.id === snap.id);
  return appSnapshotValue(s, snap.domain, snap.id);
}

function appAfterSnapshots(s: State, before: AppChangeSnapshot[], added: AppChangeSnapshot[]): AppChangeSnapshot[] {
  const refs = new Map<string, AppChangeSnapshot>();
  for (const snap of [...before, ...added]) {
    const key = `${snap.domain}:${snap.id || "singleton"}`;
    if (!refs.has(key)) refs.set(key, snap);
  }
  return [...refs.values()].map((snap) => ({
    domain: snap.domain,
    ...(snap.id ? { id: snap.id } : {}),
    value: appPreviewSnapshotValue(s, snap),
  }));
}

function appSnapshotMatches(current: unknown, expected: unknown): boolean {
  return JSON.stringify(current) === JSON.stringify(expected);
}

function removeAddedSnapshot(s: State, snap: AppChangeSnapshot): State {
  const id = snap.id;
  if (!id) return s;
  if (snap.domain === "expense") return { ...s, expenses: s.expenses.filter((x) => x.id !== id) };
  if (snap.domain === "debt") return { ...s, debts: s.debts.filter((x) => x.id !== id) };
  if (snap.domain === "goal") return { ...s, userGoals: s.userGoals.filter((x) => x.id !== id) };
  if (snap.domain === "course") {
    return {
      ...s,
      courses: s.courses.filter((x) => x.id !== id),
      courseSources: s.courseSources.filter((x) => x.courseId !== id),
      courseItems: s.courseItems.filter((x) => x.courseId !== id),
      courseImports: s.courseImports.map((job) => job.courseId === id ? { ...job, dismissed: true } : job),
      flashcardGenerationJobs: s.flashcardGenerationJobs.map((job) => job.courseId === id ? { ...job, dismissed: true } : job),
      events: s.events.map((e) => e.courseId === id ? { ...e, courseId: undefined, courseItemId: undefined, sourceId: undefined, courseComponent: undefined, courseSection: undefined, courseAutoLinkSuppressed: true } : e),
    };
  }
  if (snap.domain === "courseItem") return { ...s, courseItems: s.courseItems.filter((x) => x.id !== id), events: s.events.map((e) => e.courseItemId === id ? { ...e, courseItemId: undefined } : e) };
  if (snap.domain === "courseSource") {
    const removedSource = s.courseSources.find((source) => source.id === id);
    const itemIds = new Set(s.courseItems.filter((item) => item.sourceId === id).map((item) => item.id));
    const remainingSources = s.courseSources.filter((source) => source.id !== id);
    const shouldClearContract = !!removedSource
      && GRADING_COURSE_SOURCE_TYPES.has(removedSource.type)
      && !remainingSources.some((source) => (
        source.courseId === removedSource.courseId
        && GRADING_COURSE_SOURCE_TYPES.has(source.type)
      ));
    return {
      ...s,
      courseSources: remainingSources,
      courseItems: s.courseItems.filter((x) => x.sourceId !== id),
      courseImports: s.courseImports.map((job) => job.sourceId === id ? { ...job, dismissed: true } : job),
      flashcardGenerationJobs: s.flashcardGenerationJobs.map((job) => job.sourceId === id ? { ...job, dismissed: true } : job),
      events: s.events.map((e) => e.sourceId === id || (!!e.courseItemId && itemIds.has(e.courseItemId)) ? { ...e, sourceId: undefined, courseItemId: undefined } : e),
      ...(shouldClearContract ? {
        courses: s.courses.map((course) => course.id === removedSource.courseId && course.gradingContract
          ? { ...course, gradingContract: undefined, updatedAt: nextUpdatedAt(course.updatedAt) }
          : course),
      } : {}),
    };
  }
  if (snap.domain === "workProfile") {
    return { ...s, investmentProfile: normalizeInvestmentProfile({ ...s.investmentProfile, workProfiles: (s.investmentProfile.workProfiles || []).filter((x) => x.id !== id) }) };
  }
  if (snap.domain === "pomodoro") return s;
  return s;
}

function restoreSnapshot(s: State, snap: AppChangeSnapshot): State {
  if (snap.domain === "settings") return { ...s, ...(snap.value as Partial<State>) };
  if (snap.domain === "pomodoro" && snap.value && typeof snap.value === "object") {
    const value = snap.value as { settings?: Partial<PomodoroSettings>; timer?: PomodoroTimerState };
    const settings = normalizePomodoroSettings(value.settings);
    return { ...s, pomodoroSettings: settings, pomodoroTimer: normalizePomodoroTimerState(value.timer, settings) };
  }
  if (snap.domain === "investmentProfile" || snap.domain === "workProfile") return { ...s, investmentProfile: normalizeInvestmentProfile(snap.value as InvestmentProfile) };
  if (snap.domain === "expense" && snap.value) {
    const value = snap.value as Expense;
    return { ...s, expenses: s.expenses.some((x) => x.id === value.id) ? s.expenses.map((x) => x.id === value.id ? value : x) : [value, ...s.expenses] };
  }
  if (snap.domain === "debt" && snap.value) {
    const value = snap.value as Debt;
    return { ...s, debts: s.debts.some((x) => x.id === value.id) ? s.debts.map((x) => x.id === value.id ? value : x) : [value, ...s.debts] };
  }
  if (snap.domain === "goal" && snap.value) {
    const value = snap.value as Goal;
    return { ...s, userGoals: s.userGoals.some((x) => x.id === value.id) ? s.userGoals.map((x) => x.id === value.id ? value : x) : [value, ...s.userGoals] };
  }
  if (snap.domain === "course" && snap.value) {
    const value = snap.value as { course?: Course; sources?: CourseSource[]; items?: CourseItem[]; events?: SchedEvent[] };
    if (!value.course) return s;
    const sourceIds = new Set((value.sources || []).map((x) => x.id));
    const itemIds = new Set((value.items || []).map((x) => x.id));
    const eventMap = new Map((value.events || []).map((x) => [x.id, x]));
    return {
      ...s,
      courses: s.courses.some((x) => x.id === value.course!.id) ? s.courses.map((x) => x.id === value.course!.id ? value.course! : x) : [value.course, ...s.courses],
      courseSources: [...(value.sources || []), ...s.courseSources.filter((x) => !sourceIds.has(x.id))],
      courseItems: [...(value.items || []), ...s.courseItems.filter((x) => !itemIds.has(x.id))],
      events: s.events.map((e) => eventMap.get(e.id) || e),
    };
  }
  if (snap.domain === "courseItem" && snap.value) {
    const composite = snap.value as { item?: CourseItem; events?: SchedEvent[] };
    const value = composite.item || snap.value as CourseItem;
    const eventMap = new Map((composite.events || []).map((event) => [event.id, event]));
    return {
      ...s,
      courseItems: s.courseItems.some((x) => x.id === value.id) ? s.courseItems.map((x) => x.id === value.id ? value : x) : [value, ...s.courseItems],
      events: s.events.map((event) => eventMap.get(event.id) || event),
    };
  }
  if (snap.domain === "courseSource" && snap.value) {
    const value = snap.value as { source?: CourseSource; items?: CourseItem[]; course?: Course; events?: SchedEvent[] };
    if (!value.source) return s;
    const itemIds = new Set((value.items || []).map((x) => x.id));
    const eventMap = new Map((value.events || []).map((event) => [event.id, event]));
    return {
      ...s,
      courseSources: s.courseSources.some((x) => x.id === value.source!.id) ? s.courseSources.map((x) => x.id === value.source!.id ? value.source! : x) : [value.source, ...s.courseSources],
      courseItems: [...(value.items || []), ...s.courseItems.filter((x) => !itemIds.has(x.id))],
      courses: value.course
        ? s.courses.map((course) => course.id === value.course!.id ? value.course! : course)
        : s.courses,
      events: s.events.map((event) => eventMap.get(event.id) || event),
    };
  }
  return s;
}

// ── v3 generic-op layer ────────────────────────────────────────────────────
// The 6 generic ops let the server mutate any registered slice/known field
// without a client rebuild. They are translated into a computed `edit` and run
// through the SAME validated per-domain edit path, so money math and record
// integrity stay behind the existing tested validators (no raw writeback).
const GENERIC_APP_OPS = new Set<PlannerAppOperation>(["merge", "append", "remove", "toggle", "increment", "setPath"]);
const LEGACY_APP_OPS = new Set<PlannerAppOperation>(["add", "edit", "delete", "set", "contribute"]);
const KNOWN_APP_DOMAINS = new Set<PlannerAppDomain>(["expense", "debt", "goal", "course", "courseItem", "courseSource", "workProfile", "investmentProfile", "pomodoro", "settings"]);
// Roots the generic engine must never write (identity / billing / timestamps /
// prototype-pollution vectors).
const FORBIDDEN_GENERIC_KEYS = new Set(["id", "createdAt", "updatedAt", "tier", "billing", "entitlement", "subscription", "productId", "appUserId", "__proto__", "constructor", "prototype"]);
// Domains whose record is a whole-state singleton (no id lookup). workProfile is
// NOT here — it is a COLLECTION (investmentProfile.workProfiles[]) addressed by id.
const SINGLETON_APP_DOMAINS = new Set<PlannerAppDomain>(["investmentProfile", "pomodoro", "settings"]);

/** Build a nested patch object from a dotted path ("goals.studyTarget" → {goals:{studyTarget:v}}). Depth-capped. */
function buildNestedPatch(path: string, value: unknown, maxDepth = 6): Record<string, unknown> | null {
  const parts = String(path || "").split(".").map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.length > maxDepth) return null;
  if (parts.some((p) => FORBIDDEN_GENERIC_KEYS.has(p))) return null;
  const root: Record<string, unknown> = {};
  let cursor = root;
  parts.forEach((part, i) => {
    if (i === parts.length - 1) cursor[part] = value;
    else { const next: Record<string, unknown> = {}; cursor[part] = next; cursor = next; }
  });
  return root;
}

/** The current record for a generic op that needs to read state (increment/toggle/append/remove). */
function genericOpRecord(s: State, change: PlannerAppChange): Record<string, unknown> | null {
  // workProfile is a collection inside investmentProfile.workProfiles — look up
  // the specific profile by id (NOT the whole investmentProfile singleton).
  if (change.domain === "workProfile") {
    if (!change.id) return null;
    const wp = (s.investmentProfile.workProfiles || []).find((x) => x.id === change.id);
    return wp ? { ...(wp as unknown as Record<string, unknown>) } : null;
  }
  if (change.domain === "investmentProfile") return { ...(s.investmentProfile as unknown as Record<string, unknown>) };
  // settings fields live on the state root (themeMode, accent, soundEffectsEnabled,
  // notifPrefs, goals, …) — read from there so toggle/increment see live values.
  if (change.domain === "settings") return s as unknown as Record<string, unknown>;
  const rec = appSnapshotValue(s, change.domain, change.id);
  return rec && typeof rec === "object" ? { ...(rec as Record<string, unknown>) } : null;
}

/** Translate a generic op into an `edit` patch and run it through the validated
 * edit path. Returns the new state; pushes a structured-ish failure string on
 * problems (the wrapper maps it to a machine code for the server feedback loop). */
function applyGenericAppOp(s: State, change: PlannerAppChange, before: AppChangeSnapshot[], added: AppChangeSnapshot[], summaries: string[], failures: string[]): State {
  // Every generic op targets an EXISTING record. Collection domains need an id;
  // singletons (investmentProfile/settings) don't. Without this, merge/setPath on
  // a record domain with no id would silently no-op.
  if (!SINGLETON_APP_DOMAINS.has(change.domain) && !change.id) {
    failures.push(`[MISSING_REQUIRED] I need to know which ${APP_DOMAIN_LABELS[change.domain] || "item"} to change.`);
    return s;
  }
  const raw = payloadFor(change);
  const field = textValue(raw.field ?? raw.key ?? raw.name, 80);
  const path = textValue(raw.path, 200);
  const value = raw.value;

  let patch: Record<string, unknown> | null = null;

  if (change.op === "merge") {
    // merge: shallow-merge the provided object into the record via edit validators
    const bag = obj(change.data) && Object.keys(obj(change.data)).length ? obj(change.data) : obj(raw);
    patch = { ...bag };
    delete (patch as any).field; delete (patch as any).path; delete (patch as any).key; delete (patch as any).value;
    for (const k of Object.keys(patch)) if (FORBIDDEN_GENERIC_KEYS.has(k)) delete (patch as any)[k];
  } else if (change.op === "setPath") {
    if (path) patch = buildNestedPatch(path, value);
    else if (field && !FORBIDDEN_GENERIC_KEYS.has(field)) patch = { [field]: value };
  } else if (change.op === "toggle") {
    if (!field || FORBIDDEN_GENERIC_KEYS.has(field)) patch = null;
    else { const rec = genericOpRecord(s, change); if (!rec) { failures.push(`[TARGET_NOT_FOUND] I couldn't find that ${APP_DOMAIN_LABELS[change.domain] || "item"} to update.`); return s; } patch = { [field]: !boolValue(rec[field]) }; }
  } else if (change.op === "increment") {
    const by = numberValue(value ?? raw.amount ?? raw.by);
    if (!field || by == null || FORBIDDEN_GENERIC_KEYS.has(field)) patch = null;
    else { const rec = genericOpRecord(s, change); if (!rec) { failures.push(`[TARGET_NOT_FOUND] I couldn't find that ${APP_DOMAIN_LABELS[change.domain] || "item"} to update.`); return s; } patch = { [field]: (numberValue(rec[field]) ?? 0) + by }; }
  } else if (change.op === "append" || change.op === "remove") {
    if (!field || FORBIDDEN_GENERIC_KEYS.has(field)) patch = null;
    else {
      const rec = genericOpRecord(s, change);
      if (!rec) { failures.push(`[TARGET_NOT_FOUND] I couldn't find that ${APP_DOMAIN_LABELS[change.domain] || "item"} to update.`); return s; }
      const arr = Array.isArray(rec[field]) ? [...(rec[field] as unknown[])] : [];
      if (change.op === "append") patch = { [field]: [...arr, value].slice(0, 200) };
      else patch = { [field]: arr.filter((x) => JSON.stringify(x) !== JSON.stringify(value)) };
    }
  }

  if (!patch || !Object.keys(patch).length) {
    failures.push(`[VALIDATION_REJECTED] I couldn't apply that ${change.op} — the target field or value was missing or not allowed.`);
    return s;
  }
  // Reuse the validated edit path (per-domain sanitizers keep records consistent).
  return applyPlannerAppChange(s, { domain: change.domain, op: "edit", id: change.id, data: patch }, before, added, summaries, failures);
}

function applyPlannerAppChange(s: State, change: PlannerAppChange, before: AppChangeSnapshot[], added: AppChangeSnapshot[], summaries: string[], failures: string[]): State {
  // v3: route generic ops + unknown domains before the legacy per-domain switch.
  if (GENERIC_APP_OPS.has(change.op)) return applyGenericAppOp(s, change, before, added, summaries, failures);
  if (!KNOWN_APP_DOMAINS.has(change.domain)) {
    failures.push(`[UNKNOWN_DOMAIN] I don't know how to change "${change.domain}" in this app yet.`);
    return s;
  }
  // A legacy (non-generic) op the client doesn't implement: report UNKNOWN_OP
  // explicitly so the server can distinguish "unsupported op" from "not found".
  if (!LEGACY_APP_OPS.has(change.op)) {
    failures.push(`[UNKNOWN_OP] I can't "${change.op}" a ${APP_DOMAIN_LABELS[change.domain] || "record"} yet.`);
    return s;
  }
  const raw = payloadFor(change);
  if (change.domain === "expense") {
    if (change.op === "add") {
      const amount = roundMoney(safeNonNegative(numberValue(raw.amount) ?? 0));
      if (amount <= 0) {
        failures.push(`I couldn't log "${textValue(raw.title ?? raw.name, 60) || "that"}" — no amount was given.`);
        return s;
      }
      const id = uid();
      const entry = sanitizeExpense({
        id,
        title: textValue(raw.title ?? raw.name, 120) || (raw.flow === "income" ? "Income" : "Expense"),
        amount,
        category: String(raw.category || (raw.flow === "income" ? "wage" : "other")) as Expense["category"],
        date: isoDateValue(raw.date) || dayjs().format("YYYY-MM-DD"),
        ...(multilineValue(raw.notes, 1000) ? { notes: multilineValue(raw.notes, 1000) } : {}),
        recurring: recurrenceValue(raw.recurring) || "none",
        flow: raw.flow === "income" ? "income" : "expense",
        ...(boolValue(raw.essential) != null ? { essential: boolValue(raw.essential) } : {}),
      });
      added.push({ domain: "expense", id, value: entry });
      summaries.push(`Added ${entry.flow === "income" ? "income" : "expense"}: ${entry.title}`);
      return { ...s, expenses: [entry, ...s.expenses] };
    }
    if ((change.op === "edit" || change.op === "set") && change.id) {
      const prev = s.expenses.find((x) => x.id === change.id);
      if (!prev) { failures.push(describeFailedChange(change)); return s; }
      const patch = expensePatch(raw);
      if (!Object.keys(patch).length) return s;
      before.push({ domain: "expense", id: prev.id, value: prev });
      summaries.push(`Updated money entry: ${prev.title}`);
      return { ...s, expenses: s.expenses.map((x) => x.id === prev.id ? sanitizeExpense({ ...x, ...patch }) : x) };
    }
    if (change.op === "delete" && change.id) {
      const prev = s.expenses.find((x) => x.id === change.id);
      if (!prev) { failures.push(describeFailedChange(change)); return s; }
      before.push({ domain: "expense", id: prev.id, value: prev });
      summaries.push(`Deleted money entry: ${prev.title}`);
      return { ...s, expenses: s.expenses.filter((x) => x.id !== prev.id) };
    }
  }
  if (change.domain === "debt") {
    if (change.op === "add") {
      const id = uid();
      const now = Date.now();
      const debt = sanitizeDebt({
        id,
        kind: String(raw.kind || "other") as Debt["kind"],
        name: textValue(raw.name ?? raw.title, 120) || "Debt",
        balance: numberValue(raw.balance ?? raw.amount) ?? 0,
        ...(numberValue(raw.apr) != null ? { apr: numberValue(raw.apr) } : {}),
        ...(numberValue(raw.minPayment) != null ? { minPayment: numberValue(raw.minPayment) } : {}),
        ...(numberValue(raw.monthlyBudget) != null ? { monthlyBudget: numberValue(raw.monthlyBudget) } : {}),
        ...(numberValue(raw.dueDay) != null ? { dueDay: Math.max(1, Math.min(31, Math.round(numberValue(raw.dueDay)!))) } : {}),
        createdAt: now,
        updatedAt: now,
      });
      added.push({ domain: "debt", id, value: debt });
      summaries.push(`Added debt: ${debt.name}`);
      return { ...s, debts: [debt, ...s.debts] };
    }
    if ((change.op === "edit" || change.op === "set") && change.id) {
      const prev = s.debts.find((x) => x.id === change.id);
      if (!prev) { failures.push(describeFailedChange(change)); return s; }
      const patch = debtPatch(raw);
      if (!Object.keys(patch).length) return s;
      before.push({ domain: "debt", id: prev.id, value: prev });
      summaries.push(`Updated debt: ${prev.name}`);
      return { ...s, debts: s.debts.map((x) => x.id === prev.id ? sanitizeDebt({ ...x, ...patch, updatedAt: Date.now() }) : x) };
    }
    if (change.op === "delete" && change.id) {
      const prev = s.debts.find((x) => x.id === change.id);
      if (!prev) return s;
      before.push({ domain: "debt", id: prev.id, value: prev });
      summaries.push(`Deleted debt: ${prev.name}`);
      return { ...s, debts: s.debts.filter((x) => x.id !== prev.id) };
    }
  }
  if (change.domain === "goal") {
    if (change.op === "add") {
      const draft = sanitizeUserGoal(raw);
      if (!draft) return s;
      const id = uid();
      const now = Date.now();
      const goal = normalizeUserGoalRecord({ ...draft, id, createdAt: now, updatedAt: now });
      if (!goal) { failures.push(describeFailedChange(change)); return s; }
      added.push({ domain: "goal", id, value: goal });
      summaries.push(`Added goal: ${goal.title}`);
      return { ...s, userGoals: [goal, ...s.userGoals] };
    }
    if ((change.op === "edit" || change.op === "set" || change.op === "contribute") && change.id) {
      const prev = s.userGoals.find((x) => x.id === change.id);
      if (!prev) return s;
      const contribution = numberValue(raw.amount);
      if (change.op === "contribute" && (prev.kind !== "money" || contribution == null || contribution === 0)) return s;
      const patch = change.op === "contribute"
        ? { savedAmount: Math.max(0, (prev.savedAmount || 0) + contribution!) }
        : userGoalPatch(raw);
      const nextGoal = normalizeUserGoalRecord({ ...prev, ...patch, updatedAt: nextUpdatedAt(prev.updatedAt) });
      if (!nextGoal) return s;
      before.push({ domain: "goal", id: prev.id, value: prev });
      summaries.push(`Updated goal: ${prev.title}`);
      return { ...s, userGoals: s.userGoals.map((x) => x.id === prev.id ? nextGoal : x) };
    }
    if (change.op === "delete" && change.id) {
      const prev = s.userGoals.find((x) => x.id === change.id);
      if (!prev) return s;
      before.push({ domain: "goal", id: prev.id, value: prev });
      summaries.push(`Deleted goal: ${prev.title}`);
      return { ...s, userGoals: s.userGoals.filter((x) => x.id !== prev.id) };
    }
  }
  if (change.domain === "course") {
    if (change.op === "add") {
      // Dedupe: if a course with the same code/name already exists, update it
      // instead of creating a duplicate (the model may emit an explicit course
      // "add" alongside items that auto-create/link the same course).
      const existingCourse = s.courses.find((c) => courseRefMatches(c, raw));
      if (existingCourse) {
        const patch = coursePatch(raw);
        if (!Object.keys(patch).length) return s;
        before.push({ domain: "course", id: existingCourse.id, value: appSnapshotValue(s, "course", existingCourse.id) });
        summaries.push(`Updated course: ${existingCourse.code || existingCourse.name}`);
        return { ...s, courses: s.courses.map((x) => x.id === existingCourse.id ? { ...x, ...patch, updatedAt: nextUpdatedAt(x.updatedAt) } : x) };
      }
      const draft = sanitizeCourseDraft(raw, pickCourseColor(s.courses.length));
      if (!draft) { failures.push(describeFailedChange(change)); return s; }
      const id = uid();
      const now = Date.now();
      const course = { ...draft, id, createdAt: now, updatedAt: now };
      added.push({ domain: "course", id, value: course });
      summaries.push(`Added course: ${course.code || course.name}`);
      return { ...s, courses: [course, ...s.courses] };
    }
    if ((change.op === "edit" || change.op === "set") && change.id) {
      const prev = s.courses.find((x) => x.id === change.id);
      if (!prev) return s;
      const patch = coursePatch(raw);
      if (!Object.keys(patch).length) return s;
      before.push({ domain: "course", id: prev.id, value: appSnapshotValue(s, "course", prev.id) });
      summaries.push(`Updated course: ${prev.code || prev.name}`);
      return { ...s, courses: s.courses.map((x) => x.id === prev.id ? { ...x, ...patch, updatedAt: nextUpdatedAt(x.updatedAt) } : x) };
    }
    if (change.op === "delete" && change.id) {
      const prev = s.courses.find((x) => x.id === change.id);
      if (!prev) return s;
      before.push({ domain: "course", id: prev.id, value: appSnapshotValue(s, "course", prev.id) });
      summaries.push(`Deleted course: ${prev.code || prev.name}`);
      return removeAddedSnapshot(s, { domain: "course", id: prev.id });
    }
  }
  if (change.domain === "courseItem") {
    if (change.op === "add") {
      const ensured = ensureCourseForPayload(s, raw, added, summaries);
      s = ensured.state;
      if (!ensured.courseId) return s;
      const rawDraft = sanitizeCourseItemDraft(ensured.courseId, raw);
      if (!rawDraft) return s;
      const draft = rawDraft.sourceId && !s.courseSources.some((source) => source.id === rawDraft.sourceId && source.courseId === ensured.courseId)
        ? { ...rawDraft, sourceId: undefined }
        : rawDraft;
      const duplicate = duplicateCourseItem(s.courseItems, draft);
      if (duplicate) {
        before.push({ domain: "courseItem", id: duplicate.id, value: appSnapshotValue(s, "courseItem", duplicate.id) });
        summaries.push(`Updated workspace item: ${duplicate.title}`);
        return {
          ...s,
          courseItems: s.courseItems.map((item) => item.id === duplicate.id
            ? { ...item, ...draft, updatedAt: nextUpdatedAt(item.updatedAt) }
            : item),
        };
      }
      const id = uid();
      const now = Date.now();
      const item = { ...draft, id, createdAt: now, updatedAt: now };
      added.push({ domain: "courseItem", id, value: item });
      summaries.push(`Added workspace item: ${item.title}`);
      return { ...s, courseItems: [item, ...s.courseItems] };
    }
    if ((change.op === "edit" || change.op === "set") && change.id) {
      const prev = s.courseItems.find((x) => x.id === change.id);
      if (!prev) return s;
      const patch = courseItemPatch(raw);
      if (!Object.keys(patch).length) return s;
      before.push({ domain: "courseItem", id: prev.id, value: appSnapshotValue(s, "courseItem", prev.id) });
      summaries.push(`Updated workspace item: ${prev.title}`);
      return { ...s, courseItems: s.courseItems.map((x) => {
        if (x.id !== prev.id) return x;
        const next = { ...x, ...patch, updatedAt: nextUpdatedAt(x.updatedAt) };
        if (next.start && next.end && next.end <= next.start) next.end = undefined;
        return next;
      }) };
    }
    if (change.op === "delete" && change.id) {
      const prev = s.courseItems.find((x) => x.id === change.id);
      if (!prev) return s;
      before.push({ domain: "courseItem", id: prev.id, value: appSnapshotValue(s, "courseItem", prev.id) });
      summaries.push(`Deleted workspace item: ${prev.title}`);
      return removeAddedSnapshot(s, { domain: "courseItem", id: prev.id });
    }
  }
  if (change.domain === "courseSource") {
    if (change.op === "add") {
      const ensured = ensureCourseForPayload(s, raw, added, summaries);
      s = ensured.state;
      if (!ensured.courseId) return s;
      const draft = sanitizeCourseSourceDraft(ensured.courseId, raw);
      if (!draft) return s;
      const duplicate = duplicateCourseSource(s.courseSources, draft);
      if (duplicate) {
        before.push({ domain: "courseSource", id: duplicate.id, value: appSnapshotValue(s, "courseSource", duplicate.id) });
        summaries.push(`Updated workspace source: ${duplicate.title}`);
        return {
          ...s,
          courseSources: s.courseSources.map((source) => source.id === duplicate.id
            ? { ...source, ...draft, updatedAt: nextUpdatedAt(source.updatedAt) }
            : source),
        };
      }
      const id = uid();
      const now = Date.now();
      const source = { ...draft, id, createdAt: now, updatedAt: now };
      added.push({ domain: "courseSource", id, value: source });
      summaries.push(`Added workspace source: ${source.title}`);
      return { ...s, courseSources: [source, ...s.courseSources] };
    }
    if ((change.op === "edit" || change.op === "set") && change.id) {
      const prev = s.courseSources.find((x) => x.id === change.id);
      if (!prev) return s;
      const patch = courseSourcePatch(raw);
      if (!Object.keys(patch).length) return s;
      before.push({ domain: "courseSource", id: prev.id, value: appSnapshotValue(s, "courseSource", prev.id) });
      summaries.push(`Updated workspace source: ${prev.title}`);
      return { ...s, courseSources: s.courseSources.map((x) => x.id === prev.id ? { ...x, ...patch, updatedAt: nextUpdatedAt(x.updatedAt) } : x) };
    }
    if (change.op === "delete" && change.id) {
      const prev = s.courseSources.find((x) => x.id === change.id);
      if (!prev) return s;
      before.push({ domain: "courseSource", id: prev.id, value: appSnapshotValue(s, "courseSource", prev.id) });
      summaries.push(`Deleted workspace source: ${prev.title}`);
      return removeAddedSnapshot(s, { domain: "courseSource", id: prev.id });
    }
  }
  if (change.domain === "pomodoro") {
    if (change.op !== "edit" && change.op !== "set") {
      failures.push(`[UNKNOWN_OP] I can only update or start the Pomodoro timer.`);
      return s;
    }
    const payload = payloadFor(change);
    const nested = payload.settings && typeof payload.settings === "object" ? payload.settings as Partial<PomodoroSettings> : {};
    const settings = normalizePomodoroSettings({ ...s.pomodoroSettings, ...nested, ...payload });
    const action = String(payload.action || payload.command || "").toLowerCase();
    const shouldStart = payload.start === true || action === "start" || action === "begin";
    const now = Date.now();
    let timer = s.pomodoroTimer;
    if (shouldStart) {
      timer = startPomodoroSession(settings, now, {
        ...(textValue(payload.linkedEventId, 160) ? { linkedEventId: textValue(payload.linkedEventId, 160) } : {}),
        ...(textValue(payload.courseId, 160) ? { courseId: textValue(payload.courseId, 160) } : {}),
      });
    } else if (action === "pause") timer = pausePomodoro(timer, now);
    else if (action === "resume") timer = resumePomodoro(timer, now);
    else if (action === "skip") timer = skipPomodoro(timer, settings, now);
    else if (action === "reset") timer = createPomodoroTimer(settings, now);
    else if (timer.status === "idle") timer = createPomodoroTimer(settings, now);
    if (JSON.stringify(settings) === JSON.stringify(s.pomodoroSettings) && timer === s.pomodoroTimer) return s;
    before.push({ domain: "pomodoro", value: { settings: s.pomodoroSettings, timer: s.pomodoroTimer } });
    summaries.push(shouldStart ? "Started Pomodoro with your requested settings" : "Updated Pomodoro settings");
    return { ...s, pomodoroSettings: settings, pomodoroTimer: timer };
  }
  if (change.domain === "investmentProfile") {
    const patch = investmentPatch(raw);
    if (!Object.keys(patch).length) return s;
    before.push({ domain: "investmentProfile", value: s.investmentProfile });
    summaries.push("Updated money profile");
    return { ...s, investmentProfile: normalizeInvestmentProfile({ ...s.investmentProfile, ...patch, updatedAt: Date.now() }) };
  }
  if (change.domain === "workProfile") {
    const current = s.investmentProfile.workProfiles || [];
    before.push({ domain: "investmentProfile", value: s.investmentProfile });
    if (change.op === "add") {
      const job = workProfileFromRaw(raw, current.length, s.goals.wage);
      summaries.push(`Added job profile: ${job.name}`);
      added.push({ domain: "workProfile", id: job.id, value: job });
      return { ...s, investmentProfile: normalizeInvestmentProfile({ ...s.investmentProfile, workProfiles: [...current, job], updatedAt: Date.now() }) };
    }
    if ((change.op === "edit" || change.op === "set") && change.id) {
      const prev = current.find((x) => x.id === change.id);
      if (!prev) return s;
      const job = { ...prev, ...workProfileFromRaw({ ...prev, ...raw, id: prev.id }, current.indexOf(prev), s.goals.wage) };
      summaries.push(`Updated job profile: ${prev.name}`);
      return { ...s, investmentProfile: normalizeInvestmentProfile({ ...s.investmentProfile, workProfiles: current.map((x) => x.id === prev.id ? job : x), updatedAt: Date.now() }) };
    }
    if (change.op === "delete" && change.id) {
      const prev = current.find((x) => x.id === change.id);
      if (!prev) return s;
      summaries.push(`Deleted job profile: ${prev.name}`);
      return { ...s, investmentProfile: normalizeInvestmentProfile({ ...s.investmentProfile, workProfiles: current.filter((x) => x.id !== prev.id), updatedAt: Date.now() }) };
    }
  }
  if (change.domain === "settings") {
    const patch = settingsPatch(s, raw);
    if (!Object.keys(patch).length) return s;
    const beforeValue: Partial<State> = {};
    for (const key of Object.keys(patch) as (keyof State)[]) (beforeValue as any)[key] = (s as any)[key];
    before.push({ domain: "settings", value: beforeValue });
    summaries.push("Updated app settings");
    return { ...s, ...patch, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) };
  }
  return s;
}

function previewPlannerAppChanges(s: State, changes: PlannerAppChange[], label: string): AppChangeSet | null {
  if (!TIERS[s.tier]?.limits?.plannerAppEdits) return null;
  let next = s;
  const before: AppChangeSnapshot[] = [];
  const added: AppChangeSnapshot[] = [];
  const summaries: string[] = [];
  const failures: string[] = [];
  for (const change of changes.slice(0, 1000)) {
    try {
      next = applyPlannerAppChange(next, change, before, added, summaries, failures);
    } catch {
      // A malformed operation is omitted from the preview exactly as it is from
      // the real atomic batch; valid sibling operations remain reviewable.
    }
  }
  if (!summaries.length) return null;
  return {
    id: `preview_${uid()}`,
    ts: 0,
    label,
    summaries: summaries.slice(0, 50),
    before,
    added,
    after: appAfterSnapshots(next, before, added),
  };
}

const DEVICE_DIRTY_KEYS: (keyof SchedEvent)[] = ["title", "category", "date", "start", "end", "endDate", "allDay", "reminder", "location", "room", "notes", "cancelled", "done", "doneDates", "undoneDates", "tasks", "priority", "tags", "color", "recurrence", "recurrenceEnd", "recurrenceStepDays", "exDates"];

function eventPatchMarksDeviceDirty(event: SchedEvent, patch: Partial<SchedEvent>): boolean {
  if (!(event.extId || Object.keys(event.deviceSyncIds || {}).length)) return false;
  if (patch.deviceDirty === false) return false;
  return DEVICE_DIRTY_KEYS.some((key) => Object.prototype.hasOwnProperty.call(patch, key) && JSON.stringify(event[key]) !== JSON.stringify(patch[key]));
}

function applyEventPatch(event: SchedEvent, patch: Partial<SchedEvent>): SchedEvent {
  const marksUserMutation = patch.deviceDirty !== false && DEVICE_DIRTY_KEYS.some((key) => Object.prototype.hasOwnProperty.call(patch, key) && JSON.stringify(event[key]) !== JSON.stringify(patch[key]));
  const marksDirty = eventPatchMarksDeviceDirty(event, patch);
  const deviceDirty = patch.deviceDirty ?? (marksDirty ? true : event.deviceDirty);
  const hasExplicitEditTime = Object.prototype.hasOwnProperty.call(patch, "deviceLocalEditAt");
  const deviceLocalEditAt = hasExplicitEditTime
    ? patch.deviceLocalEditAt
    : marksUserMutation
      ? Date.now()
      : deviceDirty
        ? event.deviceLocalEditAt
      : undefined;
  const hasExplicitRevision = Object.prototype.hasOwnProperty.call(patch, "deviceLocalRevision");
  const deviceLocalRevision = hasExplicitRevision
    ? patch.deviceLocalRevision
    : marksUserMutation
      ? (event.deviceLocalRevision || 0) + 1
      : event.deviceLocalRevision;
  const mergedBase = { ...event, ...patch, deviceDirty, deviceLocalEditAt, deviceLocalRevision,
    ...(marksUserMutation ? {
      calendarEditedAt: Math.max(Date.now(), (event.calendarEditedAt || 0) + 1),
      calendarIdentityHistory: mergeCalendarHistory(event.calendarIdentityHistory, [calendarIdentityVersion(event)]),
      ...(event.origin === "device" ? { origin: undefined, importLabel: event.importLabel === "Device calendar" ? undefined : event.importLabel } : {}),
    } : {}),
  };
  // Completion is an affirmative record that the work happened. If an older
  // or imported record still carries a stale cancellation flag, completing it
  // clears that contradiction so paid work remains eligible for revenue.
  const merged = mergedBase.done === true ? { ...mergedBase, cancelled: false } : mergedBase;
  const color = normalizeHexColor(merged.color);
  const normalized = { ...merged, color: color || undefined };
  const tasks = sanitizeEventTasks(normalized.tasks);
  // A patch can move `date` or `allDay` without touching `endDate` (e.g. dragging
  // an event's start day), which would otherwise leave a multi-day span's endDate
  // stale/invalid — re-derive it the same way a fresh draft would.
  const endDate = sanitizeEventEndDate(normalized.endDate, normalized.date, !!normalized.allDay);
  if (tasks) return { ...normalized, tasks, endDate };
  const { tasks: _tasks, ...rest } = normalized;
  return { ...rest, endDate } as SchedEvent;
}

function entitlementPatch(tier: Tier, accent: Accent, ownedThemes: OwnedTheme[] = []): Partial<State> {
  const patch: Partial<State> = {};
  if (!accentUnlocked(accent, tier, ownedThemes)) patch.accent = "default";
  return patch;
}

function hasCalendarLink(e: SchedEvent): boolean {
  return !!e.extId || Object.keys(e.deviceSyncIds || {}).length > 0 || !!e.deviceDirty;
}

/**
 * A redo must never roll back a later user/device edit. Calendar synchronization
 * bookkeeping changes independently, so compare the user-facing event state only.
 */
function comparableEventForRedo(event: SchedEvent): Record<string, unknown> {
  const {
    deviceDirty: _deviceDirty,
    deviceDeletePending: _deviceDeletePending,
    deviceLocalEditAt: _deviceLocalEditAt,
    deviceLocalRevision: _deviceLocalRevision,
    deviceRemoteModifiedAt: _deviceRemoteModifiedAt,
    deviceSyncBaseline: _deviceSyncBaseline,
    deviceObservedContent: _deviceObservedContent,
    calendarEditedAt: _calendarEditedAt,
    calendarIdentityHistory: _calendarIdentityHistory,
    ...rest
  } = event;
  return rest as Record<string, unknown>;
}

function sameRedoEventCollection(actual: SchedEvent[], expected: SchedEvent[]): boolean {
  if (actual.length !== expected.length) return false;
  const sort = (events: SchedEvent[]) => [...events].sort((a, b) => a.id.localeCompare(b.id));
  const left = sort(actual);
  const right = sort(expected);
  return left.every((event, index) => JSON.stringify(comparableEventForRedo(event)) === JSON.stringify(comparableEventForRedo(right[index])));
}

function eventAfterRedo(snapshot: SchedEvent, current?: SchedEvent): SchedEvent {
  const restored: SchedEvent = { ...snapshot,
    calendarEditedAt: Math.max(Date.now(), current?.calendarEditedAt || 0, snapshot.calendarEditedAt || 0) + 1,
    calendarIdentityHistory: mergeCalendarHistory(snapshot.calendarIdentityHistory, current?.calendarIdentityHistory, current ? [calendarIdentityVersion(current)] : []),
  };
  if (!current || !hasCalendarLink(current)) return restored;
  // Keep the device mapping when the event was restored before the native delete
  // completed. Marking it dirty lets the sync engine converge without a duplicate.
  return {
    ...restored,
    extId: current.extId || snapshot.extId,
    deviceSyncIds: { ...(snapshot.deviceSyncIds || {}), ...(current.deviceSyncIds || {}) },
    origin: current.origin || snapshot.origin,
    deviceDirty: true,
    deviceLocalEditAt: Date.now(),
    deviceLocalRevision: Math.max(current.deviceLocalRevision || 0, snapshot.deviceLocalRevision || 0) + 1,
  };
}

function calendarLinkKeys(e: SchedEvent): string[] {
  return [e.extId, ...Object.values(e.deviceSyncIds || {})].filter(Boolean) as string[];
}

function calendarLinkClaimedByOther(events: SchedEvent[], event: SchedEvent): boolean {
  const keys = new Set(calendarLinkKeys(event));
  if (!keys.size) return false;
  return events.some((other) => other.id !== event.id && calendarLinkKeys(other).some((key) => keys.has(key)));
}

function shouldTombstoneForDeviceDelete(events: SchedEvent[], event: SchedEvent, opts?: { localOnly?: boolean }): boolean {
  return !opts?.localOnly && hasCalendarLink(event) && !calendarLinkClaimedByOther(events, event);
}

function deviceDeleteTombstone(event: SchedEvent): SchedEvent {
  return {
    ...event,
    cancelled: true,
    done: false,
    deviceDirty: true,
    deviceDeletePending: true,
    deviceLocalEditAt: Date.now(),
    deviceLocalRevision: (event.deviceLocalRevision || 0) + 1,
  };
}

function detachImportGroup(event: SchedEvent): SchedEvent {
  if (!event.importJobId && !event.importLabel && !event.importCategory) return event;
  const {
    importJobId: _importJobId,
    importLabel: _importLabel,
    importCategory: _importCategory,
    ...rest
  } = event;
  return rest;
}

function isPureDeviceCalendarMirror(e: SchedEvent): boolean {
  return (e.origin === "device" || e.importLabel === "Device calendar") && !e.deviceDirty;
}

function detachCalendarEvent(e: SchedEvent): SchedEvent {
  const {
    extId: _extId,
    deviceSyncIds: _deviceSyncIds,
    deviceDirty: _deviceDirty,
    deviceDeletePending: _deviceDeletePending,
    deviceLocalEditAt: _deviceLocalEditAt,
    deviceLocalRevision: _deviceLocalRevision,
    deviceRemoteModifiedAt: _deviceRemoteModifiedAt,
    deviceSyncBaseline: _deviceSyncBaseline,
    deviceObservedContent: _deviceObservedContent,
    origin: _origin,
    ...rest
  } = e;
  if (rest.importLabel === "Device calendar") rest.importLabel = undefined;
  return rest as SchedEvent;
}

function rewireEventLinks(links: EventLink[], repair: EventRepairResult, extraRemoved: Set<string> = new Set()): EventLink[] {
  if (!links.length && !repair.removedIds.length && !extraRemoved.size) return links;
  const removed = new Set([...repair.removedIds, ...extraRemoved]);
  const seen = new Set<string>();
  const out: EventLink[] = [];
  for (const link of links) {
    const dependentId = repair.mergedInto[link.dependentId] || link.dependentId;
    const prerequisiteId = repair.mergedInto[link.prerequisiteId] || link.prerequisiteId;
    if ((removed.has(link.dependentId) && !repair.mergedInto[link.dependentId]) || (removed.has(link.prerequisiteId) && !repair.mergedInto[link.prerequisiteId])) continue;
    if (dependentId === prerequisiteId) continue;
    const key = `${dependentId}|${prerequisiteId}|${link.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...link, dependentId, prerequisiteId });
  }
  return out;
}

function pruneCalMatches(matches: CalMatch[], events: SchedEvent[], sharedEvents: Record<string, SharedSchedEvent> = {}): CalMatch[] {
  if (!matches.length) return matches;
  const eventIds = new Set(events.map((event) => event.id));
  const seen = new Set<string>();
  return matches.filter((match) => {
    if (!(match.localShareId ? sharedEvents[sharedEventStoreKey(match.localShareId, match.localId)] : eventIds.has(match.localId)) || !eventIds.has(match.deviceEventId)) return false;
    if (seen.has(match.pairKey)) return false;
    seen.add(match.pairKey);
    return true;
  });
}

function lockedFeaturePatch(tier: Tier, s: State): Partial<State> {
  if (tier !== "free") return {};
  const dropped = new Set<string>();
  const repaired = repairEventCollection(s.events.flatMap((event) => {
    if (isPureDeviceCalendarMirror(event)) {
      dropped.add(event.id);
      return [];
    }
    return hasCalendarLink(event) || event.origin === "device" ? [detachCalendarEvent(event)] : [event];
  }));
  const patch: Partial<State> = {
    calendarSync: { ...s.calendarSync, enabled: false, lastSync: null },
    pendingCalMatches: [],
    // A tier change must never rewrite calendar meaning. Existing events—including
    // past and in-progress events—stay active; the cap only blocks new additions.
    events: repaired.events,
    links: rewireEventLinks(s.links, repaired, dropped),
  };
  return patch;
}

function tierStatePatch(
  tier: Tier,
  s: State,
  options: { preserveAccent?: boolean } = {},
): Partial<State> {
  return {
    ...(options.preserveAccent ? {} : entitlementPatch(tier, s.accent, s.ownedThemes)),
    ...lockedFeaturePatch(tier, s),
  };
}

function normalizeGoals(goals?: Partial<Goals>): Goals {
  const raw = { ...DEFAULT_GOALS, ...(goals || {}) } as Record<string, unknown>;
  const finite = (value: unknown, fallback: number, max: number) => {
    const parsed = numberValue(value);
    return parsed == null ? fallback : Math.max(0, Math.min(max, roundMoney(parsed)));
  };
  const method = textValue(raw.commuteMethod, 20);
  return {
    sleepTarget: finite(raw.sleepTarget, DEFAULT_GOALS.sleepTarget, 24),
    maxWorkHours: finite(raw.maxWorkHours, DEFAULT_GOALS.maxWorkHours, 168),
    studyTarget: finite(raw.studyTarget, DEFAULT_GOALS.studyTarget, 168),
    wage: finite(raw.wage, DEFAULT_GOALS.wage, 100_000),
    commuteBuffer: Math.round(finite(raw.commuteBuffer, DEFAULT_GOALS.commuteBuffer, 240)),
    commuteMethod: method && ["walk", "bike", "transit", "car", "uber", "lyft"].includes(method)
      ? method as Goals["commuteMethod"]
      : DEFAULT_GOALS.commuteMethod,
  };
}

function normalizeAreas(areas?: Category[]): Category[] {
  const valid = new Set<Category>(["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"]);
  const cleaned = (areas || []).filter((a) => valid.has(a));
  return cleaned.length ? cleaned : ["personal"];
}

function normalizeOwnedThemes(themes?: unknown): OwnedTheme[] {
  if (!Array.isArray(themes)) return [];
  const valid = new Set<OwnedTheme>(ALL_ACCENTS.filter((accent): accent is OwnedTheme => accent !== "default"));
  return Array.from(new Set(themes.filter((theme): theme is OwnedTheme => typeof theme === "string" && valid.has(theme as OwnedTheme))));
}

function normalizeTodaySourceSelection(value: unknown): UpNextSourceSelection {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value)) return null;
  return [...new Set(value
    .filter((id): id is string => typeof id === "string" && !!id.trim())
    .map((id) => id.trim()))].slice(0, 200);
}

function normalizeUserProfile(profile?: Partial<UserProfile> | null): UserProfile {
  if (!profile || typeof profile !== "object") return {};
  const out: UserProfile = {};
  const name = typeof profile.name === "string" ? profile.name.trim().replace(/\s+/g, " ") : "";
  if (name) out.name = name.slice(0, 40);
  const birthday = typeof profile.birthday === "string" ? profile.birthday.trim() : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(birthday) && dayjs(birthday).isValid()) out.birthday = birthday;
  const region = typeof profile.region === "string" ? profile.region.trim().toUpperCase().replace(/[^A-Z]/g, "") : "";
  if (region) out.region = region.slice(0, 4);
  return out;
}

function rolled(u: Partial<Usage> | null | undefined): Usage {
  const month = monthKey();
  if (u?.month !== month) return { month, uploads: 0, aiAsks: 0, performanceInsights: 0 };
  const count = (value: unknown) => Number.isFinite(value) ? Math.max(0, Math.floor(Number(value))) : 0;
  return {
    month,
    uploads: count(u.uploads),
    aiAsks: count(u.aiAsks),
    performanceInsights: count(u.performanceInsights),
  };
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      onboarded: false,
      onboardedAt: null,
      areas: ["school", "work"],
      persona: "general",
      userProfile: {},
      goals: DEFAULT_GOALS,
      events: [],
      eventCombinations: [],
      rotationCycles: [],
      breaks: [],
      pomodoroSettings: DEFAULT_POMODORO_SETTINGS,
      pomodoroTimer: createPomodoroTimer(DEFAULT_POMODORO_SETTINGS),
      pomodoroSessions: [],
      sharedEvents: {},
      sharedEventLocalOverrides: {},
      shareView: DEFAULT_SHARE_VIEW,
      contactNicknames: {},
      expenses: [],
      debts: [],
      userGoals: [],
      importJobs: [],
      cancelledImportJobIds: [],
      courses: [],
      courseSources: [],
      courseItems: [],
      lmsConnections: [],
      flashcards: [],
      earnedBadges: [],
      courseImports: [],
      flashcardGenerationJobs: [],
      pendingCalMatches: [],
      dismissedMatchKeys: [],
      mutedChatIds: [],
      tier: "free",
      promo: null,
      language: detectLang(),
      languageAuto: true,
      temperatureUnit: "celsius",
      themeMode: "system",
      accent: "default",
      ownedThemes: [],
      cofounderThemeGrantedAt: null,
      cofounderThemeAccountUid: null,
      cofounderThemeAnnouncedAt: null,
      mapsProvider: "auto",
      soundEffectsEnabled: true,
      lockScreenWidgetsEnabled: true,
      eventLiveActivityEnabled: true,
      eventLiveActivityWeekdaysEnabled: true,
      eventLiveActivityWeekendsEnabled: true,
      accountPrefsUpdatedAt: 0,
      usage: { month: monthKey(), uploads: 0, aiAsks: 0, performanceInsights: 0 },
      comments: [],
      links: [],
      history: [],
      appHistory: [],
      syllabi: {},
      checkIns: [],
      chatMessages: [],
      subscription: null,
      notifPrefs: DEFAULT_NOTIF_PREFS,
      calendarSync: DEFAULT_CALENDAR_SYNC,
      investmentProfile: DEFAULT_INVESTMENT_PROFILE,
      featurePrompts: {},
      retention: DEFAULT_RETENTION,
      lastOpenedAt: null,
      whatsNewEnabled: true,
      whatsNewLastShownDate: null,
      widgetOrder: DEFAULT_WIDGET_ORDER,
      todayCards: DEFAULT_TODAY_CARDS,
      todayCardsVersion: TODAY_CARDS_VERSION,
      todaySourceSelection: null,
      tourSeen: false,
      seenFlows: {},
      pendingImportDemo: false,
      bottomTabs: DEFAULT_BOTTOM_TABS,
      peopleDockDefaultApplied: true,
      bottomDockForcedResetApplied: true,
      // A fresh install has no courses yet, so there is no term to prefer — the first
      // import decides it via the hydration default below.
      activeTerm: ALL_TERMS,
      activeTermInitialized: false,
      confirmedTerms: [],
      customTerms: [],
      collapsedSettingsSections: [...DEFAULT_COLLAPSED_SETTINGS_SECTIONS],
      collapsedMoneyCategories: [],
      settingsSectionDefaultsApplied: true,
      sharingConfig: null,
      sharingConfigFetchedAt: null,
      mapsSheetLocation: null,
      retentionLaunchActionId: null,
      peopleActivityCount: 0,
      hubSeenNotificationKeys: [],
      hubSeenPeopleActivityCount: 0,
      peopleHubData: null,
      setPeopleActivityCount: (n, options) => set((state) => {
        const peopleActivityCount = Math.max(0, Math.trunc(Number(n) || 0));
        // A cold-start/account-listener reset briefly reports zero before the
        // authoritative inbox snapshot arrives. Do not let that transient value
        // erase the persisted read watermark; otherwise viewed activity returns
        // as a Hub badge after every app reboot. Reconcile the watermark only
        // when the caller has a confirmed server/current-source count.
        const hubSeenPeopleActivityCount = reconcileHubPeopleReadWatermark(
          state.hubSeenPeopleActivityCount,
          peopleActivityCount,
          options?.authoritative === true,
        );
        if (state.peopleActivityCount === peopleActivityCount && state.hubSeenPeopleActivityCount === hubSeenPeopleActivityCount) return state;
        return { peopleActivityCount, hubSeenPeopleActivityCount };
      }),
      markHubNotificationsSeen: () => set((state) => ({
        hubSeenNotificationKeys: hubAttentionSourceKeys(state).slice(-300),
        hubSeenPeopleActivityCount: Math.max(0, Math.trunc(Number(state.peopleActivityCount) || 0)),
      })),
      resetHubNotificationReadState: () => set({ hubSeenNotificationKeys: [], hubSeenPeopleActivityCount: 0 }),
      setPeopleHubData: (data) => set((state) => {
        if (state.peopleHubData === data) return state;
        try {
          return JSON.stringify(state.peopleHubData) === JSON.stringify(data) ? state : { peopleHubData: data };
        } catch {
          return { peopleHubData: data };
        }
      }),
      setContactNickname: (rawUid, rawNickname) => set((state) => {
        const uid = String(rawUid || "").trim().slice(0, 160);
        if (!uid) return state;
        const nickname = normalizeContactNickname(rawNickname);
        const next = { ...state.contactNicknames };
        if (nickname) next[uid] = nickname;
        else delete next[uid];
        if (JSON.stringify(next) === JSON.stringify(state.contactNicknames)) return state;
        return { contactNicknames: next, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(state) };
      }),

      completeOnboarding: (areas, goals, persona, profile) =>
        set((s) => ({
          onboarded: true,
          onboardedAt: s.onboardedAt || Date.now(),
          areas: normalizeAreas(areas),
          goals: normalizeGoals({ ...s.goals, ...goals }),
          ...(persona ? { persona } : {}),
          userProfile: normalizeUserProfile({ ...s.userProfile, ...(profile || {}) }),
          ...(s.languageAuto ? { language: detectLang(profile?.region || s.userProfile.region) } : {}),
          accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        })),
      setUserProfile: (profile) =>
        set((s) => {
          const userProfile = normalizeUserProfile({ ...s.userProfile, ...profile });
          return {
            userProfile,
            ...(s.languageAuto ? { language: detectLang(userProfile.region) } : {}),
            accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
          };
        }),
      setGoals: (g) => set((s) => ({ goals: normalizeGoals({ ...s.goals, ...g }) })),
      addRotationCycle: (input) => {
        const id = uid();
        const cycle = normalizeRotationCycle({ ...input, id }, id);
        if (cycle) set((s) => ({ rotationCycles: [...s.rotationCycles, cycle], accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) }));
        return id;
      },
      updateRotationCycle: (id, patch) => set((s) => {
        const currentCycle = s.rotationCycles.find((cycle) => cycle.id === id);
        if (!currentCycle) return s;
        const cycle = normalizeRotationCycle({ ...currentCycle, ...patch, id }, id);
        if (!cycle) return s;
        return {
          rotationCycles: s.rotationCycles.map((item) => item.id === id ? cycle : item),
          events: s.events.map((event) => event.rotationCycleId === id && (event.rotationDayIndex ?? 0) >= cycle.dayLabels.length
            ? { ...event, rotationDayIndex: Math.max(0, cycle.dayLabels.length - 1), deviceDirty: true }
            : event),
          accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        };
      }),
      deleteRotationCycle: (id) => set((s) => ({
        rotationCycles: s.rotationCycles.filter((cycle) => cycle.id !== id),
        events: s.events.map((event) => event.rotationCycleId === id
          ? { ...event, rotationCycleId: undefined, rotationDayIndex: undefined, recurrence: "none", deviceDirty: true }
          : event),
        accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
      })),
      addBreak: (input) => {
        const id = uid();
        const item = normalizeBreak({ ...input, id }, id);
        if (item) set((s) => ({ breaks: normalizeBreaks([...s.breaks, item]), accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) }));
        return id;
      },
      updateBreak: (id, patch) => set((s) => {
        const currentBreak = s.breaks.find((item) => item.id === id);
        if (!currentBreak) return s;
        const item = normalizeBreak({ ...currentBreak, ...patch, id }, id);
        return item ? { breaks: normalizeBreaks(s.breaks.map((entry) => entry.id === id ? item : entry)), accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) } : s;
      }),
      deleteBreak: (id) => set((s) => ({ breaks: s.breaks.filter((item) => item.id !== id), accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setPomodoroSettings: (patch) => set((s) => {
        const merged = { ...s.pomodoroSettings, ...patch } as PomodoroSettings;
        const durationPairs = [
          ["workSeconds", "workMinutes"],
          ["shortBreakSeconds", "shortBreakMinutes"],
          ["longBreakSeconds", "longBreakMinutes"],
        ] as const;
        for (const [secondsKey, minutesKey] of durationPairs) {
          const secondsWasPatched = Object.prototype.hasOwnProperty.call(patch, secondsKey);
          const minutesWasPatched = Object.prototype.hasOwnProperty.call(patch, minutesKey);
          if (!secondsWasPatched && minutesWasPatched) {
            const minutes = Number(patch[minutesKey]);
            if (Number.isFinite(minutes)) merged[secondsKey] = minutes * 60;
          } else if (secondsWasPatched && !minutesWasPatched) {
            const seconds = Number(patch[secondsKey]);
            if (Number.isFinite(seconds)) merged[minutesKey] = seconds / 60;
          }
        }
        return { pomodoroSettings: normalizePomodoroSettings(merged), accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) };
      }),
      setPomodoroTimer: (timer) => set((s) => ({ pomodoroTimer: normalizePomodoroTimerState(timer, s.pomodoroSettings) })),
      addPomodoroSession: (session) => {
        const id = uid();
        set((s) => ({ pomodoroSessions: normalizePomodoroSessions([{ ...session, id }, ...s.pomodoroSessions]) }));
        return id;
      },
      addEvent: (e) => {
        const id = uid();
        const sanitized = sanitizeEventDraft({ ...e, createdAt: e.createdAt ?? Date.now() });
        let created = false;
        set((s) => {
          if (!tierCanAddEvents(s.tier, s.events, sanitized.cancelled || sanitized.deviceDeletePending ? 0 : 1)) return s;
          created = true;
          return { events: [...s.events, { ...sanitized, id }] };
        });
        if (!created) {
          if (typeof window !== "undefined") {
            const limit = TIERS[useStore.getState().tier].limits.activeEvents;
            window.dispatchEvent(new CustomEvent("fasti-active-event-limit", { detail: { limit } }));
          }
          return null;
        }
        return id;
      },
      addEvents: (es, options = {}) => {
        let blocked = false;
        set((s) => {
          const limit = TIERS[s.tier].limits.activeEvents;
          const room = limit < 0 ? Number.POSITIVE_INFINITY : Math.max(0, limit - activeEventCount(s.events));
          const bypassActiveEventLimit = options.bypassActiveEventLimit === true;
          let activeAdded = 0;
          const accepted = es.flatMap((e) => {
            const sanitized = sanitizeEventDraft({ ...e, createdAt: e.createdAt ?? Date.now() });
            const consumesRoom = !sanitized.cancelled && !sanitized.deviceDeletePending;
            if (consumesRoom && !bypassActiveEventLimit && activeAdded >= room) {
              blocked = true;
              return [];
            }
            if (consumesRoom) activeAdded += 1;
            return [{ ...sanitized, id: uid() }];
          });
          if (!accepted.length) return s;
          const repaired = repairEventCollection([...s.events, ...accepted]);
          return { events: repaired.events, links: rewireEventLinks(s.links, repaired) };
        });
        if (blocked && typeof window !== "undefined") {
          const limit = TIERS[useStore.getState().tier].limits.activeEvents;
          window.dispatchEvent(new CustomEvent("fasti-active-event-limit", { detail: { limit } }));
        }
      },
      addImportJob: (meta) => {
        const id = uid();
        const job: ImportJob = { ...meta, id, createdAt: Date.now(), status: "uploading" };
        set((s) => ({
          importJobs: [job, ...s.importJobs].slice(0, MAX_IMPORT_JOBS),
          cancelledImportJobIds: s.cancelledImportJobIds.filter((x) => x !== id),
        }));
        return id;
      },
      updateImportJob: (id, patch) =>
        set((s) => (
          s.cancelledImportJobIds.includes(id)
            ? s
            : { importJobs: s.importJobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }
        )),
      applyImportRotation: (parentId, { rotationCount, rotationWeeks }) =>
        set((s) => {
          const cycleStepDays = rotationCount * rotationWeeks * 7;
          const rotationJobIds = new Set(
            s.importJobs
              .filter((j) => j.id === parentId || j.parentImportId === parentId)
              .map((j) => j.id),
          );
          return {
            // Mark every sibling as rotating so later A/B/C changes do not leave
            // already-imported B/C events on the old cadence.
            importJobs: s.importJobs.map((j) =>
              rotationJobIds.has(j.id)
                ? { ...j, rotationCount, rotationWeeks, variation: j.id === parentId ? "a" as const : j.variation }
                : j,
            ),
            // Patch already-imported A/B/C events so they skip the other weeks. Only weekly
            // recurring events get the explicit step; one-offs and other recurrences
            // (daily, monthly, biweekly) are left as-is — rotation only applies to
            // weekly-cadence schedules, which is the realistic A/B-timetable case.
            events: s.events.map((e) =>
              e.importJobId && rotationJobIds.has(e.importJobId) && e.recurrence === "weekly"
                ? { ...e, recurrenceStepDays: cycleStepDays }
                : e,
            ),
          };
        }),
      removeImportJob: (id) =>
        set((s) => {
          const removed = s.importJobs.find((j) => j.id === id);
          const importJobs = s.importJobs.filter((j) => j.id !== id);
          const cancelledImportJobIds = [id, ...s.cancelledImportJobIds.filter((x) => x !== id)].slice(0, MAX_IMPORT_JOBS * 4);
          const events = s.events.map((event) => (
            event.importJobId === id || (!event.importJobId && !!removed?.label && event.importLabel === removed.label)
              ? detachImportGroup(event)
              : event
          ));
          return {
            importJobs,
            cancelledImportJobIds,
            events,
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, events, importJobs, s.courses, cancelledImportJobIds),
          };
        }),
      failStaleImports: () =>
        set((s) => {
          const now = Date.now();
          if (!s.importJobs.some((j) => j.status === "uploading" && !j.resumable && !j.source && now - j.createdAt > IMPORT_STALE_MS)) return s;
          return {
            importJobs: s.importJobs.map((j) => (
              j.status === "uploading" && !j.resumable && !j.source && now - j.createdAt > IMPORT_STALE_MS
                ? { ...j, status: "error" as const, messageKey: "import.errInterrupted" }
                : j
            )),
          };
        }),
      addCourse: (course) => {
        const id = uid();
        const now = Date.now();
        let resolvedId = id;
        set((s) => {
          const draft = sanitizeCourseDraft(course as unknown as Record<string, unknown>, pickCourseColor(s.courses.length));
          if (!draft) return s;
          const existing = s.courses.find((candidate) => courseRefMatches(candidate, draft as unknown as Record<string, unknown>));
          if (existing) {
            resolvedId = existing.id;
            return { courses: s.courses.map((candidate) => candidate.id === existing.id ? { ...candidate, ...draft, updatedAt: nextUpdatedAt(candidate.updatedAt) } : candidate) };
          }
          return { courses: [{ ...draft, id, createdAt: now, updatedAt: now }, ...s.courses] };
        });
        return resolvedId;
      },
      updateCourse: (id, patch) =>
        set((s) => ({ courses: s.courses.map((c) => {
          if (c.id !== id) return c;
          const clean = coursePatch(patch as unknown as Record<string, unknown>);
          return Object.keys(clean).length ? { ...c, ...clean, updatedAt: nextUpdatedAt(c.updatedAt) } : c;
        }) })),
      deleteCourse: (id) =>
        set((s) => {
          const courses = s.courses.filter((c) => c.id !== id);
          const events = s.events.map((e) => (
            e.courseId === id
              ? detachImportGroup({
                  ...e,
                  courseId: undefined,
                  courseItemId: undefined,
                  sourceId: undefined,
                  courseComponent: undefined,
                  courseSection: undefined,
                  courseAutoLinkSuppressed: true,
                })
              : e
          ));
          return {
            courses,
            courseSources: s.courseSources.filter((src) => src.courseId !== id),
            courseItems: s.courseItems.filter((item) => item.courseId !== id),
            flashcards: s.flashcards.filter((card) => card.courseId !== id),
            courseImports: s.courseImports.map((job) => job.courseId === id ? { ...job, dismissed: true } : job),
            flashcardGenerationJobs: s.flashcardGenerationJobs.map((job) => job.courseId === id ? { ...job, dismissed: true } : job),
            events,
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, events, s.importJobs, courses, s.cancelledImportJobIds),
          };
        }),
      addCourseSource: (source) => {
        const id = uid();
        const now = Date.now();
        let resolvedId = id;
        set((s) => {
          if (!s.courses.some((course) => course.id === source.courseId)) return s;
          const draft = sanitizeCourseSourceDraft(source.courseId, source as unknown as Record<string, unknown>);
          if (!draft) return s;
          const duplicate = duplicateCourseSource(s.courseSources, draft);
          if (duplicate) {
            resolvedId = duplicate.id;
            return {
              courseSources: s.courseSources.map((candidate) => candidate.id === duplicate.id
                ? { ...candidate, ...draft, updatedAt: nextUpdatedAt(candidate.updatedAt) }
                : candidate),
            };
          }
          return { courseSources: [{ ...draft, id, createdAt: now, updatedAt: now }, ...s.courseSources] };
        });
        return resolvedId;
      },
      updateCourseSource: (id, patch) =>
        set((s) => ({ courseSources: s.courseSources.map((src) => {
          if (src.id !== id) return src;
          const clean = courseSourcePatch(patch as unknown as Record<string, unknown>);
          return Object.keys(clean).length ? { ...src, ...clean, updatedAt: nextUpdatedAt(src.updatedAt) } : src;
        }) })),
      deleteCourseSource: (id) =>
        set((s) => {
          const removed = s.courseSources.find((source) => source.id === id);
          if (!removed) return s;
          const removedItemIds = new Set(s.courseItems.filter((item) => item.sourceId === id).map((item) => item.id));
          const remainingSources = s.courseSources.filter((source) => source.id !== id);
          const shouldClearContract = GRADING_COURSE_SOURCE_TYPES.has(removed.type)
            && !remainingSources.some((source) => (
              source.courseId === removed.courseId
              && GRADING_COURSE_SOURCE_TYPES.has(source.type)
            ));
          return {
            courseSources: remainingSources,
            courseItems: s.courseItems.filter((item) => item.sourceId !== id),
            flashcards: s.flashcards.filter((card) => card.sourceId !== id),
            courseImports: s.courseImports.map((job) => job.sourceId === id ? { ...job, dismissed: true } : job),
            flashcardGenerationJobs: s.flashcardGenerationJobs.map((job) => job.sourceId === id ? { ...job, dismissed: true } : job),
            events: s.events.map((e) => (e.sourceId === id || (!!e.courseItemId && removedItemIds.has(e.courseItemId)) ? { ...e, sourceId: undefined, courseItemId: undefined } : e)),
            ...(shouldClearContract ? {
              courses: s.courses.map((course) => course.id === removed.courseId && course.gradingContract
                ? { ...course, gradingContract: undefined, updatedAt: nextUpdatedAt(course.updatedAt) }
                : course),
            } : {}),
          };
        }),
      addCourseItems: (items) => {
        const ids = items.map(() => uid());
        const now = Date.now();
        set((s) => {
          const next = [...s.courseItems];
          for (const [index, raw] of items.entries()) {
            if (!s.courses.some((course) => course.id === raw.courseId)) continue;
            const rawDraft = sanitizeCourseItemDraft(raw.courseId, raw as unknown as Record<string, unknown>);
            if (!rawDraft) continue;
            const draft = rawDraft.sourceId && !s.courseSources.some((source) => source.id === rawDraft.sourceId && source.courseId === raw.courseId)
              ? { ...rawDraft, sourceId: undefined }
              : rawDraft;
            const duplicate = duplicateCourseItem(next, draft);
            if (duplicate) {
              ids[index] = duplicate.id;
              const duplicateIndex = next.findIndex((item) => item.id === duplicate.id);
              const corrected = { ...duplicate, ...draft, updatedAt: nextUpdatedAt(duplicate.updatedAt) };
              if (corrected.start && corrected.end && corrected.end <= corrected.start) corrected.end = undefined;
              if (duplicateIndex >= 0) next[duplicateIndex] = corrected;
              continue;
            }
            next.unshift({ ...draft, id: ids[index], createdAt: now, updatedAt: now });
          }
          return { courseItems: next };
        });
        return ids;
      },
      setLmsConnections: (connections) => set({ lmsConnections: normalizeLmsConnections(connections) }),
      importLmsCourse: (connection, incoming, targetCourseId) => {
        let courseId: string | null = null;
        set((s) => {
          const result = mergeLmsCourseIntoState(s, connection, incoming, targetCourseId);
          courseId = result.courseId;
          return result.state;
        });
        return courseId;
      },
      updateCourseItem: (id, patch) =>
        set((s) => ({ courseItems: s.courseItems.map((item) => {
          if (item.id !== id) return item;
          const clean = courseItemPatch(patch as unknown as Record<string, unknown>, true);
          // LMS-owned facts remain authoritative; only personal progress/planning
          // metadata may be changed locally for a school-managed item.
          if (item.lmsRef) {
            for (const key of ["type", "title", "date", "start", "end", "weight", "score", "sourceId", "lmsRef"] as const) {
              delete clean[key];
            }
          }
          const next = { ...item, ...clean, updatedAt: nextUpdatedAt(item.updatedAt) };
          if (next.start && next.end && next.end <= next.start) next.end = undefined;
          return next;
        }) })),
      recordEarnedBadges: (badges) =>
        set((s) => ({ earnedBadges: normalizeEarnedBadges([...s.earnedBadges, ...badges]) })),
      addCourseImport: (meta) => {
        const id = uid();
        const job: CourseImportJob = { ...meta, id, status: "reading", createdAt: Date.now() };
        set((s) => ({ courseImports: [job, ...s.courseImports].slice(0, 8) }));
        return id;
      },
      updateCourseImport: (id, patch) =>
        set((s) => ({ courseImports: s.courseImports.map((j) => (j.id === id ? { ...j, ...patch } : j)) })),
      dismissCourseImport: (id) =>
        set((s) => ({ courseImports: s.courseImports.map((j) => (j.id === id ? { ...j, dismissed: true } : j)) })),
      addFlashcardGenerationJob: (meta) => {
        const existing = get().flashcardGenerationJobs.find((job) => job.courseId === meta.courseId && job.status === "generating");
        if (existing) return existing.id;
        const id = uid();
        const job: FlashcardGenerationJob = { ...meta, id, status: "generating", createdAt: Date.now() };
        set((s) => ({
          flashcardGenerationJobs: [job, ...s.flashcardGenerationJobs.filter((candidate) => candidate.courseId !== meta.courseId)].slice(0, 8),
        }));
        return id;
      },
      updateFlashcardGenerationJob: (id, patch) =>
        set((s) => ({
          flashcardGenerationJobs: s.flashcardGenerationJobs.map((job) => (job.id === id ? { ...job, ...patch } : job)),
        })),
      dismissFlashcardGenerationJob: (id) =>
        set((s) => ({
          flashcardGenerationJobs: s.flashcardGenerationJobs.map((job) => (job.id === id ? { ...job, dismissed: true } : job)),
        })),
      applyScheduleRevision: (plan, selected) => {
        let result: "applied" | "stale" | "limit" = "stale";
        const addedSchoolIds: string[] = [];
        set((s) => {
          const job = s.importJobs.find((item) => item.id === plan.jobId);
          const target = s.importJobs.find((item) => item.id === plan.targetId && item.accepted);
          if (!job || job.accepted || job.status !== "ready" || !target || target.updateTargetId || target.category !== job.category || target.kind !== "schedule" || job.kind !== "schedule") return s;
          const originals = s.events.filter((event) => event.importJobId === plan.targetId);
          const extracted = (job.results || []).filter((event) => event._selected);
          if (!originals.length || revisionFingerprint(originals) !== plan.fingerprint || revisionSourceFingerprint(extracted) !== plan.sourceFingerprint) return s;
          const chosen = plan.rows.filter((row) => selected.includes(row.index));
          if (!chosen.length || chosen.length !== new Set(selected).size || chosen.some((row) => !extracted[row.index] || JSON.stringify(row.incoming) !== JSON.stringify(scheduleFields(extracted[row.index])) || (row.existingId && !originals.some((event) => event.id === row.existingId)))) return s;
          if (chosen.some((row) => row.status === "ambiguous") || new Set(chosen.flatMap((row) => row.existingId ? [row.existingId] : [])).size !== chosen.filter((row) => row.existingId).length) return s;
          const additions = chosen.filter((row) => row.status === "added");
          if (additions.length && !tierCanAddEvents(s.tier, s.events, additions.length)) { result = "limit"; return s; }
          const changes = new Map(chosen.filter((row) => row.status === "changed").map((row) => [row.existingId!, row]));
          const events = s.events.map((event) => {
            const row = changes.get(event.id);
            if (!row) return event;
            const patch = Object.fromEntries(SCHEDULE_FIELDS.filter((key) => row.changes.includes(key)).map((key) => [key, row.incoming[key]]));
            return applyEventPatch(event, { ...patch, importBaseline: row.incoming, importLatestJobId: job.id,
              importRevisionHistory: [...(Array.isArray(event.importRevisionHistory) ? event.importRevisionHistory : []), { jobId: job.id, at: Date.now(), before: scheduleFields(event), after: row.incoming }].slice(-10) });
          });
          for (const row of additions) {
            const source = extracted[row.index];
            // A new source row cannot inherit another event's native identity,
            // sharing authority, combination membership, or completion history.
            const extras = Object.fromEntries((["notes", "tasks", "reminder", "reminderLeadMinutes", "location", "room", "tags", "priority", "color", "payRate", "commission", "courseComponent", "courseSection"] as const).map((key) => [key, source[key]]));
            const draft = sanitizeEventDraft({ ...extras, ...row.incoming, category: target.category, importCategory: target.category, importLabel: target.label, importJobId: target.id, importLatestJobId: job.id });
            const id = uid();
            events.push({ ...draft, id, importBaseline: scheduleFields(draft) });
            if (target.category === "school") addedSchoolIds.push(id);
          }
          result = "applied";
          return { events, importJobs: s.importJobs.map((item) => item.id === job.id ? { ...item, accepted: true, dismissed: true, updateTargetId: target.id, addedCount: additions.length, updatedCount: changes.size } : item) };
        });
        // Link only newly added classes; revising a title must never reassign
        // an existing event's course or discard its syllabus attachment.
        if (addedSchoolIds.length) get().syncCoursesFromSchedule(addedSchoolIds);
        return result;
      },
      combineEvents: (selected, allOccurrences = false) => set((s) => {
        const sources = [...new Map(selected.flatMap((event) => event.combinedSources || [event]).map((event) => [sourceKey(event), event])).values()];
        if (sources.length < 2) return s;
        // Resolve current originals, not a stale or synthesized display card.
        if (sources.some((event) => isReceivedSharedProjection(event)
          ? !s.sharedEvents[sharedEventStoreKey(event.shareId, event.id)] : !s.events.some((current) => current.id === event.id))) return s;
        const members = sources.map((event) => ({ eventId: event.id,
          ...(isReceivedSharedProjection(event) ? { shareId: event.shareId } : {}),
          ...(!allOccurrences ? { date: event.date } : {}),
        })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        if (s.eventCombinations.some((group) => JSON.stringify([...group.members].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))) === JSON.stringify(members))) return s;
        const ids = new Set(sources.filter((event) => !isReceivedSharedProjection(event)).map((event) => event.id));
        return {
          eventCombinations: [...s.eventCombinations, { id: `combination_${uid()}`, members }],
          // An explicitly retained native source becomes durable account data. Keep
          // its existing ID/native linkage; do not schedule a native create or delete.
          events: s.events.map((event) => ids.has(event.id) ? { ...event, combinationSource: true, combinationNativeSource: event.combinationNativeSource || event.origin === "device", origin: undefined } : event),
          pendingCalMatches: s.pendingCalMatches.filter((match) => !(sources.some((event) => event.id === match.localId) && sources.some((event) => event.id === match.deviceEventId))),
        };
      }),
      separateEvents: (groupIds) => set((s) => ({
        eventCombinations: s.eventCombinations.filter((group) => !groupIds.includes(group.id)),
        // Keep source protection: separation must not be undone by fuzzy hydration.
      })),
      addCalMatches: (matches) =>
        set((s) => {
          const known = new Set(s.pendingCalMatches.map((m) => m.pairKey));
          const fresh = pruneCalMatches(matches, s.events, s.sharedEvents).filter((m) => !known.has(m.pairKey) && !s.dismissedMatchKeys.includes(m.pairKey));
          const pendingCalMatches = pruneCalMatches([...s.pendingCalMatches, ...fresh], s.events, s.sharedEvents);
          return pendingCalMatches.length !== s.pendingCalMatches.length || fresh.length ? { pendingCalMatches } : s;
        }),
      resolveCalMatch: (id, keep) =>
        set((s) => {
          const match = s.pendingCalMatches.find((m) => m.id === id);
          if (!match) return s;
          let events = s.events;
          let sharedEvents = s.sharedEvents;
          const sharedKey = match.localShareId ? sharedEventStoreKey(match.localShareId, match.localId) : undefined;
          const sharedBefore = sharedKey ? s.sharedEvents[sharedKey] : undefined;
          const before = events.filter((event) => event.id === match.deviceEventId || (!sharedKey && event.id === match.localId));
          const local = sharedBefore || events.find((event) => event.id === match.localId);
          const mirror = events.find((event) => event.id === match.deviceEventId);
          if (!local || !mirror || mirror.extId !== match.deviceKey) return s;
          // Choosing an external version cannot bypass shared approval or delete a whole
          // recurring series. Those cases offer keep Fasti / keep both in the review sheet.
          if (keep === "theirs" && (sharedKey || (local.recurrence && local.recurrence !== "none"))) return s;
          if (keep === "mine") {
            // adopt the calendar link onto the user's event, drop the pulled duplicate,
            // and flag it dirty so the next push overwrites the calendar copy with theirs.
            events = events
              .filter((e) => e.id !== match.deviceEventId)
              .map((e) => {
                if (sharedKey || e.id !== match.localId) return e;
                if (e.recurrence && e.recurrence !== "none") {
                  const date = match.deviceKey.match(/:(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}$/)?.[1] || e.date;
                  return { ...e, deviceSyncIds: { ...(e.deviceSyncIds || {}), [date]: match.deviceKey }, origin: undefined, deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (e.deviceLocalRevision || 0) + 1 };
                }
                return { ...e, extId: match.deviceKey, origin: undefined, deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (e.deviceLocalRevision || 0) + 1 };
              });
            if (sharedKey && sharedBefore) {
              const date = match.deviceKey.match(/:(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}$/)?.[1] || sharedBefore.date;
              sharedEvents = { ...sharedEvents, [sharedKey]: {
                ...sharedBefore,
                ...(sharedBefore.recurrence && sharedBefore.recurrence !== "none"
                  ? { deviceSyncIds: { ...(sharedBefore.deviceSyncIds || {}), [date]: match.deviceKey } }
                  : { extId: match.deviceKey }),
                deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (sharedBefore.deviceLocalRevision || 0) + 1,
              } };
            }
          } else if (keep === "theirs") {
            // Import the chosen calendar content into the original Fasti identity.
            // Do not orphan its course/tasks/shares by deleting the canonical record.
            events = events.filter((e) => e.id !== match.deviceEventId).map((e) => e.id !== local.id ? e : {
              ...e, title: mirror.title, date: mirror.date, start: mirror.start, end: mirror.end,
              allDay: mirror.allDay, endDate: mirror.endDate,
              location: mirror.location === undefined ? e.location : mirror.location,
              room: mirror.room === undefined ? e.room : mirror.room,
              notes: mirror.notes === undefined ? e.notes : mirror.notes,
              color: mirror.color ?? e.color, extId: match.deviceKey, origin: undefined,
              deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (e.deviceLocalRevision || 0) + 1,
            });
          } else {
            // Keep both means the native copy must become an independent Fasti event,
            // even when the original Fasti candidate had not claimed its native id yet.
            // Otherwise the next pull sees the same title/time and silently collapses
            // the explicitly retained pair back together.
            events = events.map((e) => e.id !== mirror.id ? e : {
              ...detachCalendarEvent(e), calendarKeepSeparate: true,
            });
          }
          if (!sharedKey && keep !== "both") {
            events = events.map((event) => event.id !== local.id ? event : {
              ...event,
              calendarEditedAt: Math.max(Date.now(), local.calendarEditedAt || 0, mirror.calendarEditedAt || 0) + 1,
              calendarIdentityHistory: mergeCalendarHistory(local.calendarIdentityHistory, mirror.calendarIdentityHistory,
                [calendarIdentityVersion(local), calendarIdentityVersion(mirror)]),
            });
          }
          const links = keep === "both" ? s.links : rewireEventLinks(s.links, {
            events, changed: true, removedIds: [mirror.id], mergedInto: sharedKey ? {} : { [mirror.id]: local.id },
          });
          return {
            events,
            sharedEvents,
            links,
            calendarMatchUndo: { match, before, after: events.filter((event) => before.some((old) => old.id === event.id)), sharedBefore, sharedAfter: sharedKey ? sharedEvents[sharedKey] : undefined, linksBefore: s.links, linksAfter: links },
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches.filter((m) => m.id !== id), events, sharedEvents),
            dismissedMatchKeys: [...new Set([...s.dismissedMatchKeys, match.pairKey])].slice(-200),
          };
        }),
      finishCalMatch: () => set({ calendarMatchUndo: undefined }),
      undoCalMatch: () => set((s) => {
        const undo = s.calendarMatchUndo;
        if (!undo) return s;
        const ids = new Set(undo.before.map((event) => event.id));
        const current = s.events.filter((event) => ids.has(event.id));
        const key = undo.match.localShareId ? sharedEventStoreKey(undo.match.localShareId, undo.match.localId) : undefined;
        // Never overwrite edits made while the review was open.
        if (JSON.stringify(current) !== JSON.stringify(undo.after) || JSON.stringify(s.links) !== JSON.stringify(undo.linksAfter) || (key && JSON.stringify(s.sharedEvents[key]) !== JSON.stringify(undo.sharedAfter))) return { calendarMatchUndo: undefined };
        return {
          events: [...s.events.filter((event) => !ids.has(event.id)), ...undo.before.map((event) => {
            const latest = current.find((item) => item.id === event.id);
            if (event.origin === "device") return event;
            // Restore the original links exactly, but publish undo as a new content
            // revision so another device cannot replay the resolved version.
            return { ...event,
              calendarEditedAt: Math.max(Date.now(), event.calendarEditedAt || 0, latest?.calendarEditedAt || 0) + 1,
              calendarIdentityHistory: mergeCalendarHistory(event.calendarIdentityHistory, latest?.calendarIdentityHistory,
                latest ? [calendarIdentityVersion(latest)] : []),
            };
          })],
          links: undo.linksBefore,
          sharedEvents: key && undo.sharedBefore ? { ...s.sharedEvents, [key]: undo.sharedBefore } : s.sharedEvents,
          calendarMatchUndo: undefined,
          dismissedMatchKeys: s.dismissedMatchKeys.filter((pair) => pair !== undo.match.pairKey),
          pendingCalMatches: [undo.match, ...s.pendingCalMatches.filter((match) => match.pairKey !== undo.match.pairKey)],
        };
      }),
      dedupeContentEvents: () =>
        set((s) => {
          const repaired = repairEventCollection(s.events);
          if (!repaired.changed) return s;
          const eventsBeforeRepair = [...s.events, ...Object.values(s.sharedEvents)];
          return { events: repaired.events, links: rewireEventLinks(s.links, repaired), pendingCalMatches: pruneCalMatches(s.pendingCalMatches, repaired.events, s.sharedEvents),
            retention: { ...s.retention,
              conflictNeverAsk: [...new Set((s.retention.conflictNeverAsk || []).flatMap((key) => conflictDismissalKeysForKey(key, eventsBeforeRepair)))],
            },
          };
        }),
      deleteCourseItem: (id) =>
        set((s) => ({
          courseItems: s.courseItems.filter((item) => item.id !== id),
          events: s.events.map((e) => (e.courseItemId === id ? { ...e, courseItemId: undefined } : e)),
        })),
      addFlashcards: (cards) =>
        set((s) => {
          const knownIds = new Set(s.flashcards.map((card) => card.id));
          const accepted = cards.flatMap((raw) => {
            const card = normalizeFlashcard(raw);
            if (!card || knownIds.has(card.id) || !s.courses.some((course) => course.id === card.courseId)) return [];
            const sourceId = card.sourceId && s.courseSources.some((source) => source.id === card.sourceId && source.courseId === card.courseId)
              ? card.sourceId
              : undefined;
            knownIds.add(card.id);
            return [{ ...card, ...(sourceId ? { sourceId } : { sourceId: undefined }) }];
          });
          return accepted.length ? { flashcards: [...accepted, ...s.flashcards] } : s;
        }),
      updateFlashcard: (id, patch) =>
        set((s) => ({
          flashcards: s.flashcards.map((card) => card.id === id
            ? { ...card, ...patch, updatedAt: Date.now() }
            : card),
        })),
      reviewFlashcard: (id, correct, reviewedAt = Date.now()) =>
        set((s) => ({
          flashcards: s.flashcards.map((card) => card.id === id
            ? applyFlashcardReview(card, correct, reviewedAt)
            : card),
        })),
      markCourseItems: (ids, status) =>
        set((s) => ({ courseItems: s.courseItems.map((item) => (
          ids.includes(item.id) && item.status !== status
            ? { ...item, status, updatedAt: nextUpdatedAt(item.updatedAt) }
            : item
        )) })),
      linkCourseItemEvents: (itemId, eventIds) =>
        set((s) => {
          const validEventIds = new Set(s.events.map((event) => event.id));
          return {
            courseItems: s.courseItems.map((item) => {
              if (item.id !== itemId) return item;
              const createdEventIds = [...new Set([...(item.createdEventIds || []), ...eventIds])].filter((id) => validEventIds.has(id));
              return createdEventIds.join("|") === (item.createdEventIds || []).join("|")
                ? item
                : { ...item, createdEventIds, updatedAt: nextUpdatedAt(item.updatedAt) };
            }),
          };
        }),
      syncCoursesFromSchedule: (eventIds) =>
        set((s) => {
          const ids = eventIds ? new Set(eventIds) : null;
          const groups = deriveCourseGroups(ids ? s.events.filter((event) => ids.has(event.id)) : s.events, s.courses);
          if (!groups.length) return s;
          const now = Date.now();
          const newCourses: Course[] = [];
          const patch = new Map<string, { courseId: string; courseComponent: CourseComponent; courseSection?: string; clearStaleLinks?: boolean }>();
          let colorIdx = s.courses.length;
          for (const g of groups) {
            let courseId = g.existingCourseId;
            if (!courseId) {
              courseId = uid();
              newCourses.push({
                id: courseId,
                code: g.code,
                name: g.name || g.code || "Course",
                term: inferTerm(g.earliestDate),
                color: pickCourseColor(colorIdx++),
                priority: "normal",
                weeklyStudyHours: 3,
                autoCreated: true,
                createdAt: now,
                updatedAt: now,
              });
            }
            for (const m of g.members) {
              patch.set(m.eventId, { courseId, courseComponent: m.component, courseSection: m.section ?? undefined, clearStaleLinks: m.clearStaleLinks });
            }
          }
          if (!newCourses.length && patch.size === 0) return s;
          return {
            courses: newCourses.length ? [...newCourses, ...s.courses] : s.courses,
            events: s.events.map((e) => {
              const p = patch.get(e.id);
              return p
                ? {
                    ...e,
                    courseId: p.courseId,
                    courseComponent: p.courseComponent,
                    courseSection: p.courseSection,
                    courseAutoLinkSuppressed: undefined,
                    ...(p.clearStaleLinks ? { courseItemId: undefined, sourceId: undefined } : {}),
                  }
                : e;
            }),
          };
        }),
      updateEvent: (id, patch) =>
        set((s) => {
          const events = s.events.map((e) => {
            if (e.id !== id) return e;
            const linkedItem = e.courseItemId ? s.courseItems.find((item) => item.id === e.courseItemId) : undefined;
            if (!linkedItem?.lmsRef) return applyEventPatch(e, patch);
            const safePatch = { ...patch };
            for (const key of ["title", "date", "start", "end", "location", "room"] as const) delete safePatch[key];
            return applyEventPatch(e, safePatch);
          });
          return {
            events,
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, events, s.importJobs, s.courses, s.cancelledImportJobIds),
          };
        }),
      setSharedEventLocalColor: (shareId, eventId, rawColor) =>
        set((s) => {
          const key = sharedEventStoreKey(String(shareId || "").trim(), String(eventId || "").trim());
          const current = s.sharedEvents[key];
          if (!current || !current.shareId || !current.id) return s;
          const color = normalizeHexColor(rawColor);
          if (rawColor !== undefined && !color) return s;
          const existing = s.sharedEventLocalOverrides[key];
          const hasBaseColor = !!existing && Object.prototype.hasOwnProperty.call(existing, "baseColor");
          const baseColor = hasBaseColor ? existing?.baseColor : normalizeHexColor(current.color) ?? null;
          const nextOverrides = { ...s.sharedEventLocalOverrides };
          let nextColor: string | undefined;
          if (color) {
            nextOverrides[key] = { color, baseColor };
            nextColor = color;
          } else {
            delete nextOverrides[key];
            nextColor = baseColor || undefined;
          }
          const nextEvent = {
            ...current,
            ...(nextColor ? { color: nextColor } : { color: undefined }),
            deviceDirty: true,
            deviceLocalEditAt: Date.now(),
            deviceLocalRevision: (current.deviceLocalRevision || 0) + 1,
          };
          return {
            sharedEventLocalOverrides: nextOverrides,
            sharedEvents: { ...s.sharedEvents, [key]: nextEvent },
            accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
          };
        }),
      setSharedEvents: (events) =>
        set((s) => {
          const next = { ...s.sharedEvents };
          const nextOverrides = { ...s.sharedEventLocalOverrides };
          for (const event of events) {
            if (!event.shareId || !event.id) continue;
            const key = sharedEventStoreKey(event.shareId, event.id);
            const override = s.sharedEventLocalOverrides[key];
            const senderColor = normalizeHexColor(event.color);
            if (override && override.baseColor !== senderColor) {
              nextOverrides[key] = {
                ...(override.color ? { color: override.color } : {}),
                baseColor: senderColor ?? null,
              };
            }
            // Compare sender content against the unstyled local projection. A
            // sender color change must not overwrite or dirty a recipient's
            // private color choice.
            const previous = next[key];
            const comparablePrevious = override?.color && previous
              ? { ...previous, color: event.color }
              : previous;
            const merged = mergeSharedEventDeviceState(event, comparablePrevious);
            next[key] = sharedEventWithLocalOverride(merged, nextOverrides[key]);
          }
          return { sharedEvents: next, sharedEventLocalOverrides: nextOverrides };
        }),
      updateSharedEventDeviceState: (shareId, eventId, patch) =>
        set((s) => {
          const key = sharedEventStoreKey(shareId, eventId);
          const current = s.sharedEvents[key];
          if (!current) return s;
          return {
            sharedEvents: {
              ...s.sharedEvents,
              [key]: {
                ...current,
                ...patch,
                id: current.id,
                shareId: current.shareId,
                shareOwnerUid: current.shareOwnerUid,
                shareOwnerName: current.shareOwnerName,
              },
            },
          };
        }),
      queueSharedEventDeviceLinkCleanup: (shareId, eventId) =>
        set((s) => {
          const key = sharedEventStoreKey(shareId, eventId);
          const current = s.sharedEvents[key];
          if (!current || !hasSharedDeviceLink(current)) return s;
          return {
            events: enqueueSharedDeviceTombstones(s.events, [current]),
            sharedEvents: {
              ...s.sharedEvents,
              [key]: {
                ...current,
                extId: undefined,
                deviceSyncIds: {},
                deviceDirty: false,
                deviceLocalEditAt: undefined,
                deviceRemoteModifiedAt: undefined,
                deviceSyncBaseline: undefined,
              },
            },
          };
        }),
      removeSharedEvents: (keys) =>
        set((s) => {
          const remove = new Set(keys);
          if (!remove.size) return s;
          const next: Record<string, SharedSchedEvent> = {};
          const removed: SharedSchedEvent[] = [];
          for (const [key, event] of Object.entries(s.sharedEvents)) {
            if (remove.has(key) || remove.has(event.id) || remove.has(sharedEventStoreKey(event.shareId, event.id))) {
              removed.push(event);
              continue;
            }
            next[key] = event;
          }
          let events = s.events;
          const cleanup: SharedSchedEvent[] = [];
          for (const event of removed) {
            if (!hasSharedDeviceLink(event)) continue;
            const replacementEntry = Object.entries(next).find(([, candidate]) => sharedEventsRepresentSameSource(event, candidate));
            if (replacementEntry) {
              const [replacementKey, replacement] = replacementEntry;
              if (!hasSharedDeviceLink(replacement)) {
                next[replacementKey] = { ...replacement, ...sharedDeviceLinkPatch(event) };
                continue;
              }
              const removedLinks = new Set([event.extId, ...Object.values(event.deviceSyncIds || {})].filter((link): link is string => !!link).map(sharedDeviceNativeId));
              const replacementLinks = new Set([replacement.extId, ...Object.values(replacement.deviceSyncIds || {})].filter((link): link is string => !!link).map(sharedDeviceNativeId));
              if ([...removedLinks].every((link) => replacementLinks.has(link))) continue;
              cleanup.push(event);
              continue;
            }

            const ownedPlan = event.sharedPlanId
              ? events.find((candidate) => !isReceivedSharedProjection(candidate) && !candidate.deviceDeletePending && candidate.sharedPlanId === event.sharedPlanId)
              : undefined;
            if (ownedPlan && !ownedPlan.extId && !Object.keys(ownedPlan.deviceSyncIds || {}).length) {
              const patch = sharedDeviceLinkPatch(event);
              events = events.map((candidate) => candidate.id === ownedPlan.id ? { ...candidate, ...patch } : candidate);
              continue;
            }
            cleanup.push(event);
          }
          return { sharedEvents: next, events: enqueueSharedDeviceTombstones(events, cleanup) };
        }),
      toggleShareHidden: (scope, id, hidden) =>
        set((s) => {
          const key = scope === "share" ? "hiddenShareIds" : "hiddenEventIds";
          const current = new Set(s.shareView[key]);
          const nextHidden = hidden ?? !current.has(id);
          if (nextHidden) current.add(id);
          else current.delete(id);
          return { shareView: { ...s.shareView, [key]: [...current] } };
        }),
      toggleShareOwnerHidden: (ownerUid, hidden) =>
        set((s) => {
          const current = new Set(s.shareView.hiddenOwnerUids);
          const nextHidden = hidden ?? !current.has(ownerUid);
          if (nextHidden) current.add(ownerUid);
          else current.delete(ownerUid);
          return { shareView: { ...s.shareView, hiddenOwnerUids: [...current] } };
        }),
      setShareCategoryFilter: (categories) =>
        set((s) => ({ shareView: { ...s.shareView, categories: [...new Set(categories)] } })),
      deleteEvent: (id, opts) =>
        set((s) => {
          const events = s.events.flatMap((e) => {
            if (e.id !== id) return [e];
            return shouldTombstoneForDeviceDelete(s.events, e, opts) ? [deviceDeleteTombstone(e)] : [];
          });
          return {
            events,
            courseItems: s.courseItems.map((item) => (item.createdEventIds || []).includes(id)
              ? { ...item, createdEventIds: (item.createdEventIds || []).filter((eventId) => eventId !== id), updatedAt: nextUpdatedAt(item.updatedAt) }
              : item),
            links: s.links.filter((l) => l.dependentId !== id && l.prerequisiteId !== id),
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events, s.sharedEvents),
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, events, s.importJobs, s.courses, s.cancelledImportJobIds),
          };
        }),
      deleteEventsByImportJob: (jobId, fallbackLabel) =>
        set((s) => {
          const ids = new Set(s.events.filter((e) => e.importJobId === jobId || (!e.importJobId && !!fallbackLabel && e.importLabel === fallbackLabel)).map((e) => e.id));
          const events = s.events.flatMap((e) => {
            if (!ids.has(e.id)) return [e];
            return shouldTombstoneForDeviceDelete(s.events, e) ? [deviceDeleteTombstone(e)] : [];
          });
          return {
            events,
            courseItems: s.courseItems.map((item) => (item.createdEventIds || []).some((eventId) => ids.has(eventId))
              ? { ...item, createdEventIds: (item.createdEventIds || []).filter((eventId) => !ids.has(eventId)), updatedAt: nextUpdatedAt(item.updatedAt) }
              : item),
            links: s.links.filter((l) => !ids.has(l.dependentId) && !ids.has(l.prerequisiteId)),
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events, s.sharedEvents),
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, events, s.importJobs, s.courses, s.cancelledImportJobIds),
          };
        }),
      deleteEventsByImportLabel: (label) =>
        set((s) => {
          const ids = new Set(s.events.filter((e) => e.importLabel === label).map((e) => e.id));
          const events = s.events.flatMap((e) => {
            if (e.importLabel !== label) return [e];
            return shouldTombstoneForDeviceDelete(s.events, e) ? [deviceDeleteTombstone(e)] : [];
          });
          return {
            events,
            courseItems: s.courseItems.map((item) => (item.createdEventIds || []).some((eventId) => ids.has(eventId))
              ? { ...item, createdEventIds: (item.createdEventIds || []).filter((eventId) => !ids.has(eventId)), updatedAt: nextUpdatedAt(item.updatedAt) }
              : item),
            links: s.links.filter((l) => !ids.has(l.dependentId) && !ids.has(l.prerequisiteId)),
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events, s.sharedEvents),
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, events, s.importJobs, s.courses, s.cancelledImportJobIds),
          };
        }),
      clearImportReminderGroup: (label) =>
        set((s) => {
          const events = detachReminderImportGroup(s.events, label, s.importJobs);
          const prefs = clearImportReminderOverride(s.notifPrefs, label);
          return {
            events,
            notifPrefs: pruneImportReminderOverrides(prefs, events, s.importJobs, s.courses, s.cancelledImportJobIds),
          };
        }),
      addDebt: (d) => {
        const id = uid();
        const now = Date.now();
        set((s) => ({ debts: [sanitizeDebt({ ...d, id, createdAt: now, updatedAt: now }), ...s.debts] }));
        return id;
      },
      updateDebt: (id, patch) =>
        set((s) => ({ debts: s.debts.map((d) => (d.id === id ? sanitizeDebt({ ...d, ...patch, updatedAt: Date.now() }) : d)) })),
      deleteDebt: (id) => set((s) => ({ debts: s.debts.filter((d) => d.id !== id) })),
      addExpense: (e) => {
        const id = uid();
        set((s) => ({ expenses: [sanitizeExpense({ ...e, id }), ...s.expenses] }));
        return id;
      },
      updateExpense: (id, patch) =>
        set((s) => ({ expenses: s.expenses.map((e) => (e.id === id ? sanitizeExpense({ ...e, ...patch }) : e)) })),
      deleteExpense: (id) => set((s) => ({ expenses: s.expenses.filter((e) => e.id !== id) })),
      addUserGoal: (g) => {
        const id = uid();
        const now = Date.now();
        set((s) => {
          const goal = normalizeUserGoalRecord({ ...(g as Goal), id, createdAt: now, updatedAt: now });
          return goal ? { userGoals: [goal, ...s.userGoals] } : s;
        });
        return id;
      },
      updateUserGoal: (id, patch) =>
        set((s) => ({ userGoals: s.userGoals.map((g) => {
          if (g.id !== id) return g;
          return normalizeUserGoalRecord({ ...g, ...userGoalPatch(patch as unknown as Record<string, unknown>), updatedAt: nextUpdatedAt(g.updatedAt) }) || g;
        }) })),
      deleteUserGoal: (id) => set((s) => ({ userGoals: s.userGoals.filter((g) => g.id !== id) })),
      contributeToGoal: (id, amount) =>
        set((s) => {
          if (!Number.isFinite(amount) || amount === 0) return s;
          return { userGoals: s.userGoals.map((g) => (
            g.id === id && g.kind === "money"
              ? { ...g, savedAmount: roundMoney(Math.max(0, (g.savedAmount || 0) + amount)), updatedAt: nextUpdatedAt(g.updatedAt) }
              : g
          )) };
        }),

      setTier: (t) =>
        set((s) => {
          if (t === "free") return { tier: "free", subscription: null, promo: null, ...tierStatePatch("free", s) };
          const startedAt = s.subscription?.tier === t ? s.subscription.startedAt : Date.now();
          const interval = s.subscription?.interval || "monthly";
          const renewsAt = dayjs(startedAt).add(1, "year").valueOf();
          return {
            tier: t,
            subscription: { tier: t, interval, startedAt, renewsAt, status: "active", source: "debug" },
            ...tierStatePatch(t, s),
          };
        }),
      applyAccountEntitlement: (tier, options = {}) =>
        set((s) => {
          const now = Date.now();
          const promoActive = !!s.promo && now < s.promo.until;
          const storeSubscription = s.subscription?.source === "store" &&
            (s.subscription.status === "active" || s.subscription.status === "cancelled")
            ? s.subscription
            : null;
          const themePatch = (effectiveTier: Tier) =>
            tierStatePatch(effectiveTier, s, {
              // A server's temporary free response must not make the selected
              // theme flash to default while native receipt verification is in
              // flight. The following applyStoreEntitlement call remains the
              // authoritative point where access is confirmed or revoked.
              preserveAccent: tier === "free" && options.preserveThemeUntilStoreVerification === true,
            });

          if (tier === "free") {
            if (promoActive) return { tier: "pro", ...themePatch("pro") };
            if (storeSubscription) {
              return { tier: storeSubscription.tier, subscription: storeSubscription, ...themePatch(storeSubscription.tier) };
            }
            return { tier: "free", subscription: null, ...themePatch("free") };
          }

          if (storeSubscription && PLAN_RANK[storeSubscription.tier] > PLAN_RANK[tier]) {
            return { tier: storeSubscription.tier, subscription: storeSubscription, ...themePatch(storeSubscription.tier) };
          }

          const existingAccount = s.subscription?.source === "account" ? s.subscription : null;
          const effectiveTier = promoActive ? "pro" : tier;
          return {
            tier: effectiveTier,
            subscription: {
              tier,
              interval: existingAccount?.interval || storeSubscription?.interval || "monthly",
              startedAt: existingAccount?.tier === tier ? existingAccount.startedAt : now,
              // Account grants are revalidated at launch and resume. Keep a bounded
              // offline window so a temporary outage cannot revoke paid access.
              renewsAt: now + 32 * 86_400_000,
              status: "active",
              source: "account",
            },
            ...themePatch(effectiveTier),
          };
        }),
      applyPromoGrant: (days, kind = "review") =>
        set((s) => {
          const until = Date.now() + Math.max(1, days) * 86_400_000;
          // Remember the tier to fall back to, unless we're already on an active grant.
          const priorTier = s.promo ? s.promo.priorTier : s.tier;
          return {
            promo: { until, priorTier, kind },
            tier: "pro",
            subscription: { tier: "pro", interval: s.subscription?.interval || "monthly", startedAt: Date.now(), renewsAt: until, status: "active", source: "promo" },
            ...tierStatePatch("pro", s),
          };
        }),
      applyPromoGrantUntil: (until, kind = "review") =>
        set((s) => {
          const now = Date.now();
          if (!Number.isFinite(until) || until <= now) return s;
          const effectiveUntil = s.promo?.kind === kind ? Math.max(s.promo.until, until) : until;
          const priorTier = s.promo ? s.promo.priorTier : s.tier;
          return {
            promo: { until: effectiveUntil, priorTier, kind },
            tier: "pro",
            subscription: {
              tier: "pro",
              interval: s.subscription?.interval || "monthly",
              startedAt: s.subscription?.source === "promo" ? s.subscription.startedAt : now,
              renewsAt: effectiveUntil,
              status: "active",
              source: "promo",
            },
            ...tierStatePatch("pro", s),
          };
        }),
      applyStoreEntitlement: (entitlement) => {
        // Tag this install real vs sandbox for analytics the moment RevenueCat
        // reveals it (dynamic import keeps the store free of an analytics cycle).
        if (typeof entitlement.isSandbox === "boolean") {
          void import("./analytics")
            .then((m) => m.setAnalyticsEnvironment(entitlement.isSandbox ? "sandbox" : "production"))
            .catch(() => {});
        }
        // A RevenueCat identity reset means the previously signed-in account has
        // left this install. Account-earned rewards must never follow it to the
        // next account, even briefly.
        if (entitlement.identityReset) {
          set({ cofounderThemeGrantedAt: null, cofounderThemeAccountUid: null, cofounderThemeAnnouncedAt: null });
        }
        return set((s) => {
          const now = Date.now();
          const promoActive = !!s.promo && now < s.promo.until;
          const storeOwnedThemes = entitlement.ownedThemes !== undefined
            ? normalizeOwnedThemes(entitlement.ownedThemes)
            : entitlement.identityReset
              ? []
              : s.ownedThemes;
          // Store receipts only know about purchasable themes. Keep a verified
          // account reward while normal receipt refreshes arrive in the background.
          const ownedThemes = s.cofounderThemeGrantedAt !== null
            ? normalizeOwnedThemes([...storeOwnedThemes, "cofounder"])
            : storeOwnedThemes;
          const themeState = ownedThemes === s.ownedThemes ? s : { ...s, ownedThemes };
          const existingStoreSub = s.subscription?.source === "store" ? s.subscription : null;
          const existingAccountSub = s.subscription?.source === "account" && s.subscription.status === "active" && s.subscription.renewsAt > now
            ? s.subscription
            : null;
          // Deliberate sign-out / account switch: drop the prior account's paid access
          // immediately, bypassing the transient/false-downgrade guards below. A paid
          // identityReset (the now-anonymous customer actually owns a purchase made on
          // this device) falls through to the normal paid handling.
          if (entitlement.identityReset && entitlement.tier === "free") {
            if (promoActive) {
              const subscription = s.subscription?.source === "promo" ? s.subscription : null;
              return { tier: "pro", subscription, ownedThemes, ...tierStatePatch("pro", themeState) };
            }
            return { tier: "free", subscription: null, ownedThemes, ...tierStatePatch("free", themeState) };
          }
          if (entitlement.tier === "free") {
            if (promoActive) {
              const subscription =
                s.subscription?.source === "debug" || s.subscription?.source === "promo" || s.subscription?.source === "store" ? s.subscription : null;
              return { tier: "pro", subscription, ownedThemes, ...tierStatePatch("pro", themeState) };
            }
            // A "free" reading that came from a missing/lagging customerInfo (the listener
            // fired on resume before RevenueCat finished syncing, or no entitlements object
            // was present at all) is NOT a signal that the user is free — it's noise. Never
            // touch state on a transient read; the real entitlement arrives a moment later
            // and expiry is owned by renewsAt in reconcileBilling. This is the core cause of
            // testers losing their plan after a few minutes/hours out of the app.
            if (entitlement.transientEmpty) return s;
            // App Store / RevenueCat can also send a present-but-empty free read during an
            // identity bounce, cache refresh, or sandbox renewal. If this device already
            // has a store-backed plan, keep it; only a positive store entitlement may
            // replace the local store snapshot. This favors preserving paid access over a
            // false downgrade in production.
            if (existingStoreSub && (existingStoreSub.status === "active" || existingStoreSub.status === "cancelled")) {
              const tier = normalizeTier(existingStoreSub.tier);
              return { tier, subscription: existingStoreSub, ownedThemes, ...tierStatePatch(tier, themeState) };
            }
            // A free read may still come from web/debug subscriptions, so keep the older
            // local guard for active non-store plans and clear only when no paid access is
            // locally known.
            const localActive =
              !!s.subscription &&
              s.subscription.status === "active" &&
              s.subscription.renewsAt > now;
            if (localActive) return s;
            return { tier: "free", subscription: null, ownedThemes, ...tierStatePatch("free", themeState) };
          }
          const product = entitlement.productIdentifier?.toLowerCase() || "";
          const interval: BillingInterval =
            product.includes("year") || product.includes("annual") ? "yearly"
              : product.includes("quarter") || product.includes("3month") ? "quarterly"
                : product.includes("month") ? "monthly" : existingStoreSub?.interval || s.subscription?.interval || "monthly";
          // A customer-info listener may arrive independently of the account API.
          // Until that API is successfully rechecked, a lower store tier must not
          // erase a stronger signed-in account grant.
          if (existingAccountSub && PLAN_RANK[existingAccountSub.tier] > PLAN_RANK[entitlement.tier]) {
            return { tier: existingAccountSub.tier, subscription: existingAccountSub, ownedThemes, ...tierStatePatch(existingAccountSub.tier, themeState) };
          }
          if (
            hasActivePendingStoreUpgrade(existingStoreSub, now) &&
            PLAN_RANK[entitlement.tier] < PLAN_RANK[existingStoreSub.tier]
          ) {
            const renewsAt = entitlement.renewsAt && entitlement.renewsAt > now ? entitlement.renewsAt : existingStoreSub.renewsAt;
            return {
              tier: existingStoreSub.tier,
              subscription: { ...existingStoreSub, renewsAt },
              ownedThemes,
              ...tierStatePatch(existingStoreSub.tier, themeState),
            };
          }
          const startedAt = existingStoreSub?.tier === entitlement.tier ? existingStoreSub.startedAt : now;
          const fallbackRenewsAt = dayjs(startedAt).add(interval === "yearly" ? 1 : interval === "quarterly" ? 3 : 1, interval === "yearly" ? "year" : "month").valueOf();
          const renewsAt = entitlement.renewsAt && entitlement.renewsAt > now
            ? entitlement.renewsAt
            : existingStoreSub?.renewsAt && existingStoreSub.renewsAt > now ? existingStoreSub.renewsAt : fallbackRenewsAt;
          const effectiveTier = promoActive ? "pro" : entitlement.tier;
          const status = entitlement.willRenew === false ? "cancelled" : "active";
          return {
            tier: effectiveTier,
            subscription: {
              tier: entitlement.tier,
              interval,
              startedAt,
              renewsAt,
              status,
              source: "store",
              pendingStoreUpgrade: entitlement.pendingStoreUpgrade,
              cancelledAt: status === "cancelled" ? existingStoreSub?.cancelledAt || now : undefined,
            },
            ownedThemes,
            ...tierStatePatch(effectiveTier, themeState),
          };
        });
      },
      syncStoreEntitlement: async (opts = {}) => {
        if (storeEntitlementSyncInFlight && !opts.force) return storeEntitlementSyncInFlight;
        const run = (async () => {
          try {
            const { billingMode, currentStoreEntitlement } = await import("./billing");
            if (billingMode() !== "revenuecat") {
              get().reconcileBilling();
              return get().tier;
            }
            // A feature gate can ask for a fresh entitlement while a person is
            // switching Fasti accounts. Route signed-in calls through the same
            // Firebase-to-RevenueCat identity boundary as checkout instead of
            // applying whichever CustomerInfo object the native SDK last held.
            const { auth } = await import("./firebase");
            if (auth?.currentUser?.uid) {
              const { syncAccountBillingIdentity } = await import("./accountBilling");
              return (await syncAccountBillingIdentity(auth.currentUser)).tier;
            }
            const ent = await currentStoreEntitlement({ forceRefresh: !!opts.force });
            if (ent) get().applyStoreEntitlement(ent);
            get().reconcileBilling();
            return get().tier;
          } catch {
            get().reconcileBilling();
            return get().tier;
          }
        })();
        storeEntitlementSyncInFlight = run;
        try {
          return await run;
        } finally {
          if (storeEntitlementSyncInFlight === run) storeEntitlementSyncInFlight = null;
        }
      },
      subscribe: (tier, interval) => {
        const startedAt = Date.now();
        // Simulated monthly/yearly acquisition trials mirror the existing store
        // setup; the quarterly offer intentionally charges from day one.
        const renewsAt = interval === "quarterly" ? dayjs(startedAt).add(3, "month").valueOf() : dayjs(startedAt).add(7, "day").valueOf();
        set((s) => ({ tier, subscription: { tier, interval, startedAt, renewsAt, status: "active", source: "simulated" }, ...tierStatePatch(tier, s) }));
      },
      changeInterval: (interval) =>
        set((s) => {
          // Switching billing interval is a renewal-management action — it must only
          // apply to an ACTIVE subscription. Never let it flip a cancelled sub back to
          // active (that would re-arm auto-renewal with no new purchase).
          if (!s.subscription || s.subscription.status !== "active") return s;
          const trialEnd = s.subscription.interval === "quarterly" ? 0 : dayjs(s.subscription.startedAt).add(7, "day").valueOf();
          const renewsAt = s.subscription.renewsAt <= trialEnd && s.subscription.renewsAt > Date.now()
            ? trialEnd
            : dayjs(s.subscription.startedAt).add(interval === "yearly" ? 1 : interval === "quarterly" ? 3 : 1, interval === "yearly" ? "year" : "month").valueOf();
          return { subscription: { ...s.subscription, interval, renewsAt, status: "active" } };
        }),
      cancelSubscription: (reason) =>
        set((s) => {
          if (!s.subscription) return s;
          // Cancelling stops auto-renewal but KEEPS paid access until the period ends
          // (industry standard, and consistent with store cancellations where RC reports
          // willRenew=false). reconcileBilling drops to free once renewsAt passes. Only
          // downgrade immediately if the paid period has somehow already elapsed.
          const now = Date.now();
          const subscription = { ...s.subscription, status: "cancelled" as const, cancelledAt: now, cancelReason: reason?.trim() || undefined };
          if (s.subscription.renewsAt > now) return { subscription };
          return { tier: "free", subscription: null, ...tierStatePatch("free", s) };
        }),
      reconcileBilling: () => {
        let referralExpiry: ReferralPromoExpiry | null = null;
        set((s) => {
          const now = Date.now();
          // Expire a review/promo grant: fall back to the tier the user had before it,
          // unless a real subscription has since taken over.
          if (s.promo && now > s.promo.until) {
            referralExpiry = referralPromoExpiry(s.promo, now);
            const promoSub = s.subscription?.source === "promo" ? null : s.subscription;
            const promoSubActive = !!promoSub && (promoSub.status === "active" || promoSub.status === "cancelled") && promoSub.renewsAt > now;
            const fallback: Tier = promoSubActive ? promoSub.tier : s.promo.priorTier;
            return { promo: null, subscription: promoSubActive ? promoSub : null, tier: fallback, ...tierStatePatch(fallback, s) };
          }
          const sub = s.subscription;
          if (!sub) return s;
          if (sub.status === "active") {
            if (sub.source === "store") {
              // A cached renewal date can pass while the app is suspended even though
              // StoreKit/Play renewed successfully. Never revoke an ACTIVE store plan
              // from local time alone; a successful RevenueCat free entitlement read
              // is the authority that ends access.
              return s;
            }
            // simulate recurring charges: roll the renewal date forward past now
            let renewsAt = sub.renewsAt;
            const unit = sub.interval === "yearly" ? "year" : "month";
            const step = sub.interval === "quarterly" ? 3 : 1;
            let guard = 0;
            while (renewsAt <= now && guard++ < 60) renewsAt = dayjs(renewsAt).add(step, unit).valueOf();
            return renewsAt !== sub.renewsAt ? { subscription: { ...sub, renewsAt } } : s;
          }
          // cancelled → downgrade once the paid period ends.
          // EXCEPT for store plans: a cancelled (auto-renew-off, or sandbox/Play-test
          // willRenew=false) store sub still has its real paid-through date owned by
          // RevenueCat, not by this cached `renewsAt`, which routinely goes stale while
          // the app is suspended (the "tester loses their plan after a few minutes/hours"
          // bug). Let an authoritative RevenueCat free read (applyStoreEntitlement) be the
          // only thing that ends a store plan; never expire one from the local clock.
          if (sub.source === "store") return s;
          if (now >= sub.renewsAt) return { tier: "free", subscription: null, ...tierStatePatch("free", s) };
          return s;
        });
        if (referralExpiry) notifyReferralPromoExpired(referralExpiry);
      },
      setNotifPrefs: (p) =>
        set((s) => ({
          notifPrefs: pruneImportReminderOverrides(
            { ...s.notifPrefs, ...p },
            s.events,
            s.importJobs,
            s.courses,
            s.cancelledImportJobIds,
          ),
          accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        })),
      setLockScreenWidgetsEnabled: (enabled) => set({ lockScreenWidgetsEnabled: !!enabled }),
      setEventLiveActivityDays: (patch) => set((s) => ({
        eventLiveActivityWeekdaysEnabled: typeof patch.weekdays === "boolean" ? patch.weekdays : s.eventLiveActivityWeekdaysEnabled,
        eventLiveActivityWeekendsEnabled: typeof patch.weekends === "boolean" ? patch.weekends : s.eventLiveActivityWeekendsEnabled,
      })),
      setEventLiveActivityEnabled: (enabled) => set({ eventLiveActivityEnabled: !!enabled }),
      setCalendarSync: (p) =>
        set((s) => ({
          calendarSync: {
            ...s.calendarSync,
            ...p,
            ...(Array.isArray(p.sharedOwnerUids)
              ? { sharedOwnerUids: [...new Set(p.sharedOwnerUids.filter((uid) => typeof uid === "string" && uid.trim()))].slice(0, 500) }
              : {}),
          },
          // `auto` is an account preference; native authorization, ids, and sync
          // timestamps are device-local implementation state.
          ...(typeof p.auto === "boolean" && p.auto !== s.calendarSync.auto
            ? { accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) }
            : {}),
        })),
      setInvestmentProfile: (p) =>
        set((s) => ({ investmentProfile: normalizeInvestmentProfile({ ...s.investmentProfile, ...p, updatedAt: Date.now() }) })),
      dismissFeaturePrompt: (key) =>
        set((s) => ({ featurePrompts: { ...normalizeFeaturePrompts(s.featurePrompts), [key]: true } })),
      markRetentionAction: (id) =>
        set((s) => {
          const today = dayjs().format("YYYY-MM-DD");
          const retention = normalizeRetention(s.retention);
          const advanced = advanceStreakDay(retention, today, s.breaks);
          return {
            retention: {
              ...advanced,
              completedActionIds: uniq([id, ...retention.completedActionIds]).slice(0, 160),
              dismissedActionIds: retention.dismissedActionIds.filter((x) => x !== id),
              lastActionAt: Date.now(),
            },
          };
        }),
      dismissRetentionAction: (id) =>
        set((s) => {
          const retention = normalizeRetention(s.retention);
          return {
            retention: {
              ...retention,
              dismissedActionIds: uniq([id, ...retention.dismissedActionIds]).slice(0, 160),
            },
          };
        }),
      snoozeConflictAlert: (key, until = dayjs().add(1, "day").startOf("day").valueOf()) =>
        set((s) => {
          if (!key) return s;
          const retention = normalizeRetention(s.retention);
          return {
            accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
            retention: {
              ...retention,
              conflictReminders: {
                ...(retention.conflictReminders || {}),
                ...Object.fromEntries(conflictDismissalKeysForKey(key, [...s.events, ...Object.values(s.sharedEvents)]).map((alias) => [alias, Math.max(Date.now(), Math.round(until))])),
              },
            },
          };
        }),
      neverAskConflictAgain: (key) =>
        set((s) => {
          if (!key) return s;
          const retention = normalizeRetention(s.retention);
          return {
            accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
            retention: {
              ...retention,
              conflictNeverAsk: Array.from(new Set([...(retention.conflictNeverAsk || []), ...conflictDismissalKeysForKey(key, [...s.events, ...Object.values(s.sharedEvents)])])),
            },
          };
        }),
      discardOverlapSuggestion: (first, second) => set((s) => ({
        accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        retention: { ...normalizeRetention(s.retention), discardedOverlapSuggestions:
          [...new Set([...(s.retention.discardedOverlapSuggestions || []), overlapSuggestionKey(first, second)])].slice(-200) },
      })),
      dismissLaunchWeekForToday: () =>
        set((s) => ({
          retention: {
            ...normalizeRetention(s.retention),
            launchWeekDismissedDate: dayjs().format("YYYY-MM-DD"),
          },
        })),
      touchRetentionDay: () =>
        set((s) => {
          const today = dayjs().format("YYYY-MM-DD");
          const retention = normalizeRetention(s.retention);
          // Always refresh lastOpenedAt (drives the lapsed win-back); only touch the streak
          // once per day to avoid pointless persist + re-render cascades.
          if (retention.streakDates.includes(today)) return { lastOpenedAt: Date.now() };
          return {
            lastOpenedAt: Date.now(),
            retention: { ...advanceStreakDay(retention, today, s.breaks), lastActionAt: Date.now() },
          };
        }),
      setRetentionLaunchAction: (id) => set({ retentionLaunchActionId: id }),
      setWhatsNewEnabled: (enabled) => set((s) => ({ whatsNewEnabled: !!enabled, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      markWhatsNewShown: (date) => set({ whatsNewLastShownDate: /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) ? String(date) : dayjs().format("YYYY-MM-DD") }),
      setWidgetOrder: (ids) => set((s) => ({ widgetOrder: ids, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setTodayCards: (ids) => set((s) => ({ todayCards: sanitizeTodayCards(ids), todayCardsVersion: TODAY_CARDS_VERSION, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setTodaySourceSelection: (selection) => set((s) => ({ todaySourceSelection: normalizeTodaySourceSelection(selection), accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setTourSeen: (v) => set((s) => ({ tourSeen: !!v, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      markFlowSeen: (id) => set((s) => ({ seenFlows: { ...s.seenFlows, [id]: true }, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setPendingImportDemo: (v) => set((s) => ({ pendingImportDemo: !!v, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setBottomTabs: (ids) => set((s) => ({ bottomTabs: sanitizeBottomTabs(ids), accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      // Switching term is a VIEW change only — it never touches course/grade data, so an old
      // semester is always intact when the user switches back. `activeTermInitialized` marks
      // that the choice is now the user's, so the newest-term default never overrides it.
      setActiveTerm: (term) => set((s) => ({
        activeTerm: String(term || "").trim().slice(0, 64),
        activeTermInitialized: true,
        accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
      })),
      /**
       * Resolve the post-import semester suggestion — whether the user accepted the guess or
       * corrected it. Both outcomes mark the term settled so it is never suggested again.
       *
       * BOTH the suggested and the chosen term are recorded as confirmed. Recording only the
       * chosen one would let the original guess re-surface the moment another import lands in
       * it, re-asking a question the user already answered.
       */
      // Creating a semester from the picker. It has no courses yet, so it is remembered
      // explicitly — otherwise resolveActiveTerm would treat it as stale and bounce the user
      // straight back to "all semesters". Also marked confirmed: the user just named it, so
      // there is nothing to ask them about later.
      addCustomTerm: (term) => set((s) => {
        const clean = String(term || "").trim().slice(0, 64);
        if (!clean) return s;
        return {
          customTerms: uniq([...s.customTerms, clean]).slice(-40),
          confirmedTerms: uniq([...s.confirmedTerms, clean]).slice(-40),
          activeTerm: clean,
          activeTermInitialized: true,
          accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        };
      }),
      confirmTermSuggestion: ({ courseIds, suggestedTerm, chosenTerm }) => set((s) => {
        const target = String(chosenTerm || "").trim().slice(0, 64) || suggestedTerm;
        const ids = new Set(courseIds || []);
        const renamed = target !== suggestedTerm;
        const now = Date.now();
        const confirmed = uniq([
          ...s.confirmedTerms,
          String(suggestedTerm || "").trim(),
          target,
        ].filter(Boolean)).slice(-40);
        return {
          // Only re-tag when the user actually changed it; accepting the guess must not
          // churn updatedAt on every course and look like a phantom edit to sync.
          courses: renamed
            ? s.courses.map((course) => (ids.has(course.id) ? { ...course, term: target, updatedAt: now } : course))
            : s.courses,
          confirmedTerms: confirmed,
          // Follow the user to the semester they just settled on.
          activeTerm: target,
          activeTermInitialized: true,
          accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        };
      }),
      toggleSettingsSection: (id) =>
        set((s) => ({
          collapsedSettingsSections: s.collapsedSettingsSections.includes(id)
            ? s.collapsedSettingsSections.filter((x) => x !== id)
            : [...s.collapsedSettingsSections, id],
          accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        })),
      toggleMoneyCategory: (id) =>
        set((s) => ({
          collapsedMoneyCategories: s.collapsedMoneyCategories.includes(id)
            ? s.collapsedMoneyCategories.filter((x) => x !== id)
            : [...s.collapsedMoneyCategories, id],
          accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s),
        })),
      toggleChatMute: (chatId) =>
        set((s) => ({
          mutedChatIds: s.mutedChatIds.includes(chatId)
            ? s.mutedChatIds.filter((id) => id !== chatId)
            : [...s.mutedChatIds, chatId],
        })),
      setSharingConfig: (config, fetchedAt = Date.now()) =>
        set({ sharingConfig: normalizeSharingConfigForStore(config), sharingConfigFetchedAt: config ? fetchedAt : null }),
      setLanguage: (l) => set((s) => ({ language: l, languageAuto: false, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setTemperatureUnit: (unit) => set((s) => ({ temperatureUnit: unit === "fahrenheit" ? "fahrenheit" : "celsius", accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setLanguageAuto: (enabled) =>
        set((s) => ({ languageAuto: !!enabled, ...(enabled ? { language: detectLang(s.userProfile.region) } : {}), accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      syncLanguageFromDevice: (region) =>
        set((s) => (s.languageAuto ? { language: detectLang(region ?? s.userProfile.region) } : s)),
      setThemeMode: (m) => set((s) => ({ themeMode: m, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setAccent: (a) =>
        set((s) => {
          if (!(ALL_ACCENTS as readonly string[]).includes(a) || !accentUnlocked(a, s.tier, s.ownedThemes)) {
            return s;
          }
          return { accent: a, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) };
        }),
      setOwnedThemes: (themes) =>
        set((s) => {
          // A feedback reward is account-owned rather than receipt-owned. Keep it
          // through ordinary receipt/cloud refreshes until the verified reward
          // lookup explicitly removes it.
          const ownedThemes = s.cofounderThemeGrantedAt !== null
            ? normalizeOwnedThemes([...themes, "cofounder"])
            : normalizeOwnedThemes(themes);
          return {
            ownedThemes,
            ...(accentUnlocked(s.accent, s.tier, ownedThemes) ? {} : { accent: "default" as const }),
          };
        }),
      setCofounderThemeReward: (grantedAt, accountUid) =>
        set((s) => {
          const verifiedUid = typeof accountUid === "string" ? accountUid.trim() : "";
          const normalized = typeof grantedAt === "number" && Number.isFinite(grantedAt) && verifiedUid ? grantedAt : null;
          const ownerUid = normalized === null ? null : verifiedUid;
          if (s.cofounderThemeGrantedAt === normalized && s.cofounderThemeAccountUid === ownerUid) return s;
          const ownedThemes = normalized === null
            ? s.ownedThemes.filter((theme) => theme !== "cofounder")
            : normalizeOwnedThemes([...s.ownedThemes, "cofounder"]);
          return {
            cofounderThemeGrantedAt: normalized,
            cofounderThemeAccountUid: ownerUid,
            cofounderThemeAnnouncedAt: normalized === null ? null : s.cofounderThemeAnnouncedAt,
            ownedThemes,
            ...(accentUnlocked(s.accent, s.tier, ownedThemes) ? {} : { accent: "default" as const }),
          };
        }),
      markCofounderThemeAnnounced: (grantedAt) =>
        set((s) => ({ cofounderThemeAnnouncedAt: grantedAt ?? s.cofounderThemeGrantedAt ?? Date.now() })),
      setMapsProvider: (m) => set((s) => ({ mapsProvider: m, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      setSoundEffectsEnabled: (enabled) => set((s) => ({ soundEffectsEnabled: !!enabled, accountPrefsUpdatedAt: nextAccountPrefsUpdatedAt(s) })),
      bumpUploads: (n = 1) => set((s) => { const u = rolled(s.usage); return { usage: { ...u, uploads: u.uploads + Math.max(1, n) } }; }),
      bumpAiAsks: () => set((s) => { const u = rolled(s.usage); return { usage: { ...u, aiAsks: u.aiAsks + 1 } }; }),
      bumpPerformanceInsights: () => set((s) => { const u = rolled(s.usage); return { usage: { ...u, performanceInsights: u.performanceInsights + 1 } }; }),
      freshUsage: () => rolled(get().usage),
      addComment: (text, author) =>
        set((s) => ({ comments: [{ id: uid(), text, author, ts: Date.now() }, ...asArray<Comment>(s.comments)] })),
      deleteComment: (id) => set((s) => ({ comments: asArray<Comment>(s.comments).filter((c) => c.id !== id) })),
      addLink: (dependentId, prerequisiteId, kind, by, reason) =>
        set((s) => {
          if (dependentId === prerequisiteId) return s;
          const dup = s.links.some(
            (l) =>
              (l.dependentId === dependentId && l.prerequisiteId === prerequisiteId) ||
              (l.dependentId === prerequisiteId && l.prerequisiteId === dependentId)
          );
          if (dup) return s;
          return { links: [...s.links, { id: uid(), dependentId, prerequisiteId, kind, by, reason }] };
        }),
      removeLink: (id) => set((s) => ({ links: s.links.filter((l) => l.id !== id) })),
      openMaps: (location) => set({ mapsSheetLocation: location }),
      closeMaps: () => set({ mapsSheetLocation: null }),

      applyChanges: (changes, label) => {
        const state = get();
        let events = [...state.events];
        const affected = new Set<string>();
        const before: SchedEvent[] = [];
        const addedIds: string[] = [];
        const touch = (d?: string) => { if (d) affected.add(d); };
        // Defensive ceiling: never let a runaway response mutate an unbounded
        // number of events. Generous enough to never clip a real import/plan.
        const cappedChanges = changes.length > 1000 ? changes.slice(0, 1000) : changes;

        for (const ch of cappedChanges) {
          try {
            if (ch.type === "add") touch(ch.event?.date);
            else {
              const ev = events.find((e) => e.id === ch.id);
              if (ev) { touch(ev.date); before.push({ ...ev }); }
              if (ch.type === "edit" && ch.patch?.date) touch(ch.patch.date);
            }
          } catch { /* malformed change — skip in the apply loop below too */ }
        }
        const beforeByDate: Record<string, SchedEvent[]> = {};
        for (const d of affected) beforeByDate[d] = events.filter((e) => e.date === d).map((e) => ({ ...e }));

        for (const ch of cappedChanges) {
          // Crash isolation: a single malformed calendar change can never crash the
          // whole apply / assistant turn — it is skipped, the rest still land.
          try {
            if (ch.type === "add") { const nid = uid(); events.push({ ...sanitizeEventDraft({ ...ch.event, createdAt: ch.event.createdAt ?? Date.now() }), id: nid }); addedIds.push(nid); aiAddedIds.add(nid); }
            else if (ch.type === "edit") events = events.map((e) => (e.id === ch.id ? applyEventPatch(e, ch.patch) : e));
            else if (ch.type === "delete") {
              const target = events.find((e) => e.id === ch.id);
              events = events.flatMap((e) => {
                if (e.id !== ch.id) return [e];
                return target && shouldTombstoneForDeviceDelete(events, target) ? [deviceDeleteTombstone(e)] : [];
              });
            }
          } catch (err) {
            if (typeof console !== "undefined") console.warn("[planner] calendar change threw:", (err as any)?.message || err);
          }
        }
        const repaired = repairEventCollection(events);
        events = repaired.events;
        const afterByDate: Record<string, SchedEvent[]> = {};
        for (const d of affected) afterByDate[d] = events.filter((e) => e.date === d).map((e) => ({ ...e }));

        const cs: ChangeSet = { id: uid(), ts: Date.now(), label, affectedDates: [...affected].sort(), beforeByDate, afterByDate, before, addedIds };
        set({
          events,
          links: rewireEventLinks(state.links, repaired),
          pendingCalMatches: pruneCalMatches(state.pendingCalMatches, events, state.sharedEvents),
          history: [cs, ...state.history].slice(0, 20),
          notifPrefs: pruneImportReminderOverrides(state.notifPrefs, events, state.importJobs, state.courses, state.cancelledImportJobIds),
        });
        return cs;
      },
      undoChangeSet: (id) =>
        set((s) => {
          const cs = s.history.find((c) => c.id === id);
          if (!cs || cs.undone) return s;
          let events = s.events.flatMap((e) => {
            if (!cs.addedIds.includes(e.id)) return [e];
            return shouldTombstoneForDeviceDelete(s.events, e) ? [deviceDeleteTombstone(e)] : [];
          });
          for (const snap of cs.before) {
            const i = events.findIndex((e) => e.id === snap.id);
            if (i >= 0) {
              const linked = hasCalendarLink(events[i]) || hasCalendarLink(snap);
              events[i] = { ...eventAfterRedo(snap, events[i]), ...(linked ? { deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (events[i].deviceLocalRevision || snap.deviceLocalRevision || 0) + 1 } : {}) };
            } else {
              events.push(eventAfterRedo(snap));
            }
          }
          return {
            events,
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events, s.sharedEvents),
            history: s.history.map((c) => (c.id === id ? { ...c, undone: true } : c)),
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, events, s.importJobs, s.courses, s.cancelledImportJobIds),
          };
        }),
      redoChangeSet: (id) => {
        let restored = false;
        set((s) => {
          const cs = s.history.find((c) => c.id === id);
          if (!cs?.undone) return s;
          const affectedDates = new Set(cs.affectedDates);
          const currentById = new Map(s.events.map((event) => [event.id, event]));

          // An undone, device-linked addition remains as a cancellation tombstone
          // until native sync acknowledges its removal. It represents absence here.
          const visibleOnDate = (date: string) => s.events.filter((event) =>
            event.date === date && !(cs.addedIds.includes(event.id) && event.cancelled && event.deviceDeletePending),
          );
          for (const date of affectedDates) {
            if (!sameRedoEventCollection(visibleOnDate(date), cs.beforeByDate[date] || [])) return s;
          }

          const retained = s.events.filter((event) => !affectedDates.has(event.date));
          const restoredEvents = cs.affectedDates.flatMap((date) =>
            (cs.afterByDate[date] || []).map((snapshot) => eventAfterRedo(snapshot, currentById.get(snapshot.id))),
          );
          const repaired = repairEventCollection([...retained, ...restoredEvents]);
          restored = true;
          return {
            events: repaired.events,
            links: rewireEventLinks(s.links, repaired),
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, repaired.events, s.sharedEvents),
            history: s.history.map((change) => (change.id === id ? { ...change, undone: false } : change)),
            notifPrefs: pruneImportReminderOverrides(s.notifPrefs, repaired.events, s.importJobs, s.courses, s.cancelledImportJobIds),
          };
        });
        return restored;
      },
      applyAppChanges: (changes, label) => {
        let created: AppChangeSet | null = null;
        const applied: Array<{ domain: string; id?: string }> = [];
        const failures: string[] = [];
        const failedOps: PlannerStructuredFailure[] = [];
        // Parse a failure string into a machine code (from a "[CODE] msg" prefix
        // emitted by the generic layer, else inferred from the op) + clean text
        // for display. Powers the v3 self-correction feedback loop.
        const codeFor = (change: PlannerAppChange, raw: string): PlannerStructuredFailure => {
          const m = raw.match(/^\[([A-Z_]+)\]\s*(.*)$/);
          if (m) return { domain: change.domain, op: change.op, id: change.id, code: m[1] as PlannerFailureCode, message: m[2] };
          const code: PlannerFailureCode = change.op === "add" ? "MISSING_REQUIRED" : "TARGET_NOT_FOUND";
          return { domain: change.domain, op: change.op, id: change.id, code, message: raw };
        };
        set((s) => {
          // Defense-in-depth: non-calendar app mutations are a Pro-only capability.
          // The server already strips appChanges for non-Pro users; this guards the
          // store directly so no future/non-server code path can apply them either.
          if (!TIERS[s.tier]?.limits?.plannerAppEdits) return s;
          let next = s;
          const before: AppChangeSnapshot[] = [];
          const added: AppChangeSnapshot[] = [];
          const summaries: string[] = [];
          // Defensive ceiling: a buggy/runaway server response can't flood the
          // store. Generous enough that no legitimate paste/import is ever clipped.
          const MAX_APP_CHANGES = 1000;
          const capped = changes.length > MAX_APP_CHANGES ? changes.slice(0, MAX_APP_CHANGES) : changes;
          if (changes.length > MAX_APP_CHANGES) {
            for (const change of changes.slice(MAX_APP_CHANGES)) {
              failedOps.push({ domain: change.domain, op: change.op, id: change.id, code: "TOO_MANY", message: "Skipped — too many changes in one request." });
            }
          }
          for (const change of capped) {
            const prev = next;
            const sBefore = summaries.length;
            const fBefore = failures.length;
            // Crash isolation: a single malformed change can never crash the batch
            // or the assistant turn — it becomes an INTERNAL_ERROR fed back to the
            // server, and the remaining changes still apply. Unfixable-later safety.
            try {
              next = applyPlannerAppChange(next, change, before, added, summaries, failures);
            } catch (err) {
              next = prev;
              const msg = `I couldn't apply that ${APP_DOMAIN_LABELS[change.domain] || "change"} — it hit an unexpected error.`;
              failures.push(msg);
              failedOps.push({ domain: change.domain, op: change.op, id: change.id, code: "INTERNAL_ERROR", message: msg });
              if (typeof console !== "undefined") console.warn("[planner] app change threw:", (err as any)?.message || err);
              continue;
            }
            const newFailures = failures.slice(fBefore);
            // Central silent-failure detection: a change that neither mutated state nor
            // recorded a summary/failure had no effect — surface it so the planner can
            // tell the truth instead of falsely claiming success.
            if (next === prev && summaries.length === sBefore && newFailures.length === 0) {
              const msg = describeFailedChange(change);
              failures.push(msg);
              failedOps.push({ domain: change.domain, op: change.op, id: change.id, code: "NO_EFFECT", message: msg });
            } else {
              for (const f of newFailures) failedOps.push(codeFor(change, f));
            }
          }
          if (!summaries.length) return s;
          created = {
            id: uid(),
            ts: Date.now(),
            label,
            summaries: summaries.slice(0, 50),
            before,
            added,
            after: appAfterSnapshots(next, before, added),
          };
          for (const snap of added) applied.push({ domain: snap.domain as string, id: snap.id });
          const events = sanitizeReminderImportEvents(next.events, next.importJobs, next.courses, next.cancelledImportJobIds);
          return {
            ...next,
            events,
            notifPrefs: pruneImportReminderOverrides(next.notifPrefs, events, next.importJobs, next.courses, next.cancelledImportJobIds),
            accountPrefsUpdatedAt: next.accountPrefsUpdatedAt,
            appHistory: [created, ...next.appHistory].slice(0, APP_HISTORY_LIMIT),
          };
        });
        // Display strings never leak the "[CODE]" prefix; structured codes ride in failedOps.
        const cleanFailures = failures.map((f) => f.replace(/^\[[A-Z_]+\]\s*/, ""));
        return { set: created, failures: cleanFailures, applied, failedOps };
      },
      previewAppChanges: (changes, label) => previewPlannerAppChanges(get(), changes, label),
      undoAppChangeSet: (id) =>
        set((s) => {
          const cs = s.appHistory.find((c) => c.id === id);
          if (!cs || cs.undone) return s;
          let next = s;
          const afterByKey = new Map((cs.after || []).map((snap) => [`${snap.domain}:${snap.id || "singleton"}`, snap.value]));
          // Decide every conflict-safe reversal against the same immutable
          // post-apply state. Workspace snapshots overlap by design (a course
          // snapshot includes its sources/items), so checking after removing a
          // child made the parent look externally edited and left orphaned
          // auto-created courses/sources behind.
          const removable = cs.added.filter((snap) => {
            const expected = afterByKey.get(`${snap.domain}:${snap.id || "singleton"}`);
            return appSnapshotMatches(appPreviewSnapshotValue(s, snap), expected);
          });
          const restorable = cs.before.filter((snap) => {
            const expected = afterByKey.get(`${snap.domain}:${snap.id || "singleton"}`);
            return appSnapshotMatches(appPreviewSnapshotValue(s, snap), expected);
          });
          // Parent-first removal lets the established cascade paths clean up a
          // newly created workspace or source and everything it owns.
          for (const snap of removable) {
            next = removeAddedSnapshot(next, snap);
          }
          for (const snap of [...restorable].reverse()) {
            next = restoreSnapshot(next, snap);
          }
          const events = sanitizeReminderImportEvents(next.events, next.importJobs, next.courses, next.cancelledImportJobIds);
          return {
            ...next,
            events,
            notifPrefs: pruneImportReminderOverrides(next.notifPrefs, events, next.importJobs, next.courses, next.cancelledImportJobIds),
            appHistory: next.appHistory.map((c) => (c.id === id ? { ...c, undone: true } : c)),
          };
        }),
      setSyllabus: (course, text) => set((s) => ({ syllabi: { ...s.syllabi, [course.trim().toLowerCase()]: text } })),
      addCheckIn: (date, answers) =>
        set((s) => ({ checkIns: [{ date, ts: Date.now(), answers }, ...s.checkIns.filter((c) => c.date !== date)].slice(0, 60) })),
      addChatMessages: (msgs) =>
        set((s) => ({ chatMessages: [...s.chatMessages, ...msgs].slice(-MAX_CHAT_MESSAGES) })),
      updateChatMessage: (id, patch) =>
        set((s) => ({ chatMessages: s.chatMessages.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
      clearChat: () => set({ chatMessages: [] }),

      reset: () =>
        set({
          temperatureUnit: "celsius",
          onboarded: false,
          onboardedAt: null,
          areas: ["school", "work"],
          persona: "general",
          userProfile: {},
          goals: DEFAULT_GOALS,
          events: [],
          eventCombinations: [],
          rotationCycles: [],
          breaks: [],
          pomodoroSettings: DEFAULT_POMODORO_SETTINGS,
          pomodoroTimer: createPomodoroTimer(DEFAULT_POMODORO_SETTINGS),
          pomodoroSessions: [],
          sharedEvents: {},
          sharedEventLocalOverrides: {},
          shareView: DEFAULT_SHARE_VIEW,
          contactNicknames: {},
          expenses: [],
          debts: [],
          userGoals: [],
          importJobs: [],
          cancelledImportJobIds: [],
          courses: [],
          courseSources: [],
          courseItems: [],
          lmsConnections: [],
          flashcards: [],
      earnedBadges: [],
      courseImports: [],
      flashcardGenerationJobs: [],
      pendingCalMatches: [],
      dismissedMatchKeys: [],
      calendarMatchUndo: undefined,
          tier: "free",
          promo: null,
          accent: "default",
          ownedThemes: [],
          cofounderThemeGrantedAt: null,
          cofounderThemeAccountUid: null,
          cofounderThemeAnnouncedAt: null,
          themeMode: "system",
          mapsProvider: "auto",
          soundEffectsEnabled: true,
          lockScreenWidgetsEnabled: true,
          eventLiveActivityEnabled: true,
          eventLiveActivityWeekdaysEnabled: true,
          eventLiveActivityWeekendsEnabled: true,
          accountPrefsUpdatedAt: 0,
          usage: { month: monthKey(), uploads: 0, aiAsks: 0, performanceInsights: 0 },
          comments: [],
          links: [],
          history: [],
          appHistory: [],
          syllabi: {},
          checkIns: [],
          chatMessages: [],
          subscription: null,
          notifPrefs: DEFAULT_NOTIF_PREFS,
          calendarSync: DEFAULT_CALENDAR_SYNC,
          investmentProfile: DEFAULT_INVESTMENT_PROFILE,
          featurePrompts: {},
          retention: DEFAULT_RETENTION,
          whatsNewEnabled: true,
          whatsNewLastShownDate: null,
          widgetOrder: DEFAULT_WIDGET_ORDER,
          todayCards: DEFAULT_TODAY_CARDS,
          todayCardsVersion: TODAY_CARDS_VERSION,
          todaySourceSelection: null,
          tourSeen: false,
          seenFlows: {},
          pendingImportDemo: false,
          mapsSheetLocation: null,
          retentionLaunchActionId: null,
          peopleActivityCount: 0,
          hubSeenNotificationKeys: [],
          hubSeenPeopleActivityCount: 0,
          peopleHubData: null,
          bottomTabs: DEFAULT_BOTTOM_TABS,
          peopleDockDefaultApplied: true,
          bottomDockForcedResetApplied: true,
          activeTerm: ALL_TERMS,
          activeTermInitialized: false,
          confirmedTerms: [],
          customTerms: [],
          sharingConfig: null,
          sharingConfigFetchedAt: null,
        }),
    }),
    {
      name: "smartschedule-v1",
      storage: referenceDeduplicatedStorage<State>(),
      // never persist transient UI state
      partialize: (s) => {
        // Background course reads and flashcard generation are progress, not data —
        // never persist them, so work whose promise died on app-close never restores
        // as a misleading stuck request.
        // dismissedMatchKeys IS persisted (below) — once a user merges two events or
        // chooses to keep them separate, that decision must survive an app restart, or
        // the same pair gets re-flagged as a duplicate to fix again on the next launch.
        const { mapsSheetLocation, retentionLaunchActionId, courseImports, flashcardGenerationJobs, pendingCalMatches, calendarMatchUndo, peopleActivityCount, peopleHubData, ...rest } = s;
        // only persist settled assistant turns (drop in-flight/empty bubbles, cap length)
        const chatMessages = persistedChatMessages(rest.chatMessages);
        return { ...rest, chatMessages } as State;
      },
      // sanitize on load too, so a stream interrupted by app-close never restores a stuck bubble
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<State>;
        const chatMessages = sanitizeChatMessages(p.chatMessages ?? []);
        const widgetOrder = p.widgetOrder
          ? (p.widgetOrder.includes("health") ? p.widgetOrder : ["health", ...p.widgetOrder])
          : current.widgetOrder;
        const persistedTodayCardsVersion = typeof p.todayCardsVersion === "number" && Number.isFinite(p.todayCardsVersion)
          ? Math.max(1, Math.floor(p.todayCardsVersion))
          : 1;
        // If onboarding finished before persist rehydrated, keep the live session — never revert onboarded.
        const preferLiveOnboarding = current.onboarded && !p.onboarded;
        const tier = tierFromPersistedAccess(p, current.tier);
        let links = asArray<EventLink>(p.links ?? current.links);
        const initialRepair = repairEventCollection(asArray<SchedEvent>(p.events).length ? (p.events as SchedEvent[]) : current.events);
        let events = initialRepair.events;
        links = rewireEventLinks(links, initialRepair);
        let calendarSync = { ...current.calendarSync, ...(p.calendarSync || {}) };
        if (tier === "free") {
          const dropped = new Set<string>();
          const tierRepair = repairEventCollection(events.flatMap((event) => {
            if (isPureDeviceCalendarMirror(event)) {
              dropped.add(event.id);
              return [];
            }
            return hasCalendarLink(event) || event.origin === "device" ? [detachCalendarEvent(event)] : [event];
          }));
          events = tierRepair.events;
          links = rewireEventLinks(links, tierRepair, dropped);
          calendarSync = { ...calendarSync, enabled: false, lastSync: null };
        }
        const importJobs = asArray<ImportJob>(p.importJobs ?? current.importJobs);
        const cancelledImportJobIds = asArray<string>(p.cancelledImportJobIds ?? current.cancelledImportJobIds).slice(0, MAX_IMPORT_JOBS * 4);
        const courses = asArray<Course>(p.courses ?? current.courses);
        const lmsConnections = normalizeLmsConnections(p.lmsConnections ?? current.lmsConnections);
        const sharedEventLocalOverrides = normalizeSharedEventLocalOverrides(p.sharedEventLocalOverrides ?? current.sharedEventLocalOverrides);
        const sharedEvents = normalizeSharedEvents(p.sharedEvents ?? current.sharedEvents);
        for (const [key, event] of Object.entries(sharedEvents)) {
          sharedEvents[key] = sharedEventWithLocalOverride(event, sharedEventLocalOverrides[key]);
        }
        events = sanitizeReminderImportEvents(events, importJobs, courses, cancelledImportJobIds);
        const notifPrefs = pruneImportReminderOverrides(
          { ...current.notifPrefs, ...((p.notifPrefs && typeof p.notifPrefs === "object") ? p.notifPrefs : {}) },
          events,
          importJobs,
          courses,
          cancelledImportJobIds,
        );
        const persistedCollapsedSettingsSections = asArray<string>(p.collapsedSettingsSections)
          .filter((id) => typeof id === "string" && id.trim())
          .slice(0, 40);
        // Existing users with no collapsed choices were seeing every optional
        // control at once. Apply the new compact default once; preserve any
        // deliberate older layout once it has a saved preference.
        const settingsSectionDefaultsApplied = p.settingsSectionDefaultsApplied === true;
        const collapsedSettingsSections = settingsSectionDefaultsApplied
          ? persistedCollapsedSettingsSections
          : persistedCollapsedSettingsSections.length
            ? persistedCollapsedSettingsSections
            : [...DEFAULT_COLLAPSED_SETTINGS_SECTIONS];
        const bottomTabs = migrateBottomTabs(p.bottomTabs as BottomDockTab[] | undefined, {
          peopleDockDefaultApplied: p.peopleDockDefaultApplied === true,
          forcedResetApplied: p.bottomDockForcedResetApplied === true,
        });
        // Term scoping: an install that predates this feature opens on its NEWEST term rather
        // than on every semester at once — that is the state a returning student expects.
        // Once they pick a term themselves the flag is set and this never overrides it again.
        // A stored term whose courses are all gone resolves back to "all", never to an empty
        // screen (see resolveActiveTerm).
        const hydratedCourses = asArray<Course>(p.courses ?? current.courses);
        const hydratedActiveTerm = p.activeTermInitialized === true
          ? resolveActiveTerm(typeof p.activeTerm === "string" ? p.activeTerm : ALL_TERMS, hydratedCourses)
          : defaultTerm(hydratedCourses);
        // Pre-account-preferences installs did not persist a revision. Seed one
        // only for an already-onboarded local profile so its existing settings
        // are published once after this update. A fresh install stays at zero
        // until the user makes an intentional preference change, preventing its
        // defaults from overwriting a legacy account on first sign-in.
        const persistedAccountPrefsUpdatedAt = typeof p.accountPrefsUpdatedAt === "number" && Number.isFinite(p.accountPrefsUpdatedAt)
          ? Math.max(0, Math.floor(p.accountPrefsUpdatedAt))
          : p.onboarded
            ? Math.max(1, typeof p.onboardedAt === "number" && Number.isFinite(p.onboardedAt) ? Math.floor(p.onboardedAt) : 1)
            : current.accountPrefsUpdatedAt;
        return {
          ...current,
          ...p,
          ...(preferLiveOnboarding
            ? {
                onboarded: true,
                onboardedAt: current.onboardedAt,
                areas: current.areas,
                goals: current.goals,
                persona: current.persona,
                userProfile: normalizeUserProfile(current.userProfile),
              }
            : {
                onboarded: current.onboarded || !!p.onboarded,
                onboardedAt: current.onboardedAt || p.onboardedAt || null,
              }),
          goals: normalizeGoals(preferLiveOnboarding ? current.goals : { ...current.goals, ...(p.goals || {}) }),
          areas: normalizeAreas(preferLiveOnboarding ? current.areas : p.areas ?? current.areas),
          events,
          rotationCycles: normalizeRotationCycles(p.rotationCycles ?? current.rotationCycles),
          breaks: normalizeBreaks(p.breaks ?? current.breaks),
          pomodoroSettings: normalizePomodoroSettings({ ...current.pomodoroSettings, ...(p.pomodoroSettings || {}) }),
          pomodoroTimer: normalizePomodoroTimerState({ ...current.pomodoroTimer, ...(p.pomodoroTimer || {}) }, normalizePomodoroSettings({ ...current.pomodoroSettings, ...(p.pomodoroSettings || {}) })),
          pomodoroSessions: normalizePomodoroSessions(p.pomodoroSessions ?? current.pomodoroSessions),
          sharedEvents,
          sharedEventLocalOverrides,
          shareView: normalizeShareView(p.shareView ?? current.shareView),
          contactNicknames: normalizeContactNicknames(p.contactNicknames ?? current.contactNicknames),
          // resolved-duplicate decisions persist; pendingCalMatches stays transient (re-derived each sync)
          dismissedMatchKeys: asArray<string>(p.dismissedMatchKeys ?? current.dismissedMatchKeys).slice(-200),
          pendingCalMatches: [],
          checkIns: asArray(p.checkIns ?? current.checkIns),
          importJobs,
          cancelledImportJobIds,
          notifPrefs,
          comments: asArray(p.comments ?? current.comments),
          expenses: asArray<Expense>(p.expenses ?? current.expenses).map(sanitizeExpense),
          debts: asArray<Debt>(p.debts ?? current.debts).map(sanitizeDebt),
          userGoals: asArray(p.userGoals ?? current.userGoals),
          eventCombinations: sanitizeEventCombinations(p.eventCombinations ?? current.eventCombinations),
          links,
          history: asArray(p.history ?? current.history),
          appHistory: asArray<AppChangeSet>(p.appHistory ?? current.appHistory).slice(0, APP_HISTORY_LIMIT),
          courses,
          lmsConnections,
          courseSources: asArray(p.courseSources ?? current.courseSources),
          courseItems: asArray(p.courseItems ?? current.courseItems),
          flashcards: normalizeFlashcards(p.flashcards ?? current.flashcards),
          earnedBadges: normalizeEarnedBadges(p.earnedBadges ?? current.earnedBadges),
          usage: rolled(p.usage ?? current.usage),
          tier,
          languageAuto: typeof p.languageAuto === "boolean" ? p.languageAuto : current.languageAuto,
          temperatureUnit: p.temperatureUnit === "fahrenheit" ? "fahrenheit" : "celsius",
          userProfile: normalizeUserProfile(preferLiveOnboarding ? current.userProfile : p.userProfile ?? current.userProfile),
          ownedThemes: normalizeOwnedThemes(p.ownedThemes ?? current.ownedThemes),
          cofounderThemeGrantedAt: typeof p.cofounderThemeGrantedAt === "number" && Number.isFinite(p.cofounderThemeGrantedAt)
            ? p.cofounderThemeGrantedAt
            : current.cofounderThemeGrantedAt,
          cofounderThemeAccountUid: typeof p.cofounderThemeAccountUid === "string" && p.cofounderThemeAccountUid.trim()
            ? p.cofounderThemeAccountUid.trim()
            : current.cofounderThemeAccountUid,
          cofounderThemeAnnouncedAt: typeof p.cofounderThemeAnnouncedAt === "number" && Number.isFinite(p.cofounderThemeAnnouncedAt)
            ? p.cofounderThemeAnnouncedAt
            : current.cofounderThemeAnnouncedAt,
          featurePrompts: normalizeFeaturePrompts(p.featurePrompts ?? current.featurePrompts),
          investmentProfile: normalizeInvestmentProfile({ ...DEFAULT_INVESTMENT_PROFILE, ...current.investmentProfile, ...(p.investmentProfile || {}) }),
          soundEffectsEnabled: typeof p.soundEffectsEnabled === "boolean" ? p.soundEffectsEnabled : current.soundEffectsEnabled,
          lockScreenWidgetsEnabled: typeof p.lockScreenWidgetsEnabled === "boolean" ? p.lockScreenWidgetsEnabled : current.lockScreenWidgetsEnabled,
          eventLiveActivityEnabled: typeof p.eventLiveActivityEnabled === "boolean" ? p.eventLiveActivityEnabled : current.eventLiveActivityEnabled,
          eventLiveActivityWeekdaysEnabled: typeof p.eventLiveActivityWeekdaysEnabled === "boolean" ? p.eventLiveActivityWeekdaysEnabled : current.eventLiveActivityWeekdaysEnabled,
          eventLiveActivityWeekendsEnabled: typeof p.eventLiveActivityWeekendsEnabled === "boolean" ? p.eventLiveActivityWeekendsEnabled : current.eventLiveActivityWeekendsEnabled,
          accountPrefsUpdatedAt: persistedAccountPrefsUpdatedAt,
          widgetOrder,
          todayCards: migrateTodayCards(p.todayCards, persistedTodayCardsVersion),
          todayCardsVersion: TODAY_CARDS_VERSION,
          todaySourceSelection: normalizeTodaySourceSelection(p.todaySourceSelection),
          tourSeen: !!p.tourSeen,
          seenFlows: p.seenFlows && typeof p.seenFlows === "object" ? (p.seenFlows as Record<string, boolean>) : {},
          pendingImportDemo: !!p.pendingImportDemo,
          bottomTabs,
          peopleDockDefaultApplied: true,
          bottomDockForcedResetApplied: true,
          activeTerm: hydratedActiveTerm,
          activeTermInitialized: true,
          confirmedTerms: Array.isArray(p.confirmedTerms) ? p.confirmedTerms.filter((v): v is string => typeof v === "string").slice(-40) : [],
          customTerms: Array.isArray(p.customTerms) ? p.customTerms.filter((v): v is string => typeof v === "string").slice(-40) : [],
          collapsedSettingsSections,
          settingsSectionDefaultsApplied: true,
          sharingConfig: normalizeSharingConfigForStore(p.sharingConfig ?? current.sharingConfig),
          sharingConfigFetchedAt: typeof p.sharingConfigFetchedAt === "number" && Number.isFinite(p.sharingConfigFetchedAt)
            ? p.sharingConfigFetchedAt
            : null,
          calendarSync,
          retentionLaunchActionId: null,
          hubSeenNotificationKeys: asArray<string>(p.hubSeenNotificationKeys ?? current.hubSeenNotificationKeys)
            .filter((key) => typeof key === "string" && key.trim())
            .slice(-300),
          hubSeenPeopleActivityCount: typeof p.hubSeenPeopleActivityCount === "number" && Number.isFinite(p.hubSeenPeopleActivityCount)
            ? Math.max(0, Math.trunc(p.hubSeenPeopleActivityCount))
            : current.hubSeenPeopleActivityCount,
          retention: { ...normalizeRetention(p.retention),
            conflictNeverAsk: [...new Set((p.retention?.conflictNeverAsk || []).flatMap((key) => conflictDismissalKeysForKey(key, [...asArray<SchedEvent>(p.events), ...Object.values(sharedEvents)])))],
          },
          lastOpenedAt: typeof p.lastOpenedAt === "number" && Number.isFinite(p.lastOpenedAt)
            ? p.lastOpenedAt
            : current.lastOpenedAt,
          whatsNewEnabled: typeof p.whatsNewEnabled === "boolean" ? p.whatsNewEnabled : current.whatsNewEnabled,
          whatsNewLastShownDate: typeof p.whatsNewLastShownDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.whatsNewLastShownDate)
            ? p.whatsNewLastShownDate
            : current.whatsNewLastShownDate,
          chatMessages,
        };
      },
    }
  )
);
