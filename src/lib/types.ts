export type Category =
  | "school"
  | "work"
  | "fitness"
  | "personal"
  | "health"
  | "social"
  | "family"
  | "project"
  | "other";

export type Recurrence = "none" | "daily" | "weekly" | "biweekly" | "monthly" | "yearly";

export type CommuteMethod = "walk" | "bike" | "transit" | "car" | "uber" | "lyft";

// User-set significance of an event. Feeds the reminder "forgettability" score and is
// carried out to the device calendar (as a notes marker, since neither EventKit nor
// Android CalendarContract expose a real event-priority field).
export type EventPriority = "urgent" | "important" | "normal";

// A few first-class tag presets shown as quick chips; users can also add free-form tags.
export const TAG_PRESETS = ["work", "project", "study", "personal", "health", "errand"] as const;
export type BottomDockTab = "home" | "calendar" | "courses" | "money" | "people" | "assistant";

export interface EventTask {
  id: string;
  text: string;
  done: boolean;
}

/** A suggested reconciliation between an event the user already had in Fasti and a
 *  similar one pulled from a synced calendar — surfaced so the user can merge, replace
 *  or keep both instead of living with a near-duplicate. */
export interface CalMatch {
  id: string;
  pairKey: string;       // stable "localId|deviceEventId" so we don't re-prompt
  localId: string;       // the user's own Fasti event
  deviceEventId: string; // the event Fasti created from the calendar pull
  deviceKey: string;     // that device event's sync key (extId)
  title: string;
  mineDetail: string;    // e.g. "Today · 2:00 PM"
  theirsDetail: string;  // e.g. "Today · 3:00 PM · from Calendar"
}

export interface SchedEvent {
  id: string;
  title: string;
  category: Category;
  date: string; // YYYY-MM-DD
  start: string; // HH:mm
  end: string; // HH:mm
  location?: string;
  notes?: string;
  color?: string; // optional per-event accent color, independent from category
  // ── Item kind. A normal event spans start→end and competes for time (overlap, load).
  // An all-day event belongs to the whole day and must NOT be treated as a midnight–
  // 23:59 block (so it never reads as "overlapping" everything). A reminder is a
  // point-in-time nudge with no duration. Both are surfaced in the all-day/reminder
  // bar at the top of Today and the calendar, the way Apple/Google calendars do it.
  allDay?: boolean;
  reminder?: boolean; // a to-do/reminder rather than a scheduled block
  origin?: "device"; // pulled from a synced OS calendar (vs created in Fasti). absent = user's own
  done?: boolean; // completion state for check-ins / task-style events
  // Per-occurrence "done" flags for a recurring series, keyed by YYYY-MM-DD. Marking
  // a single day done writes to this set rather than the series-wide `done` field, so
  // every other occurrence stays open.
  doneDates?: string[];
  // Per-occurrence "not done" exceptions when the whole recurring series is marked done.
  undoneDates?: string[];
  tasks?: EventTask[]; // small checklist inside the event
  image?: string; // optional user-attached photo (downscaled data URL)
  importJobId?: string; // import job that created this event; label fallback exists for older data
  importLabel?: string; // label for events created from the same import
  importCategory?: Category; // user-selected category for the import batch
  courseId?: string; // linked course hub record
  courseItemId?: string; // syllabus/deadline/source item that created it
  sourceId?: string; // uploaded or pasted course source that created it
  courseAutoLinkSuppressed?: boolean; // user explicitly unlinked this event from Course Hub; do not auto-link it again
  courseComponent?: CourseComponent; // role of this meeting within its course (lecture/lab/tutorial…)
  courseSection?: string; // section identifier parsed from the title (e.g. "L01", "A")
  seriesKey?: string; // stable imported meeting identity: A lecture vs B lab under one course/import umbrella
  recurrence?: Recurrence;
  recurrenceEnd?: string; // optional YYYY-MM-DD end date for finite series, e.g. a semester
  // Explicit days between occurrences. Overrides the default step derived from
  // `recurrence` — used by A/B(/C) alternating imports so each variation can skip
  // the other schedules' weeks (e.g. 2 schedules × 1-week rotation → 14-day step).
  recurrenceStepDays?: number;
  confidence?: number;
  payRate?: number; // overrides job wage for work events if set
  workProfileId?: string; // optional job profile used for pay forecasting
  commission?: number; // extra commission earned for this work event
  actualPayReceived?: number; // actual net amount received for this shift/pay item
  reminderLeadMinutes?: number | null; // per-event reminder override; null disables
  priority?: EventPriority; // user-set urgency/importance; absent = normal
  tags?: string[]; // free-form labels (work, project…); carried to the device calendar
  commuteMethod?: CommuteMethod; // preferred way to get here
  cancelled?: boolean; // dropped shift / skipped — excluded from pay & load
  exDates?: string[]; // recurring: dates that have been detached/overridden
  extId?: string; // device-calendar sync key (set when pulled from or pushed to the OS calendar)
  deviceSyncIds?: Record<string, string>; // recurring sync keys by occurrence date (YYYY-MM-DD)
  deviceDirty?: boolean; // edited in Fasti after linking to the OS calendar; push this change back out
  deviceDeletePending?: boolean; // hidden tombstone: delete linked native calendar item, then remove locally
  deviceLocalEditAt?: number; // epoch ms of the latest unsynced Fasti edit/delete
  deviceLocalRevision?: number; // monotonic local mutation token used for compare-and-set sync acknowledgements
  deviceRemoteModifiedAt?: number; // latest OS-calendar modification timestamp observed/confirmed
  deviceSyncBaseline?: string; // normalized content last confirmed equal on both sides
  /** Links the participant-owned copies of one shared plan. */
  sharedPlanId?: string;
  /** Owner-private idempotency marker for an accepted create proposal. */
  sourceProposalId?: string;
}

export interface CalendarSyncPrefs {
  enabled: boolean;
  auto: boolean; // sync automatically on open / foreground
  lastSync: number | null; // epoch ms
  // ── Discovery nudge cadence (surfacing the feature to people who never found Settings) ──
  nudgeLastAt?: number | null; // epoch ms the "turn on sync?" prompt was last shown
  nudgeCount?: number; // times the prompt has been shown (capped so it never nags)
  nudgeOptOut?: boolean; // user chose "don't show again" — silence the prompt for good
}

export interface Goals {
  sleepTarget: number; // hours
  maxWorkHours: number;
  studyTarget: number; // hours/week
  wage: number; // $/hr
  commuteBuffer: number; // minutes
  commuteMethod?: CommuteMethod; // default preferred method
}

export interface UserProfile {
  name?: string; // optional first name, used to personalize the greeting
  birthday?: string; // YYYY-MM-DD, optional; used only for celebratory launch copy
  region?: string; // country/region code such as US or CA for local holiday copy
}

export type PayRegion = "auto" | "quebec" | "canada" | "us" | "other";

export type PayFrequency = "weekly" | "biweekly" | "semimonthly" | "monthly";

/** When the user actually gets paid, so pay for worked shifts lands on real paydays. */
export interface PaySchedule {
  enabled: boolean;
  frequency: PayFrequency;
  anchorDate: string; // YYYY-MM-DD — a known recent payday (drives weekly/biweekly cadence)
  semiDays: [number, number]; // semimonthly paydays, e.g. [15, 31] (31 = last day of month)
  monthlyDay: number; // monthly payday day-of-month (31 = last day)
  lagDays: number; // pay arrives this many days after the work period ends (0 = same day)
}

export interface WorkProfile {
  id: string;
  name: string;
  color: string;
  wage?: number;
  sourceLabels?: string[]; // imported schedule labels that belong to this job
  active?: boolean;
}

export interface InvestmentProfile {
  currentWealth: number;
  payRegion?: PayRegion;
  customPayCutPct?: number; // optional override for expected gross-to-net cut
  payImportLabels?: string[]; // import labels that should count as paid work schedules
  workProfiles?: WorkProfile[]; // multiple jobs / work schedules
  paySchedule?: PaySchedule; // payday cadence for real per-paycheck forecasting
  monthlyBudget?: number; // optional overall discretionary spending budget per month
  investPayPct: number; // percent of hourly pay invested
  investCommissionPct: number; // percent of commission invested
  annualReturnPct: number;
  years: number;
  updatedAt?: number;
}

export type DebtKind = "credit_card" | "line_of_credit" | "loan" | "friend" | "other";

/** A debt the user owes — credit card, line of credit, a loan, money to a friend, etc. */
export interface Debt {
  id: string;
  kind: DebtKind;
  name: string; // "Visa", "RBC line of credit", "Mom"
  balance: number; // current amount owed
  apr?: number; // annual interest %
  minPayment?: number; // minimum monthly payment
  monthlyBudget?: number; // amount the user plans to put toward it each month
  dueDay?: number; // day of month it's due
  createdAt: number;
  updatedAt: number;
}

// Who the user is — steers onboarding copy, app emphasis, and AI tone/suggestions.
export type Persona = "student" | "studentJob" | "professional" | "freelancer" | "parent" | "general";

export type ExpenseCategory = "food" | "groceries" | "coffee" | "transport" | "housing" | "bills" | "subscription" | "shopping" | "entertainment" | "health" | "school" | "fun" | "other";
// Income isn't only commission — let users say what kind of extra income it is.
export type IncomeCategory = "wage" | "tips" | "bonus" | "commission" | "refund" | "sale" | "gift" | "other";

export interface Expense {
  id: string;
  title: string;
  amount: number;
  category: ExpenseCategory | IncomeCategory;
  date: string; // YYYY-MM-DD
  notes?: string;
  recurring?: "none" | "weekly" | "biweekly" | "monthly" | "daily"; // daily covers coffee/lunch-type habits; biweekly covers paychecks
  flow?: "income" | "expense"; // one-off income (+) or expense (−); default "expense"
  essential?: boolean; // committed/needed (rent, transit) vs discretionary (coffee, fun)
}

export interface LifeArea {
  key: Category;
  label: string;
  emoji: string;
}

export type GoalKind = "money" | "event";

export type CoursePriority = "low" | "normal" | "high";
export type CourseSourceType = "syllabus" | "rubric" | "schedule" | "readingList" | "manual";
export type CourseItemType =
  | "deadline"
  | "exam"
  | "quiz"
  | "lecture"
  | "lab"
  | "officeHours"
  | "reading"
  | "topic"
  | "grading";
export type CourseItemStatus = "needsReview" | "approved" | "dismissed";

/** Role a recurring class meeting plays within a course. lab/tutorial/etc. are
 * subsets of the same course, never separate courses. */
export type CourseComponent =
  | "lecture"
  | "lab"
  | "tutorial"
  | "seminar"
  | "conference"
  | "workshop"
  | "exam"
  | "other";

export interface Course {
  id: string;
  code: string;
  name: string;
  term: string;
  color: string;
  priority: CoursePriority;
  weeklyStudyHours: number;
  instructor?: string;
  location?: string;
  autoCreated?: boolean; // derived from an imported schedule (vs. hand-created)
  createdAt: number;
  updatedAt: number;
}

export interface CourseSource {
  id: string;
  courseId: string;
  type: CourseSourceType;
  title: string;
  fileName?: string;
  rawText?: string;
  createdAt: number;
  updatedAt?: number;
}

export interface CourseItem {
  id: string;
  courseId: string;
  sourceId?: string;
  type: CourseItemType;
  title: string;
  date?: string;
  start?: string;
  end?: string;
  recurrence?: Recurrence;
  weight?: string; // grade weight if known, e.g. "20%"
  notes?: string;
  confidence: number;
  status: CourseItemStatus;
  createdEventIds?: string[];
  createdAt: number;
  updatedAt?: number;
}

export interface Goal {
  id: string;
  kind: GoalKind;
  title: string;
  emoji: string;
  createdAt: number;
  updatedAt?: number;
  // money goals
  targetAmount?: number;
  savedAmount?: number;
  deadline?: string; // YYYY-MM-DD
  destination?: string; // e.g. "Cuba" — powers trip suggestions
  // event / journey goals
  startDate?: string; // YYYY-MM-DD — measure progress since this date
  cadence?: "daily" | "weekly"; // optional habit cadence
}

export type MoneyPeriod = "weekly" | "biweekly" | "semimonthly" | "monthly";

export interface ExtractedEvent extends Omit<SchedEvent, "id"> {
  _selected?: boolean;
}

// ── Person-to-person chat (sharing feature) — distinct from the planner's
// own ChatMessage below, which is a single-user assistant transcript.
export type SocialChatMessageType = "text" | "system" | "proposal" | "planner";
export interface SocialChatMessage {
  id: string;
  chatId: string;
  senderUid: string;
  type: SocialChatMessageType;
  text: string;
  ts: string;
  replyToId?: string;
  replyPreview?: { senderUid: string; text: string };
  reactions?: Record<string, string>;
  editedAt?: string;
  deletedAt?: string;
  card?: Record<string, unknown>;
}
export interface SocialChatThread {
  chatId: string;
  kind: "dm" | "group";
  memberUids: string[];
  groupId?: string;
  groupName?: string;
  groupPhotoRef?: string;
  lastMessageAt?: string;
  lastMessagePreview?: string;
  profiles: SocialProfile[];
  unread: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  pending?: boolean;
  changeSetId?: string; // preview of changes applied by this message
  appChangeSetId?: string; // preview of non-calendar app changes applied by this message
  upsell?: "plus" | "pro"; // show an upgrade card for this tier
  upsellAbility?: string; // i18n key of the specific ability the user asked for
  // v3 structured reply (clarify / confirm / notice / suggestions) rendered generically.
  plannerReply?: PlannerReply;
  // For a confirm-gated turn: the changes to apply only after the user taps Apply.
  pendingConfirm?: { changes: EventChange[]; appChanges: PlannerAppChange[]; label: string };
  // Attachment contents are deliberately never persisted with the conversation.
  // This small descriptor lets a restored chat explain what a prior request referred to.
  attachments?: Array<{ name: string; kind: "image" | "pdf" | "text"; size: number }>;
}

export interface AssistantAction {
  type: "add" | "edit" | "delete" | "suggest";
  event?: ExtractedEvent;
  reason?: string;
}

export interface DiagnosisInsight {
  icon: "alert" | "sleep" | "study" | "pay" | "commute" | "weather" | "ok";
  text: string;
  severity: "low" | "medium" | "high";
}

export interface Diagnosis {
  headline: string;
  summary: string;
  insights: DiagnosisInsight[];
}

export interface Recommendation {
  icon: "study" | "pay" | "sleep" | "commute" | "balance" | "focus" | "prep" | "weather";
  title: string;
  body: string;
}

export type LinkKind = "requires" | "related";

/**
 * A dependency between two events.
 * For "requires": `dependentId` needs `prerequisiteId` done first
 * (e.g. flight=dependent requires passport=prerequisite).
 * For "related": the two are simply connected (order-agnostic).
 */
export interface EventLink {
  id: string;
  dependentId: string;
  prerequisiteId: string;
  kind: LinkKind;
  reason?: string;
  by: "ai" | "user";
}

export interface LinkSuggestion {
  dependentId: string;
  prerequisiteId: string;
  kind: LinkKind;
  reason: string;
  confidence: number; // 0-1
  by: "ai" | "heuristic";
}

// ── Batched, undoable changes (powers chat previews, game plans, check-ins)
export type EventChange =
  | { type: "add"; event: Omit<SchedEvent, "id"> }
  | { type: "edit"; id: string; patch: Partial<SchedEvent> }
  | { type: "delete"; id: string };

export interface ChangeSet {
  id: string;
  ts: number;
  label: string;
  affectedDates: string[];
  beforeByDate: Record<string, SchedEvent[]>; // immutable snapshot for preview
  afterByDate: Record<string, SchedEvent[]>;
  before: SchedEvent[]; // snapshots of edited/deleted (for undo)
  addedIds: string[];
  undone?: boolean;
}

export type PlannerAppDomain =
  | "expense"
  | "debt"
  | "goal"
  | "course"
  | "courseItem"
  | "courseSource"
  | "workProfile"
  | "investmentProfile"
  | "settings";

// Legacy ops (unchanged behavior) + v3 generic ops. The generic ops let the
// server mutate any registered slice/field without a client rebuild.
export type PlannerAppOperation =
  | "add" | "edit" | "delete" | "set" | "contribute"
  | "merge" | "append" | "remove" | "toggle" | "increment" | "setPath";

export interface PlannerAppChange {
  domain: PlannerAppDomain;
  op: PlannerAppOperation;
  id?: string;
  data?: Record<string, unknown>;
  patch?: Record<string, unknown>;
  reason?: string;
}

// ── v3 apply-result feedback (client → server) ─────────────────────────────
// So the planner sees what actually applied vs failed last turn and can fix
// itself without a developer. Machine code + human message on every failure.
export type PlannerFailureCode =
  | "UNKNOWN_DOMAIN" | "UNKNOWN_OP" | "TARGET_NOT_FOUND"
  | "MISSING_REQUIRED" | "VALIDATION_REJECTED" | "FORBIDDEN" | "NO_EFFECT"
  // A change that threw while applying — isolated so it can't crash the batch.
  | "INTERNAL_ERROR" | "TOO_MANY";

export interface PlannerStructuredFailure {
  domain: string;
  op: string;
  id?: string;
  code: PlannerFailureCode;
  message: string;
}

export interface PlannerLastApplyResult {
  turnId?: string;
  calendar?: {
    appliedIds: string[];
    editedIds: string[];
    repaired?: boolean;
    workdayExpanded?: boolean;
    blockedUnsafeDelete?: boolean;
  };
  app?: {
    appliedIds: Array<{ domain: string; id?: string }>;
    appliedSummaries: string[];
    failedOps: PlannerStructuredFailure[];
  };
  undoneChangeSetIds?: string[];
}

// ── v3 structured reply (server → client) ──────────────────────────────────
// A generic conversational envelope the client renders without knowing the
// specifics, so new dialog patterns (clarify / confirm / suggestions) ship
// server-only. All fields optional; absent → plain `reply` text as today.
export type PlannerReplyKind = "answer" | "clarify" | "confirm" | "notice" | "suggestions";

export interface PlannerReplyOption { id: string; label: string; }
export interface PlannerReplyStep { label: string; }
export interface PlannerReplyChip { label: string; sendPromptText: string; }

export interface PlannerReply {
  // Known kinds get bespoke rendering; any other string renders generically and
  // is preserved so a future dialog pattern ships server-only.
  kind: PlannerReplyKind | (string & {});
  // Generic apply-gate: when true the client withholds changes/appChanges until
  // the user confirms — regardless of `kind`. This is what future gating kinds use.
  holdChanges?: boolean;
  title?: string;
  body?: string;
  question?: string;
  options?: PlannerReplyOption[];
  plan?: { steps: PlannerReplyStep[] };
  chips?: PlannerReplyChip[];
  pendingActionToken?: string;
}

export interface AppChangeSnapshot {
  domain: PlannerAppDomain;
  id?: string;
  value?: unknown;
}

export interface AppChangeSet {
  id: string;
  ts: number;
  label: string;
  summaries: string[];
  before: AppChangeSnapshot[];
  added: AppChangeSnapshot[];
  /** Immutable post-apply snapshots used by the universal Before/After preview. */
  after?: AppChangeSnapshot[];
  undone?: boolean;
}

export interface CheckInAnswers {
  manageable: "good" | "tight" | "rough" | null;
  commuteIssue: boolean;
  doneIds: string[];
  missedIds: string[];
  rescheduleMissedTo?: string;
  text?: string;
}

export interface CheckIn {
  date: string; // YYYY-MM-DD the check-in is about
  ts: number;
  answers: CheckInAnswers;
}

export type BillingInterval = "monthly" | "yearly";

export interface Subscription {
  tier: "plus" | "pro";
  interval: BillingInterval;
  startedAt: number; // epoch ms
  renewsAt: number; // epoch ms — next charge / period end
  status: "active" | "cancelled"; // cancelled = active until renewsAt, then downgrades
  source?: "store" | "account" | "simulated" | "debug" | "promo";
  pendingStoreUpgrade?: {
    fromTier: "free" | "plus" | "pro";
    targetTier: "plus" | "pro";
    productIdentifier?: string | null;
    createdAt: number;
    until?: number | null;
  };
  cancelledAt?: number;
  cancelReason?: string;
}

export interface NotifPrefs {
  enabled: boolean;
  eventReminders: boolean;
  leadMinutes: number; // remind this many minutes before an event
  importReminderOverrides?: Record<string, number | null>; // import label → minutes, null = off
  dailyCheckin: boolean;
  checkinHour: number; // 0-23
  morningSummary: boolean;
  summaryHour: number; // 0-23
  // Night-before nudge for events the app judges easy to forget (see lib/reminderScore).
  // Optional so existing persisted prefs default to enabled at 8pm.
  predayReminders?: boolean;
  predayHour?: number; // 0-23, when the night-before nudge fires (default 20)
  /** Optional so existing persisted prefs default to on (matches historical behavior). */
  chatNotifications?: boolean;
}

export interface SocialProfile {
  uid: string;
  displayName: string;
  handle?: string;
  photoRef?: string;
  createdAt?: string;
  updatedAt?: string;
  /** When true, verified sign-in email is registered in the private hash index for friend lookup. */
  discoverableByEmail?: boolean;
  /** When false, handle search returns not-found even if a handle is set. Defaults to true when handle exists. */
  discoverableByHandle?: boolean;
}

export interface SocialConnection {
  pairId: string;
  otherUid: string;
  status: "pending_in" | "pending_out" | "accepted";
  profile: SocialProfile;
}

export interface SharePermissions {
  edit: boolean;
  del: boolean;
}

export interface ShareAudience {
  type: "user" | "group";
  uids: string[];
  groupId?: string;
}

export interface ShareGrantSummary {
  shareId: string;
  ownerUid: string;
  audience: ShareAudience;
  filter: unknown;
  permissions: SharePermissions;
  autoSync: boolean;
  status: "active" | "revoked";
  rev: number;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
  revokedAt?: string;
  ownerProfile?: SocialProfile;
  recipientProfiles?: SocialProfile[];
  /** Human-readable audience label for group shares. */
  groupName?: string;
  offerStatus?: "pending" | "accepted" | "declined";
}

/** Safe, read-only fields shown before a recipient accepts a calendar share.
 * Private event details such as notes, tasks, attachments, and locations never
 * cross this boundary. */
export interface ShareOfferPreviewEvent {
  id: string;
  title: string;
  category?: string;
  color?: string;
  date: string;
  start: string;
  end: string;
  allDay: boolean;
  reminder: boolean;
  cancelled?: boolean;
}

export interface ShareOfferPreview {
  shareId: string;
  ownerUid: string;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
  autoSync: boolean;
  permissions: SharePermissions;
  events: ShareOfferPreviewEvent[];
  truncated: boolean;
}

export interface SharedSchedEvent extends SchedEvent {
  shareId: string;
  shareOwnerUid: string;
  shareOwnerName: string;
  shareOwnerHandle?: string;
  /** Present for a group audience so calendars can identify the shared source. */
  shareGroupName?: string;
  shareRev?: number;
  sharePermissions?: SharePermissions;
  /** Privacy metadata derived from the owner's share scope. */
  shareCapabilities?: {
    tasks?: boolean;
  };
}

export interface ShareViewState {
  hiddenShareIds: string[];
  hiddenEventIds: string[];
}

export interface SharingConfig {
  ok: true;
  sharing: {
    enabled: boolean;
    chat: boolean;
    groups: boolean;
    proposals: boolean;
    plannerChat: boolean;
    icsFeed: boolean;
  };
  limits: {
    maxRecipientsPerShare: number;
    maxEventsPerShare: number;
    maxActiveSharesFree: number;
  };
}
