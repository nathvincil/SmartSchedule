import { create } from "zustand";
import { persist } from "zustand/middleware";
import dayjs from "dayjs";
import { sanitizeEventDraft, repairEventCollection, type EventRepairResult } from "./eventSanitize";
import type {
  SchedEvent,
  Goals,
  Category,
  Persona,
  EventLink,
  LinkKind,
  EventChange,
  ChangeSet,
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
  Course,
  CourseSource,
  CourseItem,
  CourseItemStatus,
  CourseComponent,
  CalMatch,
} from "./types";
import { accentUnlocked, type Tier, type Accent } from "./tiers";
import { detectLang, type Lang } from "./i18n";
import { DEFAULT_INVESTMENT_PROFILE, clampPayCut, safeNonNegative } from "./finance";
import type { ImportJob, ImportJobMeta, CourseImportJob } from "./importJob";
import { deriveCourseGroups, inferTerm, pickCourseColor } from "./courseSync";
import type { StoreEntitlement } from "./billing";
import type { RetentionProgress } from "./retention";

const MAX_IMPORT_JOBS = 12;
const IMPORT_STALE_MS = 10 * 60 * 1000;
const MAX_CHAT_MESSAGES = 60; // assistant thread cap (well beyond "last 5 exchanges")
const EXPENSE_CATEGORIES = new Set(["food", "groceries", "coffee", "transport", "housing", "bills", "subscription", "shopping", "entertainment", "health", "school", "fun", "other"]);
const INCOME_CATEGORIES = new Set(["wage", "tips", "bonus", "commission", "refund", "sale", "gift", "other"]);
const RECURRING_OPTIONS = new Set(["none", "daily", "weekly", "biweekly", "monthly"]);
const DEBT_KINDS = new Set(["credit_card", "line_of_credit", "loan", "friend", "other"]);

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function uniq<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

function roundMoney(n: number) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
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

function normalizeInvestmentProfile(profile: InvestmentProfile): InvestmentProfile {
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
  expenses: Expense[];
  debts: Debt[];
  userGoals: Goal[];
  importJobs: ImportJob[];
  cancelledImportJobIds: string[]; // recently deleted imports; guards late background results
  courses: Course[];
  courseSources: CourseSource[];
  courseItems: CourseItem[];
  courseImports: CourseImportJob[]; // background syllabus reads in progress / recently done
  pendingCalMatches: CalMatch[]; // calendar-sync look-alikes awaiting a merge decision (transient)
  dismissedMatchKeys: string[]; // pairKeys the user chose to keep separate (transient)
  // preferences
  tier: Tier;
  language: Lang;
  languageAuto: boolean; // when true, follow device locale + detected region
  themeMode: "light" | "dark" | "system";
  accent: Accent;
  mapsProvider: MapsProvider;
  soundEffectsEnabled: boolean;
  usage: Usage;
  comments: Comment[];
  links: EventLink[];
  history: ChangeSet[];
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
  widgetOrder: string[]; // enabled widget ids, in display order
  todayCards: string[]; // which cards show on the Today tab, in order (customized via Widgets tab)
  tourSeen: boolean; // first-run product-tour prompt has been shown/answered once
  seenFlows: Record<string, boolean>; // guided-tour flow ids the user has completed (for Guide badges)
  pendingImportDemo: boolean; // tour deferred the import walkthrough; run it when the import is ready
  bottomTabs: BottomDockTab[]; // user-customized main bottom dock tabs
  mapsSheetLocation: string | null; // transient (not persisted)
  retentionLaunchActionId: string | null; // transient notification/action deep link
  // actions
  completeOnboarding: (areas: Category[], goals: Partial<Goals>, persona?: Persona, profile?: UserProfile) => void;
  setUserProfile: (profile: Partial<UserProfile>) => void;
  setGoals: (g: Partial<Goals>) => void;
  addEvent: (e: Omit<SchedEvent, "id">) => string;
  addEvents: (es: Omit<SchedEvent, "id">[]) => void;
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
  updateCourseItem: (id: string, patch: Partial<CourseItem>) => void;
  deleteCourseItem: (id: string) => void;
  addCourseImport: (meta: { courseId: string; courseLabel: string }) => string;
  updateCourseImport: (id: string, patch: Partial<CourseImportJob>) => void;
  dismissCourseImport: (id: string) => void;
  addCalMatches: (matches: CalMatch[]) => void;
  resolveCalMatch: (id: string, keep: "mine" | "theirs" | "both") => void;
  dedupeContentEvents: () => void;
  markCourseItems: (ids: string[], status: CourseItemStatus) => void;
  linkCourseItemEvents: (itemId: string, eventIds: string[]) => void;
  syncCoursesFromSchedule: () => void; // auto-derive/link courses from school events

  updateEvent: (id: string, patch: Partial<SchedEvent>) => void;
  deleteEvent: (id: string, opts?: { localOnly?: boolean }) => void;
  deleteEventsByImportJob: (jobId: string, fallbackLabel?: string) => void;
  deleteEventsByImportLabel: (label: string) => void;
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
  /** Review/promo access grant — unlocks all features for a window, reverting on expiry.
   *  `kind` distinguishes the review code (which also confers admin powers) from referral/beta
   *  rewards (Pro features only, NEVER admin). Absent kind = review, preserving old behavior. */
  promo: { until: number; priorTier: Tier; kind?: "review" | "referral" | "beta" } | null;
  applyPromoGrant: (days: number, kind?: "review" | "referral" | "beta") => void;
  applyStoreEntitlement: (entitlement: StoreEntitlement) => void;
  syncStoreEntitlement: (opts?: { force?: boolean }) => Promise<Tier>;
  subscribe: (tier: "plus" | "pro", interval: BillingInterval) => void;
  changeInterval: (interval: BillingInterval) => void;
  cancelSubscription: (reason?: string) => void;
  reconcileBilling: () => void; // roll renewal dates / downgrade on expiry
  setNotifPrefs: (p: Partial<NotifPrefs>) => void;
  setCalendarSync: (p: Partial<CalendarSyncPrefs>) => void;
  setInvestmentProfile: (p: Partial<InvestmentProfile>) => void;
  dismissFeaturePrompt: (key: string) => void;
  markRetentionAction: (id: string) => void;
  dismissRetentionAction: (id: string) => void;
  touchRetentionDay: () => void;
  setRetentionLaunchAction: (id: string | null) => void;
  setWidgetOrder: (ids: string[]) => void;
  setTodayCards: (ids: string[]) => void;
  setTourSeen: (v: boolean) => void;
  markFlowSeen: (id: string) => void;
  setPendingImportDemo: (v: boolean) => void;
  setBottomTabs: (ids: BottomDockTab[]) => void;
  setLanguage: (l: Lang) => void;
  setLanguageAuto: (enabled: boolean) => void;
  syncLanguageFromDevice: (region?: string | null) => void;
  setThemeMode: (m: "light" | "dark" | "system") => void;
  setAccent: (a: Accent) => void;
  setMapsProvider: (m: MapsProvider) => void;
  setSoundEffectsEnabled: (enabled: boolean) => void;
  bumpUploads: (n?: number) => void;
  bumpAiAsks: () => void;
  freshUsage: () => Usage; // month-aware (returns zeroed usage if month rolled over)
  addComment: (text: string, author: "you" | "ai") => void;
  deleteComment: (id: string) => void;
  addLink: (dependentId: string, prerequisiteId: string, kind: LinkKind, by: "ai" | "user", reason?: string) => void;
  removeLink: (id: string) => void;
  openMaps: (location: string) => void;
  closeMaps: () => void;
  applyChanges: (changes: EventChange[], label: string) => ChangeSet;
  undoChangeSet: (id: string) => void;
  setSyllabus: (course: string, text: string) => void;
  addCheckIn: (date: string, answers: CheckInAnswers) => void;
  addChatMessages: (msgs: ChatMessage[]) => void;
  updateChatMessage: (id: string, patch: Partial<ChatMessage>) => void;
  clearChat: () => void;
  reset: () => void;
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
};
const DEFAULT_NOTIF_PREFS: NotifPrefs = { enabled: false, eventReminders: true, leadMinutes: 30, dailyCheckin: true, checkinHour: 20, morningSummary: false, summaryHour: 7, predayReminders: true, predayHour: 20 };
const DEFAULT_CALENDAR_SYNC: CalendarSyncPrefs = { enabled: false, auto: true, lastSync: null };
const DEFAULT_WIDGET_ORDER = ["health", "today", "next", "ring", "study", "ask"];
// Toggleable cards on the Today tab, in display order (structural bits like the header and the
// event list are always shown and not listed here). Customized from the Widgets tab.
export const ALL_TODAY_CARDS = ["ring", "upnext", "commute", "money", "weekhealth", "pay", "study", "tips", "goals", "review"] as const;
const DEFAULT_TODAY_CARDS = ["ring", "upnext", "commute", "tips", "goals"];
function sanitizeTodayCards(ids?: string[]): string[] {
  if (!Array.isArray(ids)) return DEFAULT_TODAY_CARDS; // absent → default; an empty array is respected
  return uniq(ids.filter((id) => (ALL_TODAY_CARDS as readonly string[]).includes(id)));
}
const VALID_TIERS = new Set<Tier>(["free", "plus", "pro"]);
let storeEntitlementSyncInFlight: Promise<Tier> | null = null;

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value : [];
}

export function normalizeRetention(r?: Partial<RetentionProgress> | null): RetentionProgress {
  const base = { ...DEFAULT_RETENTION, ...(r && typeof r === "object" ? r : {}) };
  return {
    completedActionIds: asArray<string>(base.completedActionIds).filter((x) => typeof x === "string"),
    dismissedActionIds: asArray<string>(base.dismissedActionIds).filter((x) => typeof x === "string"),
    streakDates: asArray<string>(base.streakDates).filter((x) => typeof x === "string"),
    ...(typeof base.lastActionAt === "number" ? { lastActionAt: base.lastActionAt } : {}),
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

const DEFAULT_BOTTOM_TABS: BottomDockTab[] = ["home", "calendar", "assistant"];
const VALID_BOTTOM_TABS = new Set<BottomDockTab>(["home", "calendar", "courses", "money", "assistant"]);

function sanitizeBottomTabs(ids?: BottomDockTab[] | string[]): BottomDockTab[] {
  const out = (ids || []).filter((id): id is BottomDockTab => VALID_BOTTOM_TABS.has(id as BottomDockTab));
  const uniqTabs = uniq(out);
  const required = DEFAULT_BOTTOM_TABS.filter((id) => !uniqTabs.includes(id));
  return [...uniqTabs, ...required].slice(0, 5);
}

const DEVICE_DIRTY_KEYS: (keyof SchedEvent)[] = ["title", "category", "date", "start", "end", "allDay", "reminder", "location", "notes", "cancelled", "priority", "tags", "color", "recurrence", "recurrenceEnd", "recurrenceStepDays", "exDates"];

function eventPatchMarksDeviceDirty(event: SchedEvent, patch: Partial<SchedEvent>): boolean {
  if (!(event.extId || Object.keys(event.deviceSyncIds || {}).length)) return false;
  if (patch.deviceDirty === false) return false;
  return DEVICE_DIRTY_KEYS.some((key) => Object.prototype.hasOwnProperty.call(patch, key));
}

function applyEventPatch(event: SchedEvent, patch: Partial<SchedEvent>): SchedEvent {
  const marksUserMutation = patch.deviceDirty !== false && DEVICE_DIRTY_KEYS.some((key) => Object.prototype.hasOwnProperty.call(patch, key));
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
  return { ...event, ...patch, deviceDirty, deviceLocalEditAt, deviceLocalRevision };
}

function entitlementPatch(tier: Tier, accent: Accent): Partial<State> {
  const patch: Partial<State> = {};
  if (!accentUnlocked(accent, tier)) patch.accent = "default";
  return patch;
}

function hasCalendarLink(e: SchedEvent): boolean {
  return !!e.extId || Object.keys(e.deviceSyncIds || {}).length > 0 || !!e.deviceDirty;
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

function pruneCalMatches(matches: CalMatch[], events: SchedEvent[]): CalMatch[] {
  if (!matches.length) return matches;
  const eventIds = new Set(events.map((event) => event.id));
  const seen = new Set<string>();
  return matches.filter((match) => {
    if (!eventIds.has(match.localId) || !eventIds.has(match.deviceEventId)) return false;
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
    events: repaired.events,
    links: rewireEventLinks(s.links, repaired, dropped),
  };
  return patch;
}

function tierStatePatch(tier: Tier, s: State): Partial<State> {
  return { ...entitlementPatch(tier, s.accent), ...lockedFeaturePatch(tier, s) };
}

function normalizeGoals(goals?: Partial<Goals>): Goals {
  return { ...DEFAULT_GOALS, ...(goals || {}) };
}

function normalizeAreas(areas?: Category[]): Category[] {
  const valid = new Set<Category>(["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"]);
  const cleaned = (areas || []).filter((a) => valid.has(a));
  return cleaned.length ? cleaned : ["personal"];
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

function rolled(u: Usage): Usage {
  return u.month === monthKey() ? u : { month: monthKey(), uploads: 0, aiAsks: 0 };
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
      expenses: [],
      debts: [],
      userGoals: [],
      importJobs: [],
      cancelledImportJobIds: [],
      courses: [],
      courseSources: [],
      courseItems: [],
      courseImports: [],
      pendingCalMatches: [],
      dismissedMatchKeys: [],
      tier: "free",
      promo: null,
      language: detectLang(),
      languageAuto: true,
      themeMode: "dark",
      accent: "default",
      mapsProvider: "auto",
      soundEffectsEnabled: true,
      usage: { month: monthKey(), uploads: 0, aiAsks: 0 },
      comments: [],
      links: [],
      history: [],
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
      widgetOrder: DEFAULT_WIDGET_ORDER,
      todayCards: DEFAULT_TODAY_CARDS,
      tourSeen: false,
      seenFlows: {},
      pendingImportDemo: false,
      bottomTabs: DEFAULT_BOTTOM_TABS,
      mapsSheetLocation: null,
      retentionLaunchActionId: null,

      completeOnboarding: (areas, goals, persona, profile) =>
        set((s) => ({
          onboarded: true,
          onboardedAt: s.onboardedAt || Date.now(),
          areas: normalizeAreas(areas),
          goals: normalizeGoals({ ...s.goals, ...goals }),
          ...(persona ? { persona } : {}),
          userProfile: normalizeUserProfile({ ...s.userProfile, ...(profile || {}) }),
          ...(s.languageAuto ? { language: detectLang(profile?.region || s.userProfile.region) } : {}),
        })),
      setUserProfile: (profile) =>
        set((s) => {
          const userProfile = normalizeUserProfile({ ...s.userProfile, ...profile });
          return {
            userProfile,
            ...(s.languageAuto ? { language: detectLang(userProfile.region) } : {}),
          };
        }),
      setGoals: (g) => set((s) => ({ goals: { ...s.goals, ...g } })),
      addEvent: (e) => {
        const id = uid();
        set((s) => ({ events: [...s.events, { ...sanitizeEventDraft(e), id }] }));
        return id;
      },
      addEvents: (es) =>
        set((s) => {
          const repaired = repairEventCollection([...s.events, ...es.map((e) => ({ ...sanitizeEventDraft(e), id: uid() }))]);
          return { events: repaired.events, links: rewireEventLinks(s.links, repaired) };
        }),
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
        set((s) => ({
          importJobs: s.importJobs.filter((j) => j.id !== id),
          cancelledImportJobIds: [id, ...s.cancelledImportJobIds.filter((x) => x !== id)].slice(0, MAX_IMPORT_JOBS * 4),
        })),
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
        set((s) => ({ courses: [{ ...course, id, createdAt: now, updatedAt: now }, ...s.courses] }));
        return id;
      },
      updateCourse: (id, patch) =>
        set((s) => ({ courses: s.courses.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: Date.now() } : c)) })),
      deleteCourse: (id) =>
        set((s) => ({
          courses: s.courses.filter((c) => c.id !== id),
          courseSources: s.courseSources.filter((src) => src.courseId !== id),
          courseItems: s.courseItems.filter((item) => item.courseId !== id),
          events: s.events.map((e) => (
            e.courseId === id
              ? {
                  ...e,
                  courseId: undefined,
                  courseItemId: undefined,
                  sourceId: undefined,
                  courseComponent: undefined,
                  courseSection: undefined,
                  courseAutoLinkSuppressed: true,
                }
              : e
          )),
        })),
      addCourseSource: (source) => {
        const id = uid();
        set((s) => ({ courseSources: [{ ...source, id, createdAt: Date.now() }, ...s.courseSources] }));
        return id;
      },
      updateCourseSource: (id, patch) =>
        set((s) => ({ courseSources: s.courseSources.map((src) => (src.id === id ? { ...src, ...patch } : src)) })),
      deleteCourseSource: (id) =>
        set((s) => ({
          courseSources: s.courseSources.filter((src) => src.id !== id),
          courseItems: s.courseItems.filter((item) => item.sourceId !== id),
          events: s.events.map((e) => (e.sourceId === id ? { ...e, sourceId: undefined, courseItemId: undefined } : e)),
        })),
      addCourseItems: (items) => {
        const ids = items.map(() => uid());
        const now = Date.now();
        set((s) => ({
          courseItems: [
            ...items.map((item, i) => ({ ...item, id: ids[i], createdAt: now })),
            ...s.courseItems,
          ],
        }));
        return ids;
      },
      updateCourseItem: (id, patch) =>
        set((s) => ({ courseItems: s.courseItems.map((item) => (item.id === id ? { ...item, ...patch } : item)) })),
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
      addCalMatches: (matches) =>
        set((s) => {
          const known = new Set(s.pendingCalMatches.map((m) => m.pairKey));
          const fresh = pruneCalMatches(matches, s.events).filter((m) => !known.has(m.pairKey) && !s.dismissedMatchKeys.includes(m.pairKey));
          const pendingCalMatches = pruneCalMatches([...s.pendingCalMatches, ...fresh], s.events);
          return pendingCalMatches.length !== s.pendingCalMatches.length || fresh.length ? { pendingCalMatches } : s;
        }),
      resolveCalMatch: (id, keep) =>
        set((s) => {
          const match = s.pendingCalMatches.find((m) => m.id === id);
          if (!match) return s;
          let events = s.events;
          if (keep === "mine") {
            // adopt the calendar link onto the user's event, drop the pulled duplicate,
            // and flag it dirty so the next push overwrites the calendar copy with theirs.
            events = events
              .filter((e) => e.id !== match.deviceEventId)
              .map((e) => {
                if (e.id !== match.localId) return e;
                if (e.recurrence && e.recurrence !== "none") {
                  const date = match.deviceKey.match(/:(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}$/)?.[1] || e.date;
                  return { ...e, deviceSyncIds: { ...(e.deviceSyncIds || {}), [date]: match.deviceKey }, origin: undefined, deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (e.deviceLocalRevision || 0) + 1 };
                }
                return { ...e, extId: match.deviceKey, origin: undefined, deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (e.deviceLocalRevision || 0) + 1 };
              });
          } else if (keep === "theirs") {
            // keep the calendar version, remove the user's near-duplicate.
            events = events.filter((e) => e.id !== match.localId);
          }
          return {
            events,
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches.filter((m) => m.id !== id), events),
            dismissedMatchKeys: [...new Set([...s.dismissedMatchKeys, match.pairKey])].slice(-200),
          };
        }),
      dedupeContentEvents: () =>
        set((s) => {
          const repaired = repairEventCollection(s.events);
          return repaired.changed ? { events: repaired.events, links: rewireEventLinks(s.links, repaired), pendingCalMatches: pruneCalMatches(s.pendingCalMatches, repaired.events) } : s;
        }),
      deleteCourseItem: (id) =>
        set((s) => ({
          courseItems: s.courseItems.filter((item) => item.id !== id),
          events: s.events.map((e) => (e.courseItemId === id ? { ...e, courseItemId: undefined } : e)),
        })),
      markCourseItems: (ids, status) =>
        set((s) => ({ courseItems: s.courseItems.map((item) => (ids.includes(item.id) ? { ...item, status } : item)) })),
      linkCourseItemEvents: (itemId, eventIds) =>
        set((s) => ({
          courseItems: s.courseItems.map((item) => (
            item.id === itemId
              ? { ...item, createdEventIds: [...new Set([...(item.createdEventIds || []), ...eventIds])] }
              : item
          )),
        })),
      syncCoursesFromSchedule: () =>
        set((s) => {
          const groups = deriveCourseGroups(s.events, s.courses);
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
        set((s) => ({
          events: s.events.map((e) => (e.id === id ? applyEventPatch(e, patch) : e)),
        })),
      deleteEvent: (id, opts) =>
        set((s) => {
          const events = s.events.flatMap((e) => {
            if (e.id !== id) return [e];
            return shouldTombstoneForDeviceDelete(s.events, e, opts) ? [deviceDeleteTombstone(e)] : [];
          });
          return {
            events,
            links: s.links.filter((l) => l.dependentId !== id && l.prerequisiteId !== id),
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events),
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
            links: s.links.filter((l) => !ids.has(l.dependentId) && !ids.has(l.prerequisiteId)),
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events),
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
            links: s.links.filter((l) => !ids.has(l.dependentId) && !ids.has(l.prerequisiteId)),
            pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events),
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
        set((s) => ({ userGoals: [{ ...g, id, createdAt: Date.now() }, ...s.userGoals] }));
        return id;
      },
      updateUserGoal: (id, patch) =>
        set((s) => ({ userGoals: s.userGoals.map((g) => (g.id === id ? { ...g, ...patch } : g)) })),
      deleteUserGoal: (id) => set((s) => ({ userGoals: s.userGoals.filter((g) => g.id !== id) })),
      contributeToGoal: (id, amount) =>
        set((s) => ({ userGoals: s.userGoals.map((g) => (g.id === id ? { ...g, savedAmount: Math.max(0, (g.savedAmount || 0) + amount) } : g)) })),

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
      applyStoreEntitlement: (entitlement) =>
        set((s) => {
          const now = Date.now();
          const promoActive = !!s.promo && now < s.promo.until;
          if (entitlement.tier === "free") {
            if (promoActive) {
              const subscription =
                s.subscription?.source === "debug" || s.subscription?.source === "promo" ? s.subscription : null;
              return { tier: "pro", subscription, ...tierStatePatch("pro", s) };
            }
            // A "free" reading that came from a missing/lagging customerInfo (the listener
            // fired on resume before RevenueCat finished syncing, or no entitlements object
            // was present at all) is NOT a signal that the user is free — it's noise. Never
            // touch state on a transient read; the real entitlement arrives a moment later
            // and expiry is owned by renewsAt in reconcileBilling. This is the core cause of
            // testers losing their plan after a few minutes/hours out of the app.
            if (entitlement.transientEmpty) return s;
            // An *explicit* free read (customerInfo present, no active entitlements) must
            // still NOT revoke an ACTIVE, unexpired subscription — that's the lingering
            // customerInfo-lag bug. A *cancelled* sub, by contrast, is intentionally cleared
            // by an explicit free read (the user let it lapse / a restore found nothing);
            // its in-period access is owned by reconcileBilling via renewsAt.
            const localActive =
              !!s.subscription &&
              s.subscription.status === "active" &&
              s.subscription.renewsAt > now;
            if (localActive) return s;
            return { tier: "free", subscription: null, ...tierStatePatch("free", s) };
          }
          const product = entitlement.productIdentifier?.toLowerCase() || "";
          const existingStoreSub = s.subscription?.source === "store" ? s.subscription : null;
          const interval: BillingInterval =
            product.includes("year") || product.includes("annual") ? "yearly" : existingStoreSub?.interval || s.subscription?.interval || "monthly";
          const startedAt = existingStoreSub?.tier === entitlement.tier ? existingStoreSub.startedAt : now;
          const fallbackRenewsAt = dayjs(startedAt).add(1, interval === "yearly" ? "year" : "month").valueOf();
          const renewsAt = entitlement.renewsAt && entitlement.renewsAt > now
            ? entitlement.renewsAt
            : existingStoreSub?.renewsAt && existingStoreSub.renewsAt > now ? existingStoreSub.renewsAt : fallbackRenewsAt;
          const effectiveTier = promoActive ? "pro" : entitlement.tier;
          const status = entitlement.willRenew === false ? "cancelled" : "active";
          return {
            tier: effectiveTier,
            subscription: { tier: entitlement.tier, interval, startedAt, renewsAt, status, source: "store", cancelledAt: status === "cancelled" ? existingStoreSub?.cancelledAt || now : undefined },
            ...tierStatePatch(effectiveTier, s),
          };
        }),
      syncStoreEntitlement: async (opts = {}) => {
        if (storeEntitlementSyncInFlight && !opts.force) return storeEntitlementSyncInFlight;
        const run = (async () => {
          try {
            const { billingMode, currentStoreEntitlement } = await import("./billing");
            if (billingMode() !== "revenuecat") {
              get().reconcileBilling();
              return get().tier;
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
        const renewsAt = dayjs(startedAt).add(7, "day").valueOf();
        set((s) => ({ tier, subscription: { tier, interval, startedAt, renewsAt, status: "active", source: "simulated" }, ...tierStatePatch(tier, s) }));
      },
      changeInterval: (interval) =>
        set((s) => {
          // Switching billing interval is a renewal-management action — it must only
          // apply to an ACTIVE subscription. Never let it flip a cancelled sub back to
          // active (that would re-arm auto-renewal with no new purchase).
          if (!s.subscription || s.subscription.status !== "active") return s;
          const trialEnd = dayjs(s.subscription.startedAt).add(7, "day").valueOf();
          const renewsAt = s.subscription.renewsAt <= trialEnd && s.subscription.renewsAt > Date.now()
            ? trialEnd
            : dayjs(s.subscription.startedAt).add(1, interval === "yearly" ? "year" : "month").valueOf();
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
      reconcileBilling: () =>
        set((s) => {
          const now = Date.now();
          // Expire a review/promo grant: fall back to the tier the user had before it,
          // unless a real subscription has since taken over.
          if (s.promo && now > s.promo.until) {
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
            let guard = 0;
            while (renewsAt <= now && guard++ < 60) renewsAt = dayjs(renewsAt).add(1, unit).valueOf();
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
        }),
      setNotifPrefs: (p) => set((s) => ({ notifPrefs: { ...s.notifPrefs, ...p } })),
      setCalendarSync: (p) => set((s) => ({ calendarSync: { ...s.calendarSync, ...p } })),
      setInvestmentProfile: (p) =>
        set((s) => ({ investmentProfile: normalizeInvestmentProfile({ ...s.investmentProfile, ...p, updatedAt: Date.now() }) })),
      dismissFeaturePrompt: (key) =>
        set((s) => ({ featurePrompts: { ...normalizeFeaturePrompts(s.featurePrompts), [key]: true } })),
      markRetentionAction: (id) =>
        set((s) => {
          const today = dayjs().format("YYYY-MM-DD");
          const retention = normalizeRetention(s.retention);
          return {
            retention: {
              ...retention,
              completedActionIds: uniq([id, ...retention.completedActionIds]).slice(0, 160),
              dismissedActionIds: retention.dismissedActionIds.filter((x) => x !== id),
              streakDates: uniq([today, ...retention.streakDates]).slice(0, 90),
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
      touchRetentionDay: () =>
        set((s) => {
          const today = dayjs().format("YYYY-MM-DD");
          const retention = normalizeRetention(s.retention);
          // Always refresh lastOpenedAt (drives the lapsed win-back); only touch the streak
          // once per day to avoid pointless persist + re-render cascades.
          if (retention.streakDates.includes(today)) return { lastOpenedAt: Date.now() };
          return {
            lastOpenedAt: Date.now(),
            retention: {
              ...retention,
              streakDates: uniq([today, ...retention.streakDates]).slice(0, 90),
              lastActionAt: Date.now(),
            },
          };
        }),
      setRetentionLaunchAction: (id) => set({ retentionLaunchActionId: id }),
      setWidgetOrder: (ids) => set({ widgetOrder: ids }),
      setTodayCards: (ids) => set({ todayCards: sanitizeTodayCards(ids) }),
      setTourSeen: (v) => set({ tourSeen: !!v }),
      markFlowSeen: (id) => set((s) => ({ seenFlows: { ...s.seenFlows, [id]: true } })),
      setPendingImportDemo: (v) => set({ pendingImportDemo: !!v }),
      setBottomTabs: (ids) => set({ bottomTabs: sanitizeBottomTabs(ids) }),
      setLanguage: (l) => set({ language: l, languageAuto: false }),
      setLanguageAuto: (enabled) =>
        set((s) => ({ languageAuto: !!enabled, ...(enabled ? { language: detectLang(s.userProfile.region) } : {}) })),
      syncLanguageFromDevice: (region) =>
        set((s) => (s.languageAuto ? { language: detectLang(region ?? s.userProfile.region) } : s)),
      setThemeMode: (m) => set({ themeMode: m }),
      setAccent: (a) => set({ accent: a }),
      setMapsProvider: (m) => set({ mapsProvider: m }),
      setSoundEffectsEnabled: (enabled) => set({ soundEffectsEnabled: !!enabled }),
      bumpUploads: (n = 1) => set((s) => { const u = rolled(s.usage); return { usage: { ...u, uploads: u.uploads + Math.max(1, n) } }; }),
      bumpAiAsks: () => set((s) => { const u = rolled(s.usage); return { usage: { ...u, aiAsks: u.aiAsks + 1 } }; }),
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

        for (const ch of changes) {
          if (ch.type === "add") touch(ch.event.date);
          else {
            const ev = events.find((e) => e.id === ch.id);
            if (ev) { touch(ev.date); before.push({ ...ev }); }
            if (ch.type === "edit" && ch.patch.date) touch(ch.patch.date);
          }
        }
        const beforeByDate: Record<string, SchedEvent[]> = {};
        for (const d of affected) beforeByDate[d] = events.filter((e) => e.date === d).map((e) => ({ ...e }));

        for (const ch of changes) {
          if (ch.type === "add") { const nid = uid(); events.push({ ...sanitizeEventDraft(ch.event), id: nid }); addedIds.push(nid); aiAddedIds.add(nid); }
          else if (ch.type === "edit") events = events.map((e) => (e.id === ch.id ? applyEventPatch(e, ch.patch) : e));
          else if (ch.type === "delete") {
            const target = events.find((e) => e.id === ch.id);
            events = events.flatMap((e) => {
              if (e.id !== ch.id) return [e];
              return target && shouldTombstoneForDeviceDelete(events, target) ? [deviceDeleteTombstone(e)] : [];
            });
          }
        }
        const repaired = repairEventCollection(events);
        events = repaired.events;
        const afterByDate: Record<string, SchedEvent[]> = {};
        for (const d of affected) afterByDate[d] = events.filter((e) => e.date === d).map((e) => ({ ...e }));

        const cs: ChangeSet = { id: uid(), ts: Date.now(), label, affectedDates: [...affected].sort(), beforeByDate, afterByDate, before, addedIds };
        set({ events, links: rewireEventLinks(state.links, repaired), pendingCalMatches: pruneCalMatches(state.pendingCalMatches, events), history: [cs, ...state.history].slice(0, 20) });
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
              events[i] = linked ? { ...snap, deviceDirty: true, deviceLocalEditAt: Date.now(), deviceLocalRevision: (events[i].deviceLocalRevision || snap.deviceLocalRevision || 0) + 1 } : { ...snap };
            } else {
              events.push({ ...snap });
            }
          }
          return { events, pendingCalMatches: pruneCalMatches(s.pendingCalMatches, events), history: s.history.map((c) => (c.id === id ? { ...c, undone: true } : c)) };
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
          onboarded: false,
          onboardedAt: null,
          areas: ["school", "work"],
          persona: "general",
          userProfile: {},
          goals: DEFAULT_GOALS,
          events: [],
          expenses: [],
          debts: [],
          userGoals: [],
          importJobs: [],
          cancelledImportJobIds: [],
          courses: [],
          courseSources: [],
          courseItems: [],
          courseImports: [],
          pendingCalMatches: [],
          dismissedMatchKeys: [],
          tier: "free",
          promo: null,
          accent: "default",
          themeMode: "dark",
          mapsProvider: "auto",
          soundEffectsEnabled: true,
          usage: { month: monthKey(), uploads: 0, aiAsks: 0 },
          comments: [],
          links: [],
          history: [],
          syllabi: {},
          checkIns: [],
          chatMessages: [],
          subscription: null,
          notifPrefs: DEFAULT_NOTIF_PREFS,
          calendarSync: DEFAULT_CALENDAR_SYNC,
          investmentProfile: DEFAULT_INVESTMENT_PROFILE,
          featurePrompts: {},
          retention: DEFAULT_RETENTION,
          widgetOrder: DEFAULT_WIDGET_ORDER,
          todayCards: DEFAULT_TODAY_CARDS,
          tourSeen: false,
          seenFlows: {},
          pendingImportDemo: false,
          mapsSheetLocation: null,
          retentionLaunchActionId: null,
          bottomTabs: DEFAULT_BOTTOM_TABS,
        }),
    }),
    {
      name: "smartschedule-v1",
      // never persist transient UI state
      partialize: (s) => {
        // courseImports is in-flight progress, not data — never persist it, so a
        // "reading" job whose promise died on app-close doesn't restore as stuck.
        // dismissedMatchKeys IS persisted (below) — once a user merges two events or
        // chooses to keep them separate, that decision must survive an app restart, or
        // the same pair gets re-flagged as a duplicate to fix again on the next launch.
        const { mapsSheetLocation, retentionLaunchActionId, courseImports, pendingCalMatches, ...rest } = s;
        // only persist settled assistant turns (drop in-flight/empty bubbles, cap length)
        const chatMessages = rest.chatMessages
          .filter((m) => !m.pending && m.text.trim())
          .slice(-MAX_CHAT_MESSAGES);
        return { ...rest, chatMessages } as State;
      },
      // sanitize on load too, so a stream interrupted by app-close never restores a stuck bubble
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<State>;
        const chatMessages = (p.chatMessages ?? []).filter((m) => !m.pending && m.text.trim());
        const widgetOrder = p.widgetOrder
          ? (p.widgetOrder.includes("health") ? p.widgetOrder : ["health", ...p.widgetOrder])
          : current.widgetOrder;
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
          // resolved-duplicate decisions persist; pendingCalMatches stays transient (re-derived each sync)
          dismissedMatchKeys: asArray<string>(p.dismissedMatchKeys ?? current.dismissedMatchKeys).slice(-200),
          pendingCalMatches: [],
          checkIns: asArray(p.checkIns ?? current.checkIns),
          importJobs: asArray(p.importJobs ?? current.importJobs),
          cancelledImportJobIds: asArray<string>(p.cancelledImportJobIds ?? current.cancelledImportJobIds).slice(0, MAX_IMPORT_JOBS * 4),
          comments: asArray(p.comments ?? current.comments),
          expenses: asArray<Expense>(p.expenses ?? current.expenses).map(sanitizeExpense),
          debts: asArray<Debt>(p.debts ?? current.debts).map(sanitizeDebt),
          userGoals: asArray(p.userGoals ?? current.userGoals),
          links,
          history: asArray(p.history ?? current.history),
          courses: asArray(p.courses ?? current.courses),
          courseSources: asArray(p.courseSources ?? current.courseSources),
          courseItems: asArray(p.courseItems ?? current.courseItems),
          tier,
          languageAuto: typeof p.languageAuto === "boolean" ? p.languageAuto : current.languageAuto,
          userProfile: normalizeUserProfile(preferLiveOnboarding ? current.userProfile : p.userProfile ?? current.userProfile),
          featurePrompts: normalizeFeaturePrompts(p.featurePrompts ?? current.featurePrompts),
          investmentProfile: normalizeInvestmentProfile({ ...DEFAULT_INVESTMENT_PROFILE, ...current.investmentProfile, ...(p.investmentProfile || {}) }),
          soundEffectsEnabled: typeof p.soundEffectsEnabled === "boolean" ? p.soundEffectsEnabled : current.soundEffectsEnabled,
          widgetOrder,
          todayCards: sanitizeTodayCards(p.todayCards),
          tourSeen: !!p.tourSeen,
          seenFlows: p.seenFlows && typeof p.seenFlows === "object" ? (p.seenFlows as Record<string, boolean>) : {},
          pendingImportDemo: !!p.pendingImportDemo,
          bottomTabs: sanitizeBottomTabs(p.bottomTabs as BottomDockTab[] | undefined),
          calendarSync,
          retentionLaunchActionId: null,
          retention: normalizeRetention(p.retention),
          chatMessages,
        };
      },
    }
  )
);
