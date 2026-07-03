import type { ImportJob } from "./importJob";
import type { Course, NotifPrefs, SchedEvent } from "./types";

export interface ReminderImportGroup {
  label: string;
  category: SchedEvent["category"];
  count: number;
}

export function normalizeReminderImportLabel(label?: string | null): string {
  return (label || "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function isDeviceCalendarReminderGroup(event: Pick<SchedEvent, "origin" | "importLabel">): boolean {
  return event.origin === "device" || normalizeReminderImportLabel(event.importLabel) === "device calendar";
}

export function eventReminderGroups(
  events: SchedEvent[],
  importJobs: ImportJob[] = [],
  courses: Course[] = [],
  cancelledImportJobIds: string[] = [],
): ReminderImportGroup[] {
  const byLabel = new Map<string, ReminderImportGroup>();
  const context: ReminderGroupContext = {
    importJobs,
    courseIds: new Set(courses.map((course) => course.id)),
    cancelledImportJobIds: new Set(cancelledImportJobIds),
  };
  for (const event of events) {
    if (!eventBelongsToReminderGroup(event, context)) continue;
    const label = event.importLabel?.trim();
    if (!label) continue;
    const key = normalizeReminderImportLabel(label);
    const prev = byLabel.get(key);
    byLabel.set(key, {
      label: prev?.label || label,
      category: prev?.category || event.importCategory || event.category,
      count: (prev?.count || 0) + 1,
    });
  }
  return [...byLabel.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function sanitizeReminderImportEvents(
  events: SchedEvent[],
  importJobs: ImportJob[] = [],
  courses: Course[] = [],
  cancelledImportJobIds: string[] = [],
): SchedEvent[] {
  const context: ReminderGroupContext = {
    importJobs,
    courseIds: new Set(courses.map((course) => course.id)),
    cancelledImportJobIds: new Set(cancelledImportJobIds),
  };
  let changed = false;
  const next = events.map((event) => {
    if (!hasReminderImportMetadata(event) || eventHasActiveReminderImportSource(event, context)) return event;
    changed = true;
    return detachReminderImportMetadata(event);
  });
  return changed ? next : events;
}

export function detachReminderImportGroup(
  events: SchedEvent[],
  label: string,
  importJobs: ImportJob[] = [],
): SchedEvent[] {
  const labelKey = normalizeReminderImportLabel(label);
  if (!labelKey) return events;
  const jobIds = new Set(
    importJobs
      .filter((job) => normalizeReminderImportLabel(job.label) === labelKey)
      .map((job) => job.id),
  );
  let changed = false;
  const next = events.map((event) => {
    const matchesLabel = normalizeReminderImportLabel(event.importLabel) === labelKey;
    const matchesJob = !!event.importJobId && jobIds.has(event.importJobId);
    if (!matchesLabel && !matchesJob) return event;
    changed = true;
    return detachReminderImportMetadata(event);
  });
  return changed ? next : events;
}

export function clearImportReminderOverride(prefs: NotifPrefs, label: string): NotifPrefs {
  const labelKey = normalizeReminderImportLabel(label);
  const overrides = prefs.importReminderOverrides;
  if (!labelKey || !overrides || Object.keys(overrides).length === 0) return prefs;
  const next: Record<string, number | null> = {};
  let changed = false;
  for (const [key, value] of Object.entries(overrides)) {
    if (normalizeReminderImportLabel(key) === labelKey) {
      changed = true;
    } else {
      next[key] = value;
    }
  }
  return changed ? { ...prefs, importReminderOverrides: next } : prefs;
}

export function pruneImportReminderOverrides(
  prefs: NotifPrefs,
  events: SchedEvent[],
  importJobs: ImportJob[] = [],
  courses: Course[] = [],
  cancelledImportJobIds: string[] = [],
): NotifPrefs {
  const overrides = prefs.importReminderOverrides;
  if (!overrides || Object.keys(overrides).length === 0) return prefs;

  const validLabels = new Set(
    eventReminderGroups(events, importJobs, courses, cancelledImportJobIds)
      .map((group) => normalizeReminderImportLabel(group.label)),
  );
  const next: Record<string, number | null> = {};
  let changed = false;
  for (const [label, value] of Object.entries(overrides)) {
    if (validLabels.has(normalizeReminderImportLabel(label))) {
      next[label] = value;
    } else {
      changed = true;
    }
  }

  return changed ? { ...prefs, importReminderOverrides: next } : prefs;
}

interface ReminderGroupContext {
  importJobs: ImportJob[];
  courseIds: Set<string>;
  cancelledImportJobIds: Set<string>;
}

function eventBelongsToReminderGroup(
  event: SchedEvent,
  context: ReminderGroupContext,
): boolean {
  if (event.cancelled || event.deviceDeletePending || event.allDay || event.reminder) return false;
  return eventHasActiveReminderImportSource(event, context);
}

function eventHasActiveReminderImportSource(
  event: SchedEvent,
  context: ReminderGroupContext,
): boolean {
  const labelKey = normalizeReminderImportLabel(event.importLabel);
  if (!labelKey || isDeviceCalendarReminderGroup(event)) return false;
  if (event.courseAutoLinkSuppressed && (event.importCategory === "school" || event.category === "school")) return false;

  if (event.importJobId && context.cancelledImportJobIds.has(event.importJobId)) return false;

  if (event.courseId && context.courseIds.has(event.courseId)) return true;

  const job = event.importJobId ? context.importJobs.find((candidate) => candidate.id === event.importJobId) : undefined;
  if (job) return job.accepted === true;

  return context.importJobs.some((candidate) => candidate.accepted && normalizeReminderImportLabel(candidate.label) === labelKey);
}

function hasReminderImportMetadata(event: SchedEvent): boolean {
  return !!event.importJobId || !!event.importLabel || !!event.importCategory;
}

function detachReminderImportMetadata(event: SchedEvent): SchedEvent {
  const {
    importJobId: _importJobId,
    importLabel: _importLabel,
    importCategory: _importCategory,
    ...rest
  } = event;
  return rest;
}
