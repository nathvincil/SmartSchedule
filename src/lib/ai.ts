import { Capacitor } from "@capacitor/core";
import type { ExtractedEvent, Diagnosis, Recommendation, SchedEvent, LinkSuggestion, EventChange, Category, CheckInAnswers, CalendarSyncPrefs, PlannerAppChange, PlannerAppDomain, PlannerAppOperation, CommuteMethod, EventPriority, EventTask, Recurrence, PlannerReply, PlannerReplyKind, PlannerReplyOption, PlannerReplyStep, PlannerReplyChip, Flashcard, RotationCycle, Break, CourseCategory } from "./types";
import type { FlashcardFocus } from "./flashcards";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import { getNativeBackgroundUpload, NATIVE_UPLOAD_PREFIX } from "./backgroundUpload";
import { compressImageForUpload } from "./imageCompress";
import { mergePlannerAppChangesFromText } from "./plannerAppRepair";
import { normalizePlannerCalendarChanges, repairCalendarChangesFromMessage } from "./plannerDateGuard";
import { sanitizeEventTasks } from "./eventSanitize";
import type { PerformanceInsightsPayload } from "./performanceAnalytics";

const VALID_CATS = new Set<Category>(["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"]);
const VALID_RECURRENCES = new Set<Recurrence>(["none", "daily", "weekly", "biweekly", "monthly", "yearly"]);
const VALID_PRIORITIES = new Set<EventPriority>(["urgent", "important", "normal"]);
const VALID_COMMUTE_METHODS = new Set<CommuteMethod>(["walk", "bike", "transit", "car", "uber", "lyft"]);

function validTime(value: unknown): string | null {
  const match = String(value || "").trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
}

function validIsoDate(value: unknown): string | null {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  if (
    date.getUTCFullYear() !== Number(match[1]) ||
    date.getUTCMonth() !== Number(match[2]) - 1 ||
    date.getUTCDate() !== Number(match[3])
  ) return null;
  return date.toISOString().slice(0, 10);
}

function finiteNumber(value: unknown): number | undefined {
  if (value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function sanitizeTags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const tags = value
    .map((tag) => String(tag || "").trim().toLowerCase().replace(/[^a-z0-9 _-]+/g, "").replace(/\s+/g, " "))
    .filter((tag) => tag.length > 0 && tag.length <= 32)
    .filter((tag) => {
      if (seen.has(tag)) return false;
      seen.add(tag);
      return true;
    })
    .slice(0, 12);
  return tags.length ? tags : undefined;
}

// ── v3 field-agnostic calendar pass-through ────────────────────────────────
// Planner contract v3: the server may introduce NEW SchedEvent fields without an
// app rebuild. The client stores/round-trips any unknown field the server sends,
// EXCEPT sync-integrity/identity fields it must never let the planner overwrite,
// and import-provenance fields owned by the import pipeline.
const FORBIDDEN_CALENDAR_FIELDS = new Set([
  "id", "extId", "deviceSyncIds", "deviceDirty", "deviceLocalEditAt", "deviceLocalRevision",
  "deviceDeletePending", "deviceSyncBaseline", "deviceObservedContent", "calendarKeepSeparate", "importBaseline", "importLatestJobId", "importRevisionHistory", "combinationSource", "combinationNativeSource", "combinationMemberships", "combinedSources", "combinedGroupIds", "origin", "importJobId", "importLabel",
  "importCategory", "seriesKey", "confidence", "shareId", "shareOwnerUid",
  "shareOwnerName", "shareOwnerHandle", "shareSourceUid", "shareSourceEventId",
  "shareRev", "sharePermissions", "courseId", "courseItemId", "sourceId",
  "courseComponent", "courseSection",
]);
// Fields already validated/coerced explicitly in toEventChange + applyRichEventFields.
// These keep their exact existing handling — the pass-through never touches them.
const HANDLED_CALENDAR_FIELDS = new Set([
  "title", "category", "date", "start", "end", "allDay", "reminder", "location", "room", "notes",
  "recurrence", "recurrenceEnd", "recurrenceStepDays", "reminderLeadMinutes", "priority",
  "tags", "tasks", "done", "cancelled", "commuteMethod", "payRate", "commission",
  "actualPayReceived", "workProfileId", "color",
]);

/** Coerce an arbitrary model-supplied value into a JSON-safe, bounded shape so a
 * new server field can round-trip without letting junk (functions, huge blobs,
 * deep nesting) into the store. Returns undefined to drop the field. */
function jsonSafeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (value === null) return null;
  if (typeof value === "string") return value.slice(0, 4000);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const out = value.slice(0, 200).map((v) => jsonSafeValue(v, depth + 1)).filter((v) => v !== undefined);
    return out;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (n++ >= 50) break;
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      const safe = jsonSafeValue(v, depth + 1);
      if (safe !== undefined) out[String(k).slice(0, 64)] = safe;
    }
    return out;
  }
  return undefined;
}

/** Copy unknown (server-introduced) event fields onto the target, sanitized, so a
 * future field ships server-only. Known fields are handled by the validated path;
 * forbidden fields are never written. */
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_UNKNOWN_CALENDAR_FIELDS = 24; // per-event cap (defense against a bloated payload)
function copyUnknownCalendarFields(target: Record<string, unknown>, source: Record<string, unknown>) {
  let copied = 0;
  for (const [key, value] of Object.entries(source)) {
    if (HANDLED_CALENDAR_FIELDS.has(key) || FORBIDDEN_CALENDAR_FIELDS.has(key) || PROTO_KEYS.has(key)) continue;
    if (copied >= MAX_UNKNOWN_CALENDAR_FIELDS) break;
    const safe = jsonSafeValue(value);
    if (safe !== undefined) { target[key] = safe; copied++; }
  }
}

function sanitizePlannerTasks(value: unknown): EventTask[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const tasks: EventTask[] = [];
  for (const task of value) {
    const bag: Record<string, unknown> = task && typeof task === "object" ? task as Record<string, unknown> : { text: task };
    const text = String(bag.text || bag.title || bag.name || "").trim();
    if (!text) continue;
    const baseId = String(bag.id || "").trim() || `planner-task-${tasks.length}-${text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "item"}`;
    let id = baseId;
    let suffix = 2;
    while (seen.has(id)) id = `${baseId}-${suffix++}`;
    seen.add(id);
    tasks.push({
      id,
      text: text.slice(0, 180),
      done: !!bag.done,
      ...(typeof bag.type === "string" ? { type: bag.type as EventTask["type"] } : {}),
      ...(bag.trackProgress === true ? { trackProgress: true } : {}),
      ...(bag.trackProgress === true && typeof bag.progress === "number" ? { progress: bag.progress } : {}),
      ...(Array.isArray(bag.subtasks) ? { subtasks: bag.subtasks as EventTask[] } : {}),
    });
    if (tasks.length >= 20) break;
  }
  return sanitizeEventTasks(tasks)?.slice(0, 20);
}

function applyRichEventFields(target: Record<string, unknown>, source: Record<string, unknown>, mode: "add" | "patch") {
  const recurrence = String(source.recurrence || "").trim();
  if (VALID_RECURRENCES.has(recurrence as Recurrence)) target.recurrence = recurrence;
  const recurrenceEnd = validIsoDate(source.recurrenceEnd);
  if (recurrenceEnd) target.recurrenceEnd = recurrenceEnd;
  const recurrenceStepDays = finiteNumber(source.recurrenceStepDays);
  if (recurrenceStepDays !== undefined && recurrenceStepDays > 0 && recurrenceStepDays <= 366) target.recurrenceStepDays = Math.round(recurrenceStepDays);
  const priority = String(source.priority || "").trim();
  if (VALID_PRIORITIES.has(priority as EventPriority)) target.priority = priority;
  const commuteMethod = String(source.commuteMethod || "").trim();
  if (VALID_COMMUTE_METHODS.has(commuteMethod as CommuteMethod)) target.commuteMethod = commuteMethod;
  const tags = sanitizeTags(source.tags);
  if (tags) target.tags = tags;
  const tasks = sanitizePlannerTasks(source.tasks);
  if (tasks) target.tasks = tasks;
  if (typeof source.color === "string" && /^#[0-9a-f]{6}$/i.test(source.color.trim())) target.color = source.color.trim();
  for (const key of ["payRate", "commission", "actualPayReceived"] as const) {
    const n = finiteNumber(source[key]);
    if (n !== undefined) target[key] = n;
  }
  if (typeof source.workProfileId === "string" && source.workProfileId.trim()) target.workProfileId = source.workProfileId.trim();
  if (typeof source.done === "boolean") target.done = source.done;
  if (typeof source.cancelled === "boolean") target.cancelled = source.cancelled;
  if (mode === "patch" && Object.prototype.hasOwnProperty.call(source, "tasks") && !tasks) target.tasks = [];
}

/** Map a server change op into a typed EventChange. */
export function toEventChange(c: any): EventChange | null {
  if (!c || !c.op) return null;
  if (c.op === "add" && c.event) {
    const e = c.event;
    const reminder = !!e.reminder;
    const allDay = !!e.allDay && !reminder;
    const start = allDay ? "00:00" : validTime(e.start) || (reminder ? "00:00" : "");
    const end = allDay ? "23:59" : reminder ? start : validTime(e.end) || "";
    if (!e.title || !e.date || !start || !end) return null;
    const event = {
      title: String(e.title).trim(),
      category: VALID_CATS.has(e.category) ? e.category : "school",
      date: validIsoDate(e.date) || String(e.date),
      start,
      end,
      allDay,
      reminder,
      location: typeof e.location === "string" ? e.location : "",
      ...(typeof e.room === "string" && e.room.trim() ? { room: e.room.trim().slice(0, 120) } : {}),
      notes: typeof e.notes === "string" ? e.notes : "",
      recurrence: VALID_RECURRENCES.has(e.recurrence) ? e.recurrence : "none",
    } as Omit<SchedEvent, "id">;
    if (typeof e.reminderLeadMinutes === "number" || e.reminderLeadMinutes === null) event.reminderLeadMinutes = e.reminderLeadMinutes;
    applyRichEventFields(event as unknown as Record<string, unknown>, e, "add");
    copyUnknownCalendarFields(event as unknown as Record<string, unknown>, e);
    return { type: "add", event };
  }
  if (c.op === "edit" && c.id) {
    const p: any = {};
    const patch = c.patch && typeof c.patch === "object" ? c.patch : {};
    if (typeof patch.title === "string" && patch.title.trim()) p.title = patch.title;
    if (VALID_CATS.has(patch.category)) p.category = patch.category;
    const date = validIsoDate(patch.date);
    if (date) p.date = date;
    for (const k of ["start", "end"] as const) {
      const time = validTime(patch[k]);
      if (time) p[k] = time;
    }
    if (VALID_RECURRENCES.has(patch.recurrence)) p.recurrence = patch.recurrence;
    for (const k of ["location", "room", "notes"] as const) {
      if (Object.prototype.hasOwnProperty.call(patch, k) && typeof patch[k] === "string") p[k] = patch[k];
    }
    if (typeof patch.allDay === "boolean") p.allDay = patch.allDay;
    if (typeof patch.reminder === "boolean") p.reminder = patch.reminder;
    if (typeof patch.reminderLeadMinutes === "number" || patch.reminderLeadMinutes === null) p.reminderLeadMinutes = patch.reminderLeadMinutes;
    applyRichEventFields(p, patch, "patch");
    copyUnknownCalendarFields(p, patch);
    if (p.allDay === true) {
      p.reminder = false;
      p.start = "00:00";
      p.end = "23:59";
    } else if (p.reminder === true) {
      p.allDay = false;
      p.start = p.start || "00:00";
      p.end = p.start;
    }
    if (Object.keys(p).length === 0) return null;
    return { type: "edit", id: c.id, patch: p };
  }
  if (c.op === "delete" && c.id) return { type: "delete", id: c.id };
  return null;
}

function mapChanges(raw: any[], opts: { message?: string; today?: string } = {}): EventChange[] {
  const changes = normalizePlannerCalendarChanges(raw || []).map(toEventChange).filter(Boolean) as EventChange[];
  return repairCalendarChangesFromMessage(changes, opts.message, opts.today).changes;
}

function normalizedPlannerTaskText(value: unknown): string {
  return String(value || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

/** Keep checklist identity stable when a model returns the full task list with
 * regenerated ids. Stable ids make completion, reopening, undo, and previews
 * describe the user's actual change instead of a remove-and-recreate illusion. */
export function preservePlannerTaskIds(
  changes: EventChange[],
  events: Array<Partial<SchedEvent>>,
): EventChange[] {
  const eventsById = new Map(events.map((event) => [event.id, event]));
  return changes.map((change) => {
    if (change.type !== "edit" || !Array.isArray(change.patch.tasks)) return change;
    const existing = eventsById.get(change.id);
    const oldTasks = Array.isArray(existing?.tasks) ? existing.tasks : [];
    if (!oldTasks.length) return change;
    const used = new Set<number>();
    const tasks = change.patch.tasks.map((task) => {
      let match = oldTasks.findIndex((old, index) => !used.has(index) && !!task.id && old.id === task.id);
      if (match < 0) {
        const text = normalizedPlannerTaskText(task.text);
        match = oldTasks.findIndex((old, index) => !used.has(index) && normalizedPlannerTaskText(old.text) === text);
      }
      if (match < 0) return task;
      used.add(match);
      return { ...task, id: oldTasks[match].id };
    });
    return { ...change, patch: { ...change.patch, tasks } };
  });
}

// Hard client-side denylist — the planner may NEVER touch these, regardless of
// server output (defense-in-depth; the server is also authoritative).
const FORBIDDEN_APP_DOMAINS = new Set(["billing", "fastiSubscription", "tier", "account", "legal", "terms", "privacy", "deleteAccount", "resetData"]);

function plainObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

// v3: unknown domains/ops are PASSED THROUGH (not silently dropped) so the
// generic executor can apply them if registered, or report a structured failure
// the server learns from next turn. Only forbidden domains and structurally
// invalid changes are rejected here.
export function toPlannerAppChange(c: any): PlannerAppChange | null {
  if (!c || typeof c !== "object") return null;
  const domain = String(c.domain || "").trim();
  const op = String(c.op || "").trim();
  if (!domain || !op) return null;
  if (FORBIDDEN_APP_DOMAINS.has(domain)) return null;
  const data = plainObject(c.data);
  const patch = plainObject(c.patch);
  return {
    domain: domain as PlannerAppDomain,
    op: op as PlannerAppOperation,
    ...(typeof c.id === "string" && c.id.trim() ? { id: c.id.trim() } : {}),
    ...(data ? { data } : {}),
    ...(patch ? { patch } : {}),
    ...(typeof c.reason === "string" ? { reason: c.reason } : {}),
  };
}

function mapAppChanges(raw: any[]): PlannerAppChange[] {
  return (raw || []).map(toPlannerAppChange).filter(Boolean) as PlannerAppChange[];
}

export function plannerEventSummary(e: SchedEvent) {
  const shared = e as SchedEvent & { shareId?: string; shareOwnerUid?: string };
  const calendarLinked = !!e.extId || Object.keys(e.deviceSyncIds || {}).length > 0;
  const kind = e.reminder ? "reminder" : e.allDay ? "all-day" : "timed";
  return {
    id: e.id,
    kind,
    title: e.title,
    category: e.category,
    date: e.date,
    start: e.start,
    end: e.end,
    allDay: !!e.allDay,
    reminder: !!e.reminder,
    endDate: e.endDate || "",
    recurrence: e.recurrence || "none",
    recurrenceEnd: e.recurrenceEnd || "",
    recurrenceStepDays: e.recurrenceStepDays || null,
    rotationCycleId: e.rotationCycleId || "",
    rotationDayIndex: Number.isInteger(e.rotationDayIndex) ? e.rotationDayIndex : null,
    cancelled: !!e.cancelled,
    done: !!e.done,
    doneDates: e.doneDates || [],
    undoneDates: e.undoneDates || [],
    tasks: (e.tasks || []).map((task) => ({
      ...task,
      subtasks: task.subtasks?.map((subtask) => ({ ...subtask, subtasks: undefined })).slice(0, 20),
    })).slice(0, 20),
    location: e.location || "",
    room: e.room || "",
    notes: e.notes || "",
    importLabel: e.importLabel || "",
    importCategory: e.importCategory || "",
    courseId: e.courseId || "",
    courseItemId: e.courseItemId || "",
    courseComponent: e.courseComponent || "",
    courseSection: e.courseSection || "",
    sourceId: e.sourceId || "",
    seriesKey: e.seriesKey || "",
    sharedPlanId: e.sharedPlanId || "",
    shareId: shared.shareId || "",
    shareOwnerUid: shared.shareOwnerUid || "",
    reminderLeadMinutes: e.reminderLeadMinutes ?? null,
    commuteMethod: e.commuteMethod || "",
    payRate: e.payRate ?? null,
    workProfileId: e.workProfileId || "",
    commission: e.commission ?? null,
    actualPayReceived: e.actualPayReceived ?? null,
    origin: e.origin || "user",
    calendarLinked,
    deviceDirty: !!e.deviceDirty,
  };
}

/** Keep internal calendar-reconciliation diagnostics out of the conversation UI.
 * Older planner replies can remain in local chat history, so this is applied at
 * render time as well as to newly received replies. */
export function presentPlannerReplyText(text: string, calendarUpdateLabel: string): string {
  const diagnostic = /\bcalendar\s+(?:edited\s+at|identity\s+history)\b|\{\s*["']title["']\s*:/i;
  const match = diagnostic.exec(text);
  if (!match) return text;

  const readablePart = text.slice(0, match.index).trim();
  if (readablePart && !/\{|\b(?:title|date|start|end|recordedAt)\s*:/i.test(readablePart)) {
    return readablePart;
  }
  return `${calendarUpdateLabel} ready. Open your calendar to review the event.`;
}

export function plannerSyncContext(events: SchedEvent[], calendarSync?: CalendarSyncPrefs) {
  const linked = events.filter((event) => {
    const e = event as SchedEvent & { calendarLinked?: boolean };
    return !!e.calendarLinked || !!e.extId || Object.keys(e.deviceSyncIds || {}).length > 0;
  }).length;
  const deviceMirrors = events.filter((e) => e.origin === "device").length;
  return {
    deviceCalendarSync: {
      enabled: !!calendarSync?.enabled,
      auto: !!calendarSync?.auto,
      lastSync: calendarSync?.lastSync ?? null,
      linkedEvents: linked,
      deviceMirrorEvents: deviceMirrors,
      policy: "Device-origin events are mirrors from the OS calendar. Prefer scheduling around them; edit/delete them only when the user explicitly asks to change the calendar copy.",
    },
  };
}

function eventArray(value: unknown): SchedEvent[] {
  return Array.isArray(value) ? value as SchedEvent[] : [];
}

function plannerEventContext(value: unknown): unknown {
  return Array.isArray(value) ? value.map((e) => plannerEventSummary(e as SchedEvent)) : value;
}

function isoDistance(a: string, b: string): number {
  const av = Date.parse(`${a || ""}T12:00:00Z`);
  const bv = Date.parse(`${b || ""}T12:00:00Z`);
  if (!Number.isFinite(av) || !Number.isFinite(bv)) return Number.MAX_SAFE_INTEGER;
  return Math.abs(Math.round((av - bv) / 86_400_000));
}

export function compactPlannerEventContext(value: unknown, opts: { today?: string; max?: number; anchorDates?: string[] } = {}): unknown {
  if (!Array.isArray(value)) return value;
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const max = Math.max(1, opts.max ?? 160);
  const anchors = new Set((opts.anchorDates || []).filter(Boolean));
  return value
    .map((e) => plannerEventSummary(e as SchedEvent))
    .sort((a, b) => {
      const aAnchor = anchors.has(a.date) ? 0 : 1;
      const bAnchor = anchors.has(b.date) ? 0 : 1;
      if (aAnchor !== bAnchor) return aAnchor - bAnchor;
      if (a.cancelled !== b.cancelled) return a.cancelled ? 1 : -1;
      const dist = isoDistance(a.date, today) - isoDistance(b.date, today);
      if (dist !== 0) return dist;
      return `${a.date}${a.start}${a.title}`.localeCompare(`${b.date}${b.start}${b.title}`);
    })
    .slice(0, max);
}


// Shared app key sent on every API call (gates the deployed backend).
const APP_KEY: string = (import.meta as any).env?.VITE_APP_API_KEY || "";
const STORE_KEY = "smartschedule-v1";
const INSTALL_KEY = "smartschedule-install-id";
const VALID_TIERS = new Set(["free", "plus", "pro"]);
let memoryInstallId = "";

export class ApiError extends Error {
  status: number;
  code?: string;
  quota?: "uploads" | "planner" | "performanceInsights" | "auto";
  tier?: string;
  limit?: number;

  constructor(message: string, status: number, data?: any) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = data?.error;
    this.quota = data?.quota;
    this.tier = data?.tier;
    this.limit = data?.limit;
  }
}

export function isQuotaError(error: unknown, quota?: ApiError["quota"]): error is ApiError {
  return error instanceof ApiError && error.code === "quota_exceeded" && (!quota || error.quota === quota);
}

function stored(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function setStored(key: string, value: string) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    /* storage can be disabled; the server will fall back to IP-level guards */
  }
}

function newInstallId(): string {
  try {
    const randomUUID = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
    if (randomUUID) return `ss_${randomUUID()}`;
  } catch {
    /* fall through */
  }
  return `ss_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

function installId(): string {
  const existing = stored(INSTALL_KEY);
  if (existing) return existing;
  if (!memoryInstallId) memoryInstallId = newInstallId();
  setStored(INSTALL_KEY, memoryInstallId);
  return memoryInstallId;
}

function storedTier(): string {
  try {
    const raw = stored(STORE_KEY);
    const tier = raw ? JSON.parse(raw)?.state?.tier : null;
    return VALID_TIERS.has(tier) ? tier : "free";
  } catch {
    return "free";
  }
}

const VALID_PERSONAS = new Set(["student", "studentJob", "professional", "freelancer", "parent", "general"]);
function storedPersona(): string {
  try {
    const raw = stored(STORE_KEY);
    const p = raw ? JSON.parse(raw)?.state?.persona : null;
    return VALID_PERSONAS.has(p) ? p : "general";
  } catch {
    return "general";
  }
}

/** Merge cost-control + personalization headers into any request headers. */
export function apiHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    ...extra,
    ...(APP_KEY ? { "X-SS-Key": APP_KEY } : {}),
    "X-SS-Install": installId(),
    "X-SS-Tier": storedTier(),
    "X-SS-Persona": storedPersona(),
    "X-SS-Platform": Capacitor.getPlatform?.() || "web",
  };
}

const AUTH_READY_TIMEOUT_MS = 8_000;
const AUTH_TOKEN_TIMEOUT_MS = 8_000;

async function authWithin<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = globalThis.setTimeout(() => reject(new Error(`${label} timeout`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) globalThis.clearTimeout(timer);
  }
}

/** Returns a bearer token only after persisted Firebase Auth has hydrated. */
export async function currentFirebaseAuthToken(forceRefresh = false): Promise<string | null> {
  try {
    const { auth } = await import("./firebase");
    if (!auth) return null;
    const authWithReady = auth as typeof auth & { authStateReady?: () => Promise<void> };
    if (typeof authWithReady.authStateReady === "function") {
      await authWithin(authWithReady.authStateReady(), AUTH_READY_TIMEOUT_MS, "auth hydration");
    }
    const user = auth.currentUser;
    if (!user?.getIdToken) return null;
    const token = await authWithin(user.getIdToken(forceRefresh), AUTH_TOKEN_TIMEOUT_MS, "auth token");
    return token || null;
  } catch {
    return null;
  }
}

async function currentAuthHeader(forceRefresh = false): Promise<Record<string, string>> {
  const token = await currentFirebaseAuthToken(forceRefresh);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function currentRevenueCatHeader(): Promise<Record<string, string>> {
  try {
    const { currentRevenueCatAppUserID } = await import("./billing");
    const appUserID = await currentRevenueCatAppUserID();
    return appUserID ? { "X-SS-RevenueCat-User": appUserID } : {};
  } catch {
    return {};
  }
}

/** Async version for server routes that can use Firebase claims for trusted entitlements. */
export async function apiHeadersAsync(extra?: Record<string, string>, options: { forceRefreshAuth?: boolean } = {}): Promise<Record<string, string>> {
  const [authHeader, revenueCatHeader] = await Promise.all([currentAuthHeader(options.forceRefreshAuth === true), currentRevenueCatHeader()]);
  return { ...apiHeaders(extra), ...revenueCatHeader, ...authHeader };
}

async function responseError(res: Response, label: string): Promise<ApiError> {
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  return new ApiError(data?.message || data?.error || `${label} ${res.status}`, res.status, data);
}

async function postJSON<T>(path: string, body: unknown, timeoutMs = 95_000): Promise<T> {
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    method: "POST",
    headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  }, timeoutMs); // Every caller is bounded; lighter surfaces may choose a shorter budget than full planner operations.
  if (!res.ok) throw await responseError(res, path);
  return res.json() as Promise<T>;
}

export interface ExtractResult { events: ExtractedEvent[]; scheduleCount: number }
export type ExtractJobStatus = "processing" | "done" | "error";
export interface ExtractJob {
  id: string;
  status: ExtractJobStatus;
  createdAt?: number;
  updatedAt?: number;
  result?: ExtractResult;
  error?: string;
}
const toExtractResult = (data: any): ExtractResult => ({
  events: (data?.events || []) as ExtractedEvent[],
  scheduleCount: Math.max(1, Math.round(Number(data?.scheduleCount) || 1)),
});

const toExtractJob = (data: any): ExtractJob => ({
  id: String(data?.id || ""),
  status: data?.status === "done" ? "done" : data?.status === "error" ? "error" : "processing",
  createdAt: typeof data?.createdAt === "number" ? data.createdAt : undefined,
  updatedAt: typeof data?.updatedAt === "number" ? data.updatedAt : undefined,
  result: data?.result ? toExtractResult(data.result) : undefined,
  error: typeof data?.error === "string" ? data.error : undefined,
});

// Extraction is the heaviest call in the app — an image runs a multi-pass model
// read, so it can take tens of seconds. On mobile that window is fragile (a brief
// network drop or the OS idle-timing the socket surfaced as "error while
// uploading"). We give each attempt a generous timeout and transparently retry
// transient failures (network errors / 5xx) so one blip doesn't kill the import.
const EXTRACT_TIMEOUT_MS = 300_000;
const EXTRACT_RETRIES = 1;

/** True for failures worth retrying: network/abort errors, or 5xx server errors.
 *  Never retried: 4xx (quota, bad request) — a retry would just fail the same way. */
function isTransientExtractError(err: unknown): boolean {
  if (err instanceof ApiError) return err.status >= 500;
  return true; // TypeError (network) or AbortError (timeout)
}

async function postExtract(build: () => FormData, clientJobKey?: string): Promise<ExtractResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= EXTRACT_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), EXTRACT_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/api/extract`, {
        method: "POST",
        // When this is a queue-unavailable fallback, preserve the durable job
        // key. The server then updates the same analytics receipt to the final
        // direct outcome instead of reporting one failed + one completed upload.
        headers: await apiHeadersAsync(clientJobKey ? { "X-SS-Job-Key": clientJobKey } : undefined),
        body: build(),
        signal: controller.signal,
      });
      if (!res.ok) throw await responseError(res, "extract");
      return toExtractResult(await res.json());
    } catch (err) {
      lastErr = err;
      if (attempt >= EXTRACT_RETRIES || !isTransientExtractError(err)) throw err;
      // brief backoff before retrying a transient failure
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error("extract failed");
}

export async function extractFromFile(file: File, today: string, opts?: { mode?: "schedule" | "syllabus" }): Promise<ExtractResult> {
  const upload = await compressImageForUpload(file);
  return postExtract(() => {
    const fd = new FormData();
    fd.append("file", upload);
    fd.append("today", today);
    if (opts?.mode) fd.append("mode", opts.mode);
    return fd;
  });
}

export async function extractFromText(text: string, today: string, opts?: { mode?: "schedule" | "syllabus" }): Promise<ExtractResult> {
  return postExtract(() => {
    const fd = new FormData();
    fd.append("text", text);
    fd.append("today", today);
    if (opts?.mode) fd.append("mode", opts.mode);
    return fd;
  });
}

export function shouldFallbackToDirectExtractJob(error: unknown): error is ApiError {
  return error instanceof ApiError
    && error.status === 503
    && error.code === "extract_queue_unavailable";
}

async function startExtractJob(clientJobKey: string, build: () => FormData): Promise<ExtractJob> {
  const res = await fetchWithTimeout(`${API_BASE}/api/extract/jobs`, {
    method: "POST",
    headers: await apiHeadersAsync({ "X-SS-Job-Key": clientJobKey }),
    body: build(),
  }, 45_000);
  if (!res.ok) {
    const error = await responseError(res, "extract job");
    // The durable queue is the preferred mobile path, but it is intentionally absent
    // in local development and can be temporarily unavailable in production. The job
    // route cleans up/refunds before returning this exact error, so a direct extraction
    // is safe and does not race a queued worker or double-charge the upload.
    if (shouldFallbackToDirectExtractJob(error)) {
      const result = await postExtract(build, clientJobKey);
      return {
        id: `direct_${clientJobKey}`,
        status: "done",
        updatedAt: Date.now(),
        result,
      };
    }
    throw error;
  }
  const job = toExtractJob(await res.json());
  if (!job.id) throw new Error("extract job missing id");
  return job;
}

export async function startExtractJobFromFile(file: File, today: string, opts?: { mode?: "schedule" | "syllabus"; clientJobKey?: string }): Promise<ExtractJob> {
  const clientJobKey = opts?.clientJobKey || crypto.randomUUID();
  // Downscale photos before they hit the wire.
  const upload = await compressImageForUpload(file);
  // Create the job via a direct POST and then track the DURABLE SERVER job (polled by
  // its id). We deliberately do NOT use the iOS native background upload here: it
  // completed server-side fine, but its local "upload state" never flipped to done, so
  // the app polled it forever ("stuck uploading") even though the extraction was ready.
  // The server job is durable — the Cloud Tasks worker finishes it regardless of app
  // state, and importPayloadStore + resumeUploadingImports re-fire this (idempotently,
  // same clientJobKey → same server job) if the app is backgrounded mid-upload.
  return startExtractJob(clientJobKey, () => {
    const fd = new FormData();
    fd.append("file", upload);
    fd.append("today", today);
    if (opts?.mode) fd.append("mode", opts.mode);
    return fd;
  });
}

export async function startExtractJobFromText(text: string, today: string, opts?: { mode?: "schedule" | "syllabus"; clientJobKey?: string }): Promise<ExtractJob> {
  return startExtractJob(opts?.clientJobKey || crypto.randomUUID(), () => {
    const fd = new FormData();
    fd.append("text", text);
    fd.append("today", today);
    if (opts?.mode) fd.append("mode", opts.mode);
    return fd;
  });
}

export async function getExtractJob(id: string): Promise<ExtractJob> {
  if (id.startsWith(NATIVE_UPLOAD_PREFIX)) {
    const upload = await getNativeBackgroundUpload(id);
    if (upload.status === "processing" || upload.status === "missing") return { id, status: "processing", updatedAt: upload.updatedAt };
    if (upload.status === "error") {
      let message = upload.error || "upload failed";
      try {
        const payload = JSON.parse(message);
        message = payload?.error === "quota_exceeded" ? "quota_exceeded" : payload?.message || payload?.error || message;
      } catch {
        /* native/network error text */
      }
      return { id, status: "error", error: message, updatedAt: upload.updatedAt };
    }
    let accepted: any;
    try {
      accepted = JSON.parse(upload.response || "{}");
    } catch {
      return { id, status: "error", error: "upload response was invalid", updatedAt: upload.updatedAt };
    }
    if (!accepted?.id) return { id, status: "error", error: accepted?.error || "upload was not accepted", updatedAt: upload.updatedAt };
    return getExtractJob(String(accepted.id));
  }
  const res = await fetchWithTimeout(`${API_BASE}/api/extract/jobs/${encodeURIComponent(id)}`, {
    headers: await apiHeadersAsync(),
  }, 12_000);
  if (!res.ok) throw await responseError(res, "extract job status");
  return toExtractJob(await res.json());
}

const AUDIO_TRANSCRIBE_TIMEOUT_MS = 90_000;

export async function transcribePlannerAudio(file: File, today: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUDIO_TRANSCRIBE_TIMEOUT_MS);
  try {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("today", today);
    const res = await fetch(`${API_BASE}/api/transcribe`, {
      method: "POST",
      headers: await apiHeadersAsync(),
      body: fd,
      signal: controller.signal,
    });
    if (!res.ok) throw await responseError(res, "transcribe");
    const data = await res.json();
    return String(data?.text || "").trim();
  } finally {
    clearTimeout(timer);
  }
}

export interface SyllabusItem {
  room?: string;
  location?: string;
  type: "deadline" | "exam" | "quiz" | "lecture" | "lab" | "officeHours" | "reading" | "topic" | "grading";
  title: string;
  date?: string;
  start?: string;
  end?: string;
  recurrence?: "none" | "daily" | "weekly" | "biweekly";
  weight?: string;
  topics?: string[];
  mastery?: number;
  estimatedMinutes?: number;
  practicePrompts?: string[];
  milestone?: string;
  notes?: string;
  confidence: number;
}
export interface SyllabusContext {
  room?: string;
  courseCode?: string;
  courseName?: string;
  instructor?: string;
  location?: string;
  term?: string;
  suggestedStudyHours?: number;
  gradingSummary?: string;
  summary?: string;
  // Raw non-standard grade rules (capped groups / best-of schemes). Schema-friendly shape
  // from the extractor; normalizeGradingContract() validates it into a GradingContract.
  gradingContract?: {
    components?: Array<{ key?: string; label?: string; weight?: number }>;
    caps?: Array<{ keys?: string[]; cap?: number; label?: string }>;
    variants?: Array<{ label?: string; weights?: Array<{ key?: string; weight?: number }>; eligibilityKey?: string; eligibilityMinScore?: number }>;
    note?: string;
  };
}

/** AI syllabus intelligence: parse a file or pasted text into typed course items + course context. */
export async function extractSyllabus(
  input: { file?: File; text?: string },
  today: string,
  courseHint?: string
): Promise<{ items: SyllabusItem[]; context: SyllabusContext; sourceText?: string }> {
  const fd = new FormData();
  if (input.file) fd.append("file", input.file);
  if (input.text) fd.append("text", input.text);
  fd.append("today", today);
  if (courseHint) fd.append("course", courseHint);
  const res = await fetchWithTimeout(`${API_BASE}/api/syllabus`, { method: "POST", headers: await apiHeadersAsync(), body: fd }, 210_000);
  if (!res.ok) throw await responseError(res, "syllabus");
  const data = await res.json();
  return {
    items: (data.items || []) as SyllabusItem[],
    context: (data.context || {}) as SyllabusContext,
    ...(typeof data.sourceText === "string" && data.sourceText.trim() ? { sourceText: data.sourceText.trim() } : {}),
  };
}

/** Generate a bounded set of study cards from course content already stored by the app. */
export async function generateFlashcards(
  input: {
    generationId?: string;
    courseId: string;
    courseCode?: string;
    courseName?: string;
    subject?: string;
    subcategory?: string;
    specialization?: string;
    exerciseProfile?: string;
    level?: string;
    sourceText?: string;
    topics?: string[];
    assessmentLabels?: string[];
    focus?: FlashcardFocus;
    count?: number;
    /** Three-card server-enforced starter preview; limited to free-tier quota. */
    preview?: boolean;
  },
  today: string,
): Promise<Flashcard[]> {
  const res = await fetchWithTimeout(`${API_BASE}/api/course/flashcards`, {
    method: "POST",
    headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
    body: JSON.stringify({ ...input, today }),
  }, 210_000);
  if (!res.ok) throw await responseError(res, "flashcards");
  const data = await res.json();
  return (data.flashcards || []) as Flashcard[];
}

/** Analyze only the compact numeric snapshot computed on-device. */
export async function generatePerformanceInsights(input: PerformanceInsightsPayload): Promise<string[]> {
  const res = await fetch(`${API_BASE}/api/course/insights`, {
    method: "POST",
    headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await responseError(res, "performance insights");
  const data = await res.json();
  return Array.isArray(data.insights) ? data.insights.map(String).filter(Boolean).slice(0, 4) : [];
}

/** Classify a course through the server-side syllabus AI infrastructure. */
export async function classifyCourse(input: { code?: string; name?: string; topics?: string[]; syllabusText?: string; materialTitles?: string[] }): Promise<CourseCategory> {
  const data = await postJSON<{ category: CourseCategory }>("/api/course/classify", input);
  return data.category;
}

const PLANNER_REPLY_KINDS = new Set<PlannerReplyKind>(["answer", "clarify", "confirm", "notice", "suggestions"]);

/** Defensively validate the optional v3 structured-reply envelope. The client
 * renders it generically, so bad/oversized payloads are trimmed, not trusted. */
function sanitizePlannerReply(raw: unknown): PlannerReply | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const kind = String(r.kind || "").trim().slice(0, 40);
  if (!kind) return undefined;
  // Forward-compat: an UNKNOWN kind is preserved (not dropped) so a future
  // server-only dialog pattern still renders generically and can gate via
  // holdChanges. The renderer falls back to body/question/options for any kind.
  const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const out: PlannerReply = { kind: kind as PlannerReply["kind"] };
  // Generic apply-gate: the server sets holdChanges (or kind "confirm") to hold
  // changes for review. Driving the gate off a boolean — not the kind string —
  // is what lets NEW gating kinds ship without an app build.
  if (r.holdChanges === true || kind === "confirm") out.holdChanges = true;
  if (str(r.title, 120)) out.title = str(r.title, 120);
  if (str(r.body, 4000)) out.body = str(r.body, 4000);
  if (str(r.question, 400)) out.question = str(r.question, 400);
  if (str(r.pendingActionToken, 120)) out.pendingActionToken = str(r.pendingActionToken, 120);
  if (Array.isArray(r.options)) {
    const options = r.options.slice(0, 6).map((o, i) => {
      const bag = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
      const label = str(bag.label ?? bag.text, 120);
      return label ? { id: str(bag.id, 80) || `opt-${i}`, label } : null;
    }).filter(Boolean) as PlannerReplyOption[];
    if (options.length) out.options = options;
  }
  if (r.plan && typeof r.plan === "object" && Array.isArray((r.plan as any).steps)) {
    const steps = ((r.plan as any).steps as unknown[]).slice(0, 12).map((s) => {
      const label = str((s && typeof s === "object" ? (s as any).label : s), 200);
      return label ? { label } : null;
    }).filter(Boolean) as PlannerReplyStep[];
    if (steps.length) out.plan = { steps };
  }
  if (Array.isArray(r.chips)) {
    const chips = r.chips.slice(0, 6).map((c) => {
      const bag = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
      const label = str(bag.label, 80);
      const sendPromptText = str(bag.sendPromptText ?? bag.prompt, 400);
      return label && sendPromptText ? { label, sendPromptText } : null;
    }).filter(Boolean) as PlannerReplyChip[];
    if (chips.length) out.chips = chips;
  }
  return out;
}

export async function askAssistant(
  message: string,
  context: unknown,
  history: { role: string; text: string }[],
  lang = "en",
  allowEdits = false,
  allowAppChanges = false
): Promise<AssistantMappedResponse> {
  const data = await postJSON<{ reply: string; changes?: any[]; appChanges?: any[]; plannerReply?: unknown; fallback?: boolean }>("/api/assistant", { message, context, history, lang, allowEdits, allowAppChanges });
  return mapAssistantResponse(data, message, context, allowAppChanges);
}

type AssistantApiResponse = {
  reply: string;
  changes?: any[];
  appChanges?: any[];
  plannerReply?: unknown;
  fallback?: boolean;
  visionSession?: string;
};

type AssistantMappedResponse = {
  reply: string;
  changes: EventChange[];
  appChanges: PlannerAppChange[];
  plannerReply?: PlannerReply;
  fallback?: boolean;
  visionSession?: string;
};

function mapAssistantResponse(data: AssistantApiResponse, message: string, context: unknown, allowAppChanges: boolean): AssistantMappedResponse {
  const mappedAppChanges = mapAppChanges(data.appChanges || []);
  const contextToday = typeof (context as { today?: unknown } | null)?.today === "string" ? String((context as { today: string }).today) : undefined;
  const contextEvents = Array.isArray((context as { events?: unknown } | null)?.events)
    ? (context as { events: Array<Partial<SchedEvent>> }).events
    : [];
  const mappedChanges = preservePlannerTaskIds(mapChanges(data.changes || [], { message, today: contextToday }), contextEvents);
  return {
    reply: data.reply,
    changes: mappedChanges,
    appChanges: allowAppChanges ? mergePlannerAppChangesFromText(message, mappedAppChanges, contextToday) : mappedAppChanges,
    plannerReply: sanitizePlannerReply(data.plannerReply),
    fallback: data.fallback === true,
    ...(typeof data.visionSession === "string" && data.visionSession ? { visionSession: data.visionSession } : {}),
  };
}

/**
 * A multimodal planner turn. The selected files are sent only with this request;
 * the caller keeps the same prepared File objects for a short-lived visual context
 * when the user asks a follow-up such as "add the Tuesday class too".
 */
export async function askAssistantWithFiles(args: {
  message: string;
  context: unknown;
  history: { role: string; text: string }[];
  files: File[];
  lang?: string;
  allowEdits?: boolean;
  allowAppChanges?: boolean;
  visionSession?: string;
}): Promise<AssistantMappedResponse> {
  const form = new FormData();
  for (const file of args.files) form.append("files", file, file.name || "attachment");
  form.append("message", args.message);
  form.append("context", JSON.stringify(args.context ?? {}));
  form.append("history", JSON.stringify(args.history ?? []));
  form.append("lang", args.lang || "en");
  form.append("allowEdits", args.allowEdits ? "true" : "false");
  form.append("allowAppChanges", args.allowAppChanges ? "true" : "false");
  if (args.visionSession) form.append("visionSession", args.visionSession);

  const res = await fetchWithTimeout(`${API_BASE}/api/assistant/vision`, {
    method: "POST",
    headers: await apiHeadersAsync(),
    body: form,
  }, 95_000);
  if (!res.ok) throw await responseError(res, "visual planner");
  const data = await res.json() as AssistantApiResponse;
  return mapAssistantResponse(data, args.message, args.context, !!args.allowAppChanges);
}

export async function generateGamePlan(args: {
  request: string;
  courseName?: string;
  midtermDate?: string;
  syllabus?: string;
  priorSessions?: unknown;
  events: unknown;
  goals: unknown;
  calendarSync?: CalendarSyncPrefs;
  rotationCycles?: readonly RotationCycle[];
  breaks?: readonly Break[];
  today: string;
  lang: string;
}): Promise<{ reply: string; courseName?: string; midtermDate?: string; changes: EventChange[] }> {
  const events = eventArray(args.events);
  const data = await postJSON<{ reply: string; courseName?: string; midtermDate?: string; changes?: any[] }>("/api/gameplan", {
    ...args,
    events: compactPlannerEventContext(args.events, { today: args.today, max: 220 }),
    calendarSync: plannerSyncContext(events, args.calendarSync).deviceCalendarSync,
  });
  return { reply: data.reply, courseName: data.courseName, midtermDate: data.midtermDate, changes: mapChanges(data.changes || []) };
}

export async function checkinSuggest(args: {
  answers: CheckInAnswers;
  dayEvents: unknown;
  events: unknown;
  goals: unknown;
  calendarSync?: CalendarSyncPrefs;
  rotationCycles?: readonly RotationCycle[];
  breaks?: readonly Break[];
  today: string;
  lang: string;
}): Promise<{ reply: string; changes: EventChange[]; unsafe: boolean }> {
  const events = eventArray(args.events);
  const data = await postJSON<{ reply: string; changes?: any[]; unsafe?: boolean }>("/api/checkin", {
    ...args,
    dayEvents: compactPlannerEventContext(args.dayEvents, { today: args.today, max: 50 }),
    events: compactPlannerEventContext(args.events, { today: args.today, max: 220 }),
    calendarSync: plannerSyncContext(events, args.calendarSync).deviceCalendarSync,
  }, 30_000);
  return { reply: data.reply, changes: mapChanges(data.changes || []), unsafe: !!data.unsafe };
}

export async function diagnoseWeek(
  metrics: unknown,
  events: SchedEvent[] | unknown,
  goals: unknown,
  lang = "en",
  calendarSync?: CalendarSyncPrefs
): Promise<Diagnosis> {
  const eventContext = compactPlannerEventContext(events, { max: 180 });
  return postJSON("/api/diagnose", { metrics, events: eventContext, goals, lang, ...plannerSyncContext(eventArray(events), calendarSync) });
}

export async function getRecommendations(
  metrics: unknown,
  events: SchedEvent[] | unknown,
  goals: unknown,
  lang = "en",
  calendarSync?: CalendarSyncPrefs
): Promise<Recommendation[]> {
  const eventContext = compactPlannerEventContext(events, { max: 180 });
  const data = await postJSON<{ recommendations: Recommendation[] }>("/api/recommend", { metrics, events: eventContext, goals, lang, ...plannerSyncContext(eventArray(events), calendarSync) });
  return data.recommendations || [];
}

export async function detectLinks(
  newEvents: SchedEvent[],
  events: SchedEvent[]
): Promise<LinkSuggestion[]> {
  const data = await postJSON<{ links: Omit<LinkSuggestion, "by">[] }>("/api/links", {
    newEvents: compactPlannerEventContext(newEvents, { max: 40 }),
    events: compactPlannerEventContext(events, { max: 200, anchorDates: newEvents.map((e) => e.date) }),
  });
  return (data.links || []).map((l) => ({ ...l, by: "ai" as const }));
}

export async function checkHealth(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/health`, { headers: await apiHeadersAsync() }, 8_000);
    return res.ok;
  } catch {
    return false;
  }
}
