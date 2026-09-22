import dayjs from "dayjs";
import type { SchedEvent } from "./types";

export type RecurrenceUiScope = "this" | "series";

export type ScopedEventMutationPlan =
  | { kind: "update"; eventId: string; patch: Partial<SchedEvent> }
  | { kind: "detach"; eventId: string; seriesPatch: Partial<SchedEvent>; detached: Omit<SchedEvent, "id"> };

export type ScopedEventDeletePlan =
  | { kind: "delete"; eventId: string }
  | { kind: "exclude"; eventId: string; seriesPatch: Partial<SchedEvent> };

export interface MeetingGroupIdentity {
  id?: string;
  title?: string;
  date?: string;
  start?: string;
  seriesKey?: string;
  courseId?: string;
  importLabel?: string;
}

function uniqueDates(dates: (string | undefined)[]): string[] {
  return [...new Set(dates.filter(Boolean) as string[])].sort();
}

export function isRecurringEvent(event?: Pick<SchedEvent, "recurrence" | "rotationCycleId" | "rotationDayIndex"> | null): boolean {
  return (!!event?.recurrence && event.recurrence !== "none") || (!!event?.rotationCycleId && Number.isInteger(event.rotationDayIndex));
}

export function recurringOccurrenceDone(event: Pick<SchedEvent, "recurrence" | "rotationCycleId" | "rotationDayIndex" | "done" | "doneDates" | "undoneDates">, date: string): boolean {
  if (!isRecurringEvent(event)) return !!event.done;
  if (event.done) return !(event.undoneDates || []).includes(date);
  return (event.doneDates || []).includes(date);
}

export function recurringOccurrenceDonePatch(
  series: Pick<SchedEvent, "done" | "doneDates" | "undoneDates">,
  date: string,
  done: boolean,
): Partial<SchedEvent> {
  const doneDates = new Set(series.doneDates || []);
  const undoneDates = new Set(series.undoneDates || []);
  if (series.done) {
    if (done) undoneDates.delete(date);
    else {
      undoneDates.add(date);
      doneDates.delete(date);
    }
  } else {
    if (done) {
      doneDates.add(date);
      undoneDates.delete(date);
    } else {
      doneDates.delete(date);
      // Keep the inverse override as a cloud-merge tombstone. Without it, an
      // older device that still has this date in doneDates can resurrect the
      // completion after the user explicitly marks the occurrence not done.
      undoneDates.add(date);
    }
  }
  return {
    doneDates: uniqueDates([...doneDates]),
    undoneDates: uniqueDates([...undoneDates]),
  };
}

export function recurringSeriesDonePatch(done: boolean): Partial<SchedEvent> {
  return {
    done,
    doneDates: [],
    undoneDates: [],
  };
}

export function recurringDonePatchForScope(
  series: Pick<SchedEvent, "done" | "doneDates" | "undoneDates">,
  date: string,
  done: boolean,
  scope: RecurrenceUiScope,
): Partial<SchedEvent> {
  return scope === "this"
    ? recurringOccurrenceDonePatch(series, date, done)
    : recurringSeriesDonePatch(done);
}

function nextRecurrenceAnchorDate(
  series: Pick<SchedEvent, "date" | "recurrence" | "recurrenceStepDays">,
  date: string,
): string | undefined {
  if (series.date !== date) return undefined;
  const defaultStep = series.recurrence === "daily" ? 1 : series.recurrence === "weekly" ? 7 : series.recurrence === "biweekly" ? 14 : 0;
  const step = series.recurrenceStepDays && series.recurrenceStepDays > 0 ? series.recurrenceStepDays : defaultStep;
  const base = dayjs(date);
  let next: dayjs.Dayjs | null = step ? base.add(step, "day") : null;
  if (series.recurrence === "monthly" || series.recurrence === "yearly") {
    const unit = series.recurrence === "monthly" ? "month" : "year";
    const target = base.date(1).add(1, unit);
    next = target.date(Math.min(base.date(), target.daysInMonth()));
  }
  if (!next) return undefined;
  return next.isValid() ? next.format("YYYY-MM-DD") : undefined;
}

export function detachRecurringOccurrencePatch(
  series: Pick<SchedEvent, "exDates" | "doneDates" | "undoneDates" | "date" | "recurrence" | "recurrenceStepDays" | "rotationCycleId" | "rotationDayIndex">,
  date: string,
): Partial<SchedEvent> {
  // Advancing a fixed-cadence series when its anchor is detached keeps the
  // canonical record away from the intentional one-off on reload. Otherwise
  // duplicate repair can collapse an imported anchor occurrence back into the
  // excluded series because both records have the same date/title/time.
  const nextDate = nextRecurrenceAnchorDate(series, date);
  return {
    ...(nextDate ? { date: nextDate } : {}),
    exDates: uniqueDates([...(series.exDates || []), date]),
    doneDates: uniqueDates((series.doneDates || []).filter((value) => value !== date)),
    undoneDates: uniqueDates((series.undoneDates || []).filter((value) => value !== date)),
  };
}

export function detachedRecurringOccurrenceDraft(
  event: SchedEvent,
  patch: Partial<SchedEvent> = {},
): Omit<SchedEvent, "id"> {
  const merged = { ...event, ...patch };
  const {
    id: _id,
    recurrence: _recurrence,
    recurrenceEnd: _recurrenceEnd,
    recurrenceStepDays: _recurrenceStepDays,
    rotationCycleId: _rotationCycleId,
    rotationDayIndex: _rotationDayIndex,
    exDates: _exDates,
    doneDates: _doneDates,
    undoneDates: _undoneDates,
    deviceSyncIds: _deviceSyncIds,
    extId: _extId,
    deviceDirty: _deviceDirty,
    deviceDeletePending: _deviceDeletePending,
    deviceLocalEditAt: _deviceLocalEditAt,
    deviceLocalRevision: _deviceLocalRevision,
    deviceRemoteModifiedAt: _deviceRemoteModifiedAt,
    deviceSyncBaseline: _deviceSyncBaseline,
    deviceObservedContent: _deviceObservedContent,
    origin: _origin,
    ...rest
  } = merged;
  return { ...rest, date: merged.date || event.date, recurrence: "none" };
}

export function scopedEventMutationPlan(
  series: SchedEvent,
  occurrence: SchedEvent,
  patch: Partial<SchedEvent>,
  scope: RecurrenceUiScope,
): ScopedEventMutationPlan {
  if (scope === "this" && isRecurringEvent(series)) {
    return {
      kind: "detach",
      eventId: series.id,
      seriesPatch: detachRecurringOccurrencePatch(series, occurrence.date),
      detached: detachedRecurringOccurrenceDraft(occurrence, patch),
    };
  }
  return { kind: "update", eventId: series.id, patch };
}

export function scopedEventDeletePlan(
  series: SchedEvent,
  occurrence: SchedEvent,
  scope: RecurrenceUiScope,
): ScopedEventDeletePlan {
  if (scope === "this" && isRecurringEvent(series)) {
    return {
      kind: "exclude",
      eventId: series.id,
      seriesPatch: detachRecurringOccurrencePatch(series, occurrence.date),
    };
  }
  return { kind: "delete", eventId: series.id };
}

function normalizedMeetingValue(value?: string): string {
  return (value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Match only copies of the same meeting, not every event from the same course/import. */
export function matchingMeetingGroupSiblings(events: SchedEvent[], identity: MeetingGroupIdentity): SchedEvent[] {
  const title = normalizedMeetingValue(identity.title);
  const start = identity.start || "";
  const weekday = dayjs(identity.date).day();
  const sameFamily = (event: SchedEvent) => identity.courseId
    ? event.courseId === identity.courseId
    : identity.importLabel
      ? event.importLabel === identity.importLabel
      : true;

  return events.filter((event) =>
    event.id !== identity.id &&
    !event.cancelled &&
    (identity.seriesKey
      ? event.seriesKey === identity.seriesKey
      : normalizedMeetingValue(event.title) === title && event.start === start && dayjs(event.date).day() === weekday) &&
    sameFamily(event));
}

function minuteOf(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : 0;
}

function shiftedTime(value: string, deltaMinutes: number): string {
  const minutes = Math.max(0, Math.min(24 * 60 - 1, Math.round(minuteOf(value) + deltaMinutes)));
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function eventTimeSwapPatches(
  dragged: SchedEvent,
  target: SchedEvent,
  group: SchedEvent[] = [],
): Array<[SchedEvent, { start: string; end: string }]> {
  if (group.some((event) => event.id === dragged.id)) {
    const delta = minuteOf(target.start) - minuteOf(dragged.start);
    return [
      [target, { start: dragged.start, end: dragged.end }],
      ...group.map((event) => [
        event,
        { start: shiftedTime(event.start, delta), end: shiftedTime(event.end, delta) },
      ] as [SchedEvent, { start: string; end: string }]),
    ];
  }
  return [
    [dragged, { start: target.start, end: target.end }],
    [target, { start: dragged.start, end: dragged.end }],
  ];
}
