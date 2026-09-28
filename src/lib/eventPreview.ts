import type { ChangeSet, Course, CourseItem, CourseSource, EventTask, SchedEvent, WorkProfile } from "./types";

export type EventPreviewContext = {
  courses?: Course[];
  courseItems?: CourseItem[];
  courseSources?: CourseSource[];
  workProfiles?: WorkProfile[];
};

export type EventPreviewChangeKind =
  | "title" | "date" | "time" | "type" | "category" | "color"
  | "location" | "room" | "notes" | "tasks" | "done" | "cancelled"
  | "priority" | "tags" | "reminder" | "photo" | "recurrence"
  | "link" | "commute" | "money" | "completion" | "extra";

export type EventPreviewChange = {
  key: string;
  label: string;
  kind: EventPreviewChangeKind;
  before: unknown;
  after: unknown;
};

export type EventPreviewPair = {
  id: string;
  before?: SchedEvent;
  after?: SchedEvent;
  changes: EventPreviewChange[];
};

export type TaskPreviewDelta = {
  added: EventTask[];
  removed: EventTask[];
  completed: EventTask[];
  reopened: EventTask[];
  renamed: Array<{ before: EventTask; after: EventTask }>;
};

const INTERNAL_EVENT_FIELDS = new Set([
  "id", "extId", "deviceSyncIds", "deviceDirty", "deviceLocalEditAt",
  "deviceLocalRevision", "deviceDeletePending", "deviceRemoteModifiedAt",
  "deviceSyncBaseline", "deviceObservedContent", "calendarKeepSeparate", "importBaseline", "importLatestJobId", "importRevisionHistory", "combinationSource", "combinationNativeSource", "combinationMemberships", "combinedSources", "combinedGroupIds", "origin",
  "seriesKey", "confidence", "shareId", "shareOwnerUid", "shareOwnerName",
  "shareOwnerHandle", "shareSourceUid", "shareSourceEventId", "shareRev",
  "sharePermissions", "courseAutoLinkSuppressed",
  "sharedPlanId", "sourceProposalId",
]);

const HANDLED_EVENT_FIELDS = new Set([
  "title", "date", "endDate", "start", "end", "allDay", "reminder", "category", "color",
  "location", "room", "notes", "tasks", "done", "cancelled", "priority", "tags",
  "reminderLeadMinutes", "image", "recurrence", "recurrenceEnd", "recurrenceStepDays",
  "courseId", "courseItemId", "sourceId", "courseComponent", "courseSection",
  "importJobId", "importLabel", "importCategory",
  "doneDates", "undoneDates", "commuteMethod", "payRate", "commission",
  "actualPayReceived", "workProfileId", "exDates",
]);

function stable(value: unknown): string {
  if (value === undefined) return "__undefined__";
  if (value === null) return "__null__";
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function previewValuesEqual(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

function asEventRecord(event?: SchedEvent): Record<string, unknown> {
  return (event || {}) as Record<string, unknown>;
}

function hasMeaningfulValue(value: unknown): boolean {
  if (value == null || value === "") return false;
  return !Array.isArray(value) || value.length > 0;
}

function changed(before: Record<string, unknown>, after: Record<string, unknown>, key: string): boolean {
  return !previewValuesEqual(before[key], after[key]);
}

function taskList(value: unknown): EventTask[] {
  return Array.isArray(value)
    ? value.filter((task): task is EventTask => !!task && typeof task === "object" && typeof (task as EventTask).text === "string")
    : [];
}

export function taskPreviewDelta(beforeValue: unknown, afterValue: unknown): TaskPreviewDelta {
  const before = taskList(beforeValue);
  const after = taskList(afterValue);
  const matchedBefore = new Set<number>();
  const matchedAfter = new Set<number>();
  const pairs: Array<{ before: EventTask; after: EventTask; sameId: boolean }> = [];
  const normalizedText = (task: EventTask) => task.text.trim().toLocaleLowerCase().replace(/\s+/g, " ");

  for (let afterIndex = 0; afterIndex < after.length; afterIndex++) {
    const task = after[afterIndex];
    if (!task.id) continue;
    const beforeIndex = before.findIndex((old, index) => !matchedBefore.has(index) && old.id === task.id);
    if (beforeIndex < 0) continue;
    matchedBefore.add(beforeIndex);
    matchedAfter.add(afterIndex);
    pairs.push({ before: before[beforeIndex], after: task, sameId: true });
  }
  for (let afterIndex = 0; afterIndex < after.length; afterIndex++) {
    if (matchedAfter.has(afterIndex)) continue;
    const task = after[afterIndex];
    const text = normalizedText(task);
    const beforeIndex = before.findIndex((old, index) => !matchedBefore.has(index) && normalizedText(old) === text);
    if (beforeIndex < 0) continue;
    matchedBefore.add(beforeIndex);
    matchedAfter.add(afterIndex);
    pairs.push({ before: before[beforeIndex], after: task, sameId: false });
  }

  const added = after.filter((_, index) => !matchedAfter.has(index));
  const removed = before.filter((_, index) => !matchedBefore.has(index));
  const completed: EventTask[] = [];
  const reopened: EventTask[] = [];
  const renamed: Array<{ before: EventTask; after: EventTask }> = [];
  for (const pair of pairs) {
    if (!pair.before.done && pair.after.done) completed.push(pair.after);
    if (pair.before.done && !pair.after.done) reopened.push(pair.after);
    if (pair.sameId && pair.before.text.trim() !== pair.after.text.trim()) {
      renamed.push({ before: pair.before, after: pair.after });
    }
  }
  return { added, removed, completed, reopened, renamed };
}

export function taskPreviewSummary(delta: TaskPreviewDelta): string {
  const parts: string[] = [];
  if (delta.added.length) parts.push(`${delta.added.length} added`);
  if (delta.removed.length) parts.push(`${delta.removed.length} removed`);
  if (delta.completed.length) parts.push(`${delta.completed.length} completed`);
  if (delta.reopened.length) parts.push(`${delta.reopened.length} reopened`);
  if (delta.renamed.length) parts.push(`${delta.renamed.length} renamed`);
  return parts.join(" · ") || "Updated";
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/^./, (char) => char.toUpperCase());
}

function opaqueIdentifier(value: string): boolean {
  const compact = value.trim();
  return compact.length >= 12 && /^[a-z0-9_-]+$/i.test(compact)
    && (/[0-9_-]/.test(compact) || (compact === compact.toLowerCase() && (compact.match(/[aeiou]/gi) || []).length <= 2));
}

export function previewValue(value: unknown, opts: { empty?: string; redactOpaque?: boolean } = {}): string {
  const empty = opts.empty ?? "Not set";
  if (!hasMeaningfulValue(value)) return empty;
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : empty;
  if (typeof value === "string") {
    if (opts.redactOpaque && opaqueIdentifier(value)) return "Set";
    return value.trim() || empty;
  }
  if (Array.isArray(value)) return value.map((item) => previewValue(item, { empty: "", redactOpaque: opts.redactOpaque })).filter(Boolean).join(", ") || empty;
  try {
    return JSON.stringify(value, null, 2) || empty;
  } catch {
    return String(value);
  }
}

function recurrenceLabel(value: unknown): string {
  const recurrence = String(value || "none");
  return recurrence === "none" ? "Does not repeat" : recurrence.replace(/^./, (char) => char.toUpperCase());
}

function kindLabel(record: Record<string, unknown>): string {
  if (record.reminder === true) return "Reminder";
  if (record.allDay === true) return "All day";
  return "Timed event";
}

function reminderLabel(value: unknown): string {
  if (value === null) return "Off";
  if (typeof value === "number" && Number.isFinite(value)) return value === 0 ? "At start" : `${value} min before`;
  return "Default";
}

function linkedLabel(kind: "course" | "item" | "source" | "work", value: unknown, context?: EventPreviewContext): string {
  const id = typeof value === "string" ? value : "";
  if (!id) return "Not linked";
  if (kind === "course") {
    const course = context?.courses?.find((entry) => entry.id === id);
    return course ? [course.code, course.name].filter(Boolean).join(" · ") : "Linked course";
  }
  if (kind === "item") return context?.courseItems?.find((entry) => entry.id === id)?.title || "Linked course item";
  if (kind === "source") return context?.courseSources?.find((entry) => entry.id === id)?.title || "Linked course source";
  return context?.workProfiles?.find((entry) => entry.id === id)?.name || "Linked job profile";
}

function importLabel(record: Record<string, unknown>): string {
  const label = typeof record.importLabel === "string" ? record.importLabel.trim() : "";
  if (label) return label;
  const category = typeof record.importCategory === "string" ? record.importCategory.trim() : "";
  if (category) return `${category.replace(/^./, (char) => char.toUpperCase())} import`;
  return record.importJobId ? "Imported event" : "Not imported";
}

function moneyValue(value: unknown, suffix = ""): string {
  return typeof value === "number" && Number.isFinite(value) ? `$${value.toFixed(2)}${suffix}` : "Not set";
}

function dateListLabel(value: unknown): string {
  if (!Array.isArray(value) || !value.length) return "None";
  return value.map((date) => typeof date === "string" && date ? date : "").filter(Boolean).join(", ") || "None";
}

function pushChange(out: EventPreviewChange[], key: string, label: string, kind: EventPreviewChangeKind, before: unknown, after: unknown) {
  if (!previewValuesEqual(before, after)) out.push({ key, label, kind, before, after });
}

/** Creates the detailed, field-aware representation behind every schedule preview.
 * It intentionally reads snapshots rather than request payloads so an old message
 * and a newly added server-side field render the same way. */
export function eventPreviewChanges(beforeEvent?: SchedEvent, afterEvent?: SchedEvent, context?: EventPreviewContext): EventPreviewChange[] {
  const before = asEventRecord(beforeEvent);
  const after = asEventRecord(afterEvent);
  const out: EventPreviewChange[] = [];

  pushChange(out, "title", "Name", "title", before.title, after.title);
  // A multi-day span's identity is the (date, endDate) pair, not date alone — so
  // extending/shortening a trip (endDate-only change) still surfaces as a "Date"
  // row instead of an unlabeled generic field, and displayValue renders it as a range.
  pushChange(out, "date", "Date", "date", { date: before.date, endDate: before.endDate }, { date: after.date, endDate: after.endDate });
  pushChange(out, "time", "Start & end", "time", { start: before.start, end: before.end }, { start: after.start, end: after.end });
  pushChange(out, "type", "Type", "type", kindLabel(before), kindLabel(after));
  pushChange(out, "category", "Category", "category", before.category, after.category);
  pushChange(out, "color", "Color", "color", before.color, after.color);
  pushChange(out, "location", "Location", "location", before.location, after.location);
  pushChange(out, "room", "Room / classroom", "room", before.room, after.room);
  pushChange(out, "notes", "Notes", "notes", before.notes, after.notes);
  pushChange(out, "tasks", "Tasks", "tasks", before.tasks, after.tasks);
  pushChange(out, "done", "Event status", "done", before.done === true, after.done === true);
  pushChange(out, "cancelled", "Cancellation", "cancelled", before.cancelled === true, after.cancelled === true);
  pushChange(out, "priority", "Priority", "priority", before.priority || "normal", after.priority || "normal");
  pushChange(out, "tags", "Tags", "tags", before.tags || [], after.tags || []);
  pushChange(out, "reminder", "Event reminder", "reminder", reminderLabel(before.reminderLeadMinutes), reminderLabel(after.reminderLeadMinutes));
  pushChange(out, "photo", "Photo", "photo", before.image, after.image);
  pushChange(out, "recurrence", "Repeats", "recurrence", recurrenceLabel(before.recurrence), recurrenceLabel(after.recurrence));
  pushChange(out, "recurrenceEnd", "Repeat ends", "recurrence", before.recurrenceEnd || "No end date", after.recurrenceEnd || "No end date");
  pushChange(out, "recurrenceStepDays", "Repeat interval", "recurrence", before.recurrenceStepDays ? `Every ${before.recurrenceStepDays} days` : "Default interval", after.recurrenceStepDays ? `Every ${after.recurrenceStepDays} days` : "Default interval");
  pushChange(out, "exDates", "Skipped occurrences", "recurrence", dateListLabel(before.exDates), dateListLabel(after.exDates));
  pushChange(out, "doneDates", "Completed occurrences", "completion", dateListLabel(before.doneDates), dateListLabel(after.doneDates));
  pushChange(out, "undoneDates", "Reopened occurrences", "completion", dateListLabel(before.undoneDates), dateListLabel(after.undoneDates));
  pushChange(out, "courseId", "Course", "link", linkedLabel("course", before.courseId, context), linkedLabel("course", after.courseId, context));
  pushChange(out, "courseItemId", "Course item", "link", linkedLabel("item", before.courseItemId, context), linkedLabel("item", after.courseItemId, context));
  pushChange(out, "sourceId", "Course source", "link", linkedLabel("source", before.sourceId, context), linkedLabel("source", after.sourceId, context));
  pushChange(out, "courseComponent", "Course component", "link", before.courseComponent || "Not set", after.courseComponent || "Not set");
  pushChange(out, "courseSection", "Course section", "link", before.courseSection || "Not set", after.courseSection || "Not set");
  pushChange(out, "import", "Import source", "link", importLabel(before), importLabel(after));
  pushChange(out, "importCategory", "Import category", "link", before.importCategory || "Not set", after.importCategory || "Not set");
  pushChange(out, "travel", "Travel", "commute", before.commuteMethod, after.commuteMethod);
  pushChange(out, "payRate", "Hourly rate", "money", moneyValue(before.payRate, "/hr"), moneyValue(after.payRate, "/hr"));
  pushChange(out, "commission", "Commission", "money", moneyValue(before.commission), moneyValue(after.commission));
  pushChange(out, "actualPayReceived", "Pay received", "money", moneyValue(before.actualPayReceived), moneyValue(after.actualPayReceived));
  pushChange(out, "workProfileId", "Job profile", "money", linkedLabel("work", before.workProfileId, context), linkedLabel("work", after.workProfileId, context));

  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of [...keys].sort()) {
    if (INTERNAL_EVENT_FIELDS.has(key) || HANDLED_EVENT_FIELDS.has(key)) continue;
    if (!changed(before, after, key)) continue;
    pushChange(out, `extra:${key}`, humanizeKey(key), key.toLowerCase().includes("link") ? "link" : "extra", before[key], after[key]);
  }
  return out;
}

function comparableEvent(event?: SchedEvent): Record<string, unknown> {
  const record = { ...asEventRecord(event) };
  for (const field of INTERNAL_EVENT_FIELDS) delete record[field];
  return record;
}

/** Pairs before/after snapshots by stable event id. Unchanged neighbours are intentionally
 * omitted, which keeps an edit preview focused on the event the user actually changed. */
export function eventPreviewPairs(changeSet: ChangeSet, context?: EventPreviewContext): EventPreviewPair[] {
  const beforeById = new Map<string, SchedEvent>();
  const afterById = new Map<string, SchedEvent>();
  for (const events of Object.values(changeSet.beforeByDate)) for (const event of events || []) beforeById.set(event.id, event);
  for (const events of Object.values(changeSet.afterByDate)) for (const event of events || []) afterById.set(event.id, event);
  const ids = [...new Set([...beforeById.keys(), ...afterById.keys()])];
  return ids.map((id) => {
    const before = beforeById.get(id);
    const after = afterById.get(id);
    return { id, before, after, changes: eventPreviewChanges(before, after, context) };
  }).filter((pair) => !previewValuesEqual(comparableEvent(pair.before), comparableEvent(pair.after)));
}
