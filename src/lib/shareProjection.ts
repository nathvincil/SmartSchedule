/**
 * Share projection engine — the single authority on WHAT leaves a user's
 * calendar when they share it (plan: docs/sharing-plan.md §2.3).
 *
 * Pure + isomorphic (client previews the exact projection the server writes;
 * the server materializes it into shares/{id}/events). Two invariants:
 *
 * 1. ALLOWLIST, not denylist. Only fields on SHARE_BASE_FIELDS (plus explicit
 *    opt-in toggles) are ever projected. A future SchedEvent field is private
 *    by default — the opposite posture of the planner-v3 passthrough, on
 *    purpose: unknown data must never leak to another person.
 * 2. Filters select WHICH events; they never weaken stripping. Force-included
 *    events are stripped exactly like everything else.
 */
import dayjs from "dayjs";
import type { SchedEvent } from "./types";

export interface ShareFilter {
  /** Only events from these imports (absent → any). */
  importJobIds?: string[];
  /** Only these categories (absent → any). */
  categories?: string[];
  /** Inclusive YYYY-MM-DD window; recurring series are clamped into it. */
  dateFrom?: string;
  dateTo?: string;
  /** Timed-event window: start ∈ [timeFrom, timeTo). All-day events ignore it. */
  timeFrom?: string;
  timeTo?: string;
  /** Share ONLY these hand-picked events (predicates skipped; stripping,
   * exclusions and the device-origin block still apply). */
  onlyEventIds?: string[];
  /** Additive force-include (bypasses the predicates above so a filtered-out
   * event can be rescued; NEVER bypasses stripping). */
  includeEventIds?: string[];
  /** Always wins, even over onlyEventIds/includeEventIds. */
  excludeEventIds?: string[];
  /** Opt-in extras — everything here defaults to NOT shared. */
  includeNotes?: boolean;
  includeTasks?: boolean;
  includeCompletion?: boolean;
  includeLocation?: boolean;
  /** Owner opt-in for events pulled from their OS calendar. Shared-in events
   * from other Fasti users are still never re-shared. */
  includeDeviceEvents?: boolean;
}

/** Fields that may leave the owner's device unconditionally. Anything not
 * listed here (or added via a toggle below) is private by default. */
export const SHARE_BASE_FIELDS = [
  "id", "title", "category", "date", "endDate", "start", "end", "allDay", "reminder",
  "reminderLeadMinutes", "color", "recurrence", "recurrenceEnd",
  "recurrenceStepDays", "exDates", "priority", "tags", "cancelled",
  "sharedPlanId",
] as const;

/** Toggle-gated fields (plan §1.1): shared only when the owner opts in. */
export const SHARE_TOGGLE_FIELDS: Record<string, keyof ShareFilter> = {
  notes: "includeNotes",
  tasks: "includeTasks",
  done: "includeCompletion",
  doneDates: "includeCompletion",
  undoneDates: "includeCompletion",
  location: "includeLocation",
  room: "includeLocation",
};

/** Documented-private fields — enumerated so the self-test can assert each one
 * never survives projection (money, sync, import/course provenance, media). */
export const SHARE_PRIVATE_FIELDS = [
  "payRate", "commission", "actualPayReceived", "workProfileId",
  "image", "notes", "tasks", "done", "doneDates", "undoneDates", "location", "room",
  "importJobId", "importLabel", "importCategory",
  "courseId", "courseItemId", "sourceId", "courseAutoLinkSuppressed",
  "courseComponent", "courseSection", "seriesKey", "confidence",
  "origin", "extId", "deviceSyncIds", "deviceDirty", "deviceLocalEditAt",
  "deviceLocalRevision", "deviceDeletePending", "deviceSyncBaseline", "deviceObservedContent", "importBaseline", "importLatestJobId", "importRevisionHistory", "combinationSource", "combinationNativeSource", "combinationMemberships", "combinedSources", "combinedGroupIds",
  "deviceRemoteModifiedAt",
  "sourceProposalId",
  "shareId", "shareOwnerUid", "shareOwnerName", "shareOwnerHandle",
  "shareSourceUid", "shareRev", "sharePermissions",
] as const;

export type ProjectedEvent = Record<string, unknown> & { id: string };

const RECURRENCE_STEP_DAYS: Record<string, number> = { daily: 1, weekly: 7, biweekly: 14 };

function isIsoDate(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && dayjs(v).isValid();
}
function isTime(v: unknown): v is string {
  return typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
}

/** First occurrence of a recurring series on/after `fromIso`, or null when the
 * series ends before the window. Month/year recurrences step by calendar unit;
 * day-based ones honor recurrenceStepDays overrides (A/B imports use 14/21…). */
export function advanceSeriesTo(event: Pick<SchedEvent, "date" | "recurrence" | "recurrenceEnd" | "recurrenceStepDays">, fromIso: string): string | null {
  if (!isIsoDate(event.date)) return null;
  if (event.date >= fromIso) return event.date;
  const rec = event.recurrence || "none";
  if (rec === "none") return null;
  const end = isIsoDate(event.recurrenceEnd) ? event.recurrenceEnd : null;
  let cursor = dayjs(event.date);
  const target = dayjs(fromIso);
  if (rec === "monthly" || rec === "yearly") {
    const unit = rec === "monthly" ? "month" : "year";
    // jump close, then step to correctness (handles month-length clamping)
    const jumps = Math.max(0, target.diff(cursor, unit));
    cursor = cursor.add(jumps, unit);
    for (let i = 0; i < 4 && cursor.isBefore(target, "day"); i++) cursor = cursor.add(1, unit);
  } else {
    const step = Number(event.recurrenceStepDays) > 0 ? Number(event.recurrenceStepDays) : RECURRENCE_STEP_DAYS[rec];
    if (!step) return null;
    const gapDays = target.diff(cursor, "day");
    const steps = Math.ceil(gapDays / step);
    cursor = cursor.add(steps * step, "day");
  }
  const iso = cursor.format("YYYY-MM-DD");
  if (end && iso > end) return null;
  return iso;
}

/** A multi-day span's coverage reaches its endDate, not just its start — used so a
 * "from X" share window doesn't drop a trip that started earlier but is still
 * ongoing when the window begins. Anything that isn't an actual span (the far
 * more common case) just returns event.date, unchanged from prior behavior. */
function spanCoverageEnd(event: Pick<SchedEvent, "date" | "endDate" | "allDay">): string {
  return event.allDay && isIsoDate(event.endDate) && event.endDate! > event.date ? event.endDate! : event.date;
}

/** Does the event (or any occurrence of its series) fall inside the filter? */
export function matchesShareFilter(event: SchedEvent, filter: ShareFilter): boolean {
  const id = String(event.id || "");
  if (filter.excludeEventIds?.includes(id)) return false;
  if (Array.isArray(filter.onlyEventIds) && filter.onlyEventIds.length) {
    return filter.onlyEventIds.includes(id);
  }
  if (filter.includeEventIds?.includes(id)) return true;
  if (Array.isArray(filter.importJobIds) && filter.importJobIds.length) {
    if (!event.importJobId || !filter.importJobIds.includes(event.importJobId)) return false;
  }
  if (Array.isArray(filter.categories) && filter.categories.length) {
    if (!filter.categories.includes(event.category)) return false;
  }
  if (isIsoDate(filter.dateFrom)) {
    const stillOngoingAtWindowStart = spanCoverageEnd(event) >= filter.dateFrom;
    if (!stillOngoingAtWindowStart && advanceSeriesTo(event, filter.dateFrom) == null) return false;
  }
  if (isIsoDate(filter.dateTo)) {
    if (!isIsoDate(event.date) || event.date > filter.dateTo) return false;
  }
  if (!event.allDay && (isTime(filter.timeFrom) || isTime(filter.timeTo))) {
    const start = isTime(event.start) ? event.start : null;
    if (!start) return false;
    if (isTime(filter.timeFrom) && start < filter.timeFrom) return false;
    if (isTime(filter.timeTo) && start >= filter.timeTo) return false;
  }
  return true;
}

function isSharedInEvent(event: SchedEvent): boolean {
  const bag = event as unknown as Record<string, unknown>;
  return !!(bag.shareId || bag.shareOwnerUid || bag.shareSourceUid);
}

/** Project one event through the allowlist + toggles + window clamping.
 * Returns null when the event doesn't match the filter. */
export function projectEventForShare(event: SchedEvent, filter: ShareFilter): ProjectedEvent | null {
  if (!event || typeof event !== "object" || !event.id) return null;
  if (isSharedInEvent(event)) return null; // never re-share someone else's Fasti share
  if (event.origin === "device" && filter.includeDeviceEvents !== true) return null;
  if (!matchesShareFilter(event, filter)) return null;
  const source = event as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of SHARE_BASE_FIELDS) {
    const value = source[key];
    if (value !== undefined && value !== null && value !== "") out[key] = value;
  }
  for (const [field, toggle] of Object.entries(SHARE_TOGGLE_FIELDS)) {
    if (filter[toggle] === true && source[field] !== undefined && source[field] !== null && source[field] !== "") {
      out[field] = source[field];
    }
  }
  // Clamp a multi-day span's visible extent to the share window, same idea as the
  // recurring-series clamp below — a "through dateTo" share must not leak days of
  // a trip that runs past it. (out.date <= filter.dateTo is already guaranteed by
  // the dateTo check in matchesShareFilter above, so this can never invert the range.)
  if (typeof out.endDate === "string" && isIsoDate(filter.dateTo) && out.endDate > filter.dateTo) {
    out.endDate = filter.dateTo;
  }
  // Clamp recurring series into the share window so a "next 2 weeks" share
  // never leaks the rest of the semester.
  if ((event.recurrence || "none") !== "none") {
    if (isIsoDate(filter.dateFrom)) {
      const first = advanceSeriesTo(event, filter.dateFrom);
      if (!first) return null;
      out.date = first;
    }
    if (isIsoDate(filter.dateTo)) {
      const end = isIsoDate(event.recurrenceEnd) && event.recurrenceEnd <= filter.dateTo ? event.recurrenceEnd : filter.dateTo;
      out.recurrenceEnd = end;
    }
  }
  return out as ProjectedEvent;
}

export interface ShareProjectionResult {
  events: ProjectedEvent[];
  truncated: boolean;
}

export function projectEventsForShare(events: SchedEvent[], filter: ShareFilter, opts: { maxEvents?: number } = {}): ShareProjectionResult {
  const max = Number.isFinite(opts.maxEvents) && (opts.maxEvents as number) > 0 ? (opts.maxEvents as number) : 2000;
  const projected: ProjectedEvent[] = [];
  let truncated = false;
  for (const event of Array.isArray(events) ? events : []) {
    const p = projectEventForShare(event, filter || {});
    if (!p) continue;
    if (projected.length >= max) { truncated = true; break; }
    projected.push(p);
  }
  return { events: projected, truncated };
}

/** Deterministic serialization so diffing is stable across runtimes. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export interface ProjectionDiff {
  adds: ProjectedEvent[];
  edits: ProjectedEvent[];
  deleteIds: string[];
}

/** Minimal write-set to move the materialized projection from prev → next. */
export function diffProjection(prev: ProjectedEvent[], next: ProjectedEvent[]): ProjectionDiff {
  const prevById = new Map(prev.map((e) => [e.id, e]));
  const nextById = new Map(next.map((e) => [e.id, e]));
  const adds: ProjectedEvent[] = [];
  const edits: ProjectedEvent[] = [];
  const deleteIds: string[] = [];
  for (const [id, event] of nextById) {
    const old = prevById.get(id);
    if (!old) adds.push(event);
    else if (stableStringify(old) !== stableStringify(event)) edits.push(event);
  }
  for (const id of prevById.keys()) if (!nextById.has(id)) deleteIds.push(id);
  return { adds, edits, deleteIds };
}
