import dayjs from "dayjs";
import { expandEvents, isTimedEvent, toMin, type EventExpansionOptions } from "./date";
import { isBufferEvent } from "./eventMeta";
import { isRecurringEvent, recurringOccurrenceDonePatch, scopedEventMutationPlan } from "./recurrenceScope";
import { validateScheduleCandidate, type ScheduleSafetyResult } from "./scheduleSafety";
import { isReceivedSharedProjection } from "./sharedEventIdentity";
import type { EventChange, SchedEvent } from "./types";

const CHECK_IN_EDIT_FIELDS = new Set<keyof SchedEvent>([
  "date",
  "start",
  "end",
  "reminderLeadMinutes",
]);

const CHECK_IN_ADD_FIELDS = new Set<keyof SchedEvent>([
  "title",
  "category",
  "date",
  "start",
  "end",
  "recurrence",
  "allDay",
  "reminder",
  "reminderLeadMinutes",
  "notes",
  "location",
  "color",
  "priority",
  "tags",
  "commuteMethod",
]);

const CHECK_IN_MAX_REMINDER_LEAD_MINUTES = 7 * 24 * 60;
const CHECK_IN_MAX_BUFFER_MINUTES = 2 * 60;
const CHECK_IN_MAX_BUFFER_GAP_MINUTES = 3 * 60;

interface CheckInSuggestedChangePolicyOptions {
  events?: readonly SchedEvent[];
  expansionOptions?: EventExpansionOptions;
  lockedEventIds?: ReadonlySet<string>;
}

export function isValidCheckInMoveDate(value: string, sourceDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) return false;
  const parsedValue = dayjs(value);
  const parsedSource = dayjs(sourceDate);
  return parsedValue.isValid()
    && parsedSource.isValid()
    && parsedValue.format("YYYY-MM-DD") === value
    && parsedSource.format("YYYY-MM-DD") === sourceDate
    && value > sourceDate;
}

function validReminderLead(value: unknown): boolean {
  return value == null
    || (typeof value === "number"
      && Number.isFinite(value)
      && value >= 0
      && value <= CHECK_IN_MAX_REMINDER_LEAD_MINUTES);
}

function normalizedTitle(value: unknown): string {
  return String(value || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function bufferMatchesRealEvent(
  event: Partial<SchedEvent>,
  options: CheckInSuggestedChangePolicyOptions,
): boolean {
  const title = String(event.title || "").trim();
  const prefix = "Prep buffer for ";
  if (!title.startsWith(prefix) || !event.date || !event.start || !event.end || event.allDay || event.reminder) return false;
  const duration = toMin(event.end) - toMin(event.start);
  if (duration <= 0 || duration > CHECK_IN_MAX_BUFFER_MINUTES) return false;
  if (!options.events) return true;

  const targetTitle = normalizedTitle(title.slice(prefix.length));
  if (!targetTitle) return false;
  const bufferEnd = event.end;
  const date = dayjs(event.date);
  if (!date.isValid() || date.format("YYYY-MM-DD") !== event.date) return false;
  const occurrences = expandEvents(
    [...options.events],
    date.startOf("day"),
    date.endOf("day"),
    options.expansionOptions,
  );
  return occurrences.some((candidate) => {
    if (!isCheckInTrackableEvent(candidate) || candidate.date !== event.date) return false;
    if (normalizedTitle(candidate.title) !== targetTitle) return false;
    const gap = toMin(candidate.start) - toMin(bufferEnd);
    return gap >= 0 && gap <= CHECK_IN_MAX_BUFFER_GAP_MINUTES;
  });
}

/**
 * Daily Reset is a reflection tool, not a general-purpose calendar editor.
 * Keep its model-authored mutation surface intentionally small even if a
 * provider response is malformed or prompt-injected.
 */
export function areCheckInSuggestedChangesAllowed(
  changes: readonly EventChange[],
  options: CheckInSuggestedChangePolicyOptions = {},
): boolean {
  return changes.every((change) => {
    if (change.type === "delete") return false;
    if (change.type === "edit") {
      if (options.lockedEventIds?.has(change.id)) return false;
      const fields = Object.keys(change.patch) as Array<keyof SchedEvent>;
      if (fields.length === 0 || fields.some((field) => !CHECK_IN_EDIT_FIELDS.has(field))) return false;
      const hasStart = Object.prototype.hasOwnProperty.call(change.patch, "start");
      const hasEnd = Object.prototype.hasOwnProperty.call(change.patch, "end");
      if (hasStart !== hasEnd) return false;
      if (Object.prototype.hasOwnProperty.call(change.patch, "reminderLeadMinutes")
        && !validReminderLead(change.patch.reminderLeadMinutes)) return false;
      return true;
    }

    const event = change.event as Partial<SchedEvent>;
    const untrusted = change.event as unknown as Record<string, unknown>;
    const fields = Object.keys(untrusted) as Array<keyof SchedEvent>;
    if (fields.length === 0 || fields.some((field) => !CHECK_IN_ADD_FIELDS.has(field))) return false;
    if (event.deviceDeletePending || untrusted.shareId || untrusted.shareOwnerUid || event.sharedPlanId) return false;
    if ((event.recurrence && event.recurrence !== "none") || event.rotationCycleId) return false;
    if (!String(event.title || "").trim()) return false;
    if (!validReminderLead(event.reminderLeadMinutes)) return false;
    if (isBufferEvent({ title: event.title || "", notes: event.notes })) {
      return bufferMatchesRealEvent(event, options);
    }
    return event.reminder === true;
  });
}

export function isCheckInTrackableEvent(event: SchedEvent): boolean {
  return isTimedEvent(event)
    && !event.cancelled
    && !event.deviceDeletePending
    && !isReceivedSharedProjection(event);
}

export interface CheckInEventPlan {
  changes: EventChange[];
  rescheduleApplied: boolean;
  rescheduleSafety?: ScheduleSafetyResult;
}

interface CheckInEventPlanArgs {
  events: readonly SchedEvent[];
  occurrences: readonly SchedEvent[];
  doneIds: ReadonlySet<string>;
  moveMissedTo?: string;
  expansionOptions?: EventExpansionOptions;
}

function liveOccurrencesFor(
  events: readonly SchedEvent[],
  requested: readonly SchedEvent[],
  expansionOptions?: EventExpansionOptions,
): SchedEvent[] {
  const wanted = new Set(requested.map((event) => `${event.id}|${event.date}`));
  const dates = [...new Set(requested.map((event) => event.date).filter(Boolean))];
  const found = new Map<string, SchedEvent>();
  for (const date of dates) {
    const day = dayjs(date);
    if (!day.isValid() || day.format("YYYY-MM-DD") !== date) continue;
    for (const occurrence of expandEvents([...events], day.startOf("day"), day.endOf("day"), expansionOptions)) {
      const key = `${occurrence.id}|${occurrence.date}`;
      if (wanted.has(key) && isCheckInTrackableEvent(occurrence)) found.set(key, occurrence);
    }
  }
  return requested.flatMap((event) => {
    const occurrence = found.get(`${event.id}|${event.date}`);
    return occurrence ? [occurrence] : [];
  });
}

function moveSafety(
  events: readonly SchedEvent[],
  occurrences: readonly SchedEvent[],
  targetDate: string,
  expansionOptions?: EventExpansionOptions,
): ScheduleSafetyResult {
  const target = dayjs(targetDate);
  if (!target.isValid() || target.format("YYYY-MM-DD") !== targetDate) {
    return { safe: false, issues: ["invalid_time"], affectedDates: [targetDate] };
  }
  if (occurrences.some((occurrence) => targetDate <= occurrence.date)) {
    return { safe: false, issues: ["non_future_target"], affectedDates: [targetDate] };
  }
  // Keep the complete source schedule in the simulation. The validator uses
  // the surrounding week to reject a move that technically fits one day but
  // makes that day materially heavier than the user's real week.
  const simulated = [...events];
  for (const [index, occurrence] of occurrences.entries()) {
    const candidate = {
      ...occurrence,
      date: targetDate,
      done: false,
      recurrence: "none" as const,
      rotationCycleId: undefined,
      rotationDayIndex: undefined,
    };
    const { id: _id, ...draft } = candidate;
    const result = validateScheduleCandidate(simulated, draft, { expansionOptions });
    if (!result.safe) return result;
    simulated.push({ ...candidate, id: `__checkin_move_${index}` });
  }
  return { safe: true, issues: [], affectedDates: [targetDate] };
}

/** Build one atomic event batch for a daily reset without mutating store state. */
export function buildCheckInEventPlan(args: CheckInEventPlanArgs): CheckInEventPlan {
  const byId = new Map(args.events.map((event) => [event.id, event]));
  // Resolve selected rows against the latest calendar so cloud sync cannot
  // make an open check-in sheet resurrect a removed series occurrence.
  const liveOccurrences = liveOccurrencesFor(args.events, args.occurrences, args.expansionOptions);
  const missed = liveOccurrences.filter((occurrence) => !args.doneIds.has(occurrence.id));
  const moveDate = args.moveMissedTo && missed.length > 0 ? args.moveMissedTo : undefined;
  const safety = moveDate
    ? moveSafety(args.events, missed, moveDate, args.expansionOptions)
    : undefined;
  const applyMove = !!moveDate && !!safety?.safe;
  const changes: EventChange[] = [];

  for (const occurrence of liveOccurrences) {
    const series = byId.get(occurrence.id)!;
    const done = args.doneIds.has(occurrence.id);
    if (!done && applyMove && occurrence.date !== moveDate) {
      if (isRecurringEvent(series)) {
        const plan = scopedEventMutationPlan(series, occurrence, { date: moveDate, done: false }, "this");
        if (plan.kind === "detach") {
          changes.push({ type: "edit", id: plan.eventId, patch: plan.seriesPatch });
          changes.push({ type: "add", event: plan.detached });
        }
      } else {
        changes.push({ type: "edit", id: series.id, patch: { done: false, date: moveDate } });
      }
      continue;
    }

    changes.push({
      type: "edit",
      id: series.id,
      patch: isRecurringEvent(series)
        ? recurringOccurrenceDonePatch(series, occurrence.date, done)
        : { done },
    });
  }

  return {
    changes,
    rescheduleApplied: applyMove,
    rescheduleSafety: safety,
  };
}
