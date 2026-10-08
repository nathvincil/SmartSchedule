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

export type LmsProvider = "canvas" | "brightspace" | "blackboard" | "moodle" | "studium";
export type LmsConnectionStatus = "connected" | "needs_setup" | "error";

/** Account metadata for a school-platform connection. Access tokens never live here. */
export interface LmsConnection {
  id: string;
  provider: LmsProvider;
  baseUrl: string;
  label: string;
  status: LmsConnectionStatus;
  createdAt: number;
  updatedAt: number;
  lastSyncedAt?: number;
  lastError?: string;
  importedCourseIds: string[];
}

// User-set significance of an event. Feeds the reminder "forgettability" score and is
// carried out to the device calendar (as a notes marker, since neither EventKit nor
// Android CalendarContract expose a real event-priority field).
export type EventPriority = "urgent" | "important" | "normal";

export type EventAppearancePattern =
  | "solid"
  | "stripes"
  | "dots"
  | "waves"
  | "confetti"
  | "stars"
  | "leaves"
  | "grid"
  | "diamonds"
  | "spring"
  | "summer"
  | "autumn"
  | "winter"
  | "sunny"
  | "cloudy"
  | "rain"
  | "snow";

export type EventAppearanceAngle = 0 | 30 | 45 | 60 | 90 | 135;
export type EventAppearanceScale = "small" | "medium" | "large";

/** Presentation-only styling. Native calendar sync intentionally carries only `color`. */
export interface EventAppearance {
  pattern?: EventAppearancePattern;
  angle?: EventAppearanceAngle;
  patternColor?: string;
  scale?: EventAppearanceScale;
}

// A few first-class tag presets shown as quick chips; users can also add free-form tags.
export const TAG_PRESETS = ["work", "project", "study", "personal", "health", "errand"] as const;
export type BottomDockTab = "home" | "calendar" | "courses" | "people" | "assistant";

export type TaskType = "todo" | "reading" | "essay" | "project" | "revision";

export interface EventTask {
  id: string;
  text: string;
  done: boolean;
  type?: TaskType;
  /** Explicit opt-in for percentage tracking. Ordinary tasks remain checkbox-only. */
  trackProgress?: boolean;
  progress?: number;
  /** Relative importance when this task is a subtask of another task. */
  weight?: number;
  subtasks?: EventTask[];
}

/** A named school timetable cycle. `anchorDate` is always `dayLabels[0]`. */
export interface RotationCycle {
  id: string;
  name: string;
  dayLabels: string[];
  anchorDate: string;
  skipWeekends: boolean;
  skipDates?: string[];
}

/** A global date range during which recurring schedule occurrences are suppressed. */
export interface Break {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
}

export type PomodoroPhase = "work" | "shortBreak" | "longBreak";

export interface PomodoroSettings {
  workMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  /** Exact durations used by the timer. The minute fields remain for backwards compatibility with older snapshots. */
  workSeconds?: number;
  shortBreakSeconds?: number;
  longBreakSeconds?: number;
  cyclesBeforeLongBreak: number;
}

export interface PomodoroTimerState {
  status: "idle" | "running" | "paused";
  phase: PomodoroPhase;
  completedWorkCycles: number;
  startedAt?: number;
  durationMs: number;
  phaseDurationMs: number;
  pausedRemainingMs?: number;
  /** Monotonic wall-clock marker used to prevent an older process overwriting a live timer. */
  updatedAt?: number;
  linkedEventId?: string;
  courseId?: string;
}

export interface PomodoroSession {
  id: string;
  completedAt: number;
  durationMinutes: number;
  linkedEventId?: string;
  courseId?: string;
}

/** A suggested reconciliation between an event the user already had in Fasti and a
 *  similar one pulled from a synced calendar — surfaced so the user can merge, replace
 *  or keep both instead of living with a near-duplicate. */
export interface CalMatch {
  id: string;
  pairKey: string;       // stable "localId|deviceEventId" so we don't re-prompt
  localId: string;       // the user's own Fasti event
  localShareId?: string; // recipient projection; never overwrite its approved content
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
  /** Indoor room/classroom identifier, separate from the routing address. */
  room?: string;
  notes?: string;
  color?: string; // optional per-event accent color, independent from category
  appearance?: EventAppearance; // Fasti presentation metadata; not a device-calendar field
  // ── Item kind. A normal event spans start→end and competes for time (overlap, load).
  // An all-day event belongs to the whole day and must NOT be treated as a midnight–
  // 23:59 block (so it never reads as "overlapping" everything). A reminder is a
  // point-in-time nudge with no duration. Both are surfaced in the all-day/reminder
  // bar at the top of Today and the calendar, the way Apple/Google calendars do it.
  allDay?: boolean;
  // Multi-day span (a trip, a conference): the LAST day, inclusive. Only meaningful
  // alongside allDay:true; every day from `date` through `endDate` is themed with
  // `color` and excluded from overlap/conflict checks the same way a single all-day
  // item already is — see src/lib/multiDay.ts for the day-range helpers.
  endDate?: string; // YYYY-MM-DD
  reminder?: boolean; // a to-do/reminder rather than a scheduled block
  origin?: "device"; // pulled from a synced OS calendar (vs created in Fasti). absent = user's own
  done?: boolean; // completion state for check-ins / task-style events
  createdAt?: number; // needed to enforce that XP-earning work existed before its own due date
  completedAt?: number;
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
  // Rotation events use a named cycle instead of weekday recurrence. The id is
  // required to disambiguate the index when more than one cycle exists.
  rotationCycleId?: string;
  rotationDayIndex?: number;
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
  deviceObservedContent?: Record<string, string>; // device-local native occurrence observations; independent of acknowledgements for other dates
  calendarEditedAt?: number; // durable content revision; follows edits across devices
  calendarIdentityHistory?: import("./calendarReconciliation").CalendarIdentityVersion[];
  calendarKeepSeparate?: boolean; // explicit duplicate-review choice; do not fuzzy-merge this intentional copy
  combinationSource?: boolean; // original retained by a user-created combination; never destructively dedupe
  combinationNativeSource?: boolean; // retained native mirror receives native edits, not the richer imported source
  importBaseline?: import("./scheduleRevision").ScheduleFields;
  importLatestJobId?: string;
  importRevisionHistory?: { jobId: string; at: number; before: import("./scheduleRevision").ScheduleFields; after: import("./scheduleRevision").ScheduleFields }[];
  combinationMemberships?: { groupId: string; date?: string }[]; // view-only, supplied by selectVisibleEvents
  combinedSources?: SchedEvent[]; // view-only occurrence projection, never a new stored event
  combinedGroupIds?: string[]; // view-only
  /** Links the participant-owned copies of one shared plan. */
  sharedPlanId?: string;
  /** Owner-private idempotency marker for an accepted create proposal. */
  sourceProposalId?: string;
}

export interface CalendarSyncPrefs {
  enabled: boolean;
  auto: boolean; // sync automatically on open / foreground
  lastSync: number | null; // epoch ms
  /** Optional writable device calendar used for accepted shared-event projections. */
  sharedCalendarId?: string;
  sharedCalendarTitle?: string;
  /** Friend UIDs whose accepted shared events may be mirrored to the device calendar.
   * Undefined preserves the legacy/default behavior: include every friend. */
  sharedOwnerUids?: string[];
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
export type CourseExerciseProfile =
  | "quantitative"
  | "physics"
  | "chemistry"
  | "computing"
  | "lifeScience"
  | "clinical"
  | "businessCase"
  | "socialScience"
  | "humanities"
  | "language"
  | "creative"
  | "music"
  | "mixed";
export type CourseClassificationEvidence = "syllabus" | "courseMaterials" | "courseIdentity";
export interface CourseCategory {
  subject: string;
  /** Validated second and third levels of the academic taxonomy. Optional only for
   * legacy records created before hierarchical classification shipped. */
  subcategory?: string;
  specialization?: string;
  level: string;
  exerciseProfile?: CourseExerciseProfile;
  evidenceSource?: CourseClassificationEvidence;
}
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
export type CourseItemStatus = "needsReview" | "approved" | "dismissed" | "done";

export interface LmsCourseRef {
  provider: LmsProvider;
  connectionId: string;
  externalId: string;
}

export interface LmsItemRef {
  provider: LmsProvider;
  connectionId: string;
  externalId: string;
}

/**
 * Non-standard grading contracts a syllabus can define on top of flat per-item weights.
 * Kept structured (not free text) so the grade engine computes them exactly and the same
 * way every time, regardless of how the extractor phrased them.
 *
 * Two real contracts this models:
 *  - Capped group (ENGR 213): {Project 6, Quizzes 9, WebWork 10} nominally sum to 25% but
 *    "the maximum combined mark for the three components is 20%" → their combined
 *    contribution is capped at 20, so the listed 105% total effectively becomes 100%.
 *  - Best-of variants (PHYS 204): the Midterm+Final portion uses whichever weighting is
 *    most advantageous — Scheme A {Midterm 31, Final 50} vs Scheme B {Midterm 0, Final 81},
 *    with B available only when the Midterm score is ≥ 35%.
 */
export interface GradeComponent {
  key: string;   // stable identifier, e.g. "midterm", "final", "webwork"
  label: string; // human label, e.g. "Midterm"
  weight: number; // base weight as a percent of the final grade
}
export interface GradeCap {
  keys: string[]; // component keys whose COMBINED weighted contribution is capped
  cap: number;    // maximum combined contribution, in grade percentage points
  label?: string;
}
export interface GradeVariant {
  label: string;                     // "Scheme A"
  weights: Record<string, number>;   // component key → weight override for this variant
  eligibility?: { key: string; minScore: number }; // variant usable only if this component ≥ minScore
}
export interface GradingContract {
  components: GradeComponent[];  // base weights (a variant may override some)
  caps?: GradeCap[];             // capped component groups
  variants?: GradeVariant[];     // choose the most advantageous ELIGIBLE variant
  note?: string;                 // human explanation, shown in review UI
}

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
  room?: string;
  autoCreated?: boolean; // derived from an imported schedule (vs. hand-created)
  credits?: number; // credit hours / units — GPA weighting (defaults to 1 when unset)
  gradeTarget?: string; // target grade for this course, e.g. "90%" or "A-" (what-if goal)
  honors?: boolean; // honors/AP course — +1.0 on the weighted GPA scale
  gradingContract?: GradingContract; // non-standard grade rules (capped groups / best-of schemes)
  category?: CourseCategory; // coarse subject + level cohort; never contains a raw school identity
  categorySource?: "ai" | "manual"; // manual classifications are never overwritten automatically
  lmsRefs?: LmsCourseRef[]; // stable read-only links back to connected school platforms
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
  lmsRef?: LmsCourseRef;
  createdAt: number;
  updatedAt?: number;
}

export interface CourseItem {
  id: string;
  courseId: string;
  sourceId?: string;
  type: CourseItemType;
  title: string;
  room?: string;
  location?: string;
  date?: string;
  start?: string;
  end?: string;
  recurrence?: Recurrence;
  weight?: string; // grade weight if known, e.g. "20%"
  score?: string; // grade received on this item, e.g. "85%" or "17/20"
  topics?: string[]; // syllabus topics or skills this item assesses
  mastery?: number; // student's confidence/mastery from 0-100; lower means more study pressure
  estimatedMinutes?: number; // total preparation effort, not the event duration
  practicePrompts?: string[]; // lightweight recall/exercise prompts that accompany scheduled study
  milestone?: string; // reading/project milestone, e.g. "Chapters 4-6"
  notes?: string;
  lmsRef?: LmsItemRef;
  confidence: number;
  status: CourseItemStatus;
  completedAt?: number;
  createdEventIds?: string[];
  createdAt: number;
  updatedAt?: number;
}

export type FlashcardType = "flashcard" | "multipleChoice" | "shortAnswer";
export type FlashcardMasteryState = "new" | "learning" | "review" | "mastered";

export interface Flashcard {
  id: string;
  courseId: string;
  sourceId?: string;
  type: FlashcardType;
  prompt: string;
  answer: string;
  explanation?: string;
  choices?: string[];
  topic?: string;
  generationContext?: {
    taxonomy?: CourseCategory;
    sourceIds?: string[];
    sourceTypes?: CourseSourceType[];
    materialLabels?: string[];
    assessedSkills?: string[];
    assessmentLabels?: string[];
    lessonKey?: string;
    lessonDate?: string;
    studyTopics?: string[];
    generatedAt: number;
  };
  /** Lightweight spaced-repetition state. Missing fields are migrated as New. */
  masteryState?: FlashcardMasteryState;
  mastery?: number;
  intervalDays?: number;
  dueAt?: number;
  correctStreak?: number;
  lastAnswerCorrect?: boolean;
  lastReviewedAt?: number;
  timesCorrect: number;
  timesSeen: number;
  createdAt: number;
  updatedAt?: number;
}

export interface Badge {
  id: string;
  kind: string;
  courseId?: string;
  month?: string;
  earnedAt: number;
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

export type ChallengeStatus = "pending" | "active" | "completed" | "declined" | "cancelled" | "expired";
export type ChallengeCard = {
  id: string;
  fromUid: string;
  toUid: string;
  categoryKey?: string;
  windowDays: number;
  startedAt?: string;
  endsAt?: string;
  status: ChallengeStatus;
  fromStartXp?: number;
  toStartXp?: number;
  winnerUid?: string;
};

// ── Person-to-person chat (sharing feature) — distinct from the planner's
// own ChatMessage below, which is a single-user assistant transcript.
export type SocialChatMessageType = "text" | "system" | "proposal" | "planner";
export interface SocialChatMessage {
  id: string;
  clientMsgId?: string;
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
  /** Server read projection returned with conversation history. */
  readThroughAt?: string;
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

/** A reversible presentation relationship; members remain independent records. */
export interface EventCombination {
  id: string;
  members: { eventId: string; shareId?: string; date?: string }[];
}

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
  | "pomodoro"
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

/** Auto-renewing subscription period. Quarterly currently applies to Pro only. */
export type BillingInterval = "monthly" | "quarterly" | "yearly";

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
  /** The latest share revision this recipient has actually opened. `null`
   * identifies a legacy share that still needs a migration baseline. */
  seenRev?: number | null;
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

/** Recipient-only presentation preferences for a shared event. These never
 * participate in share permissions or the owner's canonical event payload. */
export interface SharedEventLocalOverride {
  color?: string;
  /** Latest sender-provided color, used when the recipient resets their color. */
  baseColor?: string | null;
}

export interface ShareViewState {
  hiddenShareIds: string[];
  hiddenEventIds: string[];
  /** Calendar filter drawer: shared events from these owners are hidden (opt-out —
   *  empty means every connection's shared events show, including future ones). */
  hiddenOwnerUids: string[];
  /** Calendar filter drawer: when non-empty, only shared events in these categories
   *  show (own events are never restricted by this). Empty means no category filter. */
  categories: Category[];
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
