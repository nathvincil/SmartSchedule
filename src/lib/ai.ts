import type { ExtractedEvent, Diagnosis, Recommendation, SchedEvent, LinkSuggestion, EventChange, Category, CheckInAnswers, CalendarSyncPrefs, PlannerAppChange, PlannerAppDomain, PlannerAppOperation } from "./types";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import { getNativeBackgroundUpload, NATIVE_UPLOAD_PREFIX } from "./backgroundUpload";
import { compressImageForUpload } from "./imageCompress";
import { mergePlannerAppChangesFromText } from "./plannerAppRepair";
import { normalizePlannerCalendarChanges, repairCalendarChangesFromMessage } from "./plannerDateGuard";

const VALID_CATS = new Set<Category>(["school", "work", "fitness", "personal", "health", "social", "family", "project", "other"]);

/** Map a server change op into a typed EventChange. */
export function toEventChange(c: any): EventChange | null {
  if (!c || !c.op) return null;
  if (c.op === "add" && c.event) {
    const e = c.event;
    const reminder = !!e.reminder;
    const allDay = !!e.allDay && !reminder;
    const start = allDay ? "00:00" : e.start || (reminder ? "00:00" : "");
    const end = allDay ? "23:59" : reminder ? start : e.end || "";
    if (!e.title || !e.date || !start || !end) return null;
    return {
      type: "add",
      event: {
        title: String(e.title),
        category: VALID_CATS.has(e.category) ? e.category : "school",
        date: e.date,
        start,
        end,
        allDay,
        reminder,
        location: e.location || "",
        notes: e.notes || "",
        recurrence: e.recurrence || "none",
        ...(typeof e.reminderLeadMinutes === "number" || e.reminderLeadMinutes === null ? { reminderLeadMinutes: e.reminderLeadMinutes } : {}),
      },
    };
  }
  if (c.op === "edit" && c.id) {
    const p: any = {};
    const patch = c.patch && typeof c.patch === "object" ? c.patch : {};
    if (typeof patch.title === "string" && patch.title.trim()) p.title = patch.title;
    if (VALID_CATS.has(patch.category)) p.category = patch.category;
    for (const k of ["date", "start", "end", "recurrence"] as const) {
      if (typeof patch[k] === "string" && patch[k].trim()) p[k] = patch[k];
    }
    for (const k of ["location", "notes"] as const) {
      if (Object.prototype.hasOwnProperty.call(patch, k) && typeof patch[k] === "string") p[k] = patch[k];
    }
    if (typeof patch.allDay === "boolean") p.allDay = patch.allDay;
    if (typeof patch.reminder === "boolean") p.reminder = patch.reminder;
    if (typeof patch.reminderLeadMinutes === "number" || patch.reminderLeadMinutes === null) p.reminderLeadMinutes = patch.reminderLeadMinutes;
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

const APP_DOMAINS = new Set<PlannerAppDomain>(["expense", "debt", "goal", "course", "courseItem", "courseSource", "workProfile", "investmentProfile", "settings"]);
const APP_OPS = new Set<PlannerAppOperation>(["add", "edit", "delete", "set", "contribute"]);

function plainObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function toPlannerAppChange(c: any): PlannerAppChange | null {
  if (!c || typeof c !== "object") return null;
  const domain = String(c.domain || "");
  const op = String(c.op || "");
  if (!APP_DOMAINS.has(domain as PlannerAppDomain) || !APP_OPS.has(op as PlannerAppOperation)) return null;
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
    recurrence: e.recurrence || "none",
    recurrenceEnd: e.recurrenceEnd || "",
    recurrenceStepDays: e.recurrenceStepDays || null,
    cancelled: !!e.cancelled,
    done: !!e.done,
    doneDates: e.doneDates || [],
    undoneDates: e.undoneDates || [],
    tasks: (e.tasks || []).map((task) => ({ text: task.text, done: !!task.done })).slice(0, 8),
    location: e.location || "",
    notes: e.notes || "",
    importLabel: e.importLabel || "",
    importCategory: e.importCategory || "",
    courseId: e.courseId || "",
    courseItemId: e.courseItemId || "",
    courseComponent: e.courseComponent || "",
    courseSection: e.courseSection || "",
    sourceId: e.sourceId || "",
    seriesKey: e.seriesKey || "",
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
  quota?: "uploads" | "planner" | "auto";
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
  };
}

async function currentAuthHeader(): Promise<Record<string, string>> {
  const { auth } = await import("./firebase");
  const user = auth?.currentUser;
  if (!user?.getIdToken) return {};
  try {
    const token = await Promise.race([
      user.getIdToken(false),
      new Promise<string>((_, reject) => globalThis.setTimeout(() => reject(new Error("auth token timeout")), 3000)),
    ]);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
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
export async function apiHeadersAsync(extra?: Record<string, string>): Promise<Record<string, string>> {
  const [authHeader, revenueCatHeader] = await Promise.all([currentAuthHeader(), currentRevenueCatHeader()]);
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

async function postJSON<T>(path: string, body: unknown): Promise<T> {
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    method: "POST",
    headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  }, 95_000); // AI/planner calls can be slow (the server retries up to 3x on cold/slow model attempts); must never hang forever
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
const EXTRACT_TIMEOUT_MS = 90_000;
const EXTRACT_RETRIES = 1;

/** True for failures worth retrying: network/abort errors, or 5xx server errors.
 *  Never retried: 4xx (quota, bad request) — a retry would just fail the same way. */
function isTransientExtractError(err: unknown): boolean {
  if (err instanceof ApiError) return err.status >= 500;
  return true; // TypeError (network) or AbortError (timeout)
}

async function postExtract(build: () => FormData): Promise<ExtractResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= EXTRACT_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), EXTRACT_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/api/extract`, {
        method: "POST",
        headers: await apiHeadersAsync(),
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

async function startExtractJob(clientJobKey: string, build: () => FormData): Promise<ExtractJob> {
  const res = await fetchWithTimeout(`${API_BASE}/api/extract/jobs`, {
    method: "POST",
    headers: await apiHeadersAsync({ "X-SS-Job-Key": clientJobKey }),
    body: build(),
  }, 45_000);
  if (!res.ok) throw await responseError(res, "extract job");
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
  type: "deadline" | "exam" | "quiz" | "lecture" | "lab" | "officeHours" | "reading" | "topic" | "grading";
  title: string;
  date?: string;
  start?: string;
  end?: string;
  recurrence?: "none" | "daily" | "weekly" | "biweekly";
  weight?: string;
  notes?: string;
  confidence: number;
}
export interface SyllabusContext {
  courseCode?: string;
  courseName?: string;
  instructor?: string;
  location?: string;
  term?: string;
  suggestedStudyHours?: number;
  gradingSummary?: string;
  summary?: string;
}

/** AI syllabus intelligence: parse a file or pasted text into typed course items + course context. */
export async function extractSyllabus(
  input: { file?: File; text?: string },
  today: string,
  courseHint?: string
): Promise<{ items: SyllabusItem[]; context: SyllabusContext }> {
  const fd = new FormData();
  if (input.file) fd.append("file", input.file);
  if (input.text) fd.append("text", input.text);
  fd.append("today", today);
  if (courseHint) fd.append("course", courseHint);
  const res = await fetch(`${API_BASE}/api/syllabus`, { method: "POST", headers: await apiHeadersAsync(), body: fd });
  if (!res.ok) throw await responseError(res, "syllabus");
  const data = await res.json();
  return { items: (data.items || []) as SyllabusItem[], context: (data.context || {}) as SyllabusContext };
}

export async function askAssistant(
  message: string,
  context: unknown,
  history: { role: string; text: string }[],
  lang = "en",
  allowEdits = false,
  allowAppChanges = false
): Promise<{ reply: string; changes: EventChange[]; appChanges: PlannerAppChange[]; fallback?: boolean }> {
  const data = await postJSON<{ reply: string; changes?: any[]; appChanges?: any[]; fallback?: boolean }>("/api/assistant", { message, context, history, lang, allowEdits, allowAppChanges });
  const mappedAppChanges = mapAppChanges(data.appChanges || []);
  const contextToday = typeof (context as { today?: unknown } | null)?.today === "string" ? String((context as { today: string }).today) : undefined;
  return {
    reply: data.reply,
    changes: mapChanges(data.changes || [], { message, today: contextToday }),
    appChanges: allowAppChanges ? mergePlannerAppChangesFromText(message, mappedAppChanges, contextToday) : mappedAppChanges,
    fallback: data.fallback === true,
  };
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
  today: string;
  lang: string;
}): Promise<{ reply: string; courseName?: string; midtermDate?: string; changes: EventChange[] }> {
  const events = eventArray(args.events);
  const data = await postJSON<{ reply: string; courseName?: string; midtermDate?: string; changes?: any[] }>("/api/gameplan", {
    ...args,
    events: compactPlannerEventContext(args.events, { today: args.today, max: 140 }),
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
  today: string;
  lang: string;
}): Promise<{ reply: string; changes: EventChange[] }> {
  const events = eventArray(args.events);
  const data = await postJSON<{ reply: string; changes?: any[] }>("/api/checkin", {
    ...args,
    dayEvents: compactPlannerEventContext(args.dayEvents, { today: args.today, max: 50 }),
    events: compactPlannerEventContext(args.events, { today: args.today, max: 120 }),
    calendarSync: plannerSyncContext(events, args.calendarSync).deviceCalendarSync,
  });
  return { reply: data.reply, changes: mapChanges(data.changes || []) };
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
